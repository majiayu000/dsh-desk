import { assertContract as assert } from './contract.mjs'

export function assertCompanionOnboarding(html, scripts) {
  // A planned menu label in Rust doesn't provide an onboarding path. Change
  // this contract explicitly when users can actually pair from the desktop.
  const panel = html.replace(/<!--[\s\S]*?-->/gu, '')
    .match(/<section id="pairing-panel"[^>]*>([\s\S]*?)<\/section>/u)?.[1]
  assert(panel, 'the Companion must retain its unpaired onboarding panel')
  assert(!panel.includes('添加移动设备'), 'Companion must not advertise an absent desktop pairing menu')
  for (const name of ['dev', 'relay:dev', 'companion:demo']) {
    assert(typeof scripts?.[name] === 'string' && scripts[name].trim() && panel.includes(`<code>pnpm ${name}</code>`),
      `Companion pairing must point to the implemented pnpm ${name} entry point`)
  }
}
