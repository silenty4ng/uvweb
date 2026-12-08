import { computed } from 'vue'
import { createI18n } from 'vue-i18n'
import zhCN from './zh-CN.js'
import en from './en.js'
import { translateSource } from './labels.js'
import tdesignZhCN from 'tdesign-vue-next/es/locale/zh_CN.mjs'
import tdesignEnUS from 'tdesign-vue-next/es/locale/en_US.mjs'

export const LOCALE_KEY = 'uvk10p-locale'
export const LOCALES = [
  { value: 'zh-CN', label: '中文' },
  { value: 'en', label: 'English' }
]

function detectLocale() {
  try {
    const saved = localStorage.getItem(LOCALE_KEY)
    if (saved === 'zh-CN' || saved === 'en') return saved
  } catch (e) { /* 忽略隐私模式 */ }
  const lang = (navigator && navigator.language || '').toLowerCase()
  return lang.indexOf('zh') === 0 ? 'zh-CN' : 'en'
}

export const i18n = createI18n({
  legacy: false,
  locale: detectLocale(),
  fallbackLocale: 'zh-CN',
  messages: {
    'zh-CN': zhCN,
    en
  }
})

/** 当前语言（响应式） */
export const locale = computed(() => i18n.global.locale.value)

/** 是否英文模式 */
export const isEn = computed(() => i18n.global.locale.value === 'en')

/** 全局翻译函数（key 见 zh-CN.js / en.js） */
export const t = i18n.global.t

/**
 * 翻译中文源文案（core 模块的选项标签、错误消息、传输日志等）。
 * 中文模式原样返回；英文模式先精确匹配，再按正则规则替换。
 * 内部读取响应式 locale，模板中调用可随语言切换自动刷新。
 */
export function tl(text) {
  return translateSource(text, isEn.value)
}

/** 切换语言并持久化 */
export function setLocale(value) {
  if (value !== 'zh-CN' && value !== 'en') return
  i18n.global.locale.value = value
  try { localStorage.setItem(LOCALE_KEY, value) } catch (e) { /* 忽略 */ }
  if (typeof document !== 'undefined') document.documentElement.lang = value === 'en' ? 'en' : 'zh-CN'
}

/** 本地化日期时间（连接记录等） */
export function formatDateTime(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleString(isEn.value ? 'en-US' : 'zh-CN', { hour12: false })
}

/** 本地化时间（HH:mm:ss） */
export function formatTime(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString(isEn.value ? 'en-US' : 'zh-CN', { hour12: false })
}

/** TDesign 组件库语言包（在 App.vue 中传给 t-config-provider） */
export const tdesignLocale = computed(() => (isEn.value ? tdesignEnUS : tdesignZhCN))

export default i18n
