import { defineStore } from 'pinia'

const MODE_KEY = 'uvk10p-transport-mode'

function initialMode() {
  try {
    const value = localStorage.getItem(MODE_KEY)
    // 未保存过时默认 USB 串口；只有明确选过蓝牙才用 BLE
    return value === 'ble' ? 'ble' : 'serial'
  } catch (e) {
    return 'serial'
  }
}

export const useAppStore = defineStore('app', {
  state: () => ({
    mode: initialMode(),
    operation: { active: false, label: '', progress: 0 },
    logs: []
  }),
  getters: {
    isSerial: (state) => state.mode === 'serial'
  },
  actions: {
    setMode(mode) {
      this.mode = mode === 'serial' ? 'serial' : 'ble'
      try { localStorage.setItem(MODE_KEY, this.mode) } catch (e) {}
      this.log(`传输模式已切换为 ${this.mode === 'ble' ? 'Web Bluetooth' : 'Web Serial'}`)
    },
    startOperation(label) {
      this.operation = { active: true, label, progress: 0 }
    },
    setProgress(progress) {
      this.operation.progress = Math.max(0, Math.min(100, Math.round(progress || 0)))
    },
    endOperation() {
      this.operation = { active: false, label: '', progress: 0 }
    },
    log(message, level = 'info') {
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      this.logs.push({ time, level, message })
      if (this.logs.length > 500) this.logs.splice(0, this.logs.length - 500)
    },
    clearLogs() { this.logs = [] }
  }
})
