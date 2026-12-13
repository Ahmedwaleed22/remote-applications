package config

import (
	"strings"
	"testing"
	"time"
)

func TestTheBuiltInConfigLoads(t *testing.T) {
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.Display.Width != 1280 || c.Ports.DevTools != 9222 || c.Idle.After.Std() != 5*time.Minute {
		t.Fatalf("unexpected settings: %+v", c)
	}
}

func TestUnknownAndMissingSettingsAreRefused(t *testing.T) {
	if _, err := Parse([]byte(`{"ports": {"drawr": 8856}}`)); err == nil || !strings.Contains(err.Error(), "drawr") {
		t.Errorf("a misspelt setting was accepted: %v", err)
	}
	if _, err := Parse([]byte(`{"ports": {"drawer": 8856}}`)); err == nil || !strings.Contains(err.Error(), "display.width") {
		t.Errorf("missing settings were accepted: %v", err)
	}
	if _, err := Parse([]byte(`{"idle": {"after": 300}}`)); err == nil || !strings.Contains(err.Error(), `"5m"`) {
		t.Errorf("a duration without a unit was accepted: %v", err)
	}
}
