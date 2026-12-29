import { assertContract as assert } from './contract.mjs'

export function assertModelsEntry(entries) {
  const rows = Array.isArray(entries) ? entries.filter((row) => row?.id === 'ui-settings-models') : []
  assert(rows.length === 1 && rows[0].name === '@deepseek-ai/dsh-client-ui-settings-models',
    'real Web profile does not mount Models onboarding')
  assert(rows[0].disabled === undefined || rows[0].disabled === false,
    'Models onboarding is disabled or its enablement is unverified')
}
