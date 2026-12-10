// Package cli is the container side of Git History's host backend. The host
// runs one command per request through `lxc exec`, writes the request as JSON
// on stdin, and reads the result from stdout. Failures are reported through
// the exit status, with the reason on stderr, so the host can map them
// without parsing output. A refused dirty switch also writes the dirty files
// to stdout, because the browser offers a checkpoint for exactly those.
package cli

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"futrx.local/catalog/applications/git-history/backend/container/internal/config"
	"futrx.local/catalog/applications/git-history/backend/container/internal/history"
)

// Exit statuses shared with backend/containerio. The host and container are
// separate programs, so both sides spell them out.
const (
	ExitOK       = 0
	ExitInternal = 1
	ExitUsage    = 2
	ExitInvalid  = 3
	ExitDirty    = 4
	ExitConflict = 5
)

// Service is what the commands call.
type Service interface {
	Repositories(ctx context.Context) (history.Repositories, error)
	Commits(ctx context.Context, repository string, limit int) (history.Commits, error)
	Diff(ctx context.Context, repository, sha string) (history.Diff, error)
	Checkout(ctx context.Context, input history.CheckoutInput) (history.Checkout, error)
}

// request is what the host sends on stdin. Browser input arrives here rather
// than as program arguments.
type request struct {
	Repo              string `json:"repo"`
	SHA               string `json:"sha"`
	Limit             int    `json:"limit"`
	CheckpointMessage string `json:"checkpointMessage"`
}

type dirtyTree struct {
	DirtyFiles []string `json:"dirtyFiles"`
}

// Run executes the command named by args[0] and returns the process status.
func Run(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer, service Service) int {
	if len(args) != 1 {
		fmt.Fprintln(stderr, "usage: git-history repos|commits|diff|checkout < request.json")
		return ExitUsage
	}
	var input request
	decoder := json.NewDecoder(io.LimitReader(stdin, config.MaxRequestBytes))
	if err := decoder.Decode(&input); err != nil && !errors.Is(err, io.EOF) {
		fmt.Fprintln(stderr, "invalid request:", err)
		return ExitUsage
	}

	var result any
	var err error
	switch args[0] {
	case "repos":
		result, err = service.Repositories(ctx)
	case "commits":
		result, err = service.Commits(ctx, input.Repo, input.Limit)
	case "diff":
		result, err = service.Diff(ctx, input.Repo, input.SHA)
	case "checkout":
		result, err = service.Checkout(ctx, history.CheckoutInput{
			Repo:              input.Repo,
			SHA:               input.SHA,
			CheckpointMessage: input.CheckpointMessage,
		})
	default:
		fmt.Fprintf(stderr, "unknown command %q\n", args[0])
		return ExitUsage
	}
	if err != nil {
		return failure(stdout, stderr, err)
	}
	if err := json.NewEncoder(stdout).Encode(result); err != nil {
		fmt.Fprintln(stderr, err)
		return ExitInternal
	}
	return ExitOK
}

func failure(stdout, stderr io.Writer, err error) int {
	fmt.Fprintln(stderr, err)
	var dirty *history.DirtyWorkingTreeError
	var conflict *history.ConflictError
	switch {
	case errors.As(err, &dirty):
		files := dirty.Files
		if files == nil {
			files = []string{}
		}
		if encodeErr := json.NewEncoder(stdout).Encode(dirtyTree{DirtyFiles: files}); encodeErr != nil {
			return ExitInternal
		}
		return ExitDirty
	case errors.As(err, &conflict):
		return ExitConflict
	case errors.Is(err, history.ErrInvalidRequest):
		return ExitInvalid
	}
	return ExitInternal
}
