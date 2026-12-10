package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	"futrx.local/catalog/applications/git-history/backend/config"
	"futrx.local/catalog/applications/git-history/backend/containerio"

	"github.com/futrx-com/remote.futrx.com/pkg/applications"
)

type call struct {
	container, command string
	request            containerio.Request
	limit              int64
}

type fakeContainer struct {
	calls  []call
	output map[string]string
	err    error
}

func (f *fakeContainer) run(_ context.Context, container, command string, request containerio.Request, limit int64) ([]byte, error) {
	f.calls = append(f.calls, call{container, command, request, limit})
	if f.err != nil {
		return nil, f.err
	}
	return []byte(f.output[command]), nil
}

func newTestAPI(t *testing.T, container *fakeContainer, name string) *API {
	t.Helper()
	b := New(container.run)
	if err := b.Init(applications.Instance{Scope: "project", ContainerName: name}); err != nil {
		t.Fatal(err)
	}
	return b
}

func handle(t *testing.T, b *API, method, path string, query map[string][]string, body string) applications.Response {
	t.Helper()
	response, err := b.Handle(applications.Request{Method: method, Path: path, Query: query, Body: []byte(body)})
	if err != nil {
		t.Fatal(err)
	}
	if response.Status == 0 {
		response.Status = http.StatusOK
	}
	return response
}

func decode(t *testing.T, response applications.Response) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(response.Body, &body); err != nil {
		t.Fatalf("response body %q: %v", response.Body, err)
	}
	return body
}

func TestRoutesRunTheContainerProgramWithBrowserInputOnStdin(t *testing.T) {
	container := &fakeContainer{output: map[string]string{
		"repos":    `{"workspaceRoot":"/workspace","repos":[{"id":".","name":"workspace","path":"/workspace","relativePath":".","currentRef":"main","currentSha":"abc","dirty":false}]}`,
		"commits":  `{"repo":{"id":"."},"commits":[{"sha":"abc","shortSha":"abc","subject":"s","isHead":true}]}`,
		"diff":     `{"repo":{"id":"."},"commit":{"sha":"abc"},"diff":"diff --git a/x b/x","truncated":false}`,
		"checkout": `{"repo":{"id":".","currentSha":"abc","currentRef":"detached"},"checkpointSha":"def"}`,
	}}
	b := newTestAPI(t, container, "project-demo")

	for _, test := range []struct {
		method, path string
		query        map[string][]string
		body         string
		want         call
	}{
		{"GET", "repos", nil, "", call{"project-demo", "repos", containerio.Request{}, config.MaxOutputBytes}},
		{"GET", "commits", map[string][]string{"repo": {"packages/app"}, "limit": {"100"}}, "", call{"project-demo", "commits", containerio.Request{Repo: "packages/app", Limit: 100}, config.MaxOutputBytes}},
		{"GET", "commits", map[string][]string{"repo": {"."}}, "", call{"project-demo", "commits", containerio.Request{Repo: ".", Limit: config.DefaultCommitLimit}, config.MaxOutputBytes}},
		{"GET", "diff", map[string][]string{"repo": {"."}, "sha": {"abc1234"}}, "", call{"project-demo", "diff", containerio.Request{Repo: ".", SHA: "abc1234"}, config.MaxOutputBytes}},
		{"POST", "checkout", nil, `{"repo":".","sha":"abc1234","checkpointMessage":"keep; rm -rf /"}`, call{"project-demo", "checkout", containerio.Request{Repo: ".", SHA: "abc1234", CheckpointMessage: "keep; rm -rf /"}, config.MaxOutputBytes}},
	} {
		container.calls = nil
		response := handle(t, b, test.method, test.path, test.query, test.body)
		if response.Status != http.StatusOK {
			t.Fatalf("%s %s = %d %s", test.method, test.path, response.Status, response.Body)
		}
		if len(container.calls) != 1 || container.calls[0] != test.want {
			t.Fatalf("%s %s ran %+v, want %+v", test.method, test.path, container.calls, test.want)
		}
	}
}

