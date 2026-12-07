<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import { createTransport, runOnce } from '../core/transport/index.js'
import { formatTime } from '../i18n'

const { t } = useI18n()
const store = useAppStore()
const interval = ref(30)
const running = ref(false)
const starting = ref(false)
const fix = ref(null)
const geoError = ref('')
const sendCount = ref(0)
const lastSent = ref(null)
const lastError = ref('')
let timer = 0
let watchId = null
let sending = false
/** 同步会话内保持的设备连接；为空时每次发送都临时连接 */
let transport = null
/** 会话序号：停止/重启后，旧的异步流程据此放弃收尾 */
let session = 0

/** 十进制度 → 度分秒文本（与小程序一致：秒向下取整，不做进位） */
function formatDms(value, positive, negative) {
  const v = Number(value) || 0
  const abs = Math.abs(v)
  const hemi = v < 0 ? negative : positive
  const degrees = Math.floor(abs)
  const minutes = Math.floor((abs - degrees) * 60)
  const seconds = Math.floor(((abs - degrees) * 60 - minutes) * 60)
  return `${hemi}${degrees}°${String(minutes).padStart(2, '0')}′${String(seconds).padStart(2, '0')}″`
}

function coordText(f = fix.value) {
  return f ? `${f.lat.toFixed(6)}, ${f.lon.toFixed(6)}` : ''
}

function geoErrorMessage(err) {
  const code = err && err.code
  if (code === 1) return t('location.permissionDenied')
  if (code === 2) return t('location.positionUnavailable')
  if (code === 3) return t('location.timeout')
  return t('location.failed') + ((err && err.message) || t('location.unknownError'))
}

/** 浏览器坐标 → 内部 fix；坐标系无效（0,0、越界）时返回 null */
function readFix(position) {
  const c = position && position.coords
  if (!c) return null
  const lat = Number(c.latitude)
  const lon = Number(c.longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  if (lat === 0 && lon === 0) return null
  const altitude = Number(c.altitude)
  const altitudeAccuracy = Number(c.altitudeAccuracy)
  return {
    lat,
    lon,
    // 浏览器常给 null 海拔；精度缺失时按“无海拔”展示，发送时按 0 处理
    alt: Number.isFinite(altitude) && Number.isFinite(altitudeAccuracy) && altitudeAccuracy > 0 ? altitude : null,
    acc: Number(c.accuracy) || 0,
    at: Date.now()
  }
}

function applyFix(position) {
  const next = readFix(position)
  if (!next) return false
  fix.value = next
  geoError.value = ''
  return true
}

function locate() {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true, timeout: 15000, maximumAge: 0
    })
  })
}

/** 手动/自动获取一次当前位置（quiet = 不弹 toast，仅更新页面状态） */
async function refreshPosition(quiet = true) {
  if (!navigator.geolocation) {
    geoError.value = t('location.unsupported')
    if (!quiet) MessagePlugin.error(geoError.value)
    return false
  }
  try {
    const position = await locate()
    if (!applyFix(position)) {
      geoError.value = t('location.invalidPosition')
      if (!quiet) MessagePlugin.error(geoError.value)
      return false
    }
    if (!quiet) MessagePlugin.success(t('location.gotPosition'))
    return true
  } catch (err) {
    geoError.value = geoErrorMessage(err)
    if (!quiet) MessagePlugin.error(geoError.value)
    return false
  }
}

function markSent(f) {
  sendCount.value++
  lastSent.value = {
    text: `${formatDms(f.lat, 'N', 'S')} ${formatDms(f.lon, 'E', 'W')}` + (f.alt == null ? '' : ` ${Math.round(f.alt)} m`),
    at: formatTime(Date.now())
  }
  lastError.value = ''
}

/** 发送一次定位：同步会话中复用已连接的传输，否则临时连接一次 */
async function sendFix(f) {
  if (!f) throw new Error(t('location.notFixed'))
  if (transport) {
    await transport.sendLocationSync(f.lat, f.lon, f.alt || 0)
  } else {
    await runOnce(store.mode, (transport) => transport.sendLocationSync(f.lat, f.lon, f.alt || 0), t('location.opOnce'))
  }
  markSent(f)
}

async function closeTransport() {
  const current = transport
  transport = null
  if (!current) return
  try { await current.disconnect() } catch (err) { store.log('断开设备时出错：' + err.message, 'warn') }
}

