import { resolve } from 'node:path'
import { assertContract as assert, createContractReader } from './lib/contract.mjs'

const root = resolve(import.meta.dirname, '..')
const read = createContractReader(root)
const desktopSource = read('src-tauri/src/lib.rs')

assert(
  desktopSource.includes('.about(Some(about_metadata))'),
  'the About menu must receive metadata so Windows and Linux open a native dialog',
)
assert(
  !desktopSource.includes('.about(None)'),
  'the About menu must not silently no-op on Windows or Linux',
)
for (const field of ['name', 'version', 'authors', 'comments', 'license', 'website']) {
  assert(
    desktopSource.includes(`.${field}(Some(`),
    `the native About dialog must include ${field} metadata`,
  )
}
assert(
  desktopSource.includes('show_menu_action_error(app, "打开插件管理窗口", error)'),
  'plugin management menu failures must be shown to the user',
)
assert(
  desktopSource.includes('show_menu_action_error(app, "打开软件更新窗口", error)'),
  'software update menu failures must be shown to the user',
)

const editMenu = desktopSource.match(
  /#\[cfg\(target_os = "macos"\)\]\s*\{([\s\S]*?)\}\s*#\[cfg\(not\(target_os = "macos"\)\)\]/u,
)?.[1]

assert(editMenu, 'the macOS desktop menu must include a platform-scoped Edit submenu')
assert(
  editMenu.includes('SubmenuBuilder::with_id(app, EDIT_MENU_ID, "Edit")'),
  'the macOS desktop menu must build a native Edit submenu',
)
for (const command of ['cut', 'copy', 'paste', 'select_all']) {
  assert(
    editMenu.includes(`.${command}()`),
    `the macOS Edit menu must include the native ${command} command`,
  )
}
assert(
  !editMenu.includes('.text('),
  'macOS Edit commands must remain native predefined items with standard accelerators',
)
assert(
  editMenu.includes('menu.item(&edit).build()'),
  'the native Edit submenu must be attached to the application menu',
)

// Until desktop pairing ships, the Companion must point to a runnable demo.
const pairingPanel = read('companion.html').match(/<section id="pairing-panel"[^>]*>([\s\S]*?)<\/section>/u)?.[1]
assert(pairingPanel, 'the Companion must retain its unpaired onboarding panel')
if (!desktopSource.includes('"添加移动设备"')) {
  assert(!pairingPanel.includes('添加移动设备'), 'Companion must not advertise an absent desktop pairing menu')
  const scripts = JSON.parse(read('package.json')).scripts
  for (const name of ['dev', 'relay:dev', 'companion:demo']) {
    assert(scripts[name] && pairingPanel.includes(`<code>pnpm ${name}</code>`),
      `Companion pairing must point to the implemented pnpm ${name} entry point`)
  }
}

console.log('Desktop menu contracts passed.')
