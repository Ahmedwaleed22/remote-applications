package service

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"futrx.local/catalog/applications/browser/backend/container/internal/config"
)

// settings is the built-in config.json.
func settings(t *testing.T) config.Config {
	t.Helper()
	c, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// fakeSession counts starts and idle calls.
type fakeSession struct {
	starts, idles atomic.Int32
	err           error
}

func (f *fakeSession) service(s *Service) *Service {
	s.Start = func(context.Context) error { f.starts.Add(1); return f.err }
	s.Idle = func(context.Context) error { f.idles.Add(1); return nil }
	return s
}

func TestOnlyTheDisplayConnectionIsServed(t *testing.T) {
	s := (&fakeSession{}).service(&Service{Config: settings(t)})
	for _, tc := range []struct {
		path    string
		upgrade bool
		want    int
	}{
		{"/ws", false, http.StatusNotFound},
		{"/json/version", true, http.StatusNotFound},
		{"/", false, http.StatusNotFound},
	} {
		request := httptest.NewRequest("GET", tc.path, nil)
		if tc.upgrade {
			request.Header.Set("Upgrade", "websocket")
			request.Header.Set("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
		}
		response := httptest.NewRecorder()
		s.ServeHTTP(response, request)
		if response.Code != tc.want {
			t.Errorf("%s (upgrade %v) answered %d, want %d", tc.path, tc.upgrade, response.Code, tc.want)
		}
	}
}

// display is a stand-in VNC server on a Unix socket that echoes what it gets.
func display(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "vnc.sock")
	listener, err := net.Listen("unix", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				conn.Write([]byte("RFB 003.008\n"))
				io.Copy(conn, conn)
			}()
		}
	}()
	return path
}

func TestTheDrawerSocketCarriesTheDisplay(t *testing.T) {
	session := &fakeSession{}
	s := session.service(&Service{Config: settings(t), VNCSocket: display(t)})
	server := httptest.NewServer(s)
	defer server.Close()

	conn, err := net.Dial("tcp", strings.TrimPrefix(server.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(5 * time.Second))
	io.WriteString(conn, "GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"+
		"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n")
	reader := bufio.NewReader(conn)
	if response, err := http.ReadResponse(reader, nil); err != nil || response.StatusCode != http.StatusSwitchingProtocols {
		t.Fatalf("handshake %v %v", err, response)
	}
	frame := func() string {
		header := make([]byte, 2)
		if _, err := io.ReadFull(reader, header); err != nil || header[0] != 0x82 {
			t.Fatalf("frame header % x %v", header, err)
		}
		payload := make([]byte, header[1])
		io.ReadFull(reader, payload)
		return string(payload)
	}
	if got := frame(); got != "RFB 003.008\n" {
		t.Fatalf("the display's greeting did not arrive: %q", got)
	}
	// A masked binary frame from the viewer reaches the display.
	message := []byte("key")
	masked := []byte{0x82, 0x80 | byte(len(message)), 1, 2, 3, 4}
	for i, b := range message {
		masked = append(masked, b^[]byte{1, 2, 3, 4}[i&3])
	}
	conn.Write(masked)
	if got := frame(); got != "key" {
		t.Fatalf("viewer input did not reach the display: %q", got)
	}
	if session.starts.Load() != 1 {
		t.Fatal("the session was not started for the viewer")
	}
	if s.connections.Load() != 1 {
		t.Fatal("the open viewer is not counted")
	}
}

func TestDevToolsClientsStartTheSessionAndReachChrome(t *testing.T) {
	devtools := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Chrome builds its WebSocket URLs from the Host header.
		io.WriteString(w, `{"webSocketDebuggerUrl":"ws://`+r.Host+`/devtools/browser/x"}`)
	}))
	defer devtools.Close()
	devtoolsPort, _ := strconv.Atoi(devtools.URL[strings.LastIndex(devtools.URL, ":")+1:])
	session := &fakeSession{}
	c := settings(t)
	c.Ports.Chrome = devtoolsPort
	s := session.service(&Service{Config: c})
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	go s.serveCDP(listener)

	response, err := http.Get("http://" + listener.Addr().String() + "/json/version")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if want := "ws://" + listener.Addr().String() + "/devtools/browser/x"; !strings.Contains(string(body), want) {
		t.Fatalf("clients must be sent back through the proxy: %s", body)
	}
	if session.starts.Load() != 1 {
		t.Fatal("the session was not started for the DevTools client")
	}
}

func TestAFailedStartClosesTheDevToolsClient(t *testing.T) {
	c := settings(t)
	c.Ports.Chrome = 1
	s := (&fakeSession{err: errors.New("no Chrome")}).service(&Service{Config: c})
	listener, _ := net.Listen("tcp", "127.0.0.1:0")
	defer listener.Close()
	go s.serveCDP(listener)
	client := &http.Client{Timeout: 5 * time.Second}
	if _, err := client.Get("http://" + listener.Addr().String() + "/json/version"); err == nil {
		t.Fatal("a client got an answer although Chrome could not start")
	}
}

func TestIdleMemoryIsFreedOnlyAfterTheIdleLimitWithNothingConnected(t *testing.T) {
	session := &fakeSession{}
	c := settings(t)
	c.Idle.After = config.Duration(5 * time.Minute)
	s := session.service(&Service{Config: c})
	s.touch()
	now := time.Now()
	if s.idleCheck(context.Background(), now.Add(4*time.Minute)) {
		t.Fatal("freed memory before the idle limit")
	}
	release := s.hold()
	if s.idleCheck(context.Background(), now.Add(time.Hour)) {
		t.Fatal("freed memory while a client was connected")
	}
	release()
	later := time.Now().Add(6 * time.Minute)
	if !s.idleCheck(context.Background(), later) || !s.idleCheck(context.Background(), later.Add(time.Minute)) {
		t.Fatal("did not free memory on each check after the idle limit")
	}
	if session.idles.Load() != 2 {
		t.Fatalf("Idle ran %d times, want 2", session.idles.Load())
	}
}
