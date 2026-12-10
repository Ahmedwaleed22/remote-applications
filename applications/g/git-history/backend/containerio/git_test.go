package containerio

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fakeLXC puts an `lxc` on PATH that records its arguments and stdin, then
// answers as the container program would.
func fakeLXC(t *testing.T, body string) (record string) {
	t.Helper()
	dir := t.TempDir()
	record = filepath.Join(dir, "record")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > " + record + ".args\ncat > " + record + ".stdin\n" + body + "\n"
	if err := os.WriteFile(filepath.Join(dir, "lxc"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	return record
}

func TestRunPassesBrowserInputOnStdinOnly(t *testing.T) {
	record := fakeLXC(t, `printf '{"ok":true}'`)
	output, err := Run(context.Background(), "project-demo", "checkout", Request{Repo: "a b; rm -rf /", SHA: "abc1234", CheckpointMessage: "$(id)"}, 1024)
	if err != nil || string(output) != `{"ok":true}` {
		t.Fatalf("Run = %q, %v", output, err)
	}
	args, _ := os.ReadFile(record + ".args")
	if string(args) != "exec\nproject-demo\n--\n/usr/local/bin/git-history\ncheckout\n" {
		t.Fatalf("lxc arguments = %q", args)
	}
	stdin, _ := os.ReadFile(record + ".stdin")
	if string(stdin) != `{"repo":"a b; rm -rf /","sha":"abc1234","checkpointMessage":"$(id)"}` {
		t.Fatalf("stdin = %q", stdin)
	}
}

func TestRunMapsContainerExitStatuses(t *testing.T) {
	fakeLXC(t, "echo 'not a git repository' >&2; exit 3")
	var invalid *InvalidError
	if _, err := Run(context.Background(), "project-demo", "commits", Request{}, 1024); !errors.As(err, &invalid) || invalid.Message != "not a git repository" {
		t.Fatalf("exit 3 = %v", err)
	}

	fakeLXC(t, `printf '{"dirtyFiles":["M a"]}'; exit 4`)
	var dirty *DirtyError
	if _, err := Run(context.Background(), "project-demo", "checkout", Request{}, 1024); !errors.As(err, &dirty) || string(dirty.Output) != `{"dirtyFiles":["M a"]}` {
		t.Fatalf("exit 4 = %v", err)
	}

	fakeLXC(t, "echo 'git checkout: would be overwritten' >&2; exit 5")
	var conflict *ConflictError
	if _, err := Run(context.Background(), "project-demo", "checkout", Request{}, 1024); !errors.As(err, &conflict) || !strings.Contains(conflict.Message, "overwritten") {
		t.Fatalf("exit 5 = %v", err)
	}

	fakeLXC(t, "echo 'Error: Instance is not running' >&2; exit 1")
	if _, err := Run(context.Background(), "project-demo", "repos", Request{}, 1024); err == nil ||
		!strings.Contains(err.Error(), "Instance is not running") {
		t.Fatalf("lxc failure = %v", err)
	}
}

func TestRunRefusesOutputPastTheLimit(t *testing.T) {
	fakeLXC(t, "head -c 4096 /dev/zero")
	if _, err := Run(context.Background(), "project-demo", "diff", Request{}, 1024); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("oversized output = %v", err)
	}
}
