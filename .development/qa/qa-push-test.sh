#!/usr/bin/env bash
# Run both sides of tools/qa-push against a temporary store. No server needed.
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export QA_ENV_FILE="$work/fixture.env" CORE="$work/.core" QA_FIXTURE="$work"
export PATH="$work/bin:$PATH"

mkdir -p "$work/bin" "$work/.core" "$work/.development"
cp -r tools "$work/"
cp -r .development/guardrails "$work/.development/"
cd "$work"
cat > fixture.env <<'CONFIG'
QA_SSH_HOST=fixture.invalid
QA_SSH_USER=root
QA_PUBLIC_HOST=fixture.invalid
QA_SSH_KEY=/dev/null
QA_KNOWN_HOSTS_FILE=/dev/null
CONFIG

cat > bin/ssh <<'SH'
#!/usr/bin/env bash
set -eu
while [[ $1 == -* ]]; do shift 2; done
[[ $1 == root@fixture.invalid ]]
shift
if [[ $1 == mktemp ]]; then
	mktemp "$QA_FIXTURE/upload.XXXXXX"
else
	[[ $1 == "bash -s -- "* ]]
	bash -c "$1"
fi
SH
cat > bin/scp <<'SH'
#!/usr/bin/env bash
set -eu
target=${!#}
[[ $target == "root@fixture.invalid:$QA_FIXTURE/upload."* ]]
cp "${@: -2:1}" "${target#*:}"
SH
cat > bin/systemctl <<'SH'
#!/usr/bin/env bash
case "$1" in
	show) echo "Environment=DATA_DIR=$QA_FIXTURE/data" ;;
	restart)
		echo restart >> "$QA_FIXTURE/restarts"
		if [[ -f "$QA_FIXTURE/fail-once" ]]; then
			rm "$QA_FIXTURE/fail-once"
			exit 1
		fi ;;
	is-active) exit 0 ;;
	*) exit 1 ;;
esac
SH
printf '#!/bin/sh\nexit 0\n' > bin/curl
chmod +x bin/*

app=applications/d/demo
store=data/app-packages
live=$store/applications/demo
mkdir -p "$app/ui/scripts" "$app/tests/ui/scripts" "$live" "$store/meta"
echo '{"id":"demo","version":"1"}' > "$live/application.json"
echo '{"uploadedBy":"marketplace"}' > "$store/meta/demo.json"
echo '{"id":"demo","version":"2"}' > "$app/application.json"
echo 'export default function activate() {}' > "$app/ui/scripts/main.js"
echo "import test from 'node:test'; test('activate', () => {});" > "$app/tests/ui/scripts/main.test.mjs"
git init -q
git add applications
git -c user.name=Fixture -c user.email=test@example.invalid commit -qm fixture

# Missing README must fail the real architecture check before upload.
if tools/qa-push demo > check.log 2>&1; then exit 1; fi
grep -q 'readme' check.log
test ! -e restarts
echo Demo > "$app/README.md"

# Skip the core build in this fixture. Exercise the real packaging and remote script.
tools/qa-push --skip-check demo
tools/qa-push --status > status.log
grep -q '2-dev.*pushed.*+uncommitted.*--restore brings back 1' status.log
echo '// edit' >> "$app/ui/scripts/main.js"
tools/qa-push --skip-check demo
cmp "$app/ui/scripts/main.js" "$live/ui/scripts/main.js"
test "$(wc -l < restarts)" -eq 1

echo '{"id":"demo","version":"3"}' > "$app/application.json"
touch fail-once
if tools/qa-push --skip-check demo > failed.log 2>&1; then exit 1; fi
grep -q 'putting the previous copy back' failed.log
jq -e '.version | startswith("2-dev.")' "$live/application.json" >/dev/null
tools/qa-push --skip-check demo
jq -e '.version | startswith("3-dev.")' "$live/application.json" >/dev/null
tools/qa-push --restore demo
jq -e '.version == "1"' "$live/application.json" >/dev/null
jq -e '.uploadedBy == "marketplace"' "$store/meta/demo.json" >/dev/null

# Without a previous release, restore removes the temporary package.
mv "$live" original
mv "$store/meta/demo.json" original.json
tools/qa-push --skip-check demo
tools/qa-push --restore demo
test ! -e "$live"
test ! -e "$store/meta/demo.json"
echo "QA push tests passed"
