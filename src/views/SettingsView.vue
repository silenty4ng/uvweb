<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import LgTabs from '../components/LgTabs.vue'
import ShareCodePanel from '../components/ShareCodePanel.vue'
import { runOnce } from '../core/transport/index.js'
import { readSettings, writeSettings, writeLogo } from '../core/operations.js'
import * as session from '../core/session.js'
import advanced from '../core/advanced.js'
import K8 from '../core/layout.js'
import { tl } from '../i18n'

const { t } = useI18n()
const store = useAppStore()
/** 文本字符编码方案选项（与原小程序一致：ASCII 默认） */
const ENC_OPTIONS = [
  { value: 'ascii', label: 'ASCII' },
  { value: 'gb18030', label: 'GB18030' },
  { value: 'utf-8', label: 'UTF-8' }
]
const allTabs = [
  { key: 'general', labelKey: 'settings.tabGeneral' },
  { key: 'keyboard', labelKey: 'settings.tabKeyboard' },
  { key: 'dtmf', labelKey: 'settings.tabDtmf' },
  { key: 'tone5', labelKey: 'settings.tabTone5' },
  { key: 'aprs', labelKey: 'settings.tabAprs' },
  { key: 'hide', labelKey: 'settings.tabHide' },
  { key: 'dtmfContacts', labelKey: 'settings.tabDtmfContacts' },
  { key: 'tone5Contacts', labelKey: 'settings.tabTone5Contacts' },
  { key: 'bands', labelKey: 'settings.tabBands' },
  { key: 'scan', labelKey: 'settings.tabScanlists' },
  { key: 'sms', labelKey: 'settings.tabPreMsg' },
  { key: 'picture', labelKey: 'settings.tabLogo' }
]
const tabs = ref(advanced.visibleTabs(allTabs))
const active = ref('general')
const tabItems = computed(() => tabs.value.map((tab) => ({ key: tab.key, label: t(tab.labelKey) })))
const values = reactive({})
// 文本字符编码方案：APRS 两个字段与预设短信各自可选 ASCII/GB18030/UTF-8；
// 未读取过配置时也允许预选，选择存在 session 顶层，读取后仍生效
const textEncodings = reactive(Object.assign({}, session.DEFAULT_TEXT_ENCODINGS))
const scan = ref([])
const prioOptions = ref([])
const sms = ref([])
const contactsDtmf = ref([])
const contactsTone5 = ref([])
const lockFreq = ref([])
const logoBits = ref(new Uint8Array(1024))
const logoReady = ref(false)
const logoInfo = ref(t('settings.logoInfoNone'))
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
  // 编码方案跟随缓存；旧缓存没有该字段时用默认值（session 顶层预选兜底）
  Object.assign(textEncodings, session.DEFAULT_TEXT_ENCODINGS, state.textEncodings || {})
  // 开机图片独立于设置缓存，未读取设置时也要能回填预览
  const bits = state.logo?.bits
  if (bits) {
    logoBits.value = new Uint8Array(bits)
    logoReady.value = true
    logoInfo.value = t('settings.logoInfoLocal')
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
  // 联系人/锁频表：优先用 persistEdits 持久化的编辑结果，没有才从原始块解出
  contactsDtmf.value = settings.contactsDtmf?.length
    ? settings.contactsDtmf.map((item) => ({ ...item }))
    : K8.decodeContacts(settings.blocks?.[K8.ADDR.dtmfContact] || [], K8.TABLES.dtmfContact.count)
  contactsTone5.value = settings.contactsTone5?.length
    ? settings.contactsTone5.map((item) => ({ ...item }))
    : K8.decodeContacts(settings.blocks?.[K8.ADDR.tone5Contact] || [], K8.TABLES.tone5Contact.count)
  lockFreq.value = settings.lockFreq?.length
    ? settings.lockFreq.map((item) => ({ ...item }))
    : K8.decodeLockFreq(settings.blocks?.[K8.ADDR.lockFreq] || [], K8.TABLES.lockFreq.count)
  nextTick(drawLogo)
}
onMounted(() => {
  refresh()
  window.addEventListener('beforeunload', flushPersist)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', flushPersist)
  flushPersist()
})

