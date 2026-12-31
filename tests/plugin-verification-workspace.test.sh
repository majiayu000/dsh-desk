#!/usr/bin/env bash
set -euo pipefail

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/checkout" "$tmp/elsewhere"
cp -R "$repo/tests/fixtures/dsh-test-plugin" "$tmp/checkout/plugin with spaces"
ln -s "$tmp/checkout" "$tmp/linked checkout"

# Run the composite action's shell step. Stub only the networked Harness CLI.
action=$(sed -n '/^      run: |$/,$p' "$repo/plugin-verification/action.yml" | sed '1d;s/^        //')
export GITHUB_ACTION_PATH="$repo/plugin-verification" HARNESS_VERSION=0.2.1-rc.5
export GITHUB_OUTPUT="$tmp/output" GITHUB_STEP_SUMMARY="$tmp/summary"
export PLUGIN_PATH='plugin with spaces'
EXPECTED_PLUGIN=$(cd -- "$tmp/checkout/$PLUGIN_PATH" && pwd -P)
export EXPECTED_PLUGIN
npx() {
  if [[ ${9-} == add ]]; then
    [[ ${10-} == "file:$EXPECTED_PLUGIN" ]] || return 1
    printf '%s\n' "${10}" >> "$ADD_CALLS"
  fi
}
export -f npx
export ADD_CALLS="$tmp/adds"
verify() (
  cd -- "$2"
  GITHUB_WORKSPACE="$1" bash -c "$action" >/dev/null
)
verify "$tmp/checkout" "$tmp/checkout"
verify "$tmp/linked checkout" "$tmp/checkout"
verify "$tmp/checkout/" "$tmp/checkout"
verify "$tmp/checkout" "$tmp/elsewhere"
[[ $(wc -l < "$ADD_CALLS") -eq 4 ]]
[[ $(grep -Fc 'result=candidate-passed' "$GITHUB_OUTPUT") -eq 4 ]]
