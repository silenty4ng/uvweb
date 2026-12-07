<script setup>
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import LogPanel from '../components/LogPanel.vue'
import { runOnce } from '../core/transport/index.js'
import firmware from '../core/firmware.js'
import font from '../core/font.js'

const { t } = useI18n()

const RELEASE_URL = 'https://github.com/silenty4ng/uv-k10pro-gb18030-firmware/releases/tag/v8.01.49'
// 内置文件位于 public/builtin，构建时原样复制；升级发布版本时替换这两个文件即可
const BUILTIN_FW = 'K10PRO_CHI_v8.01.49_gb18030.bin'
const BUILTIN_FONT = 'gb18030_l1_font_k10.bin'
// 发布包中中文增强固件的载荷长度：文件 121,494 B 去掉 16B 版本串与 2B CRC
const FW_GB_PAYLOAD = 121476

const store = useAppStore()
const busy = computed(() => store.operation.active)
const isMock = computed(() => new URLSearchParams(window.location.search).get('mock') === '1')
const serialReady = computed(() => store.mode === 'serial' || isMock.value)

const running = ref('')
const bleFont = computed(() => store.mode === 'ble' && !isMock.value)
const fwInput = ref(null)
const fwFile = ref(null)
const fwParsed = ref(null)
const fwError = ref('')
const fwDragging = ref(false)
const fwLoading = ref(false)
const fwSource = ref('')
const fwIdentified = computed(() => (
  fwParsed.value?.version === '8.01.49' && fwParsed.value?.payloadSize === FW_GB_PAYLOAD
))

const fontInput = ref(null)
const fontFile = ref(null)
const fontParsed = ref(null)
const fontError = ref('')
const fontDragging = ref(false)
const fontLoading = ref(false)
const fontSource = ref('')

const canFlash = computed(() => !!fwParsed.value && !busy.value && serialReady.value)
const canWriteFont = computed(() => !!fontParsed.value && !busy.value)

const fwSubText = computed(() => {
  if (fwLoading.value) return t('gb18030.subLoading')
  if (fwParsed.value) return t(fwSource.value === 'builtin' ? 'gb18030.subFwBuiltin' : 'gb18030.subFwLocal')
  return t('gb18030.subNone')
})

const fontSubText = computed(() => {
  if (fontLoading.value) return t('gb18030.subLoading')
  if (fontParsed.value) return t(fontSource.value === 'builtin' ? 'gb18030.subFontBuiltin' : 'gb18030.subFontLocal')
  return t('gb18030.subFontNeed')
})

const hex = (value) => '0x' + value.toString(16).toUpperCase().padStart(6, '0')

async function fetchBuiltin(name) {
  const base = import.meta.env.BASE_URL || '/'
  const response = await fetch(`${base}builtin/${name}`)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

async function useBuiltinFirmware() {
  fwLoading.value = true
  fwError.value = ''
  try {
    const bytes = await fetchBuiltin(BUILTIN_FW)
    const info = firmware.parseFirmware(bytes)
    fwParsed.value = info
    fwFile.value = {
      name: BUILTIN_FW,
      size: info.fileSize,
      version: info.version,
      blocks: info.blocks,
      payloadSize: info.payloadSize
    }
    fwSource.value = 'builtin'
  } catch (err) {
    fwParsed.value = null
    fwFile.value = null
    fwSource.value = ''
    fwError.value = t('gb18030.builtInLoadFailed', { msg: err.message })
  } finally {
    fwLoading.value = false
  }
}

async function useBuiltinFont() {
  fontLoading.value = true
  fontError.value = ''
  try {
    const bytes = await fetchBuiltin(BUILTIN_FONT)
    const info = font.parseFont(bytes)
    fontParsed.value = info
    fontFile.value = { name: BUILTIN_FONT, size: info.fileSize }
    fontSource.value = 'builtin'
  } catch (err) {
    fontParsed.value = null
    fontFile.value = null
    fontSource.value = ''
    fontError.value = t('gb18030.builtInFontLoadFailed', { msg: err.message })
  } finally {
    fontLoading.value = false
  }
}

onMounted(() => {
  useBuiltinFirmware()
  useBuiltinFont()
})

async function loadFirmware(file) {
  fwParsed.value = null
  fwError.value = ''
  fwSource.value = ''
  fwFile.value = { name: file.name, size: file.size }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const info = firmware.parseFirmware(bytes)
    fwParsed.value = info
    fwSource.value = 'local'
    fwFile.value = {
      name: file.name,
      size: info.fileSize,
      version: info.version,
      blocks: info.blocks,
      payloadSize: info.payloadSize
    }
    MessagePlugin.success(t('gb18030.fwVerified', { version: info.version }))
  } catch (err) {
    fwError.value = err.message
    MessagePlugin.error(err.message)
  }
}