function selectTab(key) {
  if (!advanced.isTabAllowed(key)) return MessagePlugin.warning(t('settings.lockHint'))
  active.value = key
  nextTick(drawLogo)
}

async function read() {
  try {
    // 编码预选先落盘，readSettings 才能按预选方案解码
    flushPersist()
    await runOnce(store.mode, (transport) => readSettings(transport), t('settings.opRead'))
    refresh()
    MessagePlugin.success(t('settings.readDone'))
  } catch (err) { MessagePlugin.error(err.message) }
}

/**
 * 编辑即持久化：任何可编辑状态（字段值/扫描表/短信/联系人/锁频/字符编码方案）
 * 一有修改就并入 session。与小程序 persistEdits 同一策略，避免改完没写入设备
 * 就离开页面导致编辑丢失。session.set 内部同步落盘，这里加 250ms 去抖减轻频繁写。
 */
let persistTimer = 0
function persistEdits() {
  const state = session.getSession()
  if (!state.settings) {
    // 尚未读取过配置时只持久化编码方案预选；不能凭空创建 settings，
    // 否则下次进入会被当成已缓存数据（loaded=true）写空块到手台
    session.set({ textEncodings: JSON.parse(JSON.stringify(textEncodings)) })
    return
  }
  session.set({
    textEncodings: JSON.parse(JSON.stringify(textEncodings)),
    settings: Object.assign({}, state.settings, {
      values: JSON.parse(JSON.stringify(values)),
      scan: scan.value,
      sms: sms.value,
      contactsDtmf: contactsDtmf.value,
      contactsTone5: contactsTone5.value,
      lockFreq: lockFreq.value
    })
  })
}

function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = setTimeout(() => { persistTimer = 0; persistEdits() }, 250)
}

/** 离开页面前把挂起的编辑立即落盘 */
function flushPersist() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = 0; persistEdits() }
}

// 深度监听所有可编辑状态，任一变化即触发持久化；refresh 回填数据时也会触发，
// 但写入的是同一份数据，无副作用。
watch(
  [values, textEncodings, scan, sms, contactsDtmf, contactsTone5, lockFreq],
  schedulePersist,
  { deep: true }
)

async function write() {
  if (!loaded.value) return MessagePlugin.warning(t('settings.notRead'))
  const password = K8.checkPassword(values.powerOnPassword)
  if (password.error) return MessagePlugin.error(password.error)
  if (password.value && window.prompt(t('settings.passwordPrompt')) !== password.value) {
    return MessagePlugin.error(t('settings.passwordMismatch'))
  }
  try {
    flushPersist()
    await runOnce(store.mode, async (transport) => {
      await writeSettings(transport, {
        contactsDtmf: contactsDtmf.value,
        contactsTone5: contactsTone5.value,
        lockFreq: lockFreq.value
      })
      // 设置写入 flash 后要重启才会重新加载（APRS 信标方向等字段尤其如此）
      await transport.reboot()
    }, t('settings.opWrite'))
    MessagePlugin.success(`${t('settings.writeDone')}；${t('device.rebootSent')}`)
  } catch (err) { MessagePlugin.error(err.message) }
}

function fieldOptions(field) { return field.options || K8.OPTIONS.onOff }
function fieldDisabled(field) { return !!field.editableWhen && !values[field.editableWhen] }
function toneOptions(field) { return K8.toneOptionsFor(values[field.toneOf]) }

/**
 * 切换某一文本字段的编码：按旧编码转字节、再用新编码解回，保留用户已写内容。
 * 未读取过配置时只做预选（values 里没有该值），读取后按预选编码解码。
 */
function setFieldEncoding(key, enc) {
  const oldEnc = textEncodings[key]
  if (oldEnc === enc) return
  const field = K8.SETTINGS_FIELDS.find((item) => item.key === key)
  if (field && Object.prototype.hasOwnProperty.call(values, key)) {
    const tmp = new Uint8Array(field.offset + field.len)
    K8.encodeField(tmp, field, values[key] == null ? '' : String(values[key]), oldEnc)
    values[key] = K8.decodeField(tmp, field, enc)
  }
  textEncodings[key] = enc
}

