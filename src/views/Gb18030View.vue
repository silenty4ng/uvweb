<script setup>
import { computed, onMounted, ref } from 'vue'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import LogPanel from '../components/LogPanel.vue'
import { runOnce } from '../core/transport/index.js'
import firmware from '../core/firmware.js'
import font from '../core/font.js'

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
    fwError.value = `内置固件载入失败：${err.message}，请改为选择本地文件`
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
    fontError.value = `内置字库载入失败：${err.message}，请改为选择本地文件`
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
    MessagePlugin.success(`固件校验通过：${info.version}`)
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
    MessagePlugin.success(`字库校验通过：${info.glyphs} 字形`)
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
      `中文增强固件 ${fwParsed.value.version}`,
      { skipHandshake: true }
    )
    MessagePlugin.success(`固件 ${result.version} 写入完成，请关机后开机，再写入中文增强字库`)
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
      `中文增强字库 ${fontParsed.value.glyphs} 字形`
    )
    MessagePlugin.success(`字库写入完成（${(result.fileSize / 1024).toFixed(1)} KB），请关机后重新开机`)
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
    header: '确认刷入中文增强固件',
    body: `将向手台写入 ${info.name}（版本 ${fwParsed.value.version}，${fwParsed.value.blocks} 块 / ${(fwParsed.value.payloadSize / 1024).toFixed(1)} KB）。请确认手台已进入升级模式。刷写期间不要断电、拔线或关闭页面，否则可能无法开机。完成后请关机再开机，然后写入中文字库。`,
    confirmBtn: '开始刷入',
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
  const estimate = bleFont.value ? '蓝牙写入约需 30–40 分钟' : '约需 5–10 分钟'
  const dialog = DialogPlugin.confirm({
    header: '确认写入中文增强字库',
    body: `将向手台写入 ${fontFile.value.name}（${info.glyphs} 字形 / ${(info.fileSize / 1024).toFixed(1)} KB），覆盖 ${hex(info.addr)}–${hex(info.end)} 区域，${estimate}。请确认手台已刷入中文增强固件并正常开机。写入期间不要断电、拔线或关闭页面。`,
    confirmBtn: '开始写入',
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
      <t-card title="使用顺序">
        <t-space direction="vertical" size="medium" style="width: 100%">
          <div class="order">
            <div class="order-step">
              <span class="order-no">1</span>
              <div>
                <strong>刷入中文增强固件</strong>
                <p>手台关机后按住 PTT 再开机进入升级模式，刷入 <code>K10PRO_CHI_v8.01.49_gb18030.bin</code>。</p>
              </div>
            </div>
            <div class="order-step">
              <span class="order-no">2</span>
              <div>
                <strong>写入中文增强字库</strong>
                <p>手台正常开机后连接电脑，写入 <code>gb18030_l1_font_k10.bin</code>；完成后关机再开机。</p>
              </div>
            </div>
          </div>
          <TransportSwitch />
          <p class="tips">
            两个步骤缺一不可：中文增强固件负责解码 GB18030 字库，字库文件负责提供 29,259 个中文字形。
            固件与字库已内置在本页面，无需另行下载；详细说明见
            <a class="inline-link" :href="RELEASE_URL" target="_blank" rel="noopener">GitHub Release v8.01.49</a>。
          </p>
        </t-space>
      </t-card>

      <t-card title="第 1 步 · 中文增强固件">
        <t-space direction="vertical" size="medium" style="width: 100%">
          <div class="row">
            <t-tag v-if="fwLoading" variant="light">正在载入内置固件</t-tag>
            <t-tag v-else-if="fwSource === 'builtin'" theme="success" variant="light">已内置</t-tag>
            <t-tag v-else-if="fwSource === 'local'" theme="primary" variant="light">本地文件</t-tag>
            <span class="muted">Release v8.01.49</span>
            <a class="inline-link" :href="RELEASE_URL" target="_blank" rel="noopener">来源</a>
          </div>
          <div
            class="drop-zone"
            :class="{ dragging: fwDragging, disabled: busy || fwLoading }"
            @click="!busy && !fwLoading && fwInput.click()"
            @dragover.prevent="fwDragging = true"
            @dragleave="fwDragging = false"
            @drop.prevent="onFirmwareDrop"
          >
            <strong>{{ fwLoading ? '正在载入内置固件…' : fwFile ? fwFile.name : '点击选择或拖入固件 .bin' }}</strong>
            <span class="muted">
              {{ fwLoading ? '从站点读取内置文件，不会上传' : fwParsed ? (fwSource === 'builtin' ? '内置文件已校验，可直接刷入；点击可改用本地文件' : '本地文件已校验，可以刷入') : '文件不会上传，只在本地解析' }}
            </span>
          </div>
          <input ref="fwInput" type="file" accept=".bin,application/octet-stream" hidden @change="onFirmwareFile" />

          <t-descriptions v-if="fwFile" class="file-meta" :column="2" bordered>
            <t-descriptions-item label="固件版本">{{ fwParsed ? fwParsed.version : '校验未通过' }}</t-descriptions-item>
            <t-descriptions-item label="文件大小">{{ (fwFile.size / 1024).toFixed(1) }} KB</t-descriptions-item>
            <t-descriptions-item label="写入数据">{{ fwParsed ? `${(fwParsed.payloadSize / 1024).toFixed(1)} KB` : '-' }}</t-descriptions-item>
            <t-descriptions-item label="分块">{{ fwParsed ? `${fwParsed.blocks} × 256 B` : '-' }}</t-descriptions-item>
            <t-descriptions-item label="识别结果" :span="2">
              <template v-if="fwParsed">
                <t-tag v-if="fwIdentified" theme="success" variant="light">已识别为 v8.01.49 中文增强固件</t-tag>
                <t-tag v-else theme="warning" variant="light">通用固件（仍可刷写，但字库需要中文增强固件才能显示）</t-tag>
              </template>
              <template v-else>不可刷写</template>
            </t-descriptions-item>
          </t-descriptions>

          <p v-if="fwError" class="err-text">{{ fwError }}</p>
          <div v-if="!serialReady" class="warn-box">
            固件刷写只能通过 USB 串口：请切换到「USB 串口」，并用 USB-C 数据线连接手台。
          </div>
          <t-progress v-if="running === 'firmware'" :percentage="store.operation.progress" />
          <div class="row">
            <t-button theme="danger" :disabled="!canFlash" :loading="running === 'firmware'" @click="startFirmware">开始刷入固件</t-button>
            <t-button variant="outline" :disabled="busy || fwLoading" @click="fwInput.click()">选择本地固件</t-button>
            <t-button v-if="fwSource === 'local'" variant="text" :disabled="busy || fwLoading" @click="useBuiltinFirmware">恢复内置</t-button>
          </div>
        </t-space>
      </t-card>

      <t-card title="第 2 步 · 中文增强字库">
        <t-space direction="vertical" size="medium" style="width: 100%">
          <div class="row">
            <t-tag v-if="fontLoading" variant="light">正在载入内置字库</t-tag>
            <t-tag v-else-if="fontSource === 'builtin'" theme="success" variant="light">已内置</t-tag>
            <t-tag v-else-if="fontSource === 'local'" theme="primary" variant="light">本地文件</t-tag>
            <span class="muted">Release v8.01.49</span>
            <a class="inline-link" :href="RELEASE_URL" target="_blank" rel="noopener">来源</a>
          </div>
          <div
            class="drop-zone"
            :class="{ dragging: fontDragging, disabled: busy || fontLoading }"
            @click="!busy && !fontLoading && fontInput.click()"
            @dragover.prevent="fontDragging = true"
            @dragleave="fontDragging = false"
            @drop.prevent="onFontDrop"
          >
            <strong>{{ fontLoading ? '正在载入内置字库…' : fontFile ? fontFile.name : '点击选择或拖入字库 .bin' }}</strong>
            <span class="muted">
              {{ fontLoading ? '从站点读取内置文件，不会上传' : fontParsed ? (fontSource === 'builtin' ? '内置字库已校验，可直接写入；点击可改用本地文件' : '本地文件已校验，可以写入') : '必须是 gb18030_l1_font_k10.bin（K10 列页布局）' }}
            </span>
          </div>
          <input ref="fontInput" type="file" accept=".bin,application/octet-stream" hidden @change="onFontFile" />

          <t-descriptions v-if="fontFile" class="file-meta" :column="2" bordered>
            <t-descriptions-item label="字库格式">{{ fontParsed ? `v${fontParsed.version} · 16×16` : '校验未通过' }}</t-descriptions-item>
            <t-descriptions-item label="字形数">{{ fontParsed ? fontParsed.glyphs.toLocaleString('zh-CN') : '-' }}</t-descriptions-item>
            <t-descriptions-item label="文件大小">{{ (fontFile.size / 1024).toFixed(1) }} KB</t-descriptions-item>
            <t-descriptions-item label="分块">{{ fontParsed ? `${fontParsed.blocks} × 128 B` : '-' }}</t-descriptions-item>
            <t-descriptions-item label="写入范围" :span="2">
              {{ fontParsed ? `${hex(fontParsed.addr)} – ${hex(fontParsed.end)}` : '-' }}
            </t-descriptions-item>
            <t-descriptions-item label="状态" :span="2">
              <t-tag v-if="fontParsed" theme="success" variant="light">K10 列页布局，可写入</t-tag>
              <template v-else>不可写入</template>
            </t-descriptions-item>
          </t-descriptions>

          <p v-if="fontError" class="err-text">{{ fontError }}</p>
          <div v-if="bleFont" class="warn-box">
            当前为蓝牙模式：字库约 762 KB，写入可能需要 30 分钟以上。为保证稳定，建议改用 USB 串口。
          </div>
          <div class="warn-box">
            字库会覆盖 {{ hex(font.FONT_ADDR) }} 起的资源区（结束地址必须低于 {{ hex(font.FONT_LIMIT) }}）。
            写入耗时较长，请保持供电与连接稳定；若中途失败，重新写入即可，不要反复开关机。
          </div>
          <t-progress v-if="running === 'font'" :percentage="store.operation.progress" />
          <div class="row">
            <t-button theme="primary" :disabled="!canWriteFont" :loading="running === 'font'" @click="startFont">写入字库</t-button>
            <t-button variant="outline" :disabled="busy || fontLoading" @click="fontInput.click()">选择本地字库</t-button>
            <t-button v-if="fontSource === 'local'" variant="text" :disabled="busy || fontLoading" @click="useBuiltinFont">恢复内置</t-button>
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
