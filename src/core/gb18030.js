/**
 * GB18030-2022 实现级别 1（L1）编解码。
 *
 * L1 = 中日韩统一表意文字（U+4E00–U+9FFF）+ 扩展区 A（U+3400–U+4DBF）。
 * 双字节部分与 GBK（CP936）同一码表空间；但 GB18030-2022 相对 GBK 修正了 101 处
 * 映射（原 PUA 编码改为正式码位/康熙部首/扩展A字），并把 90 个统一表意文字尾部字
 * （U+9FA6–U+9FFF）与扩展 A 中 6540 字放入四字节区，共 6630 个 L1 字为四字节编码。
 * 码表见 utils/gb18030-table.js。
 *
 * APK 证据：`k8Gb2312NameRead` 实际调用 `package:fast_gbk ... GbkCodec::decode`，
 *           `k8Gb2312NameWrite` 对应 GBK 编码
 *           （见 _blutter_out/asm/.../core/utils/k8_gb2312_name_format.dart:398-408）。
 * 注意：APK 用 fast_gbk（GBK）读写，本实现已升级为 GB18030-2022 L1，是 GBK 的超集；
 *       对 GBK 的 101 处 PUA 码位会解出不同的（正式）字符，而四字节区为 GBK 所无。
 * 小程序没有 GB18030 的 TextDecoder/TextEncoder，因此内置码表（utils/gb18030-table.js）。
 *
 * 字节规则（与设备/CPS 一致）：
 *   0x00 / 0xFF 视为结束填充；
 *   < 0x80 单字节 ASCII，0x80 单字节为欧元符号；
 *   0x81–0xFE + 次字节 0x40–0xFE（除 0x7F）为双字节字符；
 *   0x81–0xFE + 0x30–0x39 + 0x81–0xFE + 0x30–0x39 为四字节字符；
 *   未映射码位输出 '?'，编码时未映射字符写 0x3F。
 *
 * 注：不做 UTF-8 自动回退 —— GBK/GB18030 中文常与合法 UTF-8 字节序列重叠（如 D6 D0），
 *     自动回退会把正常中文解成乱码，反而破坏设备数据。
 */
import gb18030Table from './gb18030-table.js'
const { GB18030_ROWS, GB18030_4BYTE_SEGMENTS } = gb18030Table

const module = { exports: {} }
const exports = module.exports

const GB18030_FIRST = 0x81
const GB18030_COLS = 190
/** 4 字节区起始码位（1 字节区 128 个 + 2 字节区 126×190 个） */
const GB18030_4BYTE_BASE = 0x80 + 126 * 190 // 24068

/** 次字节 → 列下标 */
function colOf(b2) { return b2 < 0x7F ? b2 - 0x40 : b2 - 0x41 }
/** 列下标 → 次字节 */
function byteOfCol(c) { return c < 0x3F ? 0x40 + c : 0x41 + c }

/** GB18030 码位 → 四字节 */
function cpTo4Bytes(cp) {
  const offset = cp - GB18030_4BYTE_BASE
  const b1b2 = Math.floor(offset / 1260)
  const b3b4 = offset % 1260
  return [0x81 + Math.floor(b1b2 / 10), 0x30 + (b1b2 % 10), 0x81 + Math.floor(b3b4 / 10), 0x30 + (b3b4 % 10)]
}

let reverseMap = null
let reverseMap4 = null

function reverse() {
  if (reverseMap) return reverseMap
  reverseMap = Object.create(null)
  for (let r = 0; r < GB18030_ROWS.length; r++) {
    const row = GB18030_ROWS[r]
    for (let c = 0; c < row.length; c++) {
      const ch = row[c]
      if (!ch || ch === '\u0000') continue
      if (reverseMap[ch] === undefined) reverseMap[ch] = [GB18030_FIRST + r, byteOfCol(c)]
    }
  }
  return reverseMap
}

function reverse4() {
  if (reverseMap4) return reverseMap4
  reverseMap4 = Object.create(null)
  for (const [start, chars] of GB18030_4BYTE_SEGMENTS) {
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]
      if (reverseMap4[ch] === undefined) reverseMap4[ch] = cpTo4Bytes(start + i)
    }
  }
  return reverseMap4
}

function isBlankByte(b) { return b === 0x00 || b === 0xFF }

/** 四字节解码（0x81–0xFE 0x30–0x39 0x81–0xFE 0x30–0x39） */
function decode4(b1, b2, b3, b4) {
  const cp = GB18030_4BYTE_BASE + ((b1 - 0x81) * 10 + (b2 - 0x30)) * 1260 + ((b3 - 0x81) * 10 + (b4 - 0x30))
  for (let s = 0; s < GB18030_4BYTE_SEGMENTS.length; s++) {
    const start = GB18030_4BYTE_SEGMENTS[s][0]
    const chars = GB18030_4BYTE_SEGMENTS[s][1]
    if (cp >= start && cp < start + chars.length) return chars[cp - start]
  }
  return '?'
}

/** GB18030-2022 L1 解码固定长度字段 */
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
    // 四字节：次字节 0x30–0x39
    if (second >= 0x30 && second <= 0x39) {
      if (i + 3 < end && b[i + 2] >= 0x81 && b[i + 2] <= 0xFE && b[i + 3] >= 0x30 && b[i + 3] <= 0x39) {
        out += decode4(first, second, b[i + 2], b[i + 3])
        i += 4
        continue
      }
      out += '?'; i += 1; continue
    }
    if (isBlankByte(second) || second < 0x40) { out += '?'; i += 1; continue }
    const r = first - GB18030_FIRST
    const c = colOf(second)
    let ch = '\u0000'
    if (r >= 0 && r < GB18030_ROWS.length && c >= 0 && c < GB18030_COLS) ch = GB18030_ROWS[r][c]
    out += (!ch || ch === '\u0000') ? '?' : ch
    i += 2
  }
  return out.replace(/[\u3000 ]+$/, '').trim()
}

