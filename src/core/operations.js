/** 设备数据读写流程：两种传输模式共用同一套业务逻辑。 */
import K8 from './layout.js'
import * as session from './session.js'

const T = K8.TABLES
const PRE_MSG = K8.PRE_MSG

function bytes(value) {
  if (value instanceof Uint8Array) return value
  if (Array.isArray(value)) return Uint8Array.from(value)
  return new Uint8Array(0)
}

function sameBytes(a, b) {
  const left = bytes(a)
  const right = bytes(b)
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
  return true
}

export async function readChannels(transport, options = {}) {
  const flags = await transport.readBlocks(T.flag.addr, T.flag.count, {
    owner: options.owner,
    onBlock: (done, total) => options.onBlock?.(done / total * 8)
  })
  const valid = []
  for (let i = 0; i < T.channel.count; i++) if (K8.isValidFlag(flags[i])) valid.push(i)
  const records = new Uint8Array(T.channel.count * T.channel.size)
  records.fill(0xFF)
  if (valid.length) {
    const span = (valid[valid.length - 1] + 1) * T.channel.size
    const data = await transport.readBlocks(T.channel.addr, span, {
      owner: options.owner,
      onBlock: (done, total) => options.onBlock?.(8 + done / total * 92)
    })
    records.set(data.slice(0, span), 0)
  }
  const channels = valid.map((index) => {
    const from = index * T.channel.size
    return K8.decodeChannel(records.slice(from, from + T.channel.size), index)
  })
  session.set({
    channels,
    channelRaw: { records, flags },
    syncedAt: Object.assign({}, session.getSession().syncedAt, { channels: Date.now() })
  })
  return channels
}

function rebuildScanRaw(records, flags, settings) {
  if (!settings?.scanRaw) return null
  const original = bytes(settings.scanRaw)
  const scan = K8.decodeScan(original)
  const groups = scan.map(() => [])
  for (let i = 0; i < T.channel.count; i++) {
    if (!K8.isValidFlag(flags[i])) continue
    const listByte = records[i * T.channel.size + 22]
    if (listByte === 0xFF || listByte > 31) continue
    if (groups[listByte].length < K8.SCAN_MEMBER_MAX) groups[listByte].push(i)
  }
  scan.forEach((item, index) => { item.members = groups[index] })
  return K8.encodeScan(scan, original)
}

export async function writeChannels(transport, options = {}) {
  const state = session.getSession()
  const channels = state.channels || []
  if (!channels.length) throw new Error('没有可写入的本地信道数据')
  const hasRaw = !!state.channelRaw?.records
  const records = hasRaw ? new Uint8Array(bytes(state.channelRaw.records)) : new Uint8Array(T.channel.count * T.channel.size)
  if (!hasRaw) records.fill(0xFF)
  // 标志表完全由当前本地信道列表重建，删除信道时旧 flag 必须失效
  const flags = new Uint8Array(T.flag.count).fill(0xFF)

  let maxIndex = 0
  channels.forEach((channel) => {
    const index = Number(channel.index)
    if (!Number.isInteger(index) || index < 0 || index >= T.channel.count) return
    const from = index * T.channel.size
    records.set(K8.encodeChannel(channel, records.slice(from, from + T.channel.size)), from)
    flags[index] = K8.flagForFreq(channel.rx)
    maxIndex = Math.max(maxIndex, index + 1)
  })

  const span = maxIndex * T.channel.size
  await transport.writeBlocks(T.channel.addr, records.slice(0, span), {
    owner: options.owner,
    chunk: 128,
    onBlock: (done, total) => options.onBlock?.(done / total * 85)
  })
  const flagBlock = new Uint8Array(1024)
  flagBlock.fill(0xFF)
  flagBlock.set(flags.slice(0, T.flag.count), 0)
  await transport.writeBlocks(T.flag.addr, flagBlock, {
    owner: options.owner,
    chunk: 128,
    onBlock: (done, total) => options.onBlock?.(85 + done / total * 10)
  })

  // 扫描表成员由信道的 scanlist 字节决定。设置未读取时没有原始块，
  // 这里按需回读一次，避免只写信道后手台的扫描列表与信道归属不一致。
  let scanSource = state.settings?.scanRaw || null
  if (!scanSource) {
    try {
      scanSource = await transport.readBlocks(T.scan.addr, T.scan.count * T.scan.size, { owner: options.owner })
    } catch (err) {
      scanSource = null
    }
  }
  const scanRaw = scanSource ? rebuildScanRaw(records, flags, { scanRaw: scanSource }) : null
  if (scanRaw) {
    if (!sameBytes(scanRaw, scanSource)) {
      await transport.writeBlocks(T.scan.addr, scanRaw, { owner: options.owner, chunk: 128 })
    }
    // 同步本地缓存：设置页之后写设置时按这里保留成员字节
    if (state.settings) {
      session.set({
        settings: Object.assign({}, state.settings, { scan: K8.decodeScan(scanRaw), scanRaw })
      })
    }
  }

  session.set({ channelRaw: { records, flags } })
  session.markWritten('channels')
  options.onBlock?.(100, 100)
  return channels.length
}

