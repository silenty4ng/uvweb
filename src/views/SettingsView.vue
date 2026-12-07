<script setup>
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import ShareCodePanel from '../components/ShareCodePanel.vue'
import { runOnce } from '../core/transport/index.js'
import { readSettings, writeSettings, writeLogo } from '../core/operations.js'
import * as session from '../core/session.js'
import advanced from '../core/advanced.js'
import K8 from '../core/layout.js'

const store = useAppStore()
const allTabs = [
  { key: 'general', label: '总体设置' },
  { key: 'keyboard', label: '按键设置' },
  { key: 'dtmf', label: 'DTMF' },
  { key: 'tone5', label: '5tone' },
  { key: 'aprs', label: 'APRS' },
  { key: 'hide', label: '隐藏参数' },
  { key: 'dtmfContacts', label: 'DTMF联系人' },
  { key: 'tone5Contacts', label: '5tone联系人' },
  { key: 'bands', label: '频段组' },
  { key: 'scan', label: '扫描列表' },
  { key: 'sms', label: '预设短信' },
  { key: 'picture', label: '开机图片' }
]
const tabs = ref(advanced.visibleTabs(allTabs))
const active = ref('general')
const values = reactive({})
const scan = ref([])
const prioOptions = ref([])
const sms = ref([])
const contactsDtmf = ref([])
const contactsTone5 = ref([])
const lockFreq = ref([])
const logoBits = ref(new Uint8Array(1024))
const logoReady = ref(false)
const logoInfo = ref('尚未读取开机图片；可先“读取图片”或“上传图片”')
const logoShareOpen = ref(false)
const canvas = ref(null)
const logoInput = ref(null)
const loaded = ref(false)
const channelsRead = ref(false)
const loading = computed(() => store.operation.active)

const fieldMap = {
  general: K8.GENERAL_FIELDS,
  keyboard: K8.KEYBOARD_FIELDS,
  dtmf: K8.DTMF_FIELDS,
  tone5: K8.TONE5_FIELDS,
  aprs: K8.APRS_FIELDS,
  hide: K8.HIDE_FIELDS
}
const currentFields = computed(() => (fieldMap[active.value] || []).filter((field) => !field.hidden))

function refresh() {
  const state = session.getSession()
  const settings = state.settings
  // 开机图片独立于设置缓存，未读取设置时也要能回填预览
  const bits = state.logo?.bits
  if (bits) {
    logoBits.value = new Uint8Array(bits)
    logoReady.value = true
    logoInfo.value = '本地缓存的开机图片；如需确认手台当前图片请重新“读取图片”'
  }
  loaded.value = !!settings
  if (!settings) return
  Object.keys(values).forEach((key) => delete values[key])
  Object.assign(values, settings.values || {})
  // 扫描列表成员由信道的「扫描列表」归属派生，只读；信道未读取时不展示成员
  const channels = session.getSession().channels || []
  prioOptions.value = buildPrioOptions(channels)
  const derived = channels.length ? K8.scanMembersFromChannels(channels) : null
  channelsRead.value = !!state.channelRaw?.records
  scan.value = (settings.scan || []).map((item, i) => ({
    ...item,
    members: channelsRead.value && derived && derived[i] ? derived[i].slice() : []
  }))
  sms.value = (settings.sms || []).map((item) => ({ ...item }))
  contactsDtmf.value = K8.decodeContacts(settings.blocks?.[K8.ADDR.dtmfContact] || [], K8.TABLES.dtmfContact.count)
  contactsTone5.value = K8.decodeContacts(settings.blocks?.[K8.ADDR.tone5Contact] || [], K8.TABLES.tone5Contact.count)
  lockFreq.value = K8.decodeLockFreq(settings.blocks?.[K8.ADDR.lockFreq] || [], K8.TABLES.lockFreq.count)
  nextTick(drawLogo)
}
onMounted(refresh)

function selectTab(key) {
  if (!advanced.isTabAllowed(key)) return MessagePlugin.warning('该设置项尚未解锁')
  active.value = key
  nextTick(drawLogo)
}

