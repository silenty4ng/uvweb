import { defineStore } from 'pinia'

const THEME_KEY = 'uvk10p-theme-mode'

function readSaved() {
  try {
    const value = localStorage.getItem(THEME_KEY)
    return value === 'dark' || value === 'light' ? value : null
  } catch (e) {
    return null
  }
}

function systemPrefersDark() {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch (e) {
    return false
  }
}

function apply(mode) {
  if (typeof document === 'undefined') return
  const el = document.documentElement
  const dark = mode === 'dark'
  // theme-mode-dark 为 TDesign 官方暗色 token 类，dark 为本站自定义 token 类
  el.classList.toggle('theme-mode-dark', dark)
  el.classList.toggle('dark', dark)
  el.style.colorScheme = dark ? 'dark' : 'light'
}

export const useThemeStore = defineStore('theme', {
  state: () => ({
    // 未保存过时跟随系统；用户手动切换后记住选择
    mode: readSaved() || (systemPrefersDark() ? 'dark' : 'light')
  }),
  getters: {
    isDark: (state) => state.mode === 'dark'
  },
  actions: {
    init() {
      apply(this.mode)
    },
    toggle() {
      this.setMode(this.isDark ? 'light' : 'dark')
    },
    setMode(mode) {
      this.mode = mode === 'dark' ? 'dark' : 'light'
      try { localStorage.setItem(THEME_KEY, this.mode) } catch (e) {}
      apply(this.mode)
    }
  }
})
