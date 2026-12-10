// Package history discovers the project's Git repositories, reads their
// commits and patches, and switches one to an earlier commit. It runs inside
// the project container, so every path it accepts must stay in the workspace.
package history

import (
	"context"
	"errors"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"futrx.local/catalog/applications/git-history/backend/container/internal/config"
)

// Client is the Git and filesystem access the service needs.
type Client interface {
	DirectoryExists(path string) bool
	IsRepository(path string) bool
	// RealPath resolves symbolic links, so containment is checked on the
	// directory Git would actually operate on.
	RealPath(path string) (string, error)
	DiscoverRepositories(root string, maxDepth int, skippedDirectories []string) []string
	Head(ctx context.Context, repositoryPath string) (string, error)
	CurrentRef(ctx context.Context, repositoryPath string) (string, error)
	Status(ctx context.Context, repositoryPath string) (string, error)
	Log(ctx context.Context, repositoryPath string, limit int) (string, error)
	CommitDetails(ctx context.Context, repositoryPath, sha string) (string, error)
	CommitDiff(ctx context.Context, repositoryPath, sha string) (string, error)
	ResolveCommit(ctx context.Context, repositoryPath, sha string) (string, error)
	StageAll(ctx context.Context, repositoryPath string) error
	CreateCheckpoint(ctx context.Context, repositoryPath, message string) error
	CheckoutDetached(ctx context.Context, repositoryPath, sha string) (string, error)
}

type Service struct {
	client Client
	root   string
}

func New(client Client, workspaceRoot string) *Service {
	return &Service{client: client, root: filepath.Clean(workspaceRoot)}
}

func (s *Service) Repositories(ctx context.Context) (Repositories, error) {
	if err := s.workspaceAvailable(); err != nil {
		return Repositories{}, err
	}
	repositories := []Repository{}
	for _, path := range s.client.DiscoverRepositories(s.root, config.MaxRepositoryDepth, config.SkippedDirectories) {
		repository, err := s.describeRepository(ctx, path)
		if err == nil {
			repositories = append(repositories, repository)
		}
	}
	sort.Slice(repositories, func(i, j int) bool {
		if repositories[i].ID == "." {
			return true
		}
		if repositories[j].ID == "." {
			return false
		}
		return repositories[i].RelativePath < repositories[j].RelativePath
	})
	return Repositories{WorkspaceRoot: s.root, Repos: repositories}, nil
}

func (s *Service) Commits(ctx context.Context, rawRepository string, limit int) (Commits, error) {
	repositoryPath, repository, err := s.repository(ctx, rawRepository)
	if err != nil {
		return Commits{}, err
	}
	if limit < 1 {
		limit = config.DefaultCommitLimit
	}
	if limit > config.MaxCommitLimit {
		limit = config.MaxCommitLimit
	}
	commits, err := s.listCommits(ctx, repositoryPath, repository.CurrentSHA, limit)
	if err != nil {
		return Commits{}, err
	}
	return Commits{Repo: repository, Commits: commits}, nil
}

func (s *Service) Diff(ctx context.Context, rawRepository, rawSHA string) (Diff, error) {
	repositoryPath, repository, err := s.repository(ctx, rawRepository)
	if err != nil {
		return Diff{}, err
	}
	commit, err := s.commit(ctx, repositoryPath, repository.CurrentSHA, rawSHA)
	if err != nil {
		return Diff{}, err
	}
	diff, truncated, err := s.diff(ctx, repositoryPath, commit.SHA)
	if err != nil {
		return Diff{}, err
	}
	return Diff{Repo: repository, Commit: commit, Diff: diff, Truncated: truncated}, nil
}

// Checkout places the repository at a commit in detached HEAD. A dirty tree is
// refused unless the caller names a checkpoint, which commits every visible
// change first so nothing is lost by the switch.
func (s *Service) Checkout(ctx context.Context, input CheckoutInput) (Checkout, error) {
	repositoryPath, _, err := s.repository(ctx, input.Repo)
	if err != nil {
		return Checkout{}, err
	}
	sha, err := s.verifyCommit(ctx, repositoryPath, input.SHA)
	if err != nil {
		return Checkout{}, err
	}

	_, dirtyFiles, err := s.repositoryStatus(ctx, repositoryPath)
	if err != nil {
		return Checkout{}, err
	}
	var checkpointSHA string
	if len(dirtyFiles) > 0 {
		if strings.TrimSpace(input.CheckpointMessage) == "" {
			return Checkout{}, &DirtyWorkingTreeError{Files: dirtyFiles}
		}
		checkpointSHA, err = s.checkpointChanges(ctx, repositoryPath, input.CheckpointMessage)
		if err != nil {
			return Checkout{}, &ConflictError{Err: err}
		}
	}

	output, err := s.client.CheckoutDetached(ctx, repositoryPath, sha)
	if err != nil {
		return Checkout{}, &ConflictError{Err: err}
	}
	repository, err := s.describeRepository(ctx, repositoryPath)
	if err != nil {
		return Checkout{}, err
	}
	return Checkout{Repo: repository, Output: output, CheckpointSHA: checkpointSHA}, nil
}

