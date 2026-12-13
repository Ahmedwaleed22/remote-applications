// Command architecture reads application Go files and reports source locations
// without loading dependencies or running application code.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/format"
	"go/parser"
	"go/token"
	"os"
	"path"
	"strconv"
	"strings"
)

const catalog = "futrx.local/catalog/applications/"
const remote = "github.com/futrx-com/remote.futrx.com"

type problem struct {
	File string `json:"file"`
	Line int    `json:"line"`
	Rule string `json:"rule"`
	Code string `json:"code"`
}

func main() {
	var files []string
	if err := json.NewDecoder(os.Stdin).Decode(&files); err != nil {
		fatal(err)
	}
	problems := []problem{}
	for _, file := range files {
		source, err := os.ReadFile(path.Join(os.Args[1], file))
		if err != nil {
			fatal(err)
		}
		problems = append(problems, check(file, source)...)
	}
	if err := json.NewEncoder(os.Stdout).Encode(problems); err != nil {
		fatal(err)
	}
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}

func within(name, root string) bool {
	return name == root || strings.HasPrefix(name, root+"/")
}

func check(file string, src []byte) []problem {
	// The caller supplies paths relative to the repository root.
	parts := strings.SplitN(file, "/", 4)
	id, rel := parts[2], parts[3]
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, file, src, parser.SkipObjectResolution)
	if err != nil {
		return []problem{{file, 1, "go-syntax", err.Error()}}
	}
	var result []problem
	report := func(pos token.Pos, rule, code string) {
		result = append(result, problem{file, fset.PositionFor(pos, false).Line, rule, code})
	}
	if formatted, err := format.Source(src); err == nil && !bytes.Equal(formatted, src) {
		report(f.Package, "go-format", "gofmt")
	}

	// Check a mirrored test as part of the package where Go compiles it.
	// Keep the original file path in diagnostics and PR comments.
	test := strings.HasSuffix(rel, "_test.go")
	if test && strings.HasPrefix(rel, "tests/backend/") {
		rel = strings.TrimPrefix(rel, "tests/")
	}
	dir := path.Dir(rel)
	container := within(dir, "backend/container")
	root := "backend"
	if container {
		root += "/container"
	}
	command := container && path.Dir(dir) == root+"/cmd"
	host := dir == "backend"
	switch {
	case test && within(dir, "tests"):
		// Catalog tests exercise the packaged application from outside its backend.
	case host || command:
		if f.Name.Name != "main" && !(test && f.Name.Name == "main_test") {
			report(f.Package, "entry", "package "+f.Name.Name)
		}
		if !test {
			checkExecutable(f, path.Base(file), command, report)
		}
	case strings.HasPrefix(dir, root+"/internal/"):
		name := f.Name.Name
		if test {
			name = strings.TrimSuffix(name, "_test")
		}
		if name != path.Base(dir) || name == "main" {
			report(f.Package, "package-name", name)
		}
		switch name {
		case "utils", "util", "helpers", "helper", "common", "models", "shared":
			report(f.Package, "domain", name)
		}
	default:
		report(f.Package, "private-package", "package "+f.Name.Name)
	}

	if within(dir, "backend") {
		checkScriptCommands(f, report)
	}

	own := catalog + id + "/backend"
	for _, spec := range f.Imports {
		name, _ := strconv.Unquote(spec.Path.Value)
		public := within(name, remote+"/pkg/applications") || (test && within(name, remote+"/pkg/applicationtest"))
		switch {
		case strings.HasPrefix(name, catalog) && !within(name, catalog+id):
			report(spec.Pos(), "other-app", name)
		case within(name, remote) && (container || !public):
			report(spec.Pos(), "sdk", name)
		case within(name, catalog+id) && (!within(name, own) || container != within(name, own+"/container")):
			report(spec.Pos(), "build-boundary", name)
		}
	}
	return result
}

// checkExecutable keeps production declarations in private packages.
func checkExecutable(f *ast.File, file string, command bool, report func(token.Pos, string, string)) {
	if file != "main.go" {
		report(f.Package, "entry", "extra executable file")
	}
	hasMain := false
	for _, decl := range f.Decls {
		switch d := decl.(type) {
		case *ast.FuncDecl:
			if d.Recv == nil && d.Name.Name == "main" {
				hasMain = true
			} else {
				report(d.Pos(), "wiring", d.Name.Name)
			}
		case *ast.GenDecl:
			for _, spec := range d.Specs {
				switch spec := spec.(type) {
				case *ast.ValueSpec:
					for _, name := range spec.Names {
						// Remote sets main.version with -ldflags when building commands.
						if command && d.Tok == token.VAR && name.Name == "version" {
							continue
						}
						report(name.Pos(), "wiring", d.Tok.String()+" "+name.Name)
					}
				case *ast.TypeSpec:
					report(spec.Pos(), "wiring", "type "+spec.Name.Name)
				}
			}
		}
	}
	if file == "main.go" && !hasMain {
		report(f.Package, "entry", "missing func main")
	}
}

// Check literal arguments even when the runtime is reached through lxc exec.
func checkScriptCommands(f *ast.File, report func(token.Pos, string, string)) {
	argument := func(expr ast.Expr) string {
		if lit, ok := expr.(*ast.BasicLit); ok && lit.Kind == token.STRING {
			value, _ := strconv.Unquote(lit.Value)
			return value
		}
		return ""
	}
	ast.Inspect(f, func(n ast.Node) bool {
		call, ok := n.(*ast.CallExpr)
		if !ok {
			return true
		}
		fn, ok := call.Fun.(*ast.SelectorExpr)
		if !ok || (fn.Sel.Name != "Command" && fn.Sel.Name != "CommandContext") {
			return true
		}
		for i := 1; i < len(call.Args); i++ {
			switch runtime := path.Base(argument(call.Args[i-1])); runtime {
			case "node", "nodejs", "bun", "deno":
				switch flag := argument(call.Args[i]); flag {
				case "-e", "--eval", "-p", "--print", "eval":
					report(call.Args[i-1].Pos(), "backend-language", runtime+" "+flag)
				}
			}
		}
		return true
	})
}
