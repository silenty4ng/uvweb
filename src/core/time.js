/**
 * 统一时间格式化
 *  - clock   HH:MM:SS              日志时间戳
 *  - short   M-DD HH:MM            缓存/同步时间展示
 *  - message MM-DD HH:MM:SS        消息时间
 *  - full    YYYY-MM-DD HH:MM:SS   备份/完整时间
 */
const module = { exports: {} }
const exports = module.exports

function pad2(n) { return (n < 10 ? '0' : '') + n }

function clock(ts) {
  if (ts === 0) return ''
  const d = new Date(ts == null ? Date.now() : ts)
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
}

function short(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

function message(ts) {
  if (ts === 0) return ''
  const d = new Date(ts == null ? Date.now() : ts)
  return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + clock(ts)
}

function full(ts) {
  if (ts === 0) return ''
  const d = new Date(ts == null ? Date.now() : ts)
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + clock(ts)
}

module.exports = { pad2, clock, short, message, full }

export default module.exports
