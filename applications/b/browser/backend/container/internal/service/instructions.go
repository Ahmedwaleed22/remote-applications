package service

import (
	"encoding/json"
	"fmt"
	"path/filepath"

	"futrx.local/catalog/applications/browser/backend/container/internal/rules"
	"futrx.local/catalog/applications/browser/backend/container/internal/websocket"
)

// instructionsState is what the instructions panel in the project's settings
// shows: the project's rules, whether they are its own, and the default rules.
type instructionsState struct {
	Text     string `json:"text"`
	Custom   bool   `json:"custom"`
	Defaults string `json:"defaults"`
	Saved    bool   `json:"saved,omitempty"`
	Error    string `json:"error,omitempty"`
}

// serveInstructions lets the settings panel read and replace the project's rules for
// agents. It sends the current state, then saves every {"text": …} it gets;
// empty text or the defaults unchanged go back to the default rules.
func (s *Service) serveInstructions(conn *websocket.Conn) {
	defer conn.Close()
	path := filepath.Join(s.Config.Session.StateDir, s.Config.Rules.File)
	send := func(state instructionsState) error {
		state.Defaults = rules.Default
		payload, _ := json.Marshal(state)
		return conn.WriteMessage(websocket.Text, payload)
	}
	text, custom, err := rules.Load(path)
	if err != nil {
		send(instructionsState{Error: err.Error()})
		return
	}
	if send(instructionsState{Text: text, Custom: custom}) != nil {
		return
	}
	for {
		opcode, data, err := conn.ReadMessage()
		if err != nil {
			return
		}
		var request struct {
			Text *string `json:"text"`
		}
		switch {
		case opcode != websocket.Text || json.Unmarshal(data, &request) != nil || request.Text == nil:
			err = send(instructionsState{Text: text, Custom: custom, Error: `send {"text": "…"}`})
		case len(*request.Text) > s.Config.Rules.MaxBytes:
			err = send(instructionsState{Text: text, Custom: custom, Error: fmt.Sprintf("the rules are longer than %d bytes", s.Config.Rules.MaxBytes)})
		default:
			if custom, err = rules.Save(path, *request.Text); err != nil {
				err = send(instructionsState{Text: text, Custom: custom, Error: err.Error()})
				break
			}
			text, custom, _ = rules.Load(path)
			err = send(instructionsState{Text: text, Custom: custom, Saved: true})
		}
		if err != nil {
			return
		}
	}
}
