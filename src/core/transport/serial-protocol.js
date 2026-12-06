/**
 * UV-K10 Pro USB 串口协议，按官方 CPS 反编译 protocol_struct 实现。
 *
 * 帧：AB CD | u16 len | XOR(body + crc16) | DC BA
 * body：u16 type | u16 msgLen | payload
 * XOR 只覆盖 body + crc，共 len + 2 字节，密钥 16 字节循环异或。
 * CRC16-CCITT 覆盖 body，参数与 BLE K8 相同。
 */
import P from '../protocol.js'

export const MSG = {
  CONN_REQ: 700, CONN_RSP: 701,
  PARA_READ_REQ: 707, PARA_READ_RSP: 708,
  PARA_WRITE_REQ: 709, PARA_WRITE_RSP: 710,
  APRS_SEND_REQ: 733, APRS_SEND_RSP: 734,
  AUTH_REQ: 725, AUTH_RSP: 726,
  REBOOT_REQ: 1501
}

/** 固件升级（bootloader）消息，与写频协议共用报文格式 */
export const FW = {
  READY: 704, CONN_REQ: 728, CONN_RSP: 730,
  DATA_REQ: 705, DATA_RSP: 706, REBOOT: 1501
}

export const XOR_KEY = new Uint8Array([
  22, 108, 20, 230, 46, 145, 13, 64, 33, 53, 213, 64, 19, 3, 233, 128
])

function xor(bytes) {
  const out = new Uint8Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] ^ XOR_KEY[i % XOR_KEY.length]
  return out
}

export function crc16(content) { return P.crc16Ccitt(content) }

export function encodeFrame(body) {
  const crc = P.u16(crc16(body))
  const payload = new Uint8Array(body.length + 2)
  payload.set(body, 0)
  payload.set(crc, body.length)
  const masked = xor(payload)
  const out = new Uint8Array(masked.length + 6)
  out[0] = 0xAB
  out[1] = 0xCD
  out.set(P.u16(body.length), 2)
  out.set(masked, 4)
  out[out.length - 2] = 0xDC
  out[out.length - 1] = 0xBA
  return out
}

export function parseFrames(buffer) {
  let rest = buffer
  const frames = []
  while (rest.length >= 8) {
    if (rest[0] !== 0xAB || rest[1] !== 0xCD) {
      rest = rest.slice(1)
      continue
    }
    const len = P.rd16(rest, 2)
    if (len < 4 || len > 4096) {
      rest = rest.slice(1)
      continue
    }
    const total = len + 8
    if (rest.length < total) break
    if (rest[total - 2] !== 0xDC || rest[total - 1] !== 0xBA) {
      rest = rest.slice(1)
      continue
    }
    const plain = xor(rest.slice(4, total - 2))
    if (plain.length < len + 2) { rest = rest.slice(1); continue }
    const body = plain.slice(0, len)
    const crc = P.rd16(plain, len)
    if (crc !== 0xFFFF && crc !== crc16(body)) {
      rest = rest.slice(1)
      continue
    }
    frames.push({ raw: rest.slice(0, total), body })
    rest = rest.slice(total)
  }
  return { frames, rest }
}

export class FrameStream {
  constructor(onFrame) {
    this.onFrame = onFrame
    this.buffer = new Uint8Array(0)
  }
  push(bytes) {
    const merged = new Uint8Array(this.buffer.length + bytes.length)
    merged.set(this.buffer, 0)
    merged.set(bytes, this.buffer.length)
    const { frames, rest } = parseFrames(merged)
    this.buffer = rest
    frames.forEach((frame) => this.onFrame(frame))
  }
  reset() { this.buffer = new Uint8Array(0) }
}

function body(type, msgLen, payload = new Uint8Array(0)) {
  const out = new Uint8Array(4 + payload.length)
  out.set(P.u16(type), 0)
  out.set(P.u16(msgLen), 2)
  out.set(payload, 4)
  return out
}

