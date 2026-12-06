/**
 * Web Serial 传输：按官方 CPS 的 38400/8N1 串口协议读写，
 * 每次 open() 都通过 requestPort() 让用户重新选择端口。
 */
import P from '../protocol.js'
import S from './serial-protocol.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 浏览器选择器被用户取消：串口/蓝牙都以 NotFoundError 抛出，文案各浏览器不同 */
function pickerCancelled(err) {
  return err?.name === 'NotFoundError' || /No port selected by the user|User cancelled|No device selected/i.test(err?.message || '')
}

export class SerialWebTransport {
  constructor(hooks = {}) {
    this.hooks = hooks
    this.port = null
    this.reader = null
    this.writer = null
    this.stream = new S.FrameStream((frame) => this.dispatch(frame))
    this.pending = []
    this.frameCache = []
    this.magic = 0
    this.info = null
    this.readLoop = null
    this.closing = false
  }

  log(message, level = 'info') { this.hooks.onLog?.(message, level) }

  async open() {
    if (!navigator.serial) throw new Error('当前浏览器不支持 Web Serial，请使用 Chrome 或 Edge')
    this.closing = false
    this.log('请在浏览器串口选择器中选择 UV-K10 Pro 的 USB 端口')
    try {
      this.port = await navigator.serial.requestPort()
    } catch (err) {
      if (pickerCancelled(err)) {
        const info = new Error('已取消选择 USB 串口，未连接设备')
        info.cancelled = true
        throw info
      }
      throw err
    }
    await this.port.open({ baudRate: 38400, dataBits: 8, stopBits: 1, parity: 'none', bufferSize: 4096 })
    this.reader = this.port.readable.getReader()
    this.writer = this.port.writable.getWriter()
    this.stream.reset()
    this.frameCache = []
    this.readLoop = this.runReadLoop()
    this.info = { name: 'UV-K10 Pro (USB)', mode: 'serial', baudRate: 38400 }
    this.log(`已连接串口 ${this.info.name}`)
    return this.info
  }

  async runReadLoop() {
    try {
      while (this.reader) {
        const { value, done } = await this.reader.read()
        if (done) break
        if (value && value.length) this.stream.push(value)
      }
    } catch (err) {
      if (this.reader) this.log('串口读取中断：' + err.message, 'error')
    } finally {
      this.rejectPending(new Error('串口连接已断开'))
      if (!this.closing) this.hooks.onDisconnect?.()
    }
  }

  dispatch(frame) {
    const type = P.rd16(frame.body, 0)
    const index = this.pending.findIndex((item) => item.type === type)
    if (index < 0) {
      // 固件升级时 bootloader 会主动上报 704，先缓存以便随后取用
      this.frameCache.push({ type, at: Date.now(), frame })
      if (this.frameCache.length > 16) this.frameCache.shift()
      return
    }
    const item = this.pending.splice(index, 1)[0]
    clearTimeout(item.timer)
    item.resolve(frame)
  }

  rejectPending(error) {
    const items = this.pending.splice(0)
    items.forEach((item) => { clearTimeout(item.timer); item.reject(error) })
  }

  async sendAndWait(frame, expectType, timeout = 8000) {
    if (!this.writer) throw new Error('串口尚未打开')
    return new Promise((resolve, reject) => {
      const item = { type: expectType, resolve, reject, timer: 0 }
      item.timer = setTimeout(() => {
        const index = this.pending.indexOf(item)
        if (index >= 0) this.pending.splice(index, 1)
        reject(new Error(`等待串口响应超时（type=${expectType}）`))
      }, timeout)
      this.pending.push(item)
      this.writer.write(frame).catch((err) => {
        const index = this.pending.indexOf(item)
        if (index >= 0) this.pending.splice(index, 1)
        clearTimeout(item.timer)
        reject(err)
      })
    })
  }

  /** 固件升级用：等待设备主动上报的报文（不再写入请求） */
  async waitForFrame(type, timeout = 5000) {
    if (!this.reader) throw new Error('串口尚未打开')
    const now = Date.now()
    const cachedIndex = this.frameCache.findIndex((item) => item.type === type && now - item.at <= 8000)
    if (cachedIndex >= 0) return this.frameCache.splice(cachedIndex, 1)[0].frame
    return new Promise((resolve, reject) => {
      const item = { type, resolve, reject, timer: 0 }
      item.timer = setTimeout(() => {
        const index = this.pending.indexOf(item)
        if (index >= 0) this.pending.splice(index, 1)
        reject(new Error(`等待设备响应超时（type=${type}）`))
      }, timeout)
      this.pending.push(item)
    })
  }

