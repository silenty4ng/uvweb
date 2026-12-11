<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import channelShare from '../core/channel-share.js'
import logoShare from '../core/logo-share.js'
import * as session from '../core/session.js'
import { publishShare, checkShareReview } from '../services/http.js'

const { t } = useI18n()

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
      ? t('shareCode.sourceLogoOk')
      : t('shareCode.sourceLogoEmpty')
  }
  if (!sourceCount.value) return t('shareCode.sourceChannelsEmpty')
  return props.onlyIndex == null
    ? t('shareCode.sourceAll', { n: sourceCount.value })
    : t('shareCode.sourceOne', { n: props.onlyIndex + 1 })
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
      if (tries >= 60) return reject(new Error(t('shareCode.reviewTimeout')))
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
  if (!privacy.value) return MessagePlugin.warning(t('shareCode.privacyFirst'))
  if (!sourceCount.value) return MessagePlugin.warning(isLogo.value ? t('shareCode.logoNotRead') : t('shareCode.channelsEmpty'))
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
      if (!code.value && !error.value) MessagePlugin.warning(t('shareCode.reviewPending'))
    } else {
      code.value = result.code
    }
    if (code.value) MessagePlugin.success(t('shareCode.codeReady', { code: code.value }))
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
    MessagePlugin.success(t('shareCode.copied'))
  } catch (e) { MessagePlugin.error(t('shareCode.copyFailed') + e.message) }
}

async function copyLink() {
  if (!code.value) return
  const url = `${location.origin}${location.pathname}#/share?code=${code.value}${isLogo.value ? '&logo=1' : ''}`
  try {
    await navigator.clipboard.writeText(url)
    MessagePlugin.success(t('shareCode.linkCopied'))
  } catch (e) { MessagePlugin.error(t('shareCode.copyFailed') + e.message) }
}
</script>

<template>
  <div class="share-panel">
    <p class="tips">{{ sourceLabel }}</p>

    <div class="privacy">
      <strong class="privacy-title">{{ $t('shareCode.privacyTitle') }}</strong>
      <p>{{ isLogo ? $t('shareCode.privacyLogo') : $t('shareCode.privacyChannels') }}</p>
      <p>{{ $t('shareCode.privacyNote') }}</p>
      <label class="consent">
        <input v-model="privacy" type="checkbox" />
        <span>{{ $t('shareCode.consent') }}</span>
      </label>
    </div>

    <div class="row">
      <t-button
        theme="primary"
        :disabled="!privacy || !sourceCount || publishing || reviewing"
        :loading="publishing || reviewing"
        @click="generate"
      >{{ reviewing ? $t('shareCode.reviewing') : (publishing ? $t('shareCode.generating') : (code ? $t('shareCode.regenerate') : $t('shareCode.generate'))) }}</t-button>
      <span v-if="reviewing" class="muted">{{ $t('shareCode.reviewNote') }}</span>
    </div>

    <p v-if="error" class="share-error">{{ error }}</p>

    <template v-if="code">
      <button type="button" class="code-box" @click="copyCode">
        <strong class="mono">{{ code }}</strong>
        <span class="muted">{{ $t('shareCode.clickCopy') }}</span>
      </button>
      <div class="row">
        <t-button size="small" variant="outline" @click="copyCode">{{ $t('shareCode.copyCode') }}</t-button>
        <t-button size="small" variant="text" @click="copyLink">{{ $t('shareCode.copyLink') }}</t-button>
      </div>
      <p class="tips">{{ $t('shareCode.shareTip') }}</p>
    </template>
  </div>
</template>

<style scoped>
.share-panel { display: grid; gap: 12px; }
.privacy {
  padding: 12px 14px;
  border: 1px dashed var(--uv-line);
  border-radius: 12px;
  background: var(--uv-paper-soft);
  display: grid;
  gap: 6px;
  font-size: 12.5px;
  color: var(--uv-muted);
  line-height: 1.65;
}
.privacy-title { font-size: 12.5px; font-weight: 700; color: var(--uv-ink); }
.privacy p { margin: 0; }
.consent { display: flex; align-items: center; gap: 8px; margin-top: 2px; color: var(--uv-text); cursor: pointer; }
.consent input { width: 15px; height: 15px; accent-color: var(--uv-brand); }
.code-box {
  display: flex; align-items: baseline; gap: 12px;
  width: 100%; padding: 14px 16px;
  border: 1.5px dashed rgba(106, 164, 95, .48); border-radius: 14px;
  background: var(--uv-brand-soft); cursor: pointer;
  text-align: left;
}
.code-box strong { font-size: 20px; letter-spacing: .08em; color: var(--uv-brand-deep); }
.share-error {
  padding: 10px 12px; border-radius: 12px;
  background: var(--uv-error-bg); color: var(--uv-error-ink); font-size: 12.5px;
}
</style>
