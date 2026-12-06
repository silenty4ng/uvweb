import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import SP from '../src/core/transport/serial-protocol.js'
import F from '../src/core/firmware.js'

/** 按 CPS 的写盘格式造一个固件：版本在 0x2000，末尾 2B 为整个文件的 CRC16/XMODEM */
function buildImage(version, payload) {
  const ver = new Uint8Array(16)
  for (let i = 0; i < version.length; i++) ver[i] = version.charCodeAt(i)
  const plain = new Uint8Array(payload.length + 18)
  plain.set(payload.subarray(0, F.VER_OFFSET), 0)
  plain.set(ver, F.VER_OFFSET)
  plain.set(payload.subarray(F.VER_OFFSET), F.VER_OFFSET + F.VER_LEN)
  const body = F.xorFileKey(plain.subarray(0, plain.length - 2))
  const crc = F.crc16Xmodem(body)
  const file = new Uint8Array(plain.length)
  file.set(body, 0)
  file[file.length - 2] = crc & 0xFF
  file[file.length - 1] = (crc >>> 8) & 0xFF
  return file
}

function demoPayload() {
  const payload = new Uint8Array(F.VER_OFFSET + 300)
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 7 + 13) & 0xFF
  return payload
}

const le16 = (b, o) => b[o] | (b[o + 1] << 8)
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0

describe('固件文件解析', () => {
  it('校验 CRC、去掩码并剥离版本段', () => {
    const payload = demoPayload()
    const parsed = F.parseFirmware(buildImage('8.01.49', payload))
    assert.strictEqual(parsed.version, '8.01.49')
    assert.strictEqual(parsed.fileSize, payload.length + 18)
    assert.strictEqual(parsed.payloadSize, payload.length)
    assert.strictEqual(parsed.blocks, Math.ceil(payload.length / 256))
    assert.deepStrictEqual(Array.from(parsed.payload), Array.from(payload))
  })

  it('CRC 不匹配时拒绝固件', () => {
    const file = buildImage('1.2.3', demoPayload())
    file[100] ^= 0xFF
    assert.throws(() => F.parseFirmware(file), /CRC 校验失败/)
  })

  it('过短或版本字段异常时拒绝', () => {
    assert.throws(() => F.parseFirmware(new Uint8Array(64)), /过短/)
    const payload = new Uint8Array(F.VER_OFFSET + 32)
    const bad = buildImage('\u0001\u0002', payload)
    assert.throws(() => F.parseFirmware(bad), /版本字段异常/)
  })
})

describe('固件升级帧', () => {
  it('728 连接请求带 16B 版本字符串', () => {
    const frame = SP.buildFirmwareConnectFrame('8.01.49')
    assert.strictEqual(frame.length, 28)
    const { frames } = SP.parseFrames(frame)
    assert.strictEqual(frames.length, 1)
    const body = frames[0].body
    assert.strictEqual(body[0] | (body[1] << 8), SP.FW.CONN_REQ)
    assert.strictEqual(body[2] | (body[3] << 8), 24)
    assert.strictEqual(String.fromCharCode(...body.slice(4, 11)), '8.01.49')
    assert.strictEqual(body.length, 20)
  })

  it('705 数据块：272B 报文 + 256B 数据', () => {
    const block = new Uint8Array(256)
    block.forEach((_, i) => { block[i] = i & 0xFF })
    const frame = SP.buildFirmwareDataFrame(0x11223344, 5, 472, block)
    assert.strictEqual(frame.length, 280)
    const { frames } = SP.parseFrames(frame)
    const body = frames[0].body
    assert.strictEqual(body.length, 272)
    assert.strictEqual(le16(body, 0), SP.FW.DATA_REQ)
    assert.strictEqual(le16(body, 2), 272)
    assert.strictEqual(le32(body, 4), 0x11223344)
    assert.strictEqual(le16(body, 8), 5)
    assert.strictEqual(le16(body, 10), 472)
    assert.strictEqual(le16(body, 12), 256)
    assert.deepStrictEqual(Array.from(body.slice(16, 24)), [0, 1, 2, 3, 4, 5, 6, 7])
  })

  it('706 应答读取结果码与失败重试', async () => {
    const ack = new Uint8Array(12)
    ack.set([706 & 0xFF, 706 >> 8, 8, 0], 0)
    ack[10] = 0
    assert.strictEqual(SP.parseFirmwareDataResponse({ body: ack }).result, 0)
    ack[10] = 3
    assert.strictEqual(SP.parseFirmwareDataResponse({ body: ack }).result, 3)
  })
})

describe('固件写入流程', () => {
  it('按 256B 分块写入并在失败后重试', async () => {
    const payload = demoPayload()
    const firmware = F.parseFirmware(buildImage('2.0.0', payload))
    const blocks = []
    const written = []
    const transport = {
      async waitForFrame(type) {
        if (type === 704) {
          const body = new Uint8Array(36)
          body.set([704 & 0xFF, 704 >> 8, 32, 0], 0)
          body.set(Array.from('3.00.05').map((c) => c.charCodeAt(0)), 20)
          return { body }
        }
        if (type === 730) throw new Error('旧 bootloader 不应答')
        if (type === 706) {
          const body = new Uint8Array(12)
          body.set([706 & 0xFF, 706 >> 8, 8, 0], 0)
          return { body }
        }
        throw new Error('未知类型')
      },
      async writeRaw(frame) {
        written.push(frame)
        const { frames } = SP.parseFrames(frame)
        const body = frames[0].body
        const type = le16(body, 0)
        if (type === SP.FW.DATA_REQ) blocks.push({ seqNo: le32(body, 4), blockIndex: le16(body, 8) })
      }
    }
    const progress = []
    const result = await F.updateFirmware(transport, firmware, {
      onProgress: (percent) => progress.push(percent),
      onLog: () => {}
    })
    assert.strictEqual(result.blocks, firmware.blocks)
    assert.strictEqual(blocks.length, firmware.blocks)
    assert.deepStrictEqual(blocks.map((item) => item.blockIndex), [...Array(firmware.blocks).keys()])
    assert.strictEqual(new Set(blocks.map((item) => item.seqNo)).size, 1)
    assert.strictEqual(written.length, firmware.blocks + 1)
    assert.strictEqual(progress.at(-1), 100)
  })
})
