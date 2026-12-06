/**
 * 闪存整片备份 / 恢复
 *
 * 备份范围：0x000000–0x046000（约 280 KB），包含配置区与用户可编辑资源：
 *   信道 0x00000–0x0F9BF、VFO 0x10000、信道标志 0x11000(+VFO 标志 0x113E7)、
 *   收音机 0x12000、通用设置 0x13000、扩展设置 0x14000、信道索引 0x15000、
 *   扫描表 0x16000、开机密码 0x17000、CPS 密码 0x18000、隐藏参数 0x19000、
 *   DTMF 联系人 0x1A000、5 音联系人 0x1A800、超大功率 0x1B000、锁频 0x1C000、
 *   APRS 0x1E000(–0x1EFFF)、预设短信 0x2E000、开机图片 0x45000(–0x4580F，2064B)。
 * 不包含（固件资源区，整片回写没有意义且风险高）：
 *   0x050000–0x0D7000 资源区（字库/语音/图片）。
 *
 * 兼容：仅接受与当前会话布局版本一致的备份，避免旧结构被新解码器误读。
 *
 * 文件格式：JSON（便于通过微信会话发送与选择）
 * { app, kind, version, layout, createdAt, addr, size, crc32, data(base64) }
 */
import K8 from './layout.js'
import { LAYOUT_VERSION } from './session.js'
import time from './time.js'

const module = { exports: {} }
const exports = module.exports

const FLASH = { addr: 0x000000, size: 0x046000, block: 128 }
// 整片镜像：0x000000–0x1FF000（2093056B = 2044KB，2MB 外挂存储芯片）
// 已定义区：0x000000–0x0D7000（配置区 + 字库/语音/图片资源区）
// 固件对 707/709 硬限制 addr < 0x1FF000：末尾 4KB 扇区是固件自用参数区，越界直接不回帧
const FULL = { addr: 0x000000, size: 0x1FF000, block: 128 }
const APP_ID = 'quansheng'
const KIND = 'k8-flash'
const FORMAT_VERSION = 1
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function toBase64(bytes) {
  const parts = []
  const n = bytes.length
  for (let i = 0; i < n; i += 3) {
    const b0 = bytes[i]
    const b1 = i + 1 < n ? bytes[i + 1] : 0
    const b2 = i + 2 < n ? bytes[i + 2] : 0
    parts.push(B64[b0 >> 2])
    parts.push(B64[((b0 & 0x03) << 4) | (b1 >> 4)])
    parts.push(i + 1 < n ? B64[((b1 & 0x0F) << 2) | (b2 >> 6)] : '=')
    parts.push(i + 2 < n ? B64[b2 & 0x3F] : '=')
  }
  return parts.join('')
}

function fromBase64(text) {
  const clean = String(text || '').replace(/[^A-Za-z0-9+/=]/g, '')
  if (!clean.length) return new Uint8Array(0)
  let pad = 0
  if (clean[clean.length - 1] === '=') pad++
  if (clean.length > 1 && clean[clean.length - 2] === '=') pad++
  if (clean.length % 4 !== 0) throw new Error('备份数据 Base64 长度不合法')
  const rev = {}
  for (let i = 0; i < B64.length; i++) rev[B64[i]] = i
  const out = new Uint8Array(clean.length / 4 * 3 - pad)
  let o = 0
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = rev[clean[i]] || 0
    const c1 = rev[clean[i + 1]] || 0
    const c2 = rev[clean[i + 2]] || 0
    const c3 = rev[clean[i + 3]] || 0
    out[o++] = (c0 << 2) | (c1 >> 4)
    if (o < out.length) out[o++] = ((c1 & 0x0F) << 4) | (c2 >> 2)
    if (o < out.length) out[o++] = ((c2 & 0x03) << 6) | c3
  }
  return out
}

let crcTable = null
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Int32Array(256)
    for (let i = 0; i < 256; i++) {
      let c = i
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
      crcTable[i] = c
    }
  }
  let crc = -1
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 0xFF]
  return ((crc ^ -1) >>> 0)
}

const pad2 = time.pad2
const pad3 = n => String(n | 0).padStart(3, '0')

function formatTime(ts) { return time.full(ts) }

/** 整片写入：单块失败立即中止（资源区写坏会导致设备异常，不能像普通恢复那样跳过） */
function writeFull(bytes, transport, onProgress, owner) {
  if (!bytes || bytes.length !== FULL.size) {
    return Promise.reject(new Error('整片镜像长度不符：应为 ' + FULL.size + ' B，实际 ' + (bytes ? bytes.length : 0) + ' B'))
  }
  return transport.writeBlocks(FULL.addr, bytes, { owner, retry: 2, onBlock: onProgress, chunk: 128 })
}

