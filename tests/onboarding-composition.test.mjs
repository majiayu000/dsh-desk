import assert from 'node:assert/strict'
import test from 'node:test'
import { assertModelsEntry } from '../scripts/lib/onboarding-composition.mjs'

const models = { id: 'ui-settings-models', name: '@deepseek-ai/dsh-client-ui-settings-models' }
const other = { id: 'other', name: '@example/other', disabled: true }

for (const [label, entries, accepted] of [
  ['enabled row followed by disabled sibling', [models, other], true],
  ['disabled inside plugin config', [{ ...models, config: { disabled: true } }], true],
  ['long config before disabled flag', [{ ...models, config: { note: 'x'.repeat(200) }, disabled: true }], false],
  ['disabled before id', [{ disabled: true, ...models }], false],
  ['explicitly enabled', [{ ...models, disabled: false }], true],
  ['wrong package shares the id', [{ ...models, name: other.name }], false],
  ['right package under another id', [{ ...models, id: other.id }], false],
  ['duplicate id', [models, models], false],
  ['missing id', [], false],
  ['expression cannot prove enablement', [{ ...models, disabled: { __jsExpr: 'condition' } }], false],
]) {
  test(label, () => accepted ? assert.doesNotThrow(() => assertModelsEntry(entries))
    : assert.throws(() => assertModelsEntry(entries), /Models onboarding/u))
}
