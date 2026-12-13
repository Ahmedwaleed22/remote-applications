// Package rules holds the project's rules for agents using the browser. The
// skill carries Browser's default rules; a project can replace them with its
// own, which its people write in the Browser drawer and which are kept in one
// file agents read before using the browser.
package rules

import (
	_ "embed"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// Default is the default rules, the same text as in the skill.
//
//go:embed default.md
var Default string

// Load returns the project's rules from path, or the default rules when the
// project has none of its own.
func Load(path string) (text string, custom bool, err error) {
	raw, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return Default, false, nil
	}
	if err != nil {
		return "", false, err
	}
	return string(raw), true, nil
}

// Save stores text as the project's rules. Empty text, or the default rules
// unchanged, removes the project's own rules so the default ones apply.
func Save(path, text string) (custom bool, err error) {
	if strings.TrimSpace(text) == "" || strings.TrimSpace(text) == strings.TrimSpace(Default) {
		if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return false, err
		}
		return false, nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return false, err
	}
	temporary := path + ".tmp"
	if err := os.WriteFile(temporary, []byte(strings.TrimRight(text, "\n")+"\n"), 0o644); err != nil {
		return false, err
	}
	return true, os.Rename(temporary, path)
}
