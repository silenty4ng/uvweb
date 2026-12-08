<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { MessagePlugin } from 'tdesign-vue-next'
import K8 from '../core/layout.js'
import * as session from '../core/session.js'
import { fetchRegions, fetchAllRelays } from '../services/http.js'
import { tl } from '../i18n'

const { t } = useI18n()
const router = useRouter()
const provinces = ref([])
const cities = ref([])
const provinceCode = ref('')
const cityCode = ref('')
const relays = ref([])
const keyword = ref('')
const loading = ref(false)
const importState = reactive({ start: 1, overwrite: false, power: 0 })
const selected = ref(new Set())

const filtered = computed(() => {
  const text = keyword.value.trim().toLowerCase()
  if (!text) return relays.value
  return relays.value.filter((item) => [item.name, item.rx, item.tx, item.remark, item.username]
    .some((value) => String(value || '').toLowerCase().includes(text)))
})
const filteredSelected = computed(() => filtered.value.filter((item) => selected.value.has(item.id)).length)
const allSelected = computed(() => filtered.value.length > 0 && filteredSelected.value === filtered.value.length)

/** 信道名称字段只有 16 字节（非 ASCII 字符按 2 字节估算），超长会在写入时被截断 */
function safeName(name) {
  let out = ''
  let bytes = 0
  for (const ch of Array.from(String(name || ''))) {
    const size = ch.codePointAt(0) <= 0x7F ? 1 : 2
    if (bytes + size > 16) break
    out += ch
    bytes += size
  }
  return out || t('relay.defaultName')
}

/** 已占用插槽只看本地信道列表：本地删除的信道应立即释放，设备标志位只负责写入 */
function freeSlotsFrom(startIndex) {
  const used = new Set((session.getSession().channels || []).map((ch) => Number(ch.index)))
  let available = 0
  for (let i = startIndex; i < K8.TABLES.channel.count; i++) {
    if (importState.overwrite || !used.has(i)) available++
  }
  return available
}

const importHint = computed(() => {
  const n = Number(importState.start)
  if (!Number.isInteger(n) || n < 1 || n > K8.TABLES.channel.count) {
    return t('relay.channelRange', { n: K8.TABLES.channel.count })
  }
  const available = freeSlotsFrom(n - 1)
  const count = selected.value.size
  let hint = t('relay.importHint', { n: String(n).padStart(3, '0'), m: available })
  if (count && available < count) hint += t('relay.importHintFull', { m: available })
  return hint
})

onMounted(async () => {
  importState.start = firstFree()
  try { provinces.value = await fetchRegions() } catch (err) { MessagePlugin.error(err.message) }
})

function onProvince() {
  const province = provinces.value.find((item) => String(item.code) === String(provinceCode.value))
  cities.value = (province?.children || []).map((city) => ({ code: city.code, name: city.name }))
  cityCode.value = cities.value[0]?.code || ''
  selected.value = new Set()
}

function toneTypeOf(css) {
  const text = String(css || '').trim()
  if (!text || text === '0' || /^无$/i.test(text)) return 0
  if (/^\d+(\.\d+)?$/.test(text)) return 1
  if (/^[0-7]{3}$/.test(text)) return 2
  return 0
}

async function search() {
  if (!provinceCode.value) return MessagePlugin.warning(t('relay.selectProvinceFirst'))
  loading.value = true
  try {
    const query = { province: provinceCode.value, mode: 'FM' }
    if (cityCode.value) query.city = cityCode.value
    const list = await fetchAllRelays(query)
    relays.value = list.filter((item) => String(item.mode || '').toUpperCase() === 'FM').map((item) => {
      const rxNum = parseFloat(item.frequency_rx)
      const txNum = parseFloat(item.frequency_tx)
      return {
        id: item.id,
        name: item.name || '',
        rx: String(item.frequency_rx || ''),
        tx: String(item.frequency_tx || ''),
        css: String(item.tone || ''),
        remark: String(item.notes || item.address || ''),
        username: item.callsign || item.owner_name || '',
        freqDir: isFinite(rxNum) && isFinite(txNum) ? (txNum > rxNum ? 1 : (txNum < rxNum ? 2 : 0)) : 0,
        toneType: toneTypeOf(item.tone)
      }
    })
    selected.value = new Set()
    MessagePlugin.success(t('relay.found', { n: relays.value.length }))
  } catch (err) { MessagePlugin.error(err.message) }
  loading.value = false
}

