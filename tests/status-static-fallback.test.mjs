import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

for (const [file, label, pending] of [
  ['site/index.html', 'UNKNOWN', /\b(?:loading|fetching|waiting)\b/i],
  ['site/zh-CN/index.html', '未知', /加载中|正在获取|等待/],
]) {
  const page = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
  const radar = page.match(/<section\b[^>]*\bid="status"[^>]*>([\s\S]*?)<\/section>/)?.[1]
  const hero = radar?.match(/<aside\b[^>]*\bdata-overall\b[^>]*>([\s\S]*?)<\/aside>/)?.[1]
  test(file + ': the static headline reports unknown', () => {
    assert.ok(hero)
    assert.ok(hero.includes('data-overall-label>' + label + '<'))
  })
  test(file + ': no pending request is promised without the status module', () => {
    assert.ok(radar)
    assert.doesNotMatch(radar, pending)
  })
  test(file + ': a public compatibility workflow is reachable without script', () => {
    assert.ok(hero)
    assert.match(hero, /<a\b[^>]*href="https:\/\/github\.com\/majiayu000\/dsh-desk\/actions\/workflows\/compatibility\.yml"[^>]*\baria-label="[^"]+"/)
  })
}
