<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import ShareCodePanel from '../components/ShareCodePanel.vue'
import { runOnce } from '../core/transport/index.js'
import { readChannels, writeChannels } from '../core/operations.js'
import {
  exportChannelsExcel, exportTemplateWorkbook, importChannelsExcel, buildChannelRaw
} from '../core/channel-excel.js'
import * as session from '../core/session.js'
import K8 from '../core/layout.js'
import { sortChannels } from '../core/sort.js'
import { tl } from '../i18n'

const { t } = useI18n()
const store = useAppStore()
const router = useRouter()
const channels = ref([])
const flags = ref(new Uint8Array(0))
const page = ref(1)
const pageSize = 100
const loading = computed(() => store.operation.active)
const shareOpen = ref(false)
const shareIndex = ref(null)
const excelBusy = ref(false)
const fileInput = ref(null)
const sortKey = ref('name')
const sortOptions = computed(() => [
  { value: 'name', label: t('sort.name') },
  { value: 'rx', label: t('sort.rx') },
  { value: 'tx', label: t('sort.tx') }
])

const shareTitle = computed(() => (shareIndex.value == null
  ? t('channels.shareTitleAll')
  : t('channels.shareTitleOne', { n: String(shareIndex.value + 1).padStart(3, '0') })))

function openShare(index = null) {
  shareIndex.value = index
  shareOpen.value = true
}

function refresh() {
  const s = session.getSession()
  // 旧缓存/中继导入的数据可能缺少派生的展示字段，统一重算一次
  channels.value = (s.channels || []).map((ch) => K8.decorateChannel({ ...ch }))
  flags.value = s.channelRaw?.flags instanceof Uint8Array
    ? s.channelRaw.flags
    : new Uint8Array(s.channelRaw?.flags || [])
}
onMounted(refresh)

/** 亚音列：数字亚音加 D 前缀；收发不同时同时显示，避免只看接收亚音造成误导 */
function toneText(ch) {
  const fmt = (type, text) => (text ? ((type === 2 || type === 3 ? 'D' : '') + text) : '')
  const rx = fmt(ch.rxToneType, ch.rxToneText)
  const tx = fmt(ch.txToneType, ch.txToneText)
  if (rx && tx && rx !== tx) return t('channels.toneRxTx', { rx, tx })
  return rx || (tx ? t('channels.toneTx', { tx }) : '-')
}

