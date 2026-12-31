import assert from 'node:assert/strict'
import test from 'node:test'
import { clipboardPluginSource, parsePluginInstallInput } from '../src/plugin-source.ts'

test('a copied registry command yields only the add operand', () => {
  assert.deepEqual(
    parsePluginInstallInput('dsh plugin --profile web add @struktoai/mirage-dsh'),
    { operand: '@struktoai/mirage-dsh', fromCommand: true },
  )
  assert.deepEqual(
    parsePluginInstallInput('dsh plugin --profile web add github:omdsh-dev/dsh-at-file#e0db46f643ceceed5a9001e1a643b08855672b0d'),
    { operand: 'github:omdsh-dev/dsh-at-file#e0db46f643ceceed5a9001e1a643b08855672b0d', fromCommand: true },
  )
})

test('quoted commands, prompts, and extra prose still parse', () => {
  assert.equal(
    parsePluginInstallInput('`$ dsh plugin --profile web add @scope/plugin`').operand,
    '@scope/plugin',
  )
  assert.equal(
    parsePluginInstallInput('复制：dsh.exe plugin --profile tui add "owner/repo"').operand,
    'owner/repo',
  )
  assert.equal(
    parsePluginInstallInput('dsh plugin add @scope/plugin').operand,
    '@scope/plugin',
  )
})

test('a raw package spec is left unchanged', () => {
  assert.deepEqual(
    parsePluginInstallInput('@scope/dsh-plugin@1.2.3'),
    { operand: '@scope/dsh-plugin@1.2.3', fromCommand: false },
  )
  assert.deepEqual(parsePluginInstallInput('  '), { operand: '', fromCommand: false })
})

test('quoted local paths keep spaces inside the operand', () => {
  assert.deepEqual(
    parsePluginInstallInput('dsh plugin add "file:/Users/Alice Smith/plugin"'),
    { operand: 'file:/Users/Alice Smith/plugin', fromCommand: true },
  )
  assert.equal(
    parsePluginInstallInput("dsh plugin --profile web add 'file:/Users/Alice Smith/plugin'").operand,
    'file:/Users/Alice Smith/plugin',
  )
})

test('lookbehind-free matching still rejects a prefixed identifier', () => {
  assert.deepEqual(
    parsePluginInstallInput('notdsh plugin add @scope/plugin'),
    { operand: 'notdsh plugin add @scope/plugin', fromCommand: false },
  )
})

test('clipboard detection only fires for an explicit plugin add command', () => {
  assert.equal(clipboardPluginSource('dsh plugin --profile web add @scope/plugin'), '@scope/plugin')
  assert.equal(clipboardPluginSource('@scope/plugin'), null)
  assert.equal(clipboardPluginSource('dsh plugin --profile web why @scope/plugin'), null)
  assert.equal(clipboardPluginSource(''), null)
})

test('copied commands preserve unquoted local path operands', () => {
  const paths = [
    'file:.', 'file:..', '.', '..', '../..', './plugin(v2)', '/tmp/demo.',
    String.raw`C:\samples\Demo(v2)`,
  ]
  for (const operand of paths) {
    const command = `dsh plugin --profile web add ${operand}`
    assert.deepEqual(parsePluginInstallInput(command), { operand, fromCommand: true })
    assert.equal(clipboardPluginSource(command), operand)
  }
  assert.equal(clipboardPluginSource('Try dsh plugin add @scope/plugin.'), '@scope/plugin')
})

test('pasted add commands decode escaped spaces in unquoted POSIX local paths', () => {
  const paths = [
    [String.raw`file:/Users/Alice\ Smith/Local\ Plugin`, 'file:/Users/Alice Smith/Local Plugin'],
    [String.raw`./plugins/My\ Plugin`, './plugins/My Plugin'],
    [String.raw`../Demo\ Plugin.tgz`, '../Demo Plugin.tgz'],
    ['/tmp/Tab\\\tName', '/tmp/Tab\tName'],
  ]
  for (const [token, operand] of paths) {
    const command = 'dsh plugin --profile web add ' + token + ' next'
    assert.deepEqual(parsePluginInstallInput(command), { operand, fromCommand: true })
    assert.equal(clipboardPluginSource(command), operand)
    assert.deepEqual(parsePluginInstallInput(token), { operand: token, fromCommand: false })
  }
})

test('shell path decoding respects literal backslashes, word boundaries and other path styles', () => {
  assert.equal(
    clipboardPluginSource(String.raw`dsh plugin add ./My\ Plugin/part\\name\(v2\) next`),
    String.raw`./My Plugin/part\name(v2)`,
  )
  for (const operand of [
    String.raw`C:\Plugins\Demo`, String.raw`\\fileserver\share\Demo`,
    String.raw`file:C:\Plugins\Demo`, String.raw`.\plugins\Demo`,
    String.raw`./mixed\separators`,
  ]) {
    assert.equal(clipboardPluginSource(`dsh plugin add ${operand} next`), operand)
  }
  assert.equal(clipboardPluginSource('dsh plugin add "./My Plugin" next'), './My Plugin')
})

test('file: followed by a quoted local path is a single copied operand', () => {
  for (const [token, operand] of [
    ['file:"/Users/Alice Smith/Plugin"', 'file:/Users/Alice Smith/Plugin'],
    ["file:'./Local Plugin'", 'file:./Local Plugin'],
    ["file:'./trailing space '", 'file:./trailing space '],
    [String.raw`file:"C:\Local Plugins\Demo"`, String.raw`file:C:\Local Plugins\Demo`],
  ]) {
    const command = 'dsh plugin --profile web add ' + token + ' next'
    assert.deepEqual(parsePluginInstallInput(command), { operand, fromCommand: true })
    assert.equal(clipboardPluginSource(command), operand)
    assert.deepEqual(parsePluginInstallInput(token), { operand: token, fromCommand: false })
  }
})

test('copied POSIX paths decode escaped parentheses even without escaped spaces', () => {
  for (const [token, operand] of [
    [String.raw`./Demo\(v2\).tgz`, './Demo(v2).tgz'],
    [String.raw`file:../plugins/\(archived\)/demo`, 'file:../plugins/(archived)/demo'],
    [String.raw`/tmp/Demo\)`, '/tmp/Demo)'],
  ]) {
    const command = 'dsh plugin add ' + token + ' next'
    assert.deepEqual(parsePluginInstallInput(command), { operand, fromCommand: true })
    assert.equal(clipboardPluginSource(command), operand)
    assert.deepEqual(parsePluginInstallInput(token), { operand: token, fromCommand: false })
  }
})