function toggle(id) {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id); else next.add(id)
  selected.value = next
}

/** 全选 / 取消全选当前筛选结果（与小程序一致：只作用于 filtered） */
function toggleAll() {
  const next = new Set(selected.value)
  const target = !allSelected.value
  filtered.value.forEach((item) => { if (target) next.add(item.id); else next.delete(item.id) })
  selected.value = next
}

function firstFree() {
  const used = new Set((session.getSession().channels || []).map((ch) => Number(ch.index)))
  for (let i = 0; i < K8.TABLES.channel.count; i++) if (!used.has(i)) return i + 1
  return 1
}

function importSelected() {
  const list = relays.value.filter((item) => selected.value.has(item.id))
  if (!list.length) return MessagePlugin.warning(t('relay.selectRelayFirst'))
  const total = K8.TABLES.channel.count
  const start = Number(importState.start)
  if (!Number.isInteger(start) || start < 1 || start > total) {
    return MessagePlugin.warning(t('relay.channelRangeErr', { n: total }))
  }
  const channels = (session.getSession().channels || []).slice()
  const raw = session.getSession().channelRaw || {}
  const recordSize = total * K8.TABLES.channel.size
  let records = raw.records ? new Uint8Array(raw.records) : new Uint8Array(recordSize).fill(0xFF)
  // 旧缓存可能长度不足，先归一化，避免 records.set 越界
  if (records.length !== recordSize) {
    const next = new Uint8Array(recordSize).fill(0xFF)
    next.set(records.slice(0, recordSize), 0)
    records = next
  }
  const power = Number(importState.power) || 0
  let cursor = start - 1
  let count = 0
  list.forEach((item) => {
    let index = -1
    if (importState.overwrite) {
      if (cursor < total) index = cursor++
    } else {
      // 只避开本地已有信道；设备标志位可能残留已删除的信道，不能作为占用依据
      while (cursor < total) {
        if (!channels.some((ch) => Number(ch.index) === cursor)) { index = cursor++; break }
        cursor++
      }
    }
    if (index < 0 || index >= total) return
    if (importState.overwrite) {
      for (let i = channels.length - 1; i >= 0; i--) if (Number(channels[i].index) === index) channels.splice(i, 1)
    }
    const ch = K8.decorateChannel({
      index,
      relayId: 'rr:' + item.id,
      relaySource: 'rr.vicicode.cn',
      name: safeName(item.name),
      rx: item.rx, tx: item.tx,
      freqDir: item.freqDir,
      rxToneType: 0, txToneType: item.toneType, txTone: K8.encodeTone(item.toneType, item.css),
      relayTone: item.css, bandwidth: 0, power, step: 4, squelch: 4,
      encryption: 0, pttid: 0, remark: item.remark
    })
    channels.push(ch)
    records.set(K8.encodeChannel(ch), index * K8.TABLES.channel.size)
    count++
  })
  if (!count) return MessagePlugin.warning(t('relay.noSlots'))

  channels.sort((a, b) => a.index - b.index)
  // 标志表完全按本地信道重建，清掉已删除信道和旧导入留下的残留标志
  const flags = new Uint8Array(K8.TABLES.flag.count).fill(0xFF)
  channels.forEach((ch) => {
    const index = Number(ch.index)
    if (index >= 0 && index < total) flags[index] = K8.flagForFreq(ch.rx)
  })
  session.set({ channels, channelRaw: { records, flags } })
  importState.start = firstFree()
  selected.value = new Set()
  const skipped = list.length - count
  MessagePlugin.success(t('relay.imported', { n: count }) + (skipped ? t('relay.importedPartial', { m: skipped }) : ''))
}
</script>