const slots = computed(() => {
  const byIndex = new Map(channels.value.map((ch) => [Number(ch.index), ch]))
  const out = []
  for (let i = 0; i < K8.TABLES.channel.count; i++) {
    const ch = byIndex.get(i)
    out.push(ch || { index: i, empty: true, name: '', rx: '', tx: '' })
  }
  return out
})
const pageCount = computed(() => Math.max(1, Math.ceil(slots.value.length / pageSize)))
const visible = computed(() => slots.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const usedCount = computed(() => channels.value.length)

async function read() {
  try {
    await runOnce(store.mode, (transport) => readChannels(transport, {
      onBlock: (percent) => store.setProgress(percent)
    }), t('channels.opRead'))
    refresh()
    MessagePlugin.success(t('channels.readDone', { n: usedCount.value }))
  } catch (err) { MessagePlugin.error(err.message) }
}

async function write() {
  if (!channels.value.length) return MessagePlugin.warning(t('channels.emptyLocal'))
  try {
    await runOnce(store.mode, async (transport) => {
      await writeChannels(transport, { onBlock: (percent) => store.setProgress(percent) })
      await transport.reboot()
    }, t('channels.opWrite'))
    refresh()
    MessagePlugin.success(`${t('common.writeDone')}；${t('device.rebootSent')}`)
  } catch (err) { MessagePlugin.error(err.message) }
}

function firstFree() {
  for (let i = 0; i < K8.TABLES.channel.count; i++) {
    if (!channels.value.some((ch) => Number(ch.index) === i)) return i
  }
  return -1
}

function add() {
  const index = firstFree()
  if (index < 0) return MessagePlugin.warning(t('channels.slotsFull'))
  router.push(`/channel-edit/${index}`)
}

function edit(index) { router.push(`/channel-edit/${index}`) }

function remove(index) {
  const dialog = DialogPlugin.confirm({
    header: t('channels.deleteTitle'),
    body: t('channels.deleteBody', { n: index + 1 }),
    onConfirm: () => {
      session.set({ channels: channels.value.filter((ch) => Number(ch.index) !== index) })
      dialog.hide()
      refresh()
    }
  })
}

/**
 * 按给定顺序重建 64B 记录与标志表。每项仍带原 index，用于从原始块里
 * 取出该信道的全部字段（含界面未暴露的字段），再整体写到新槽位。
 */
function persistOrder(ordered) {
  const state = session.getSession()
  const size = K8.TABLES.channel.size
  const total = K8.TABLES.channel.count
  const oldRecords = state.channelRaw?.records ? new Uint8Array(state.channelRaw.records) : null

  const records = new Uint8Array(total * size)
  const flags = new Uint8Array(K8.TABLES.flag.count).fill(0xFF)
  const channels = []
  ordered.forEach((slot, i) => {
    if (!slot) return
    const oldIndex = Number(slot.index)
    const base = oldRecords ? oldRecords.slice(oldIndex * size, (oldIndex + 1) * size) : null
    const next = K8.decorateChannel({ ...slot, index: i })
    records.set(K8.encodeChannel(next, base), i * size)
    flags[i] = K8.flagForFreq(next.rx)
    channels.push(next)
  })
  session.set({ channels, channelRaw: { records, flags } })
  refresh()
}

/** 自动排序：按所选字段重排本地缓存，写入设备后生效 */
function applySort(desc = false) {
  if (!channels.value.length) return
  persistOrder(sortChannels(channels.value, sortKey.value, desc))
  page.value = 1
  const keyLabel = sortOptions.value.find((o) => o.value === sortKey.value)?.label || ''
  MessagePlugin.success(t('sort.done', { key: keyLabel, order: t(desc ? 'sort.desc' : 'sort.asc') }))
}

/**
 * 与小程序一致的“插入式”移动：把信道抽出来后插入目标槽位，
 * 目标位置与它之间的信道依次平移，并按新顺序重建原始 64B 与标志表，
 * 保证未在界面暴露的字段跟着信道一起走。
 */
function applyMove(from, to) {
  const total = K8.TABLES.channel.count
  const source = session.getSession().channels || []
  // 999 个槽位保持原位（未使用的空槽为 null），只移动已用信道
  const slots = []
  const byIndex = new Map(source.map((ch) => [Number(ch.index), ch]))
  for (let i = 0; i < total; i++) slots.push(byIndex.get(i) || null)
  const moved = slots.splice(from, 1)[0]
  if (!moved) return false
  slots.splice(to, 0, moved)
  persistOrder(slots)
  MessagePlugin.success(t('channels.reordered'))
  return true
}

function move(index) {
  const input = window.prompt(
    t('channels.movePrompt', { n: index + 1 }),
    String(index + 1)
  )
  if (!input) return
  const to = Number(input) - 1
  if (!Number.isInteger(to) || to < 0 || to >= K8.TABLES.channel.count) return MessagePlugin.error(t('channels.invalidSlot'))
  if (to === index) return
  applyMove(index, to)
}

/* ---------------- 行拖动排序 ---------------- */
const dragFrom = ref(-1)
const dropGap = ref(-1)

function startDrag(ch, event) {
  if (ch.empty) return
  dragFrom.value = Number(ch.index)
  dropGap.value = -1
  const row = event.currentTarget.closest('tr')
  if (row) event.dataTransfer.setDragImage(row, 18, row.offsetHeight / 2)
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', String(ch.index))
}

function dragOverRow(ch, event) {
  if (dragFrom.value < 0) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
  const rect = event.currentTarget.getBoundingClientRect()
  const after = event.clientY > rect.top + rect.height / 2
  const gap = Number(ch.index) + (after ? 1 : 0)
  dropGap.value = Math.max(0, Math.min(gap, K8.TABLES.channel.count))
}

function endDrag() {
  dragFrom.value = -1
  dropGap.value = -1
}

function dropRow(event) {
  event.preventDefault()
  const from = dragFrom.value
  const gap = dropGap.value
  endDrag()
  if (from < 0 || gap < 0) return
  // 落到空隙后，被拖行的最终位置：向下移要减 1（中间行整体上移）
  const to = gap > from ? gap - 1 : gap
  if (to === from) return
  applyMove(from, to)
}

/* ---------------- Excel 导入导出 ---------------- */
function exportExcel() {
  if (!channels.value.length) return MessagePlugin.warning(t('channels.emptyLocal'))
  try {
    // 表头本地化，但始终保留“(字段名)”供再次导入时识别
    const name = exportChannelsExcel(channels.value, { translate: tl })
    MessagePlugin.success(t('channels.excelExported', { n: usedCount.value, name }))
  } catch (err) { MessagePlugin.error(t('channels.excelExportFail', { message: err.message })) }
}

function pickExcel() { fileInput.value?.click() }

function downloadTemplate() {
  try {
    const name = exportTemplateWorkbook({ translate: tl })
    MessagePlugin.success(t('channels.excelTemplateDone', { name }))
  } catch (err) { MessagePlugin.error(t('channels.excelExportFail', { message: err.message })) }
}

async function onExcelFile(event) {
  const input = event.target
  const file = input.files && input.files[0]
  input.value = ''
  if (!file) return
  excelBusy.value = true
  try {
    const { channels: imported, skipped } = await importChannelsExcel(file, {
      existing: channels.value, translate: tl
    })
    if (!imported.length) return MessagePlugin.warning(t('channels.excelNoData'))
    const dialog = DialogPlugin.confirm({
      header: t('channels.excelImportTitle'),
      body: t('channels.excelImportBody', { n: imported.length }),
      onConfirm: () => {
        const merged = channels.value.slice()
        const positions = new Map(merged.map((ch, i) => [Number(ch.index), i]))
        imported.forEach((ch) => {
          const at = positions.get(ch.index)
          if (at == null) {
            positions.set(ch.index, merged.length)
            merged.push(ch)
          } else merged[at] = ch
        })
        merged.sort((a, b) => a.index - b.index)
        session.set({ channels: merged, channelRaw: buildChannelRaw(merged) })
        dialog.hide()
        page.value = 1
        refresh()
        let message = t('channels.excelImported', { n: imported.length })
        if (skipped) message += ' ' + t('channels.excelSkipped', { n: skipped })
        MessagePlugin.success(message)
      }
    })
  } catch (err) {
    MessagePlugin.error(t('channels.excelImportFail', { message: err.message }))
  } finally {
    excelBusy.value = false
  }
}

function clearAll() {
  const dialog = DialogPlugin.confirm({
    header: t('channels.clearTitle'),
    body: t('channels.clearBody'),
    onConfirm: () => {
      session.set({ channels: [], channelRaw: null })
      dialog.hide()
      refresh()
    }
  })
}
</script>

<template>
  <div class="page-grid">
    <t-card>
      <template #title>
        <div class="row" style="width:100%">
          <strong>{{ $t('channels.title') }}</strong>
          <span class="muted">{{ $t('channels.usedCount', { used: usedCount, total: 999 }) }}</span>
        </div>
      </template>
      <template #actions><TransportSwitch /></template>
      <div class="toolbar">
        <div class="tool-group">
          <span class="tool-label">{{ $t('channels.groupDevice') }}</span>
          <t-space size="small">
            <t-button theme="primary" :loading="loading" @click="read">{{ $t('common.read') }}</t-button>
            <t-button class="btn-ink" theme="default" :loading="loading" @click="write">{{ $t('common.write') }}</t-button>
          </t-space>
        </div>
        <div class="tool-group">
          <span class="tool-label">{{ $t('channels.groupEdit') }}</span>
          <t-space size="small">
            <t-button variant="outline" @click="router.push('/channels/batch')">{{ $t('channels.batch') }}</t-button>
            <t-button variant="outline" @click="router.push('/relay')">{{ $t('channels.relayImport') }}</t-button>
          </t-space>
        </div>
        <div class="tool-group">
          <span class="tool-label">{{ $t('channels.groupExcel') }}</span>
          <t-space size="small">
            <t-button variant="outline" :disabled="!usedCount" :loading="excelBusy" @click="exportExcel">{{ $t('channels.excelExport') }}</t-button>
            <t-button variant="outline" :loading="excelBusy" @click="pickExcel">{{ $t('channels.excelImport') }}</t-button>
            <t-button variant="outline" @click="downloadTemplate">{{ $t('channels.excelTemplate') }}</t-button>
            <input ref="fileInput" class="excel-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" @change="onExcelFile" />
          </t-space>
        </div>
        <div class="tool-group tool-group-last">
          <span class="tool-label">{{ $t('channels.groupOther') }}</span>
          <t-space size="small">
            <t-button variant="outline" :disabled="!usedCount" @click="openShare()">{{ $t('channels.shareAll') }}</t-button>
            <t-button theme="danger" variant="text" @click="clearAll">{{ $t('channels.clearLocal') }}</t-button>
          </t-space>
        </div>
      </div>
      <p class="tips">{{ $t('channels.tips') }}</p>
      <p class="tips">{{ $t('channels.excelTips') }}</p>
    </t-card>

    <t-card v-if="shareOpen" :title="shareTitle">
      <template #actions>
        <t-button size="small" variant="text" @click="shareOpen = false">{{ $t('common.close') }}</t-button>
      </template>
      <ShareCodePanel kind="channels" :only-index="shareIndex" />
    </t-card>

    <t-card>
      <div class="row pager">
        <t-button size="small" variant="outline" :disabled="page <= 1" @click="page--">{{ $t('channels.prevPage') }}</t-button>
        <span class="pager-num">{{ $t('channels.pageInfo', { page, pages: pageCount }) }}</span>
        <t-button size="small" variant="outline" :disabled="page >= pageCount" @click="page++">{{ $t('channels.nextPage') }}</t-button>
        <span class="muted">{{ $t('channels.showing', { from: (page - 1) * pageSize + 1, to: Math.min(page * pageSize, slots.length) }) }}</span>
        <div class="pager-sort" :title="$t('sort.title')">
          <select v-model="sortKey" class="input short" :aria-label="$t('sort.by')">
            <option v-for="opt in sortOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <t-button size="small" variant="outline" :disabled="!usedCount" @click="applySort(false)">{{ $t('sort.asc') }}</t-button>
          <t-button size="small" variant="outline" :disabled="!usedCount" @click="applySort(true)">{{ $t('sort.desc') }}</t-button>
        </div>
      </div>
      <div class="table-wrap">
      <table class="grid">
        <thead><tr><th class="drag-col"></th><th>{{ $t('channels.colIndex') }}</th><th>{{ $t('channels.colName') }}</th><th>{{ $t('channels.colRx') }}</th><th>{{ $t('channels.colTx') }}</th><th>{{ $t('channels.colPower') }}</th><th>{{ $t('channels.colTone') }}</th><th>{{ $t('channels.colActions') }}</th></tr></thead>
        <tbody>
          <tr
            v-for="ch in visible"
            :key="ch.index"
            :class="{
              empty: ch.empty,
              dragging: dragFrom === Number(ch.index),
              'drop-before': dropGap === Number(ch.index),
              'drop-after': dropGap === Number(ch.index) + 1
            }"
            @dragover="dragOverRow(ch, $event)"
            @drop="dropRow($event)"
          >
            <td class="drag-col">
              <span
                v-if="!ch.empty"
                class="drag-handle"
                draggable="true"
                :title="$t('channels.dragHandle')"
                @dragstart="startDrag(ch, $event)"
                @dragend="endDrag"
              ></span>
            </td>
            <td class="mono">{{ String(ch.index + 1).padStart(3, '0') }}</td>
            <td>{{ ch.name || '-' }}</td>
            <td class="mono">{{ ch.rx || '-' }}</td>
            <td class="mono">{{ ch.tx || '-' }}</td>
            <td>{{ tl(ch.powerLabel) || (ch.empty ? '-' : ch.power) }}</td>
            <td class="mono">{{ toneText(ch) }}</td>
            <td>
              <t-space size="small">
                <t-button size="small" variant="text" theme="primary" @click="edit(ch.index)">{{ ch.empty ? $t('channels.add') : $t('common.edit') }}</t-button>
                <t-button v-if="!ch.empty" size="small" variant="text" @click="openShare(ch.index)">{{ $t('channels.shareBtn') }}</t-button>
                <t-button v-if="!ch.empty" size="small" variant="text" @click="move(ch.index)">{{ $t('channels.move') }}</t-button>
                <t-button v-if="!ch.empty" size="small" variant="text" theme="danger" @click="remove(ch.index)">{{ $t('common.delete') }}</t-button>
              </t-space>
            </td>
          </tr>
        </tbody>
      </table>
      </div>
    </t-card>
  </div>
