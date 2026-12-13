package session

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"futrx.local/catalog/applications/browser/backend/container/internal/config"
)

// testSession is the session from the built-in config.json, with its state
// and control group in temporary directories.
func testSession(t *testing.T) *Session {
	t.Helper()
	c, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	c.Session.StateDir = t.TempDir()
	s := New(c)
	s.cgroup = t.TempDir()
	return s
}

// fakeSystem records commands and plays a unit that becomes active once
// systemd-run has started it.
type fakeSystem struct {
	commands []string
	active   bool
	ready    int // DevToolsReady calls until DevTools answer; -1 never
}

func (f *fakeSystem) install(t *testing.T) {
	t.Helper()
	command = func(_ context.Context, name string, args ...string) error {
		line := name + " " + strings.Join(args, " ")
		f.commands = append(f.commands, line)
		switch {
		case name == "systemd-run":
			f.active = true
		case strings.HasPrefix(line, "systemctl is-active") && !f.active:
			return context.Canceled // any error: inactive
		}
		return nil
	}
	devToolsReady = func(context.Context, int) bool {
		if f.ready < 0 {
			f.active = false // the unit died
			return false
		}
		f.ready--
		return f.ready < 0
	}
}

func (f *fakeSystem) ran(prefix string) string {
	for _, line := range f.commands {
		if strings.HasPrefix(line, prefix) {
			return line
		}
	}
	return ""
}

func TestStartRunsTheSessionUnitAsTheBrowserUser(t *testing.T) {
	system := &fakeSystem{ready: 2}
	system.install(t)
	s := testSession(t)
	if err := s.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	c := s.config.Session
	for _, folder := range append([]string{"profile"}, c.Folders...) {
		if info, err := os.Stat(filepath.Join(c.StateDir, folder)); err != nil || !info.IsDir() {
			t.Errorf("%s was not created in %s", folder, c.StateDir)
		}
	}
	if system.ran("chown -R "+c.User+": "+c.StateDir) == "" {
		t.Error("the profile was not given back to the browser user")
	}
	unit := system.ran("systemd-run")
	for _, want := range []string{"--unit=" + c.Unit, "--uid=" + c.User, "RuntimeDirectory=" + c.Unit, "KillMode=mixed",
		"TasksMax=1200", "--setenv=HOME=" + c.StateDir, " session"} {
		if !strings.Contains(unit, want) {
			t.Errorf("systemd-run lacks %q: %s", want, unit)
		}
	}
	for _, kill := range []string{"MemoryMax=", "MemoryHigh=", "OOMScoreAdjust=", "OOMPolicy=", "CPUQuota="} {
		if strings.Contains(unit, kill) {
			t.Errorf("Chrome must not be killed or throttled for resources, but the unit sets %s: %s", kill, unit)
		}
	}
}

func TestStartLeavesARunningSessionAlone(t *testing.T) {
	system := &fakeSystem{active: true, ready: 0}
	system.install(t)
	if err := testSession(t).Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if system.ran("systemd-run") != "" || system.ran("chown") != "" {
		t.Fatalf("a running session was started again: %q", system.commands)
	}
}

func TestStartReportsASessionThatDies(t *testing.T) {
	system := &fakeSystem{ready: -1}
	system.install(t)
	s := testSession(t)
	if err := s.Start(context.Background()); err == nil || !strings.Contains(err.Error(), "journalctl -u "+s.config.Session.Unit) {
		t.Fatalf("err = %v", err)
	}
}

func TestChromeRestoresItsSessionAndServesDevToolsOnLoopback(t *testing.T) {
	s := testSession(t)
	args := s.chromeArguments()
	for _, want := range []string{"--user-data-dir=" + s.profile(), "--restore-last-session", "--remote-debugging-port=9223", "--enable-low-end-device-mode"} {
		if !slices.Contains(args, want) {
			t.Errorf("Chrome lacks %s: %q", want, args)
		}
	}
	if slices.Contains(args, "--no-sandbox") || slices.Contains(args, "--headless") {
		t.Errorf("Chrome must run headed with its sandbox: %q", args)
	}
}

func TestTheDisplayServesVNCOnlyOnItsSocketAndSendsOnlyCopies(t *testing.T) {
	s := testSession(t)
	args := strings.Join(s.xvncArguments(), " ")
	for _, want := range []string{"-rfbport -1", "-rfbunixpath " + s.VNCSocket(), "-rfbunixmode 0600", "-nolisten tcp", "-SendPrimary=0"} {
		if !strings.Contains(args, want) {
			t.Errorf("Xvnc lacks %s: %s", want, args)
		}
	}
}

func TestReclaimAsksForAllOfTheSessionsMemory(t *testing.T) {
	s := testSession(t)
	if err := s.Reclaim(context.Background()); err != nil {
		t.Fatalf("a session that has not started: %v", err)
	}
	os.WriteFile(filepath.Join(s.cgroup, "memory.current"), []byte("363245568\n"), 0o644)
	if err := s.Reclaim(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(filepath.Join(s.cgroup, "memory.reclaim")); string(got) != "363245568" {
		t.Fatalf("memory.reclaim = %q", got)
	}
}

func TestTheVNCSocketIsInTheUnitsRuntimeDirectory(t *testing.T) {
	s := testSession(t)
	if got, want := s.VNCSocket(), "/run/"+s.config.Session.Unit+"/vnc.sock"; got != want {
		t.Fatalf("VNCSocket = %s, want %s (systemd creates RuntimeDirectory=%s)", got, want, s.config.Session.Unit)
	}
}