function schedule() {
  if (timer) clearInterval(timer)
  timer = window.setInterval(tick, Math.max(10, Math.min(120, Number(interval.value) || 30)) * 1000)
}

async function tick() {
  if (!running.value) return
  if (!fix.value) {
    lastError.value = t('location.waitGps')
    return
  }
  // 上一次发送还没结束（蓝牙/串口可能很慢）时跳过本次，避免并发写入
  if (sending) return
  sending = true
  try {
    await sendFix(fix.value)
  } catch (err) {
    lastError.value = err.message
    // 连接掉了就结束同步，避免每个周期都报同样的错（断开回调已处理过时不再重复提示）
    if (running.value && transport && /断开|尚未打开/.test(err.message)) {
      stop(true)
      MessagePlugin.error(t('location.disconnected'))
    }
  } finally {
    sending = false
  }
}

async function sendOnce() {
  try {
    if (!fix.value && !(await refreshPosition(true))) {
      return MessagePlugin.warning(geoError.value || t('location.notFixed'))
    }
    await sendFix(fix.value)
    MessagePlugin.success(t('location.sent'))
  } catch (err) {
    lastError.value = err.message
    MessagePlugin.error(err.message)
  }
}

async function start() {
  if (!navigator.geolocation) return MessagePlugin.error(t('location.unsupported'))
  if (running.value || starting.value) return
  starting.value = true
  lastError.value = ''
  const current = ++session
  try {
    // 浏览器要求 requestPort / requestDevice 必须由点击手势触发，
    // 所以先建立连接（同步期间保持），再去取定位，避免定时发送时被拒绝。
    const next = createTransport(store.mode, {
      onLog: (message, level) => store.log(message, level),
      onProgress: (progress) => store.setProgress(progress),
      onDisconnect: () => {
        if (current !== session || !running.value) return
        stop(true)
        lastError.value = t('location.disconnectedSync')
        MessagePlugin.error(t('location.disconnected'))
      }
    })
    store.startOperation(t('location.opSync'))
    transport = next
    try {
      await next.open()
      if (current !== session) return
      await next.handshake()
    } finally {
      store.endOperation()
    }
    // 连接期间用户已点了停止：停止流程已断开连接，直接结束
    if (current !== session) return

    if (!fix.value) await refreshPosition(true)
    if (current !== session) return
    if (!fix.value) {
      MessagePlugin.warning(geoError.value || t('location.notFixedStart'))
      stop(true)
      return
    }

    running.value = true
    try {
      // 启动后先立即发送一次，之后按间隔复用同一连接发送
      await sendFix(fix.value)
    } catch (err) {
      if (current !== session) return
      lastError.value = err.message
      stop(true)
      MessagePlugin.error(t('location.firstSendFailed') + err.message)
      return
    }
    if (current !== session) return
    watchId = navigator.geolocation.watchPosition(
      (position) => applyFix(position),
      (err) => { geoError.value = geoErrorMessage(err) },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    )
    schedule()
    MessagePlugin.success(t('location.started', { n: Math.max(10, Math.min(120, Number(interval.value) || 30)) }))
  } catch (err) {
    if (current !== session) return
    lastError.value = err.message
    MessagePlugin.error(err.message)
    stop(true)
  } finally {
    starting.value = false
  }
}

function stop(quiet = false) {
  session++
  running.value = false
  if (watchId !== null) navigator.geolocation.clearWatch(watchId)
  if (timer) clearInterval(timer)
  watchId = null
  timer = 0
  closeTransport()
  if (!quiet) MessagePlugin.info(t('location.stopped'))
}

async function copyCoords() {
  if (!fix.value) return MessagePlugin.warning(t('location.notFixedSend'))
  try {
    await navigator.clipboard.writeText(coordText())
    MessagePlugin.success(t('location.copied'))
  } catch (e) { MessagePlugin.error(t('common.copyFail') + e.message) }
}

// 运行中修改间隔立即生效，不必重启
watch(interval, () => { if (running.value) schedule() })

onMounted(() => { refreshPosition(true) })
onUnmounted(() => stop(true))
</script>