/** 编码为字节数组（未映射字符写 '?'） */
function encodeString(str) {
  const map = reverse()
  const map4 = reverse4()
  const s = String(str == null ? '' : str)
  const out = []
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    const code = s.charCodeAt(i)
    if (code === 0) continue
    if (code < 0x80) { out.push(code); continue }
    let pair = map[ch]
    if (pair) { out.push(pair[0]); out.push(pair[1]); continue }
    pair = map4[ch]
    if (pair) { out.push(pair[0]); out.push(pair[1]); out.push(pair[2]); out.push(pair[3]); continue }
    out.push(0x3F)
  }
  return out
}

/** 写入定长字段：不足补 0x00，超出按字节截断且不切断字符 */
function writeBytes(target, offset, len, str) {
  target.fill(0, offset, offset + len)
  const map = reverse()
  const map4 = reverse4()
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
    let pair = map[s[i]]
    if (pair) {
      if (pos + 2 > len) break
      target[offset + pos] = pair[0]
      target[offset + pos + 1] = pair[1]
      pos += 2
      continue
    }
    pair = map4[s[i]]
    if (pair) {
      if (pos + 4 > len) break
      target[offset + pos] = pair[0]
      target[offset + pos + 1] = pair[1]
      target[offset + pos + 2] = pair[2]
      target[offset + pos + 3] = pair[3]
      pos += 4
      continue
    }
    if (pos + 1 <= len) {
      target[offset + pos] = 0x3F
      pos += 1
    }
  }
  return pos
}

/* ---------------------------- UTF-8 ---------------------------- */

/** UTF-8 解码固定长度字段（0x00/0xFF 视为结束填充，非法序列输出 '?'） */
function decodeUtf8Bytes(bytes, offset, len) {
  const b = bytes
  const start = offset || 0
  const end = Math.min(b.length, start + (len == null ? b.length : len))
  let out = ''
  let i = start
  while (i < end) {
    const c = b[i]
    if (c === 0x00 || c === 0xFF) break
    if (c < 0x80) { out += String.fromCharCode(c); i += 1; continue }
    let seq = 0
    let cp = 0
    if (c >= 0xC2 && c <= 0xDF) { seq = 1; cp = c & 0x1F }
    else if (c >= 0xE0 && c <= 0xEF) { seq = 2; cp = c & 0x0F }
    else if (c >= 0xF0 && c <= 0xF4) { seq = 3; cp = c & 0x07 }
    else { out += '?'; i += 1; continue }
    if (i + seq >= end) { out += '?'; i += 1; continue }
    let ok = true
    for (let k = 1; k <= seq; k++) {
      const cb = b[i + k]
      if ((cb & 0xC0) !== 0x80) { ok = false; break }
      cp = (cp << 6) | (cb & 0x3F)
    }
    if (!ok) { out += '?'; i += 1; continue }
    if (cp >= 0x10000) {
      cp -= 0x10000
      out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF))
    } else {
      out += String.fromCharCode(cp)
    }
    i += seq + 1
  }
  return out.replace(/[\u3000 ]+$/, '').trim()
}

/** UTF-8 编码为字节数组（代理对合并为四字节序列） */
function encodeUtf8String(str) {
  const s = String(str == null ? '' : str)
  const out = []
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i)
    if (code === 0) continue
    if (code < 0x80) { out.push(code); continue }
    if (code < 0x800) { out.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F)); continue }
    if (code >= 0xD800 && code <= 0xDBFF && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1)
      if (lo >= 0xDC00 && lo <= 0xDFFF) {
        const cp = 0x10000 + ((code - 0xD800) << 10) + (lo - 0xDC00)
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F))
        i++
        continue
      }
    }
    out.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F))
  }
  return out
}

/** UTF-8 写入定长字段：不足补 0x00，超出按字节截断且不切断字符 */
function writeUtf8Bytes(target, offset, len, str) {
  target.fill(0, offset, offset + len)
  const s = String(str == null ? '' : str)
  let pos = 0
  const push = arr => {
    if (pos + arr.length > len) return false
    for (let k = 0; k < arr.length; k++) target[offset + pos + k] = arr[k]
    pos += arr.length
    return true
  }
  for (let i = 0; i < s.length && pos < len; i++) {
    const code = s.charCodeAt(i)
    if (code === 0) continue
    if (code < 0x80) { if (!push([code])) break; continue }
    if (code < 0x800) { if (!push([0xC0 | (code >> 6), 0x80 | (code & 0x3F)])) break; continue }
    if (code >= 0xD800 && code <= 0xDBFF && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1)
      if (lo >= 0xDC00 && lo <= 0xDFFF) {
        const cp = 0x10000 + ((code - 0xD800) << 10) + (lo - 0xDC00)
        if (!push([0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F)])) break
        i++
        continue
      }
    }
    if (!push([0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F)])) break
  }
  return pos
}

module.exports = {
  GB18030_ROWS, GB18030_4BYTE_SEGMENTS,
  decodeBytes, encodeString, writeBytes,
  decodeUtf8Bytes, encodeUtf8String, writeUtf8Bytes
}

export default module.exports