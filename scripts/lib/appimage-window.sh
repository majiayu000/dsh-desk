# Sourced by the Linux AppImage smoke check inside its isolated X display.
has_viewable_desk_window() {
  local tree id row
  local title='^"[^"]*DSH Desk[^"]*":'
  tree=$(LC_ALL=C xwininfo -root -tree) || return 1
  while read -r id row; do
    [[ $id =~ ^0x[[:xdigit:]]+$ && $row =~ $title ]] || continue
    if LC_ALL=C xwininfo -id "$id" -stats 2>/dev/null |
      grep -E '^[[:space:]]*Map State: IsViewable$' >/dev/null; then
      return 0
    fi
  done <<< "$tree"
  return 1
}