</template>

<style scoped>
.excel-file { display: none; }
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 14px 18px;
  padding: 2px 0 12px;
}
.tool-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-inline-end: 18px;
  border-inline-end: 1px solid var(--uv-line-soft);
}
.tool-group-last { padding-inline-end: 0; border-inline-end: 0; }
.tool-label {
  color: var(--uv-faint);
  font-size: 11px;
  letter-spacing: .06em;
}
@media (max-width: 720px) {
  .tool-group { width: 100%; padding-inline-end: 0; border-inline-end: 0; }
  .tool-group :deep(.t-space) { display: flex; flex-wrap: wrap; max-width: 100%; }
  .tool-group :deep(.t-space-item) { max-width: 100%; }
}
.pager { padding: 2px 2px 14px; gap: 12px; }
.pager-sort { display: flex; align-items: center; gap: 8px; margin-inline-start: auto; }
.pager-sort select.input { height: 30px; padding: 0 8px; }
.pager-num { color: var(--uv-muted); font-size: 12.5px; }
.pager-num strong { color: var(--uv-ink); font-weight: 600; }
.drag-col { width: 24px; padding-left: 8px; padding-right: 0; }
.drag-handle {
  display: inline-block;
  width: 10px;
  height: 16px;
  cursor: grab;
  color: var(--uv-faint);
  background-image: radial-gradient(currentColor 1px, transparent 1.3px);
  background-size: 5px 5px;
  background-position: 1px 2px;
  background-repeat: repeat;
}
.drag-handle:active { cursor: grabbing; }
.grid tbody tr.dragging td { opacity: .45; }
.grid tbody tr.drop-before td { box-shadow: inset 0 2px 0 var(--uv-brand); }
.grid tbody tr.drop-after td { box-shadow: inset 0 -2px 0 var(--uv-brand); }
</style>
