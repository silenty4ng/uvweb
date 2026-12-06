/**
 * 高级设置入口：默认隐藏「隐藏参数」「频段组」两个 tab，
 * 在「通信日志 → 清空」上 10 秒内连点 10 次后解锁。
 *
 * 解锁状态写入本地存储，解锁后一直可见（清缓存/删除小程序后重新锁定）。
 */
const module = { exports: {} }
const exports = module.exports

const STORAGE_KEY = 'qs_advanced_unlocked'
const SECRET_TABS = ['hide', 'bands']
const WINDOW_MS = 10000
const REQUIRED_TAPS = 10

// 只在本次运行期保留点击时间戳，不落盘，避免跨天/跨启动凑数
let taps = []

function isUnlocked() {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch (e) {
    return false
  }
}

/** 记录一次「清空日志」点击；达到条件时解锁/锁定并返回状态 */
function recordClearTap() {
  const now = Date.now()
  taps = taps.filter(t => now - t < WINDOW_MS)
  taps.push(now)
  if (taps.length < REQUIRED_TAPS) return false
  taps = []
  const locked = !isUnlocked()
  try {
    localStorage.setItem(STORAGE_KEY, locked ? '1' : '0')
  } catch (e) {
    return false
  }
  return locked ? 'unlock' : 'lock'
}

/** 未解锁时把高级 tab 从菜单里过滤掉 */
function visibleTabs(allTabs) {
  if (isUnlocked()) return allTabs
  return allTabs.filter(t => SECRET_TABS.indexOf(t.key) < 0)
}

/** 防止绕过：未解锁时这些 tab 即使被直接触发也不允许进入 */
function isTabAllowed(key) {
  return isUnlocked() || SECRET_TABS.indexOf(key) < 0
}

module.exports = {
  SECRET_TABS,
  WINDOW_MS,
  REQUIRED_TAPS,
  isUnlocked,
  recordClearTap,
  visibleTabs,
  isTabAllowed
}

export default module.exports