function makeMeta(extra) {
  return Object.assign({
    app: APP_ID,
    kind: KIND,
    version: FORMAT_VERSION,
    layout: LAYOUT_VERSION,
    createdAt: formatTime(Date.now()),
    createdAtMs: Date.now(),
    addr: FLASH.addr,
    size: FLASH.size
  }, extra || {})
}

/** 生成备份文件内容（JSON 文本） */
function serialize(bytes, extra) {
  const meta = makeMeta(extra)
  meta.size = bytes.length
  meta.crc32 = crc32(bytes)
  return JSON.stringify({
    app: meta.app,
    kind: meta.kind,
    version: meta.version,
    layout: meta.layout,
    createdAt: meta.createdAt,
    createdAtMs: meta.createdAtMs,
    addr: meta.addr,
    size: meta.size,
    crc32: meta.crc32,
    data: toBase64(bytes)
  })
}

function parse(text) {
  let obj = text
  if (typeof text === 'string') {
    const trimmed = text.replace(/^\uFEFF/, '').trim()
    if (trimmed[0] !== '{') throw new Error('不是备份文件（内容不是 JSON）')
    try { obj = JSON.parse(trimmed) } catch (e) { throw new Error('备份文件解析失败：' + e.message) }
  }
  if (!obj || typeof obj !== 'object') throw new Error('备份文件为空')
  if (obj.app !== APP_ID || obj.kind !== KIND) throw new Error('不是 UV-K10Pro 闪存备份文件')
  if ((obj.version | 0) !== FORMAT_VERSION) throw new Error('备份文件版本不支持：' + obj.version)
  if (!obj.layout) throw new Error('备份文件缺少布局版本，无法确认兼容性')
  if (obj.layout !== LAYOUT_VERSION) throw new Error('备份布局版本不兼容：' + obj.layout + '，当前需要 ' + LAYOUT_VERSION)
  const bytes = fromBase64(obj.data)
  const size = obj.size | 0
  if (!bytes.length) throw new Error('备份文件没有数据')
  if (size && size !== bytes.length) throw new Error('备份文件数据长度不符（应为 ' + size + ' B，实际 ' + bytes.length + ' B）')
  if (bytes.length !== FLASH.size) throw new Error('备份数据长度不符：应为 ' + FLASH.size + ' B，实际 ' + bytes.length + ' B')
  if (obj.addr != null && (obj.addr | 0) !== FLASH.addr) throw new Error('备份起始地址不支持：' + obj.addr)
  if (obj.crc32 != null && (obj.crc32 >>> 0) !== crc32(bytes)) throw new Error('备份文件校验失败（CRC 不一致），文件可能损坏')
  return {
    meta: {
      createdAt: obj.createdAt || '',
      addr: obj.addr | 0,
      size: bytes.length,
      crc32: obj.crc32 == null ? crc32(bytes) : (obj.crc32 >>> 0),
      layout: obj.layout || ''
    },
    bytes
  }
}

/** 备份文件名：quansheng-flash-YYYYMMDD-HHmmssSSS.json */
function fileName(meta) {
  const d = new Date((meta && meta.createdAtMs) || Date.now())
  return 'quansheng-flash-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) +
    '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()) + pad3(d.getMilliseconds()) + '.json'
}

/** 整片镜像文件名：quansheng-full-YYYYMMDD-HHmmssSSS.bin */
function fullFileName() {
  const d = new Date()
  return 'quansheng-full-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) +
    '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()) + pad3(d.getMilliseconds()) + '.bin'
}

function isFullImage(bytes) { return !!bytes && bytes.length === FULL.size }

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 浏览器端下载备份 JSON */
function saveToFile(text, meta) {
  const name = fileName(meta)
  downloadBlob(new Blob([text], { type: 'application/json;charset=utf-8' }), name)
  return { name, path: '' }
}

/** 从用户选择的 File 读取文本 */
function readFile(file) {
  return file.text()
}

/** 保存整片镜像为原始 bin（不做 base64/JSON 包装） */
function saveBin(bytes) {
  const name = fullFileName()
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  downloadBlob(new Blob([buffer], { type: 'application/octet-stream' }), name)
  return { name, path: '' }
}