async function loadFont(file) {
  fontParsed.value = null
  fontError.value = ''
  fontSource.value = ''
  fontFile.value = { name: file.name, size: file.size }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const info = font.parseFont(bytes)
    fontParsed.value = info
    fontSource.value = 'local'
    fontFile.value = { name: file.name, size: info.fileSize }
    MessagePlugin.success(t('gb18030.fontVerified', { glyphs: info.glyphs.toLocaleString() }))
  } catch (err) {
    fontError.value = err.message
    MessagePlugin.error(err.message)
  }
}

async function onFirmwareFile(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (file) await loadFirmware(file)
}

async function onFontFile(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (file) await loadFont(file)
}

async function onFirmwareDrop(event) {
  fwDragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) await loadFirmware(file)
}

async function onFontDrop(event) {
  fontDragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) await loadFont(file)
}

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
      (transport) => font.writeFont(transport, fontParsed.value, {
        onLog: (message, level) => store.log(message, level)
      }),
      t('gb18030.opFont', { glyphs: fontParsed.value.glyphs.toLocaleString() })
    )
    MessagePlugin.success(t('gb18030.fontDone', { kb: (result.fileSize / 1024).toFixed(1) }))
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
        <t-space direction="vertical" size="medium" style="width: 100%">
          <div class="order">
            <div class="order-step">
              <span class="order-no">1</span>
              <div>
                <strong>{{ $t('gb18030.step1Title') }}</strong>
                <i18n-t keypath="gb18030.step1Desc" tag="p">
                  <template #code><code>K10PRO_CHI_v8.01.49_gb18030.bin</code></template>
                </i18n-t>
              </div>
            </div>
            <div class="order-step">
              <span class="order-no">2</span>
              <div>
                <strong>{{ $t('gb18030.step2Title') }}</strong>
                <i18n-t keypath="gb18030.step2Desc" tag="p">
                  <template #code><code>gb18030_l1_font_k10.bin</code></template>
                </i18n-t>
              </div>
            </div>
          </div>
          <TransportSwitch />
          <p class="tips">
            {{ $t('gb18030.tips1') }}
            {{ $t('gb18030.tips2') }}
            <a class="inline-link" :href="RELEASE_URL" target="_blank" rel="noopener">GitHub Release v8.01.49</a>。
          </p>
        </t-space>
      </t-card>

      <t-card :title="$t('gb18030.fwTitle')">
        <t-space direction="vertical" size="medium" style="width: 100%">
          <div class="row">
            <t-tag v-if="fwLoading" variant="light">{{ $t('gb18030.loadingBuiltIn') }}</t-tag>
            <t-tag v-else-if="fwSource === 'builtin'" theme="success" variant="light">{{ $t('gb18030.tagBuiltin') }}</t-tag>
            <t-tag v-else-if="fwSource === 'local'" theme="primary" variant="light">{{ $t('gb18030.localFile') }}</t-tag>
            <span class="muted">Release v8.01.49</span>
            <a class="inline-link" :href="RELEASE_URL" target="_blank" rel="noopener">{{ $t('gb18030.source') }}</a>
          </div>
          <div
            class="drop-zone"
            :class="{ dragging: fwDragging, disabled: busy || fwLoading }"
            @click="!busy && !fwLoading && fwInput.click()"
            @dragover.prevent="fwDragging = true"
            @dragleave="fwDragging = false"
            @drop.prevent="onFirmwareDrop"
          >
            <strong>{{ fwLoading ? $t('gb18030.loadingBuiltIn') : fwFile ? fwFile.name : $t('gb18030.dropFw') }}</strong>
            <span class="muted">{{ fwSubText }}</span>
          </div>
          <input ref="fwInput" type="file" accept=".bin,application/octet-stream" hidden @change="onFirmwareFile" />

          <t-descriptions v-if="fwFile" class="file-meta" :column="2" bordered>
            <t-descriptions-item :label="$t('gb18030.fwVersion')">{{ fwParsed ? fwParsed.version : $t('gb18030.statusInvalid') }}</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.fileSize')">{{ (fwFile.size / 1024).toFixed(1) }} KB</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.writeData')">{{ fwParsed ? `${(fwParsed.payloadSize / 1024).toFixed(1)} KB` : '-' }}</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.chunks')">{{ fwParsed ? `${fwParsed.blocks} × 256 B` : '-' }}</t-descriptions-item>
            <t-descriptions-item :label="$t('gb18030.identify')" :span="2">
              <template v-if="fwParsed">
                <t-tag v-if="fwIdentified" theme="success" variant="light">{{ $t('gb18030.statusFwOk') }}</t-tag>
                <t-tag v-else theme="warning" variant="light">{{ $t('gb18030.statusGeneric') }}</t-tag>
              </template>
              <template v-else>{{ $t('gb18030.statusNone') }}</template>
            </t-descriptions-item>
          </t-descriptions>

          <p v-if="fwError" class="err-text">{{ fwError }}</p>
          <div v-if="!serialReady" class="warn-box">
            {{ $t('gb18030.serialOnly') }}
          </div>
          <t-progress v-if="running === 'firmware'" :percentage="store.operation.progress" />
          <div class="row">
            <t-button theme="danger" :disabled="!canFlash" :loading="running === 'firmware'" @click="startFirmware">{{ $t('gb18030.startFw') }}</t-button>
            <t-button variant="outline" :disabled="busy || fwLoading" @click="fwInput.click()">{{ $t('gb18030.pickLocal') }}</t-button>
            <t-button v-if="fwSource === 'local'" variant="text" :disabled="busy || fwLoading" @click="useBuiltinFirmware">{{ $t('gb18030.restoreBuiltIn') }}</t-button>
          </div>
        </t-space>
      </t-card>

      <t-card :title="$t('gb18030.fontTitle')">
        <t-space direction="vertical" size="medium" style="width: 100%">
          <div class="row">
            <t-tag v-if="fontLoading" variant="light">{{ $t('gb18030.loadingBuiltInFont') }}</t-tag>
            <t-tag v-else-if="fontSource === 'builtin'" theme="success" variant="light">{{ $t('gb18030.tagBuiltin') }}</t-tag>
            <t-tag v-else-if="fontSource === 'local'" theme="primary" variant="light">{{ $t('gb18030.localFile') }}</t-tag>
            <span class="muted">Release v8.01.49</span>
            <a class="inline-link" :href="RELEASE_URL" target="_blank" rel="noopener">{{ $t('gb18030.source') }}</a>
          </div>
          <div
            class="drop-zone"
            :class="{ dragging: fontDragging, disabled: busy || fontLoading }"
            @click="!busy && !fontLoading && fontInput.click()"
            @dragover.prevent="fontDragging = true"
            @dragleave="fontDragging = false"
            @drop.prevent="onFontDrop"
          >
            <strong>{{ fontLoading ? $t('gb18030.loadingBuiltInFont') : fontFile ? fontFile.name : $t('gb18030.dropFont') }}</strong>
            <span class="muted">{{ fontSubText }}</span>
          </div>
          <input ref="fontInput" type="file" accept=".bin,application/octet-stream" hidden @change="onFontFile" />

          <t-descriptions v-if="fontFile" class="file-meta" :column="2" bordered>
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

          <p v-if="fontError" class="err-text">{{ fontError }}</p>
          <div v-if="bleFont" class="warn-box">
            {{ $t('gb18030.bleFontWarn') }}
          </div>
          <div class="warn-box">
            {{ $t('gb18030.fontRangeWarn', { start: hex(font.FONT_ADDR), limit: hex(font.FONT_LIMIT) }) }}
          </div>
          <t-progress v-if="running === 'font'" :percentage="store.operation.progress" />
          <div class="row">
            <t-button theme="primary" :disabled="!canWriteFont" :loading="running === 'font'" @click="startFont">{{ $t('gb18030.startFont') }}</t-button>
            <t-button variant="outline" :disabled="busy || fontLoading" @click="fontInput.click()">{{ $t('gb18030.pickFont') }}</t-button>
            <t-button v-if="fontSource === 'local'" variant="text" :disabled="busy || fontLoading" @click="useBuiltinFont">{{ $t('gb18030.restoreBuiltIn') }}</t-button>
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
  padding: 1px 5px; border-radius: 4px; background: #f1f5f9;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px; color: #334155;
}
.warn-box {
  padding: 10px 12px; border-radius: 10px;
  background: #fff7ed; border: 1px solid #fed7aa;
  color: #9a3412; font-size: 12.5px; line-height: 1.65;
}
.drop-zone {
  display: grid; gap: 6px; place-items: center;
  padding: 22px 16px; border: 1.5px dashed #d3d9e2; border-radius: 12px;
  background: #fbfcfe; text-align: center; cursor: pointer;
  transition: border-color .15s ease, background .15s ease;
}
.drop-zone:hover, .drop-zone.dragging { border-color: #2563eb; background: #f3f7ff; }
.drop-zone.disabled { cursor: not-allowed; opacity: .6; }
.drop-zone strong { font-size: 13.5px; font-weight: 600; color: var(--uv-ink); word-break: break-all; }
.inline-link { color: var(--uv-brand-strong); text-decoration: none; }
.inline-link:hover { text-decoration: underline; }
.err-text { margin: 0; color: #b42318; font-size: 12.5px; line-height: 1.6; }
.file-meta :deep(.t-descriptions__content) {
  word-break: break-all;
  overflow-wrap: anywhere;
  line-height: 1.55;
}
</style>
