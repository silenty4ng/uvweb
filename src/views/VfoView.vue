<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import { runOnce } from '../core/transport/index.js'
import { readVfo, writeVfo } from '../core/operations.js'
import * as session from '../core/session.js'
import K8 from '../core/layout.js'
import { tl } from '../i18n'

const { t } = useI18n()
const store = useAppStore()
const router = useRouter()
const items = ref([])
const editing = ref(-1)
const editVisible = ref(false)
const form = reactive({ rx: '', tx: '', power: 1, step: 4, scanStart: '', scanEnd: '' })
const loading = computed(() => store.operation.active)

function refresh() {
  const raw = session.getSession().vfoRaw
  items.value = raw ? K8.decodeVfoList(raw) : []
}
onMounted(refresh)

async function read() {
  try {
    await runOnce(store.mode, (transport) => readVfo(transport), t('ops.readVfo'))
    refresh()
    MessagePlugin.success(t('vfo.readDone'))
  } catch (err) { MessagePlugin.error(err.message) }
}

async function write() {
  try {
    await runOnce(store.mode, async (transport) => {
      await writeVfo(transport)
      await transport.reboot()
    }, t('ops.writeVfo'))
    MessagePlugin.success(`${t('vfo.writeDone')}；${t('device.rebootSent')}`)
  } catch (err) { MessagePlugin.error(err.message) }
}

function edit(index) {
  const item = items.value[index]
  editing.value = index
  Object.assign(form, {
    rx: item.rx || '', tx: item.tx || '', power: item.power ?? 1, step: item.step ?? 4,
    scanStart: item.scanStart || '', scanEnd: item.scanEnd || ''
  })
  editVisible.value = true
}

function closeEdit() {
  editVisible.value = false
  editing.value = -1
}

function save() {
  const state = session.getSession()
  if (!state.vfoRaw) return MessagePlugin.error(t('vfo.notRead'))
  const rxRaw = K8.mhzToRaw(form.rx)
  const txRaw = K8.mhzToRaw(form.tx)
  const raw = new Uint8Array(state.vfoRaw)
  raw.set(K8.encodeVfoSlot(editing.value, {
    rx: form.rx,
    tx: form.tx,
    freqDir: txRaw > rxRaw ? 1 : (txRaw < rxRaw ? 2 : 0),
    power: form.power,
    step: form.step,
    scanStart: form.scanStart,
    scanEnd: form.scanEnd
  }, raw), editing.value * K8.SIZE.vfo)
  session.set({ vfoRaw: raw })
  closeEdit()
  refresh()
  MessagePlugin.success(t('vfo.savedLocal'))
}
</script>

<template>
  <div class="page-grid">
    <t-card>
      <template #title>
        <div class="row" style="width:100%">
          <strong>VFO</strong>
          <span class="spacer"></span>
          <t-button size="small" variant="outline" @click="router.push('/channels')">{{ $t('vfo.back') }}</t-button>
        </div>
      </template>
      <template #actions><TransportSwitch /></template>
      <t-space break-line>
        <t-button theme="primary" :loading="loading" @click="read">{{ $t('common.read') }}</t-button>
        <t-button class="btn-ink" theme="default" :loading="loading" @click="write">{{ $t('common.write') }}</t-button>
      </t-space>
      <p class="tips">{{ $t('vfo.tip') }}</p>
    </t-card>

    <t-card :title="$t('vfo.slotsTitle')">
      <div v-if="!items.length" class="muted">{{ $t('vfo.empty') }}</div>
      <div v-else class="table-wrap"><table class="grid">
        <thead><tr><th>{{ $t('vfo.colSlot') }}</th><th>{{ $t('vfo.colBand') }}</th><th>{{ $t('vfo.colRxFreq') }}</th><th>{{ $t('vfo.colTxFreq') }}</th><th>{{ $t('vfo.colPower') }}</th><th>{{ $t('vfo.colScan') }}</th><th></th></tr></thead>
        <tbody>
          <tr v-for="(item, index) in items" :key="index">
            <td>{{ item.label }}</td>
            <td class="muted">{{ item.bandRange }}</td>
            <td class="mono">{{ item.rx || '-' }}</td>
            <td class="mono">{{ item.tx || '-' }}</td>
            <td>{{ tl(item.powerLabel) }}</td>
            <td class="mono">{{ item.scanStart || '-' }} ~ {{ item.scanEnd || '-' }}</td>
            <td><t-button size="small" variant="text" theme="primary" @click="edit(index)">{{ $t('vfo.edit') }}</t-button></td>
          </tr>
        </tbody>
      </table></div>
    </t-card>

    <t-dialog
      v-model:visible="editVisible"
      :header="editing >= 0 ? $t('vfo.editTitle', { label: items[editing].label }) : $t('vfo.editTitle', { label: 'VFO' })"
      width="560px"
      :confirm-btn="$t('common.save')"
      :cancel-btn="$t('common.cancel')"
      @confirm="save"
      @cancel="closeEdit"
      @close="closeEdit"
    >
      <div class="form-grid">
        <div><label class="field-label">{{ $t('vfo.rxFreq') }}</label><input v-model="form.rx" class="input" /></div>
        <div><label class="field-label">{{ $t('vfo.txFreq') }}</label><input v-model="form.tx" class="input" /></div>
        <div><label class="field-label">{{ $t('vfo.power') }}</label><select v-model.number="form.power" class="input"><option v-for="(label, value) in K8.OPTIONS.power" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('vfo.step') }}</label><select v-model.number="form.step" class="input"><option v-for="(label, value) in K8.OPTIONS.step" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('vfo.scanStart') }}</label><input v-model="form.scanStart" class="input" /></div>
        <div><label class="field-label">{{ $t('vfo.scanEnd') }}</label><input v-model="form.scanEnd" class="input" /></div>
      </div>
    </t-dialog>
  </div>
</template>

<style scoped>
.grid td:first-child { font-weight: 600; }
</style>
