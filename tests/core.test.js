import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import P from '../src/core/protocol.js'
import K8 from '../src/core/layout.js'
import channel from '../src/core/channel.js'

describe('BLE K8 协议', () => {
  it('生成文档给出的 700 握手黄金帧', () => {
    const frame = P.buildLinkFrame(0x12345678, 1700000000)
    const hex = Buffer.from(frame).toString('hex').toUpperCase()
    assert.strictEqual(frame.length, 36)
    assert.strictEqual(hex.slice(0, 32), 'ABCD1C00BC0218007856341200F15365')
    assert.strictEqual(hex.slice(32, 64), '0'.repeat(32))
    assert.ok(hex.endsWith('4BA3DCBA'))
  })

  it('解析帧时跳过噪声并校验 CRC', () => {
    const frame = P.encodeFrame(1501, new Uint8Array(0))
    const noisy = new Uint8Array([0x00, 0x11, ...frame])
    const first = P.parseFrame(noisy)
    assert.strictEqual(first.error, 'noise')
    const parsed = P.parseFrame(first.rest)
    assert.strictEqual(parsed.frame.type, 1501)
    const broken = new Uint8Array(frame)
    broken[9] ^= 0xFF
    assert.strictEqual(P.parseFrame(broken).error, 'crc')
  })

  it('707/709 请求与 708/710 响应布局正确', () => {
    const read = P.buildReadFrame(0x11000, 128, 0x12345678)
    assert.deepStrictEqual(Array.from(read.slice(8, 20)), [
      0x00, 0x10, 0x01, 0x00, 0x80, 0x00, 0x00, 0x00, 0x78, 0x56, 0x34, 0x12
    ])
    const write = P.buildWriteFrame(0x11000, new Uint8Array([1, 2, 3]), 0x12345678)
    assert.strictEqual(write.length, 152)
    assert.deepStrictEqual(Array.from(write.slice(8, 12)), [0x00, 0x10, 0x01, 0x00])
    assert.deepStrictEqual(Array.from(write.slice(20, 23)), [1, 2, 3])
    const data = new Uint8Array(12)
    data.set(P.u32(0x11000), 0)
    data.set(P.u16(3), 4)
    data.set([9, 8, 7], 8)
    assert.deepStrictEqual(Array.from(P.parseReadResponseData(data).data), [9, 8, 7])
  })
})

describe('信道与闪存布局', () => {
  it('64B 信道编解码保留中文名称与亚音', () => {
    const patch = {
      index: 7,
      rx: '145.500',
      tx: '145.500',
      name: '中继台',
      power: 1,
      bandwidth: 0,
      step: 4,
      squelch: 3,
      rxToneType: 1,
      rxTone: 885,
      txToneType: 2,
      txTone: K8.encodeTone(2, '023'),
      scanlist: 0xFF
    }
    const raw = K8.encodeChannel(patch)
    assert.strictEqual(raw.length, 64)
    const decoded = K8.decodeChannel(raw, 7)
    assert.strictEqual(decoded.name, '中继台')
    assert.strictEqual(decoded.rx, '145.5')
    assert.strictEqual(decoded.power, 1)
    assert.strictEqual(decoded.rxToneText, '88.5')
    assert.strictEqual(decoded.txToneText, '023')
  })

  it('只提交改动字段时保留原始数据', () => {
    const original = new Uint8Array(64)
    original[16] = 2
    original[22] = 5
    const raw = K8.encodeChannel({ name: 'TEST' }, original)
    assert.strictEqual(raw[16], 2)
    assert.strictEqual(raw[22], 5)
    assert.strictEqual(K8.decodeChannel(raw).name, 'TEST')
  })

  it('频段标志遵循官方 CPS 判定', () => {
    assert.strictEqual(K8.flagForFreq('145.5'), 2)
    assert.strictEqual(K8.flagForFreq('120'), 1)
    assert.strictEqual(K8.flagForFreq('430'), 5)
    assert.strictEqual(K8.flagForFreq('60'), 0)
    assert.strictEqual(K8.flagForFreq(''), 0xFF)
    assert.strictEqual(K8.isValidFlag(6), true)
    assert.strictEqual(K8.isValidFlag(7), false)
  })

  it('channel 适配层与 layout 保持一致', () => {
    assert.strictEqual(channel.CHANNEL_SIZE, 64)
    assert.strictEqual(channel.parseFrequency('145.5'), 14550000)
    assert.strictEqual(channel.formatFreq(14550000), '145.5')
  })
})

