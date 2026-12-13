package service

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"futrx.local/catalog/applications/browser/backend/container/internal/rules"
)

// wsClient is a minimal browser-side WebSocket for the tests.
type wsClient struct {
	conn   net.Conn
	reader *bufio.Reader
}

func dialWS(t *testing.T, server *httptest.Server, path string) *wsClient {
	t.Helper()
	conn, err := net.Dial("tcp", strings.TrimPrefix(server.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	conn.SetDeadline(time.Now().Add(5 * time.Second))
	io.WriteString(conn, "GET "+path+" HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"+
		"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n")
	reader := bufio.NewReader(conn)
	if response, err := http.ReadResponse(reader, nil); err != nil || response.StatusCode != http.StatusSwitchingProtocols {
		t.Fatalf("handshake for %s: %v %v", path, err, response)
	}
	return &wsClient{conn: conn, reader: reader}
}

func (c *wsClient) send(t *testing.T, payload []byte) {
	t.Helper()
	frame := []byte{0x81}
	switch n := len(payload); {
	case n < 126:
		frame = append(frame, 0x80|byte(n))
	case n < 1<<16:
		frame = binary.BigEndian.AppendUint16(append(frame, 0x80|126), uint16(n))
	default:
		frame = binary.BigEndian.AppendUint64(append(frame, 0x80|127), uint64(n))
	}
	mask := []byte{1, 2, 3, 4}
	frame = append(frame, mask...)
	for i, b := range payload {
		frame = append(frame, b^mask[i&3])
	}
	c.conn.Write(frame)
}

func (c *wsClient) receive(t *testing.T, into any) {
	t.Helper()
	header := make([]byte, 2)
	if _, err := io.ReadFull(c.reader, header); err != nil {
		t.Fatal(err)
	}
	length := int(header[1] & 0x7f)
	switch length {
	case 126:
		extended := make([]byte, 2)
		io.ReadFull(c.reader, extended)
		length = int(binary.BigEndian.Uint16(extended))
	case 127:
		extended := make([]byte, 8)
		io.ReadFull(c.reader, extended)
		length = int(binary.BigEndian.Uint64(extended))
	}
	payload := make([]byte, length)
	io.ReadFull(c.reader, payload)
	if state, ok := into.(*instructionsState); ok {
		*state = instructionsState{}
	}
	if err := json.Unmarshal(payload, into); err != nil {
		t.Fatalf("%v: %s", err, payload)
	}
}

func TestTheDrawerReadsAndReplacesTheProjectsRules(t *testing.T) {
	c := settings(t)
	c.Session.StateDir = t.TempDir()
	server := httptest.NewServer((&fakeSession{}).service(&Service{Config: c}))
	defer server.Close()
	client := dialWS(t, server, "/instructions")

	var state instructionsState
	client.receive(t, &state)
	if state.Custom || state.Text != rules.Default || state.Defaults != rules.Default {
		t.Fatalf("a new project should show the default rules: %+v", state)
	}
	client.send(t, []byte(`{"text":"Agents may post to our own blog without asking."}`))
	client.receive(t, &state)
	if !state.Saved || !state.Custom || !strings.Contains(state.Text, "own blog") {
		t.Fatalf("save: %+v", state)
	}
	if raw, _ := os.ReadFile(filepath.Join(c.Session.StateDir, c.Rules.File)); !strings.Contains(string(raw), "own blog") {
		t.Fatalf("the rules file agents read holds %q", raw)
	}
	client.send(t, []byte(`{"text":""}`))
	client.receive(t, &state)
	if !state.Saved || state.Custom || state.Text != rules.Default {
		t.Fatalf("clearing the rules must bring back the defaults: %+v", state)
	}
	client.send(t, []byte(`{"text":"`+strings.Repeat("x", c.Rules.MaxBytes+1)+`"}`))
	client.receive(t, &state)
	if state.Saved || state.Error == "" {
		t.Fatalf("oversized rules were accepted: %+v", state)
	}
}

func TestToolsThatFindChromeOnTheirOwnFindThisOne(t *testing.T) {
	c := settings(t)
	c.Discovery.File = filepath.Join(t.TempDir(), "google-chrome", "DevToolsActivePort")
	if err := (&Service{Config: c}).writeDiscovery(); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(c.Discovery.File)
	if want := "9222\n/devtools/browser/remote-browser\n"; string(raw) != want {
		t.Fatalf("DevToolsActivePort = %q, want %q", raw, want)
	}
}

func TestAnyBrowserPathReachesTheRunningChrome(t *testing.T) {
	var asked string
	chrome := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/json/version" {
			io.WriteString(w, `{"webSocketDebuggerUrl":"ws://`+r.Host+`/devtools/browser/live-id"}`)
			return
		}
		asked = r.URL.Path
		io.WriteString(w, "chrome")
	}))
	defer chrome.Close()
	c := settings(t)
	c.Ports.Chrome, _ = strconv.Atoi(chrome.URL[strings.LastIndex(chrome.URL, ":")+1:])
	s := (&fakeSession{}).service(&Service{Config: c})
	listener, _ := net.Listen("tcp", "127.0.0.1:0")
	defer listener.Close()
	go s.serveCDP(listener)

	for path, want := range map[string]string{
		"/devtools/browser/remote-browser": "/devtools/browser/live-id",
		"/devtools/page/ABC":               "/devtools/page/ABC",
	} {
		response, err := http.Get("http://" + listener.Addr().String() + path)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if asked != want {
			t.Errorf("%s reached Chrome as %s, want %s", path, asked, want)
		}
	}
}
