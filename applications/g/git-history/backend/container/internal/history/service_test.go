package history_test

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"futrx.local/catalog/applications/git-history/backend/container/internal/config"
	"futrx.local/catalog/applications/git-history/backend/container/internal/gitcli"
	"futrx.local/catalog/applications/git-history/backend/container/internal/history"
)

func TestDiscoverySkipsToolHomesAndDependencies(t *testing.T) {
	for _, directory := range []string{".claude", ".codex", ".minimax", "node_modules"} {
		if !slices.Contains(config.SkippedDirectories, directory) {
			t.Fatalf("SkippedDirectories is missing %q", directory)
		}
	}
}

func TestRepositoriesListsRootFirstThenNestedByPath(t *testing.T) {
	workspace := newWorkspace(t)
	commitFile(t, workspace, "root.txt", "root\n", "root commit")
	nested := filepath.Join(workspace, "packages", "app")
	initRepository(t, nested)
	commitFile(t, nested, "app.txt", "app\n", "app commit")
	initRepository(t, filepath.Join(workspace, "node_modules", "dependency"))

	result, err := service(workspace).Repositories(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, repository := range result.Repos {
		ids = append(ids, repository.ID)
	}
	if strings.Join(ids, ",") != ".,packages/app" {
		t.Fatalf("repository ids = %v, want root then packages/app, without node_modules", ids)
	}
	if result.WorkspaceRoot != workspace || result.Repos[1].Path != nested || result.Repos[0].CurrentRef == "" {
		t.Fatalf("unexpected repositories: %+v", result)
	}
}

func TestRepositoryNamesResolveInsideTheWorkspace(t *testing.T) {
	workspace := newWorkspace(t)
	commitFile(t, workspace, "root.txt", "root\n", "root commit")
	nested := filepath.Join(workspace, "packages", "app")
	initRepository(t, nested)
	commitFile(t, nested, "app.txt", "app\n", "app commit")

	for _, name := range []string{"", ".", "packages/app", filepath.Join(workspace, "packages", "app")} {
		t.Run(name, func(t *testing.T) {
			if _, err := service(workspace).Commits(context.Background(), name, 10); err != nil {
				t.Fatalf("Commits(%q) error = %v", name, err)
			}
		})
	}
}

func TestRepositoryNamesOutsideTheWorkspaceAreRefused(t *testing.T) {
	workspace := newWorkspace(t)
	commitFile(t, workspace, "root.txt", "root\n", "root commit")
	outside := filepath.Join(filepath.Dir(workspace), "outside")
	initRepository(t, outside)
	commitFile(t, outside, "secret.txt", "secret\n", "outside commit")
	if err := os.Symlink(outside, filepath.Join(workspace, "linked")); err != nil {
		t.Fatal(err)
	}

	for _, name := range []string{"../outside", outside, "/etc", "linked", "missing"} {
		t.Run(name, func(t *testing.T) {
			_, err := service(workspace).Commits(context.Background(), name, 10)
			if !errors.Is(err, history.ErrInvalidRequest) {
				t.Fatalf("Commits(%q) error = %v, want ErrInvalidRequest", name, err)
			}
		})
	}
}

func TestCommitsAndDiffDescribeTheSelectedCommit(t *testing.T) {
	workspace := newWorkspace(t)
	commitFile(t, workspace, "app.txt", "one\n", "first")
	second := commitFile(t, workspace, "app.txt", "two\n", "second")
	svc := service(workspace)

	commits, err := svc.Commits(context.Background(), ".", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(commits.Commits) != 2 || commits.Commits[0].SHA != second || !commits.Commits[0].IsHead || commits.Commits[1].Subject != "first" {
		t.Fatalf("unexpected commits: %+v", commits.Commits)
	}

	diff, err := svc.Diff(context.Background(), ".", second[:7])
	if err != nil {
		t.Fatal(err)
	}
	if diff.Commit.SHA != second || diff.Truncated || !strings.Contains(diff.Diff, "-one\n+two") {
		t.Fatalf("unexpected diff: %+v", diff)
	}
	if _, err := svc.Diff(context.Background(), ".", "not-a-sha"); !errors.Is(err, history.ErrInvalidRequest) {
		t.Fatalf("invalid sha error = %v", err)
	}
	if _, err := svc.Diff(context.Background(), ".", "deadbeef"); !errors.Is(err, history.ErrInvalidRequest) {
		t.Fatalf("unknown sha error = %v", err)
	}
}

func TestCheckoutSwitchesACleanRepositoryToDetachedHead(t *testing.T) {
	workspace := newWorkspace(t)
	first := commitFile(t, workspace, "app.txt", "one\n", "first")
	commitFile(t, workspace, "app.txt", "two\n", "second")

	result, err := service(workspace).Checkout(context.Background(), history.CheckoutInput{Repo: ".", SHA: first})
	if err != nil {
		t.Fatal(err)
	}
	if result.Repo.CurrentSHA != first || result.Repo.CurrentRef != "detached" || result.CheckpointSHA != "" {
		t.Fatalf("unexpected checkout: %+v", result.Repo)
	}
	if content := readFile(t, filepath.Join(workspace, "app.txt")); content != "one\n" {
		t.Fatalf("working tree = %q, want the first commit", content)
	}
}

func TestCheckoutRefusesADirtyTreeUntilACheckpointIsNamed(t *testing.T) {
	workspace := newWorkspace(t)
	first := commitFile(t, workspace, "app.txt", "one\n", "first")
	commitFile(t, workspace, "app.txt", "two\n", "second")
	writeFile(t, filepath.Join(workspace, "app.txt"), "edited\n")
	writeFile(t, filepath.Join(workspace, "new.txt"), "new\n")
	svc := service(workspace)

	_, err := svc.Checkout(context.Background(), history.CheckoutInput{Repo: ".", SHA: first})
	var dirty *history.DirtyWorkingTreeError
	if !errors.As(err, &dirty) || strings.Join(dirty.Files, "|") != "M app.txt|?? new.txt" {
		t.Fatalf("dirty checkout error = %v (%+v)", err, dirty)
	}

	result, err := svc.Checkout(context.Background(), history.CheckoutInput{
		Repo: ".", SHA: first, CheckpointMessage: "  keep\n my edits  ",
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.CheckpointSHA == "" || result.Repo.CurrentSHA != first || result.Repo.Dirty {
		t.Fatalf("unexpected checkpoint checkout: %+v", result)
	}
	subject := strings.TrimSpace(git(t, workspace, "log", "-1", "--format=%s|%an|%ae", result.CheckpointSHA))
	if subject != "keep my edits|remote.futrx|checkpoint@remote.futrx.com" {
		t.Fatalf("checkpoint commit = %q", subject)
	}
	if content := git(t, workspace, "show", result.CheckpointSHA+":new.txt"); content != "new\n" {
		t.Fatalf("checkpoint is missing the untracked file: %q", content)
	}
}

func TestCheckpointMessagesAreCappedWithoutSplittingCharacters(t *testing.T) {
	workspace := newWorkspace(t)
	first := commitFile(t, workspace, "app.txt", "one\n", "first")
	writeFile(t, filepath.Join(workspace, "app.txt"), "edited\n")

	result, err := service(workspace).Checkout(context.Background(), history.CheckoutInput{
		Repo: ".", SHA: first, CheckpointMessage: strings.Repeat("é", 150),
	})
	if err != nil {
		t.Fatal(err)
	}
	subject := strings.TrimSpace(git(t, workspace, "log", "-1", "--format=%s", result.CheckpointSHA))
	if len(subject) != config.MaxCheckpointMessageBytes || subject != strings.Repeat("é", 100) {
		t.Fatalf("checkpoint subject has %d bytes: %q", len(subject), subject)
	}
}

func TestARepositoryWithoutCommitsIsRefused(t *testing.T) {
	workspace := newWorkspace(t)
	commitFile(t, workspace, "root.txt", "root\n", "root commit")
	empty := filepath.Join(workspace, "empty")
	initRepository(t, empty)

	if _, err := service(workspace).Commits(context.Background(), "empty", 10); err == nil {
		t.Fatal("a repository without HEAD cannot be described, want an error")
	}
}

func TestAMissingWorkspaceIsReported(t *testing.T) {
	svc := history.New(gitcli.New(), filepath.Join(t.TempDir(), "missing"))
	if _, err := svc.Repositories(context.Background()); err == nil || !strings.Contains(err.Error(), "unavailable") {
		t.Fatalf("Repositories() error = %v", err)
	}
}

func service(workspace string) *history.Service {
	return history.New(gitcli.New(), workspace)
}

func newWorkspace(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not available")
	}
	workspace := filepath.Join(t.TempDir(), "workspace")
	initRepository(t, workspace)
	return workspace
}

func initRepository(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatal(err)
	}
	git(t, path, "init", "-q", "-b", "main")
}

func commitFile(t *testing.T, repository, name, content, subject string) string {
	t.Helper()
	writeFile(t, filepath.Join(repository, name), content)
	git(t, repository, "add", name)
	git(t, repository, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-m", subject)
	return strings.TrimSpace(git(t, repository, "rev-parse", "HEAD"))
}

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(content)
}

func git(t *testing.T, repository string, args ...string) string {
	t.Helper()
	command := exec.Command("git", append([]string{"-C", repository}, args...)...)
	command.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1")
	output, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, output)
	}
	return string(output)
}
