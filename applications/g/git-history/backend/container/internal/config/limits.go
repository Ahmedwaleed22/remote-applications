// Package config holds the container program's fixed locations and bounds.
package config

import "time"

const (
	// WorkspaceDirectory is the project workspace inside the container. Every
	// repository Git History reads or switches lives beneath it.
	WorkspaceDirectory = "/workspace"

	// MaxRequestBytes bounds the JSON request the host writes on stdin.
	MaxRequestBytes = 64 << 10

	// MaxRepositoryDepth bounds how deep below the workspace discovery looks.
	MaxRepositoryDepth = 6
	// MaxDiffBytes truncates a commit's patch before it leaves the container.
	MaxDiffBytes = 768 * 1024
	// DefaultCommitLimit and MaxCommitLimit bound one commit listing.
	DefaultCommitLimit = 80
	MaxCommitLimit     = 200
	// MaxCheckpointMessageBytes caps the subject of a checkpoint commit.
	MaxCheckpointMessageBytes = 200

	// Per-command Git deadlines. Writes get longer because staging a large
	// tree or checking one out can take a while.
	ReadTimeout     = 5 * time.Second
	LogTimeout      = 10 * time.Second
	DiffTimeout     = 15 * time.Second
	WriteTimeout    = 20 * time.Second
	CheckpointName  = "remote.futrx"
	CheckpointEmail = "checkpoint@remote.futrx.com"
)

// SkippedDirectories are never searched for nested repositories: tool homes,
// dependency trees, and build output.
var SkippedDirectories = []string{
	".git", ".agents", ".browser", ".cache", ".claude", ".codex", ".minimax", ".media", ".vscode",
	"node_modules", ".next", "dist", "build", "out", "coverage", "vendor", "tmp", "__pycache__",
}
