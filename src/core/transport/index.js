/** 统一传输入口：所有设备操作都通过 runOnce 选择设备、握手、执行、断开。 */
import { useAppStore } from '../../stores/index.js'
import BleWebTransport from './ble-web.js'
import SerialWebTransport from './serial-web.js'
import MockTransport from './mock.js'

export { BleWebTransport, SerialWebTransport, MockTransport }

export function resolveMode(mode) {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('mock') === '1') return 'mock'
  return mode === 'serial' ? 'serial' : 'ble'
}

export function createTransport(mode, hooks = {}) {
  const actual = resolveMode(mode)
  if (actual === 'serial') return new SerialWebTransport(hooks)
  if (actual === 'mock') return new MockTransport(hooks)
  return new BleWebTransport(hooks)
}

/**
 * 功能支持矩阵：Web Bluetooth 与 USB 串口都实现了 APRS 消息发送和定位同步
 * （串口分别走 733/734 报文与带定位的 700 握手）。
 */
export function supports() {
  return true
}

export function cancelToken() { return { cancelled: false } }
export function cancel(token) { if (token) token.cancelled = true }

export async function runOnce(mode, action, label = '设备操作', options = {}) {
  const app = useAppStore()
  const actual = resolveMode(mode)
  const transport = createTransport(actual, {
    onLog: (message, level) => app.log(message, level),
    onProgress: (progress) => app.setProgress(progress)
  })
  app.startOperation(label)
  app.log(`开始：${label}`)
  try {
    await transport.open()
    // 固件升级时设备处于 bootloader，不响应常规 700 握手，直接进入升级流程
    const info = options.skipHandshake ? { mode: actual } : await transport.handshake(options.handshake)
    const result = await action(transport, info)
    app.log(`${label}完成`, 'ok')
    return result
  } catch (err) {
    // 用户取消设备选择不算失败，日志降级为警告
    app.log(`${label}${err.cancelled ? '已取消' : '失败'}：${err.message}`, err.cancelled ? 'warn' : 'error')
    throw err
  } finally {
    try { await transport.disconnect() } catch (e) { app.log(`断开设备时出错：${e.message}`, 'warn') }
    app.endOperation()
  }
}

export async function detectDevice(mode) {
  return runOnce(mode, async (transport, info) => info, '检测设备')
}
