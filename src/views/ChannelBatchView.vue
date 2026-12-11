<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import K8 from '../core/layout.js'
import * as session from '../core/session.js'
import { locale, tl } from '../i18n'

const { t } = useI18n()
const router = useRouter()
const options = K8.OPTIONS
const channels = ref([])
const selected = ref(new Set())
const page = ref(1)
const pageSize = 100

function makeFields(defs) {
  return defs.map((field) => ({ ...field, on: false, value: field.bool ? 1 : 0 }))
}

// 与小程序 pages/channel-batch 的 GROUPS 一致：勾选哪项才改哪项，未勾选保持各信道原值
function buildGroups() {
  return [
    {
      title: t('batch.groupCommon'),
      fields: makeFields([
        { key: 'scanlist', label: t('batch.scanlist'), options: options.scanlist },
        { key: 'bandwidth', label: t('batch.bandwidth'), options: options.bandwidth },
        { key: 'power', label: t('batch.power'), options: options.power },
        { key: 'step', label: t('batch.step'), options: options.step },
        { key: 'squelch', label: t('batch.squelch'), options: options.squelch },
        { key: 'demode', label: t('batch.demode'), options: options.demode },
        { key: 'encryption', label: t('batch.encryption'), options: options.encryption },
        { key: 'pttid', label: t('batch.pttid'), options: options.pttid },
        { key: 'signal', label: t('batch.signal'), options: options.signalSystem }
      ])
    },
    {
      title: t('batch.groupSwitch'),
      fields: makeFields([
        { key: 'busy', label: t('batch.busyLock'), bool: true },
        { key: 'reverse', label: t('batch.reverse'), bool: true },
        { key: 'dtmfDecode', label: t('batch.signalDecode'), bool: true },
        { key: 'aprsSwitch', label: t('batch.aprsRx'), bool: true }
      ])
    },
    {
      title: t('batch.groupAprs'),
      fields: makeFields([
        { key: 'aprsPtt', label: t('batch.aprsPtt'), options: options.aprsPtt },
        { key: 'aprsTxChannel', label: t('batch.aprsTxChannel'), options: options.aprsTxChannel }
      ])
    }
  ]
}

// 必须用 ref 持有：computed 返回的普通对象上的 on/value 修改不会被响应式追踪
const groups = ref(buildGroups())

// 切换语言后重建标签，同时保留已勾选的编辑项与取值
watch(locale, () => {
  const state = new Map()
  groups.value.forEach((group) => {
    group.fields.forEach((field) => state.set(field.key, { on: field.on, value: field.value }))
  })
  groups.value = buildGroups().map((group) => ({
    ...group,
    fields: group.fields.map((field) => ({ ...field, ...(state.get(field.key) || {}) }))
  }))
})

const tone = reactive({
  rx: { on: false, type: 0, ctcIndex: 0, dcsIndex: 0 },
  tx: { on: false, type: 0, ctcIndex: 0, dcsIndex: 0 }
})

const activeCount = computed(() => {
  const fields = groups.value.reduce((n, group) => n + group.fields.filter((field) => field.on).length, 0)
  return fields + (tone.rx.on ? 1 : 0) + (tone.tx.on ? 1 : 0)
})

