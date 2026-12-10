// Package containerio runs Git History's container program for the host
// backend. The command and its arguments are fixed; browser input is written
// to stdin as JSON and never becomes a program argument or shell text.
package containerio

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"futrx.local/catalog/applications/git-history/backend/config"
)

// Exit statuses of backend/container/internal/cli.
const (
	exitInvalid  = 3
	exitDirty    = 4
	exitConflict = 5
)

// ErrTooLarge is output past the caller's limit.
var ErrTooLarge = errors.New("result exceeds the size limit")

// Request is the JSON the container program reads on stdin.
type Request struct {
	Repo              string `json:"repo,omitempty"`
	SHA               string `json:"sha,omitempty"`
	Limit             int    `json:"limit,omitempty"`
	CheckpointMessage string `json:"checkpointMessage,omitempty"`
}

// InvalidError is a request the container refused, with its reason.
type InvalidError struct{ Message string }

func (e *InvalidError) Error() string { return e.Message }

// ConflictError is Git refusing a checkpoint or a checkout.
type ConflictError struct{ Message string }

func (e *ConflictError) Error() string { return e.Message }

// DirtyError is a switch refused because the working tree has changes. Output
// holds the container's JSON list of those changes.
type DirtyError struct{ Output []byte }

func (e *DirtyError) Error() string { return "dirty working tree" }

// Runner runs one container command and returns its stdout.
type Runner func(ctx context.Context, container, command string, request Request, limit int64) ([]byte, error)

// Run executes the Git History program in container through `lxc exec`.
func Run(ctx context.Context, container, command string, request Request, limit int64) ([]byte, error) {
	input, err := json.Marshal(request)
	if err != nil {
		return nil, err
	}
	stdout := &limitedBuffer{limit: limit}
	stderr := &truncatingBuffer{limit: 4096}
	process := exec.CommandContext(ctx, "lxc", "exec", container, "--", config.ContainerCommand, command)
	process.Stdin = bytes.NewReader(input)
	process.Stdout = stdout
	process.Stderr = stderr
	process.WaitDelay = time.Second
	err = process.Run()
	if stdout.exceeded {
		return nil, ErrTooLarge
	}
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, commandError(err, stdout.buffer.Bytes(), stderr.buffer.String())
	}
	return stdout.buffer.Bytes(), nil
}

func commandError(err error, stdout []byte, stderr string) error {
	message := strings.TrimSpace(stderr)
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		switch exit.ExitCode() {
		case exitInvalid:
			return &InvalidError{Message: message}
		case exitDirty:
			return &DirtyError{Output: stdout}
		case exitConflict:
			return &ConflictError{Message: message}
		}
	}
	return fmt.Errorf("git-history in project container: %w: %s", err, message)
}

// limitedBuffer fails the write that would exceed limit, which stops the
// copy from the container instead of buffering an unbounded result.
type limitedBuffer struct {
	limit    int64
	buffer   bytes.Buffer
	exceeded bool
}

func (b *limitedBuffer) Write(data []byte) (int, error) {
	if int64(b.buffer.Len()+len(data)) > b.limit {
		b.exceeded = true
		return 0, ErrTooLarge
	}
	return b.buffer.Write(data)
}

// truncatingBuffer keeps the start of a diagnostic stream and accepts the rest
// unread, so a chatty failure cannot turn into a write error.
type truncatingBuffer struct {
	limit  int
	buffer bytes.Buffer
}

func (b *truncatingBuffer) Write(data []byte) (int, error) {
	if room := b.limit - b.buffer.Len(); room > 0 {
		b.buffer.Write(data[:min(room, len(data))])
	}
	return len(data), nil
}
