// Package session runs the project's headed Chrome. One transient systemd
// unit, as the unprivileged browser user, holds the whole session: TigerVNC's
// Xvnc (an X display that is also the VNC server the drawer shows), a window
// manager that keeps Chrome's window filling the display, and Chrome with
// DevTools on loopback. Once started it keeps running; while nobody uses it,
// Reclaim moves its memory out instead of stopping it. Every setting comes
// from config.json.
package session

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"futrx.local/catalog/applications/browser/backend/container/internal/config"
)

// command runs a program to completion; tests replace it.
var command = func(ctx context.Context, name string, args ...string) error {
	output, err := exec.CommandContext(ctx, name, args...).CombinedOutput()
	if err != nil && len(output) > 0 {
		return fmt.Errorf("%s: %w: %s", name, err, bytes.TrimSpace(output))
	}
	return err
}

// devToolsReady reports whether Chrome's DevTools answer; tests replace it.
var devToolsReady = func(ctx context.Context, port int) bool {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	request, _ := http.NewRequestWithContext(ctx, http.MethodGet, "http://127.0.0.1:"+strconv.Itoa(port)+"/json/version", nil)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return false
	}
	response.Body.Close()
	return response.StatusCode == http.StatusOK
}

// Session is the browser session as config.json describes it.
type Session struct {
	config config.Config
	// cgroup is the unit's control group, as the container sees it.
	cgroup string
}

// New returns the session for c.
func New(c config.Config) *Session {
	return &Session{config: c, cgroup: "/sys/fs/cgroup/system.slice/" + c.Session.Unit + ".service"}
}

// VNCSocket is where the display takes VNC connections; only root and the
// browser user can open it.
func (s *Session) VNCSocket() string {
	return "/run/" + s.config.Session.Unit + "/vnc.sock"
}

func (s *Session) display() string { return ":" + strconv.Itoa(s.config.Display.Number) }
func (s *Session) profile() string { return filepath.Join(s.config.Session.StateDir, "profile") }

// Start starts the session unless it runs, and waits for Chrome's DevTools.
func (s *Session) Start(ctx context.Context) error {
	if !s.active(ctx) {
		self, err := os.Executable()
		if err != nil {
			return err
		}
		// The profile, and the folders agents keep their browser work in.
		// Remote gives the workspace to root whenever the container starts,
		// so all of it goes back to the browser user below.
		if err := os.MkdirAll(s.profile(), 0o700); err != nil {
			return err
		}
		for _, folder := range s.config.Session.Folders {
			if err := os.MkdirAll(filepath.Join(s.config.Session.StateDir, folder), 0o755); err != nil {
				return err
			}
		}
		if err := command(ctx, "chown", "-R", s.config.Session.User+":", s.config.Session.StateDir); err != nil {
			return err
		}
		if err := command(ctx, "systemd-run", s.unitArguments(self)...); err != nil {
			return err
		}
	}
	for !devToolsReady(ctx, s.config.Ports.Chrome) {
		if !s.active(ctx) {
			return errors.New("Chrome stopped while starting; see journalctl -u " + s.config.Session.Unit)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(500 * time.Millisecond):
		}
	}
	return nil
}

// Reclaim asks the kernel to move the session's memory to swap, as much as
// it can. Chrome keeps running with its tabs, and pages come back as they
// are used. Without swap only cached files can go.
func (s *Session) Reclaim(context.Context) error {
	current, err := os.ReadFile(filepath.Join(s.cgroup, "memory.current"))
	if errors.Is(err, os.ErrNotExist) {
		return nil // not started
	}
	if err != nil {
		return err
	}
	err = os.WriteFile(filepath.Join(s.cgroup, "memory.reclaim"), bytes.TrimSpace(current), 0o644)
	if errors.Is(err, syscall.EAGAIN) {
		return nil // it moved what it could
	}
	return err
}

func (s *Session) active(ctx context.Context) bool {
	return command(ctx, "systemctl", "is-active", "--quiet", s.config.Session.Unit+".service") == nil
}

