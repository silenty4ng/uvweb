<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore, useCompactViewport } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import LogPanel from '../components/LogPanel.vue'
import { runOnce, detectDevice } from '../core/transport/index.js'
import K8 from '../core/layout.js'
import backup from '../core/backup.js'
import * as session from '../core/session.js'
import { formatDateTime } from '../i18n'

const { t } = useI18n()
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
    channelsAt: s.syncedAt?.channels ? formatDateTime(s.syncedAt.channels) : '-'
  }
}
refreshSummary()

function fail(err) { MessagePlugin.error(err.message || String(err)) }

async function detect() {
  try {
    const info = await detectDevice(store.mode)
    MessagePlugin.success(t('device.deviceReady', { name: info.version || info.name }))
  } catch (err) { fail(err) }
}

async function reboot() {
  try {
    await runOnce(store.mode, (transport) => transport.reboot(), t('device.reboot'))
    MessagePlugin.success(t('device.rebootSent'))
  } catch (err) { fail(err) }
}

async function doBackup() {
  try {
    await runOnce(store.mode, async (transport) => {
      const bytes = await transport.readBlocks(backup.FLASH.addr, backup.FLASH.size, {
        onBlock: (done, total) => store.setProgress(done / total * 100)
      })
      const saved = backup.saveToFile(backup.serialize(bytes))
      MessagePlugin.success(t('device.backupDone', { name: saved.name }))
    }, t('device.backup'))
  } catch (err) { fail(err) }
}

async function doFullBackup() {
  try {
    await runOnce(store.mode, async (transport) => {
      const bytes = await transport.readBlocks(backup.FULL.addr, backup.FULL.size, {
        onBlock: (done, total) => store.setProgress(done / total * 100)
      })
      const saved = backup.saveBin(bytes)
      MessagePlugin.success(t('device.imageDone', { name: saved.name }))
    }, t('device.fullBackupOp'))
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
    MessagePlugin.success(t('device.restored', { range: backup.rangeLabel(parsed.meta) }))
  } catch (err) { fail(err) }
  event.target.value = ''
}

async function onBinFile(event) {
  const file = event.target.files?.[0]
  if (!file) return
  try {
    const bytes = await backup.readBin(file)
    if (!backup.isFullImage(bytes)) throw new Error(t('device.imageBadLength'))
    const dialog = DialogPlugin.confirm({
      header: t('device.imageRestoreTitle'),
      body: t('device.imageRestoreBody'),
      confirmBtn: t('device.confirmRestore'),
      onConfirm: async () => {
        dialog.hide()
        try {
          await runOnce(store.mode, (transport) => backup.writeFull(bytes, transport, (done, total) => store.setProgress(done / total * 100)), t('device.imageRestoreTitle'))
          MessagePlugin.success(t('device.imageRestoreDone'))
        } catch (err) { fail(err) }
      }
    })
  } catch (err) { fail(err) }
  event.target.value = ''
}

function clearCache() {
  const dialog = DialogPlugin.confirm({
    header: t('device.clearCache'),
    body: t('device.clearCacheBody'),
    onConfirm: () => { session.clear(); refreshSummary(); dialog.hide(); MessagePlugin.success(t('device.cacheCleared')) }
  })
}

const canDetect = computed(() => !store.operation.active)

// 窄屏下描述列表改单列，避免长标签（俄语等）挤到值列造成重叠
const isCompact = useCompactViewport()
const descColumn = computed(() => (isCompact.value ? 1 : 2))
</script>

<template>
  <div class="page-grid cols-2">
    <div class="page-grid">
      <t-card :title="$t('device.connectMode')">
        <template #actions><TransportSwitch /></template>
        <t-space direction="vertical" size="medium" style="width: 100%">
          <p class="tips">{{ $t('device.connectTips') }}</p>
          <t-space break-line>
            <t-button theme="primary" :disabled="!canDetect" @click="detect">{{ $t('device.detect') }}</t-button>
            <t-button theme="default" :disabled="!canDetect" @click="reboot">{{ $t('device.reboot') }}</t-button>
          </t-space>
        </t-space>
      </t-card>

      <t-card :title="$t('device.localConfig')">
        <t-descriptions :column="descColumn" bordered>
          <t-descriptions-item :label="$t('device.channelsCached')">{{ $t('device.entries', { n: summary.channels }) }}</t-descriptions-item>
          <t-descriptions-item :label="$t('device.lastSync')">{{ summary.channelsAt }}</t-descriptions-item>
          <t-descriptions-item :label="$t('device.settingsCached')">{{ summary.settings ? $t('device.read') : $t('device.notRead') }}</t-descriptions-item>
          <t-descriptions-item :label="$t('device.fmCached')">{{ summary.fm ? $t('device.read') : $t('device.notRead') }}</t-descriptions-item>
        </t-descriptions>
        <div class="row" style="margin-top:14px">
          <t-button theme="danger" variant="outline" @click="clearCache">{{ $t('device.clearCache') }}</t-button>
        </div>
      </t-card>

      <t-card :title="$t('device.backupTitle')">
        <t-space direction="vertical" style="width: 100%">
          <div class="row">
            <t-button theme="primary" variant="outline" @click="doBackup">{{ $t('device.backup') }}</t-button>
            <t-button theme="default" variant="outline" @click="jsonInput.click()">{{ $t('device.restoreCache') }}</t-button>
            <input ref="jsonInput" type="file" accept=".json,application/json" hidden @change="onJsonFile" />
          </div>
          <p class="tips">{{ $t('device.backupTips') }}</p>
          <div class="row">
            <t-button theme="warning" variant="outline" @click="doFullBackup">{{ $t('device.fullBackup') }}</t-button>
            <t-button theme="danger" variant="outline" @click="binInput.click()">{{ $t('device.fullRestore') }}</t-button>
            <input ref="binInput" type="file" accept=".bin,application/octet-stream" hidden @change="onBinFile" />
          </div>
          <p class="tips">{{ $t('device.fullBackupTips') }}</p>
        </t-space>
      </t-card>
    </div>
    <LogPanel />
  </div>
</template>
