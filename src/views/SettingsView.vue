<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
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
  contactsDtmf.value = K8.decodeContacts(settings.blocks?.[K8.ADDR.dtmfContact] || [], K8.TABLES.dtmfContact.count)
  contactsTone5.value = K8.decodeContacts(settings.blocks?.[K8.ADDR.tone5Contact] || [], K8.TABLES.tone5Contact.count)
  lockFreq.value = K8.decodeLockFreq(settings.blocks?.[K8.ADDR.lockFreq] || [], K8.TABLES.lockFreq.count)
  nextTick(drawLogo)
}
onMounted(refresh)

function selectTab(key) {
  if (!advanced.isTabAllowed(key)) return MessagePlugin.warning(t('settings.lockHint'))
  active.value = key
  nextTick(drawLogo)
}

async function read() {
  try {
    await runOnce(store.mode, (transport) => readSettings(transport), t('settings.opRead'))
    refresh()
    MessagePlugin.success(t('settings.readDone'))
  } catch (err) { MessagePlugin.error(err.message) }
}

function persistLocal() {
  const state = session.getSession()
  if (!state.settings) throw new Error(t('settings.notRead'))
  session.set({
    settings: Object.assign({}, state.settings, {
      values: JSON.parse(JSON.stringify(values)),
      scan: scan.value,
      sms: sms.value
    })
  })
}

async function write() {
  if (!loaded.value) return MessagePlugin.warning(t('settings.notRead'))
  const password = K8.checkPassword(values.powerOnPassword)
  if (password.error) return MessagePlugin.error(password.error)
  if (password.value && window.prompt(t('settings.passwordPrompt')) !== password.value) {
    return MessagePlugin.error(t('settings.passwordMismatch'))
  }
  try {
    persistLocal()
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
      <div class="sms-list">
        <div v-for="item in sms" :key="item.slot" class="sms-row">
          <span class="mono">{{ String(item.slot + 1).padStart(2, '0') }}</span>
          <input v-model="item.text" class="input" maxlength="48" :placeholder="item.used ? '' : $t('settings.preMsgPlaceholder')" />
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