export async function readSettings(transport, options = {}) {
  const blocks = {}
  for (const block of K8.SETTINGS_BLOCKS) {
    blocks[block.addr] = await transport.readBlocks(block.addr, block.len, { owner: options.owner })
  }
  const scanRaw = await transport.readBlocks(T.scan.addr, T.scan.count * T.scan.size, { owner: options.owner })
  const smsRaw = await transport.readBlocks(PRE_MSG.addr, PRE_MSG.count * PRE_MSG.size, { owner: options.owner })
  const encodings = session.getSession().textEncodings
  const values = K8.decodeSettings(blocks, encodings)
  session.set({
    settings: {
      values,
      blocks,
      scan: K8.decodeScan(scanRaw),
      scanRaw,
      sms: K8.decodePreMessages(smsRaw, encodings.preMsg),
      smsRaw
    },
    syncedAt: Object.assign({}, session.getSession().syncedAt, { settings: Date.now() })
  })
  return values
}

export async function writeSettings(transport, options = {}) {
  const state = session.getSession()
  const settings = state.settings
  if (!settings) throw new Error('请先从设备读取设置')
  const password = K8.checkPassword(settings.values.powerOnPassword)
  if (password.error) throw new Error('开机密码无效：' + password.error)
  const encodings = state.textEncodings
  const blocks = K8.encodeSettings(settings.values, settings.blocks, encodings)
  if (options.contactsDtmf?.length) blocks[K8.ADDR.dtmfContact] = K8.encodeContacts(options.contactsDtmf, K8.TABLES.dtmfContact.count)
  if (options.contactsTone5?.length) blocks[K8.ADDR.tone5Contact] = K8.encodeContacts(options.contactsTone5, K8.TABLES.tone5Contact.count)
  if (options.lockFreq?.length) {
    blocks[K8.ADDR.lockFreq] = K8.encodeLockFreq(options.lockFreq, settings.blocks?.[K8.ADDR.lockFreq], K8.TABLES.lockFreq.count)
  }
  const encodedPassword = K8.decodePassword(blocks[K8.ADDR.pwronPassword])
  if (encodedPassword !== password.value) throw new Error('开机密码编码校验失败，已取消写入')

  for (const block of K8.SETTINGS_BLOCKS) {
    const data = blocks[block.addr]
    if (data) await transport.writeBlocks(block.addr, bytes(data), { owner: options.owner, chunk: 128 })
  }
  if (settings.scanRaw) {
    // 成员只由信道写入维护：设置页只改名称与优先信道，成员字节原样保留
    const scanList = (settings.scan || []).map((item) => {
      const copy = Object.assign({}, item)
      delete copy.members
      return copy
    })
    const scanRaw = K8.encodeScan(scanList, settings.scanRaw)
    if (!sameBytes(scanRaw, settings.scanRaw)) {
      await transport.writeBlocks(T.scan.addr, scanRaw, { owner: options.owner, chunk: 128 })
    }
    session.set({ settings: Object.assign({}, settings, { scan: K8.decodeScan(scanRaw), scanRaw }) })
  }
  if (settings.smsRaw) {
    const smsRaw = K8.encodePreMessages(settings.sms || [], settings.smsRaw, encodings.preMsg)
    if (!sameBytes(smsRaw, settings.smsRaw)) {
      await transport.writeBlocks(PRE_MSG.addr, smsRaw, { owner: options.owner, chunk: 128 })
    }
  }
  session.markWritten('settings')
}

export async function readVfo(transport, options = {}) {
  const raw = await transport.readBlocks(T.vfo.addr, T.vfo.count * T.vfo.size, { owner: options.owner })
  session.set({ vfoRaw: raw, syncedAt: Object.assign({}, session.getSession().syncedAt, { vfo: Date.now() }) })
  return K8.decodeVfoList(raw)
}

export async function writeVfo(transport, options = {}) {
  const raw = session.getSession().vfoRaw
  if (!raw) throw new Error('请先从设备读取 VFO')
  await transport.writeBlocks(T.vfo.addr, bytes(raw), { owner: options.owner, chunk: 128 })
  session.markWritten('vfo')
}

export async function readFm(transport, options = {}) {
  const raw = await transport.readBlocks(K8.FM_PAGE.addr, K8.FM_PAGE.size, { owner: options.owner })
  session.set({ fm: { raw }, syncedAt: Object.assign({}, session.getSession().syncedAt, { fm: Date.now() }) })
  return raw
}

export async function writeFm(transport, options = {}) {
  const raw = session.getSession().fm?.raw
  if (!raw) throw new Error('请先从设备读取收音机频道')
  await transport.writeBlocks(K8.FM_PAGE.addr, bytes(raw), { owner: options.owner, chunk: 128 })
  session.markWritten('fm')
}

export async function writeLogo(transport, bits, options = {}) {
  const raw = K8.packStartLogo(bits)
  await transport.writeBlocks(K8.START_LOGO.addr, raw, { owner: options.owner, chunk: 128 })
  session.set({ logo: { bits } })
}

export default {
  readChannels, writeChannels, readSettings, writeSettings,
  readVfo, writeVfo, readFm, writeFm, writeLogo
}
