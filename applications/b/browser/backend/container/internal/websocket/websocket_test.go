package websocket

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// clientFrame is a frame as a browser sends it: masked.
func clientFrame(payload string, opcode int, fin bool) []byte {
	body := []byte(payload)
	var frame []byte
	first := byte(opcode)
	if fin {
		first |= 0x80
	}
	frame = append(frame, first)
	switch {
	case len(body) < 126:
		frame = append(frame, 0x80|byte(len(body)))
	case len(body) < 65536:
		frame = append(frame, 0x80|126)
		frame = binary.BigEndian.AppendUint16(frame, uint16(len(body)))
	default:
		frame = append(frame, 0x80|127)
		frame = binary.BigEndian.AppendUint64(frame, uint64(len(body)))
	}
	mask := []byte{1, 2, 3, 4}
	frame = append(frame, mask...)
	for i, b := range body {
		frame = append(frame, b^mask[i&3])
	}
	return frame
}

// serverConn returns the server end of a pipe and the raw client end.
func serverConn(t *testing.T, maxBytes int) (*Conn, net.Conn) {
	t.Helper()
	server, client := net.Pipe()
	t.Cleanup(func() { server.Close(); client.Close() })
	return &Conn{conn: server, reader: bufio.NewReader(server), maxBytes: maxBytes}, client
}

func TestEncodeFrameUsesShortAndExtendedLengths(t *testing.T) {
	for _, tc := range []struct {
		length, marker, header int
	}{{5, 5, 2}, {126, 126, 4}, {65536, 127, 10}} {
		frame := encodeFrame(Binary, make([]byte, tc.length))
		if frame[0] != 0x82 || int(frame[1]) != tc.marker || len(frame) != tc.header+tc.length {
			t.Errorf("length %d: header % x, frame length %d", tc.length, frame[:2], len(frame))
		}
	}
}

func TestReadMessageUnmasksAndJoinsFragments(t *testing.T) {
	conn, client := serverConn(t, 1<<20)
	go func() {
		client.Write(clientFrame("frag", 1, false))
		client.Write(clientFrame("mented", opContinuation, true))
	}()
	opcode, message, err := conn.ReadMessage()
	if err != nil || opcode != 1 || string(message) != "fragmented" {
		t.Fatalf("got %d %q %v", opcode, message, err)
	}
}

func TestReadMessageAnswersPingsAndCloses(t *testing.T) {
	conn, client := serverConn(t, 1<<20)
	go client.Write(append(clientFrame("ping", opPing, true), clientFrame("", opClose, true)...))
	replies := make(chan []byte, 1)
	go func() {
		buffer := make([]byte, 64)
		var got []byte
		for len(got) < 8 {
			n, err := client.Read(buffer)
			got = append(got, buffer[:n]...)
			if err != nil {
				break
			}
		}
		replies <- got
	}()
	_, _, err := conn.ReadMessage()
	if !errors.Is(err, io.EOF) {
		t.Fatalf("close frame returned %v", err)
	}
	got := <-replies
	if !bytes.HasPrefix(got, []byte{0x8a, 4, 'p', 'i', 'n', 'g', 0x88, 0}) {
		t.Fatalf("expected a pong then a close, got % x", got)
	}
	if conn.WriteMessage(Binary, nil) == nil {
		t.Fatal("connection is still open after the close frame")
	}
}

func TestReadMessageRefusesOversizedAndUnmaskedFrames(t *testing.T) {
	conn, client := serverConn(t, 1<<20)
	header := []byte{0x81, 0xff}
	header = binary.BigEndian.AppendUint64(header, 1<<20+1)
	go client.Write(header)
	if _, _, err := conn.ReadMessage(); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("oversized frame returned %v", err)
	}

	conn, client = serverConn(t, 1<<20)
	go client.Write([]byte{0x81, 2, 'h', 'i'})
	if _, _, err := conn.ReadMessage(); !errors.Is(err, errUnmasked) {
		t.Fatalf("unmasked frame returned %v", err)
	}
}

func TestAcceptCompletesTheHandshakeAndExchangesMessages(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := Accept(w, r, 1<<20)
		if err != nil {
			t.Errorf("accept: %v", err)
			return
		}
		defer conn.Close()
		opcode, message, err := conn.ReadMessage()
		if err == nil {
			conn.WriteMessage(opcode, append([]byte("echo:"), message...))
		}
	}))
	defer server.Close()
	conn, err := net.Dial("tcp", strings.TrimPrefix(server.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(5 * time.Second))
	key := "dGhlIHNhbXBsZSBub25jZQ=="
	io.WriteString(conn, "GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: "+key+"\r\nSec-WebSocket-Version: 13\r\n\r\n")
	reader := bufio.NewReader(conn)
	response, err := http.ReadResponse(reader, nil)
	if err != nil || response.StatusCode != http.StatusSwitchingProtocols || response.Header.Get("Sec-WebSocket-Accept") != "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=" {
		t.Fatalf("handshake: %v %+v", err, response)
	}
	conn.Write(clientFrame("hello", Binary, true))
	reply := make([]byte, 2+len("echo:hello"))
	if _, err := io.ReadFull(reader, reply); err != nil || !bytes.Equal(reply, append([]byte{0x82, 10}, "echo:hello"...)) {
		t.Fatalf("reply % x %v", reply, err)
	}
}
