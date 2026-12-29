import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogPackageSpec, searchCatalog } from '../src/plugin-catalog-search.ts'

const entries = [
  {
    id: 'orbits',
    title: '轨迹',
    package: '@example/orbits',
    version: '1.4.0',
    summary: '绘制曲线',
    category: 'tools',
    capabilities: ['导出 SVG'],
  },
  {
    id: 'weather',
    title: '天气',
    package: '@example/weather',
    version: '2.0.0-beta.1',
    summary: '生成图例',
    category: 'data',
    capabilities: ['导出 CSV'],
  },
]

test('catalog search finds a card by its displayed pinned package spec', () => {
  for (const entry of entries) {
    const displayed = catalogPackageSpec(entry)
    assert.equal(displayed, `${entry.package}@${entry.version}`)
    assert.deepEqual(searchCatalog(entries, 'all', displayed), [entry])
  }
})

test('catalog version search preserves case folding, whitespace and category filters', () => {
  assert.deepEqual(searchCatalog(entries, 'data', '  @EXAMPLE/WEATHER@2.0.0-BETA.1  '), [entries[1]])
  assert.deepEqual(searchCatalog(entries, 'tools', catalogPackageSpec(entries[1])), [])
  assert.deepEqual(searchCatalog(entries, 'all', '@example/weather@3.0.0'), [])
})

test('catalog keeps package-name, capability, text and empty searches working', () => {
  assert.deepEqual(searchCatalog(entries, 'all', '@example/orbits'), [entries[0]])
  assert.deepEqual(searchCatalog(entries, 'tools', '导出 svg'), [entries[0]])
  assert.deepEqual(searchCatalog(entries, 'all', '@example/orbits 绘制曲线'), [entries[0]])
  assert.deepEqual(searchCatalog(entries, 'all', '轨迹'), [entries[0]])
  assert.deepEqual(searchCatalog(entries, 'all', ''), entries)
  assert.deepEqual(searchCatalog(entries, 'data', ''), [entries[1]])
})
