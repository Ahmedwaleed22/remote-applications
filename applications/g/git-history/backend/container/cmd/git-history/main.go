package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"futrx.local/catalog/applications/git-history/backend/container/internal/cli"
	"futrx.local/catalog/applications/git-history/backend/container/internal/config"
	"futrx.local/catalog/applications/git-history/backend/container/internal/gitcli"
	"futrx.local/catalog/applications/git-history/backend/container/internal/history"
)

// Each invocation serves one host request against the project workspace.
func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	service := history.New(gitcli.New(), config.WorkspaceDirectory)
	status := cli.Run(ctx, os.Args[1:], os.Stdin, os.Stdout, os.Stderr, service)
	stop()
	os.Exit(status)
}
