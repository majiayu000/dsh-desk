import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveReviewedOperation } from '../src/plugin-review.ts'
import type { PluginInspection } from '../src/plugins.ts'

function inspection(overrides: Partial<PluginInspection>): PluginInspection {
  return {
    source: 'example-plugin',
    kind: 'registry',
    name: 'example-plugin',
    version: '1.4.0',
    integrity: 'sha512-example',
    repository: null,
    trustSignal: 'npm integrity（只能校验内容，不代表维护者签名）',
    lifecycleScripts: [],
    risk: 'low',
    warnings: [],
    permissionNotice: 'notice',
    ...overrides,
  }
}

test('a reviewed registry install is pinned to the inspected version', () => {
  assert.deepEqual(
    resolveReviewedOperation('add', 'example-plugin', inspection({})),
    { action: 'add', operand: 'example-plugin@1.4.0' },
  )
})

test('a reviewed registry update installs the exact inspected version', () => {
  assert.deepEqual(
    resolveReviewedOperation('update', 'example-plugin', inspection({})),
    { action: 'add', operand: 'example-plugin@1.4.0' },
    'pnpm update ignores version specifiers, so the pinned upgrade must go through add',
  )
})

test('an already pinned operand stays at the version the inspection resolved', () => {
  assert.deepEqual(
    resolveReviewedOperation('add', 'example-plugin@1.2.3', inspection({})),
    { action: 'add', operand: 'example-plugin@1.4.0' },
  )
})

test('non-registry sources and incomplete metadata keep the typed operand', () => {
  assert.deepEqual(
    resolveReviewedOperation('add', '/local/plugin-dir', inspection({ kind: 'directory', name: null, version: null })),
    { action: 'add', operand: '/local/plugin-dir' },
  )
  assert.deepEqual(
    resolveReviewedOperation('update', 'example-plugin', inspection({ version: null })),
    { action: 'update', operand: 'example-plugin' },
  )
})

test('plugin candidate verification requires a fixed Harness version', () => {
  const gate = fileURLToPath(new URL('../plugin-verification/check-harness-version.mjs', import.meta.url))
  for (const version of ['1.2.3', '0.2.1-rc.5', '1.2.3-rc.1+build.001']) {
    const result = spawnSync(process.execPath, [gate, version], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
  }
  for (const version of ['', 'latest', 'next', '^0.2.1', '~0.2.1', '0.2.x', '1.2', '1.2.3 || 2.0.0', '01.2.3', '1.2.3-01']) {
    const result = spawnSync(process.execPath, [gate, version], { encoding: 'utf8' })
    assert.equal(result.status, 1, version)
    assert.match(result.stderr, /harness-version must be an exact SemVer/u)
  }
})
