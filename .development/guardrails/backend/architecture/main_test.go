package main

import (
	"go/format"
	"testing"
)

func TestArchitecture(t *testing.T) {
	const host = "futrx.local/catalog/applications/demo/backend"
	cases := []struct{ file, source, rule string }{
		{"main.go", "package main; func main() {}", ""},
		{"main.go", "package main; func run(){}; func main(){run()}", "wiring"},
		{"main.go", "package main; import \"fmt\"", "entry"},
		{"container/cmd/run/main.go", "package main; var version string; func main(){}", ""},
		{"container/cmd/run/main.go", "package main; type task int; func main(){}", "wiring"},
		{"container/main.go", "package main; func main(){}", "private-package"},
		{"internal/orders/service_test.go", "package orders_test", ""},
		{"internal/orders/service.go", "package another", "package-name"},
		{"internal/utils/helpers.go", "package utils", "domain"},
		{"internal/orders/run.go", `package orders; func run(){ exec.CommandContext(ctx, "lxc", "exec", id, "--", "node", "-e", js) }`, "backend-language"},
		{"container/internal/orders/run.go", `package orders; func run(){ exec.Command("/usr/bin/node", "--print", js) }`, "backend-language"},
		{"internal/orders/run.go", `package orders; func run(){ exec.Command("node", "--version") }`, ""},
		{"api/handler.go", "package api", "private-package"},
		{"internal/orders/model.go", "package orders; import \"" + remote + "/pkg/applications/rpc\"", ""},
		{"internal/orders/model.go", "package orders; import \"" + remote + "/internal/features/chat\"", "sdk"},
		{"container/internal/orders/model.go", "package orders; import \"" + remote + "/pkg/applications\"", "sdk"},
		{"internal/orders/model.go", "package orders; import alias \"" + catalog + "demo-other/backend\"", "other-app"},
		{"internal/orders/model.go", "package orders; import _ \"" + host + "/container/internal/orders\"", "build-boundary"},
		{"container/internal/orders/model.go", "package orders; import \"" + host + "/internal/orders\"", "build-boundary"},
		{"internal/orders/model.go", "package orders; import \"" + host + "/internal/containerio\"", ""},
		{"container/internal/orders/model.go", "package orders; import \"" + host + "/container/internal/client\"", ""},
	}
	for _, tc := range cases {
		t.Run(tc.file, func(t *testing.T) {
			source, err := format.Source([]byte(tc.source))
			if err != nil {
				t.Fatal(err)
			}
			got := check("applications/d/demo/backend/"+tc.file, source)
			if tc.rule == "" && len(got) == 0 {
				return
			}
			if len(got) != 1 || got[0].Rule != tc.rule || got[0].Line < 1 {
				t.Fatalf("want %q, got %+v", tc.rule, got)
			}
		})
	}
}

func TestMirroredPackageBoundaries(t *testing.T) {
	for _, tc := range []struct{ file, source, rule string }{
		{"internal/orders/service_test.go", "package wrong", "package-name"},
		{"container/internal/orders/service_test.go", "package orders; import \"" + remote + "/pkg/applicationtest\"", "sdk"},
		{"internal/orders/service_test.go", "package orders; import \"" + catalog + "demo/backend/container/internal/orders\"", "build-boundary"},
	} {
		file := "applications/d/demo/tests/backend/" + tc.file
		source, err := format.Source([]byte(tc.source))
		if err != nil {
			t.Fatal(err)
		}
		if got := check(file, source); len(got) != 1 || got[0].Rule != tc.rule || got[0].File != file {
			t.Errorf("%s: want %s, got %+v", file, tc.rule, got)
		}
	}
}
