import { computed } from 'vue'
import { createI18n } from 'vue-i18n'
import zhCN from './zh-CN.js'
import zhTW from './zh-TW.js'
import en from './en.js'
import jaJP from './ja-JP.js'
import koKR from './ko-KR.js'
import ruRU from './ru-RU.js'
import itIT from './it-IT.js'
import arKW from './ar-KW.js'
import { translateSource } from './labels.js'
import tdesignZhCN from 'tdesign-vue-next/es/locale/zh_CN.mjs'
import tdesignZhTW from 'tdesign-vue-next/es/locale/zh_TW.mjs'
import tdesignEnUS from 'tdesign-vue-next/es/locale/en_US.mjs'
import tdesignJaJP from 'tdesign-vue-next/es/locale/ja_JP.mjs'
import tdesignKoKR from 'tdesign-vue-next/es/locale/ko_KR.mjs'
import tdesignRuRU from 'tdesign-vue-next/es/locale/ru_RU.mjs'
import tdesignItIT from 'tdesign-vue-next/es/locale/it_IT.mjs'
import tdesignArKW from 'tdesign-vue-next/es/locale/ar_KW.mjs'

export const LOCALE_KEY = 'uvk10p-locale'
export const LOCALES = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'en', label: 'English' },
  { value: 'ja-JP', label: '日本語' },
  { value: 'ko-KR', label: '한국어' },
  { value: 'ru-RU', label: 'Русский' },
  { value: 'it-IT', label: 'Italiano' },
  { value: 'ar-KW', label: 'العربية' }
]

const MESSAGES = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  en,
  'ja-JP': jaJP,
  'ko-KR': koKR,
  'ru-RU': ruRU,
  'it-IT': itIT,
  'ar-KW': arKW
}

/** 与 LOCALES 一一对应的 TDesign 组件库语言包 */
const TDESIGN_LOCALES = {
  'zh-CN': tdesignZhCN,
  'zh-TW': tdesignZhTW,
  en: tdesignEnUS,
  'ja-JP': tdesignJaJP,
  'ko-KR': tdesignKoKR,
  'ru-RU': tdesignRuRU,
  'it-IT': tdesignItIT,
  'ar-KW': tdesignArKW
}

const LOCALE_BY_LOWER = new Map(LOCALES.map((item) => [item.value.toLowerCase(), item.value]))
const BASE_LOCALE = {
  zh: 'zh-CN', en: 'en', ja: 'ja-JP', ko: 'ko-KR', ru: 'ru-RU', it: 'it-IT', ar: 'ar-KW'
}

/** 把浏览器语言标识归一化为本页支持的语言代码 */
export function normalizeLocale(value) {
  if (!value) return ''
  const lower = String(value).trim().replace(/_/g, '-').toLowerCase()
  if (LOCALE_BY_LOWER.has(lower)) return LOCALE_BY_LOWER.get(lower)
  if (lower === 'zh-hk' || lower === 'zh-mo') return 'zh-TW'
  return BASE_LOCALE[lower.split('-')[0]] || ''
}

function detectLocale() {
  try {
    const saved = normalizeLocale(localStorage.getItem(LOCALE_KEY))
    if (saved) return saved
  } catch (e) { /* 忽略隐私模式 */ }
  const nav = typeof navigator !== 'undefined' ? navigator : {}
  for (const lang of nav.languages || []) {
    const normalized = normalizeLocale(lang)
    if (normalized) return normalized
  }
  return normalizeLocale(nav.language) || 'zh-CN'
}

export const i18n = createI18n({
  legacy: false,
  locale: detectLocale(),
  fallbackLocale: 'zh-CN',
  messages: MESSAGES
})

/** 当前语言（响应式） */
export const locale = computed(() => i18n.global.locale.value)

/** 是否英文模式 */
export const isEn = computed(() => locale.value === 'en')

/** 全局翻译函数（key 见 zh-CN.js / en.js 等语言包） */
export const t = i18n.global.t

/**
 * 翻译中文源文案（core 模块的选项标签、错误消息、传输日志等）。
 * 中文原样返回；其他语言按 locale 精确匹配，再按正则规则替换。
 * 内部读取响应式 locale，模板中调用可随语言切换自动刷新。
 */
export function tl(text) {
  return translateSource(text, locale.value)
}

/** 切换语言并持久化；阿拉伯语同时切换文档方向 */
export function setLocale(value) {
  const normalized = normalizeLocale(value)
  if (!normalized) return
  i18n.global.locale.value = normalized
  try { localStorage.setItem(LOCALE_KEY, normalized) } catch (e) { /* 忽略 */ }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = normalized
    document.documentElement.dir = normalized === 'ar-KW' ? 'rtl' : 'ltr'
  }
}

/** 本地化日期时间（连接记录等） */
export function formatDateTime(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleString(locale.value, { hour12: false })
}

/** 本地化时间（HH:mm:ss） */
export function formatTime(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString(locale.value, { hour12: false })
}

/** TDesign 组件库语言包（在 App.vue 中传给 t-config-provider） */
export const tdesignLocale = computed(() => TDESIGN_LOCALES[locale.value] || tdesignEnUS)

export default i18n
