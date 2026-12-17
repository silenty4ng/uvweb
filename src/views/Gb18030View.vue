<script setup>
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore, useCompactViewport } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import LogPanel from '../components/LogPanel.vue'
import { runOnce } from '../core/transport/index.js'
import firmware from '../core/firmware.js'
import font from '../core/font.js'

const { t } = useI18n()

const RELEASE_BASE = 'https://github.com/silenty4ng/uv-k10pro-gb18030-firmware/releases'
// 内置文件位于 public/builtin，构建时原样复制；升级发布版本时替换这两个文件即可
const BUILTIN_FW = 'K10PRO_CHI_V8.01.53_GB18030.BIN'
const BUILTIN_FONT = 'GB18030_L1_FONT_K10PRO.BIN'

const store = useAppStore()
const isCompact = useCompactViewport()
const descColumn = computed(() => (isCompact.value ? 1 : 2))
const busy = computed(() => store.operation.active)
const isMock = computed(() => new URLSearchParams(window.location.search).get('mock') === '1')
const serialReady = computed(() => store.mode === 'serial' || isMock.value)

const running = ref('')
const bleFont = computed(() => store.mode === 'ble' && !isMock.value)
const fwFile = ref(null)
const fwParsed = ref(null)
const builtinFwVersion = ref('')
const builtinFwPayload = ref(0)
const releaseTag = computed(() => (builtinFwVersion.value ? `v${builtinFwVersion.value}` : ''))
const releaseUrl = computed(() => (releaseTag.value ? `${RELEASE_BASE}/tag/${releaseTag.value}` : RELEASE_BASE))
const fwIdentified = computed(() => (
  !!builtinFwVersion.value &&
  fwParsed.value?.version === builtinFwVersion.value &&
  fwParsed.value?.payloadSize === builtinFwPayload.value
))

const fontFile = ref(null)
const fontParsed = ref(null)

const canFlash = computed(() => !!fwParsed.value && !busy.value && serialReady.value)
const canWriteFont = computed(() => !!fontParsed.value && !busy.value)

const fwSubText = computed(() => (fwParsed.value ? t('gb18030.subFwBuiltin') : t('gb18030.subNone')))

const fontSubText = computed(() => (fontParsed.value ? t('gb18030.subFontBuiltin') : t('gb18030.subFontNeed')))

const hex = (value) => '0x' + value.toString(16).toUpperCase().padStart(6, '0')

