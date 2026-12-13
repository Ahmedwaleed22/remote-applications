// Command remote-browser is Browser's program in the project container.
//
//	remote-browser serve    the drawer's relay and the DevTools port (remote-browser.service)
//	remote-browser session  the display, window manager and Chrome (remote-browser-session.service)
package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"

	"futrx.local/catalog/applications/browser/backend/container/internal/config"
	"futrx.local/catalog/applications/browser/backend/container/internal/service"
	"futrx.local/catalog/applications/browser/backend/container/internal/session"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	log.SetFlags(0)
	log.SetPrefix("remote-browser: ")
	settings, err := config.Load()
	if err != nil {
		log.Fatal(err)
	}
	browser := session.New(settings)
	switch {
	case len(os.Args) == 2 && os.Args[1] == "serve":
		err = (&service.Service{
			Config:    settings,
			VNCSocket: browser.VNCSocket(),
			Start:     browser.Start,
			Idle:      browser.Reclaim,
		}).Run(ctx)
	case len(os.Args) == 2 && os.Args[1] == "session":
		err = browser.Run(ctx)
	default:
		fmt.Fprintln(os.Stderr, "usage: remote-browser serve|session")
		os.Exit(2)
	}
	if err != nil {
		log.Fatal(err)
	}
}
