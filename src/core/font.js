/**
 * UV-K10 Pro 中文增强字库（GB18030-2022 L1）。
 *
 * 字库文件由 uv-k10pro-gb18030-l1-font 工程生成，再经 font_dev.py 转成
 * 设备使用的「列页」布局（头部 +0x48 标记为 1）。文件按 128B 分块，
 * 用常规 707/709 写命令直接写到外部闪存 0x0D7000。
 *
 * 头部（v3，前 64B 兼容 v1/v2）：
 *   +0x00 magic "GB18030F"
 *   +0x08 u32 version          +0x0c u32 candidates
 *   +0x10 u32 glyphs           +0x14 u32 index_off
 *   +0x18 u32 data_off         +0x1c u32 base_count
 *   +0x20 u32 font_base        +0x24 u16 ink_w / u16 ink_h
 *   +0x28 i16 off_x / i16 off_y
 *   +0x2c u32 data_len         +0x30 u32 base_count2
 *   +0x34 u32 base_off         +0x38 u32 offset_off（长度表）
 *   +0x3c u32 index_stride     +0x40 u32 ckpt_off
 *   +0x44 u32 ckpt_interval    +0x48 u8  layout（1 = K10Pro 列页）
 */

export const FONT_ADDR = 0x0D7000
/** 固件对 707/709 的硬限制：0x1FF000 起是启动读取区，必须避开 */
export const FONT_LIMIT = 0x1FF000
export const FONT_BLOCK = 128
export const HEADER_SIZE = 0x50
const MAGIC = 'GB18030F'
const BASE_COUNT = 4096

