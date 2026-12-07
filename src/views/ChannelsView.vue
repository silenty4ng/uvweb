<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import ShareCodePanel from '../components/ShareCodePanel.vue'
import { runOnce } from '../core/transport/index.js'
import { readChannels, writeChannels } from '../core/operations.js'
import * as session from '../core/session.js'
import K8 from '../core/layout.js'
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
    await runOnce(store.mode, (transport) => writeChannels(transport, {
      onBlock: (percent) => store.setProgress(percent)
    }), t('channels.opWrite'))
    refresh()
    MessagePlugin.success(t('common.writeDone'))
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
 * 与小程序一致的“插入式”移动：把信道抽出来后插入目标槽位，
 * 目标位置与它之间的信道依次平移，并按新顺序重建原始 64B 与标志表，
 * 保证未在界面暴露的字段跟着信道一起走。
 */
function applyMove(from, to) {
  const state = session.getSession()
  const size = K8.TABLES.channel.size
  const total = K8.TABLES.channel.count
  const source = state.channels || []
  const oldRecords = state.channelRaw?.records ? new Uint8Array(state.channelRaw.records) : null

  // 999 个槽位保持原位（未使用的空槽为 null），只移动已用信道
  const slots = []
  const byIndex = new Map(source.map((ch) => [Number(ch.index), ch]))
  for (let i = 0; i < total; i++) slots.push(byIndex.get(i) || null)
  const moved = slots.splice(from, 1)[0]
  if (!moved) return false
  slots.splice(to, 0, moved)

  const records = new Uint8Array(total * size)
  const flags = new Uint8Array(K8.TABLES.flag.count).fill(0xFF)
  const channels = []
  slots.forEach((slot, i) => {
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
          <span class="spacer"></span>
          <TransportSwitch />
        </div>
      </template>
      <t-space break-line>
        <t-button theme="primary" :loading="loading" @click="read">{{ $t('common.read') }}</t-button>
        <t-button class="btn-ink" theme="default" :loading="loading" @click="write">{{ $t('common.write') }}</t-button>
        <t-button variant="outline" @click="router.push('/channels/batch')">{{ $t('channels.batch') }}</t-button>
        <t-button variant="outline" :disabled="!usedCount" @click="openShare()">{{ $t('channels.shareAll') }}</t-button>
        <t-button variant="outline" @click="router.push('/vfo')">VFO</t-button>
        <t-button variant="outline" @click="router.push('/relay')">{{ $t('channels.relayImport') }}</t-button>
        <t-button theme="danger" variant="text" @click="clearAll">{{ $t('channels.clearLocal') }}</t-button>
      </t-space>
      <p class="tips">{{ $t('channels.tips') }}</p>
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
.pager { padding: 2px 2px 14px; gap: 12px; }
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