func (s *Session) unitArguments(self string) []string {
	unit := s.config.Session.Unit
	return []string{
		"--quiet", "--collect", "--unit=" + unit, "--service-type=exec", "--uid=" + s.config.Session.User,
		"-p", "RuntimeDirectory=" + unit, "-p", "RuntimeDirectoryMode=0700",
		// Stopping signals only Run, which closes Chrome before its display.
		"-p", "KillMode=mixed",
		// No memory or CPU limit: a memory limit would have the kernel kill
		// Chrome, and the person's tabs with it. Past TasksMax Chrome cannot
		// start threads; it is not killed.
		"-p", "TasksMax=" + strconv.Itoa(s.config.Session.MaxTasks),
		"--setenv=HOME=" + s.config.Session.StateDir,
		self, "session",
	}
}

// Run is the session itself, as systemd starts it: the display, then the
// window manager and Chrome on it. It returns when any of them exits, or
// when ctx ends, stopping the others in reverse order.
func (s *Session) Run(ctx context.Context) error {
	number := strconv.Itoa(s.config.Display.Number)
	xSocket := "/tmp/.X11-unix/X" + number
	// A killed session leaves the display's lock and socket and Chrome's
	// profile lock behind, and both refuse to start over them.
	for _, stale := range []string{"/tmp/.X" + number + "-lock", xSocket,
		filepath.Join(s.profile(), "SingletonLock"), filepath.Join(s.profile(), "SingletonCookie"), filepath.Join(s.profile(), "SingletonSocket")} {
		os.Remove(stale)
	}
	exited := make(chan error, 3)
	var started []*process
	defer func() {
		for i := len(started) - 1; i >= 0; i-- {
			started[i].stop(s.config.Session.StopTimeout.Std())
		}
	}()
	start := func(name string, args ...string) error {
		p, err := startProcess(name, args, s.display(), exited)
		if err == nil {
			started = append(started, p)
		}
		return err
	}
	if err := start("Xvnc", s.xvncArguments()...); err != nil {
		return err
	}
	for {
		if _, err := os.Stat(xSocket); err == nil {
			break
		}
		select {
		case <-ctx.Done():
			return nil
		case err := <-exited:
			return err
		case <-time.After(100 * time.Millisecond):
		}
	}
	if err := start("matchbox-window-manager", "-use_titlebar", "no"); err != nil {
		return err
	}
	if err := start(s.config.Chrome.Binary, s.chromeArguments()...); err != nil {
		return err
	}
	select {
	case <-ctx.Done():
		return nil
	case err := <-exited:
		return err
	}
}

// xvncArguments start the display with VNC only on its Unix socket, which
// only root can open. Only what Chrome copies reaches the drawers'
// clipboards, not every selection (SendPrimary).
func (s *Session) xvncArguments() []string {
	d := s.config.Display
	return []string{s.display(), "-geometry", fmt.Sprintf("%dx%d", d.Width, d.Height), "-depth", strconv.Itoa(d.Depth),
		"-nolisten", "tcp", "-rfbport", "-1", "-rfbunixpath", s.VNCSocket(), "-rfbunixmode", "0600", "-SecurityTypes", "None",
		"-SendPrimary=0"}
}

// chromeArguments are the profile and DevTools port, then config.json's flags.
func (s *Session) chromeArguments() []string {
	return append([]string{
		"--user-data-dir=" + s.profile(),
		"--remote-debugging-port=" + strconv.Itoa(s.config.Ports.Chrome),
	}, s.config.Chrome.Flags...)
}

type process struct {
	cmd  *exec.Cmd
	done chan struct{}
}

func startProcess(name string, args []string, display string, exited chan<- error) (*process, error) {
	cmd := exec.Command(name, args...)
	cmd.Env = append(os.Environ(), "DISPLAY="+display)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	p := &process{cmd: cmd, done: make(chan struct{})}
	go func() {
		err := cmd.Wait()
		close(p.done)
		exited <- fmt.Errorf("%s exited: %v", filepath.Base(name), err)
	}()
	return p, nil
}

// stop asks the process to end, and kills it if it has not within timeout.
func (p *process) stop(timeout time.Duration) {
	_ = p.cmd.Process.Signal(syscall.SIGTERM)
	select {
	case <-p.done:
	case <-time.After(timeout):
		_ = p.cmd.Process.Kill()
		<-p.done
	}
}
