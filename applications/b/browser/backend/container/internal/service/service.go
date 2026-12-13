// Package service is the way in to the project's browser session:
//
//   - The drawer's WebSocket, which Remote relays to the drawer port, carries
//     VNC to and from the display. Remote's relay checks the viewer's session
//     and project, and it is the only thing outside this container that can
//     reach the port: Remote isolates project containers' ports on the LXD
//     bridge from one another (port isolation in its futrx-workspace profile),
//     so no other project can connect.
//   - The DevTools port on loopback carries the Chrome DevTools Protocol to
//     Chrome, for agents and any CDP client in the container.
//
// Either starts the session. It is never stopped: once neither has been used
// for the idle time, Idle runs to move its memory out. Ports, limits and
// times come from config.json.
package service

import (
	"bufio"
	"context"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"futrx.local/catalog/applications/browser/backend/container/internal/config"
	"futrx.local/catalog/applications/browser/backend/container/internal/websocket"
)

// Service serves the drawer and DevTools clients.
type Service struct {
	Config    config.Config
	VNCSocket string
	// Start starts the session and returns once Chrome's DevTools answer.
	Start func(context.Context) error
	// Idle frees the idle session's memory without stopping it.
	Idle func(context.Context) error

	mu       sync.Mutex
	starting *startCall // the start in progress, shared by everyone who asks

	activity    atomic.Int64 // when a connection last opened or closed, Unix ms
	connections atomic.Int64
}

// Run serves until ctx ends.
func (s *Service) Run(ctx context.Context) error {
	relay, err := net.Listen("tcp", ":"+strconv.Itoa(s.Config.Ports.Drawer))
	if err != nil {
		return err
	}
	cdp, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(s.Config.Ports.DevTools)))
	if err != nil {
		relay.Close()
		return err
	}
	s.touch()
	if err := s.writeDiscovery(); err != nil {
		log.Printf("write %s for tools that find Chrome on their own: %v", s.Config.Discovery.File, err)
	}
	server := &http.Server{Handler: s, ReadHeaderTimeout: 10 * time.Second}
	go s.serveCDP(cdp)
	go s.watchIdle(ctx)
	go func() {
		<-ctx.Done()
		server.Close()
		cdp.Close()
	}()
	if err := server.Serve(relay); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// ServeHTTP admits Remote's two relayed WebSockets: the drawer's display at
// /ws and the settings page's rules for agents at /instructions.
func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	handlers := map[string]func(*websocket.Conn){"/ws": s.relayDisplay, "/instructions": s.serveInstructions}
	handle, ok := handlers[r.URL.Path]
	if !ok || r.Header.Get("Upgrade") == "" {
		http.NotFound(w, r)
		return
	}
	conn, err := websocket.Accept(w, r, max(s.Config.Drawer.MaxMessageBytes, s.Config.Rules.MaxBytes+1024))
	if err != nil {
		return
	}
	go handle(conn)
}

// relayDisplay carries VNC between a viewer and the display.
func (s *Service) relayDisplay(conn *websocket.Conn) {
	defer conn.Close()
	defer s.hold()()
	if err := s.start(); err != nil {
		log.Printf("start the browser for a viewer: %v", err)
		return
	}
	display, err := net.Dial("unix", s.VNCSocket)
	if err != nil {
		log.Printf("connect to the display: %v", err)
		return
	}
	defer display.Close()
	go func() {
		defer conn.Close()
		buffer := make([]byte, 64<<10)
		for {
			n, err := display.Read(buffer)
			if n > 0 && conn.WriteMessage(websocket.Binary, buffer[:n]) != nil || err != nil {
				return
			}
		}
	}()
	for {
		opcode, data, err := conn.ReadMessage()
		if err != nil {
			return
		}
		if opcode == websocket.Binary {
			if _, err := display.Write(data); err != nil {
				return
			}
		}
	}
}

// serveCDP passes each DevTools client to Chrome. Chrome builds its
// WebSocket URLs from the request's Host header, so clients come back here.
func (s *Service) serveCDP(listener net.Listener) {
	for {
		client, err := listener.Accept()
		if err != nil {
			return
		}
		go s.proxyCDP(client)
	}
}

func (s *Service) proxyCDP(client net.Conn) {
	defer client.Close()
	defer s.hold()()
	if err := s.start(); err != nil {
		log.Printf("start the browser for a DevTools client: %v", err)
		return
	}
	upstream, err := net.Dial("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(s.Config.Ports.Chrome)))
	if err != nil {
		log.Printf("connect to Chrome's DevTools: %v", err)
		return
	}
	defer upstream.Close()
	reader := bufio.NewReader(client)
	if err := s.forwardRequestLine(reader, upstream); err != nil {
		return
	}
	done := make(chan struct{}, 2)
	go func() { io.Copy(upstream, reader); done <- struct{}{} }()
	go func() { io.Copy(client, upstream); done <- struct{}{} }()
	<-done
}

type startCall struct {
	done chan struct{}
	err  error
}

// start starts the session once however many callers ask at a time.
func (s *Service) start() error {
	s.mu.Lock()
	call := s.starting
	if call == nil {
		call = &startCall{done: make(chan struct{})}
		s.starting = call
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), s.Config.Session.StartTimeout.Std())
			call.err = s.Start(ctx)
			cancel()
			s.mu.Lock()
			s.starting = nil
			s.mu.Unlock()
			close(call.done)
		}()
	}
	s.mu.Unlock()
	<-call.done
	return call.err
}

// hold counts an open connection until the returned function is called.
func (s *Service) hold() func() {
	s.connections.Add(1)
	s.touch()
	return func() {
		s.connections.Add(-1)
		s.touch()
	}
}

func (s *Service) touch() { s.activity.Store(time.Now().UnixMilli()) }

func (s *Service) watchIdle(ctx context.Context) {
	ticker := time.NewTicker(s.Config.Idle.CheckEvery.Std())
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			s.idleCheck(ctx, now)
		}
	}
}

// idleCheck runs Idle when nothing has been connected for the idle time. It
// runs again at each check after, since pages keep running in the background.
func (s *Service) idleCheck(ctx context.Context, now time.Time) bool {
	if s.connections.Load() > 0 || now.Sub(time.UnixMilli(s.activity.Load())) <= s.Config.Idle.After.Std() {
		return false
	}
	if err := s.Idle(ctx); err != nil {
		log.Printf("free the idle browser's memory: %v", err)
	}
	return true
}
