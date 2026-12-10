import { computed, onMounted, onUnmounted, ref } from 'vue'
import { defineStore } from 'pinia'
import { t, tl, formatTime } from '../i18n/index.js'

const MODE_KEY = 'uvk10p-transport-mode'

/** 响应式断点：长标签语言下用于把两列表格降为单列 */
export function useCompactViewport(query = '(max-width: 640px)') {
  const media = typeof window !== 'undefined' ? window.matchMedia(query) : null
  const matches = ref(media?.matches ?? false)
  const onChange = (event) => { matches.value = event.matches }
  onMounted(() => media?.addEventListener('change', onChange))
  onUnmounted(() => media?.removeEventListener('change', onChange))
  return computed(() => matches.value)
}

/** 未手动选择时按访问设备取默认值：手机用蓝牙，电脑用 USB 串口 */
export function defaultTransportMode(nav = typeof navigator !== 'undefined' ? navigator : null) {
  const ua = nav?.userAgent || ''
  const mobile = nav?.userAgentData?.mobile === true
    || /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua)
    || (/Macintosh/i.test(ua) && nav?.maxTouchPoints > 1)
  return mobile ? 'ble' : 'serial'
}

function initialMode() {
  try {
    const value = localStorage.getItem(MODE_KEY)
    // 只有明确保存过的选择才覆盖设备默认值
    if (value === 'ble' || value === 'serial') return value
  } catch (e) { /* 忽略隐私模式 */ }
  return defaultTransportMode()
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
      this.log(t('status.modeSwitched', { mode: this.mode === 'ble' ? 'Web Bluetooth' : 'Web Serial' }))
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
      const time = formatTime(Date.now())
      this.logs.push({ time, level, message: tl(message) })
      if (this.logs.length > 500) this.logs.splice(0, this.logs.length - 500)
    },
    clearLogs() { this.logs = [] }
  }
})
