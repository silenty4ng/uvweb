import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import K8 from '../src/core/layout.js'
import O from '../src/core/operations.js'
import * as session from '../src/core/session.js'

// session.js 在无 localStorage 的环境里会走异常分支，这里给个内存实现
const store = new Map()
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key)
}

function emptyScan() {
  return Array.from({ length: K8.TABLES.scan.count }, (_, index) => ({
    index, name: '', priorityChannel1: '', priorityChannel2: '', members: []
  }))
}

function settingsWith(members) {
  const list = emptyScan()
  list[0].name = '列表一'
  list[0].members = members
  const scanRaw = K8.encodeScan(list, null)
  return {
    values: { powerOnPassword: '000000' },
    blocks: {},
    scan: K8.decodeScan(scanRaw),
    scanRaw,
    sms: [],
    smsRaw: null
  }
}

function channel(index, rx, scanlist) {
  return { index, rx, tx: rx, scanlist, name: `CH${index}` }
}

function recorder() {
  const writes = []
  return {
    writes,
    transport: {
      async writeBlocks(addr, data) { writes.push({ addr, data: new Uint8Array(data) }) },
      async readBlocks() { throw new Error('该用例不应回读设备') }
    }
  }
}

describe('扫描列表成员的读写归属', () => {
  it('写设置只改名称/优先信道，成员字节保持设备原值', async () => {
    session.clear()
    const settings = settingsWith([0, 1])
    settings.scan[0].name = '改名'
    settings.scan[0].priorityChannel1 = 'current'
    session.set({
      channels: [channel(0, '145.500', 2), channel(1, '145.600', 2)],
      channelRaw: null,
      settings
    })
    const { writes, transport } = recorder()
    await O.writeSettings(transport)
    const scanWrite = writes.find((item) => item.addr === K8.ADDR.scan)
    assert.ok(scanWrite, '名称变化应写入扫描表')
    const after = K8.decodeScan(scanWrite.data)
    assert.strictEqual(after[0].name, '改名')
    assert.strictEqual(after[0].priorityChannel1, 'current')
    assert.deepStrictEqual(after[0].members, [0, 1])
    assert.deepStrictEqual(after[2].members, [], '本地信道的 scanlist=2 不应改写扫描表成员')
    assert.deepStrictEqual(session.getSession().settings.scan[0].members, [0, 1])
  })

  it('写信道按信道的 scanlist 重建成员，覆盖设置页里的旧成员', async () => {
    session.clear()
    const settings = settingsWith([9])
    session.set({
      channels: [channel(0, '145.500', 2), channel(3, '145.700', 2)],
      channelRaw: null,
      settings
    })
    const { writes, transport } = recorder()
    await O.writeChannels(transport)
    const scanWrite = writes.find((item) => item.addr === K8.ADDR.scan)
    assert.ok(scanWrite, '写信道后应同步扫描表成员')
    const after = K8.decodeScan(scanWrite.data)
    assert.deepStrictEqual(after[2].members, [0, 3])
    assert.deepStrictEqual(after[0].members, [])
    assert.strictEqual(after[0].name, '列表一', '成员之外的字段应保留')
  })

  it('未读信道时写设置不触碰成员字节', async () => {
    session.clear()
    const settings = settingsWith([4, 5])
    settings.scan[1].name = '另一个列表'
    session.set({ channels: [], channelRaw: null, settings })
    const { writes, transport } = recorder()
    await O.writeSettings(transport)
    const scanWrite = writes.find((item) => item.addr === K8.ADDR.scan)
    assert.ok(scanWrite)
    const after = K8.decodeScan(scanWrite.data)
    assert.deepStrictEqual(after[0].members, [4, 5])
    assert.strictEqual(after[1].name, '另一个列表')
  })
})