func (s *Service) repository(ctx context.Context, rawRepository string) (string, Repository, error) {
	if err := s.workspaceAvailable(); err != nil {
		return "", Repository{}, err
	}
	repositoryPath, err := s.resolveRepositoryPath(rawRepository)
	if err != nil {
		return "", Repository{}, err
	}
	repository, err := s.describeRepository(ctx, repositoryPath)
	if err != nil {
		return "", Repository{}, err
	}
	return repositoryPath, repository, nil
}

func (s *Service) workspaceAvailable() error {
	if !s.client.DirectoryExists(s.root) {
		return errors.New("the project workspace is unavailable")
	}
	return nil
}

// resolveRepositoryPath accepts the repository id the listing returned: "."
// or a workspace-relative path. A `/workspace/...` path is accepted too, since
// that is how agents and terminals name the same directory.
func (s *Service) resolveRepositoryPath(rawRepository string) (string, error) {
	rawRepository = strings.TrimSpace(rawRepository)
	if rawRepository == "" || rawRepository == "." {
		if !s.client.IsRepository(s.root) {
			return "", invalid("workspace root is not a git repository")
		}
		return s.root, nil
	}

	cleaned := filepath.Clean(rawRepository)
	repositoryPath := cleaned
	if !filepath.IsAbs(cleaned) {
		repositoryPath = filepath.Join(s.root, cleaned)
	}
	repositoryPath = filepath.Clean(repositoryPath)
	if !contains(repositoryPath, s.root) {
		return "", invalid("repository is outside the project workspace")
	}
	realRoot, rootErr := s.client.RealPath(s.root)
	realRepository, repositoryErr := s.client.RealPath(repositoryPath)
	if rootErr != nil || repositoryErr != nil {
		return "", invalid("not a git repository")
	}
	if !contains(realRepository, realRoot) {
		return "", invalid("repository is outside the project workspace")
	}
	if !s.client.IsRepository(repositoryPath) {
		return "", invalid("not a git repository")
	}
	return repositoryPath, nil
}

func (s *Service) describeRepository(ctx context.Context, repositoryPath string) (Repository, error) {
	if !s.client.IsRepository(repositoryPath) {
		return Repository{}, invalid("not a git repository")
	}
	sha, err := s.client.Head(ctx, repositoryPath)
	if err != nil {
		return Repository{}, err
	}
	ref, err := s.client.CurrentRef(ctx, repositoryPath)
	if err != nil || strings.TrimSpace(ref) == "" {
		ref = "detached"
	}
	_, dirtyFiles, _ := s.repositoryStatus(ctx, repositoryPath)
	id, relativePath := repositoryID(s.root, repositoryPath)
	name := filepath.Base(repositoryPath)
	return Repository{
		ID:           id,
		Name:         name,
		Path:         repositoryPath,
		RelativePath: relativePath,
		CurrentRef:   ref,
		CurrentSHA:   strings.TrimSpace(sha),
		Dirty:        len(dirtyFiles) > 0,
		DirtyFiles:   dirtyFiles,
	}, nil
}

func (s *Service) listCommits(ctx context.Context, repositoryPath, currentSHA string, limit int) ([]Commit, error) {
	output, err := s.client.Log(ctx, repositoryPath, limit)
	if err != nil {
		if strings.Contains(err.Error(), "does not have any commits") {
			return []Commit{}, nil
		}
		return nil, err
	}
	lines := strings.Split(strings.TrimSpace(output), "\n")
	commits := make([]Commit, 0, len(lines))
	for _, line := range lines {
		if strings.TrimSpace(line) == "" {
			continue
		}
		commit, err := parseCommitLine(line, currentSHA)
		if err == nil {
			commits = append(commits, commit)
		}
	}
	return commits, nil
}

