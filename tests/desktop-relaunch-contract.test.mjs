import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('macOS reopen requires an unconditional dispatch, not the name of the helper', async (t) => {
  const lib = fileURLToPath(new URL('../src-tauri/src/lib.rs', import.meta.url))
  const singleInstance = 'tauri_plugin_single_instance::init(|app, _args, _cwd| { window_manager::handle_second_launch(app); })'
  const macArm = '#[cfg(target_os = "macos")]\ntauri::RunEvent::Reopen { .. } => {'
  const call = 'window_manager::reopen_closed_harness_window(app)'
  const real = fs.readFileSync(lib, 'utf8')
  let source
  const read = fs.readFileSync
  t.mock.method(fs, 'readFileSync', (path, ...args) => path === lib ? source : read(path, ...args))
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  let index = 0
  const fixture = (body) => singleInstance + '\n' + macArm + '\n' + body + '\n}\n_ => {}'
  for (const [name, rust, pass] of [
    ['repository wiring', real, true],
    ['handled error', fixture('if let Err(e) = ' + call + ' { eprintln!("{e}"); }'), true],
    ['direct dispatch', fixture(call + ';'), true],
    ['leading line comment', fixture('// helper owns visibility\nlet _ = ' + call + ';'), true],
    ['nested leading comment with brace', fixture('/* } /* nested */ */\nmatch ' + call + ' { _ => {} }'), true],
    ['absent dispatch', fixture(''), false],
    ['line comment only', fixture('// ' + call), false],
    ['block comment only', fixture('/* ' + call + '; */'), false],
    ['diagnostic only', fixture('eprintln!("' + call + '");'), false],
    ['auxiliary-window guard', fixture('if no_visible_windows { let _ = ' + call + '; }'), false],
    ['different arm', fixture('') + '\nSome(other) => { let _ = ' + call + '; }', false],
    ['missing second-instance hook', fixture(call + ';').replace('handle_second_launch', 'ignore'), false],
  ]) {
    source = rust
    const run = import('../scripts/test-desktop-relaunch-contract.mjs?regression=' + index++)
    await t.test(name, async () => {
      if (pass) await assert.doesNotReject(run)
      else await assert.rejects(run, /reopen|second launch/i)
    })
  }
})