<template>
  <div class="page-grid">
    <t-card>
      <template #title>
        <div class="row" style="width:100%">
          <strong>{{ $t('relay.title') }}</strong>
          <span class="spacer"></span>
          <t-button size="small" variant="outline" @click="router.push('/channels')">{{ $t('relay.back') }}</t-button>
        </div>
      </template>
      <div class="form-grid">
        <div><label class="field-label">{{ $t('relay.province') }}</label><select v-model="provinceCode" class="input" @change="onProvince"><option value="">{{ $t('relay.selectProvince') }}</option><option v-for="p in provinces" :key="p.code" :value="p.code">{{ p.name }}</option></select></div>
        <div><label class="field-label">{{ $t('relay.city') }}</label><select v-model="cityCode" class="input"><option value="">{{ $t('relay.wholeProvince') }}</option><option v-for="c in cities" :key="c.code" :value="c.code">{{ c.name }}</option></select></div>
        <div><label class="field-label">{{ $t('common.search') }}</label><input v-model="keyword" class="input" :placeholder="$t('relay.searchPlaceholder')" /></div>
      </div>
      <div class="row" style="margin-top:14px"><t-button theme="primary" :loading="loading" @click="search">{{ $t('relay.search') }}</t-button></div>
    </t-card>

    <t-card :title="$t('relay.importTitle')">
      <div class="form-grid">
        <div><label class="field-label">{{ $t('relay.startChannel') }}</label><input v-model.number="importState.start" class="input" type="number" min="1" max="999" /></div>
        <div><label class="field-label">{{ $t('relay.power') }}</label><select v-model.number="importState.power" class="input"><option v-for="(label, value) in K8.OPTIONS.power" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('relay.overwrite') }}</label><select v-model="importState.overwrite" class="input"><option :value="false">{{ $t('relay.no') }}</option><option :value="true">{{ $t('relay.yes') }}</option></select></div>
      </div>
      <p class="tips">{{ importHint }}</p>
      <div class="row">
        <t-button theme="primary" variant="outline" :disabled="!selected.size" @click="importSelected">{{ $t('relay.importButton', { n: selected.size }) }}</t-button>
        <span class="muted">{{ $t('relay.importMuted', { n: selected.size }) }}</span>
      </div>
    </t-card>

    <t-card :title="$t('relay.listTitle', { n: filtered.length })">
      <template #actions>
        <div class="row">
          <span class="muted">{{ $t('relay.selectedCount', { n: selected.size }) }}</span>
          <t-button size="small" variant="outline" :disabled="!filtered.length" @click="toggleAll">{{ allSelected ? $t('relay.clearAll') : $t('relay.all') }}</t-button>
        </div>
      </template>
      <div v-if="!relays.length" class="muted">{{ $t('relay.empty') }}</div>
      <div v-else-if="!filtered.length" class="muted">{{ $t('relay.emptySearch', { kw: keyword }) }}</div>
      <div v-else class="table-wrap"><table class="grid">
        <thead><tr><th></th><th>{{ $t('relay.colName') }}</th><th>{{ $t('relay.colRx') }}</th><th>{{ $t('relay.colTx') }}</th><th>{{ $t('relay.colTone') }}</th><th>{{ $t('relay.colNote') }}</th></tr></thead>
        <tbody>
          <tr v-for="item in filtered" :key="item.id" :class="{ picked: selected.has(item.id) }" @click="toggle(item.id)">
            <td @click.stop><input type="checkbox" :checked="selected.has(item.id)" @change="toggle(item.id)" /></td>
            <td>{{ item.name }}</td><td class="mono">{{ item.rx }}</td><td class="mono">{{ item.tx }}</td>
            <td class="mono">{{ item.css || '-' }}</td><td class="muted">{{ item.remark }}</td>
          </tr>
        </tbody>
      </table></div>
    </t-card>
  </div>
</template>

<style scoped>
.table-wrap { margin-bottom: 0; }
.grid td:first-child { width: 44px; text-align: center; }
.grid tbody tr { cursor: pointer; }
.grid tbody tr.picked td { background: var(--uv-brand-soft); }
.grid tbody tr.picked:hover td { background: #e4edfe; }
</style>