func (s *Service) commit(ctx context.Context, repositoryPath, currentSHA, rawSHA string) (Commit, error) {
	sha, err := s.verifyCommit(ctx, repositoryPath, rawSHA)
	if err != nil {
		return Commit{}, err
	}
	output, err := s.client.CommitDetails(ctx, repositoryPath, sha)
	if err != nil {
		return Commit{}, err
	}
	return parseCommitLine(output, currentSHA)
}

func (s *Service) diff(ctx context.Context, repositoryPath, sha string) (string, bool, error) {
	output, err := s.client.CommitDiff(ctx, repositoryPath, sha)
	if err != nil {
		return "", false, err
	}
	truncated := false
	if len(output) > config.MaxDiffBytes {
		output = output[:config.MaxDiffBytes] + "\n\n[diff truncated]"
		truncated = true
	}
	return output, truncated, nil
}

func (s *Service) repositoryStatus(ctx context.Context, repositoryPath string) (string, []string, error) {
	status, err := s.client.Status(ctx, repositoryPath)
	if err != nil {
		return "", nil, err
	}
	return status, parseDirtyFiles(status), nil
}

func (s *Service) checkpointChanges(ctx context.Context, repositoryPath, message string) (string, error) {
	message = sanitizeCheckpointMessage(message)
	if message == "" {
		return "", errors.New("checkpoint message is required")
	}
	if err := s.client.StageAll(ctx, repositoryPath); err != nil {
		return "", err
	}
	if _, dirtyFiles, err := s.repositoryStatus(ctx, repositoryPath); err != nil {
		return "", err
	} else if len(dirtyFiles) == 0 {
		return "", errors.New("there are no changes to checkpoint")
	}
	if err := s.client.CreateCheckpoint(ctx, repositoryPath, message); err != nil {
		return "", err
	}
	sha, err := s.client.Head(ctx, repositoryPath)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(sha), nil
}

func (s *Service) verifyCommit(ctx context.Context, repositoryPath, rawSHA string) (string, error) {
	sha := strings.TrimSpace(rawSHA)
	if !validCommitID(sha) {
		return "", invalid("invalid commit")
	}
	canonical, err := s.client.ResolveCommit(ctx, repositoryPath, sha)
	if err != nil {
		return "", invalid("commit not found")
	}
	return strings.TrimSpace(canonical), nil
}

func parseCommitLine(line, currentSHA string) (Commit, error) {
	parts := strings.SplitN(line, "\x1f", 6)
	if len(parts) != 6 {
		return Commit{}, errors.New("invalid commit data")
	}
	authorDate, _ := strconv.ParseInt(parts[4], 10, 64)
	sha := strings.TrimSpace(parts[0])
	return Commit{
		SHA:         sha,
		ShortSHA:    strings.TrimSpace(parts[1]),
		Subject:     strings.TrimSpace(parts[5]),
		AuthorName:  strings.TrimSpace(parts[2]),
		AuthorEmail: strings.TrimSpace(parts[3]),
		AuthorDate:  authorDate,
		IsHead:      currentSHA != "" && sha == currentSHA,
	}, nil
}

func parseDirtyFiles(status string) []string {
	lines := strings.Split(strings.TrimSpace(status), "\n")
	files := make([]string, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line != "" {
			files = append(files, line)
		}
	}
	return files
}

func sanitizeCheckpointMessage(message string) string {
	message = strings.Join(strings.Fields(message), " ")
	if len(message) > config.MaxCheckpointMessageBytes {
		message = strings.TrimSpace(truncateUTF8(message, config.MaxCheckpointMessageBytes))
	}
	return message
}

// truncateUTF8 cuts value to at most limit bytes without splitting a character.
func truncateUTF8(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	cut := limit
	for cut > 0 && !utf8.RuneStart(value[cut]) {
		cut--
	}
	return value[:cut]
}

func repositoryID(workspaceRoot, repositoryPath string) (string, string) {
	relative, err := filepath.Rel(workspaceRoot, repositoryPath)
	if err != nil || relative == "." {
		return ".", "."
	}
	relative = filepath.ToSlash(relative)
	return relative, relative
}

func contains(path, root string) bool {
	relative, err := filepath.Rel(root, path)
	if err != nil {
		return false
	}
	return relative == "." || (relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator)))
}

func validCommitID(sha string) bool {
	if len(sha) < 4 || len(sha) > 64 {
		return false
	}
	for _, character := range sha {
		if (character >= '0' && character <= '9') ||
			(character >= 'a' && character <= 'f') ||
			(character >= 'A' && character <= 'F') {
			continue
		}
		return false
	}
	return true
}
