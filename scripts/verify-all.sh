#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

step="Check Node.js, npm, and curl"
work_dir=
server_pid=
server_log=

stop_server() {
  if [[ -n "$server_pid" ]]; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
    server_pid=
  fi
}

finish() {
  local status=$?
  trap - EXIT
  stop_server
  if (( status != 0 )) && [[ -n "$server_log" && -s "$server_log" ]]; then
    cat "$server_log" >&2
  fi
  if [[ -n "$work_dir" ]]; then
    rm -rf -- "$work_dir"
  fi
  if (( status == 0 )); then
    printf '\nPASS: dependencies, TypeScript, Vitest, production builds, health, registration, and JOS-2026-001 verified.\n'
  else
    printf '\nFAIL: %s (exit %d).\n' "$step" "$status" >&2
  fi
  exit "$status"
}

trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for tool in node npm curl; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    printf 'Required command missing: %s\n' "$tool" >&2
    exit 1
  fi
done

node_version=$(node -p 'process.versions.node')
npm_version=$(npm --version)
IFS=. read -r node_major node_minor _ <<< "$node_version"
if ! (( (node_major == 20 && node_minor >= 19) || (node_major == 22 && node_minor >= 13) ||
        node_major == 24 || node_major == 26 )); then
  printf 'Use Node.js 20.19+, 22.13+, 24.x, or 26.x. Detected %s.\n' "$node_version" >&2
  exit 1
fi
if ! (( ${npm_version%%.*} >= 7 )); then
  printf 'Use npm 7 or newer for workspace support. Detected %s.\n' "$npm_version" >&2
  exit 1
fi
printf 'Node.js %s · npm %s\n' "$node_version" "$npm_version"

step="Check or install dependencies"
if [[ ! -x node_modules/.bin/tsc ]] ||
   ! npm ls --workspaces --include-workspace-root --all >/dev/null 2>&1 ||
   ! node -e '
     const { createRequire } = require("node:module");
     const { resolve } = require("node:path");
     const Database = createRequire(resolve("server/package.json"))("better-sqlite3");
     new Database(":memory:").close();
   ' >/dev/null 2>&1; then
  npm ci --include=dev
fi

step="Typecheck workspaces and tests"
npx --no-install tsc --noEmit
npm run typecheck

step="Run Vitest"
npm test

step="Build the client and server"
npm run build

step="Prepare temporary smoke-test environment"
work_dir=$(mktemp -d "${TMPDIR:-/tmp}/justice-os-verify.XXXXXXXX")
secret=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')

start_server() {
  local mode=$1
  port=$(node -e '
    const listener = require("node:net").createServer();
    listener.listen(0, "127.0.0.1", () => {
      console.log(listener.address().port);
      listener.close();
    });
  ')
  # Curl accepts the production Secure session cookie for HTTP on localhost.
  origin="http://localhost:$port"
  url="$origin"
  server_log="$work_dir/$mode.log"
  NODE_ENV="$mode" HOST=127.0.0.1 PORT="$port" DATA_DIR="$work_dir/$mode-data" \
    JWT_SECRET="$secret" CLIENT_ORIGIN="$origin" ALLOW_LOCAL_HTTP=true TRUSTED_PROXY_HOPS=0 OPENAI_API_KEY= \
    node server/dist/index.js >"$server_log" 2>&1 &
  server_pid=$!

  for ((attempt=0; attempt<100; attempt++)); do
    if ! kill -0 "$server_pid" 2>/dev/null; then
      return 1
    fi
    if grep -Fxq "JusticeOS API listening on port $port" "$server_log"; then
      return 0
    fi
    sleep 0.1
  done
  printf 'Timed out waiting for the %s server.\n' "$mode" >&2
  return 1
}

request() {
  curl --noproxy '*' --resolve "localhost:$port:127.0.0.1" --silent --show-error --fail --max-time 10 "$@"
}

step="Smoke-test the compiled production server"
start_server production
request "$url/api/health" > "$work_dir/health.json"
node -e 'require("node:assert/strict").deepEqual(require(process.argv[1]), { status: "ok" })' "$work_dir/health.json"
request "$url/" > "$work_dir/index.html"
asset=$(node -e '
  const html = require("node:fs").readFileSync(process.argv[1], "utf8");
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  if (!asset) throw new Error("Built client script missing from the homepage");
  console.log(asset);
' "$work_dir/index.html")
request "$url$asset" >/dev/null
demo_status=$(curl --noproxy '*' --resolve "localhost:$port:127.0.0.1" --silent --show-error --max-time 10 -o /dev/null -w '%{http_code}' \
  -H "Origin: $origin" -H 'Content-Type: application/json' --data '{}' "$url/api/auth/demo")
[[ "$demo_status" == 404 ]]
printf 'PASS: production client, API health, and development-only judge route.\n'

step="Verify production registration and load the synthetic case"
cookie_jar="$work_dir/production.cookies"
registration_status=$(request -c "$cookie_jar" -o "$work_dir/registration.json" -w '%{http_code}' \
  -H "Origin: $origin" -H 'Content-Type: application/json' \
  --data '{"email":"evaluator@example.test","password":"local-smoke-test-password"}' "$url/api/auth/register")
[[ "$registration_status" == 201 ]]
request -b "$cookie_jar" "$url/api/auth/me" > "$work_dir/session.json"
request -b "$cookie_jar" -H "Origin: $origin" -X POST \
  "$url/api/cases/load-sample" > "$work_dir/sample.json"
node - "$work_dir" <<'NODE'
const assert = require("node:assert/strict");
const { join } = require("node:path");
const root = process.argv[2];
const { user } = require(join(root, "registration.json"));
assert.equal(user.email, "evaluator@example.test");
assert.deepEqual(require(join(root, "session.json")), { user, development: false });
const sample = require(join(root, "sample.json"));
assert.equal(sample.displayId, "JOS-2026-001");
assert.equal(sample.isSynthetic, true);
assert.deepEqual(sample.rounds.map(({ roundNumber }) => roundNumber), [1, 2, 3]);
assert.ok(sample.replay.some(({ flag }) => flag === "recurring_unresolved_objection"));
NODE
stop_server

step="Verify development-only judge sign-in"
start_server development
cookie_jar="$work_dir/development.cookies"
request -c "$cookie_jar" -H "Origin: $origin" -H 'Content-Type: application/json' \
  --data '{}' "$url/api/auth/demo" > "$work_dir/judge.json"
request -b "$cookie_jar" "$url/api/auth/me" > "$work_dir/judge-session.json"
node - "$work_dir" <<'NODE'
const assert = require("node:assert/strict");
const { join } = require("node:path");
const root = process.argv[2];
const { user } = require(join(root, "judge.json"));
assert.match(user.email, /^judge-.*@judge\.invalid$/);
assert.deepEqual(require(join(root, "judge-session.json")), { user, development: true });
NODE
stop_server
