// Package config is the Browser container program's settings. They live in
// config.json beside this file, which is built into the program: a change
// takes effect when Remote rebuilds the program on the next install. The
// catalog tests check that the manifest, the skill and the install scripts
// agree with it.
package config

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"
)

//go:embed config.json
var embedded []byte

// Config is config.json.
type Config struct {
	Ports     Ports     `json:"ports"`
	Display   Display   `json:"display"`
	Chrome    Chrome    `json:"chrome"`
	Session   Session   `json:"session"`
	Idle      Idle      `json:"idle"`
	Drawer    Drawer    `json:"drawer"`
	Rules     Rules     `json:"rules"`
	Discovery Discovery `json:"discovery"`
}

// Ports are TCP ports in the project container.
type Ports struct {
	// Drawer is where Remote's socket relay brings the drawer's WebSocket;
	// the manifest's socket port must match it.
	Drawer int `json:"drawer"`
	// DevTools is where agents connect, on loopback.
	DevTools int `json:"devtools"`
	// Chrome is Chrome's own DevTools port behind it, on loopback.
	Chrome int `json:"chrome"`
}

// Display is the virtual screen Chrome runs on, and the drawer shows.
type Display struct {
	// Number is the X display number, as in :99.
	Number int `json:"number"`
	// Width and Height are its size until a drawer asks for its own.
	Width  int `json:"width"`
	Height int `json:"height"`
	Depth  int `json:"depth"`
}

// Chrome is the browser itself.
type Chrome struct {
	Binary string `json:"binary"`
	// Flags follow the profile and DevTools port, which come from the
	// session and ports settings.
	Flags []string `json:"flags"`
}

// Session is the transient systemd unit that runs the display, the window
// manager and Chrome.
type Session struct {
	Unit string `json:"unit"`
	// User is who Chrome runs as; the install creates this user.
	User string `json:"user"`
	// StateDir holds the profile. It is in the workspace, so sign-ins
	// survive container replacement.
	StateDir string `json:"stateDir"`
	// MaxTasks is the unit's TasksMax. It counts threads, and Chrome passes
	// systemd's default of a few hundred with a few tabs open.
	MaxTasks int `json:"maxTasks"`
	// StartTimeout bounds a start, until Chrome's DevTools answer.
	StartTimeout Duration `json:"startTimeout"`
	// StopTimeout is how long Chrome and the display get to exit before
	// they are killed.
	StopTimeout Duration `json:"stopTimeout"`
	// Folders, in StateDir, hold what agents make and fetch with the
	// browser: downloads (Chrome's download directory), screenshots,
	// recordings, files to upload and scripts. The skill names them.
	Folders []string `json:"folders"`
}

// Idle is when the session's memory moves to swap.
type Idle struct {
	// After is how long nothing must have been connected.
	After      Duration `json:"after"`
	CheckEvery Duration `json:"checkEvery"`
}

// Drawer is the display connection from a drawer.
type Drawer struct {
	// MaxMessageBytes bounds one message from a drawer; a pasted clipboard
	// is the largest.
	MaxMessageBytes int `json:"maxMessageBytes"`
}

// Rules is the project's own rules for agents, which replace the skill's
// default rules.
type Rules struct {
	// File is in StateDir. It exists only while the project has its own rules.
	File     string `json:"file"`
	MaxBytes int    `json:"maxBytes"`
}

// Discovery lets tools that find a running Chrome on their own, such as an
// agent's built-in browser helper, find this one: a DevToolsActivePort file
// where they look, naming the DevTools port. Any browser path in it reaches
// the running Chrome, whatever its current browser id.
type Discovery struct {
	File        string `json:"file"`
	BrowserPath string `json:"browserPath"`
}

// Duration is a time.Duration written as a string, such as "5m".
type Duration time.Duration

// UnmarshalJSON reads a string such as "5m" or "10s".
func (d *Duration) UnmarshalJSON(data []byte) error {
	var text string
	if err := json.Unmarshal(data, &text); err != nil {
		return fmt.Errorf(`a duration is a string such as "5m": %w`, err)
	}
	value, err := time.ParseDuration(text)
	if err != nil {
		return err
	}
	*d = Duration(value)
	return nil
}

// Std is d as a time.Duration.
func (d Duration) Std() time.Duration { return time.Duration(d) }

// Load reads the built-in config.json.
func Load() (Config, error) { return Parse(embedded) }

// Parse reads a config.json. It refuses settings it does not know, and
// settings that are missing or zero.
func Parse(data []byte) (Config, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var c Config
	if err := decoder.Decode(&c); err != nil {
		return Config{}, fmt.Errorf("config.json: %w", err)
	}
	var missing []string
	for name, set := range map[string]bool{
		"ports.drawer": c.Ports.Drawer > 0, "ports.devtools": c.Ports.DevTools > 0, "ports.chrome": c.Ports.Chrome > 0,
		"display.number": c.Display.Number > 0, "display.width": c.Display.Width > 0,
		"display.height": c.Display.Height > 0, "display.depth": c.Display.Depth > 0,
		"chrome.binary": c.Chrome.Binary != "",
		"session.unit":  c.Session.Unit != "", "session.user": c.Session.User != "", "session.stateDir": c.Session.StateDir != "",
		"session.maxTasks": c.Session.MaxTasks > 0, "session.startTimeout": c.Session.StartTimeout > 0,
		"session.stopTimeout": c.Session.StopTimeout > 0,
		"idle.after":          c.Idle.After > 0, "idle.checkEvery": c.Idle.CheckEvery > 0,
		"drawer.maxMessageBytes": c.Drawer.MaxMessageBytes > 0,
		"session.folders":        len(c.Session.Folders) > 0,
		"rules.file":             c.Rules.File != "", "rules.maxBytes": c.Rules.MaxBytes > 0,
		"discovery.file": c.Discovery.File != "", "discovery.browserPath": strings.HasPrefix(c.Discovery.BrowserPath, "/devtools/browser/"),
	} {
		if !set {
			missing = append(missing, name)
		}
	}
	if len(missing) > 0 {
		sort.Strings(missing)
		return Config{}, fmt.Errorf("config.json: missing or zero: %s", strings.Join(missing, ", "))
	}
	return c, nil
}
