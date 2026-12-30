#!/usr/bin/env bash
# Independent checks run even if one fails. No databases or bank credentials needed.
set -eu
cd "$(dirname "$0")/.."
service=finance-backend/sync-service
shared="${POCKETLENS_LOCAL_DIR:-$HOME/.pocketlens}"
python_bin="${PYTHON:-}"
if [[ -z "$python_bin" ]]; then
  for candidate in "${VIRTUAL_ENV:-$PWD/.venv}/bin/python" "$PWD/$service/.venv/bin/python" "$shared/venv/bin/python"; do
    if [[ -x "$candidate" ]]; then python_bin="$candidate"; break; fi
  done
fi
failed=0
check() {
  local name=$1 directory=$2
  shift 2
  printf '\n=== %s ===\n' "$name"
  if (cd "$directory" && "$@"); then
    printf 'PASS %s\n' "$name"
  else
    printf 'FAIL %s\n' "$name" >&2
    failed=1
  fi
}
printf 'PocketLens regression checks for %s (including working tree changes)\n' "$(git rev-parse --short HEAD)"
check TypeScript web ./node_modules/.bin/tsc -b
# Let jsdom supply per-window storage instead of Node's process-global storage.
if node --no-experimental-webstorage -e '' >/dev/null 2>&1; then
  check Vitest web env "NODE_OPTIONS=${NODE_OPTIONS:-} --no-experimental-webstorage" npm test
else
  check Vitest web npm test
fi
check Pytest "$service" "${python_bin:-python3}" -m pytest -q -m 'not integration'
exit "$failed"
