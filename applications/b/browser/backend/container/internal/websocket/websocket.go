// Package websocket is the server side of RFC 6455 that the drawer's display
// connection needs: no extensions, no subprotocols. Go's standard library has
// no WebSocket, and a container program builds with the standard library.
package websocket

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"sync"
	"time"
)

// Message opcodes.
const (
	Text   = 1
	Binary = 2
)

const (
	opContinuation = 0
	opClose        = 8
	opPing         = 9
	opPong         = 10
	writeTimeout   = 30 * time.Second
)

var (
	// ErrTooLarge is returned when a message exceeds the connection's limit.
	ErrTooLarge = errors.New("websocket: message too large")
	// A server must treat an unmasked client frame as a protocol error.
	errUnmasked = errors.New("websocket: unmasked client frame")
)

// Conn is one WebSocket connection. Reads must come from one goroutine;
// writes may come from any.
type Conn struct {
	conn     net.Conn
	reader   *bufio.Reader
	maxBytes int
	writeMu  sync.Mutex
}

// Accept completes a client's upgrade request. maxBytes bounds every message
// the client may send.
func Accept(w http.ResponseWriter, r *http.Request, maxBytes int) (*Conn, error) {
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" {
		return nil, errors.New("websocket: missing Sec-WebSocket-Key")
	}
	hijacker, ok := w.(http.Hijacker)
	if !ok {
		return nil, errors.New("websocket: connection cannot be hijacked")
	}
	conn, buffered, err := hijacker.Hijack()
	if err != nil {
		return nil, err
	}
	_ = conn.SetDeadline(time.Time{})
	accept := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
	fmt.Fprintf(buffered, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n",
		base64.StdEncoding.EncodeToString(accept[:]))
	if err := buffered.Flush(); err != nil {
		conn.Close()
		return nil, err
	}
	return &Conn{conn: conn, reader: buffered.Reader, maxBytes: maxBytes}, nil
}

// ReadMessage returns the next complete data message, answering pings and
// joining fragments on the way. A close frame is answered and returns io.EOF.
func (c *Conn) ReadMessage() (int, []byte, error) {
	var message []byte
	opcode := 0
	for {
		fin, op, payload, err := c.readFrame(len(message))
		if err != nil {
			return 0, nil, err
		}
		switch op {
		case opClose:
			_ = c.writeFrame(opClose, nil)
			c.Close()
			return 0, nil, io.EOF
		case opPing:
			if err := c.writeFrame(opPong, payload); err != nil {
				return 0, nil, err
			}
			continue
		case opPong:
			continue
		case opContinuation:
		default:
			opcode = op
		}
		message = append(message, payload...)
		if fin {
			return opcode, message, nil
		}
	}
}

func (c *Conn) readFrame(buffered int) (fin bool, op int, payload []byte, err error) {
	var header [2]byte
	if _, err := io.ReadFull(c.reader, header[:]); err != nil {
		return false, 0, nil, err
	}
	fin, op = header[0]&0x80 != 0, int(header[0]&0x0f)
	length := uint64(header[1] & 0x7f)
	if length >= 126 {
		size := 2
		if length == 127 {
			size = 8
		}
		extended := make([]byte, 8)
		if _, err := io.ReadFull(c.reader, extended[8-size:]); err != nil {
			return false, 0, nil, err
		}
		length = binary.BigEndian.Uint64(extended)
	}
	if header[1]&0x80 == 0 {
		c.Close()
		return false, 0, nil, errUnmasked
	}
	if uint64(buffered)+length > uint64(c.maxBytes) {
		c.Close()
		return false, 0, nil, ErrTooLarge
	}
	var mask [4]byte
	if _, err := io.ReadFull(c.reader, mask[:]); err != nil {
		return false, 0, nil, err
	}
	payload = make([]byte, length)
	if _, err := io.ReadFull(c.reader, payload); err != nil {
		return false, 0, nil, err
	}
	for i := range payload {
		payload[i] ^= mask[i&3]
	}
	return fin, op, payload, nil
}

// WriteMessage sends one unfragmented data message.
func (c *Conn) WriteMessage(opcode int, payload []byte) error {
	return c.writeFrame(opcode, payload)
}

func (c *Conn) writeFrame(opcode int, payload []byte) error {
	frame := encodeFrame(opcode, payload)
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	_ = c.conn.SetWriteDeadline(time.Now().Add(writeTimeout))
	_, err := c.conn.Write(frame)
	return err
}

// encodeFrame builds a final, unmasked frame, as a server sends.
func encodeFrame(opcode int, payload []byte) []byte {
	frame := []byte{0x80 | byte(opcode)}
	switch length := len(payload); {
	case length < 126:
		frame = append(frame, byte(length))
	case length < 1<<16:
		frame = binary.BigEndian.AppendUint16(append(frame, 126), uint16(length))
	default:
		frame = binary.BigEndian.AppendUint64(append(frame, 127), uint64(length))
	}
	return append(frame, payload...)
}

// Close closes the connection without a closing handshake.
func (c *Conn) Close() error { return c.conn.Close() }
