package service

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// writeDiscovery writes the DevToolsActivePort file that tools which find a
// running Chrome on their own read, such as an agent's built-in browser
// helper, so they reach this browser rather than looking for or starting
// another. It names the agents' DevTools port and a browser path that
// proxyCDP sends to the running Chrome.
func (s *Service) writeDiscovery() error {
	file := s.Config.Discovery.File
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	content := fmt.Sprintf("%d\n%s\n", s.Config.Ports.DevTools, s.Config.Discovery.BrowserPath)
	return os.WriteFile(file, []byte(content), 0o644)
}

// forwardRequestLine copies a DevTools client's first request line to
// Chrome. A connection to the browser target names the browser's id, which
// changes every time Chrome starts, so any /devtools/browser/… path is sent
// to the running Chrome's.
func (s *Service) forwardRequestLine(client *bufio.Reader, upstream io.Writer) error {
	line, err := client.ReadString('\n')
	if err != nil {
		return err
	}
	const prefix = "GET /devtools/browser/"
	if strings.HasPrefix(line, prefix) {
		if live, err := s.browserPath(); err == nil {
			if end := strings.IndexByte(line[len("GET "):], ' '); end > 0 {
				line = "GET " + live + line[len("GET ")+end:]
			}
		}
	}
	_, err = io.WriteString(upstream, line)
	return err
}

// browserPath is the running Chrome's browser target path.
func (s *Service) browserPath() (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	request, _ := http.NewRequestWithContext(ctx, http.MethodGet,
		"http://"+net.JoinHostPort("127.0.0.1", strconv.Itoa(s.Config.Ports.Chrome))+"/json/version", nil)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	var version struct {
		WebSocketDebuggerURL string `json:"webSocketDebuggerUrl"`
	}
	if err := json.NewDecoder(response.Body).Decode(&version); err != nil {
		return "", err
	}
	target, err := url.Parse(version.WebSocketDebuggerURL)
	if err != nil || !strings.HasPrefix(target.Path, "/devtools/browser/") {
		return "", fmt.Errorf("unexpected browser endpoint %q", version.WebSocketDebuggerURL)
	}
	return target.Path, nil
}
