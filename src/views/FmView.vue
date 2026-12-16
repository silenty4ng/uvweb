<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import LgTabs from '../components/LgTabs.vue'
import { runOnce } from '../core/transport/index.js'
import { readFm, writeFm } from '../core/operations.js'
import * as session from '../core/session.js'
import K8 from '../core/layout.js'
import { sortFmSlots } from '../core/sort.js'
import { tl } from '../i18n'

const { t } = useI18n()
const store = useAppStore()
const groups = K8.FM_GROUPS
const active = ref('fm')
const groupItems = computed(() => groups.map((g) => ({ key: g.key, label: tl(g.label) })))
const raw = ref(new Uint8Array(0))
const slots = ref([])
const config = reactive({})
const editing = ref(-1)
const editVisible = ref(false)
const form = reactive({ freq: '', demode: 0, bfo: 0 })
const loading = computed(() => store.operation.active)
const sortKey = ref('freq')
const sortOptions = computed(() => [
  { value: 'freq', label: t('sort.freq') },
  { value: 'demode', label: t('sort.demode') }
])
const group = computed(() => K8.fmGroup(active.value))
const channelOptions = computed(() => (group.value.key === 'sw' ? K8.OPTIONS.swChannel : K8.OPTIONS.fmChannel))
const configFields = computed(() => {
  const base = [
    { key: 'mode', labelKey: 'fm.cfgMode', options: K8.OPTIONS.fmMode },
    { key: 'channel', labelKey: 'fm.cfgChannel', options: channelOptions.value },
    { key: 'agc', labelKey: 'fm.cfgAgc', options: K8.OPTIONS.radioAgc }
  ]
  const extra = group.value.key === 'fm'
    ? [{ key: 'fmStep', labelKey: 'fm.cfgStep', options: K8.OPTIONS.fmStep }]
    : [
      { key: 'amStep', labelKey: 'fm.cfgAmStep', options: K8.OPTIONS.lwStep },
      { key: 'lsbStep', labelKey: 'fm.cfgLsbStep', options: K8.OPTIONS.lwStep },
      { key: 'amBand', labelKey: 'fm.cfgAmBandwidth', options: K8.OPTIONS.amBandwidth },
      { key: 'lsbBand', labelKey: 'fm.cfgLsbBandwidth', options: K8.OPTIONS.lsbUsbBandwidth }
    ]
  return base.concat(extra)
})

function refresh() {
  const s = session.getSession()
  raw.value = s.fm?.raw instanceof Uint8Array ? s.fm.raw : new Uint8Array(s.fm?.raw || [])
  render()
}
function render() {
  slots.value = raw.value.length ? K8.decodeFmSlots(raw.value, group.value) : []
  Object.assign(config, raw.value.length ? K8.decodeFmConfig(raw.value, group.value) : {})
}
onMounted(refresh)

async function read() {
  try {
    await runOnce(store.mode, (transport) => readFm(transport), t('fm.opRead'))
    refresh()
    MessagePlugin.success(t('fm.readDone'))
  } catch (err) { MessagePlugin.error(err.message) }
}

async function write() {
  try {
    await runOnce(store.mode, async (transport) => {
      await writeFm(transport)
      await transport.reboot()
    }, t('fm.opWrite'))
    MessagePlugin.success(`${t('fm.writeDone')}；${t('device.rebootSent')}`)
  } catch (err) { MessagePlugin.error(err.message) }
}

function switchGroup(key) {
  active.value = key
  closeEdit()
  render()
}

function edit(index) {
  const item = slots.value[index]
  editing.value = index
  Object.assign(form, { freq: item.freq || '', demode: Number(item.demode), bfo: Number(item.bfo || 0) })
  editVisible.value = true
}

function closeEdit() {
  editVisible.value = false
  editing.value = -1
}

function commit(next, message) {
  if (!next) return
  session.set({ fm: { raw: next } })
  refresh()
  if (message) MessagePlugin.success(message)
}

function saveSlot() {
  const next = new Uint8Array(raw.value)
  const index = editing.value
  const ok = K8.writeFmSlot(next, group.value, index, {
    freq: form.freq,
    demode: form.demode,
    bfo: group.value.demodes.includes(2) || group.value.demodes.includes(3) ? form.bfo : undefined
  })
  if (!ok) return MessagePlugin.error(t('fm.freqInvalid', { range: K8.fmRange(group.value).text }))
  closeEdit()
  commit(next, t('fm.savedLocal'))
}

function clearSlot(index) {
  const next = new Uint8Array(raw.value)
  if (!K8.clearFmSlot(next, group.value, index)) return MessagePlugin.error(t('fm.clearFailed'))
  commit(next, t('fm.slotCleared'))
}

/** 自动排序：VFO 槽保持原位，空槽沉到末尾 */
function applySort(desc = false) {
  if (!raw.value.length) return
  const next = sortFmSlots(raw.value, group.value, sortKey.value, desc)
  const keyLabel = sortOptions.value.find((o) => o.value === sortKey.value)?.label || ''
  commit(next, t('sort.done', { key: keyLabel, order: t(desc ? 'sort.desc' : 'sort.asc') }))
}

function saveConfig() {
  const next = new Uint8Array(raw.value)
  if (!K8.encodeFmConfig(next, group.value, config)) {
    render()
    return MessagePlugin.error(t('fm.configSaveFailed'))
  }
  commit(next, t('fm.configSaved'))
}