describe('扫描列表成员与信道归属', () => {
  it('按 scanlist 字节归组，跳过“扫描所有”和“无”', () => {
    const groups = K8.scanMembersFromChannels([
      { index: 0, scanlist: 0 },
      { index: 3, scanlist: 0 },
      { index: 5, scanlist: 1 },
      { index: 6, scanlist: 32 },
      { index: 7, scanlist: 0xFF },
      { index: 999, scanlist: 0 }
    ])
    assert.strictEqual(groups.length, K8.TABLES.scan.count)
    assert.deepStrictEqual(groups[0], [0, 3])
    assert.deepStrictEqual(groups[1], [5])
    assert.deepStrictEqual(groups[2], [])
    assert.strictEqual(groups.reduce((n, g) => n + g.length, 0), 3)
  })

  it('applyScanMembers 只覆盖成员并保留名称与优先信道', () => {
    const list = [{ index: 0, name: 'LIST1', priorityChannel1: 'current', priorityChannel2: '', members: [9] }]
    const merged = K8.applyScanMembers(list, [
      { index: 2, scanlist: 0 },
      { index: 4, scanlist: 0 }
    ])
    assert.deepStrictEqual(merged[0].members, [2, 4])
    assert.strictEqual(merged[0].name, 'LIST1')
    assert.strictEqual(merged[0].priorityChannel1, 'current')
    assert.deepStrictEqual(list[0].members, [9])
  })
})

describe('APRS 范围控制', () => {
  it('发射间隔只允许 0..60，超范围选项不写入', () => {
    assert.strictEqual(K8.OPTIONS.aprsTxInterval.length, 61)
    assert.strictEqual(K8.OPTIONS.aprsTxInterval[0], '0s')
    assert.strictEqual(K8.OPTIONS.aprsTxInterval[60], '60s')

    const original = { [K8.ADDR.aprs]: new Uint8Array(K8.SIZE.aprs) }
    original[K8.ADDR.aprs][3] = 7
    const out = K8.encodeSettings({ aprsTxInterval: 65 }, original)
    assert.strictEqual(out[K8.ADDR.aprs][3], 7)

    const raw = new Uint8Array(K8.SIZE.aprs)
    raw[3] = 65
    assert.strictEqual(K8.decodeSettings({ [K8.ADDR.aprs]: raw }).aprsTxInterval, -1)
  })

  it('定时发送钳制在 0..7200', () => {
    const high = K8.encodeSettings({ aprsTimedTx: 9999 })
    const highBlock = high[K8.ADDR.aprs]
    assert.strictEqual(highBlock[34] | (highBlock[35] << 8), 7200)

    const low = K8.encodeSettings({ aprsTimedTx: -5 })
    const lowBlock = low[K8.ADDR.aprs]
    assert.strictEqual(lowBlock[34] | (lowBlock[35] << 8), 0)

    const raw = new Uint8Array(K8.SIZE.aprs)
    raw[34] = 0xFF
    raw[35] = 0xFF
    assert.strictEqual(K8.decodeSettings({ [K8.ADDR.aprs]: raw }).aprsTimedTx, 7200)
  })

  it('N/S、E/W 按 ASCII 字符读写，索引值视为未设置', () => {
    const southWest = K8.encodeSettings({ aprsLatNs: 1, aprsLonEw: 1 })
    assert.strictEqual(southWest[K8.ADDR.aprs][32], 0x53) // S
    assert.strictEqual(southWest[K8.ADDR.aprs][33], 0x57) // W

    const northEast = K8.encodeSettings({ aprsLatNs: 0, aprsLonEw: 0 })
    assert.strictEqual(northEast[K8.ADDR.aprs][32], 0x4E) // N
    assert.strictEqual(northEast[K8.ADDR.aprs][33], 0x45) // E

    const raw = new Uint8Array(K8.SIZE.aprs)
    raw[32] = 0x53
    raw[33] = 0x57
    let decoded = K8.decodeSettings({ [K8.ADDR.aprs]: raw })
    assert.strictEqual(decoded.aprsLatNs, 1)
    assert.strictEqual(decoded.aprsLonEw, 1)

    raw[32] = 0x4E
    raw[33] = 0x45
    decoded = K8.decodeSettings({ [K8.ADDR.aprs]: raw })
    assert.strictEqual(decoded.aprsLatNs, 0)
    assert.strictEqual(decoded.aprsLonEw, 0)

    raw[32] = 0
    raw[33] = 1
    decoded = K8.decodeSettings({ [K8.ADDR.aprs]: raw })
    assert.strictEqual(decoded.aprsLatNs, -1)
    assert.strictEqual(decoded.aprsLonEw, -1)

    raw[32] = 0xFF
    assert.strictEqual(K8.decodeSettings({ [K8.ADDR.aprs]: raw }).aprsLatNs, -1)
  })
})

