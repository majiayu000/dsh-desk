#!/usr/bin/env bash
set -euo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/../scripts/lib/appimage-window.sh"

# Simulate an X server: an unmapped window still appears in the tree.
xwininfo() {
  case "$*" in
    "-root -tree") printf '%s\n' "$tree_output"; return "$tree_status" ;;
    "-id 0x1 -stats") [[ -n $first ]] || return 1; printf '  Map State: %s\n' "$first" ;;
    "-id 0x2 -stats") printf '  Map State: %s\n' "$second" ;;
    *) return 1 ;;
  esac
}

probe() {
  local expected=$1 tree_output=$2 first=$3 second=${4-} tree_status=${5-0}
  local actual=1
  if has_viewable_desk_window; then actual=0; fi
  [[ $actual == "$expected" ]] || { echo "failed: $tree_output / $first / $second" >&2; exit 1; }
}

desk='  0x1 "DSH Desk": ("dsh-desk" "dsh-desk") 1180x780+0+0'
other='  0x2 "Settings": ("dsh-desk" "DSH Desk") 300x200+0+0'
next='  0x2 "DSH Desk - Home": ("dsh-desk" "dsh-desk") 1180x780+0+0'
probe 0 "$desk" IsViewable
probe 1 "$desk" IsUnMapped
probe 1 "$desk" IsUnviewable
probe 1 "$other" IsViewable IsViewable
probe 1 "$desk" ''
probe 0 "$desk"$'\n'"$next" IsUnMapped IsViewable
probe 0 "$desk"$'\n'"$next" '' IsViewable
probe 1 '' IsViewable
probe 1 "$desk" IsViewable '' 1
