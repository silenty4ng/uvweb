import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import K8 from '../src/core/layout.js'
import { sortChannels, sortFmSlots } from '../src/core/sort.js'

function buildFmRaw(groupIndex, entries, config) {
  const g = K8.FM_GROUPS[groupIndex]
  const b = new Uint8Array(K8.FM_PAGE.size)
  if (config) K8.encodeFmConfig(b, g, config)
  entries.forEach((item, i) => {
    if (item) K8.writeFmSlot(b, g, i, item)
  })
  return b
}

function fmFreqs(raw, groupIndex, count = 5) {
  return K8.decodeFmSlots(raw, K8.FM_GROUPS[groupIndex]).slice(0, count).map((s) => s.freq)
}

function fmDemodes(raw, groupIndex, count = 5) {
  return K8.decodeFmSlots(raw, K8.FM_GROUPS[groupIndex]).slice(0, count).map((s) => s.demode)
}

describe('信道自动排序', () => {
  const channels = [
    { index: 0, name: 'Zulu', rx: '145.5', tx: '145.5', power: 1 },
    { index: 1, name: 'Alpha', rx: '9.5', tx: '9.5', power: 0 },
    { index: 2, name: 'CH-10', rx: '100', tx: '100', power: 2 },
    { index: 3, name: 'CH-2', rx: '430', tx: '430', power: 2 }
  ]

  it('按名称排序（数字按数值比较）并支持降序', () => {
    assert.deepStrictEqual(sortChannels(channels, 'name').map((c) => c.name),
      ['Alpha', 'CH-2', 'CH-10', 'Zulu'])
    assert.deepStrictEqual(sortChannels(channels, 'name', true).map((c) => c.name),
      ['Zulu', 'CH-10', 'CH-2', 'Alpha'])
  })

  it('中文名称按拼音排序', () => {
    const zh = [{ index: 0, name: '上海' }, { index: 1, name: '北京' }, { index: 2, name: '广州' }]
    assert.deepStrictEqual(sortChannels(zh, 'name').map((c) => c.name), ['北京', '广州', '上海'])
  })

  it('按频率排序用数值而非字符串比较', () => {
    assert.deepStrictEqual(sortChannels(channels, 'rx').map((c) => c.name),
      ['Alpha', 'CH-10', 'Zulu', 'CH-2'])
    assert.deepStrictEqual(sortChannels(channels, 'tx', true).map((c) => c.name),
      ['CH-2', 'Zulu', 'CH-10', 'Alpha'])
  })

  it('相同值按原槽位稳定排列，index 排序可还原顺序', () => {
    assert.deepStrictEqual(sortChannels(channels, 'power').map((c) => c.name),
      ['Alpha', 'Zulu', 'CH-10', 'CH-2'])
    assert.deepStrictEqual(sortChannels(channels, 'index').map((c) => c.index), [0, 1, 2, 3])
    assert.deepStrictEqual(sortChannels(channels, 'index', true).map((c) => c.index), [3, 2, 1, 0])
  })

  it('不修改入参且保留原 index', () => {
    const before = channels.map((c) => c.name)
    const out = sortChannels(channels, 'rx')
    assert.notStrictEqual(out, channels)
    assert.deepStrictEqual(channels.map((c) => c.name), before)
    assert.deepStrictEqual(out.map((c) => c.index), [1, 2, 0, 3])
  })
})

describe('收音机频道自动排序', () => {
  const entries = [
    { freq: '100', demode: 0 },            // 槽 0 是 VFO，不参与排序
    { freq: '98.5', demode: 0 },
    { freq: '88.5', demode: 0 },
    null,
    { freq: '101.1', demode: 0 }
  ]
  const g = K8.FM_GROUPS[0]

  it('按频率排序，VFO 与组配置保持原位，空槽排在末尾', () => {
    const raw = buildFmRaw(0, entries, { mode: 1, channel: 2 })
    const before = new Uint8Array(raw)
    const out = sortFmSlots(raw, g, 'freq')
    assert.deepStrictEqual(fmFreqs(out, 0), ['100', '88.5', '98.5', '101.1', ''])
    assert.deepStrictEqual(K8.decodeFmConfig(out, g).mode, 1)
    assert.deepStrictEqual(K8.decodeFmConfig(out, g).channel, 2)
    assert.deepStrictEqual(
      Array.from(out.slice(K8.fmSlotOffset(g, 0), K8.fmSlotOffset(g, 0) + 8)),
      Array.from(before.slice(K8.fmSlotOffset(g, 0), K8.fmSlotOffset(g, 0) + 8))
    )
    assert.deepStrictEqual(raw, before)
  })

  it('降序时空槽仍在末尾，index 排序还原原槽位', () => {
    const raw = buildFmRaw(0, entries)
    assert.deepStrictEqual(fmFreqs(sortFmSlots(raw, g, 'freq', true), 0),
      ['100', '101.1', '98.5', '88.5', ''])
    assert.deepStrictEqual(fmFreqs(sortFmSlots(raw, g, 'index'), 0),
      ['100', '98.5', '88.5', '', '101.1'])
  })

  it('按解调方式排序时整槽 8B 一起搬移（含 BFO）', () => {
    const lw = K8.FM_GROUPS[1]
    const raw = buildFmRaw(1, [
      { freq: '0.3', demode: 1 },
      { freq: '0.4', demode: 3, bfo: 20 },
      { freq: '0.2', demode: 1 },
      { freq: '0.45', demode: 2, bfo: -10 }
    ])
    const out = sortFmSlots(raw, lw, 'demode')
    assert.deepStrictEqual(fmDemodes(out, 1), [1, 1, 2, 3, 1])
    assert.deepStrictEqual(fmFreqs(out, 1), ['0.3', '0.2', '0.45', '0.4', ''])
    const slot3 = K8.decodeFmSlots(out, lw)[3]
    assert.strictEqual(slot3.bfo, 20)
    const slot2 = K8.decodeFmSlots(out, lw)[2]
    assert.strictEqual(slot2.bfo, -10)
  })

  it('空数据不抛错', () => {
    const out = sortFmSlots(new Uint8Array(0), g, 'freq')
    assert.strictEqual(out.length, 0)
  })
})