async function fetchBuiltin(name) {
  const base = import.meta.env.BASE_URL || '/'
  const response = await fetch(`${base}builtin/${name}`)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

async function useBuiltinFirmware() {
  try {
    const bytes = await fetchBuiltin(BUILTIN_FW)
    fwParsed.value = firmware.parseFirmware(bytes)
    builtinFwVersion.value = fwParsed.value.version
    builtinFwPayload.value = fwParsed.value.payloadSize
    fwFile.value = {
      name: BUILTIN_FW,
      size: fwParsed.value.fileSize,
      version: fwParsed.value.version,
      blocks: fwParsed.value.blocks,
      payloadSize: fwParsed.value.payloadSize
    }
  } catch (err) {
    fwParsed.value = null
    fwFile.value = null
    builtinFwVersion.value = ''
    builtinFwPayload.value = 0
    MessagePlugin.error(t('gb18030.builtInLoadFailed', { msg: err.message }))
  }
}

async function useBuiltinFont() {
  try {
    const bytes = await fetchBuiltin(BUILTIN_FONT)
    fontParsed.value = font.parseFont(bytes)
    fontFile.value = { name: BUILTIN_FONT, size: fontParsed.value.fileSize }
  } catch (err) {
    fontParsed.value = null
    fontFile.value = null
    MessagePlugin.error(t('gb18030.builtInFontLoadFailed', { msg: err.message }))
  }
}

onMounted(() => {
  useBuiltinFirmware()
  useBuiltinFont()
})

async function runFirmware() {
  running.value = 'firmware'
  try {
    const result = await runOnce(
      store.mode,
      (transport) => firmware.updateFirmware(transport, fwParsed.value, {
        onProgress: (percent) => store.setProgress(percent),
        onLog: (message, level) => store.log(message, level)
      }),
      t('gb18030.opFw', { version: fwParsed.value.version }),
      { skipHandshake: true }
    )
    MessagePlugin.success(t('gb18030.fwDone', { version: result.version }))
  } catch (err) {
    MessagePlugin.error(err.message)
  } finally {
    running.value = ''
  }
}

async function runFont() {
  running.value = 'font'
  try {
    const result = await runOnce(
      store.mode,
      async (transport) => {
        const written = await font.writeFont(transport, fontParsed.value, {
          onLog: (message, level) => store.log(message, level)
        })
        await transport.reboot()
        return written
      },
      t('gb18030.opFont', { glyphs: fontParsed.value.glyphs.toLocaleString() })
    )
    MessagePlugin.success(`${t('gb18030.fontDone', { kb: (result.fileSize / 1024).toFixed(1) })}；${t('device.rebootSent')}`)
  } catch (err) {
    MessagePlugin.error(err.message)
  } finally {
    running.value = ''
  }
}

function startFirmware() {
  if (!canFlash.value) return
  const info = fwFile.value
  const dialog = DialogPlugin.confirm({
    header: t('gb18030.fwConfirmTitle'),
    body: t('gb18030.fwConfirmBody', {
      name: info.name,
      version: fwParsed.value.version,
      blocks: fwParsed.value.blocks,
      kb: (fwParsed.value.payloadSize / 1024).toFixed(1)
    }),
    confirmBtn: t('gb18030.startConfirmFw'),
    theme: 'danger',
    onConfirm: async () => {
      dialog.hide()
      await runFirmware()
    }
  })
}

function startFont() {
  if (!canWriteFont.value) return
  const info = fontParsed.value
  const estimate = t(bleFont.value ? 'gb18030.estimateBle' : 'gb18030.estimateUsb')
  const dialog = DialogPlugin.confirm({
    header: t('gb18030.fontConfirmTitle'),
    body: t('gb18030.fontConfirmBody', {
      name: fontFile.value.name,
      glyphs: info.glyphs.toLocaleString(),
      kb: (info.fileSize / 1024).toFixed(1),
      range: `${hex(info.addr)}–${hex(info.end)}`,
      estimate
    }),
    confirmBtn: t('gb18030.startConfirmFont'),
    theme: 'danger',
    onConfirm: async () => {
      dialog.hide()
      await runFont()
    }
  })
}
</script>

<template>
  <div class="page-grid cols-2">
    <div class="page-grid">
      <t-card :title="$t('gb18030.orderTitle')">
        <template #actions><TransportSwitch /></template>
        <t-space direction="vertical" size="medium" style="width: 100%">
          <div class="order">
            <div class="order-step">
              <span class="order-no">1</span>
              <div>
                <strong>{{ $t('gb18030.step1Title') }}</strong>
                <i18n-t scope="global" keypath="gb18030.step1Desc" tag="p">
                  <template #code><code>K10PRO_CHI_V8.01.53_GB18030.BIN</code></template>
                </i18n-t>
              </div>
            </div>
            <div class="order-step">
              <span class="order-no">2</span>
              <div>
                <strong>{{ $t('gb18030.step2Title') }}</strong>
                <i18n-t scope="global" keypath="gb18030.step2Desc" tag="p">
                  <template #code><code>GB18030_L1_FONT_K10PRO.BIN</code></template>
                </i18n-t>
              </div>
            </div>
          </div>
          <p class="tips">
            {{ $t('gb18030.tips1') }}
            {{ $t('gb18030.tips2') }}
            <a class="inline-link" :href="releaseUrl" target="_blank" rel="noopener">GitHub Release {{ releaseTag }}</a>。
          </p>
        </t-space>
      </t-card>

      <t-card :title="$t('gb18030.fwTitle')">
        <t-space direction="vertical" size="medium" style="width: 100%">
          <div class="row">
            <t-tag v-if="fwParsed" theme="success" variant="light">{{ $t('gb18030.tagBuiltin') }}</t-tag>
            <span class="muted">Release {{ releaseTag }}</span>
            <a class="inline-link" :href="releaseUrl" target="_blank" rel="noopener">{{ $t('gb18030.source') }}</a>
          </div>
          <div class="drop-zone">
            <strong>{{ fwFile ? fwFile.name : $t('gb18030.loadingBuiltIn') }}</strong>
            <span class="muted">{{ fwSubText }}</span>
          </div>

          <t-descriptions v-if="fwFile" class="file-meta" :column="descColumn" bordered>
            <t-descriptions-item :label="$t('gb18030.fwVersion')">{{ fwParsed ? fwParsed.version : $t('gb18030.statusInvalid') }}</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.fileSize')">{{ (fwFile.size / 1024).toFixed(1) }} KB</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.writeData')">{{ fwParsed ? `${(fwParsed.payloadSize / 1024).toFixed(1)} KB` : '-' }}</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.chunks')">{{ fwParsed ? `${fwParsed.blocks} × 256 B` : '-' }}</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.identify')" :span="2">
              <template v-if="fwParsed">
                <t-tag v-if="fwIdentified" theme="success" variant="light">{{ $t('gb18030.statusFwOk', { version: fwParsed.version }) }}</t-tag>
                <t-tag v-else theme="warning" variant="light">{{ $t('gb18030.statusGeneric') }}</t-tag>
              </template>
              <template v-else>{{ $t('gb18030.statusNone') }}</template>
            </t-descriptions-item>
          </t-descriptions>

          <div v-if="!serialReady" class="warn-box">
            {{ $t('gb18030.serialOnly') }}
          </div>
          <t-progress v-if="running === 'firmware'" :percentage="store.operation.progress" />
          <div class="row">
            <t-button theme="danger" :disabled="!canFlash" :loading="running === 'firmware'" @click="startFirmware">{{ $t('gb18030.startFw') }}</t-button>
          </div>
        </t-space>
      </t-card>

      <t-card :title="$t('gb18030.fontTitle')">
        <t-space direction="vertical" size="medium" style="width: 100%">
          <div class="row">
            <t-tag v-if="fontParsed" theme="success" variant="light">{{ $t('gb18030.tagBuiltin') }}</t-tag>
            <span class="muted">Release {{ releaseTag }}</span>
            <a class="inline-link" :href="releaseUrl" target="_blank" rel="noopener">{{ $t('gb18030.source') }}</a>
          </div>
          <div class="drop-zone">
            <strong>{{ fontFile ? fontFile.name : $t('gb18030.loadingBuiltInFont') }}</strong>
            <span class="muted">{{ fontSubText }}</span>
          </div>

          <t-descriptions v-if="fontFile" class="file-meta" :column="descColumn" bordered>
            <t-descriptions-item :label="$t('gb18030.fontFormat')">{{ fontParsed ? `v${fontParsed.version} · 16×16` : $t('gb18030.statusInvalid') }}</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.glyphCount')">{{ fontParsed ? fontParsed.glyphs.toLocaleString('zh-CN') : '-' }}</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.fileSize')">{{ (fontFile.size / 1024).toFixed(1) }} KB</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.chunks')">{{ fontParsed ? `${fontParsed.blocks} × 128 B` : '-' }}</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.writeRange')" :span="2">
              {{ fontParsed ? `${hex(fontParsed.addr)} – ${hex(fontParsed.end)}` : '-' }}
            </t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.fontStatus')" :span="2">
              <t-tag v-if="fontParsed" theme="success" variant="light">{{ $t('gb18030.statusFontOk') }}</t-tag>
              <template v-else>{{ $t('gb18030.statusFontBad') }}</template>
            </t-descriptions-item>
          </t-descriptions>

          <div v-if="bleFont" class="warn-box">
            {{ $t('gb18030.bleFontWarn') }}
          </div>
          <div class="warn-box">
            {{ $t('gb18030.fontRangeWarn', { start: hex(font.FONT_ADDR), limit: hex(font.FONT_LIMIT) }) }}
          </div>
          <t-progress v-if="running === 'font'" :percentage="store.operation.progress" />
          <div class="row">
            <t-button theme="primary" :disabled="!canWriteFont" :loading="running === 'font'" @click="startFont">{{ $t('gb18030.startFont') }}</t-button>
          </div>
        </t-space>
      </t-card>
    </div>
    <LogPanel />
  </div>
