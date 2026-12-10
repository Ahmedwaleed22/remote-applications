// Package config holds the host backend's fixed program path and bounds.
package config

import "time"

const (
	// ContainerCommand is the program backend/container/ builds into the
	// project container. Every request runs it once through `lxc exec`.
	ContainerCommand = "/usr/local/bin/git-history"

	// ReadTimeout bounds discovery, a commit listing, or one patch: each is a
	// handful of Git commands in the container.
	ReadTimeout = 60 * time.Second
	// CheckoutTimeout leaves room for staging, a checkpoint commit, and the
	// checkout itself, under the manifest's 120-second request bound.
	CheckoutTimeout = 110 * time.Second

	// MaxRepositoryBytes bounds a repository id taken from the browser.
	MaxRepositoryBytes = 4096
	// MaxCommitIDBytes bounds a commit id; the container accepts at most 64
	// hexadecimal characters.
	MaxCommitIDBytes = 64
	// MaxCheckpointMessageBytes bounds the message before the container
	// normalizes and caps it at 200 bytes.
	MaxCheckpointMessageBytes = 4096
	// MaxRequestBodyBytes bounds a checkout request body.
	MaxRequestBodyBytes = 64 << 10
	// DefaultCommitLimit is used when the browser does not ask for a count.
	DefaultCommitLimit = 80
	// MaxOutputBytes bounds the JSON one command may return. A patch is cut at
	// 768 KiB in the container; JSON escaping can grow it several times.
	MaxOutputBytes int64 = 16 << 20
)
