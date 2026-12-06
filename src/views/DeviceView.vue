<script setup>
import { computed, ref } from 'vue'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import LogPanel from '../components/LogPanel.vue'
import { runOnce, detectDevice } from '../core/transport/index.js'
import K8 from '../core/layout.js'
import backup from '../core/backup.js'
import * as session from '../core/session.js'

const store = useAppStore()
const jsonInput = ref(null)
const binInput = ref(null)
const summary = ref({})

function refreshSummary() {
  const s = session.getSession()
  summary.value = {
    channels: (s.channels || []).length,
    settings: !!s.settings,
    fm: !!s.fm,
    vfo: !!s.vfoRaw,
    channelsAt: s.syncedAt?.channels ? new Date(s.syncedAt.channels).toLocaleString('zh-CN') : '-'
  }
}
refreshSummary()

function fail(err) { MessagePlugin.error(err.message || String(err)) }

async function detect() {
  try {
    const info = await detectDevice(store.mode)
    MessagePlugin.success(`设备就绪：${info.version || info.name}`)
  } catch (err) { fail(err) }
}

async function reboot() {
  try {
    await runOnce(store.mode, (transport) => transport.reboot(), '重启设备')
    MessagePlugin.success('重启指令已发送')
  } catch (err) { fail(err) }
}

async function doBackup() {
  try {
    await runOnce(store.mode, async (transport) => {
      const bytes = await transport.readBlocks(backup.FLASH.addr, backup.FLASH.size, {
        onBlock: (done, total) => store.setProgress(done / total * 100)
      })
      const saved = backup.saveToFile(backup.serialize(bytes))
      MessagePlugin.success(`备份已下载：${saved.name}`)
    }, '备份到文件')
  } catch (err) { fail(err) }
}

async function doFullBackup() {
  try {
    await runOnce(store.mode, async (transport) => {
      const bytes = await transport.readBlocks(backup.FULL.addr, backup.FULL.size, {
        onBlock: (done, total) => store.setProgress(done / total * 100)
      })
      const saved = backup.saveBin(bytes)
      MessagePlugin.success(`整片镜像已下载：${saved.name}`)
    }, '完整备份')
  } catch (err) { fail(err) }
}

function applyRestoredCache(bytes) {
  const channels = backup.extractChannels(bytes)
  const records = new Uint8Array(K8.TABLES.channel.count * K8.TABLES.channel.size)
  records.fill(0xFF)
  channels.forEach((channel) => {
    const from = channel.index * K8.TABLES.channel.size
    records.set(K8.encodeChannel(channel), from)
  })
  const flags = new Uint8Array(K8.TABLES.flag.count).fill(0xFF)
  channels.forEach((channel) => { flags[channel.index] = K8.flagForFreq(channel.rx) })
  const now = Date.now()
  session.set({
    channels,
    channelRaw: { records, flags },
    settings: backup.extractSettings(bytes),
    fm: backup.extractFm(bytes),
    vfoRaw: backup.extractVfo(bytes),
    logo: backup.extractLogo(bytes),
    syncedAt: { channels: now, settings: now, vfo: now, fm: now }
  })
  refreshSummary()
}

async function onJsonFile(event) {
  const file = event.target.files?.[0]
  if (!file) return
  try {
    const parsed = backup.parse(await backup.readFile(file))
    applyRestoredCache(parsed.bytes)
    MessagePlugin.success(`已恢复 ${backup.rangeLabel(parsed.meta)} 配置到缓存，请到各页面写入设备`)
  } catch (err) { fail(err) }
  event.target.value = ''
}

async function onBinFile(event) {
  const file = event.target.files?.[0]
  if (!file) return
  try {
    const bytes = await backup.readBin(file)
    if (!backup.isFullImage(bytes)) throw new Error('整片镜像长度不符，应为 2093056 B')
    const dialog = DialogPlugin.confirm({
      header: '整片镜像恢复',
      body: '该操作会覆盖设备 0x000000–0x1FF000 的全部数据，耗时较长且不可撤销。确定继续吗？',
      confirmBtn: '确认恢复',
      onConfirm: async () => {
        dialog.hide()
        try {
          await runOnce(store.mode, (transport) => backup.writeFull(bytes, transport, (done, total) => store.setProgress(done / total * 100)), '整片镜像恢复')
          MessagePlugin.success('整片镜像恢复完成')
        } catch (err) { fail(err) }
      }
    })
  } catch (err) { fail(err) }
  event.target.value = ''
}

function clearCache() {
  const dialog = DialogPlugin.confirm({
    header: '清空本地配置',
    body: '只会清空浏览器中的本地配置数据，不会修改设备。确定继续吗？',
    onConfirm: () => { session.clear(); refreshSummary(); dialog.hide(); MessagePlugin.success('本地配置已清空') }
  })
}

const canDetect = computed(() => !store.operation.active)
</script>

<template>
  <div class="page-grid cols-2">
    <div class="page-grid">
      <t-card title="连接模式">
        <t-space direction="vertical" size="medium">
          <TransportSwitch />
          <p class="tips">配置数据保存在本机浏览器；设备不会被记住。每次“读取设备”“写入设备”“检测设备”都会弹出系统选择器，操作完成后自动断开。</p>
          <t-space>
            <t-button theme="primary" :disabled="!canDetect" @click="detect">检测设备</t-button>
            <t-button theme="default" :disabled="!canDetect" @click="reboot">重启设备</t-button>
          </t-space>
        </t-space>
      </t-card>

      <t-card title="本地配置">
        <t-descriptions :column="2" bordered>
          <t-descriptions-item label="信道缓存">{{ summary.channels }} 条</t-descriptions-item>
          <t-descriptions-item label="最后同步">{{ summary.channelsAt }}</t-descriptions-item>
          <t-descriptions-item label="设置缓存">{{ summary.settings ? '已读取' : '未读取' }}</t-descriptions-item>
          <t-descriptions-item label="收音机缓存">{{ summary.fm ? '已读取' : '未读取' }}</t-descriptions-item>
        </t-descriptions>
        <div class="row" style="margin-top:14px">
          <t-button theme="danger" variant="outline" @click="clearCache">清空本地配置</t-button>
        </div>
      </t-card>

      <t-card title="备份与恢复">
        <t-space direction="vertical">
          <div class="row">
            <t-button theme="primary" variant="outline" @click="doBackup">备份到文件</t-button>
            <t-button theme="default" variant="outline" @click="jsonInput.click()">恢复备份到缓存</t-button>
            <input ref="jsonInput" type="file" accept=".json,application/json" hidden @change="onJsonFile" />
          </div>
          <p class="tips">备份范围约 280 KB，包含信道、设置、收音机、短信、开机图片等；恢复到缓存后需到对应页面点击“写入设备”。</p>
          <div class="row">
            <t-button theme="warning" variant="outline" @click="doFullBackup">完整备份（高级）</t-button>
            <t-button theme="danger" variant="outline" @click="binInput.click()">整片镜像恢复（高级）</t-button>
            <input ref="binInput" type="file" accept=".bin,application/octet-stream" hidden @change="onBinFile" />
          </div>
          <p class="tips">整片镜像为 2 MB，约 1.6 万次 128B 写入，耗时较长；操作前请确认电量并保持连接。</p>
        </t-space>
      </t-card>
    </div>
    <LogPanel />
  </div>
</template>
