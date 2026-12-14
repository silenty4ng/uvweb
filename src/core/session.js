/**
 * 本地会话缓存：只持久化配置数据，不持久化任何设备或连接状态。
 * 布局版本沿用小程序 session.js，避免旧结构被新解码器误读。
 */
const STORAGE_KEY = 'uvk10p-session-v1'
export const LAYOUT_VERSION = 'uvk10p-999x64-v1'

/** 文本字符编码方案默认值：APRS 两个字段与预设短信默认 ASCII */
export const DEFAULT_TEXT_ENCODINGS = {
  aprsText: 'ascii',
  aprsAutoReplyText: 'ascii',
  preMsg: 'ascii'
}

function defaultSession() {
  return {
    layoutVersion: LAYOUT_VERSION,
    channels: [],
    channelRaw: null,
    vfoRaw: null,
    settings: null,
    fm: null,
    logo: null,
    textEncodings: Object.assign({}, DEFAULT_TEXT_ENCODINGS),
    syncedAt: { channels: 0, settings: 0, vfo: 0, fm: 0 },
    lastWriteAt: { channels: 0, settings: 0, vfo: 0, fm: 0 }
  }
}

function toBytes(value) {
  if (value == null) return null
  if (value instanceof Uint8Array) return value
  if (Array.isArray(value)) return Uint8Array.from(value)
  return null
}

function toBase64(bytes) {
  let text = ''
  const size = 0x8000
  for (let i = 0; i < bytes.length; i += size) {
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + size))
  }
  return btoa(text)
}

function fromBase64(text) {
  const raw = atob(String(text || ''))
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function packBytes(value) {
  const bytes = toBytes(value)
  return bytes ? toBase64(bytes) : value
}

function unpackBytes(value) {
  return typeof value === 'string' && /^[A-Za-z0-9+/=]*$/.test(value) ? fromBase64(value) : value
}

function pack(source) {
  const s = JSON.parse(JSON.stringify(source, (key, value) => {
    const bytes = toBytes(value)
    if (bytes && (['records', 'flags', 'raw', 'scanRaw', 'smsRaw', 'bits', 'data'].includes(key) || value instanceof Uint8Array)) {
      return '__bytes__' + toBase64(bytes)
    }
    return value
  }))
  return s
}

function unpack(raw) {
  if (!raw || raw.layoutVersion !== LAYOUT_VERSION) return defaultSession()
  const revive = (value) => {
    if (Array.isArray(value)) return value.map(revive)
    if (value && typeof value === 'object') {
      const out = {}
      Object.keys(value).forEach((key) => { out[key] = revive(value[key]) })
      return out
    }
    if (typeof value === 'string' && value.startsWith('__bytes__')) return fromBase64(value.slice(9))
    return value
  }
  const base = defaultSession()
  return Object.assign(base, revive(raw), {
    textEncodings: Object.assign({}, DEFAULT_TEXT_ENCODINGS, raw.textEncodings || {}),
    syncedAt: Object.assign(base.syncedAt, raw.syncedAt || {}),
    lastWriteAt: Object.assign(base.lastWriteAt, raw.lastWriteAt || {})
  })
}

let session = null

function read() {
  if (session) return session
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    session = raw ? unpack(JSON.parse(raw)) : defaultSession()
  } catch (e) {
    console.error('[session] 读取本地配置失败', e)
    session = defaultSession()
  }
  return session
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pack(session)))
  } catch (e) {
    console.error('[session] 保存本地配置失败', e)
  }
}

export function getSession() { return read() }

export function set(patch) {
  const current = read()
  Object.assign(current, patch || {})
  save()
  return current
}

export function clear() {
  session = defaultSession()
  try { localStorage.removeItem(STORAGE_KEY) } catch (e) {}
  return session
}

export function markSynced(key) {
  const s = read()
  s.syncedAt[key] = Date.now()
  save()
}

export function markWritten(key) {
  const s = read()
  s.lastWriteAt[key] = Date.now()
  save()
}

export { packBytes, unpackBytes, toBase64, fromBase64 }