async function read() {
  try {
    await runOnce(store.mode, (transport) => readSettings(transport), '读取设置')
    refresh()
    MessagePlugin.success('设置读取完成')
  } catch (err) { MessagePlugin.error(err.message) }
}

function persistLocal() {
  const state = session.getSession()
  if (!state.settings) throw new Error('请先读取设置')
  session.set({
    settings: Object.assign({}, state.settings, {
      values: JSON.parse(JSON.stringify(values)),
      scan: scan.value,
      sms: sms.value
    })
  })
}

async function write() {
  if (!loaded.value) return MessagePlugin.warning('请先读取设置')
  const password = K8.checkPassword(values.powerOnPassword)
  if (password.error) return MessagePlugin.error(password.error)
  if (password.value && window.prompt('已设置开机密码，请再次输入以确认（6 位数字）') !== password.value) {
    return MessagePlugin.error('两次输入的开机密码不一致，已取消写入')
  }
  try {
    persistLocal()
    await runOnce(store.mode, (transport) => writeSettings(transport, {
      contactsDtmf: contactsDtmf.value,
      contactsTone5: contactsTone5.value,
      lockFreq: lockFreq.value
    }), '写入设置')
    MessagePlugin.success('设置写入完成')
  } catch (err) { MessagePlugin.error(err.message) }
}

function fieldOptions(field) { return field.options || K8.OPTIONS.onOff }
function fieldDisabled(field) { return !!field.editableWhen && !values[field.editableWhen] }

/** 优先信道下拉：无 / 每个本地信道 / 当前信道（CPS 用 23130 表示当前信道） */
function buildPrioOptions(channels) {
  const list = [{ label: '无', value: '' }]
  ;(channels || []).slice().sort((a, b) => a.index - b.index).forEach((ch) => {
    const no = String(Number(ch.index) + 1).padStart(3, '0')
    list.push({ label: `${no} ${ch.name || (ch.rx ? ch.rx + ' MHz' : '')}`.trim(), value: String(ch.index) })
  })
  list.push({ label: '当前信道', value: 'current' })
  return list
}

/** 设备里的优先信道不在本地信道列表时，额外补一个只读选项，避免下拉框空白 */
function prioFallback(value) {
  if (!value || value === 'current') return false
  const index = Number(value)
  if (!Number.isFinite(index)) return true
  return !(session.getSession().channels || []).some((ch) => Number(ch.index) === index)
}

function prioFallbackText(value) {
  const index = Number(value)
  return Number.isFinite(index) ? `信道 ${index + 1}（不在本地）` : `未知值 ${value}`
}

/** 成员列只读渲染：按信道列表的内容（序号/名称/收发频率）逐条展示 */
function memberItems(list) {
  const channels = session.getSession().channels || []
  return (list.members || []).map((slot) => {
    const no = String(slot + 1).padStart(3, '0')
    const ch = channels.find((item) => Number(item.index) === Number(slot))
    if (!ch) return { slot, no, name: '未同步', freq: '', missing: true }
    const freq = ch.rx ? (ch.tx && ch.tx !== ch.rx ? `${ch.rx} → ${ch.tx}` : ch.rx) : (ch.tx || '')
    return { slot, no, name: ch.name || '未命名', freq, missing: false }
  })
}

function drawLogo() {
  const el = canvas.value
  if (!el || active.value !== 'picture') return
  const scale = 4
  const rgba = K8.startLogoToRgba(logoBits.value, scale)
  const ctx = el.getContext('2d')
  const image = ctx.createImageData(el.width, el.height)
  image.data.set(rgba)
  ctx.putImageData(image, 0, 0)
}

