/**
 * APRS 短消息帧构造
 *
 * AX.25 / APRS 帧布局：
 *   [DEST 7B][SRC 7B][DIGI n×7B][0x03][0xF0]["ADDRESSEE:TEXT" ASCII][CRC16 LE]
 *
 * 该函数只负责在手机侧组帧，不负责 BLE 传输；
 * 发送时把返回的字节交给 ble.sendAprsPacket()。
 */
import P from './protocol.js'
import GB from './gb18030.js'

const module = { exports: {} }
const exports = module.exports

const CALLSIGN_PATTERN = /^[A-Z0-9]{1,6}$/
const ADDRESSEE_PATTERN = /^[A-Z0-9-]{1,9}$/
const DIGIPEATER_PATTERN = /^([A-Z0-9]{1,6})(?:-([0-9]|1[0-5]))?$/
const PRINTABLE_PATTERN = /^[\x20-\x7E]*$/

function normalizeCallsign(value) {
  return String(value == null ? '' : value).trim().toUpperCase()
}

function checkSsid(value) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 0 || n > 15) throw new Error('SSID 必须为 0~15 的整数')
  return n
}

function checkCallsign(value) {
  if (!CALLSIGN_PATTERN.test(value)) throw new Error('呼号无效：只能包含 1–6 位字母或数字（A–Z、0–9）')
  return value
}

function checkAddressee(value) {
  if (!ADDRESSEE_PATTERN.test(value)) throw new Error('收件人无效：只能包含 1–9 位字母、数字或连字符')
  return value
}

/** 收件人补齐到 9 字符（APRS 消息地址定长） */
function formatAddressee(value) {
  const call = checkAddressee(normalizeCallsign(value))
  return call.length > 9 ? call.substring(0, 18) : call.padEnd(9, ' ')
}

/** 7 字节 AX.25 地址：呼号左移 1 位 + SSID/结束位 */
function buildAddress(call, ssid, isFinal) {
  const bytes = new Array(7)
  for (let i = 0; i < 6; i++) {
    bytes[i] = ((call.charCodeAt(i) || 32) << 1) & 0xFF
  }
  bytes[6] = 0x60 | ((ssid & 0x0F) << 1) | (isFinal ? 0x01 : 0)
  return bytes
}

/** 数字中继地址：CALL-SSID，第三位置位为已使用标志 */
function buildDigipeaterAddress(token, isLast) {
  // 路径来自用户输入，必须和源/目标呼号一样标准化并校验；此前会把
  // 小写或非法长度/SSID 直接编码成无效 AX.25 地址。
  const normalized = normalizeCallsign(token)
  const match = DIGIPEATER_PATTERN.exec(normalized)
  if (!match) throw new Error('路径无效：每项需为呼号，可带 0–15 的 SSID')
  const call = match[1]
  const ssid = match[2] == null ? 0 : checkSsid(match[2])
  const bytes = buildAddress(call, ssid, isLast)
  bytes[6] = (bytes[6] & 0xBF) | 0x20
  return bytes
}

function splitPath(path) {
  return String(path || '').split(/[, ]+/).map(s => s.trim()).filter(Boolean)
}

/** "收件人:正文"，并剔除 APRS 保留字符 */
function prepareAprsMessage(addressee, message) {
  const addr = formatAddressee(addressee)
  let text = ''
  for (const ch of String(message || '')) {
    if ('|~{'.indexOf(ch) < 0) text += ch
  }
  if (text.length > 67) text = text.substring(0, 67)
  return ':' + addr + ':' + text
}

/**
 * 构造完整 APRS 帧
 * @param {Object} opts { addressee, to, toSsid, path, from, fromSsid, message, encoding }
 *   encoding: 'ascii'（默认，仅可打印字符）| 'gb18030' | 'utf-8'，正文按所选编码转字节后入帧
 * @returns {Uint8Array} AX.25 帧字节
 */
function buildMessage(opts) {
  const o = opts || {}
  const to = checkCallsign(normalizeCallsign(o.to))
  const from = checkCallsign(normalizeCallsign(o.from))
  const addressee = checkAddressee(normalizeCallsign(o.addressee))
  const toSsid = checkSsid(o.toSsid)
  const fromSsid = checkSsid(o.fromSsid)

  const path = String(o.path == null ? '' : o.path).trim()
  if (path.length > 30) throw new Error('路径不能超过 30 个字符')
  if (!PRINTABLE_PATTERN.test(path)) throw new Error('路径只能包含可打印 ASCII 字符')

  const text = String(o.message == null ? '' : o.message)
  const encoding = o.encoding === 'utf-8' || o.encoding === 'gb18030' ? o.encoding : 'ascii'
  // 先过滤 APRS 保留字符（| ~ {），再按所选编码转字节
  let filtered = ''
  for (const ch of text) {
    if ('|~{'.indexOf(ch) < 0) filtered += ch
  }
  let textBytes = null
  if (encoding !== 'ascii') {
    textBytes = encoding === 'utf-8' ? GB.encodeUtf8String(filtered) : GB.encodeString(filtered)
    if (textBytes.length > 67) throw new Error('正文编码后超过 67 字节，请缩短正文')
  } else if (!PRINTABLE_PATTERN.test(filtered)) {
    throw new Error('消息内容只能包含可打印 ASCII 字符，可在「字符编码方案」选择 GB18030 或 UTF-8')
  }

  const payload = prepareAprsMessage(addressee, text)
  const tokens = splitPath(path)

  const body = []
  pushAll(body, buildAddress(to, toSsid, false))
  pushAll(body, buildAddress(from, fromSsid, tokens.length === 0))
  tokens.forEach((token, i) => pushAll(body, buildDigipeaterAddress(token, i === tokens.length - 1)))

  // 所有地址构建完后，把目标地址第 6 字节 | 0x80
  body[6] |= 0x80

  body.push(0x03, 0xF0)
  if (textBytes) {
    // 字符编码方案：地址段仍为 ASCII，正文写入编码后的原始字节（格式同 ":ADDRESSEE:TEXT"）
    body.push(0x3A)
    const addrStr = formatAddressee(addressee)
    for (let i = 0; i < addrStr.length; i++) body.push(addrStr.charCodeAt(i))
    body.push(0x3A)
    textBytes.forEach(b => body.push(b))
  } else {
    for (const ch of payload) body.push(ch.charCodeAt(0))
  }

  const frame = Uint8Array.from(body)
  const crc = P.crc16Ccitt(frame)
  const out = new Uint8Array(frame.length + 2)
  out.set(frame)
  out[frame.length] = crc & 0xFF
  out[frame.length + 1] = (crc >>> 8) & 0xFF

  if (out.length > 0x80) throw new Error('APRS 帧超过 128 字节（当前 ' + out.length + ' 字节）')
  return out
}

function pushAll(target, bytes) {
  bytes.forEach(b => target.push(b))
}

function hex(bytes) {
  return Array.from(bytes || []).map(b => ('0' + b.toString(16).toUpperCase()).slice(-2)).join(' ')
}

module.exports = {
  normalizeCallsign,
  formatAddressee,
  buildAddress,
  buildDigipeaterAddress,
  prepareAprsMessage,
  buildMessage,
  hex
}

export default module.exports
