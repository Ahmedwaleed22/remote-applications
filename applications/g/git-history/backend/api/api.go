// Package api serves Git History's repository routes. Each route runs the
// container program once; Remote's project routes have already checked that
// the caller is a member of this installation's project.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"futrx.local/catalog/applications/git-history/backend/config"
	"futrx.local/catalog/applications/git-history/backend/containerio"

	"github.com/futrx-com/remote.futrx.com/pkg/applications"
)

type repository struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Path         string   `json:"path"`
	RelativePath string   `json:"relativePath"`
	CurrentRef   string   `json:"currentRef"`
	CurrentSHA   string   `json:"currentSha"`
	Dirty        bool     `json:"dirty"`
	DirtyFiles   []string `json:"dirtyFiles,omitempty"`
}

type commit struct {
	SHA         string `json:"sha"`
	ShortSHA    string `json:"shortSha"`
	Subject     string `json:"subject"`
	AuthorName  string `json:"authorName"`
	AuthorEmail string `json:"authorEmail"`
	AuthorDate  int64  `json:"authorDate"`
	IsHead      bool   `json:"isHead"`
}

type repositories struct {
	WorkspaceRoot string       `json:"workspaceRoot"`
	Repos         []repository `json:"repos"`
}

type commits struct {
	Repo    repository `json:"repo"`
	Commits []commit   `json:"commits"`
}

type diff struct {
	Repo      repository `json:"repo"`
	Commit    commit     `json:"commit"`
	Diff      string     `json:"diff"`
	Truncated bool       `json:"truncated"`
}

type checkout struct {
	Repo          repository `json:"repo"`
	Output        string     `json:"output,omitempty"`
	CheckpointSHA string     `json:"checkpointSha,omitempty"`
}

type checkoutRequest struct {
	Repo              string `json:"repo"`
	SHA               string `json:"sha"`
	CheckpointMessage string `json:"checkpointMessage"`
}

type dirtyTree struct {
	DirtyFiles []string `json:"dirtyFiles"`
}

type API struct {
	router *applications.Router
	run    containerio.Runner

	mu        sync.Mutex
	container string
}

var _ applications.Backend = (*API)(nil)

func New(run containerio.Runner) *API {
	b := &API{router: applications.NewRouter(), run: run}
	b.router.GET("repos", "List the workspace's Git repositories", b.repositories)
	b.router.GET("commits", "List a repository's commits", b.commits)
	b.router.GET("diff", "Show one commit's patch", b.diff)
	b.router.POST("checkout", "Switch a repository to a commit in detached HEAD", b.checkout)
	return b
}

func (b *API) Describe() (applications.Descriptor, error) {
	return applications.Descriptor{APIVersion: applications.APIVersion, Routes: b.router.Routes()}, nil
}

func (b *API) Init(instance applications.Instance) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.container = instance.ContainerName
	return nil
}

func (b *API) Handle(request applications.Request) (applications.Response, error) {
	return b.router.Serve(request), nil
}

func (b *API) repositories(applications.Request) applications.Response {
	var result repositories
	if response, ok := b.query("repos", containerio.Request{}, config.ReadTimeout, &result); !ok {
		return response
	}
	if result.Repos == nil {
		result.Repos = []repository{}
	}
	return applications.JSON(http.StatusOK, result)
}

func (b *API) commits(request applications.Request) applications.Response {
	limit := config.DefaultCommitLimit
	if raw := first(request, "limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 {
			return applications.Errorf(http.StatusBadRequest, "The commit limit must be a positive number.")
		}
		limit = parsed
	}
	input := containerio.Request{Repo: first(request, "repo"), Limit: limit}
	var result commits
	if response, ok := b.query("commits", input, config.ReadTimeout, &result); !ok {
		return response
	}
	if result.Commits == nil {
		result.Commits = []commit{}
	}
	return applications.JSON(http.StatusOK, result)
}

func (b *API) diff(request applications.Request) applications.Response {
	input := containerio.Request{Repo: first(request, "repo"), SHA: first(request, "sha")}
	var result diff
	if response, ok := b.query("diff", input, config.ReadTimeout, &result); !ok {
		return response
	}
	return applications.JSON(http.StatusOK, result)
}

func (b *API) checkout(request applications.Request) applications.Response {
	if len(request.Body) > config.MaxRequestBodyBytes {
		return applications.Errorf(http.StatusRequestEntityTooLarge, "The request is too large.")
	}
	var body checkoutRequest
	if err := json.Unmarshal(request.Body, &body); err != nil {
		return applications.Errorf(http.StatusBadRequest, "invalid json")
	}
	if len(body.CheckpointMessage) > config.MaxCheckpointMessageBytes {
		return applications.Errorf(http.StatusBadRequest, "The checkpoint message is too long.")
	}
	input := containerio.Request{Repo: body.Repo, SHA: body.SHA, CheckpointMessage: body.CheckpointMessage}
	var result checkout
	if response, ok := b.query("checkout", input, config.CheckoutTimeout, &result); !ok {
		return response
	}
	return applications.JSON(http.StatusOK, result)
}

// query runs a JSON command and decodes it into result. The container is the
// project's, so its output is re-encoded through typed values rather than
// passed through.
func (b *API) query(command string, input containerio.Request, timeout time.Duration, result any) (applications.Response, bool) {
	if len(input.Repo) > config.MaxRepositoryBytes || len(input.SHA) > config.MaxCommitIDBytes {
		return applications.Errorf(http.StatusBadRequest, "The repository or commit is too long."), false
	}
	b.mu.Lock()
	container := b.container
	b.mu.Unlock()
	if container == "" {
		return applications.Errorf(http.StatusConflict, "This installation has no project container."), false
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	output, err := b.run(ctx, container, command, input, config.MaxOutputBytes)
	if err != nil {
		return failure(err), false
	}
	if err := json.Unmarshal(output, result); err != nil {
		return applications.Errorf(http.StatusBadGateway, "Unreadable answer from Git History in the project container."), false
	}
	return applications.Response{}, true
}

func failure(err error) applications.Response {
	var invalid *containerio.InvalidError
	var dirty *containerio.DirtyError
	var conflict *containerio.ConflictError
	switch {
	case errors.As(err, &dirty):
		var tree dirtyTree
		if json.Unmarshal(dirty.Output, &tree) != nil {
			return applications.Errorf(http.StatusBadGateway, "Unreadable answer from Git History in the project container.")
		}
		if tree.DirtyFiles == nil {
			tree.DirtyFiles = []string{}
		}
		return applications.JSON(http.StatusConflict, map[string]any{
			"error":      "dirty working tree",
			"dirty":      true,
			"dirtyFiles": tree.DirtyFiles,
		})
	case errors.As(err, &invalid):
		return applications.Errorf(http.StatusBadRequest, "%s", message(invalid.Message, "Invalid request."))
	case errors.As(err, &conflict):
		return applications.Errorf(http.StatusConflict, "%s", message(conflict.Message, "Git refused the switch."))
	case errors.Is(err, containerio.ErrTooLarge):
		return applications.Errorf(http.StatusBadGateway, "The project container returned more than Git History accepts.")
	case errors.Is(err, context.DeadlineExceeded):
		return applications.Errorf(http.StatusGatewayTimeout, "The project container took too long to answer.")
	}
	return applications.Errorf(http.StatusBadGateway, "Could not reach Git History in the project container: %v", err)
}

func message(value, fallback string) string {
	if value = strings.TrimSpace(value); value != "" {
		return value
	}
	return fallback
}

func first(request applications.Request, key string) string {
	if values := request.Query[key]; len(values) > 0 {
		return values[0]
	}
	return ""
}
