/** 外部 API 直连（服务端已开放跨域，无需本地代理）。 */

const RELAY_BASE = 'https://rr.vicicode.cn/api/v1'
const SHARE_BASE = 'https://api.vicicode.cn/procps/'

async function requestText(url, options = {}) {
  // 分享码是刚生成的短码，任何一层缓存（含浏览器负缓存）都会让读取失败，统一不走缓存
  const response = await fetch(url, { cache: 'no-store', ...options })
  const text = await response.text()
  if (!response.ok) {
    let message = ''
    try { message = JSON.parse(text).error || JSON.parse(text).message || '' } catch (e) {}
    throw new Error(message ? `HTTP ${response.status}：${message}` : `HTTP ${response.status}`)
  }
  return text
}

function parseJson(text) {
  if (!text) return null
  try { return JSON.parse(text) } catch (e) { throw new Error('接口返回内容不是 JSON：' + text.slice(0, 80)) }
}

export async function fetchRegions() {
  const body = parseJson(await requestText(`${RELAY_BASE}/regions`))
  if (body?.ok === false) throw new Error(body.error || body.message || '地区接口请求失败')
  const data = body && Object.prototype.hasOwnProperty.call(body, 'data') ? body.data : body
  return data?.provinces || data || []
}

export async function fetchRelayPage(query = {}, page = 1) {
  const params = new URLSearchParams()
  Object.keys(query).forEach((key) => {
    if (query[key] !== '' && query[key] != null) params.set(key, String(query[key]))
  })
  params.set('limit', '50')
  params.set('page', String(page))
  const text = await requestText(`${RELAY_BASE}/repeaters?${params.toString()}`)
  const body = parseJson(text)
  if (body?.ok === false) throw new Error(body.error || body.message || '接口请求失败')
  return body && Object.prototype.hasOwnProperty.call(body, 'data') ? body.data : body
}

export async function fetchAllRelays(query) {
  const first = await fetchRelayPage(query, 1)
  const items = Array.from((first && first.items) || [])
  const seen = new Set(items.map((item) => item.id))
  const pages = Math.max(1, Number(first?.pages) || 1)
  for (let page = 2; page <= pages; page++) {
    const data = await fetchRelayPage(query, page)
    ;((data && data.items) || []).forEach((item) => {
      if (seen.has(item.id)) return
      seen.add(item.id)
      items.push(item)
    })
  }
  return items
}

export async function publishShare(info) {
  const text = String(info || '')
  if (!text) throw new Error('没有可上传的分享数据')
  const raw = await requestText(SHARE_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'info=' + encodeURIComponent(text)
  })
  const pending = raw.match(/"trace_id"\s*:\s*"([^"]+)"?/)
  if (pending) return { pending: true, traceId: pending[1] }
  const match = raw.match(/"id"\s*:\s*"?([0-9]+)"?/)
  if (!match) throw new Error('服务器未返回分享码：' + raw.slice(0, 80))
  return { code: match[1] }
}

export async function checkShareReview(traceId) {
  // 带时间戳避开浏览器/CDN 对同一 URL 的负缓存（审核结果会变，必须每次新鲜）
  const raw = await requestText(`${SHARE_BASE}?check=${encodeURIComponent(traceId)}&_=${Date.now()}`)
  const status = raw.match(/"status"\s*:\s*"(\w+)"/)
  const id = raw.match(/"id"\s*:\s*"?([0-9]+)"?/)
  if (status?.[1] === 'pass' && id) return { status: 'pass', code: id[1] }
  if (status?.[1] === 'reject') throw new Error('图片未通过审核')
  return { status: 'pending' }
}

export async function fetchShare(code) {
  const id = String(code || '').replace(/[^0-9]/g, '')
  if (!/^\d{6,20}$/.test(id)) throw new Error('分享码应为 6–20 位数字')
  // 分享码刚生成时可能被 CDN/浏览器缓存住旧内容，加时间戳确保取到最新
  const raw = (await requestText(`${SHARE_BASE}?id=${encodeURIComponent(id)}&_=${Date.now()}`)).trim()
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error('分享码不存在或已失效')
  return raw
}
