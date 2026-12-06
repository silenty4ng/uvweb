/**
 * UV-K10Pro BLE 协议（K8 模块）
 *
 * 999 信道布局的地址会超过 0xFFFF（标志表 0x11000），因此必须使用
 * K8 的 32 位地址协议，不能用 16 位地址的老协议。
 *
 * 帧格式：
 *   AB CD | u16 bodyLen | u16 type | u16 payloadLen | payload | u16 crc | DC BA
 *   bodyLen = payloadLen + 4；整帧 = payloadLen + 12
 *   CRC = CRC16/X-25，覆盖 type + payloadLen + payload
 */

const module = { exports: {} }
const exports = module.exports

const MSG = {
  CONN_REQ: 700, CONN_RSP: 701,
  PARA_READ_REQ: 707, PARA_READ_RSP: 708,
  PARA_WRITE_REQ: 709, PARA_WRITE_RSP: 710,
  APRS_SEND_REQ: 733, APRS_SEND_RSP: 734,
  REBOOT_REQ: 1501
}

const FRAME = { HEADER: [0xAB, 0xCD], TAIL: [0xDC, 0xBA] }
const MAX_PAYLOAD = 128
const MAX_FRAME_LEN = 1024

function u16(v) { return [(v >>> 0) & 0xFF, (v >>> 8) & 0xFF] }
function u32(v) { return [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF] }
function rd16(b, o) { return ((b[o] | (b[o + 1] << 8))) >>> 0 }
function rd32(b, o) { return ((b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0) }
function concat() {
  const arrays = Array.prototype.slice.call(arguments)
  let len = 0
  arrays.forEach(a => { len += a.length })
  const out = new Uint8Array(len)
  let p = 0
  arrays.forEach(a => { out.set(a, p); p += a.length })
  return out
}

function crc16Ccitt(content) {
  let crc = 0xFFFF
  const poly = 0x8408
  for (let i = 0; i < content.length; i++) {
    crc ^= content[i]
    for (let j = 0; j < 8; j++) {
      crc = (crc & 1) ? ((crc >>> 1) ^ poly) : (crc >>> 1)
    }
  }
  return (~crc) & 0xFFFF
}

function encodeFrame(type, payload) {
  payload = payload || new Uint8Array(0)
  const len = payload.length
  const bodyLen = len + 4
  const total = len + 12
  const out = new Uint8Array(total)
  out[0] = FRAME.HEADER[0]
  out[1] = FRAME.HEADER[1]
  out.set(u16(bodyLen), 2)
  out.set(u16(type), 4)
  out.set(u16(len), 6)
  out.set(payload, 8)
  out.set(u16(crc16Ccitt(out.subarray(4, 8 + len))), 8 + len)
  out[total - 2] = FRAME.TAIL[0]
  out[total - 1] = FRAME.TAIL[1]
  return out
}

function parseFrame(buffer) {
  if (!buffer || buffer.length < 12) return null
  let start = -1
  for (let i = 0; i <= buffer.length - 2; i++) {
    if (buffer[i] === FRAME.HEADER[0] && buffer[i + 1] === FRAME.HEADER[1]) { start = i; break }
  }
  if (start < 0) return buffer.length > 1 ? { error: 'noise', rest: buffer.slice(buffer.length - 1) } : null
  if (start > 0) return { error: 'noise', rest: buffer.slice(start) }

  const bodyLen = rd16(buffer, 2)
  if (bodyLen < 4 || bodyLen > MAX_FRAME_LEN) return { error: 'noise', rest: buffer.slice(1) }
  const total = bodyLen + 8
  if (buffer.length < total) return null

  const len = rd16(buffer, 6)
  if (len + 4 !== bodyLen) return { error: 'noise', rest: buffer.slice(1) }
  if (buffer[total - 2] !== FRAME.TAIL[0] || buffer[total - 1] !== FRAME.TAIL[1]) {
    return { error: 'noise', rest: buffer.slice(1) }
  }
  const crcOff = 8 + len
  const crcRecv = rd16(buffer, crcOff)
  if (crcRecv !== 0xFFFF) {
    const crcCalc = crc16Ccitt(buffer.slice(4, crcOff))
    if (crcRecv !== crcCalc) return { error: 'crc', expectCrc: crcCalc, actualCrc: crcRecv, rest: buffer.slice(1) }
  }

  return {
    frame: { type: rd16(buffer, 4), data: buffer.slice(8, crcOff), raw: buffer.slice(0, total) },
    rest: buffer.slice(total)
  }
}

/** 连接请求：u32 magic | u32 utc | 16B 定位字段（基础握手为 0） */
function buildLinkFrame(magic, utc) {
  const payload = concat(
    new Uint8Array(u32(magic >>> 0)),
    new Uint8Array(u32(utc >>> 0)),
    new Uint8Array(16)
  )
  return encodeFrame(MSG.CONN_REQ, payload)
}

/** 十进制度 → K8 的 DDMM.MMMM×10000（与 APK encodeAprsFixedPosDms 一致） */
function encodeAprsDms(deg) {
  const abs = Math.abs(deg)
  const whole = Math.floor(abs)
  const minutes = Number(((abs - whole) * 60).toPrecision(4))
  return (whole * 1000000 + Math.round(minutes * 10000)) >>> 0
}

/** 定位同步请求：在 700 ConnectionRequest 中带上位置，载荷共 24B */
function buildLocationFrame(magic, utc, latitude, longitude, altitudeMeters) {
  const lat = Number(latitude) || 0
  const lon = Number(longitude) || 0
  const alt = Number(altitudeMeters) || 0
  const payload = concat(
    new Uint8Array(u32(magic >>> 0)),
    new Uint8Array(u32(utc >>> 0)),
    new Uint8Array([1, lat < 0 ? 0x53 : 0x4E, lon < 0 ? 0x57 : 0x45, 0]),
    new Uint8Array(u32(encodeAprsDms(lat))),
    new Uint8Array(u32(encodeAprsDms(lon))),
    new Uint8Array(u32((Math.round(alt) * 2) >>> 0))
  )
  return encodeFrame(MSG.CONN_REQ, payload)
}

/**
 * APRS 短消息发送请求：type 733，应答 type 734。
 * 载荷布局：u16 len | u16 0 | AX.25 帧
 */
function buildAprsSendFrame(packet) {
  const len = packet && packet.length ? packet.length : 0
  if (len < 1 || len > 0x80) throw new Error('APRS 报文长度需在 1–128 字节之间')
  const payload = new Uint8Array(4 + len)
  payload[0] = len & 0xFF
  payload[1] = (len >>> 8) & 0xFF
  payload.set(packet, 4)
  return encodeFrame(MSG.APRS_SEND_REQ, payload)
}

/** 读请求：u32 addr | u16 len | u16 rsv | u32 magic */
function buildReadFrame(address, len, magic) {
  len = Math.min(len || MAX_PAYLOAD, MAX_PAYLOAD)
  const payload = concat(
    new Uint8Array(u32(address >>> 0)),
    new Uint8Array(u16(len)),
    new Uint8Array(2),
    new Uint8Array(u32(magic >>> 0))
  )
  return encodeFrame(MSG.PARA_READ_REQ, payload)
}

/** 写请求：u32 addr | u16 len | u8 advance | u8 rsv | u32 magic | data[128] */
function buildWriteFrame(address, dataBytes, magic) {
  const size = Math.min(dataBytes.length, MAX_PAYLOAD)
  const data = new Uint8Array(128)
  data.set(dataBytes.slice(0, size), 0)
  const payload = concat(
    new Uint8Array(u32(address >>> 0)),
    new Uint8Array(u16(size)),
    new Uint8Array([1, 0]),
    new Uint8Array(u32(magic >>> 0)),
    data
  )
  return encodeFrame(MSG.PARA_WRITE_REQ, payload)
}

/** 读响应：u32 addr | u16 len | u16 rsv | data */
function parseReadResponseData(data) {
  if (!data || data.length < 8) throw new Error('读响应数据过短')
  const addr = rd32(data, 0)
  const size = rd16(data, 4)
  return { addr, size, data: data.slice(8, 8 + size) }
}

/** 写响应：u32 addr */
function parseWriteResponse(data) {
  return { addr: data && data.length >= 4 ? rd32(data, 0) : 0, ok: true }
}

function buildRebootFrame() { return encodeFrame(MSG.REBOOT_REQ, new Uint8Array(0)) }

// 兼容旧调用名
function makeFrame(buf) { return encodeFrame(0, buf) }
function ospHeader(type, bodyLen) { return concat(u16(type), u16(bodyLen)) }
function buildFrame(type, payload) { return encodeFrame(type, payload) }
function buildHandshakeFrame() { return buildLinkFrame(Math.floor(Math.random() * 0x7FFFFFFF), Math.floor(Date.now() / 1000)) }
function readRequestPayload(addr, len) { return new Uint8Array(u32(addr >>> 0)) }
function writeRequestPayload(addr, data) { return concat(new Uint8Array(u32(addr >>> 0)), data) }
function parseReadResponse(payload) { return { addr: rd32(payload, 0), len: payload.length, data: payload } }

module.exports = {
  FRAME, MSG, MAX_PAYLOAD,
  u16, u32, rd16, rd32, concat,
  crc16Ccitt, encodeFrame, makeFrame, parseFrame, ospHeader,
  buildLinkFrame, buildLocationFrame, encodeAprsDms, buildAprsSendFrame,
  buildReadFrame, buildWriteFrame, buildRebootFrame,
  parseReadResponseData, parseWriteResponse,
  buildFrame, buildHandshakeFrame, readRequestPayload, writeRequestPayload, parseReadResponse
}

export default module.exports
