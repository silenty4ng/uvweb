import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import F from '../src/core/font.js'

const u32 = (value) => [value & 0xFF, (value >>> 8) & 0xFF, (value >>> 16) & 0xFF, (value >>> 24) & 0xFF]

/**
 * 按 v3 头部造一个最小字库：各区域偏移连续，
 * 数据长度与文件大小一致，+0x48 为 K10Pro 列页标记。
 */
function buildFont(options = {}) {
  const {
    layout = 1,
    fontBase = F.FONT_ADDR,
    glyphs = 29259,
    candidates = 28572,
    version = 3,
    dataLen = 64
  } = options
  const baseOff = 0x50
  const baseCount = 4096
  const offsetOff = baseOff + baseCount * 2
  const ckptOff = offsetOff + glyphs
  const ckptLen = Math.ceil(glyphs / 128) * 4
  const indexOff = ckptOff + ckptLen
  const dataOff = indexOff + glyphs * 4
  const size = dataOff + dataLen
  const bytes = new Uint8Array(size)
  bytes.set(Array.from('GB18030F').map((c) => c.charCodeAt(0)), 0)
  bytes.set(u32(version), 0x08)
  bytes.set(u32(candidates), 0x0c)
  bytes.set(u32(glyphs), 0x10)
  bytes.set(u32(indexOff), 0x14)
  bytes.set(u32(dataOff), 0x18)
  bytes.set(u32(baseCount), 0x1c)
  bytes.set(u32(fontBase), 0x20)
  bytes[0x24] = 16
  bytes[0x26] = 16
  bytes.set(u32(dataLen), 0x2c)
  bytes.set(u32(baseCount), 0x30)
  bytes.set(u32(baseOff), 0x34)
  bytes.set(u32(offsetOff), 0x38)
  bytes.set(u32(4), 0x3c)
  bytes.set(u32(ckptOff), 0x40)
  bytes.set(u32(128), 0x44)
  bytes[0x48] = layout
  for (let i = 0; i < dataLen; i++) bytes[dataOff + i] = (i * 13 + 7) & 0xFF
  return bytes
}

function fakeTransport({ corrupt = false } = {}) {
  const image = new Uint8Array(0x200000)
  image.fill(0xFF)
  const writes = []
  return {
    image,
    writes,
    async writeBlocks(addr, data, options = {}) {
      writes.push({ addr, size: data.length })
      const chunk = options.chunk || 128
      for (let offset = 0; offset < data.length; offset += chunk) {
        const size = Math.min(chunk, data.length - offset)
        image.set(data.slice(offset, offset + size), addr + offset)
        options.onBlock?.(offset + size, data.length)
      }
    },
    async readBlocks(addr, len) {
      if (corrupt) return new Uint8Array(len)
      return image.slice(addr, addr + len)
    }
  }
}

describe('字库文件解析', () => {
  it('读取 v3 头部并计算写入范围', () => {
    const bytes = buildFont()
    const parsed = F.parseFont(bytes)
    assert.strictEqual(parsed.version, 3)
    assert.strictEqual(parsed.glyphs, 29259)
    assert.strictEqual(parsed.candidates, 28572)
    assert.strictEqual(parsed.layout, 1)
    assert.strictEqual(parsed.addr, 0x0D7000)
    assert.strictEqual(parsed.end, 0x0D7000 + bytes.length)
    assert.strictEqual(parsed.blocks, Math.ceil(bytes.length / 128))
    assert.strictEqual(parsed.fileSize, bytes.length)
  })

  it('拒绝非 GB18030F 文件', () => {
    const bytes = buildFont()
    bytes[0] = 0x58
    assert.throws(() => F.parseFont(bytes), /标识不是 GB18030F/)
  })

  it('拒绝未转换的源码行字布局', () => {
    assert.throws(() => F.parseFont(buildFont({ layout: 0 })), /行字布局/)
  })

  it('拒绝烧写地址不符的字库', () => {
    assert.throws(() => F.parseFont(buildFont({ fontBase: 0x0D8000 })), /烧写地址/)
  })

  it('拒绝数据长度与文件不一致的字库', () => {
    const bytes = buildFont()
    bytes.set(u32(65), 0x2c)
    assert.throws(() => F.parseFont(bytes), /数据长度不匹配/)
  })

  it('拒绝超出 0x1FF000 可用区的字库', () => {
    const bytes = buildFont({ dataLen: 0x1FF000 - 0x0D7000 })
    assert.throws(() => F.parseFont(bytes), /超出可用区/)
  })

  it('拒绝过短的文件', () => {
    assert.throws(() => F.parseFont(new Uint8Array(32)), /过短/)
  })
})

describe('字库写入流程', () => {
  it('按 128B 补块写入 0x0D7000 并回读校验', async () => {
    const bytes = buildFont()
    const parsed = F.parseFont(bytes)
    const transport = fakeTransport()
    const progress = []
    const logs = []
    const result = await F.writeFont(transport, parsed, {
      onProgress: (percent) => progress.push(percent),
      onLog: (message) => logs.push(message)
    })
    assert.strictEqual(result.addr, F.FONT_ADDR)
    assert.strictEqual(result.size % 128, 0)
    assert.strictEqual(result.glyphs, parsed.glyphs)
    assert.strictEqual(transport.writes.length, 1)
    assert.strictEqual(transport.writes[0].addr, F.FONT_ADDR)
    assert.strictEqual(Array.from(transport.image.slice(F.FONT_ADDR, F.FONT_ADDR + 8)).map((b) => String.fromCharCode(b)).join(''), 'GB18030F')
    assert.strictEqual(transport.image[F.FONT_ADDR + bytes.length], 0xFF, '末尾应补 0xFF')
    assert.strictEqual(progress.at(-1), 100)
    assert.ok(logs.some((item) => item.includes('回读校验通过')))
  })

  it('回读内容不一致时报告失败', async () => {
    const parsed = F.parseFont(buildFont())
    const transport = fakeTransport({ corrupt: true })
    await assert.rejects(
      F.writeFont(transport, parsed, { onLog: () => {} }),
      /回读不一致/
    )
  })
})