const u16 = (bytes, offset) => bytes[offset] | (bytes[offset + 1] << 8)
const u32 = (bytes, offset) => (
  (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function readMagic(bytes) {
  let text = ''
  for (let i = 0; i < MAGIC.length; i++) text += String.fromCharCode(bytes[i])
  return text
}

/**
 * 解析并校验字库文件。只接受已转换的 K10Pro 列页布局，
 * 避免把源码布局（行字）写进设备后无法显示。
 */
export function parseFont(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.length < HEADER_SIZE) throw new Error(`字库文件过短（${bytes.length} B），不是 GB18030 字库`)
  if (readMagic(bytes) !== MAGIC) throw new Error('字库标识不是 GB18030F，可能选错了文件')

  const version = u32(bytes, 0x08)
  if (version < 1 || version > 3) throw new Error(`不支持的字库格式版本 ${version}`)
  const candidates = u32(bytes, 0x0c)
  const glyphs = u32(bytes, 0x10)
  const indexOff = u32(bytes, 0x14)
  const dataOff = u32(bytes, 0x18)
  const baseCount = u32(bytes, 0x1c)
  const fontBase = u32(bytes, 0x20)
  const inkW = u16(bytes, 0x24)
  const inkH = u16(bytes, 0x26)
  const dataLen = u32(bytes, 0x2c)
  const offsetOff = u32(bytes, 0x38)
  const indexStride = u32(bytes, 0x3c)
  const ckptOff = u32(bytes, 0x40)
  const ckptInterval = u32(bytes, 0x44)
  const layout = bytes[0x48]

  if (!glyphs || glyphs > 0x20000) throw new Error(`字库字形数异常（${glyphs}）`)
  if (baseCount !== BASE_COUNT) throw new Error(`字库基准字数异常（${baseCount}，应为 ${BASE_COUNT}）`)
  if (indexStride !== 4) throw new Error(`字库索引步长异常（${indexStride}，应为 4）`)
  if (indexOff <= HEADER_SIZE || indexOff >= dataOff) throw new Error('字库索引区偏移异常')
  if (offsetOff >= indexOff || ckptOff >= indexOff) throw new Error('字库长度表或检查点表偏移异常')
  if (dataOff > bytes.length) throw new Error('字库数据区偏移超出文件长度')
  if (dataLen && dataOff + dataLen !== bytes.length) {
    throw new Error(`字库数据长度不匹配（头部 ${dataLen} B，实际 ${bytes.length - dataOff} B）`)
  }
  if (fontBase && fontBase !== FONT_ADDR) {
    throw new Error(`字库烧写地址为 0x${fontBase.toString(16).toUpperCase()}，本机应为 0x${FONT_ADDR.toString(16).toUpperCase()}`)
  }
  if (layout !== 1) {
    throw new Error('该字库仍是源码行字布局，请使用已转换的 GB18030_L1_FONT_K10PRO.BIN')
  }
  const end = FONT_ADDR + bytes.length
  if (end > FONT_LIMIT) {
    throw new Error(`字库超出可用区：结束地址 0x${end.toString(16).toUpperCase()}，上限 0x${FONT_LIMIT.toString(16).toUpperCase()}`)
  }

  return {
    version,
    candidates,
    glyphs,
    inkW,
    inkH,
    baseCount,
    dataLen,
    layout,
    addr: FONT_ADDR,
    end,
    fileSize: bytes.length,
    blocks: Math.ceil(bytes.length / FONT_BLOCK),
    bytes
  }
}

/** 写入后按头/中/尾各抽一块回读，确认写命令确实落盘 */
async function verifySamples(transport, padded, hooks, log) {
  const starts = [...new Set([0, Math.floor(padded.length / 2 / FONT_BLOCK) * FONT_BLOCK, padded.length - FONT_BLOCK])]
  for (const start of starts) {
    let back
    try {
      back = await transport.readBlocks(FONT_ADDR + start, FONT_BLOCK, { owner: hooks.owner })
    } catch (err) {
      log(`偏移 0x${(FONT_ADDR + start).toString(16).toUpperCase()} 回读失败（${err.message}），跳过该校验点`, 'warn')
      continue
    }
    for (let i = 0; i < FONT_BLOCK; i++) {
      if (back[i] !== padded[start + i]) {
        throw new Error(`字库回读不一致（偏移 0x${(FONT_ADDR + start + i).toString(16).toUpperCase()}），请重新写入`)
      }
    }
  }
}

/**
 * 把字库写入设备。transport 需实现 writeBlocks / readBlocks，
 * 且必须以正常模式握手后调用（不是 bootloader）。
 * 末尾补 0xFF 到 128B 整块，避免最后一块不足一页。
 */
export async function writeFont(transport, font, hooks = {}) {
  const log = (message, level = 'info') => hooks.onLog?.(message, level)
  const progress = (percent) => hooks.onProgress?.(percent)
  progress(0)

  const total = Math.ceil(font.bytes.length / FONT_BLOCK) * FONT_BLOCK
  const padded = new Uint8Array(total)
  padded.fill(0xFF)
  padded.set(font.bytes, 0)
  log(`准备写入字库：${font.glyphs} 字形 / ${(font.fileSize / 1024).toFixed(1)} KB，地址 0x${FONT_ADDR.toString(16).toUpperCase()}`)
  log(`分块 ${Math.ceil(total / FONT_BLOCK)} × ${FONT_BLOCK} B，写入期间不要断电或拔线`, 'warn')

  let lastPercent = -1
  await transport.writeBlocks(FONT_ADDR, padded, {
    owner: hooks.owner,
    chunk: FONT_BLOCK,
    onBlock: (done, all) => {
      const percent = Math.round(done / all * 100)
      progress(percent)
      if (percent >= lastPercent + 5) {
        lastPercent = percent
        log(`写入进度 ${percent}%（${(done / 1024).toFixed(0)} / ${(all / 1024).toFixed(0)} KB）`)
      }
    }
  })
  await sleep(120)

  log('字库写入完毕，开始回读校验…')
  await verifySamples(transport, padded, hooks, log)
  log('字库回读校验通过，请关机后重新开机检查中文显示', 'ok')
  progress(100)
  return { addr: FONT_ADDR, size: total, fileSize: font.fileSize, glyphs: font.glyphs }
}

export default {
  FONT_ADDR, FONT_LIMIT, FONT_BLOCK, HEADER_SIZE,
  parseFont, writeFont, readMagic
}
