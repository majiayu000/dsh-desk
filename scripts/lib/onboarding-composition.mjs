import { spawnSync } from 'node:child_process'
import { assertContract as assert } from './contract.mjs'

export function assertModelsEntry(entries) {
  const rows = Array.isArray(entries) ? entries.filter((row) => row?.id === 'ui-settings-models') : []
  assert(rows.length === 1 && rows[0].name === '@deepseek-ai/dsh-client-ui-settings-models',
    'real Web profile does not mount Models onboarding')
  assert(rows[0].disabled === undefined || rows[0].disabled === false,
    'Models onboarding is disabled or its enablement is unverified')
}

export function dumpWebProfile(entry, options, timeoutMs = 45_000) {
  const result = spawnSync(process.execPath, [entry, '--profile', 'web', '--dump-default-config'], {
    ...options, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL',
  })
  if (result.error?.code === 'ETIMEDOUT') {
    throw new Error(`real Harness Web profile dump timed out after ${timeoutMs}ms`, { cause: result.error })
  }
  if (result.error) throw result.error
  assert(result.status === 0, `real Harness composition exited ${result.status}: ${result.stderr}`)
  return result.stdout
}