export function buildLinkFrame(magic, utc) {
  const payload = new Uint8Array(24)
  payload.set(P.u32(magic >>> 0), 0)
  payload.set(P.u32(utc >>> 0), 4)
  return encodeFrame(body(MSG.CONN_REQ, 4, payload))
}

/**
 * 带定位的握手请求（定位同步）：C# MSG_CALMS_ConnReq 的 24B 载荷与 BLE 相同，
 * 即 magic | utc | u8 有效标志 + N/S/E/W + 保留 | 纬度 | 经度 | 高度。
 */
export function buildLocationFrame(magic, utc, latitude, longitude, altitudeMeters) {
  const lat = Number(latitude) || 0
  const lon = Number(longitude) || 0
  const alt = Number(altitudeMeters) || 0
  const payload = new Uint8Array(24)
  payload.set(P.u32(magic >>> 0), 0)
  payload.set(P.u32(utc >>> 0), 4)
  payload[8] = 1
  payload[9] = lat < 0 ? 0x53 : 0x4E
  payload[10] = lon < 0 ? 0x57 : 0x45
  payload[11] = 0
  payload.set(P.u32(P.encodeAprsDms(lat)), 12)
  payload.set(P.u32(P.encodeAprsDms(lon)), 16)
  payload.set(P.u32((Math.round(alt) * 2) >>> 0), 20)
  return encodeFrame(body(MSG.CONN_REQ, 4, payload))
}

/**
 * APRS 短消息发送请求：type 733，应答 type 734。
 * 载荷布局与 BLE 相同：u16 len | u16 0 | AX.25 帧。
 */
export function buildAprsSendFrame(packet) {
  const len = packet && packet.length ? packet.length : 0
  if (len < 1 || len > 0x80) throw new Error('APRS 报文长度需在 1–128 字节之间')
  const payload = new Uint8Array(4 + len)
  payload[0] = len & 0xFF
  payload[1] = (len >>> 8) & 0xFF
  payload.set(packet, 4)
  return encodeFrame(body(MSG.APRS_SEND_REQ, 4 + len, payload))
}

export function parseLinkResponse(frame) {
  const b = frame.body || frame
  if (P.rd16(b, 0) !== MSG.CONN_RSP) throw new Error('串口握手响应类型错误')
  const versionBytes = b.slice(4, 20)
  const end = versionBytes.indexOf(0)
  const version = new TextDecoder('utf-8').decode(end >= 0 ? versionBytes.slice(0, end) : versionBytes).trim()
  return {
    version,
    passwordValid: b[20] || 0,
    startLockFlag: b[21] || 0,
    paramsVersion: b[22] || 0,
    raw: b
  }
}

export function buildReadFrame(address, len, magic) {
  const payload = new Uint8Array(12)
  payload.set(P.u32(address >>> 0), 0)
  payload.set(P.u16(len), 4)
  payload.set(P.u32(magic >>> 0), 8)
  return encodeFrame(body(MSG.PARA_READ_REQ, 12, payload))
}

export function parseReadResponse(frame) {
  const b = frame.body || frame
  if (P.rd16(b, 0) !== MSG.PARA_READ_RSP) throw new Error('串口读响应类型错误')
  const len = P.rd16(b, 8)
  return { addr: P.rd32(b, 4), len, data: b.slice(12, 12 + len) }
}

export function buildWriteFrame(address, data, magic) {
  const payload = new Uint8Array(140)
  payload.set(P.u32(address >>> 0), 0)
  payload.set(P.u16(data.length), 4)
  payload[6] = 1
  payload[7] = 0
  payload.set(P.u32(magic >>> 0), 8)
  payload.set(data.slice(0, 128), 12)
  return encodeFrame(body(MSG.PARA_WRITE_REQ, 12, payload))
}

export function parseWriteResponse(frame) {
  const b = frame.body || frame
  if (P.rd16(b, 0) !== MSG.PARA_WRITE_RSP) throw new Error('串口写响应类型错误')
  return { addr: P.rd32(b, 4) }
}