func TestResponsesAreReEncodedNotPassedThrough(t *testing.T) {
	container := &fakeContainer{output: map[string]string{
		"repos": `{"workspaceRoot":"/workspace","repos":null,"injected":"<script>"}`,
	}}
	response := handle(t, newTestAPI(t, container, "project-demo"), "GET", "repos", nil, "")
	if strings.Contains(string(response.Body), "injected") || !strings.Contains(string(response.Body), `"repos":[]`) {
		t.Fatalf("repos body = %s", response.Body)
	}
}

func TestADirtySwitchReturnsTheDirtyFiles(t *testing.T) {
	container := &fakeContainer{err: &containerio.DirtyError{Output: []byte(`{"dirtyFiles":["M app.txt","?? new.txt"]}`)}}
	response := handle(t, newTestAPI(t, container, "project-demo"), "POST", "checkout", nil, `{"repo":".","sha":"abc1234"}`)
	body := decode(t, response)
	files, _ := body["dirtyFiles"].([]any)
	if response.Status != http.StatusConflict || body["dirty"] != true || len(files) != 2 || files[1] != "?? new.txt" {
		t.Fatalf("dirty checkout = %d %s", response.Status, response.Body)
	}
}

func TestFailuresMapToStatusesWithTheirReason(t *testing.T) {
	for name, test := range map[string]struct {
		err     error
		status  int
		message string
	}{
		"invalid":  {&containerio.InvalidError{Message: "repository is outside the project workspace"}, http.StatusBadRequest, "repository is outside the project workspace"},
		"conflict": {&containerio.ConflictError{Message: "git checkout --detach abc: error: local changes"}, http.StatusConflict, "local changes"},
		"large":    {containerio.ErrTooLarge, http.StatusBadGateway, "more than Git History accepts"},
		"timeout":  {context.DeadlineExceeded, http.StatusGatewayTimeout, "took too long"},
		"lxc":      {errors.New("Instance is not running"), http.StatusBadGateway, "Instance is not running"},
	} {
		t.Run(name, func(t *testing.T) {
			response := handle(t, newTestAPI(t, &fakeContainer{err: test.err}, "project-demo"), "GET", "repos", nil, "")
			if response.Status != test.status || !strings.Contains(decode(t, response)["error"].(string), test.message) {
				t.Fatalf("%s = %d %s", name, response.Status, response.Body)
			}
		})
	}
}

func TestOversizedOrMalformedInputNeverReachesTheContainer(t *testing.T) {
	long := strings.Repeat("a", config.MaxRepositoryBytes+1)
	for name, test := range map[string]struct {
		method, path string
		query        map[string][]string
		body         string
		status       int
	}{
		"long repository": {"GET", "commits", map[string][]string{"repo": {long}}, "", http.StatusBadRequest},
		"long sha":        {"GET", "diff", map[string][]string{"repo": {"."}, "sha": {strings.Repeat("a", 65)}}, "", http.StatusBadRequest},
		"bad limit":       {"GET", "commits", map[string][]string{"limit": {"-1"}}, "", http.StatusBadRequest},
		"bad json":        {"POST", "checkout", nil, "{", http.StatusBadRequest},
		"long message":    {"POST", "checkout", nil, `{"repo":".","sha":"abc1234","checkpointMessage":"` + strings.Repeat("m", config.MaxCheckpointMessageBytes+1) + `"}`, http.StatusBadRequest},
		"large body":      {"POST", "checkout", nil, strings.Repeat(" ", config.MaxRequestBodyBytes+1), http.StatusRequestEntityTooLarge},
		"wrong method":    {"POST", "repos", nil, "", http.StatusMethodNotAllowed},
	} {
		t.Run(name, func(t *testing.T) {
			container := &fakeContainer{}
			response := handle(t, newTestAPI(t, container, "project-demo"), test.method, test.path, test.query, test.body)
			if response.Status != test.status || len(container.calls) != 0 {
				t.Fatalf("%s = %d %s, calls %+v", name, response.Status, response.Body, container.calls)
			}
		})
	}
}

func TestAnInstallationWithoutAContainerRefuses(t *testing.T) {
	container := &fakeContainer{}
	response := handle(t, newTestAPI(t, container, ""), "GET", "repos", nil, "")
	if response.Status != http.StatusConflict || len(container.calls) != 0 {
		t.Fatalf("no container = %d %s", response.Status, response.Body)
	}
}
