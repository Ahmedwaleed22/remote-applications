package rules

import (
	"os"
	"path/filepath"
	"testing"
)

func TestAProjectWithoutItsOwnRulesUsesTheDefaults(t *testing.T) {
	text, custom, err := Load(filepath.Join(t.TempDir(), "instructions.md"))
	if err != nil || custom || text != Default {
		t.Fatalf("Load = %q, %v, %v", text, custom, err)
	}
}

func TestSavedRulesReplaceTheDefaultsUntilCleared(t *testing.T) {
	path := filepath.Join(t.TempDir(), "instructions.md")
	if custom, err := Save(path, "Agents may post on our own blog without asking."); err != nil || !custom {
		t.Fatalf("Save = %v, %v", custom, err)
	}
	if text, custom, _ := Load(path); !custom || text != "Agents may post on our own blog without asking.\n" {
		t.Fatalf("Load = %q, %v", text, custom)
	}
	for _, reset := range []string{"", "  \n", Default} {
		Save(path, "custom")
		if custom, err := Save(path, reset); err != nil || custom {
			t.Fatalf("Save(%q) = %v, %v", reset, custom, err)
		}
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("saving %q kept the project's rules file", reset)
		}
	}
}