/** 734 应答：payload 首字节 0 表示固件已接受该 APRS 帧 */
export function parseAprsSendResponse(frame) {
  const b = frame.body || frame
  if (P.rd16(b, 0) !== MSG.APRS_SEND_RSP) throw new Error('串口 APRS 应答类型错误')
  return { result: b.length > 4 ? b[4] : 0, raw: b }
}

export function buildRebootFrame() {
  return encodeFrame(body(MSG.REBOOT_REQ, 0))
}

export function buildAuthFrame(keys) {
  const payload = new Uint8Array(16)
  keys.slice(0, 4).forEach((value, i) => payload.set(P.u32(value >>> 0), i * 4))
  return encodeFrame(body(MSG.AUTH_REQ, 16, payload))
}

function ascii(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) break
    text += String.fromCharCode(bytes[i])
  }
  return text.trim()
}

/**
 * 704 升级就绪：bootloader 连接后上报，body 36B
 * = 头 4B | UUID 16B | boot 版本 16B
 */
export function parseFirmwareReady(frame) {
  const b = frame.body || frame
  if (P.rd16(b, 0) !== FW.READY) throw new Error('串口固件就绪应答类型错误')
  return { version: ascii(b.slice(20, 36)), raw: b }
}

/** 728 升级连接请求：头 4B | 版本 16B；CPS 里 u16MsgLen 固定写 24 */
export function buildFirmwareConnectFrame(version) {
  const ver = new Uint8Array(16)
  const text = String(version || '').slice(0, 16)
  for (let i = 0; i < text.length; i++) ver[i] = text.charCodeAt(i) & 0xFF
  return encodeFrame(body(FW.CONN_REQ, 24, ver))
}

/** 730 升级连接应答：结构 52B，旧 bootloader 不返回 */
export function parseFirmwareConnectResponse(frame) {
  const b = frame.body || frame
  if (P.rd16(b, 0) !== FW.CONN_RSP) throw new Error('串口升级连接应答类型错误')
  return {
    version: ascii(b.slice(4, 20)),
    paramsVersion: b[20] || 0,
    randCode: b.slice(24, 40),
    raw: b
  }
}

/**
 * 705 数据块：头 4B | 序号 4B | 块号 2B | 总块数 2B | 字节数 2B | 保留 2B | 数据 256B
 * u16MsgLen 与 body 长度一致，均为 272。
 */
export function buildFirmwareDataFrame(seqNo, blockIndex, blockTotal, block) {
  const payload = new Uint8Array(268)
  payload.set(P.u32(seqNo >>> 0), 0)
  payload.set(P.u16(blockIndex), 4)
  payload.set(P.u16(blockTotal), 6)
  payload.set(P.u16(block.length), 8)
  payload.set(P.u16(0), 10)
  payload.set(block.slice(0, 256), 12)
  return encodeFrame(body(FW.DATA_REQ, 272, payload))
}

/** 706 数据块应答：序号 4B | 块号 2B | 结果 1B | 保留 1B，结果 0 表示接受 */
export function parseFirmwareDataResponse(frame) {
  const b = frame.body || frame
  if (P.rd16(b, 0) !== FW.DATA_RSP) throw new Error('串口固件数据应答类型错误')
  return {
    seqNo: P.rd32(b, 4),
    blockIndex: b.length >= 10 ? P.rd16(b, 8) : -1,
    result: b.length >= 11 ? b[10] : 0,
    raw: b
  }
}

export default {
  MSG, FW, XOR_KEY, crc16, encodeFrame, parseFrames, FrameStream,
  buildLinkFrame, buildLocationFrame, parseLinkResponse,
  buildReadFrame, parseReadResponse,
  buildWriteFrame, parseWriteResponse,
  buildAprsSendFrame, parseAprsSendResponse,
  buildRebootFrame, buildAuthFrame,
  parseFirmwareReady, buildFirmwareConnectFrame, parseFirmwareConnectResponse,
  buildFirmwareDataFrame, parseFirmwareDataResponse
}
