package history

import "errors"

type Repository struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Path         string   `json:"path"`
	RelativePath string   `json:"relativePath"`
	CurrentRef   string   `json:"currentRef"`
	CurrentSHA   string   `json:"currentSha"`
	Dirty        bool     `json:"dirty"`
	DirtyFiles   []string `json:"dirtyFiles,omitempty"`
}

type Commit struct {
	SHA         string `json:"sha"`
	ShortSHA    string `json:"shortSha"`
	Subject     string `json:"subject"`
	AuthorName  string `json:"authorName"`
	AuthorEmail string `json:"authorEmail"`
	AuthorDate  int64  `json:"authorDate"`
	IsHead      bool   `json:"isHead"`
}

type Repositories struct {
	WorkspaceRoot string       `json:"workspaceRoot"`
	Repos         []Repository `json:"repos"`
}

type Commits struct {
	Repo    Repository `json:"repo"`
	Commits []Commit   `json:"commits"`
}

type Diff struct {
	Repo      Repository `json:"repo"`
	Commit    Commit     `json:"commit"`
	Diff      string     `json:"diff"`
	Truncated bool       `json:"truncated"`
}

type CheckoutInput struct {
	Repo              string `json:"repo"`
	SHA               string `json:"sha"`
	CheckpointMessage string `json:"checkpointMessage"`
}

type Checkout struct {
	Repo          Repository `json:"repo"`
	Output        string     `json:"output,omitempty"`
	CheckpointSHA string     `json:"checkpointSha,omitempty"`
}

// ErrInvalidRequest marks a request naming no repository or commit Git History
// may act on: outside the workspace, not a repository, or not a commit.
var ErrInvalidRequest = errors.New("invalid request")

// requestError is an ErrInvalidRequest with the reason shown to the user.
type requestError struct{ message string }

func (e *requestError) Error() string { return e.message }

func (e *requestError) Unwrap() error { return ErrInvalidRequest }

func invalid(message string) error { return &requestError{message: message} }

// DirtyWorkingTreeError refuses a switch that would carry uncommitted changes
// along. The caller can retry with a checkpoint message.
type DirtyWorkingTreeError struct {
	Files []string
}

func (e *DirtyWorkingTreeError) Error() string {
	return "dirty working tree"
}

// ConflictError is Git refusing a checkpoint or a checkout.
type ConflictError struct {
	Err error
}

func (e *ConflictError) Error() string {
	return e.Err.Error()
}

func (e *ConflictError) Unwrap() error {
	return e.Err
}