async function readLogo() {
  try {
    await runOnce(store.mode, async (transport) => {
      const L = K8.START_LOGO
      const firstLen = L.header + L.bitmap
      const first = await transport.readBlocks(L.addr, firstLen, { chunk: 128 })
      // 保留区读取失败不影响预览，但成功时与小程序一致地拼成完整 2064B
      let rest = new Uint8Array(L.size - firstLen)
      try { rest = await transport.readBlocks(L.addr + firstLen, L.size - firstLen, { chunk: 128 }) } catch (e) { /* 忽略保留区错误 */ }
      const payload = new Uint8Array(L.size)
      payload.set(first.slice(0, firstLen), 0)
      payload.set(rest.slice(0, L.size - firstLen), firstLen)
      const parsed = K8.startLogoBits(payload)
      logoBits.value = parsed.bits
      logoReady.value = true
      logoInfo.value = parsed.hasImage
        ? '手台已有有效开机图片；写入会用下方预览图替换'
        : '手台当前无有效开机图片标志，写入时会自动补齐'
    }, '读取开机图片')
    drawLogo()
    MessagePlugin.success('开机图片已读取')
  } catch (err) { MessagePlugin.error(err.message) }
}

function invertLogo() {
  if (!logoReady.value) return MessagePlugin.warning('请先读取或上传图片')
  logoBits.value = K8.invertStartLogoBits(logoBits.value)
  logoInfo.value = '已反色（黑白互换），点击“写入图片”生效'
  drawLogo()
}

function onLogoFile(event) {
  const file = event.target.files?.[0]
  if (!file) return
  const image = new Image()
  image.onload = () => {
    const c = document.createElement('canvas')
    c.width = K8.START_LOGO.width
    c.height = K8.START_LOGO.height
    const ctx = c.getContext('2d', { willReadFrequently: true })
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.drawImage(image, 0, 0, c.width, c.height)
    const rgba = ctx.getImageData(0, 0, c.width, c.height).data
    logoBits.value = K8.rgbaToStartLogo(rgba, c.width, c.height)
    logoReady.value = true
    logoInfo.value = '已载入图片（128×64 二值化），点击“写入图片”生效'
    drawLogo()
    MessagePlugin.success('图片已转换，请点击“写入图片”')
  }
  image.src = URL.createObjectURL(file)
  event.target.value = ''
}

async function writeLogoData() {
  if (!logoReady.value) return MessagePlugin.warning('请先读取或上传图片')
  try {
    await runOnce(store.mode, (transport) => writeLogo(transport, logoBits.value), '写入开机图片')
    logoInfo.value = '已写入手台；重启后生效'
    MessagePlugin.success('开机图片已写入；如需开机显示，请把总体设置中的“开机界面选择”设为欢迎图片')
  } catch (err) { MessagePlugin.error(err.message) }
}
</script>