/** 同步卡片里的编码预选：未读取配置时只记录，读取后 setFieldEncoding 会重解码已读值 */
function onPreselectEnc(key, event) { setFieldEncoding(key, event.target.value) }

/** ASCII 模式的文本字段输入时剔除非可打印字符，避免写入手台后变成 '?' */
function onFieldEncInput(field, event) {
  let value = event.target.value == null ? '' : String(event.target.value)
  if (textEncodings[field.key] === 'ascii') value = value.replace(/[^\x20-\x7E]/g, '')
  values[field.key] = value
  if (event.target.value !== value) event.target.value = value
}

/** 预设短信切换编码：整表按旧编码转回原始块，再用新编码解出 */
function onSmsEncChange(event) {
  const enc = event.target.value
  const oldEnc = textEncodings.preMsg
  if (oldEnc === enc) return
  const settings = session.getSession().settings
  if (settings?.smsRaw && settings.smsRaw.length) {
    const raw = K8.encodePreMessages(sms.value, settings.smsRaw, oldEnc)
    if (raw) sms.value = K8.decodePreMessages(raw, enc)
  }
  textEncodings.preMsg = enc
}

/** 短信输入：ASCII 模式剔除非法字符，并即时更新 used 状态（占位符不用切页才消失） */
function onSmsInput(item, event) {
  let value = event.target.value == null ? '' : String(event.target.value)
  if (textEncodings.preMsg === 'ascii') value = value.replace(/[^\x20-\x7E]/g, '')
  item.text = value
  item.used = !!value
  if (event.target.value !== value) event.target.value = value
}

// 切换亚音类型后，旧类型的值可能不在新表里，立即归一到首项，避免下拉空白或写回自由文本
watch(() => values.aprsToneType, (type) => {
  K8.APRS_FIELDS.filter((field) => field.kind === 'tone' && field.toneOf === 'aprsToneType')
    .forEach((field) => { values[field.key] = K8.normalizeTone(type, values[field.key]) })
})

/** 优先信道下拉：无 / 每个本地信道 / 当前信道（CPS 用 23130 表示当前信道） */
function buildPrioOptions(channels) {
  const list = [{ label: t('settings.prioNone'), value: '' }]
  ;(channels || []).slice().sort((a, b) => a.index - b.index).forEach((ch) => {
    const no = String(Number(ch.index) + 1).padStart(3, '0')
    list.push({ label: `${no} ${ch.name || (ch.rx ? ch.rx + ' MHz' : '')}`.trim(), value: String(ch.index) })
  })
  list.push({ label: t('settings.prioCurrent'), value: 'current' })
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
  return Number.isFinite(index) ? t('settings.memberNotLocal', { n: index + 1 }) : t('settings.memberUnknown', { v: value })
}

/** 成员列只读渲染：按信道列表的内容（序号/名称/收发频率）逐条展示 */
function memberItems(list) {
  const channels = session.getSession().channels || []
  return (list.members || []).map((slot) => {
    const no = String(slot + 1).padStart(3, '0')
    const ch = channels.find((item) => Number(item.index) === Number(slot))
    if (!ch) return { slot, no, name: t('settings.memberNotSynced'), freq: '', missing: true }
    const freq = ch.rx ? (ch.tx && ch.tx !== ch.rx ? `${ch.rx} → ${ch.tx}` : ch.rx) : (ch.tx || '')
    return { slot, no, name: ch.name || t('settings.memberUnnamed'), freq, missing: false }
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
    }, t('settings.opReadLogo'))
    drawLogo()
    MessagePlugin.success(t('settings.logoReadDone'))
  } catch (err) { MessagePlugin.error(err.message) }
}

function invertLogo() {
  if (!logoReady.value) return MessagePlugin.warning(t('settings.logoNotRead'))
  logoBits.value = K8.invertStartLogoBits(logoBits.value)
  logoInfo.value = t('settings.logoInfoInverted')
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
    logoInfo.value = t('settings.logoInfoLoaded')
    drawLogo()
    MessagePlugin.success(t('settings.logoConverted'))
  }
  image.src = URL.createObjectURL(file)
  event.target.value = ''
}

