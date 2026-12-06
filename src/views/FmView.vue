<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import { runOnce } from '../core/transport/index.js'
import { readFm, writeFm } from '../core/operations.js'
import * as session from '../core/session.js'
import K8 from '../core/layout.js'

const store = useAppStore()
const groups = K8.FM_GROUPS
const active = ref('fm')
const raw = ref(new Uint8Array(0))
const slots = ref([])
const config = reactive({})
const editing = ref(-1)
const editVisible = ref(false)
const form = reactive({ freq: '', demode: 0, bfo: 0 })
const loading = computed(() => store.operation.active)
const group = computed(() => K8.fmGroup(active.value))
const channelOptions = computed(() => (group.value.key === 'sw' ? K8.OPTIONS.swChannel : K8.OPTIONS.fmChannel))
const configFields = computed(() => {
  const base = [
    { key: 'mode', label: '工作模式', options: K8.OPTIONS.fmMode },
    { key: 'channel', label: '当前频道', options: channelOptions.value },
    { key: 'agc', label: 'AGC', options: K8.OPTIONS.radioAgc }
  ]
  const extra = group.value.key === 'fm'
    ? [{ key: 'fmStep', label: '步进', options: K8.OPTIONS.fmStep }]
    : [
      { key: 'amStep', label: 'AM 步进', options: K8.OPTIONS.lwStep },
      { key: 'lsbStep', label: 'LSB-USB 步进', options: K8.OPTIONS.lwStep },
      { key: 'amBand', label: 'AM 带宽', options: K8.OPTIONS.amBandwidth },
      { key: 'lsbBand', label: 'LSB-USB 带宽', options: K8.OPTIONS.lsbUsbBandwidth }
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
    await runOnce(store.mode, (transport) => readFm(transport), '读取收音机')
    refresh()
    MessagePlugin.success('收音机频道读取完成')
  } catch (err) { MessagePlugin.error(err.message) }
}

async function write() {
  try {
    await runOnce(store.mode, (transport) => writeFm(transport), '写入收音机')
    MessagePlugin.success('收音机频道写入完成')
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
  if (!ok) return MessagePlugin.error(`频率需在 ${K8.fmRange(group.value).text}，或 BFO 超出范围`)
  closeEdit()
  commit(next, '已保存到本地，请点击“写入设备”同步')
}

function clearSlot(index) {
  const next = new Uint8Array(raw.value)
  if (!K8.clearFmSlot(next, group.value, index)) return MessagePlugin.error('清除失败')
  commit(next, '槽位已清空')
}

function saveConfig() {
  const next = new Uint8Array(raw.value)
  if (!K8.encodeFmConfig(next, group.value, config)) {
    render()
    return MessagePlugin.error('配置保存失败，已恢复原值')
  }
  commit(next, '组配置已自动保存到本地')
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
    <t-card title="收音机频道">
      <template #actions><TransportSwitch /></template>
      <div class="seg-tabs">
        <button v-for="g in groups" :key="g.key" :class="{ active: active === g.key }" @click="switchGroup(g.key)">{{ g.label }}</button>
      </div>
      <div class="row" style="margin-top:14px">
        <t-button theme="primary" :loading="loading" @click="read">读取设备</t-button>
        <t-button class="btn-ink" theme="default" :loading="loading" @click="write">写入设备</t-button>
      </div>
      <p class="tips">{{ group.label }} 范围 {{ K8.fmRange(group).text }}；每组第 1 个槽为 VFO 频率，其余为可编辑频道。组配置修改后自动保存到本地，整页 4096B 写入设备。</p>
      <div v-if="raw.length" class="form-grid" style="margin-top:12px">
        <div v-for="field in configFields" :key="field.key">
          <label class="field-label">{{ field.label }}</label>
          <select :value="config[field.key]" class="input" @change="onConfigChange(field.key, $event)">
            <option v-if="Number(config[field.key]) < 0" :value="-1" disabled>未设置</option>
            <option v-for="(label, value) in field.options" :key="value" :value="value">{{ label }}</option>
          </select>
        </div>
      </div>
    </t-card>

    <t-dialog
      v-model:visible="editVisible"
      :header="editing >= 0 ? `编辑 ${slots[editing]?.isVfo ? 'VFO' : '频道 ' + editing}` : '编辑频道'"
      width="520px"
      :confirm-btn="'保存'"
      :cancel-btn="'取消'"
      @confirm="saveSlot"
      @cancel="closeEdit"
      @close="closeEdit"
    >
      <div class="form-grid">
        <div><label class="field-label">频率 MHz</label><input v-model="form.freq" class="input" /></div>
        <div><label class="field-label">解调方式</label><select v-model.number="form.demode" class="input"><option v-for="value in group.demodes" :key="value" :value="value">{{ K8.FM_DEMODE_LABELS[value] }}</option></select></div>
        <div v-if="group.demodes.includes(2) || group.demodes.includes(3)"><label class="field-label">BFO 拍频微调</label><input v-model.number="form.bfo" class="input" type="number" /></div>
      </div>
    </t-dialog>

    <t-card :title="`${group.label} 槽位（${slots.length}）`">
      <div v-if="!slots.length" class="muted">尚未读取收音机频道。</div>
      <div v-else class="chips">
        <div v-for="item in slots" :key="item.index" class="slot" :class="{ empty: item.empty, vfo: item.isVfo }">
          <div class="slot-head">
            <span class="mono">{{ item.isVfo ? 'VFO' : String(item.index).padStart(3, '0') }}</span>
            <span class="muted">{{ item.demodeLabel }}</span>
          </div>
          <strong class="mono">{{ item.freq || '-' }}</strong>
          <span v-if="item.showBfo" class="muted mono">BFO {{ item.bfoText }}</span>
          <div class="row">
            <t-button size="small" variant="text" theme="primary" @click="edit(item.index)">编辑</t-button>
            <t-button v-if="!item.empty" size="small" variant="text" theme="danger" @click="clearSlot(item.index)">清空</t-button>
          </div>
        </div>
      </div>
    </t-card>
  </div>
</template>

<style scoped>
.chips { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 10px; }
.slot {
  border: 1px solid var(--uv-line); border-radius: 12px; padding: 11px 12px;
  display: grid; gap: 6px; background: #fff;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.slot:hover { border-color: #cfd8e8; box-shadow: 0 2px 10px rgba(16, 24, 40, .05); }
.slot.empty { background: #fafbfc; color: var(--uv-faint); }
.slot.vfo { border-color: #b9cdf7; background: var(--uv-brand-soft); }
.slot-head { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; color: var(--uv-muted); }
.slot-head .mono { letter-spacing: .04em; }
.slot strong { font-size: 15px; font-weight: 600; letter-spacing: -.01em; }
</style>
