import { resolve } from 'node:path'
import { assertContract as assert, createContractReader } from './lib/contract.mjs'

const root = resolve(import.meta.dirname, '..')
const read = createContractReader(root)
const desktopSource = read('src-tauri/src/lib.rs')

// Launching a running app again starts a second process on Windows and Linux, which
// the single-instance plugin reports to the first one.
assert(
  /tauri_plugin_single_instance::init\(\|app, _args, _cwd\| \{\s*window_manager::handle_second_launch\(app\);\s*\}\)/u.test(
    desktopSource,
  ),
  'a second launch must go through window_manager::handle_second_launch so a closed main window is reopened',
)

// macOS starts no second process for a Dock, Finder or Spotlight activation of a
// running app. It only delivers RunEvent::Reopen, which the plugin never sees.
const arm = /#\[cfg\(target_os = "macos"\)\]\s*tauri::RunEvent::Reopen \{ \.\. \} => \{/u.exec(desktopSource)

assert(
  arm,
  'the macOS run loop must handle RunEvent::Reopen whatever has_visible_windows says: the plugin or update window that keeps the app alive is visible',
)

// Check the first statement, not a substring in a comment, diagnostic, or
// conditional block. The helper itself decides whether the main window exists.
function afterLeadingTrivia(body) {
  let rest = body.trimStart()
  while (rest.startsWith('//') || rest.startsWith('/*')) {
    if (rest.startsWith('//')) {
      const end = rest.indexOf('\n')
      if (end === -1) return ''
      rest = rest.slice(end + 1).trimStart()
    } else {
      const delimiters = /\/\*|\*\//gu
      let depth = 0
      let end = -1
      for (const token of rest.matchAll(delimiters)) {
        depth += token[0] === '/*' ? 1 : -1
        if (depth === 0) { end = token.index + 2; break }
      }
      if (end === -1) return ''
      rest = rest.slice(end).trimStart()
    }
  }
  return rest
}

const body = afterLeadingTrivia(desktopSource.slice(arm.index + arm[0].length))
assert(
  /^(?:if\s+let\s+Err\(\w+\)\s*=\s*|let\s+_\s*=\s*|match\s+)?window_manager::reopen_closed_harness_window\(app\)\s*(?:;|\{)/u.test(body),
  'a macOS Dock or Finder reopen must dispatch to the window helper unconditionally',
)

console.log('Desktop relaunch contracts passed.')
