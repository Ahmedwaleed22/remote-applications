package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"futrx.local/catalog/applications/git-history/backend/container/internal/history"
)

type fakeService struct {
	err      error
	commits  history.Commits
	request  history.CheckoutInput
	repo     string
	limit    int
	diffSHA  string
	calledBy string
}

func (f *fakeService) Repositories(context.Context) (history.Repositories, error) {
	f.calledBy = "repos"
	return history.Repositories{WorkspaceRoot: "/workspace", Repos: []history.Repository{{ID: "."}}}, f.err
}

func (f *fakeService) Commits(_ context.Context, repo string, limit int) (history.Commits, error) {
	f.calledBy, f.repo, f.limit = "commits", repo, limit
	return f.commits, f.err
}

func (f *fakeService) Diff(_ context.Context, repo, sha string) (history.Diff, error) {
	f.calledBy, f.repo, f.diffSHA = "diff", repo, sha
	return history.Diff{}, f.err
}

func (f *fakeService) Checkout(_ context.Context, input history.CheckoutInput) (history.Checkout, error) {
	f.calledBy, f.request = "checkout", input
	return history.Checkout{}, f.err
}

func run(t *testing.T, service *fakeService, command, input string) (int, string, string) {
	t.Helper()
	var stdout, stderr bytes.Buffer
	status := Run(context.Background(), []string{command}, strings.NewReader(input), &stdout, &stderr, service)
	return status, stdout.String(), stderr.String()
}

func TestRequestsReachTheServiceFromStdin(t *testing.T) {
	service := &fakeService{}
	if status, _, _ := run(t, service, "commits", `{"repo":"packages/app","limit":100}`); status != ExitOK || service.repo != "packages/app" || service.limit != 100 {
		t.Fatalf("commits: status %d, service %+v", status, service)
	}
	if status, _, _ := run(t, service, "diff", `{"repo":".","sha":"abc1234"}`); status != ExitOK || service.diffSHA != "abc1234" {
		t.Fatalf("diff: status %d, service %+v", status, service)
	}
	status, _, _ := run(t, service, "checkout", `{"repo":".","sha":"abc1234","checkpointMessage":"keep"}`)
	if status != ExitOK || service.request != (history.CheckoutInput{Repo: ".", SHA: "abc1234", CheckpointMessage: "keep"}) {
		t.Fatalf("checkout: status %d, request %+v", status, service.request)
	}
	status, stdout, _ := run(t, service, "repos", "")
	var repositories history.Repositories
	if status != ExitOK || json.Unmarshal([]byte(stdout), &repositories) != nil || repositories.WorkspaceRoot != "/workspace" {
		t.Fatalf("repos: status %d, stdout %q", status, stdout)
	}
}

func TestUsageErrors(t *testing.T) {
	var stdout, stderr bytes.Buffer
	if status := Run(context.Background(), nil, strings.NewReader(""), &stdout, &stderr, &fakeService{}); status != ExitUsage {
		t.Fatalf("no command: status %d", status)
	}
	if status, _, _ := run(t, &fakeService{}, "rm", ""); status != ExitUsage {
		t.Fatalf("unknown command: status %d", status)
	}
	if status, _, _ := run(t, &fakeService{}, "commits", "{"); status != ExitUsage {
		t.Fatalf("malformed request: status %d", status)
	}
}

func TestFailuresMapToExitStatuses(t *testing.T) {
	invalid := fmt.Errorf("%w: not a git repository", history.ErrInvalidRequest)
	conflict := &history.ConflictError{Err: errors.New("git checkout: local changes")}
	for name, test := range map[string]struct {
		err    error
		status int
	}{
		"invalid":  {invalid, ExitInvalid},
		"conflict": {conflict, ExitConflict},
		"internal": {errors.New("git log: broken"), ExitInternal},
	} {
		t.Run(name, func(t *testing.T) {
			status, stdout, stderr := run(t, &fakeService{err: test.err}, "checkout", `{}`)
			if status != test.status || stdout != "" || !strings.Contains(stderr, test.err.Error()) {
				t.Fatalf("status %d stdout %q stderr %q", status, stdout, stderr)
			}
		})
	}
}

func TestADirtySwitchReportsItsFilesOnStdout(t *testing.T) {
	service := &fakeService{err: &history.DirtyWorkingTreeError{Files: []string{"M app.txt", "?? new.txt"}}}
	status, stdout, _ := run(t, service, "checkout", `{"repo":".","sha":"abc1234"}`)
	var result dirtyTree
	if status != ExitDirty || json.Unmarshal([]byte(stdout), &result) != nil || strings.Join(result.DirtyFiles, "|") != "M app.txt|?? new.txt" {
		t.Fatalf("status %d stdout %q", status, stdout)
	}
}