<template>
  <div class="page-grid">
    <t-card title="设置同步">
      <template #actions><TransportSwitch /></template>
      <t-space break-line>
        <t-button theme="primary" :loading="loading" @click="read">读取设备</t-button>
        <t-button class="btn-ink" theme="default" :loading="loading" @click="write">写入设备</t-button>
        <span class="muted">{{ loaded ? '已读取，可编辑后写入' : '尚未读取设置' }}</span>
      </t-space>
      <p class="tips">未读取过的原始块不会被写入；预设短信和开机图片仅在内容变化时写回。</p>
      <div class="seg-tabs">
        <button v-for="tab in tabs" :key="tab.key" :class="{ active: active === tab.key }" @click="selectTab(tab.key)">{{ tab.label }}</button>
      </div>
    </t-card>

    <t-card v-if="loaded && currentFields.length" :title="tabs.find(t => t.key === active)?.label">
      <div class="form-grid">
        <div v-for="field in currentFields" :key="field.key">
          <label class="field-label">{{ field.label }}</label>
          <select v-if="field.kind === 'option'" v-model="values[field.key]" class="input" :disabled="fieldDisabled(field)">
            <option v-if="Number(values[field.key]) < 0" :value="-1" disabled>未设置</option>
            <option v-for="(label, value) in fieldOptions(field)" :key="value" :value="value">{{ label }}</option>
          </select>
          <select v-else-if="field.kind === 'bool'" v-model.number="values[field.key]" class="input" :disabled="fieldDisabled(field)">
            <option :value="0">关闭</option><option :value="1">打开</option>
          </select>
          <input v-else-if="field.kind === 'int'" v-model.number="values[field.key]" class="input" type="number" />
          <input v-else v-model="values[field.key]" class="input" :maxlength="field.maxlength" :placeholder="field.placeholder || ''" />
        </div>
      </div>
    </t-card>

    <t-card v-if="loaded && (active === 'dtmfContacts' || active === 'tone5Contacts')"
      :title="active === 'dtmfContacts' ? 'DTMF 联系人' : '5tone 联系人'">
      <table class="grid">
        <thead><tr><th>序号</th><th>名称</th><th>ID</th></tr></thead>
        <tbody>
          <tr v-for="item in active === 'dtmfContacts' ? contactsDtmf : contactsTone5" :key="item.index">
            <td class="mono">{{ item.index + 1 }}</td>
            <td><input v-model="item.name" class="input" maxlength="16" /></td>
            <td><input v-model="item.id" class="input" maxlength="8" /></td>
          </tr>
        </tbody>
      </table>
    </t-card>

    <t-card v-if="loaded && active === 'bands'" title="频段组 / 锁频">
      <div v-for="item in lockFreq" :key="item.index" class="band-group">
        <div class="row"><strong>方案 {{ item.index + 1 }}</strong><label><input v-model="item.use" type="checkbox" /> 启用</label><input v-model="item.name" class="input short" maxlength="8" /></div>
        <div class="band-grid">
          <div v-for="(band, bandIndex) in item.bands" :key="bandIndex" class="band">
            <div class="row"><label><input v-model="band.enable" type="checkbox" /> 接收</label><label><input v-model="band.txEnable" type="checkbox" /> 发射</label></div>
            <input v-model="band.rxStart" class="input" /><input v-model="band.rxEnd" class="input" />
            <input v-model="band.txStart" class="input" /><input v-model="band.txEnd" class="input" />
          </div>
        </div>
      </div>
    </t-card>

    <t-card v-if="loaded && active === 'scan'" title="扫描列表">
      <p class="tips">成员列按已读取信道的「扫描列表」归属自动生成，只读展示对应信道内容；未读取信道时不显示成员。写入信道时会随信道一并向手台写扫描表。可修改列表名称与优先信道。</p>
      <div class="scan-list">
        <div class="scan-head">
          <span>序号</span><span>名称</span><span>优先 1</span><span>优先 2</span><span>成员（只读）</span>
        </div>
        <div v-for="item in scan" :key="item.index" class="scan-row">
          <span class="mono">{{ String(item.index + 1).padStart(2, '0') }}</span>
          <input v-model="item.name" class="input" maxlength="16" />
          <select v-model="item.priorityChannel1" class="input">
            <option v-for="opt in prioOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            <option v-if="prioFallback(item.priorityChannel1)" :value="item.priorityChannel1">{{ prioFallbackText(item.priorityChannel1) }}</option>
          </select>
          <select v-model="item.priorityChannel2" class="input">
            <option v-for="opt in prioOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            <option v-if="prioFallback(item.priorityChannel2)" :value="item.priorityChannel2">{{ prioFallbackText(item.priorityChannel2) }}</option>
          </select>
          <div class="scan-members">
            <span
              v-for="member in memberItems(item)"
              :key="member.slot"
              class="member-chip"
              :class="{ missing: member.missing }"
            >
              <span class="mono member-no">{{ member.no }}</span>
              <span class="member-name">{{ member.name }}</span>
              <span v-if="member.freq" class="mono member-freq">{{ member.freq }}</span>
            </span>
            <span v-if="!channelsRead" class="member-empty">未读取信道</span>
            <span v-else-if="!item.members.length" class="member-empty">（空）</span>
          </div>
        </div>
      </div>
    </t-card>

    <t-card v-if="loaded && active === 'sms'" title="预设短信">
      <div class="sms-list">
        <div v-for="item in sms" :key="item.slot" class="sms-row">
          <span class="mono">{{ String(item.slot + 1).padStart(2, '0') }}</span>
          <input v-model="item.text" class="input" maxlength="48" :placeholder="item.used ? '' : '未使用'" />
        </div>
      </div>
    </t-card>

    <t-card v-if="active === 'picture'" title="开机图片">
      <p class="tips">128×64 单色位图；bit=1 显示黑色。支持读取、上传图片、反色和写入。</p>
      <canvas ref="canvas" width="512" height="256" class="logo-canvas" :class="{ blank: !logoReady }"></canvas>
      <p class="tips" style="margin-top:10px">{{ logoInfo }}</p>
      <div class="row" style="margin-top:6px">
        <t-button size="small" variant="outline" :loading="loading" @click="readLogo">读取图片</t-button>
        <t-button size="small" variant="outline" @click="logoInput.click()">上传图片</t-button>
        <input ref="logoInput" type="file" accept="image/*" hidden @change="onLogoFile" />
        <t-button size="small" variant="outline" :disabled="!logoReady" @click="invertLogo">反色</t-button>
        <t-button size="small" theme="primary" :loading="loading" :disabled="!logoReady" @click="writeLogoData">写入图片</t-button>
        <t-button size="small" variant="outline" :disabled="!logoReady" @click="logoShareOpen = !logoShareOpen">
          {{ logoShareOpen ? '收起分享码' : '分享开机图片' }}
        </t-button>
      </div>
      <div v-if="logoShareOpen" class="logo-share">
        <ShareCodePanel kind="logo" :bits="logoBits" />
      </div>
    </t-card>
  </div>
