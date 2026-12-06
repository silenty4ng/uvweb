<script setup>
import { computed, ref } from 'vue'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import LogPanel from '../components/LogPanel.vue'
import { runOnce } from '../core/transport/index.js'
import firmware from '../core/firmware.js'

const store = useAppStore()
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
    MessagePlugin.success(`固件校验通过：${info.version}`)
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
      `固件升级 ${parsed.value.version}`,
      { skipHandshake: true }
    )
    MessagePlugin.success(`固件 ${result.version} 写入完成，请关机后重新开机`)
  } catch (err) {
    MessagePlugin.error(err.message)
  }
}

function start() {
  if (!canStart.value) return
  const info = fileInfo.value
  const dialog = DialogPlugin.confirm({
    header: '确认升级固件',
    body: `将向手台写入 ${info.name}（版本 ${parsed.value.version}，${parsed.value.blocks} 块 / ${(parsed.value.payloadSize / 1024).toFixed(1)} KB）。升级期间不要断电、拔线或关闭页面，否则可能无法开机。完成后请关机再开机。`,
    confirmBtn: '开始升级',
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
      <t-card title="固件升级">
        <t-space direction="vertical" size="medium" style="width: 100%">
          <TransportSwitch />
          <div v-if="!serialReady" class="warn-box">
            固件升级只能通过 USB 串口进行。请切换到「USB 串口」，并用 USB-C 数据线连接手台。
          </div>
          <ol class="steps">
            <li>关掉手台，按住 PTT 不放，再开机；屏幕不亮、指示灯亮起后松开 PTT，此时手台处于升级模式。</li>
            <li>用 USB-C 数据线连接电脑，选择固件文件后点击「开始升级」，并在浏览器串口选择器中选择手台端口。</li>
            <li>进度到 100% 后关掉手台再开机。升级期间不要断电、拔线，也不要关闭页面。</li>
          </ol>
          <p class="tips">仅支持官方或第三方提供的 UV-K10 Pro .bin 固件；文件自带 CRC 与版本号，页面会先校验再写入。</p>
        </t-space>
      </t-card>

      <t-card title="固件文件">
        <div
          class="drop-zone"
          :class="{ dragging, disabled: busy }"
          @click="!busy && fileInput.click()"
          @dragover.prevent="dragging = true"
          @dragleave="dragging = false"
          @drop.prevent="onDrop"
        >
          <strong>{{ fileInfo ? fileInfo.name : '点击选择或拖入 .bin 固件文件' }}</strong>
          <span class="muted">{{ parsed ? '校验通过，可以开始升级' : '文件不会上传，只在本地解析' }}</span>
        </div>
        <input ref="fileInput" type="file" accept=".bin,application/octet-stream" hidden @change="onFile" />

        <t-descriptions v-if="fileInfo" class="file-meta" :column="2" bordered style="margin-top: 14px">
          <t-descriptions-item label="文件大小">{{ (fileInfo.size / 1024).toFixed(1) }} KB</t-descriptions-item>
          <t-descriptions-item label="固件版本">{{ parsed ? parsed.version : '校验未通过' }}</t-descriptions-item>
          <t-descriptions-item label="写入数据">{{ parsed ? `${(parsed.payloadSize / 1024).toFixed(1)} KB` : '-' }}</t-descriptions-item>
          <t-descriptions-item label="分块">{{ parsed ? `${parsed.blocks} × 256 B` : '-' }}</t-descriptions-item>
          <t-descriptions-item label="状态" :span="2">{{ parsed ? '可写入' : '不可写入' }}</t-descriptions-item>
        </t-descriptions>

        <p v-if="errorText" class="err-text">{{ errorText }}</p>
        <t-progress v-if="busy" :percentage="store.operation.progress" style="margin-top: 14px" />
        <div class="row" style="margin-top: 14px">
          <t-button theme="danger" :disabled="!canStart" :loading="busy" @click="start">开始升级</t-button>
          <t-button variant="outline" :disabled="busy" @click="fileInput.click()">选择固件</t-button>
        </div>
      </t-card>
    </div>
    <LogPanel />
  </div>
</template>

<style scoped>
.warn-box {
  padding: 10px 12px; border-radius: 10px;
  background: #fff7ed; border: 1px solid #fed7aa;
  color: #9a3412; font-size: 12.5px; line-height: 1.65;
}
.steps { margin: 0; padding-left: 20px; color: var(--uv-muted); font-size: 12.5px; line-height: 1.8; }
.steps li + li { margin-top: 4px; }
.drop-zone {
  display: grid; gap: 6px; place-items: center;
  padding: 26px 16px; border: 1.5px dashed #d3d9e2; border-radius: 12px;
  background: #fbfcfe; text-align: center; cursor: pointer;
  transition: border-color .15s ease, background .15s ease;
}
.drop-zone:hover, .drop-zone.dragging { border-color: #2563eb; background: #f3f7ff; }
.drop-zone.disabled { cursor: not-allowed; opacity: .6; }
.drop-zone strong { font-size: 13.5px; font-weight: 600; color: var(--uv-ink); word-break: break-all; }
.err-text { margin-top: 10px; color: #b42318; font-size: 12.5px; line-height: 1.6; }
.file-meta :deep(.t-descriptions__content) {
  word-break: break-all;
  overflow-wrap: anywhere;
  line-height: 1.55;
}
</style>
