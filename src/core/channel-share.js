/**
 * 信道分享数据：把若干条 64B 原始信道块压成一个 URL 安全的字符串。
 *
 * 格式（小端）：
 *   version(1) | count(2) | [ index(2) | bitmap(8) | 非零字节... ] × count | crc32(4)
 * bitmap 的每一位标记对应字节是否非零，只存非零字节 —— 信道块里大量保留位为 0，
 * 因此无损且体积很小（典型单条约 30B）。该字符串上传到分享码服务器后，
 * 用一串数字分享码即可取回，不再依赖微信分享链接的 query。
 *
 * 分享的是原始 64B（由 encodeChannel(ch, old) 重建，old 保留本机未编辑字段），
 * 所以本机尚未「写入手台」的编辑也能被分享出去。
 */
import K8 from './layout.js'
import backup from './backup.js'

const module = { exports: {} }
const exports = module.exports

const VERSION = 1
const SLOT_SIZE = 64
const MAX_SLOTS = K8.TABLES.channel.count

function toB64Url(bytes) {
  return backup.toBase64(bytes)
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromB64Url(text) {
  let s = String(text || '').replace(/-/g, '+').replace(/_/g, '/')
  while (s.length % 4) s += '='
  return backup.fromBase64(s)
}

function readU16(b, o) { return b[o] | (b[o + 1] << 8) }

function readU32(b, o) {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
}

/** items: [{ index, raw:Uint8Array(64) }] → base64url 字符串 */
function encode(items) {
  const list = (items || []).filter(x => x && x.raw && x.raw.length === SLOT_SIZE)
  if (!list.length) throw new Error('没有可分享的信道')
  if (list.length > MAX_SLOTS) throw new Error('信道数量超出限制')

  const bytes = [VERSION, list.length & 0xFF, (list.length >> 8) & 0xFF]
  list.forEach(item => {
    const i = Math.max(0, Math.min(MAX_SLOTS - 1, parseInt(item.index, 10) || 0))
    const raw = item.raw
    bytes.push(i & 0xFF, (i >> 8) & 0xFF)
    const bitmap = [0, 0, 0, 0, 0, 0, 0, 0]
    const nonZero = []
    for (let b = 0; b < SLOT_SIZE; b++) {
      if (raw[b]) {
        bitmap[b >> 3] |= (1 << (b & 7))
        nonZero.push(raw[b])
      }
    }
    bitmap.forEach(v => bytes.push(v))
    nonZero.forEach(v => bytes.push(v))
  })

  const body = new Uint8Array(bytes)
  const crc = backup.crc32(body) >>> 0
  const out = new Uint8Array(body.length + 4)
  out.set(body, 0)
  out[body.length] = crc & 0xFF
  out[body.length + 1] = (crc >>> 8) & 0xFF
  out[body.length + 2] = (crc >>> 16) & 0xFF
  out[body.length + 3] = (crc >>> 24) & 0xFF
  return toB64Url(out)
}

/** base64url 字符串 → [{ index, raw:Uint8Array(64) }]，数据不完整会抛错 */
function decode(text) {
  const b = fromB64Url(text)
  if (b.length < 7) throw new Error('分享数据为空')
  if (b[0] !== VERSION) throw new Error('分享数据版本不支持')

  const body = b.slice(0, b.length - 4)
  const crc = readU32(b, b.length - 4)
  if ((backup.crc32(body) >>> 0) !== crc) {
    throw new Error('分享数据不完整，分享码可能已失效，请让对方重新生成')
  }

  const count = readU16(body, 1)
  if (count < 1 || count > MAX_SLOTS) throw new Error('分享数据里的信道数量异常')
  let p = 3
  const items = []
  for (let n = 0; n < count; n++) {
    if (p + 10 > body.length) throw new Error('分享数据不完整')
    const index = readU16(body, p)
    p += 2
    const bitmap = body.slice(p, p + 8)
    p += 8
    const raw = new Uint8Array(SLOT_SIZE)
    for (let byte = 0; byte < SLOT_SIZE; byte++) {
      if (bitmap[byte >> 3] & (1 << (byte & 7))) {
        if (p >= body.length) throw new Error('分享数据不完整')
        raw[byte] = body[p++]
      }
    }
    items.push({ index, raw })
  }
  if (p !== body.length) throw new Error('分享数据格式错误')
  return items
}

/**
 * 从会话构造分享码。
 * onlyIndex 为空 = 全部已用信道；传数字 = 只分享该槽位。
 * 返回 { payload, items, count }
 */
function buildPayload(sess, onlyIndex) {
  const all = sess.channels || []
  const list = onlyIndex == null
    ? all.slice()
    : all.filter(c => parseInt(c.index, 10) === parseInt(onlyIndex, 10))
  if (!list.length) throw new Error('该信道为空，没有可分享的数据')

  const rawBytes = (sess.channelRaw && sess.channelRaw.records)
    ? new Uint8Array(sess.channelRaw.records)
    : null

  const items = list.map(ch => {
    const i = parseInt(ch.index, 10)
    let old = new Uint8Array(SLOT_SIZE)
    if (rawBytes && rawBytes.length >= (i + 1) * SLOT_SIZE) {
      old = rawBytes.slice(i * SLOT_SIZE, (i + 1) * SLOT_SIZE)
    }
    return { index: i, raw: K8.encodeChannel(ch, old) }
  })
  return { payload: encode(items), items, count: items.length }
}

/** 解出可用于展示的信道对象 */
function describe(items) {
  return items.map(item => K8.decodeChannel(item.raw, item.index))
}

module.exports = {
  VERSION,
  SLOT_SIZE,
  MAX_SLOTS,
  encode,
  decode,
  buildPayload,
  describe
}

export default module.exports
