import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import P from '../src/core/protocol.js'
import S from '../src/core/transport/serial-protocol.js'
import { createTransport, resolveMode, supports } from '../src/core/transport/index.js'
import { defaultTransportMode } from '../src/stores/index.js'

describe('USB 串口协议', () => {
  it('帧封装/解封保留 body 且校验 CRC', () => {
    const body = new Uint8Array([0xBC, 0x02, 0x04, 0x00, 1, 2, 3, 4])
    const frame = S.encodeFrame(body)
    assert.strictEqual(frame.length, body.length + 8)
    assert.deepStrictEqual(Array.from(frame.slice(0, 2)), [0xAB, 0xCD])
    assert.strictEqual(P.rd16(frame, 2), body.length)
    assert.deepStrictEqual(Array.from(frame.slice(-2)), [0xDC, 0xBA])
    const { frames, rest } = S.parseFrames(new Uint8Array([0x11, ...frame]))
    assert.strictEqual(frames.length, 1)
    assert.deepStrictEqual(Array.from(frames[0].body), Array.from(body))
    assert.strictEqual(rest.length, 0)
  })

  it('CRC 错误帧会被丢弃', () => {
    const frame = S.encodeFrame(new Uint8Array([0xDD, 0x05, 0x00, 0x00]))
    frame[6] ^= 0x20
    assert.strictEqual(S.parseFrames(frame).frames.length, 0)
  })

  it('707/709 报文布局与 C# 结构体一致', () => {
    const read = S.buildReadFrame(0x11000, 128, 0x12345678)
    assert.strictEqual(read.length, 24)
    const readBody = S.parseFrames(read).frames[0].body
    assert.strictEqual(P.rd16(readBody, 0), 707)
    assert.strictEqual(P.rd16(readBody, 2), 12)
    assert.strictEqual(P.rd32(readBody, 4), 0x11000)
    assert.strictEqual(P.rd16(readBody, 8), 128)
    assert.strictEqual(P.rd32(readBody, 12), 0x12345678)

    const write = S.buildWriteFrame(0x11000, new Uint8Array([1, 2, 3]), 0x12345678)
    assert.strictEqual(write.length, 152)
    const writeBody = S.parseFrames(write).frames[0].body
    assert.strictEqual(writeBody.length, 144)
    assert.strictEqual(P.rd16(writeBody, 0), 709)
    assert.strictEqual(P.rd16(writeBody, 2), 12)
    assert.strictEqual(P.rd32(writeBody, 4), 0x11000)
    assert.strictEqual(P.rd16(writeBody, 8), 3)
    assert.strictEqual(writeBody[10], 1)
    assert.strictEqual(P.rd32(writeBody, 12), 0x12345678)
  })

  it('701 响应解析版本与密码标志', () => {
    const body = new Uint8Array(56)
    body.set(P.u16(701), 0)
    body.set(P.u16(52), 2)
    body.set(new TextEncoder('utf-8').encode('V8.01.49'), 4)
    body[20] = 1
    const parsed = S.parseLinkResponse({ body })
    assert.strictEqual(parsed.version, 'V8.01.49')
    assert.strictEqual(parsed.passwordValid, 1)
  })

  it('带定位的 700 握手与 733 APRS 报文布局', () => {
    const loc = S.buildLocationFrame(0x12345678, 1700000000, 39.084158, 117.200983, 12)
    const b = S.parseFrames(loc).frames[0].body
    assert.strictEqual(P.rd16(b, 0), 700)
    assert.strictEqual(P.rd16(b, 2), 4)
    assert.strictEqual(P.rd32(b, 4), 0x12345678)
    assert.strictEqual(P.rd32(b, 8), 1700000000)
    assert.strictEqual(b[12], 1)
    assert.strictEqual(b[13], 0x4E)
    assert.strictEqual(b[14], 0x45)
    assert.strictEqual(P.rd32(b, 16), P.encodeAprsDms(39.084158))
    assert.strictEqual(P.rd32(b, 20), P.encodeAprsDms(117.200983))
    assert.strictEqual(P.rd32(b, 24), 24)

    const south = S.parseFrames(S.buildLocationFrame(1, 2, -33.5, -70.25, 0)).frames[0].body
    assert.strictEqual(south[13], 0x53)
    assert.strictEqual(south[14], 0x57)

    const packet = new Uint8Array([0x82, 0xA0, 0x40])
    const aprs = S.parseFrames(S.buildAprsSendFrame(packet)).frames[0].body
    assert.strictEqual(P.rd16(aprs, 0), 733)
    assert.strictEqual(P.rd16(aprs, 2), 7)
    assert.strictEqual(P.rd16(aprs, 4), 3)
    assert.strictEqual(P.rd16(aprs, 6), 0)
    assert.deepStrictEqual(Array.from(aprs.slice(8, 11)), [0x82, 0xA0, 0x40])

    const rsp = new Uint8Array(5)
    rsp.set(P.u16(734), 0)
    rsp.set(P.u16(1), 2)
    assert.strictEqual(S.parseAprsSendResponse({ body: rsp }).result, 0)
  })
})

describe('传输选择', () => {
  it('未手动选择时手机默认蓝牙、电脑默认 USB', () => {
    assert.strictEqual(defaultTransportMode({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }), 'ble')
    assert.strictEqual(defaultTransportMode({ userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) Mobile' }), 'ble')
    assert.strictEqual(defaultTransportMode({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }), 'serial')
    assert.strictEqual(defaultTransportMode({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), 'serial')
  })

  it('按模式创建传输实例，两种模式都支持 APRS 与定位同步', () => {
    assert.strictEqual(createTransport('ble').constructor.name, 'BleWebTransport')
    assert.strictEqual(createTransport('serial').constructor.name, 'SerialWebTransport')
    assert.strictEqual(resolveMode('ble'), 'ble')
    assert.strictEqual(supports('serial', 'aprs'), true)
    assert.strictEqual(supports('serial', 'location'), true)
    assert.strictEqual(supports('ble', 'location'), true)
  })
})
