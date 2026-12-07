<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import { runOnce } from '../core/transport/index.js'
import { readVfo, writeVfo } from '../core/operations.js'
import * as session from '../core/session.js'
import K8 from '../core/layout.js'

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
    await runOnce(store.mode, (transport) => readVfo(transport), '读取 VFO')
    refresh()
    MessagePlugin.success('VFO 读取完成')
  } catch (err) { MessagePlugin.error(err.message) }
}

async function write() {
  try {
    await runOnce(store.mode, (transport) => writeVfo(transport), '写入 VFO')
    MessagePlugin.success('VFO 写入完成')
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
  if (!state.vfoRaw) return MessagePlugin.error('请先读取 VFO')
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
  MessagePlugin.success('已保存到本地，请点击“写入 VFO”同步到设备')
}
</script>

<template>
  <div class="page-grid">
    <t-card>
      <template #title>
        <div class="row" style="width:100%">
          <strong>VFO</strong>
          <span class="spacer"></span>
          <t-button size="small" variant="outline" @click="router.push('/channels')">返回信道列表</t-button>
        </div>
      </template>
      <template #actions><TransportSwitch /></template>
      <t-space break-line>
        <t-button theme="primary" :loading="loading" @click="read">读取设备</t-button>
        <t-button class="btn-ink" theme="default" :loading="loading" @click="write">写入设备</t-button>
      </t-space>
      <p class="tips">A/B 两面各 7 组，共 14 个槽位；名称由频段固定，不在记录内。修改只影响本地缓存。</p>
    </t-card>

    <t-card title="VFO 槽位">
      <div v-if="!items.length" class="muted">尚未读取 VFO，请先点击“读取设备”。</div>
      <div v-else class="table-wrap"><table class="grid">
        <thead><tr><th>槽位</th><th>频段</th><th>接收</th><th>发射</th><th>功率</th><th>扫描范围</th><th></th></tr></thead>
        <tbody>
          <tr v-for="(item, index) in items" :key="index">
            <td>{{ item.label }}</td>
            <td class="muted">{{ item.bandRange }}</td>
            <td class="mono">{{ item.rx || '-' }}</td>
            <td class="mono">{{ item.tx || '-' }}</td>
            <td>{{ item.powerLabel }}</td>
            <td class="mono">{{ item.scanStart || '-' }} ~ {{ item.scanEnd || '-' }}</td>
            <td><t-button size="small" variant="text" theme="primary" @click="edit(index)">编辑</t-button></td>
          </tr>
        </tbody>
      </table></div>
    </t-card>

    <t-dialog
      v-model:visible="editVisible"
      :header="editing >= 0 ? `编辑 ${items[editing].label}` : '编辑 VFO'"
      width="560px"
      :confirm-btn="'保存'"
      :cancel-btn="'取消'"
      @confirm="save"
      @cancel="closeEdit"
      @close="closeEdit"
    >
      <div class="form-grid">
        <div><label class="field-label">接收频率 MHz</label><input v-model="form.rx" class="input" /></div>
        <div><label class="field-label">发射频率 MHz</label><input v-model="form.tx" class="input" /></div>
        <div><label class="field-label">功率</label><select v-model.number="form.power" class="input"><option v-for="(label, value) in K8.OPTIONS.power" :key="value" :value="value">{{ label }}</option></select></div>
        <div><label class="field-label">步进</label><select v-model.number="form.step" class="input"><option v-for="(label, value) in K8.OPTIONS.step" :key="value" :value="value">{{ label }}</option></select></div>
        <div><label class="field-label">扫描起始 MHz（留空保留）</label><input v-model="form.scanStart" class="input" /></div>
        <div><label class="field-label">扫描结束 MHz（留空保留）</label><input v-model="form.scanEnd" class="input" /></div>
      </div>
    </t-dialog>
  </div>
</template>

<style scoped>
.grid td:first-child { font-weight: 600; }
</style>