</template>

<style scoped>
.scan-list, .sms-list { max-height: 520px; overflow: auto; }
.scan-row, .sms-row {
  display: grid; gap: 10px; align-items: center;
  padding: 8px 4px; border-bottom: 1px solid var(--uv-line-soft);
}
.scan-row, .scan-head {
  grid-template-columns: 40px minmax(120px, 1.2fr) 160px 160px minmax(160px, 2fr);
  min-width: 700px;
}
.scan-head {
  display: grid; gap: 10px; padding: 0 4px 8px;
  font-size: 11.5px; color: var(--uv-faint);
  border-bottom: 1px solid var(--uv-line-soft);
}
.scan-head span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scan-row > * { min-width: 0; }
.scan-row:hover { background: #fafbfc; }
.scan-members {
  min-width: 0; display: flex; flex-wrap: wrap; gap: 4px 6px;
}
.member-chip {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 1px 8px; border-radius: 10px; background: #f2f5f9;
  font-size: 12px; line-height: 19px; white-space: nowrap; color: var(--uv-ink);
}
.member-chip.missing { background: #fdf2f2; color: #c05a5a; }
.member-no { font-size: 11.5px; color: var(--uv-faint); }
.member-name { max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
.member-freq { color: var(--uv-muted); }
.member-empty { font-size: 12px; line-height: 19px; color: var(--uv-faint); }
.sms-row { grid-template-columns: 36px 1fr; }
.band-group {
  border: 1px solid var(--uv-line); border-radius: 12px;
  padding: 14px; margin-bottom: 12px; background: #fcfcfd;
}
.band-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px; margin-top: 10px; }
.band { display: grid; gap: 6px; border: 1px dashed #dfe3ea; padding: 9px; border-radius: 9px; background: #fff; }
.logo-canvas {
  margin-top: 14px; width: 512px; max-width: 100%;
  image-rendering: pixelated; border: 1px solid var(--uv-line);
  border-radius: 10px; background: #fff;
}
.logo-canvas.blank {
  background-color: #fafbfc;
  background-image: linear-gradient(45deg, #f0f2f5 25%, transparent 25%, transparent 75%, #f0f2f5 75%),
    linear-gradient(45deg, #f0f2f5 25%, transparent 25%, transparent 75%, #f0f2f5 75%);
  background-size: 16px 16px;
  background-position: 0 0, 8px 8px;
}
.logo-share {
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--uv-line-soft);
}
</style>