</template>

<style scoped>
.order { display: grid; gap: 12px; }
.order-step { display: flex; gap: 10px; align-items: flex-start; }
.order-no {
  flex: none; width: 22px; height: 22px; margin-top: 1px;
  display: grid; place-items: center;
  border-radius: 50%; background: var(--uv-brand-soft); color: var(--uv-brand-strong);
  font-size: 12px; font-weight: 700;
}
.order-step strong { display: block; font-size: 13.5px; font-weight: 600; color: var(--uv-ink); }
.order-step p { margin: 3px 0 0; color: var(--uv-muted); font-size: 12.5px; line-height: 1.65; }
.order-step code {
  padding: 1px 5px; border-radius: 6px; background: var(--uv-code-bg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px; color: var(--uv-code-ink);
}
.warn-box {
  padding: 10px 12px; border-radius: 12px;
  background: var(--uv-warn-bg); border: 1.5px solid var(--uv-warn-line);
  color: var(--uv-warn-ink); font-size: 12.5px; line-height: 1.65;
}
.drop-zone {
  display: grid; gap: 6px; place-items: center;
  padding: 22px 16px; border: 1.5px dashed var(--uv-line); border-radius: 14px;
  background: var(--uv-paper-soft); text-align: center;
}
.drop-zone strong { font-size: 13.5px; font-weight: 600; color: var(--uv-ink); word-break: break-all; }
.inline-link { color: var(--uv-brand-strong); text-decoration: none; }
.inline-link:hover { text-decoration: underline; }
.file-meta :deep(.t-descriptions__content) {
  word-break: break-all;
  overflow-wrap: anywhere;
  line-height: 1.55;
}
.file-meta :deep(.t-tag) {
  height: auto;
  white-space: normal;
}
</style>
