<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore, useCompactViewport } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import LogPanel from '../components/LogPanel.vue'
import { runOnce } from '../core/transport/index.js'
import firmware from '../core/firmware.js'

const { t } = useI18n()
const store = useAppStore()
const isCompact = useCompactViewport()
const descColumn = computed(() => (isCompact.value ? 1 : 2))
const fileInput = ref(null)
const fileInfo = ref(null)
const parsed = ref(null)
const errorText = ref('')
const dragging = ref(false)

const busy = computed(() => store.operation.active)
const isMock = computed(() => new URLSearchParams(window.location.search).get('mock') === '1')
const serialReady = computed(() => store.mode === 'serial' || isMock.value)
const canStart = computed(() => !!parsed.value && !busy.value && serialReady.value)

async function loadFile(file) {
  parsed.value = null
  errorText.value = ''
  fileInfo.value = { name: file.name, size: file.size }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const info = firmware.parseFirmware(bytes)
    parsed.value = info
    fileInfo.value = {
      name: file.name,
      size: info.fileSize,
      version: info.version,
      blocks: info.blocks,
      payloadSize: info.payloadSize
    }
    MessagePlugin.success(t('firmware.verified', { version: info.version }))
  } catch (err) {
    errorText.value = err.message
    MessagePlugin.error(err.message)
  }
}

async function onFile(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (file) await loadFile(file)
}

async function onDrop(event) {
  dragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) await loadFile(file)
}

async function run() {
  try {
    const result = await runOnce(
      store.mode,
      (transport) => firmware.updateFirmware(transport, parsed.value, {
        onProgress: (percent) => store.setProgress(percent),
        onLog: (message, level) => store.log(message, level)
      }),
      t('ops.firmware', { version: parsed.value.version }),
      { skipHandshake: true }
    )
    MessagePlugin.success(t('firmware.writeDone', { version: result.version }))
  } catch (err) {
    MessagePlugin.error(err.message)
  }
}

function start() {
  if (!canStart.value) return
  const info = fileInfo.value
  const dialog = DialogPlugin.confirm({
    header: t('firmware.confirmTitle'),
    body: t('firmware.confirmBody', {
      name: info.name,
      version: parsed.value.version,
      blocks: parsed.value.blocks,
      kb: (parsed.value.payloadSize / 1024).toFixed(1)
    }),
    confirmBtn: t('firmware.start'),
    theme: 'danger',
    onConfirm: async () => {
      dialog.hide()
      await run()
    }
  })
}
</script>

<template>
  <div class="page-grid cols-2">
    <div class="page-grid">
      <t-card :title="$t('firmware.title')">
        <template #actions><TransportSwitch /></template>
        <t-space direction="vertical" size="medium" style="width: 100%">
          <div v-if="!serialReady" class="warn-box">
            {{ $t('firmware.serialOnly') }}
          </div>
          <ol class="steps">
            <li>{{ $t('firmware.step1') }}</li>
            <li>{{ $t('firmware.step2') }}</li>
            <li>{{ $t('firmware.step3') }}</li>
          </ol>
          <p class="tips">{{ $t('firmware.tip') }}</p>
        </t-space>
      </t-card>

      <t-card :title="$t('firmware.fileTitle')">
        <div
          class="drop-zone"
          :class="{ dragging, disabled: busy }"
          @click="!busy && fileInput.click()"
          @dragover.prevent="dragging = true"
          @dragleave="dragging = false"
          @drop.prevent="onDrop"
        >
          <strong>{{ fileInfo ? fileInfo.name : $t('firmware.dropTitle') }}</strong>
          <span class="muted">{{ parsed ? $t('firmware.fileSubOk') : $t('firmware.fileSubNone') }}</span>
        </div>
        <input ref="fileInput" type="file" accept=".bin,application/octet-stream" hidden @change="onFile" />

        <t-descriptions v-if="fileInfo" class="file-meta" :column="descColumn" bordered style="margin-top: 14px">
          <t-descriptions-item :label="$t('firmware.fileSize')">{{ (fileInfo.size / 1024).toFixed(1) }} KB</t-descriptions-item>
          <t-descriptions-item :label="$t('firmware.fwVersion')">{{ parsed ? parsed.version : $t('firmware.statusInvalid') }}</t-descriptions-item>
          <t-descriptions-item :label="$t('firmware.writeData')">{{ parsed ? `${(parsed.payloadSize / 1024).toFixed(1)} KB` : '-' }}</t-descriptions-item>
          <t-descriptions-item :label="$t('firmware.chunks')">{{ parsed ? `${parsed.blocks} × 256 B` : '-' }}</t-descriptions-item>
          <t-descriptions-item :label="$t('firmware.fileStatus')" :span="2">{{ parsed ? $t('firmware.statusOk') : $t('firmware.statusNone') }}</t-descriptions-item>
        </t-descriptions>

        <p v-if="errorText" class="err-text">{{ errorText }}</p>
        <t-progress v-if="busy" :percentage="store.operation.progress" style="margin-top: 14px" />
        <div class="row" style="margin-top: 14px">
          <t-button theme="danger" :disabled="!canStart" :loading="busy" @click="start">{{ $t('firmware.start') }}</t-button>
          <t-button variant="outline" :disabled="busy" @click="fileInput.click()">{{ $t('firmware.pick') }}</t-button>
        </div>
      </t-card>
    </div>
    <LogPanel />
  </div>
</template>

<style scoped>
.warn-box {
  padding: 10px 12px; border-radius: 12px;
  background: var(--uv-warn-bg); border: 1.5px solid var(--uv-warn-line);
  color: var(--uv-warn-ink); font-size: 12.5px; line-height: 1.65;
}
.steps { margin: 0; padding-left: 20px; color: var(--uv-muted); font-size: 12.5px; line-height: 1.8; }
.steps li + li { margin-top: 4px; }
.drop-zone {
  display: grid; gap: 6px; place-items: center;
  padding: 26px 16px; border: 1.5px dashed var(--uv-line); border-radius: 14px;
  background: var(--uv-paper-soft); text-align: center; cursor: pointer;
  transition: border-color .15s ease, background .15s ease;
}
.drop-zone:hover, .drop-zone.dragging { border-color: var(--uv-brand); background: var(--uv-brand-soft); }
.drop-zone.disabled { cursor: not-allowed; opacity: .6; }
.drop-zone strong { font-size: 13.5px; font-weight: 700; color: var(--uv-ink); word-break: break-all; }
.err-text { margin-top: 10px; color: var(--uv-error-ink); font-size: 12.5px; line-height: 1.6; }
.file-meta :deep(.t-descriptions__content) {
  word-break: break-all;
  overflow-wrap: anywhere;
  line-height: 1.55;
}
</style>
