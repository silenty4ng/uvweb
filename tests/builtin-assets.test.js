import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import F from '../src/core/firmware.js'
import Font from '../src/core/font.js'

function builtin(name) {
  return new Uint8Array(readFileSync(new URL(`../public/builtin/${name}`, import.meta.url)))
}

describe('内置固件与字库', () => {
  it('内置中文增强固件可解析且版本正确', () => {
    const bytes = builtin('K10PRO_CHI_v8.01.49_gb18030.bin')
    assert.strictEqual(bytes.length, 121494)
    const info = F.parseFirmware(bytes)
    assert.strictEqual(info.version, '8.01.49')
    assert.strictEqual(info.payloadSize, 121476)
    assert.strictEqual(info.blocks, Math.ceil(info.payloadSize / 256))
  })

  it('内置字库为 K10 列页布局且在可用区内', () => {
    const bytes = builtin('gb18030_l1_font_k10.bin')
    assert.strictEqual(bytes.length, 781136)
    const info = Font.parseFont(bytes)
    assert.strictEqual(info.glyphs, 29259)
    assert.strictEqual(info.layout, 1)
    assert.strictEqual(info.addr, 0x0D7000)
    assert.strictEqual(info.end, 0x195B50)
  })
})
