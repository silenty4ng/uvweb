<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import channelShare from '../core/channel-share.js'
import logoShare from '../core/logo-share.js'
import * as session from '../core/session.js'
import { publishShare, checkShareReview } from '../services/http.js'

/**
 * 分享码生成面板：信道页（全部 / 单条）与开机图片页共用。
 * 逻辑对齐小程序 pages/share：隐私勾选 → 打包 → 上传 → （图片异步审核）→ 数字分享码。
 */
const props = defineProps({
  kind: { type: String, default: 'channels' },  // channels | logo
  onlyIndex: { type: Number, default: null },
  bits: { type: Object, default: null }
})

const privacy = ref(false)
const publishing = ref(false)
const reviewing = ref(false)
const code = ref('')
const error = ref('')
const isLogo = computed(() => props.kind === 'logo')

const sourceCount = computed(() => {
  if (isLogo.value) return props.bits && props.bits.length === logoShare.BITMAP_SIZE ? 1 : 0
  const all = session.getSession().channels || []
  const list = props.onlyIndex == null ? all : all.filter((ch) => Number(ch.index) === props.onlyIndex)
  return list.length
})

const sourceLabel = computed(() => {
  if (isLogo.value) {
    return sourceCount.value
      ? '将打包本机开机图片（128×64 单色位图）'
      : '本机暂无可分享的开机图片，请先读取或上传图片'
  }
  if (!sourceCount.value) return '本机暂无可分享的信道'
  return props.onlyIndex == null
    ? `将打包本机全部 ${sourceCount.value} 条信道`
    : `将打包第 ${props.onlyIndex + 1} 号信道的 1 条数据`
})

let timer = 0
let stopped = false

function stopReview() {
  stopped = true
  if (timer) { clearTimeout(timer); timer = 0 }
}
onBeforeUnmount(stopReview)

/** 开机图片走服务端异步审核：轮询到 pass 才拿码（最多 60 次，1s 一次） */
function waitReview(traceId) {
  reviewing.value = true
  stopped = false
  return new Promise((resolve, reject) => {
    let tries = 0
    const tick = async () => {
      if (stopped) return resolve()
      if (tries >= 60) return reject(new Error('图片审核超时，请稍后重试'))
      tries++
      try {
        const result = await checkShareReview(traceId)
        if (stopped) return resolve()
        if (result.status === 'pass') {
          code.value = result.code
          reviewing.value = false
          return resolve()
        }
        timer = setTimeout(tick, 1000)
      } catch (err) {
        reject(err)
      }
    }
    tick()
  })
}

async function generate() {
  if (!privacy.value) return MessagePlugin.warning('请先勾选同意隐私说明')
  if (!sourceCount.value) return MessagePlugin.warning(isLogo.value ? '请先读取或上传开机图片' : '本机没有可分享的信道')
  code.value = ''
  error.value = ''
  publishing.value = true
  stopReview()
  stopped = false
  try {
    const payload = isLogo.value
      ? logoShare.encode(new Uint8Array(props.bits))
      : channelShare.buildPayload(session.getSession(), props.onlyIndex).payload
    const result = await publishShare(payload)
    if (result.pending) {
      await waitReview(result.traceId)
      if (!code.value && !error.value) MessagePlugin.warning('审核还在进行，可稍后重试')
    } else {
      code.value = result.code
    }
    if (code.value) MessagePlugin.success(`分享码：${code.value}`)
  } catch (err) {
    error.value = err.message
    MessagePlugin.error(err.message)
  } finally {
    publishing.value = false
    reviewing.value = false
  }
}

async function copyCode() {
  if (!code.value) return
  try {
    await navigator.clipboard.writeText(code.value)
    MessagePlugin.success('分享码已复制')
  } catch (e) { MessagePlugin.error('复制失败：' + e.message) }
}

async function copyLink() {
  if (!code.value) return
  const url = `${location.origin}${location.pathname}#/share?code=${code.value}${isLogo.value ? '&logo=1' : ''}`
  try {
    await navigator.clipboard.writeText(url)
    MessagePlugin.success('导入链接已复制')
  } catch (e) { MessagePlugin.error('复制失败：' + e.message) }
}
</script>

<template>
  <div class="share-panel">
    <p class="tips">{{ sourceLabel }}</p>

    <div class="privacy">
      <strong class="privacy-title">隐私说明</strong>
      <p>{{ isLogo
        ? '生成分享码时，本机开机图片的 1024B 单色位图会被压缩编码后上传至服务器，换取一串数字分享码。'
        : '生成分享码时，所选信道的频率、亚音、功率等参数会被压缩编码后上传至服务器，换取一串数字分享码。' }}</p>
      <p>不会上传设备 ID、位置信息、短信、联系人或其他手台数据。分享码不含个人隐私，但任何获得该码的人都能读取并导入这些参数，请勿在公开场合分享。</p>
      <label class="consent">
        <input v-model="privacy" type="checkbox" />
        <span>我已阅读并同意上述说明</span>
      </label>
    </div>

    <div class="row">
      <t-button
        theme="primary"
        :disabled="!privacy || !sourceCount || publishing || reviewing"
        :loading="publishing || reviewing"
        @click="generate"
      >{{ reviewing ? '图片审核中…' : (publishing ? '生成中…' : (code ? '重新生成分享码' : '生成分享码')) }}</t-button>
      <span v-if="reviewing" class="muted">图片已提交安全审核，通过后会自动生成分享码，请稍候。</span>
    </div>

    <p v-if="error" class="share-error">{{ error }}</p>

    <template v-if="code">
      <button type="button" class="code-box" @click="copyCode">
        <strong class="mono">{{ code }}</strong>
        <span class="muted">点击复制</span>
      </button>
      <div class="row">
        <t-button size="small" variant="outline" @click="copyCode">复制分享码</t-button>
        <t-button size="small" variant="text" @click="copyLink">复制导入链接</t-button>
      </div>
      <p class="tips">把这串数字发给好友，对方在「分享码」页输入即可导入；导出链接会带上分享码与类型。</p>
    </template>
  </div>
</template>

<style scoped>
.share-panel { display: grid; gap: 12px; }
.privacy {
  padding: 12px 14px;
  border: 1px solid var(--uv-line);
  border-radius: 10px;
  background: #fafbfc;
  display: grid;
  gap: 6px;
  font-size: 12.5px;
  color: var(--uv-muted);
  line-height: 1.65;
}
.privacy-title { font-size: 12.5px; color: var(--uv-ink); }
.privacy p { margin: 0; }
.consent { display: flex; align-items: center; gap: 8px; margin-top: 2px; color: var(--uv-text); cursor: pointer; }
.consent input { width: 15px; height: 15px; accent-color: var(--uv-brand); }
.code-box {
  display: flex; align-items: baseline; gap: 12px;
  width: 100%; padding: 14px 16px;
  border: 1px dashed #b9cdf7; border-radius: 12px;
  background: var(--uv-brand-soft); cursor: pointer;
  text-align: left;
}
.code-box strong { font-size: 20px; letter-spacing: .08em; color: var(--uv-brand-strong); }
.share-error {
  padding: 10px 12px; border-radius: 10px;
  background: #fef2f2; color: #b42318; font-size: 12.5px;
}
</style>
