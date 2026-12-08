/**
 * 中文源文案 → 各语言翻译逻辑。
 *
 * core/ 模块保留中文原文（与官方 CPS 术语一致，单测亦依赖这些文案），
 * 由 tl() 在展示层按当前语言翻译：
 *  - 精确匹配：各语言包导出的 sourceLabels
 *  - 正则替换：各语言包导出的 sourcePatterns（英文规则在 en.js，顺序为基准）
 */

import { sourceLabels as enLabels, sourcePatterns as enPatterns } from './en.js'
import { sourceLabels as zhTWLabels, sourcePatterns as zhTWPatterns } from './zh-TW.js'
import { sourceLabels as jaJPLabels, sourcePatterns as jaJPPatterns } from './ja-JP.js'
import { sourceLabels as koKRLabels, sourcePatterns as koKRPatterns } from './ko-KR.js'
import { sourceLabels as ruRULabels, sourcePatterns as ruRUPatterns } from './ru-RU.js'
import { sourceLabels as itITLabels, sourcePatterns as itITPatterns } from './it-IT.js'
import { sourceLabels as arKWLabels, sourcePatterns as arKWPatterns } from './ar-KW.js'

// 兼容旧调用方
export { enLabels as LABELS, enPatterns as PATTERNS }

function patternTos(list) {
  return list.map((item) => (item && typeof item === 'object' ? item.to : item))
}

export const LOCALE_SOURCE = {
  en: { labels: enLabels, patterns: patternTos(enPatterns) },
  'zh-TW': { labels: zhTWLabels, patterns: patternTos(zhTWPatterns) },
  'ja-JP': { labels: jaJPLabels, patterns: patternTos(jaJPPatterns) },
  'ko-KR': { labels: koKRLabels, patterns: patternTos(koKRPatterns) },
  'ru-RU': { labels: ruRULabels, patterns: patternTos(ruRUPatterns) },
  'it-IT': { labels: itITLabels, patterns: patternTos(itITPatterns) },
  'ar-KW': { labels: arKWLabels, patterns: patternTos(arKWPatterns) }
}

/** 是否包含中文（用于判断是否还需要翻译） */
export function hasChinese(text) {
  return /[\u4e00-\u9fff]/.test(String(text == null ? '' : text))
}

/**
 * 翻译中文源文案：按目标语言精确匹配，再尝试最具体的正则规则。
 * 中文原样返回；目标语言未收录时回退英文；兼容旧布尔参数 isEn。
 */
export function translateSource(text, targetLocale) {
  const s = String(text == null ? '' : text)
  if (!s) return s
  const loc = targetLocale === true ? 'en' : targetLocale === false ? 'zh-CN' : targetLocale
  if (!loc || loc === 'zh-CN') return s
  const en = LOCALE_SOURCE.en
  const source = LOCALE_SOURCE[loc] || en
  if (Object.prototype.hasOwnProperty.call(source.labels, s)) return source.labels[s]
  let best = null
  for (let i = 0; i < enPatterns.length; i++) {
    const m = s.match(enPatterns[i].re)
    if (m && (!best || m[0].length > best.m[0].length)) best = { i, m }
  }
  if (best) {
    const to = source.patterns[best.i] || en.patterns[best.i]
    return s.replace(enPatterns[best.i].re, to)
  }
  if (source !== en && Object.prototype.hasOwnProperty.call(en.labels, s)) return en.labels[s]
  return s
}
