<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import K8 from '../core/layout.js'
import shareCodec from '../core/channel-share.js'
import logoShare from '../core/logo-share.js'
import * as session from '../core/session.js'
import { fetchShare } from '../services/http.js'

/**
 * 分享码接收页：读取数字分享码 → 预览 → 保存到本机。
 * 生成入口在「信道」页（全部 / 单条）与「设置 → 开机图片」页；
 * 逻辑对齐小程序 pages/share：支持 one=1 的链接参数自动读取。
 */
const route = useRoute()
const SLOT_COUNT = K8.TABLES.channel.count
const SLOT_SIZE = K8.TABLES.channel.size

const code = ref('')
const loading = ref(false)
const received = ref('')
const isLogo = ref(false)
const forceLogo = ref(false)
const items = ref([])
const preview = ref([])
const logoBits = ref(null)
const canvas = ref(null)
const saveMode = ref(0)
const targetNo = ref(1)

const count = computed(() => (isLogo.value ? 1 : preview.value.length))
const single = computed(() => !isLogo.value && items.value.length === 1)

function resetResult() {
  items.value = []
  preview.value = []
  logoBits.value = null
  received.value = ''
  isLogo.value = false
}

function applyChannels(text) {
  const list = shareCodec.decode(text)
  const decoded = shareCodec.describe(list)
  items.value = list
  preview.value = decoded
  isLogo.value = false
  logoBits.value = null
  targetNo.value = list.length === 1 ? Number(list[0].index) + 1 : 1
  saveMode.value = 0
}

function applyLogo(text) {
  const bits = logoShare.decode(text)
  logoBits.value = bits
  items.value = []
  preview.value = []
  isLogo.value = true
  nextTick(drawLogo)
}

async function fetchCode() {
  const id = String(code.value || '').replace(/[^0-9]/g, '')
  if (!id) return MessagePlugin.warning('请输入分享码')
  loading.value = true
  try {
    const text = await fetchShare(id)
    resetResult()
    if (forceLogo.value) {
      applyLogo(text)
    } else {
      try {
        applyChannels(text)
      } catch (err) {
        // 信道解不出来时再按开机图片试一次（直接贴图片分享码的场景）
        try { applyLogo(text) } catch (e) { throw err }
      }
    }
    received.value = id
    MessagePlugin.success(isLogo.value ? '已读取开机图片分享码' : `已读取 ${count.value} 条信道`)
  } catch (err) { MessagePlugin.error(err.message) }
  loading.value = false
}

function drawLogo() {
  const el = canvas.value
  if (!el || !logoBits.value) return
  const scale = 4
  const rgba = K8.startLogoToRgba(logoBits.value, scale)
  const ctx = el.getContext('2d')
  const image = ctx.createImageData(el.width, el.height)
  image.data.set(rgba)
  ctx.putImageData(image, 0, 0)
}

function saveLogo() {
  if (!logoBits.value) return MessagePlugin.warning('请先读取分享码')
  session.set({ logo: { bits: logoBits.value } })
  MessagePlugin.success('开机图片已保存到本机，可到「设置 → 开机图片」写入手台')
}

function importChannels() {
  if (!items.value.length) return MessagePlugin.warning('请先读取分享码')
  const state = session.getSession()
  const total = SLOT_COUNT * SLOT_SIZE
  const channels = (state.channels || []).slice()

  let records = state.channelRaw?.records ? new Uint8Array(state.channelRaw.records) : new Uint8Array(total)
  if (records.length < total) {
    const t = new Uint8Array(total)
    t.set(records.slice(0, total))
    records = t
  } else if (records.length > total) {
    records = records.slice(0, total)
  }

  let flags = state.channelRaw?.flags ? new Uint8Array(state.channelRaw.flags) : new Uint8Array(SLOT_COUNT).fill(0xFF)
  if (flags.length < SLOT_COUNT) {
    const t = new Uint8Array(SLOT_COUNT).fill(0xFF)
    t.set(flags.slice(0, SLOT_COUNT))
    flags = t
  } else if (flags.length > SLOT_COUNT) {
    flags = flags.slice(0, SLOT_COUNT)
  }

  const byIndex = new Map(channels.map((ch, i) => [Number(ch.index), i]))
  const used = new Set(channels.map((ch) => Number(ch.index)))
  const compact = !single.value && saveMode.value === 1
  let cursor = Math.max(0, Math.min(SLOT_COUNT - 1, (Number(targetNo.value) || 1) - 1))
  let saved = 0

  items.value.forEach((item) => {
    let target
    if (single.value) target = cursor
    else if (compact) {
      while (cursor < SLOT_COUNT && used.has(cursor)) cursor++
      target = cursor++
    } else target = Number(item.index)
    if (!(target >= 0 && target < SLOT_COUNT)) return
    const ch = K8.decodeChannel(item.raw, target)
    if (byIndex.has(target)) channels[byIndex.get(target)] = ch
    else {
      byIndex.set(target, channels.length)
      channels.push(ch)
    }
    used.add(target)
    records.set(item.raw, target * SLOT_SIZE)
    flags[target] = K8.flagForFreq(ch.rx)
    saved++
  })

  channels.sort((a, b) => Number(a.index) - Number(b.index))
  session.set({ channels, channelRaw: { records, flags } })
  MessagePlugin.success(`已保存 ${saved} 条信道到本地；到「信道」页点“写入设备”下发手台`)
}

