/**
 * UV-K10 Pro 固件升级，对齐官方 CPS 的 PareUpdataFile / downloadFileEx：
 *
 * 1. .bin 文件末尾 2B 是 CRC16/XMODEM（覆盖除末尾 2B 外的全部内容）；
 * 2. 整个文件与 128B 密钥循环异或；
 * 3. 0x2000 起 16B 是版本字符串，写入前把它和末尾 CRC 去掉；
 * 4. 按 256B 分块，用 705 报文写给 bootloader，706 应答 result=0 表示接受，
 *    失败重试 5 次；
 * 5. 升级前设备需处于 bootloader（关机 → 按住 PTT → 开机），会主动上报 704。
 */
import SP from './transport/serial-protocol.js'

export const FILE_KEY = new Uint8Array([
  71, 34, 192, 82, 93, 87, 72, 148, 177, 96, 96, 219, 111, 227, 76, 124,
  216, 74, 214, 139, 48, 236, 37, 224, 76, 217, 0, 127, 191, 227, 84, 5,
  233, 58, 151, 107, 176, 110, 12, 251, 177, 26, 226, 201, 193, 86, 71, 233,
  186, 241, 66, 182, 103, 95, 15, 150, 247, 201, 60, 132, 27, 38, 225, 78,
  59, 111, 102, 230, 160, 106, 176, 191, 198, 165, 112, 58, 186, 24, 158, 39,
  26, 83, 91, 113, 177, 148, 30, 24, 242, 214, 129, 2, 34, 253, 90, 40,
  145, 219, 186, 93, 100, 198, 254, 134, 131, 156, 80, 28, 115, 3, 17, 214,
  175, 48, 244, 44, 119, 178, 125, 187, 63, 41, 40, 87, 34, 214, 146, 139
])

export const VER_OFFSET = 0x2000
export const VER_LEN = 16
export const BLOCK_SIZE = 256

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** CRC16/XMODEM：poly 0x1021、初值 0（CPS 的 Util.CRC16XMODEM） */
export function crc16Xmodem(bytes) {
  let crc = 0
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF
    }
  }
  return crc
}

export function xorFileKey(bytes) {
  const out = new Uint8Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] ^ FILE_KEY[i % FILE_KEY.length]
  return out
}

function readAscii(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) break
    text += String.fromCharCode(bytes[i])
  }
  return text.trim()
}

/**
 * 解析固件文件：校验 CRC、去掩码、取版本、生成待写入数据。
 * 返回 { version, fileSize, payloadSize, blocks, payload }
 */
export function parseFirmware(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.length < VER_OFFSET + VER_LEN + 2) throw new Error('固件文件过短，不是 UV-K10 Pro 固件')
  const stored = bytes[bytes.length - 2] | (bytes[bytes.length - 1] << 8)
  const calc = crc16Xmodem(bytes.subarray(0, bytes.length - 2))
  if (stored !== calc) {
    throw new Error(`固件 CRC 校验失败（计算 ${calc.toString(16).toUpperCase()}，文件尾 ${stored.toString(16).toUpperCase()}）`)
  }
  const plain = xorFileKey(bytes)
  const version = readAscii(plain.subarray(VER_OFFSET, VER_OFFSET + VER_LEN))
  if (!/^[0-9*]/.test(version)) throw new Error('固件版本字段异常，可能不是 UV-K10 Pro 固件')
  const payload = new Uint8Array(bytes.length - VER_LEN - 2)
  payload.set(plain.subarray(0, VER_OFFSET), 0)
  payload.set(plain.subarray(VER_OFFSET + VER_LEN, bytes.length - 2), VER_OFFSET)
  return {
    version,
    fileSize: bytes.length,
    payloadSize: payload.length,
    blocks: Math.ceil(payload.length / BLOCK_SIZE),
    payload
  }
}

async function writeBlock(transport, seqNo, index, total, block, log) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    await transport.writeRaw(SP.buildFirmwareDataFrame(seqNo, index, total, block))
    try {
      const response = await transport.waitForFrame(SP.FW.DATA_RSP, 1500)
      const parsed = SP.parseFirmwareDataResponse(response)
      if (parsed.result === 0) return true
      log(`第 ${index + 1} 块被设备拒绝（结果码 ${parsed.result}），重试 ${attempt}/5`, 'warn')
    } catch (err) {
      log(`第 ${index + 1} 块无应答（${err.message}），重试 ${attempt}/5`, 'warn')
    }
    await sleep(200)
  }
  return false
}

/**
 * 执行升级。transport 需实现 waitForFrame(type, timeout) 与 writeRaw(bytes)，
 * 且 runOnce 必须以 skipHandshake 方式打开（bootloader 不响应 700 握手）。
 */
export async function updateFirmware(transport, firmware, hooks = {}) {
  const log = (message, level = 'info') => hooks.onLog?.(message, level)
  const progress = (percent) => hooks.onProgress?.(percent)
  progress(0)
  log('等待设备进入升级模式…')
  let ready
  try {
    ready = await transport.waitForFrame(SP.FW.READY, hooks.readyTimeout || 8000)
  } catch {
    throw new Error('未检测到升级模式：请关机后按住 PTT 再开机，看到指示灯亮起后重新开始升级')
  }
  const bootVersion = SP.parseFirmwareReady(ready).version
  log(`设备已进入升级模式${bootVersion ? `（boot ${bootVersion}）` : ''}`, 'ok')

  log(`准备写入固件 ${firmware.version}：${firmware.blocks} 块 / ${(firmware.payloadSize / 1024).toFixed(1)} KB`)
  await transport.writeRaw(SP.buildFirmwareConnectFrame(firmware.version))
  try {
    const response = await transport.waitForFrame(SP.FW.CONN_RSP, 1200)
    const parsed = SP.parseFirmwareConnectResponse(response)
    log(`升级连接已确认${parsed.version ? `：${parsed.version}` : ''}`, 'ok')
  } catch (err) {
    log('未收到升级连接应答，按旧版 bootloader 继续', 'warn')
  }

  const seqNo = 1 + Math.floor(Math.random() * 0x7FFFFFFE)
  const total = firmware.blocks
  const padded = new Uint8Array(total * BLOCK_SIZE)
  padded.set(firmware.payload, 0)
  let lastPercent = -1
  for (let index = 0; index < total; index++) {
    const block = padded.subarray(index * BLOCK_SIZE, (index + 1) * BLOCK_SIZE)
    const ok = await writeBlock(transport, seqNo, index, total, block, log)
    if (!ok) throw new Error(`第 ${index + 1}/${total} 块写入失败，请重新进入升级模式后再试`)
    const percent = Math.round((index + 1) / total * 100)
    progress(percent)
    if (percent >= lastPercent + 5) {
      lastPercent = percent
      log(`写入进度 ${percent}%（${index + 1}/${total} 块）`)
    }
  }
  log('固件写入完成，请关机后重新开机', 'ok')
  progress(100)
  return { version: firmware.version, blocks: total, seqNo }
}

export default { FILE_KEY, VER_OFFSET, VER_LEN, BLOCK_SIZE, crc16Xmodem, xorFileKey, parseFirmware, updateFirmware }
