import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createClarityPlugin } from '../vite.config.js'

describe('Clarity 分析', () => {
  it('未配置项目 ID 时不生成插件', () => {
    assert.equal(createClarityPlugin(''), null)
  })

  it('生产构建时注入 Clarity 脚本', () => {
    const plugin = createClarityPlugin('abc123xyz0')
    assert.equal(plugin.name, 'clarity-analytics')
    assert.equal(plugin.apply, 'build')
    assert.equal(plugin.transformIndexHtml.order, 'pre')

    const html = plugin.transformIndexHtml.handler(
      '<!doctype html><html><head><title>UVWEB</title></head><body></body></html>'
    )
    assert.match(html, /<head>\s*<script>/)
    assert.match(html, /https:\/\/www\.clarity\.ms\/tag\/"\+i/)
    assert.match(html, /"script", "abc123xyz0"\)/)
  })

  it('拒绝不安全的项目 ID', () => {
    assert.throws(() => createClarityPlugin('abc";alert(1);//'), /无效的 VITE_CLARITY_PROJECT_ID/)
    assert.throws(() => createClarityPlugin('ABC123'), /无效的 VITE_CLARITY_PROJECT_ID/)
  })
})
