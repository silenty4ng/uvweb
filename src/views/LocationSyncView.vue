<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import { createTransport, runOnce } from '../core/transport/index.js'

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
  if (code === 1) return '定位权限被拒绝，请在浏览器地址栏的站点设置中允许位置权限'
  if (code === 2) return '无法获取位置（可能没有 GPS 或系统定位已关闭）'
  if (code === 3) return '定位超时，请到开阔处或稍后重试'
  return '定位失败：' + ((err && err.message) || '未知错误')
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
    geoError.value = '当前浏览器不支持定位'
    if (!quiet) MessagePlugin.error(geoError.value)
    return false
  }
  try {
    const position = await locate()
    if (!applyFix(position)) {
      geoError.value = '定位结果无效（坐标为 0,0 或超出范围）'
      if (!quiet) MessagePlugin.error(geoError.value)
      return false
    }
    if (!quiet) MessagePlugin.success('已获取当前位置')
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
    at: new Date().toLocaleTimeString('zh-CN', { hour12: false })
  }
  lastError.value = ''
}

/** 发送一次定位：同步会话中复用已连接的传输，否则临时连接一次 */
async function sendFix(f) {
  if (!f) throw new Error('尚未获取有效定位')
  if (transport) {
    await transport.sendLocationSync(f.lat, f.lon, f.alt || 0)
  } else {
    await runOnce(store.mode, (t) => t.sendLocationSync(f.lat, f.lon, f.alt || 0), '同步位置')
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
    lastError.value = '尚未获取有效定位，请等待 GPS 更新'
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
      MessagePlugin.error('设备连接已断开，定位同步已停止')
    }
  } finally {
    sending = false
  }
}

async function sendOnce() {
  try {
    if (!fix.value && !(await refreshPosition(true))) {
      return MessagePlugin.warning(geoError.value || '尚未获取有效定位')
    }
    await sendFix(fix.value)
    MessagePlugin.success('位置已发送')
  } catch (err) {
    lastError.value = err.message
    MessagePlugin.error(err.message)
  }
}

async function start() {
  if (!navigator.geolocation) return MessagePlugin.error('当前浏览器不支持定位')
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
        lastError.value = '设备连接已断开，同步已停止'
        MessagePlugin.error('设备连接已断开，定位同步已停止')
      }
    })
    store.startOperation('定位同步')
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
      MessagePlugin.warning(geoError.value || '尚未获取有效定位，无法启动同步')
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
      MessagePlugin.error(`首次发送失败：${err.message}`)
      return
    }
    if (current !== session) return
    watchId = navigator.geolocation.watchPosition(
      (position) => applyFix(position),
      (err) => { geoError.value = geoErrorMessage(err) },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    )
    schedule()
    MessagePlugin.success(`定位同步已启动，每 ${Math.max(10, Math.min(120, Number(interval.value) || 30))} 秒发送一次`)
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
  if (!quiet) MessagePlugin.info('定位同步已停止')
}

async function copyCoords() {
  if (!fix.value) return MessagePlugin.warning('尚未获取定位')
  try {
    await navigator.clipboard.writeText(coordText())
    MessagePlugin.success('坐标已复制')
  } catch (e) { MessagePlugin.error('复制失败：' + e.message) }
}

// 运行中修改间隔立即生效，不必重启
watch(interval, () => { if (running.value) schedule() })

onMounted(() => { refreshPosition(true) })
onUnmounted(() => stop(true))
</script>

<template>
  <div class="page-grid cols-2">
    <div class="page-grid">
      <t-card title="定位同步">
        <template #actions><TransportSwitch /></template>
        <div class="row">
          <t-tag :theme="running ? 'success' : 'default'" variant="light">{{ running ? '同步中' : '已停止' }}</t-tag>
          <t-tag :theme="fix ? 'success' : 'warning'" variant="light">{{ fix ? '定位有效' : '待获取' }}</t-tag>
        </div>
        <div class="form-grid" style="margin-top:14px">
          <div><label class="field-label">定时发送间隔（秒，10–120）</label><input v-model.number="interval" class="input" type="number" min="10" max="120" /></div>
          <div><label class="field-label">已发送</label><div class="derived mono">{{ sendCount }} 次</div></div>
        </div>
        <div class="row" style="margin-top:16px">
          <t-button theme="primary" @click="sendOnce">立即发送一次</t-button>
          <t-button v-if="!running" theme="primary" :disabled="starting" :loading="starting" @click="start">启动同步</t-button>
          <t-button v-else theme="danger" @click="stop(false)">停止同步</t-button>
        </div>
        <div class="status-lines">
          <p><span>最近发送</span><strong class="mono">{{ lastSent ? `${lastSent.at} · ${lastSent.text}` : '-' }}</strong></p>
          <p><span>最近错误</span><strong :class="{ err: lastError }">{{ lastError || '无' }}</strong></p>
        </div>
        <p class="tips">蓝牙与 USB 串口都支持。启动同步时连接一次设备并在同步期间保持，停止后自动断开；「立即发送一次」每次重新选择设备。</p>
      </t-card>
    </div>

    <t-card title="当前定位">
      <template #actions>
        <div class="row">
          <t-button size="small" variant="outline" @click="refreshPosition(false)">获取当前位置</t-button>
          <t-button size="small" variant="text" @click="copyCoords">复制坐标</t-button>
        </div>
      </template>
      <div v-if="!fix" class="muted locate-empty">尚未获取定位。允许浏览器位置授权后，这里会显示坐标、海拔和精度。</div>
      <div v-else class="loc-grid">
        <div>
          <label class="field-label">纬度</label>
          <div class="loc-value mono">{{ fix.lat.toFixed(6) }}</div>
          <div class="loc-dms mono">{{ formatDms(fix.lat, 'N', 'S') }}</div>
        </div>
        <div>
          <label class="field-label">经度</label>
          <div class="loc-value mono">{{ fix.lon.toFixed(6) }}</div>
          <div class="loc-dms mono">{{ formatDms(fix.lon, 'E', 'W') }}</div>
        </div>
        <div>
          <label class="field-label">海拔</label>
          <div class="loc-value mono">{{ fix.alt == null ? '—' : Math.round(fix.alt) + ' m' }}</div>
        </div>
        <div>
          <label class="field-label">定位精度</label>
          <div class="loc-value mono">{{ fix.acc ? Math.round(fix.acc) + ' m' : '—' }}</div>
        </div>
        <div>
          <label class="field-label">更新时间</label>
          <div class="loc-value mono">{{ new Date(fix.at).toLocaleTimeString('zh-CN', { hour12: false }) }}</div>
        </div>
      </div>
      <p v-if="geoError" class="loc-error">{{ geoError }}</p>
      <p class="tips">坐标按 K8 的 DDMM.MMMM×10000 编码写入 700 握手报文；同步过程中手台只接收最近一次定位结果。</p>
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
