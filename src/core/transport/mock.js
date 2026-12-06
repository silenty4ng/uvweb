/** 无硬件开发用的假设备：实现与 BLE/Serial 相同的传输契约。 */
import K8 from '../layout.js'

const FLASH_SIZE = 0x1FF000

function demoFlash() {
  const flash = new Uint8Array(FLASH_SIZE)
  flash.fill(0xFF)
  const samples = [
    { name: '145.500', rx: '145.5', tx: '145.5', power: 1, step: 4, squelch: 3 },
    { name: '中继台', rx: '430.000', tx: '430.000', power: 2, step: 4, squelch: 3 },
    { name: '呼救', rx: '433.500', tx: '433.500', power: 1, step: 4, squelch: 2 }
  ]
  samples.forEach((sample, index) => {
    flash.set(K8.encodeChannel(sample), index * K8.TABLES.channel.size)
    flash[K8.TABLES.flag.addr + index] = K8.flagForFreq(sample.rx)
  })
  for (let i = samples.length; i < K8.TABLES.channel.count; i++) {
    flash[K8.TABLES.flag.addr + i] = 0xFF
  }
  return flash
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function mockBody(type, msgLen, size) {
  const body = new Uint8Array(4 + size)
  body[0] = type & 0xFF
  body[1] = (type >>> 8) & 0xFF
  body[2] = msgLen & 0xFF
  body[3] = (msgLen >>> 8) & 0xFF
  return body
}

export class MockTransport {
  constructor(hooks = {}) {
    this.hooks = hooks
    this.flash = demoFlash()
    this.info = null
    this.blocks = 0
  }

  log(message, level = 'info') { this.hooks.onLog?.(message, level) }

  async open() {
    this.log('已选择模拟设备（mock）')
    this.info = { name: 'Mock UV-K10 Pro', mode: 'mock', version: 'MOCK-1.0' }
    return this.info
  }

  async handshake() {
    this.log('模拟握手成功')
    return this.info
  }

  /** 模拟 bootloader：704 就绪、730 连接应答、706 数据应答 */
  async waitForFrame(type, timeout = 5000) {
    if (type === 704) {
      const body = mockBody(704, 32, 32)
      const version = '3.00.05'
      for (let i = 0; i < version.length; i++) body[20 + i] = version.charCodeAt(i)
      return { body }
    }
    if (type === 730) {
      const body = mockBody(730, 52, 52)
      const version = '3.00.05'
      for (let i = 0; i < version.length; i++) body[4 + i] = version.charCodeAt(i)
      return { body }
    }
    if (type === 706) {
      const body = mockBody(706, 8, 8)
      return { body }
    }
    throw new Error(`模拟设备不会主动发送 type=${type}`)
  }

  async writeRaw(bytes) {
    this.blocks += 1
    await sleep(2)
    return bytes
  }

  checkOwner(owner) {
    if (owner?.cancelled) throw new Error('操作已取消')
  }

  async readBlocks(addr, len, options = {}) {
    this.checkOwner(options.owner)
    if (addr < 0 || addr + len > FLASH_SIZE) throw new Error('模拟设备地址越界')
    const out = this.flash.slice(addr, addr + len)
    options.onBlock?.(len, len)
    this.hooks.onProgress?.(100)
    return out
  }

  async writeBlocks(addr, bytes, options = {}) {
    this.checkOwner(options.owner)
    if (addr < 0 || addr + bytes.length > FLASH_SIZE) throw new Error('模拟设备地址越界')
    const chunk = Math.min(options.chunk || 128, 1024)
    for (let offset = 0; offset < bytes.length; offset += chunk) {
      this.checkOwner(options.owner)
      const size = Math.min(chunk, bytes.length - offset)
      this.flash.set(bytes.slice(offset, offset + size), addr + offset)
      options.onBlock?.(offset + size, bytes.length)
      this.hooks.onProgress?.((offset + size) / bytes.length * 100)
      // 大文件时让出事件循环，避免模拟写入把页面长时间占住
      if (offset % (chunk * 512) === 0) await sleep(0)
    }
  }

  async sendAprsPacket(packet) {
    this.log('模拟发送 APRS：' + Array.from(packet.slice(0, 16)).map(b => b.toString(16).padStart(2, '0')).join(' '))
  }

  async sendLocationSync(latitude, longitude, altitude) {
    this.log(`模拟同步位置：${latitude}, ${longitude}, ${altitude}`)
  }

  async reboot() { this.log('模拟设备重启') }

  async disconnect() { this.log('模拟设备已断开') }
}

export default MockTransport