<template>
  <div class="page-grid cols-2">
    <div class="page-grid">
      <t-card :title="$t('location.title')">
        <template #actions><TransportSwitch /></template>
        <div class="row">
          <t-tag :theme="running ? 'success' : 'default'" variant="light">{{ running ? $t('location.statusRunning') : $t('location.statusStopped') }}</t-tag>
          <t-tag :theme="fix ? 'success' : 'warning'" variant="light">{{ fix ? $t('location.statusValid') : $t('location.statusPending') }}</t-tag>
        </div>
        <div class="form-grid" style="margin-top:14px">
          <div><label class="field-label">{{ $t('location.interval') }}</label><input v-model.number="interval" class="input" type="number" min="10" max="120" /></div>
          <div><label class="field-label">{{ $t('location.sentCount', { n: sendCount }) }}</label><div class="derived mono">{{ sendCount }}</div></div>
        </div>
        <div class="row" style="margin-top:16px">
          <t-button theme="primary" @click="sendOnce">{{ $t('location.sendOnce') }}</t-button>
          <t-button v-if="!running" theme="primary" :disabled="starting" :loading="starting" @click="start">{{ $t('location.start') }}</t-button>
          <t-button v-else theme="danger" @click="stop(false)">{{ $t('location.stop') }}</t-button>
        </div>
        <div class="status-lines">
          <p><span>{{ $t('location.lastSent') }}</span><strong class="mono">{{ lastSent ? `${lastSent.at} · ${lastSent.text}` : '-' }}</strong></p>
          <p><span>{{ $t('location.lastError') }}</span><strong :class="{ err: lastError }">{{ lastError || $t('location.none') }}</strong></p>
        </div>
        <p class="tips">{{ $t('location.tip') }}</p>
      </t-card>
    </div>

    <t-card :title="$t('location.positionTitle')">
      <template #actions>
        <div class="row">
          <t-button size="small" variant="outline" @click="refreshPosition(false)">{{ $t('location.getPosition') }}</t-button>
          <t-button size="small" variant="text" @click="copyCoords">{{ $t('location.copyCoords') }}</t-button>
        </div>
      </template>
      <div v-if="!fix" class="muted locate-empty">{{ $t('location.empty') }}</div>
      <div v-else class="loc-grid">
        <div>
          <label class="field-label">{{ $t('location.lat') }}</label>
          <div class="loc-value mono">{{ fix.lat.toFixed(6) }}</div>
          <div class="loc-dms mono">{{ formatDms(fix.lat, 'N', 'S') }}</div>
        </div>
        <div>
          <label class="field-label">{{ $t('location.lng') }}</label>
          <div class="loc-value mono">{{ fix.lon.toFixed(6) }}</div>
          <div class="loc-dms mono">{{ formatDms(fix.lon, 'E', 'W') }}</div>
        </div>
        <div>
          <label class="field-label">{{ $t('location.altitude') }}</label>
          <div class="loc-value mono">{{ fix.alt == null ? '—' : Math.round(fix.alt) + ' m' }}</div>
        </div>
        <div>
          <label class="field-label">{{ $t('location.accuracy') }}</label>
          <div class="loc-value mono">{{ fix.acc ? Math.round(fix.acc) + ' m' : '—' }}</div>
        </div>
        <div>
          <label class="field-label">{{ $t('location.updatedAt') }}</label>
          <div class="loc-value mono">{{ formatTime(fix.at) }}</div>
        </div>
      </div>
      <p v-if="geoError" class="loc-error">{{ geoError }}</p>
      <p class="tips">{{ $t('location.tip2') }}</p>
    </t-card>
  </div>
</template>

<style scoped>
.status-lines { margin-top: 16px; display: grid; gap: 8px; font-size: 12.5px; }
.status-lines p { margin: 0; display: flex; gap: 12px; align-items: baseline; }
.status-lines span { width: 68px; flex: none; color: var(--uv-muted); }
.status-lines strong { font-weight: 500; color: var(--uv-text); word-break: break-all; }
.status-lines strong.err { color: #b42318; }
.locate-empty { padding: 18px 0; }
.loc-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 14px;
}
.loc-value { font-size: 15px; font-weight: 600; color: var(--uv-ink); letter-spacing: -.01em; }
.loc-dms { margin-top: 2px; font-size: 11.5px; color: var(--uv-muted); }
.loc-error {
  margin-top: 12px; padding: 10px 12px; border-radius: 10px;
  background: #fef2f2; color: #b42318; font-size: 12.5px;
}
</style>