async function writeLogoData() {
  if (!logoReady.value) return MessagePlugin.warning(t('settings.logoNotRead'))
  try {
    await runOnce(store.mode, async (transport) => {
      await writeLogo(transport, logoBits.value)
      await transport.reboot()
    }, t('settings.opWriteLogo'))
    logoInfo.value = t('settings.logoInfoWritten')
    MessagePlugin.success(`${t('settings.logoWriteDone')}；${t('device.rebootSent')}`)
  } catch (err) { MessagePlugin.error(err.message) }
}
</script>

<template>
  <div class="page-grid">
    <t-card :title="$t('settings.syncTitle')">
      <template #actions><TransportSwitch /></template>
      <t-space break-line>
        <t-button theme="primary" :loading="loading" @click="read">{{ $t('settings.read') }}</t-button>
        <t-button class="btn-ink" theme="default" :loading="loading" @click="write">{{ $t('settings.write') }}</t-button>
        <span class="muted">{{ loaded ? $t('settings.statusReady') : $t('settings.statusNotRead') }}</span>
      </t-space>
      <p class="tips">{{ $t('settings.tip') }}</p>
      <!-- 未读取配置时也可预选编码：读取后按预选方案解码，中文设备需先选 GB18030/UTF-8 -->
      <div class="preselect-row">
        <span class="tips">{{ $t('settings.encodingPreselect') }}</span>
        <label class="field-label">{{ $t('settings.encodingAprsText') }}</label>
        <select class="input enc-select" :value="textEncodings.aprsText" @change="onPreselectEnc('aprsText', $event)">
          <option v-for="opt in ENC_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
        </select>
        <label class="field-label">{{ $t('settings.encodingAutoReply') }}</label>
        <select class="input enc-select" :value="textEncodings.aprsAutoReplyText" @change="onPreselectEnc('aprsAutoReplyText', $event)">
          <option v-for="opt in ENC_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
        </select>
        <label class="field-label">{{ $t('settings.encodingPreMsg') }}</label>
        <!-- 预设短信不在 SETTINGS_FIELDS 里，必须走 onSmsEncChange 才能重解码已读列表 -->
        <select class="input enc-select" :value="textEncodings.preMsg" @change="onSmsEncChange">
          <option v-for="opt in ENC_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
        </select>
      </div>
      <LgTabs :items="tabItems" :model-value="active" @update:model-value="selectTab" style="margin-top: 18px" />
    </t-card>

    <t-card v-if="loaded && currentFields.length" :title="tabs.find((tab) => tab.key === active) ? $t(tabs.find((tab) => tab.key === active).labelKey) : ''">
      <div class="form-grid">
        <div v-for="field in currentFields" :key="field.key">
          <label class="field-label">{{ tl(field.label) }}</label>
          <select v-if="field.kind === 'option'" v-model="values[field.key]" class="input" :disabled="fieldDisabled(field)">
            <option v-if="Number(values[field.key]) < 0" :value="-1" disabled>{{ $t('common.notSet') }}</option>
            <option v-for="(label, value) in fieldOptions(field)" :key="value" :value="value">{{ tl(label) }}</option>
          </select>
          <select v-else-if="field.kind === 'bool'" v-model.number="values[field.key]" class="input" :disabled="fieldDisabled(field)">
            <option :value="0">{{ $t('common.off') }}</option><option :value="1">{{ $t('common.on') }}</option>
          </select>
          <input v-else-if="field.kind === 'int'" v-model.number="values[field.key]" class="input" type="number" :min="field.min" :max="field.max" :disabled="fieldDisabled(field)" />
          <select v-else-if="field.kind === 'tone'" v-model="values[field.key]" class="input" :disabled="fieldDisabled(field)">
            <option v-if="!toneOptions(field).length" value="">{{ $t('common.none') }}</option>
            <option v-for="tone in toneOptions(field)" :key="tone" :value="tone">{{ tl(tone) }}</option>
          </select>
          <input v-else-if="field.enc" :value="values[field.key]" @input="onFieldEncInput(field, $event)" class="input" :maxlength="field.maxlength" :placeholder="tl(field.placeholder || '')" :disabled="fieldDisabled(field)" />
          <input v-else v-model="values[field.key]" class="input" :maxlength="field.maxlength" :placeholder="tl(field.placeholder || '')" :disabled="fieldDisabled(field)" />
        </div>
      </div>
    </t-card>

    <t-card v-if="loaded && (active === 'dtmfContacts' || active === 'tone5Contacts')"
      :title="active === 'dtmfContacts' ? $t('settings.contactsTitleDtmf') : $t('settings.contactsTitleTone5')">
      <table class="grid">
        <thead><tr><th>{{ $t('settings.colIndex') }}</th><th>{{ $t('settings.colName') }}</th><th>{{ $t('settings.colId') }}</th></tr></thead>
        <tbody>
          <tr v-for="item in active === 'dtmfContacts' ? contactsDtmf : contactsTone5" :key="item.index">
            <td class="mono">{{ item.index + 1 }}</td>
            <td><input v-model="item.name" class="input" maxlength="16" /></td>
            <td><input v-model="item.id" class="input" maxlength="8" /></td>
          </tr>
        </tbody>
      </table>
    </t-card>

    <t-card v-if="loaded && active === 'bands'" :title="`${$t('settings.bandsTitle')} / ${$t('settings.bandLock')}`">
      <div v-for="item in lockFreq" :key="item.index" class="band-group">
        <div class="row"><strong>{{ $t('settings.bandPlan', { n: item.index + 1 }) }}</strong><label><input v-model="item.use" type="checkbox" /> {{ $t('settings.bandEnable') }}</label><input v-model="item.name" class="input short" maxlength="8" /></div>
        <div class="band-grid">
          <div v-for="(band, bandIndex) in item.bands" :key="bandIndex" class="band">
            <div class="row"><label><input v-model="band.enable" type="checkbox" /> {{ $t('settings.bandRx') }}</label><label><input v-model="band.txEnable" type="checkbox" /> {{ $t('settings.bandTx') }}</label></div>
            <input v-model="band.rxStart" class="input" /><input v-model="band.rxEnd" class="input" />
            <input v-model="band.txStart" class="input" /><input v-model="band.txEnd" class="input" />
          </div>
        </div>
      </div>
    </t-card>

    <t-card v-if="loaded && active === 'scan'" :title="$t('settings.scanTitle')">
      <p class="tips">{{ $t('settings.scanTip') }}</p>
      <div class="scan-list">
        <div class="scan-head">
          <span>{{ $t('settings.colIndex') }}</span><span>{{ $t('settings.colName') }}</span><span>{{ $t('settings.colPrio1') }}</span><span>{{ $t('settings.colPrio2') }}</span><span>{{ $t('settings.colMembers') }}</span>
        </div>
        <div v-for="item in scan" :key="item.index" class="scan-row">
          <span class="mono">{{ String(item.index + 1).padStart(2, '0') }}</span>
          <input v-model="item.name" class="input" maxlength="16" />
          <select v-model="item.priorityChannel1" class="input">
            <option v-for="opt in prioOptions" :key="opt.value" :value="opt.value">{{ tl(opt.label) }}</option>
            <option v-if="prioFallback(item.priorityChannel1)" :value="item.priorityChannel1">{{ tl(prioFallbackText(item.priorityChannel1)) }}</option>
          </select>
          <select v-model="item.priorityChannel2" class="input">
            <option v-for="opt in prioOptions" :key="opt.value" :value="opt.value">{{ tl(opt.label) }}</option>
            <option v-if="prioFallback(item.priorityChannel2)" :value="item.priorityChannel2">{{ tl(prioFallbackText(item.priorityChannel2)) }}</option>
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
            <span v-if="!channelsRead" class="member-empty">{{ $t('settings.memberNotRead') }}</span>
            <span v-else-if="!item.members.length" class="member-empty">{{ $t('settings.memberEmpty') }}</span>
          </div>
        </div>
      </div>
    </t-card>

    <t-card v-if="loaded && active === 'sms'" :title="$t('settings.preMsgTitle')">
      <p class="tips">{{ $t('settings.preMsgHint') }}</p>
      <div class="sms-list">
        <div v-for="item in sms" :key="item.slot" class="sms-row">
          <span class="mono">{{ String(item.slot + 1).padStart(2, '0') }}</span>
          <input :value="item.text" @input="onSmsInput(item, $event)" class="input" maxlength="48" :placeholder="item.used ? '' : $t('settings.preMsgPlaceholder')" />
        </div>
      </div>
    </t-card>

    <t-card v-if="active === 'picture'" :title="$t('settings.logoTitle')">
      <p class="tips">{{ $t('settings.logoTip') }}</p>
      <canvas ref="canvas" width="512" height="256" class="logo-canvas" :class="{ blank: !logoReady }"></canvas>
      <p class="tips" style="margin-top:10px">{{ logoInfo }}</p>
      <div class="row" style="margin-top:6px">
        <t-button size="small" variant="outline" :loading="loading" @click="readLogo">{{ $t('settings.readLogo') }}</t-button>
        <t-button size="small" variant="outline" @click="logoInput.click()">{{ $t('settings.uploadLogo') }}</t-button>
        <input ref="logoInput" type="file" accept="image/*" hidden @change="onLogoFile" />
        <t-button size="small" variant="outline" :disabled="!logoReady" @click="invertLogo">{{ $t('settings.invertLogo') }}</t-button>
        <t-button size="small" theme="primary" :loading="loading" :disabled="!logoReady" @click="writeLogoData">{{ $t('settings.writeLogo') }}</t-button>
        <t-button size="small" variant="outline" :disabled="!logoReady" @click="logoShareOpen = !logoShareOpen">
          {{ logoShareOpen ? $t('settings.hideShare') : $t('settings.shareLogo') }}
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
.scan-row:hover { background: var(--uv-paper-soft); }
.scan-members {
  min-width: 0; display: flex; flex-wrap: wrap; gap: 4px 6px;
}
.member-chip {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 1px 8px; border-radius: 10px; background: var(--uv-paper-sunk);
  font-size: 12px; line-height: 19px; white-space: nowrap; color: var(--uv-ink);
}
.member-chip.missing { background: var(--uv-error-bg); color: var(--uv-error-ink); }
.member-no { font-size: 11.5px; color: var(--uv-faint); }
.member-name { max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
.member-freq { color: var(--uv-muted); }
.member-empty { font-size: 12px; line-height: 19px; color: var(--uv-faint); }
.sms-row { grid-template-columns: 36px 1fr; }
.enc-select { width: auto; min-width: 96px; }
.preselect-row {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px;
  padding: 10px 12px; border-radius: 10px; background: var(--uv-paper-soft);
}
.preselect-row .tips { width: 100%; margin: 0; }
.preselect-row .field-label { margin: 0; }
.band-group {
  border: 1px dashed var(--uv-line); border-radius: 14px;
  padding: 14px; margin-bottom: 12px; background: var(--uv-paper-soft);
}
.band-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px; margin-top: 10px; }
.band { display: grid; gap: 6px; border: 1px dashed var(--uv-line); padding: 9px; border-radius: 10px; background: var(--uv-paper); }
.logo-canvas {
  margin-top: 14px; width: 512px; max-width: 100%;
  image-rendering: pixelated; border: 1px solid var(--uv-line);
  border-radius: 12px; background: var(--uv-paper);
}
.logo-canvas.blank {
  background-color: var(--uv-paper-sunk);
  background-image: linear-gradient(45deg, rgba(122, 94, 62, .08) 25%, transparent 25%, transparent 75%, rgba(122, 94, 62, .08) 75%),
    linear-gradient(45deg, rgba(122, 94, 62, .08) 25%, transparent 25%, transparent 75%, rgba(122, 94, 62, .08) 75%);
  background-size: 16px 16px;
  background-position: 0 0, 8px 8px;
}
.logo-share {
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--uv-line-soft);
}
</style>