// 同一个路由只改 query 时组件不会重新挂载，需要监听链接里的分享码
watch(
  () => [route.query.code, route.query.c, route.query.logo],
  () => {
    forceLogo.value = route.query.logo === '1'
    const fromUrl = String(route.query.code || route.query.c || '').replace(/[^0-9]/g, '')
    if (fromUrl) {
      code.value = fromUrl
      fetchCode()
    }
  },
  { immediate: true }
)
</script>

<template>
  <div class="page-grid cols-2">
    <div class="page-grid">
      <t-card title="读取分享码">
        <p class="tips">输入好友发来的 6–20 位数字分享码。生成入口在「信道」页（全部或单条）和「设置 → 开机图片」页。</p>
        <div class="row">
          <input v-model="code" class="input code-input" placeholder="例如 11712345678" @keyup.enter="fetchCode" />
          <t-button theme="primary" :loading="loading" @click="fetchCode">读取</t-button>
        </div>
        <p class="tips">分享码只包含信道参数或开机图片位图，不含设备信息；保存后仍需到对应页面“写入设备”。</p>
      </t-card>

      <t-card v-if="isLogo && logoBits" title="收到开机图片">
        <p class="tips">128×64 单色位图，确认后存入本机缓存。</p>
        <canvas ref="canvas" width="512" height="256" class="logo-canvas"></canvas>
        <div class="row" style="margin-top:14px">
          <t-button theme="primary" @click="saveLogo">保存到本机</t-button>
          <span v-if="received" class="muted">分享码 {{ received }}</span>
        </div>
      </t-card>

      <t-card v-if="!isLogo && preview.length" :title="`收到 ${count} 条信道`">
        <div class="form-grid">
          <div v-if="single">
            <label class="field-label">保存到信道号（1–999）</label>
            <input v-model.number="targetNo" class="input" type="number" min="1" max="999" />
          </div>
          <div v-else>
            <label class="field-label">保存方式</label>
            <select v-model.number="saveMode" class="input">
              <option :value="0">按原位置导入（覆盖同号信道）</option>
              <option :value="1">从第一个空槽连续导入</option>
            </select>
          </div>
          <div v-if="!single && saveMode === 1">
            <label class="field-label">起始信道号（1–999）</label>
            <input v-model.number="targetNo" class="input" type="number" min="1" max="999" />
          </div>
        </div>
        <div class="row" style="margin-top:14px">
          <t-button theme="primary" @click="importChannels">保存到信道</t-button>
          <span v-if="received" class="muted">分享码 {{ received }}</span>
        </div>
        <p class="tips">保存只写入本机缓存，需到「信道」页点“写入设备”才会下发手台。</p>
      </t-card>
    </div>

    <t-card v-if="!isLogo" :title="`信道预览（${count}）`">
      <div v-if="!preview.length" class="muted">读取分享码后在这里预览。</div>
      <div v-else class="table-wrap"><table class="grid">
        <thead><tr><th>序号</th><th>名称</th><th>收发频率</th><th>功率</th></tr></thead>
        <tbody>
          <tr v-for="ch in preview.slice(0, 50)" :key="ch.index">
            <td class="mono">{{ String(ch.index + 1).padStart(3, '0') }}</td>
            <td>{{ ch.name || '-' }}</td>
            <td class="mono">{{ ch.rx || '-' }} / {{ ch.tx || '-' }}</td>
            <td>{{ ch.powerLabel || ch.power || '-' }}</td>
          </tr>
        </tbody>
      </table></div>
      <p v-if="preview.length > 50" class="tips">仅显示前 50 条，保存时会导入全部 {{ preview.length }} 条。</p>
    </t-card>
  </div>
</template>

<style scoped>
.code-input { width: 240px; }
.logo-canvas {
  margin-top: 12px; width: 512px; max-width: 100%;
  image-rendering: pixelated; border: 1px solid var(--uv-line);
  border-radius: 10px; background: #fff;
}
</style>
