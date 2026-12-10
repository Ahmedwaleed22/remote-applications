package tests

import (
	"slices"
	"strings"
	"testing"

	"github.com/futrx-com/remote.futrx.com/pkg/applicationtest"
)

func TestGitHistorySupportsProjectAndGlobalContainerInstalls(t *testing.T) {
	registry := applicationtest.Registry(t)
	app, ok := registry.Get("git-history")
	if !ok {
		t.Fatal("missing Git History catalog entry")
	}
	// A global install places a copy in each project container, where the
	// repositories are.
	if !app.SupportsScope("project") || !app.SupportsScope("global") || !app.GloballyInstalledInsideContainers {
		t.Fatalf("unexpected scopes: %v (inside containers: %v)", app.Scopes, app.GloballyInstalledInsideContainers)
	}
	if !app.NeedsContainer() || app.Container == nil || app.Container.SourceDigest == "" || !slices.Equal(app.Container.Commands, []string{"git-history"}) {
		t.Fatalf("missing container build: %+v", app.Container)
	}
	script, found := registry.Script("git-history")
	if !found {
		t.Fatal("missing generated install script")
	}
	if !strings.Contains(string(script), `-o "$APP_BUILD_DIR"/'git-history' './cmd/git-history'`) {
		t.Fatal("installer does not build the git-history command")
	}
	// Git runs as a container command through the backend routes; nothing
	// listens in the container.
	if app.Service != nil || app.Web != nil || app.NeedsPort() || app.Preinstall != "" {
		t.Fatalf("unexpected service, network, or preinstall: service=%+v web=%+v preinstall=%q", app.Service, app.Web, app.Preinstall)
	}
	if app.Backend == nil || app.Backend.Timeout() != 120000 {
		t.Fatalf("expected a host backend with room for a checkpoint and checkout: %+v", app.Backend)
	}
	if app.UI == nil || app.UI.Entry != "scripts/main.js" || !slices.Equal(app.UI.Styles, []string{"style/history.css"}) {
		t.Fatalf("expected drawer UI with its stylesheet: %+v", app.UI)
	}
	if app.Uninstall != "infra/uninstall.sh" {
		t.Fatal("missing program cleanup")
	}
}

func TestGitHistoryUninstallRemovesOnlyItsProgram(t *testing.T) {
	registry := applicationtest.Registry(t)
	if _, ok := registry.Get("git-history"); !ok {
		t.Fatal("missing Git History catalog entry")
	}
	script, found := registry.Script("git-history")
	if !found {
		t.Fatal("missing generated install script")
	}
	// The marker the uninstall script removes is the one the build writes.
	if !strings.Contains(string(script), "/usr/local/lib/remote/git-history.build") {
		t.Fatal("the build marker path changed; update infra/uninstall.sh")
	}
}

func TestGitHistoryContainerBuildsIndependently(t *testing.T) {
	registry := applicationtest.Registry(t)
	script, ok := registry.Script("git-history")
	if !ok {
		t.Fatal("missing generated install script")
	}
	applicationtest.BuildContainer(t, script, "git-history")
}

func TestBackendBuildsAndDescribesRoutes(t *testing.T) {
	applicationtest.BackendRoutes(t, "git-history", []string{"GET commits", "GET diff", "GET repos", "POST checkout"})
}