describe('设置数值范围与亚音选项', () => {
  it('DTMF/5tone/APRS 范围已落到字段定义', () => {
    const fields = Object.fromEntries(K8.SETTINGS_FIELDS.map((field) => [field.key, field]))
    const ranges = {
      preCarrierTime: [30, 1000],
      firstCarrierTime: [30, 1000],
      singleCarrierTime: [30, 1000],
      singleCarrierIntervalTime: [30, 1000],
      stayTime: [30, 1000],
      tone5PreCarrierTime: [30, 1000],
      tone5FirstCarrierTime: [30, 1000],
      tone5SingleCarrierTime: [30, 1000],
      tone5SingleCarrierIntervalTime: [0, 1000],
      tone5UserFreq1: [350, 3500],
      tone5UserFreqE: [350, 3500],
      aprsPreCarrierTime: [30, 1000],
      aprsBeaconAlt: [0, 99999]
    }
    Object.entries(ranges).forEach(([key, [min, max]]) => {
      assert.strictEqual(fields[key].min, min, `${key}.min`)
      assert.strictEqual(fields[key].max, max, `${key}.max`)
    })
  })

  it('越界值在写入和读回时都钳进 CPS/APK 范围', () => {
    const blocks = K8.encodeSettings({
      preCarrierTime: 5,
      firstCarrierTime: 2000,
      tone5PreCarrierTime: 5000,
      tone5SingleCarrierIntervalTime: -3,
      tone5UserFreq1: 100,
      tone5UserFreq2: 4000,
      aprsPreCarrierTime: 7,
      aprsBeaconAlt: 123456
    })
    const values = K8.decodeSettings(blocks)
    assert.strictEqual(values.preCarrierTime, 30)
    assert.strictEqual(values.firstCarrierTime, 1000)
    assert.strictEqual(values.tone5PreCarrierTime, 1000)
    assert.strictEqual(values.tone5SingleCarrierIntervalTime, 0)
    assert.strictEqual(values.tone5UserFreq1, 350)
    assert.strictEqual(values.tone5UserFreq2, 3500)
    assert.strictEqual(values.aprsPreCarrierTime, 30)
    assert.strictEqual(values.aprsBeaconAlt, 99999)
  })

  it('aprsTxTone 只接受 CTCSS/DCS 标准表内的值', () => {
    assert.deepStrictEqual(K8.toneOptionsFor(1), K8.OPTIONS.ctcss)
    assert.deepStrictEqual(K8.toneOptionsFor(2), K8.OPTIONS.dcs)
    assert.deepStrictEqual(K8.toneOptionsFor(3), K8.OPTIONS.dcs)
    assert.deepStrictEqual(K8.toneOptionsFor(0), [])
    assert.strictEqual(K8.normalizeTone(0, '88.5'), '')
    assert.strictEqual(K8.normalizeTone(1, '88.5'), '88.5')
    assert.strictEqual(K8.normalizeTone(1, '88.6'), K8.OPTIONS.ctcss[0])
    assert.strictEqual(K8.normalizeTone(2, '999'), K8.OPTIONS.dcs[0])

    const analog = K8.decodeSettings(K8.encodeSettings({ aprsToneType: 1, aprsTxTone: '88.6' }))
    assert.strictEqual(analog.aprsTxTone, K8.OPTIONS.ctcss[0])
    const digital = K8.decodeSettings(K8.encodeSettings({ aprsToneType: 2, aprsTxTone: '999' }))
    assert.strictEqual(digital.aprsTxTone, K8.OPTIONS.dcs[0])
  })
})
