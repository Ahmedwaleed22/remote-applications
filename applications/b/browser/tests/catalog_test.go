package tests

import (
	"encoding/json"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/futrx-com/remote.futrx.com/pkg/applicationtest"
)

func TestBrowserCatalogEntry(t *testing.T) {
	registry := applicationtest.Registry(t)
	app, ok := registry.Get("browser")
	if !ok {
		t.Fatal("missing Browser catalog entry")
	}
	if !app.SupportsScope("project") || !app.SupportsScope("global") || !app.GloballyInstalledInsideContainers {
		t.Fatalf("unexpected scopes: %v (inside containers: %v)", app.Scopes, app.GloballyInstalledInsideContainers)
	}
	// The one program comes from backend/container/; nothing is bundled in infra/.
	if app.Container == nil || app.Container.SourceDigest == "" || !slices.Equal(app.Container.Commands, []string{"remote-browser"}) {
		t.Fatalf("unexpected container build: %+v", app.Container)
	}
	if app.Service == nil || !slices.Equal(app.Service.Command, []string{"/usr/local/bin/remote-browser", "serve"}) {
		t.Fatalf("the service must run the built program: %+v", app.Service)
	}
	if app.Socket == nil || app.Socket.Port != 8856 {
		t.Fatalf("the drawer's socket relay must reach the service port: %+v", app.Socket)
	}
	if app.Preinstall != "infra/preinstall.sh" || app.Uninstall != "infra/uninstall.sh" {
		t.Fatalf("preinstall %q, uninstall %q", app.Preinstall, app.Uninstall)
	}
	// Remote isolates project containers on the bridge, so only its relay can
	// reach the socket port: no ticket, so no host backend and no secret.
	if app.Backend != nil || len(app.Env) != 0 || len(app.Service.Environment) != 0 {
		t.Fatalf("Browser needs no host backend or access token: backend %+v, env %+v, service env %+v",
			app.Backend, app.Env, app.Service.Environment)
	}
}

func TestBrowserInstallerBuildsItsProgramWithoutAPayload(t *testing.T) {
	registry := applicationtest.Registry(t)
	script, ok := registry.Script("browser")
	if !ok {
		t.Fatal("missing generated install script")
	}
	// infra/uninstall.sh removes the program and the marker the build writes.
	for _, want := range []string{`-o "$APP_BUILD_DIR"/'remote-browser' './cmd/remote-browser'`, "/usr/local/lib/remote/browser.build"} {
		if !strings.Contains(string(script), want) {
			t.Errorf("install script lacks %q", want)
		}
	}
	if _, err := os.Stat("../infra/payload.tar.gz"); !os.IsNotExist(err) {
		t.Error("infra/payload.tar.gz is back; ship container code from backend/container/")
	}
}

func TestBrowserContainerProgramBuilds(t *testing.T) {
	registry := applicationtest.Registry(t)
	script, ok := registry.Script("browser")
	if !ok {
		t.Fatal("missing generated install script")
	}
	applicationtest.BuildContainer(t, script, "remote-browser")
}

func TestBrowserUninstallKeepsTheProfile(t *testing.T) {
	raw, err := os.ReadFile("../infra/uninstall.sh")
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(string(raw), "\n") {
		if !strings.HasPrefix(strings.TrimSpace(line), "#") && strings.Contains(line, "/workspace") {
			t.Errorf("uninstall.sh must keep the profile and its saved logins: %s", line)
		}
	}
}

// The container program's settings live in config.json; the manifest, the
// skill and the scripts repeat a few of them and must agree.
func TestBrowserFilesAgreeWithConfig(t *testing.T) {
	raw, err := os.ReadFile("../backend/container/internal/config/config.json")
	if err != nil {
		t.Fatal(err)
	}
	var config struct {
		Ports struct {
			Drawer   int `json:"drawer"`
			DevTools int `json:"devtools"`
		} `json:"ports"`
		Session struct {
			Unit     string   `json:"unit"`
			User     string   `json:"user"`
			StateDir string   `json:"stateDir"`
			Folders  []string `json:"folders"`
		} `json:"session"`
		Rules struct {
			File string `json:"file"`
		} `json:"rules"`
		Discovery struct {
			File string `json:"file"`
		} `json:"discovery"`
	}
	if err := json.Unmarshal(raw, &config); err != nil {
		t.Fatal(err)
	}
	app, _ := applicationtest.Registry(t).Get("browser")
	if app.Socket == nil || app.Socket.Port != config.Ports.Drawer {
		t.Errorf("application.json socket port %+v, config.json ports.drawer %d", app.Socket, config.Ports.Drawer)
	}
	read := func(name string) string {
		raw, err := os.ReadFile("../" + name)
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	type mention struct{ file, text string }
	mentions := []mention{
		{"skills/browser/SKILL.md", "http://127.0.0.1:" + strconv.Itoa(config.Ports.DevTools)},
		{"skills/browser/SKILL.md", config.Session.StateDir + "/" + config.Rules.File},
		{"infra/preinstall.sh", config.Session.Unit + ".service"},
		{"infra/uninstall.sh", config.Session.Unit + ".service"},
		{"infra/uninstall.sh", config.Discovery.File},
		{"infra/install.sh", "useradd --system --shell /usr/sbin/nologin " + config.Session.User},
		// Chrome's download directory is one of the folders agents keep their work in.
		{"infra/install.sh", `"DownloadDirectory": "` + config.Session.StateDir + `/downloads"`},
	}
	for _, folder := range config.Session.Folders {
		mentions = append(mentions, mention{"skills/browser/SKILL.md", "`" + folder + "/`"})
	}
	if !slices.Contains(config.Session.Folders, "downloads") {
		t.Error("config.json's session folders must include downloads, Chrome's download directory")
	}
	for _, m := range mentions {
		if !strings.Contains(read(m.file), m.text) {
			t.Errorf("%s does not mention %q from config.json", m.file, m.text)
		}
	}
}

// The skill carries Browser's default rules, and the settings panel shows them
// from the container program: the two must be the same text.
func TestBrowserSkillCarriesTheDefaultRules(t *testing.T) {
	skill, err := os.ReadFile("../skills/browser/SKILL.md")
	if err != nil {
		t.Fatal(err)
	}
	defaults, err := os.ReadFile("../backend/container/internal/rules/default.md")
	if err != nil {
		t.Fatal(err)
	}
	_, rest, ok := strings.Cut(string(skill), "<!-- default-rules:start -->\n")
	block, _, closed := strings.Cut(rest, "<!-- default-rules:end -->")
	if !ok || !closed {
		t.Fatal("the skill's default rules must sit between the default-rules markers")
	}
	if strings.TrimSpace(block) != strings.TrimSpace(string(defaults)) {
		t.Error("the skill's default rules differ from backend/container/internal/rules/default.md")
	}
}
