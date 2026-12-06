/**
 * 开机图片分享数据：把 1024B 位图压成 URL 安全的字符串（对齐小程序 utils/logo-share.js）。
 *
 * 格式（小端）：
 *   version(1) | bitmap(1024) | crc32(4)
 * 该字符串上传到分享码服务器后，用一串数字分享码即可取回。
 *
 * 分享的是原始 1024B 位图（SSD1306 页格式），与 layout.js 的
 * startLogoBits / packStartLogo 极性一致，不含文件头，体积固定。
 */
import backup from './backup.js'

const module = { exports: {} }
const exports = module.exports

const VERSION = 1
const BITMAP_SIZE = 1024

function toB64Url(bytes) {
  return backup.toBase64(bytes)
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromB64Url(text) {
  let s = String(text || '').replace(/-/g, '+').replace(/_/g, '/')
  while (s.length % 4) s += '='
  return backup.fromBase64(s)
}

function readU32(b, o) {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
}

/** bits: Uint8Array(1024) → base64url 字符串 */
function encode(bits) {
  const src = new Uint8Array(bits || [])
  if (src.length !== BITMAP_SIZE) throw new Error(`开机图片位图长度不符（应为 ${BITMAP_SIZE} B）`)
  const body = new Uint8Array(BITMAP_SIZE + 1)
  body[0] = VERSION
  body.set(src, 1)
  const crc = backup.crc32(body) >>> 0
  const out = new Uint8Array(body.length + 4)
  out.set(body, 0)
  out[body.length] = crc & 0xFF
  out[body.length + 1] = (crc >>> 8) & 0xFF
  out[body.length + 2] = (crc >>> 16) & 0xFF
  out[body.length + 3] = (crc >>> 24) & 0xFF
  return toB64Url(out)
}

/** base64url 字符串 → Uint8Array(1024)，数据不完整会抛错 */
function decode(text) {
  const b = fromB64Url(text)
  if (b.length < BITMAP_SIZE + 5) throw new Error('分享数据为空')
  if (b[0] !== VERSION) throw new Error('分享数据版本不支持')
  const body = b.slice(0, b.length - 4)
  const crc = readU32(b, b.length - 4)
  if ((backup.crc32(body) >>> 0) !== crc) {
    throw new Error('分享数据不完整，分享码可能已失效，请让对方重新生成')
  }
  if (body.length !== BITMAP_SIZE + 1) throw new Error('分享数据格式错误')
  return new Uint8Array(body.slice(1))
}

/** 从会话构造分享数据：返回 { payload, bits } */
function buildPayload(sess) {
  const bits = sess && sess.logo && sess.logo.bits ? new Uint8Array(sess.logo.bits) : null
  if (!bits || !bits.length) throw new Error('本机没有可分享的开机图片')
  if (bits.length !== BITMAP_SIZE) throw new Error('开机图片位图长度不符')
  return { payload: encode(bits), bits }
}

module.exports = { VERSION, BITMAP_SIZE, encode, decode, buildPayload }

export default module.exports