  async writeRaw(bytes) {
    if (!this.writer) throw new Error('串口尚未打开')
    await this.writer.write(bytes)
  }

  async handshake(options = {}) {
    this.magic = Math.floor(Math.random() * 0x7FFFFFFF) >>> 0
    const utc = Math.floor(Date.now() / 1000)
    const frame = options.location
      ? S.buildLocationFrame(this.magic, utc, options.location.latitude, options.location.longitude, options.location.altitude)
      : S.buildLinkFrame(this.magic, utc)
    const response = await this.sendAndWait(frame, S.MSG.CONN_RSP, 2500)
    const parsed = S.parseLinkResponse(response)
    if (parsed.passwordValid === 1) {
      throw new Error('该手台启用了写频密码。串口模式首版不支持密码认证，请用官方 CPS 或关闭写频密码后再试')
    }
    this.info = Object.assign({}, this.info, { version: parsed.version })
    this.log(options.location
      ? `串口握手成功（含定位），版本 ${parsed.version}`
      : `串口握手成功，版本 ${parsed.version}`)
    return this.info
  }

  checkOwner(owner) {
    if (owner?.cancelled) throw new Error('操作已取消')
  }

  async read(addr, len) {
    const response = await this.sendAndWait(S.buildReadFrame(addr, len, this.magic), S.MSG.PARA_READ_RSP, 8000)
    const parsed = S.parseReadResponse(response)
    if (parsed.addr !== addr) throw new Error(`读地址错位：期望 0x${addr.toString(16)}，实际 0x${parsed.addr.toString(16)}`)
    return parsed.data
  }

  async writeBlock(addr, data) {
    const response = await this.sendAndWait(S.buildWriteFrame(addr, data, this.magic), S.MSG.PARA_WRITE_RSP, 10000)
    const parsed = S.parseWriteResponse(response)
    if (parsed.addr !== addr) throw new Error(`写地址响应不匹配：0x${parsed.addr.toString(16)}`)
  }

  async readBlocks(addr, len, options = {}) {
    const out = new Uint8Array(len)
    const chunk = Math.min(options.chunk || 128, 128)
    let done = 0
    for (let offset = 0; offset < len; offset += chunk) {
      this.checkOwner(options.owner)
      const size = Math.min(chunk, len - offset)
      const data = await this.read(addr + offset, size)
      out.set(data.slice(0, size), offset)
      done += size
      options.onBlock?.(done, len)
      this.hooks.onProgress?.(done / len * 100)
    }
    return out
  }

  async writeBlocks(addr, bytes, options = {}) {
    const chunk = Math.min(options.chunk || 128, 128)
    let done = 0
    for (let offset = 0; offset < bytes.length; offset += chunk) {
      this.checkOwner(options.owner)
      const size = Math.min(chunk, bytes.length - offset)
      await this.writeBlock(addr + offset, bytes.slice(offset, offset + size))
      done += size
      options.onBlock?.(done, bytes.length)
      this.hooks.onProgress?.(done / bytes.length * 100)
    }
  }

  async sendAprsPacket(packet) {
    const response = await this.sendAndWait(S.buildAprsSendFrame(packet), S.MSG.APRS_SEND_RSP, 8000)
    const parsed = S.parseAprsSendResponse(response)
    if (parsed.result !== 0) throw new Error(`设备拒绝了该 APRS 帧（结果码 ${parsed.result}）`)
    this.log(`APRS 消息已发送（${packet.length} B）`)
  }

  async sendLocationSync(latitude, longitude, altitude) {
    await this.handshake({ location: { latitude, longitude, altitude } })
  }

  async reboot() {
    if (!this.writer) throw new Error('串口尚未打开')
    await this.writer.write(S.buildRebootFrame())
  }

  async disconnect() {
    this.closing = true
    this.rejectPending(new Error('操作已结束'))
    try { if (this.reader) await this.reader.cancel() } catch (e) {}
    try { if (this.reader) this.reader.releaseLock() } catch (e) {}
    try { if (this.writer) this.writer.releaseLock() } catch (e) {}
    try { if (this.port) await this.port.close() } catch (e) {}
    this.reader = null
    this.writer = null
    this.port = null
    this.frameCache = []
    this.stream.reset()
    this.closing = false
    await sleep(0)
  }
}

export default SerialWebTransport