const visible = computed(() => channels.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const pageCount = computed(() => Math.max(1, Math.ceil(channels.value.length / pageSize)))

function refresh() {
  channels.value = (session.getSession().channels || []).slice().sort((a, b) => Number(a.index) - Number(b.index))
  selected.value = new Set()
  page.value = 1
}
onMounted(refresh)

function toggle(index) {
  const next = new Set(selected.value)
  const key = Number(index)
  if (next.has(key)) next.delete(key); else next.add(key)
  selected.value = next
}
function selectAll() { selected.value = new Set(channels.value.map((ch) => Number(ch.index))) }
function selectNone() { selected.value = new Set() }

function toggleField(field) {
  field.on = !field.on
  // 开关类字段打开勾选后默认选「打开」，与小程序一致
  if (field.on && field.bool && !field.value) field.value = 1
}

function toggleTone(dir) {
  tone[dir].on = !tone[dir].on
}

/** 按亚音类型从标准表取值，与编辑页规则一致 */
function toneValue(t) {
  const type = Number(t.type) || 0
  if (type === 1) return K8.encodeTone(1, options.ctcss[t.ctcIndex] || options.ctcss[0])
  if (type === 2 || type === 3) return K8.encodeTone(type, options.dcs[t.dcsIndex] || options.dcs[0])
  return 0
}

/** 汇总勾选过的参数；没有任何勾选时返回 null */
function collectPatch() {
  const patch = {}
  let count = 0
  groups.value.forEach((group) => {
    group.fields.forEach((field) => {
      if (!field.on) return
      if (field.bool) patch[field.key] = field.value ? 1 : 0
      else if (field.key === 'scanlist') patch.scanlist = K8.indexToScanlist(Number(field.value) || 0)
      else patch[field.key] = Number(field.value) || 0
      count++
    })
  })
  ;['rx', 'tx'].forEach((dir) => {
    const t = tone[dir]
    if (!t.on) return
    patch[`${dir}ToneType`] = Number(t.type) || 0
    patch[`${dir}Tone`] = toneValue(t)
    count++
  })
  return count ? { patch, count } : null
}

function apply() {
  if (!selected.value.size) return MessagePlugin.warning(t('batch.noChannels'))
  const result = collectPatch()
  if (!result) return MessagePlugin.warning(t('batch.noParams'))
  const dialog = DialogPlugin.confirm({
    header: t('batch.confirmTitle'),
    body: t('batch.confirmBody', { m: result.count, n: selected.value.size }),
    onConfirm: () => {
      dialog.hide()
      applyPatch(result.patch)
    }
  })
}

/**
 * 只写入被勾选的字段：以每条信道的原始 64B 为底，其余未勾选/未暴露的字节保持原样。
 */
function applyPatch(patch) {
  const state = session.getSession()
  const size = K8.TABLES.channel.size
  const total = K8.TABLES.channel.count * size
  const raw = state.channelRaw || {}

  let records = raw.records ? new Uint8Array(raw.records) : new Uint8Array(total).fill(0xFF)
  if (records.length < total) {
    const next = new Uint8Array(total).fill(0xFF)
    next.set(records.slice(0, total), 0)
    records = next
  } else if (records.length > total) {
    records = records.slice(0, total)
  }

  let flags = raw.flags ? new Uint8Array(raw.flags) : new Uint8Array(K8.TABLES.flag.count).fill(0xFF)
  if (flags.length < K8.TABLES.flag.count) {
    const next = new Uint8Array(K8.TABLES.flag.count).fill(0xFF)
    next.set(flags.slice(0, K8.TABLES.flag.count), 0)
    flags = next
  } else if (flags.length > K8.TABLES.flag.count) {
    flags = flags.slice(0, K8.TABLES.flag.count)
  }

  let changed = 0
  const list = channels.value.map((ch) => {
    const index = Number(ch.index)
    if (!selected.value.has(index)) return ch
    // 列表展示用的派生字段跟随修改后的参数重算
    const next = K8.decorateChannel({ ...ch, ...patch, index })
    const off = index * size
    records.set(K8.encodeChannel(next, records.slice(off, off + size)), off)
    flags[index] = K8.flagForFreq(next.rx)
    changed++
    return next
  })

  if (!changed) return MessagePlugin.warning(t('batch.nothingToModify'))
  channels.value = list
  session.set({ channels: list, channelRaw: { records, flags } })
  selected.value = new Set()
  MessagePlugin.success(t('batch.applied', { n: changed }))
}
</script>

<template>
  <div class="page-grid">
    <t-card>
      <template #title>
        <div class="row" style="width:100%">
          <strong>{{ $t('batch.title') }}</strong>
          <span class="muted">{{ $t('batch.selected', { sel: selected.size, total: channels.length }) }}</span>
          <span class="spacer"></span>
          <t-button size="small" variant="outline" @click="router.push('/channels')">{{ $t('batch.back') }}</t-button>
        </div>
      </template>
      <p class="tips">{{ $t('batch.tip') }}</p>
      <div class="row">
        <t-button size="small" variant="outline" @click="selectAll">{{ $t('batch.selectAll') }}</t-button>
        <t-button size="small" variant="outline" @click="selectNone">{{ $t('batch.clearSel') }}</t-button>
        <span class="spacer"></span>
        <span class="muted">{{ $t('batch.pageInfo', { page, count: pageCount }) }}</span>
        <t-button size="small" variant="outline" :disabled="page <= 1" @click="page--">{{ $t('channels.prevPage') }}</t-button>
        <t-button size="small" variant="outline" :disabled="page >= pageCount" @click="page++">{{ $t('channels.nextPage') }}</t-button>
      </div>
      <div v-if="!channels.length" class="muted empty">{{ $t('batch.empty') }}</div>
      <div v-else class="chips">
        <label v-for="ch in visible" :key="ch.index" class="chip" :class="{ on: selected.has(Number(ch.index)) }">
          <input type="checkbox" :checked="selected.has(Number(ch.index))" @change="toggle(ch.index)" />
          <span class="mono">{{ String(ch.index + 1).padStart(3, '0') }}</span>
          <span class="chip-name">{{ ch.name || '-' }}</span>
          <span class="chip-meta mono">{{ ch.rx || '' }}</span>
        </label>
      </div>
    </t-card>

    <t-card v-for="group in groups" :key="group.title" :title="group.title">
      <div class="batch-list">
        <div v-for="field in group.fields" :key="field.key" class="batch-row" :class="{ on: field.on }">
          <label class="batch-head">
            <input type="checkbox" :checked="field.on" @change="toggleField(field)" />
            <span>{{ field.label }}</span>
          </label>
          <select v-if="!field.bool" v-model.number="field.value" class="input" :disabled="!field.on">
            <option v-for="(label, value) in field.options" :key="value" :value="value">{{ tl(label) }}</option>
          </select>
          <select v-else v-model.number="field.value" class="input" :disabled="!field.on">
            <option :value="0">{{ $t('common.off') }}</option>
            <option :value="1">{{ $t('common.on') }}</option>
          </select>
        </div>
      </div>
    </t-card>

    <t-card :title="$t('channelEdit.toneTitle')">
      <div class="batch-list">
        <div class="batch-row" :class="{ on: tone.rx.on }">
          <label class="batch-head">
            <input type="checkbox" :checked="tone.rx.on" @change="toggleTone('rx')" />
            <span>{{ $t('batch.decodeTone') }}</span>
          </label>
          <div class="tone-controls">
            <select v-model.number="tone.rx.type" class="input" :disabled="!tone.rx.on">
              <option v-for="(label, value) in options.toneType" :key="value" :value="value">{{ tl(label) }}</option>
            </select>
            <select v-if="tone.rx.type === 1" v-model.number="tone.rx.ctcIndex" class="input" :disabled="!tone.rx.on">
              <option v-for="(item, i) in options.ctcss" :key="item" :value="i">{{ item }} Hz</option>
            </select>
            <select v-else-if="tone.rx.type === 2 || tone.rx.type === 3" v-model.number="tone.rx.dcsIndex" class="input" :disabled="!tone.rx.on">
              <option v-for="(item, i) in options.dcs" :key="item" :value="i">D{{ item }}</option>
            </select>
          </div>
        </div>

        <div class="batch-row" :class="{ on: tone.tx.on }">
          <label class="batch-head">
            <input type="checkbox" :checked="tone.tx.on" @change="toggleTone('tx')" />
            <span>{{ $t('batch.encodeTone') }}</span>
          </label>
          <div class="tone-controls">
            <select v-model.number="tone.tx.type" class="input" :disabled="!tone.tx.on">
              <option v-for="(label, value) in options.toneType" :key="value" :value="value">{{ tl(label) }}</option>
            </select>
            <select v-if="tone.tx.type === 1" v-model.number="tone.tx.ctcIndex" class="input" :disabled="!tone.tx.on">
              <option v-for="(item, i) in options.ctcss" :key="item" :value="i">{{ item }} Hz</option>
            </select>
            <select v-else-if="tone.tx.type === 2 || tone.tx.type === 3" v-model.number="tone.tx.dcsIndex" class="input" :disabled="!tone.tx.on">
              <option v-for="(item, i) in options.dcs" :key="item" :value="i">D{{ item }}</option>
            </select>
          </div>
        </div>
      </div>
    </t-card>

    <t-card>
      <div class="row">
        <span>{{ $t('batch.footer', { n: selected.size, m: activeCount }) }}</span>
        <span class="spacer"></span>
        <t-button theme="primary" :disabled="!selected.size || !activeCount" @click="apply">{{ $t('batch.apply') }}</t-button>
      </div>
    </t-card>
  </div>
</template>

<style scoped>
.chips { display: grid; grid-template-columns: repeat(auto-fill, minmax(184px, 1fr)); gap: 8px; margin-top: 12px; }
.chip {
  display: flex; gap: 8px; align-items: center;
  padding: 9px 11px; border: 1.5px solid var(--uv-line); border-radius: 12px;
  background: var(--uv-paper); font-size: 12.5px; cursor: pointer;
  box-shadow: 0 2px 0 var(--uv-btn-shadow);
  transition: border-color .15s ease, background .15s ease, box-shadow .15s ease;
}
.chip:hover { border-color: rgba(106, 164, 95, .5); background: var(--uv-paper-soft); }
.chip.on {
  background: var(--uv-brand-soft);
  border-color: rgba(106, 164, 95, .45);
  box-shadow: inset 0 0 0 1px rgba(106, 164, 95, .35), 0 2px 0 rgba(106, 164, 95, .2);
}
.chip input { margin: 0; }
.chip-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chip-meta { color: var(--uv-muted); font-size: 11.5px; }
.empty { padding: 16px 0; }

.batch-list { display: grid; }
.batch-row {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(220px, 280px);
  gap: 16px;
  align-items: center;
  padding: 10px 2px;
  border-bottom: 1px solid var(--uv-line-soft);
}
.batch-row:last-child { border-bottom: 0; }
.batch-head { display: flex; align-items: center; gap: 9px; font-size: 13px; color: var(--uv-muted); cursor: pointer; }
.batch-head input { width: 15px; height: 15px; margin: 0; }
.batch-row.on .batch-head { color: var(--uv-text); font-weight: 500; }
.batch-row select:disabled { opacity: .55; cursor: not-allowed; }
.tone-controls { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.tone-controls .input { width: auto; min-width: 118px; }
</style>