/** 组配置下拉框改动即写回本地缓存，不再单独点保存 */
function onConfigChange(key, event) {
  const value = Number(event.target.value)
  if (!Number.isFinite(value)) return
  config[key] = value
  saveConfig()
}
</script>

<template>
  <div class="page-grid">
    <t-card :title="$t('fm.title')">
      <template #actions><TransportSwitch /></template>
      <LgTabs :items="groupItems" :model-value="active" @update:model-value="switchGroup" style="margin-top: 18px" />
      <div class="row" style="margin-top:14px">
        <t-button theme="primary" :loading="loading" @click="read">{{ $t('common.read') }}</t-button>
        <t-button class="btn-ink" theme="default" :loading="loading" @click="write">{{ $t('common.write') }}</t-button>
      </div>
      <p class="tips">{{ $t('fm.tip', { group: tl(group.label), range: K8.fmRange(group).text, total: 4096 }) }}</p>
      <div v-if="raw.length" class="form-grid" style="margin-top:12px">
        <div v-for="field in configFields" :key="field.key">
          <label class="field-label">{{ $t(field.labelKey) }}</label>
          <select :value="config[field.key]" class="input" @change="onConfigChange(field.key, $event)">
            <option v-if="Number(config[field.key]) < 0" :value="-1" disabled>{{ $t('fm.notSet') }}</option>
            <option v-for="(label, value) in field.options" :key="value" :value="value">{{ tl(label) }}</option>
          </select>
        </div>
      </div>
    </t-card>

    <t-dialog
      v-model:visible="editVisible"
      :header="editing >= 0 ? $t('fm.editTitle', { label: slots[editing]?.isVfo ? 'VFO' : $t('fm.channelN', { n: editing }) }) : $t('fm.editChannel')"
      width="520px"
      :confirm-btn="$t('common.save')"
      :cancel-btn="$t('common.cancel')"
      @confirm="saveSlot"
      @cancel="closeEdit"
      @close="closeEdit"
    >
      <div class="form-grid">
        <div><label class="field-label">{{ $t('fm.freq') }}</label><input v-model="form.freq" class="input" /></div>
        <div><label class="field-label">{{ $t('fm.demode') }}</label><select v-model.number="form.demode" class="input"><option v-for="value in group.demodes" :key="value" :value="value">{{ tl(K8.FM_DEMODE_LABELS[value]) }}</option></select></div>
        <div v-if="group.demodes.includes(2) || group.demodes.includes(3)"><label class="field-label">{{ $t('fm.bfo') }}</label><input v-model.number="form.bfo" class="input" type="number" /></div>
      </div>
    </t-dialog>

    <t-card :title="$t('fm.slotsTitle', { group: tl(group.label), count: slots.length })">
      <template #actions>
        <div class="row">
          <select v-model="sortKey" class="input short" :aria-label="$t('sort.by')">
            <option v-for="opt in sortOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <t-button size="small" variant="outline" :disabled="!slots.length" @click="applySort(false)">{{ $t('sort.asc') }}</t-button>
          <t-button size="small" variant="outline" :disabled="!slots.length" @click="applySort(true)">{{ $t('sort.desc') }}</t-button>
        </div>
      </template>
      <p class="tips">{{ $t('sort.fmTip') }}</p>
      <div v-if="!slots.length" class="muted">{{ $t('fm.empty') }}</div>
      <div v-else class="chips">
        <div v-for="item in slots" :key="item.index" class="slot" :class="{ empty: item.empty, vfo: item.isVfo }">
          <div class="slot-head">
            <span class="mono">{{ item.isVfo ? 'VFO' : String(item.index).padStart(3, '0') }}</span>
            <span class="muted">{{ tl(item.demodeLabel) }}</span>
          </div>
          <strong class="mono">{{ item.freq || '-' }}</strong>
          <span v-if="item.showBfo" class="muted mono">BFO {{ item.bfoText }}</span>
          <div class="row">
            <t-button size="small" variant="text" theme="primary" @click="edit(item.index)">{{ $t('fm.edit') }}</t-button>
            <t-button v-if="!item.empty" size="small" variant="text" theme="danger" @click="clearSlot(item.index)">{{ $t('fm.clear') }}</t-button>
          </div>
        </div>
      </div>
    </t-card>
  </div>
</template>

<style scoped>
.chips { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 10px; }
.slot {
  border: 1.5px solid var(--uv-line); border-radius: 14px; padding: 11px 12px;
  display: grid; gap: 6px; background: var(--uv-paper);
  box-shadow: 0 2px 0 var(--uv-btn-shadow);
  transition: border-color .15s ease, box-shadow .15s ease;
}
.slot:hover { border-color: rgba(106, 164, 95, .5); box-shadow: 0 3px 0 rgba(106, 164, 95, .18); }
.slot.empty { background: var(--uv-paper-sunk); color: var(--uv-faint); }
.slot.vfo { border-color: rgba(106, 164, 95, .45); background: var(--uv-brand-soft); }
.slot-head { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; color: var(--uv-muted); }
.slot-head .mono { letter-spacing: .04em; }
.slot strong { font-size: 15px; font-weight: 600; letter-spacing: -.01em; }
</style>
