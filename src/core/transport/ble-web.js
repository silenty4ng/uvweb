/**
 * Web Bluetooth 传输：复用小程序 protocol.js 的 K8 帧与队列语义，
 * 但设备选择、GATT 发现、分片写入改用浏览器 API。
 */
import P from '../protocol.js'

const SERVICES = [
  '0000ff12-0000-1000-8000-00805f9b34fb',
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ff10-0000-1000-8000-00805f9b34fb'
]
const WRITE_CHARS = [
  '0000fff2-0000-1000-8000-00805f9b34fb',
  '0000ffe2-0000-1000-8000-00805f9b34fb',
  '0000ff12-0000-1000-8000-00805f9b34fb'
]
const NOTIFY_CHARS = [
  '0000fff3-0000-1000-8000-00805f9b34fb',
  '0000fff1-0000-1000-8000-00805f9b34fb',
  '0000ffe1-0000-1000-8000-00805f9b34fb',
  '0000ff11-0000-1000-8000-00805f9b34fb'
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 浏览器设备选择器被用户取消：蓝牙/串口都以 NotFoundError 抛出，文案各浏览器不同 */
function pickerCancelled(err) {
  return err?.name === 'NotFoundError' || /User cancelled|No device selected|No port selected by the user/i.test(err?.message || '')
}

const norm = (uuid) => String(uuid || '').toLowerCase().replace(/-/g, '')
const suffix = (uuid) => norm(uuid).slice(-4)

function preference(uuid, list) {
  const n = norm(uuid)
  const index = list.findIndex((item) => norm(item) === n)
  return index < 0 ? 0 : list.length - index
}

function readVersion(payload) {
  const bytes = payload.slice(0, 16)
  const end = bytes.indexOf(0)
  return new TextDecoder('utf-8').decode(end >= 0 ? bytes.slice(0, end) : bytes).trim()
}

export class BleWebTransport {
  constructor(hooks = {}) {
    this.hooks = hooks
    this.buffer = new Uint8Array(0)
    this.pending = []
    this.generation = 0
    this.device = null
    this.writeChar = null
    this.notifyChar = null
    this.info = null
    this.magic = 0
    this.closing = false
    this.onNotify = this.onNotify.bind(this)
    this.onDisconnected = this.onDisconnected.bind(this)
  }

  log(message, level = 'info') {
    this.hooks.onLog?.(message, level)
  }

  async open() {
    if (!navigator.bluetooth) throw new Error('当前浏览器不支持 Web Bluetooth，请使用 Chrome 或 Edge')
    this.closing = false
    this.log('请在浏览器设备选择器中选择 UV-K10 Pro（BLE）')
    let device
    try {
      device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: SERVICES
      })
    } catch (err) {
      if (pickerCancelled(err)) {
        const info = new Error('已取消选择蓝牙设备，未连接设备')
        info.cancelled = true
        throw info
      }
      throw err
    }
    this.device = device
    device.addEventListener('gattserverdisconnected', this.onDisconnected)
    const server = await device.gatt.connect()
    const services = await server.getPrimaryServices()
    let best = null
    for (const service of services) {
      const chars = await service.getCharacteristics()
      const write = chars.find((c) => (c.properties.write || c.properties.writeWithoutResponse) && preference(c.uuid, WRITE_CHARS))
      const notify = chars.find((c) => (c.properties.notify || c.properties.indicate) && preference(c.uuid, NOTIFY_CHARS))
      const score = preference(service.uuid, SERVICES) * 10 + (write ? preference(write.uuid, WRITE_CHARS) : 0) +
        (notify ? preference(notify.uuid, NOTIFY_CHARS) : 0)
      if (write && notify && (!best || score > best.score)) best = { write, notify, score }
    }
    if (!best) throw new Error('未找到可写且可通知的 GATT 服务，请确认设备处于 BLE CPS 模式')
    this.writeChar = best.write
    this.notifyChar = best.notify
    this.notifyChar.addEventListener('characteristicvaluechanged', this.onNotify)
    await this.notifyChar.startNotifications()
    this.info = { name: device.name || 'UV-K10 Pro', mode: 'ble', service: best.score }
    this.log(`已连接 ${this.info.name}`)
    return this.info
  }

  onDisconnected() {
    this.log('蓝牙连接已断开', 'warn')
    this.rejectPending(new Error('设备已断开连接'))
    if (!this.closing) this.hooks.onDisconnect?.()
  }

  onNotify(event) {
    const view = event.target.value
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
    const merged = new Uint8Array(this.buffer.length + bytes.length)
    merged.set(this.buffer, 0)
    merged.set(bytes, this.buffer.length)
    this.buffer = merged
    while (this.buffer.length >= 12) {
      const parsed = P.parseFrame(this.buffer)
      if (!parsed) break
      if (parsed.error || parsed.error === 'noise') {
        this.buffer = parsed.rest && parsed.rest.length ? new Uint8Array(parsed.rest) : new Uint8Array(0)
        continue
      }
      this.buffer = new Uint8Array(parsed.rest || [])
      this.dispatch(parsed.frame)
    }
  }

  dispatch(frame) {
    const index = this.pending.findIndex((item) => item.type === frame.type)
    if (index < 0) return
    const item = this.pending.splice(index, 1)[0]
    clearTimeout(item.timer)
    item.resolve(frame)
  }

  rejectPending(error) {
    const pending = this.pending.splice(0)
    pending.forEach((item) => { clearTimeout(item.timer); item.reject(error) })
  }

  async write(bytes) {
    const chunkSize = 20
    const writeMethod = this.writeChar.writeValueWithoutResponse
      ? this.writeChar.writeValueWithoutResponse.bind(this.writeChar)
      : this.writeChar.writeValueWithResponse.bind(this.writeChar)
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const chunk = bytes.slice(offset, offset + chunkSize)
      for (let retry = 0; ; retry++) {
        try {
          const buffer = chunk.slice().buffer
          await writeMethod(buffer)
          break
        } catch (err) {
          if (retry >= 4 || !/busy|GATT_WRITE_REQUEST_BUSY/i.test(err.message || '')) throw err
          await sleep(80)
        }
      }
      if (offset + chunkSize < bytes.length) await sleep(40)
    }
  }

  async sendAndWait(frame, expectType, timeout = 8000) {
    const result = await new Promise((resolve, reject) => {
      const item = { type: expectType, resolve, reject, timer: 0 }
      item.timer = setTimeout(() => {
        const index = this.pending.indexOf(item)
        if (index >= 0) this.pending.splice(index, 1)
        reject(new Error(`等待设备响应超时（type=${expectType}）`))
      }, timeout)
      this.pending.push(item)
      this.write(frame).catch((err) => {
        const index = this.pending.indexOf(item)
        if (index >= 0) this.pending.splice(index, 1)
        clearTimeout(item.timer)
        reject(err)
      })
    })
    return result
  }

  async handshake(options = {}) {
    this.magic = Math.floor(Math.random() * 0x7FFFFFFF) >>> 0
    const utc = Math.floor(Date.now() / 1000)
    const frame = options.location
      ? P.buildLocationFrame(this.magic, utc, options.location.latitude, options.location.longitude, options.location.altitude)
      : P.buildLinkFrame(this.magic, utc)
    const response = await this.sendAndWait(frame, 701, 2500)
    this.info = Object.assign({}, this.info, { version: readVersion(response.data), magic: this.magic })
    this.log(`握手成功，版本 ${this.info.version}`)
    if (response.data[16] === 1) throw new Error('设备要求写频密码，网页模式暂不支持密码认证')
    return this.info
  }

  checkOwner(owner) {
    if (owner?.cancelled) throw new Error('操作已取消')
  }

  async read(addr, len) {
    const response = await this.sendAndWait(P.buildReadFrame(addr, len, this.magic), 708, 8000)
    const parsed = P.parseReadResponseData(response.data)
    if (parsed.addr !== addr) throw new Error(`读地址错位：期望 0x${addr.toString(16)}，实际 0x${parsed.addr.toString(16)}`)
    return parsed.data
  }

  async writeBlock(addr, data) {
    const response = await this.sendAndWait(P.buildWriteFrame(addr, data, this.magic), 710, 10000)
    const parsed = P.parseWriteResponse(response.data)
    if (parsed.addr !== addr) throw new Error(`写地址响应不匹配：0x${parsed.addr.toString(16)}`)
  }

  async readBlocks(addr, len, options = {}) {
    const out = new Uint8Array(len)
    const chunk = Math.min(options.chunk || 128, P.MAX_PAYLOAD)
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
    const chunk = Math.min(options.chunk || 128, P.MAX_PAYLOAD)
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
    await this.sendAndWait(P.buildAprsSendFrame(packet), 734, 8000)
  }

  async sendLocationSync(latitude, longitude, altitude) {
    await this.handshake({ location: { latitude, longitude, altitude } })
  }

  async reboot() {
    await this.write(P.buildRebootFrame())
  }

  async disconnect() {
    this.closing = true
    const pending = this.pending.splice(0)
    pending.forEach((item) => { clearTimeout(item.timer); item.reject(new Error('操作已结束')) })
    try {
      if (this.notifyChar) {
        this.notifyChar.removeEventListener('characteristicvaluechanged', this.onNotify)
        await this.notifyChar.stopNotifications()
      }
    } catch (e) {}
    try {
      if (this.device?.gatt?.connected) this.device.gatt.disconnect()
    } catch (e) {}
    if (this.device) {
      try { this.device.removeEventListener('gattserverdisconnected', this.onDisconnected) } catch (e) {}
    }
    this.notifyChar = null
    this.writeChar = null
    this.device = null
    this.closing = false
  }
}

export default BleWebTransport