/** 读取用户选择的 bin 文件 */
async function readBin(file) {
  return new Uint8Array(await file.arrayBuffer())
}

function removeFile() {}

/** 面向用户的容量描述（不暴露闪存地址，地址仅用于内部读写） */
function rangeLabel(meta) {
  const size = (meta && meta.size) || FLASH.size
  return '约 ' + Math.round(size / 1024) + ' KB'
}

/** 从闪存镜像中解析信道，用于恢复后刷新本地缓存 */
function extractChannels(bytes) {
  const size = K8.TABLES.channel.size
  const records = new Uint8Array(K8.TABLES.channel.count * size)
  const flags = new Uint8Array(K8.TABLES.flag.count).fill(0xFF)
  const flagOff = K8.TABLES.flag.addr - FLASH.addr
  const chanOff = K8.TABLES.channel.addr - FLASH.addr
  const flagLen = Math.max(0, Math.min(K8.TABLES.flag.count, bytes.length - flagOff))
  if (!flagLen) return { channels: [], records, flags }
  flags.set(bytes.slice(flagOff, flagOff + flagLen))
  const channels = []
  for (let i = 0; i < K8.TABLES.channel.count; i++) {
    if (!K8.isValidFlag(flags[i])) continue
    const start = chanOff + i * size
    if (start + size > bytes.length) break
    records.set(bytes.slice(start, start + size), i * size)
    channels.push(K8.decodeChannel(records.slice(i * size, (i + 1) * size), i))
  }
  return { channels, records, flags }
}

/** 从镜像还原设置缓存（结构同设置页 session.settings） */
function extractSettings(bytes) {
  const blocks = {}
  const serialized = {}
  K8.SETTINGS_BLOCKS.forEach(b => {
    const off = b.addr - FLASH.addr
    const buf = bytes.slice(off, off + b.len)
    blocks[b.addr] = buf
    serialized[b.addr] = Array.from(buf)
  })
  const scanOff = K8.TABLES.scan.addr - FLASH.addr
  const scanLen = K8.TABLES.scan.count * K8.TABLES.scan.size
  const scanRaw = bytes.slice(scanOff, scanOff + scanLen)
  // 旧版 128KB 备份不含预设短信区（0x2E000），此时保持空数组，写入时会被跳过
  const smsOff = K8.PRE_MSG.addr - FLASH.addr
  const smsLen = K8.PRE_MSG.count * K8.PRE_MSG.size
  const smsRaw = smsOff + smsLen <= bytes.length
    ? bytes.slice(smsOff, smsOff + smsLen)
    : new Uint8Array(0)
  return {
    values: K8.decodeSettings(blocks),
    blocks: serialized,
    scan: K8.decodeScan(scanRaw),
    scanRaw: Array.from(scanRaw),
    sms: K8.decodePreMessages(smsRaw),
    smsRaw: Array.from(smsRaw)
  }
}

/** 从镜像还原收音机整页缓存 */
function extractFm(bytes, syncedAt) {
  const off = K8.ADDR.fm - FLASH.addr
  return {
    raw: Array.from(bytes.slice(off, off + K8.SIZE.page)),
    syncedAt: syncedAt || Date.now()
  }
}

/** 从镜像还原 VFO 原始块；不足时返回 null，调用方应清空旧缓存 */
function extractVfo(bytes) {
  const off = K8.ADDR.vfo - FLASH.addr
  const len = K8.SIZE.vfo * K8.TABLES.vfo.count
  if (off < 0 || off + len > bytes.length) return null
  return Array.from(bytes.slice(off, off + len))
}

/** 从镜像还原开机图片位图；无有效图片时返回 null，调用方应清空旧缓存 */
function extractLogo(bytes) {
  const off = K8.START_LOGO.addr - FLASH.addr
  const firstLen = K8.START_LOGO.header + K8.START_LOGO.bitmap
  if (off < 0 || off + firstLen > bytes.length) return null
  const parsed = K8.startLogoBits(bytes.slice(off, off + firstLen))
  if (!parsed.hasImage) return null
  return { bits: Array.from(parsed.bits) }
}

module.exports = {
  FLASH, FULL, FORMAT_VERSION, LAYOUT_VERSION,
  toBase64, fromBase64, crc32,
  writeFull,
  makeMeta, serialize, parse, fileName, saveToFile, readFile,
  fullFileName, isFullImage, saveBin, readBin, removeFile,
  rangeLabel, extractChannels, extractSettings, extractFm, extractVfo, extractLogo, formatTime
}

export default module.exports
