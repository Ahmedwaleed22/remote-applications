// Package gitcli runs the Git commands Git History needs inside the project
// container. Every argument that comes from a request is a verified commit id
// or a resolved workspace path, never shell text.
package gitcli

import (
	"context"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"futrx.local/catalog/applications/git-history/backend/container/internal/config"
)

const commitFormat = "%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s"

type Client struct{}

func New() *Client {
	return &Client{}
}

func (c *Client) DirectoryExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

// IsRepository accepts a `.git` directory or the `.git` file of a worktree or
// submodule.
func (c *Client) IsRepository(path string) bool {
	_, err := os.Stat(filepath.Join(path, ".git"))
	return err == nil
}

func (c *Client) RealPath(path string) (string, error) {
	return filepath.EvalSymlinks(path)
}

func (c *Client) DiscoverRepositories(root string, maxDepth int, skippedDirectories []string) []string {
	root = filepath.Clean(root)
	skipped := make(map[string]bool, len(skippedDirectories))
	for _, directory := range skippedDirectories {
		skipped[directory] = true
	}

	seen := map[string]bool{}
	repositories := []string{}
	add := func(path string) {
		path = filepath.Clean(path)
		if !seen[path] {
			seen[path] = true
			repositories = append(repositories, path)
		}
	}
	if c.IsRepository(root) {
		add(root)
	}
	// WalkDir does not follow symbolic links, so discovery stays inside root.
	_ = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			if entry != nil && entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if !entry.IsDir() {
			return nil
		}
		if path != root {
			if skipped[entry.Name()] || relativeDepth(root, path) > maxDepth {
				return filepath.SkipDir
			}
		}
		if c.IsRepository(path) {
			add(path)
		}
		return nil
	})
	return repositories
}

func (c *Client) Head(ctx context.Context, repositoryPath string) (string, error) {
	return c.run(ctx, repositoryPath, config.ReadTimeout, "rev-parse", "HEAD")
}

func (c *Client) CurrentRef(ctx context.Context, repositoryPath string) (string, error) {
	return c.run(ctx, repositoryPath, config.ReadTimeout, "symbolic-ref", "--short", "HEAD")
}

func (c *Client) Status(ctx context.Context, repositoryPath string) (string, error) {
	return c.run(ctx, repositoryPath, config.ReadTimeout, "status", "--porcelain")
}

func (c *Client) Log(ctx context.Context, repositoryPath string, limit int) (string, error) {
	return c.run(
		ctx,
		repositoryPath,
		config.LogTimeout,
		"log",
		"--all",
		"--date-order",
		fmt.Sprintf("--max-count=%d", limit),
		"--pretty=format:"+commitFormat,
	)
}

func (c *Client) CommitDetails(ctx context.Context, repositoryPath, sha string) (string, error) {
	return c.run(ctx, repositoryPath, config.ReadTimeout, "show", "-s", "--pretty=format:"+commitFormat, sha)
}

func (c *Client) CommitDiff(ctx context.Context, repositoryPath, sha string) (string, error) {
	return c.run(
		ctx,
		repositoryPath,
		config.DiffTimeout,
		"show",
		"--format=",
		"--patch",
		"--no-ext-diff",
		"--unified=3",
		"--find-renames",
		"--no-color",
		sha,
		"--",
	)
}

func (c *Client) ResolveCommit(ctx context.Context, repositoryPath, sha string) (string, error) {
	return c.run(ctx, repositoryPath, config.ReadTimeout, "rev-parse", "--verify", sha+"^{commit}")
}

func (c *Client) StageAll(ctx context.Context, repositoryPath string) error {
	_, err := c.run(ctx, repositoryPath, config.WriteTimeout, "add", "-A")
	return err
}

func (c *Client) CreateCheckpoint(ctx context.Context, repositoryPath, message string) error {
	_, err := c.run(
		ctx,
		repositoryPath,
		config.WriteTimeout,
		"-c", "user.name="+config.CheckpointName,
		"-c", "user.email="+config.CheckpointEmail,
		"commit",
		"-m",
		message,
	)
	return err
}

func (c *Client) CheckoutDetached(ctx context.Context, repositoryPath, sha string) (string, error) {
	return c.run(ctx, repositoryPath, config.WriteTimeout, "checkout", "--detach", sha)
}

// run trusts the repository explicitly: the program runs as root through
// `lxc exec`, while the workspace may belong to another user, and Git refuses
// a repository owned by someone else unless it is marked safe.
func (c *Client) run(ctx context.Context, repositoryPath string, timeout time.Duration, args ...string) (string, error) {
	commandContext, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	fullArgs := append([]string{"-c", "safe.directory=" + repositoryPath, "-C", repositoryPath}, args...)
	command := exec.CommandContext(commandContext, "git", fullArgs...)
	command.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "LC_ALL=C")
	output, err := command.CombinedOutput()
	result := strings.TrimRight(string(output), "\n")
	if err != nil {
		if result == "" {
			result = err.Error()
		}
		return "", fmt.Errorf("git %s: %s", strings.Join(args, " "), result)
	}
	return result, nil
}

func relativeDepth(root, path string) int {
	relative, err := filepath.Rel(root, path)
	if err != nil || relative == "." {
		return 0
	}
	return strings.Count(filepath.ToSlash(relative), "/") + 1
}
