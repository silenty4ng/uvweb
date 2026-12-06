/**
 * GBK（CP936）编解码，对齐官方 APK 的 fast_gbk 行为。
 *
 * APK 证据：`k8Gb2312NameRead` 实际调用 `package:fast_gbk ... GbkCodec::decode`，
 *           `k8Gb2312NameWrite` 对应 GBK 编码
 *           （见 _blutter_out/asm/.../core/utils/k8_gb2312_name_format.dart:398-408）。
 * 小程序没有 GBK 的 TextDecoder/TextEncoder，因此内置 126×190 码表（utils/gbk-table.js）。
 *
 * 字节规则（与设备/CPS 一致）：
 *   0x00 / 0xFF 视为结束填充；
 *   < 0x80 单字节 ASCII，0x80 单字节为欧元符号；
 *   0x81–0xFE + 次字节 0x40–0xFE（除 0x7F）为双字节字符；
 *   未映射码位输出 '?'，编码时未映射字符写 0x3F。
 *
 * 注：不做 UTF-8 自动回退 —— GBK 中文常与合法 UTF-8 字节序列重叠（如 D6 D0），
 *     自动回退会把正常中文解成乱码，反而破坏设备数据。
 */
import gbkTable from './gbk-table.js'
const GBK_ROWS = gbkTable.GBK_ROWS

const module = { exports: {} }
const exports = module.exports

const GBK_FIRST = 0x81
const GBK_COLS = 190

/** 次字节 → 列下标 */
function colOf(b2) { return b2 < 0x7F ? b2 - 0x40 : b2 - 0x41 }
/** 列下标 → 次字节 */
function byteOfCol(c) { return c < 0x3F ? 0x40 + c : 0x41 + c }

let reverseMap = null

function reverse() {
  if (reverseMap) return reverseMap
  reverseMap = Object.create(null)
  for (let r = 0; r < GBK_ROWS.length; r++) {
    const row = GBK_ROWS[r]
    for (let c = 0; c < row.length; c++) {
      const ch = row[c]
      if (!ch || ch === '\u0000') continue
      if (reverseMap[ch] === undefined) reverseMap[ch] = [GBK_FIRST + r, byteOfCol(c)]
    }
  }
  return reverseMap
}

function isBlankByte(b) { return b === 0x00 || b === 0xFF }

/** GBK 解码固定长度字段 */
function decodeBytes(bytes, offset, len) {
  const b = bytes
  const start = offset || 0
  const end = Math.min(b.length, start + (len == null ? b.length : len))
  let out = ''
  let i = start
  while (i < end) {
    const first = b[i]
    if (isBlankByte(first)) break
    if (first < 0x80) { out += String.fromCharCode(first); i += 1; continue }
    if (first === 0x80) { out += '\u20AC'; i += 1; continue }
    if (i + 1 >= end) { out += '?'; i += 1; continue }
    const second = b[i + 1]
    if (isBlankByte(second) || second < 0x40) { out += '?'; i += 1; continue }
    const r = first - GBK_FIRST
    const c = colOf(second)
    let ch = '\u0000'
    if (r >= 0 && r < GBK_ROWS.length && c >= 0 && c < GBK_COLS) ch = GBK_ROWS[r][c]
    out += (!ch || ch === '\u0000') ? '?' : ch
    i += 2
  }
  return out.replace(/[\u3000 ]+$/, '').trim()
}

/** 编码为字节数组（未映射字符写 '?'） */
function encodeString(str) {
  const map = reverse()
  const s = String(str == null ? '' : str)
  const out = []
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    const code = s.charCodeAt(i)
    if (code === 0) continue
    if (code < 0x80) { out.push(code); continue }
    const pair = map[ch]
    if (pair) { out.push(pair[0]); out.push(pair[1]) } else { out.push(0x3F) }
  }
  return out
}

/** 写入定长字段：不足补 0x00，超出按字节截断且不切断双字节字符 */
function writeBytes(target, offset, len, str) {
  target.fill(0, offset, offset + len)
  const map = reverse()
  const s = String(str == null ? '' : str)
  let pos = 0
  for (let i = 0; i < s.length && pos < len; i++) {
    const code = s.charCodeAt(i)
    if (code === 0) continue
    if (code < 0x80) {
      target[offset + pos] = code
      pos += 1
      continue
    }
    const pair = map[s[i]]
    if (!pair) {
      if (pos + 1 <= len) {
        target[offset + pos] = 0x3F
        pos += 1
      }
      continue
    }
    if (pos + 2 > len) break
    target[offset + pos] = pair[0]
    target[offset + pos + 1] = pair[1]
    pos += 2
  }
  return pos
}

module.exports = { GBK_ROWS, decodeBytes, encodeString, writeBytes }

export default module.exports
