<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import K8 from '../core/layout.js'
import * as session from '../core/session.js'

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
const groups = ref([
  {
    title: '常用参数',
    fields: makeFields([
      { key: 'scanlist', label: '所属扫描列表', options: options.scanlist },
      { key: 'bandwidth', label: '带宽', options: options.bandwidth },
      { key: 'power', label: '功率', options: options.power },
      { key: 'step', label: '步进频率', options: options.step },
      { key: 'squelch', label: '静噪', options: options.squelch },
      { key: 'demode', label: '解调方式', options: options.demode },
      { key: 'encryption', label: '加密', options: options.encryption },
      { key: 'pttid', label: 'PTTID', options: options.pttid },
      { key: 'signal', label: '信令系统', options: options.signalSystem }
    ])
  },
  {
    title: '开关',
    fields: makeFields([
      { key: 'busy', label: '繁忙禁发', bool: true },
      { key: 'reverse', label: '倒频', bool: true },
      { key: 'dtmfDecode', label: '信令解码', bool: true },
      { key: 'aprsSwitch', label: 'APRS 接收', bool: true }
    ])
  },
  {
    title: 'APRS',
    fields: makeFields([
      { key: 'aprsPtt', label: 'APRS PTT 控制', options: options.aprsPtt },
      { key: 'aprsTxChannel', label: 'APRS 发射信道', options: options.aprsTxChannel }
    ])
  }
])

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
  if (!selected.value.size) return MessagePlugin.warning('请先勾选信道')
  const result = collectPatch()
  if (!result) return MessagePlugin.warning('请至少勾选一项要修改的参数')
  const dialog = DialogPlugin.confirm({
    header: '批量修改确认',
    body: `将 ${result.count} 项参数应用到 ${selected.value.size} 条已选信道（仅修改本地缓存）。之后需回到信道页点击“写入设备”下发手台。`,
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

  if (!changed) return MessagePlugin.warning('没有可修改的信道')
  channels.value = list
  session.set({ channels: list, channelRaw: { records, flags } })
  selected.value = new Set()
  MessagePlugin.success(`已修改 ${changed} 条本地信道`)
}
</script>

<template>
  <div class="page-grid">
    <t-card>
      <template #title>
        <div class="row" style="width:100%">
          <strong>批量修改</strong>
          <span class="muted">已选 {{ selected.size }} / {{ channels.length }} 条</span>
          <span class="spacer"></span>
          <t-button size="small" variant="outline" @click="router.push('/channels')">返回信道列表</t-button>
        </div>
      </template>
      <p class="tips">勾选信道与要修改的参数后应用：只写入已勾选的参数，未勾选项保持各信道原值。修改只落在本地缓存，需回到信道页点“写入设备”才会下发手台。</p>
      <div class="row">
        <t-button size="small" variant="outline" @click="selectAll">全选信道</t-button>
        <t-button size="small" variant="outline" @click="selectNone">清空选择</t-button>
        <span class="spacer"></span>
        <span class="muted">第 {{ page }} / {{ pageCount }} 页</span>
        <t-button size="small" variant="outline" :disabled="page <= 1" @click="page--">上一页</t-button>
        <t-button size="small" variant="outline" :disabled="page >= pageCount" @click="page++">下一页</t-button>
      </div>
      <div v-if="!channels.length" class="muted empty">本地没有信道，请先回到信道页从手台同步。</div>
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
            <option v-for="(label, value) in field.options" :key="value" :value="value">{{ label }}</option>
          </select>
          <select v-else v-model.number="field.value" class="input" :disabled="!field.on">
            <option :value="0">关闭</option>
            <option :value="1">打开</option>
          </select>
        </div>
      </div>
    </t-card>

    <t-card title="亚音">
      <div class="batch-list">
        <div class="batch-row" :class="{ on: tone.rx.on }">
          <label class="batch-head">
            <input type="checkbox" :checked="tone.rx.on" @change="toggleTone('rx')" />
            <span>解码亚音</span>
          </label>
          <div class="tone-controls">
            <select v-model.number="tone.rx.type" class="input" :disabled="!tone.rx.on">
              <option v-for="(label, value) in options.toneType" :key="value" :value="value">{{ label }}</option>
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
            <span>编码亚音</span>
          </label>
          <div class="tone-controls">
            <select v-model.number="tone.tx.type" class="input" :disabled="!tone.tx.on">
              <option v-for="(label, value) in options.toneType" :key="value" :value="value">{{ label }}</option>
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
        <span><strong>{{ selected.size }}</strong> 条信道已选 · {{ activeCount }} 项参数将写入</span>
        <span class="spacer"></span>
        <t-button theme="primary" :disabled="!selected.size || !activeCount" @click="apply">应用修改</t-button>
      </div>
    </t-card>
  </div>
</template>

<style scoped>
.chips { display: grid; grid-template-columns: repeat(auto-fill, minmax(184px, 1fr)); gap: 8px; margin-top: 12px; }
.chip {
  display: flex; gap: 8px; align-items: center;
  padding: 9px 11px; border: 1px solid var(--uv-line); border-radius: 10px;
  background: #fff; font-size: 12.5px; cursor: pointer;
  transition: border-color .15s ease, background .15s ease, box-shadow .15s ease;
}
.chip:hover { border-color: #c9d5ee; background: #fafcff; }
.chip.on {
  background: var(--uv-brand-soft);
  border-color: #b9cdf7;
  box-shadow: inset 0 0 0 1px #b9cdf7;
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
