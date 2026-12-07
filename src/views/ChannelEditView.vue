<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import K8 from '../core/layout.js'
import * as session from '../core/session.js'
import { tl } from '../i18n'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const index = Number(route.params.index)
const options = K8.OPTIONS
const scanlistLabels = options.scanlist
const ctcss = options.ctcss
const dcs = options.dcs
const isNew = ref(true)
const original = ref(null)

const form = reactive({
  name: '', rx: '', tx: '',
  power: 1, bandwidth: 0, step: 4, encryption: 0, pttid: 0, demode: 0, squelch: 3,
  scanlistIndex: 0, signal: 0,
  rxToneType: 0, rxDcs: dcs[0], rxCtc: ctcss[0],
  txToneType: 0, txDcs: dcs[0], txCtc: ctcss[0],
  busy: 0, reverse: 0, dtmfDecode: 0, aprsPtt: 0, aprsTxChannel: 0, aprsSwitch: 0
})

/** 亚音表里没有该文本时退回第一项，避免下拉框显示空白 */
function pickTone(list, text) {
  return text && list.includes(text) ? text : list[0]
}

/** 按亚音类型从标准表取值：1 模拟亚音、2/3 数字亚音、其余关闭 */
function toneOf(type, ctc, dcsValue) {
  if (type === 1) return K8.encodeTone(1, ctc)
  if (type === 2 || type === 3) return K8.encodeTone(type, dcsValue)
  return 0
}

onMounted(() => {
  if (!Number.isInteger(index) || index < 0 || index >= K8.TABLES.channel.count) {
    MessagePlugin.error(t('channelEdit.invalidIndex'))
    router.replace('/channels')
    return
  }
  const existing = (session.getSession().channels || []).find((ch) => Number(ch.index) === index)
  isNew.value = !existing
  if (!existing) return
  original.value = existing
  // 旧缓存可能只存了原始亚音数值，这里按原始字节重新推导文本
  const ch = K8.decorateChannel({ ...existing })
  const rxType = Number(ch.rxToneType) || 0
  const txType = Number(ch.txToneType) || 0
  Object.assign(form, {
    name: ch.name || '', rx: ch.rx || '', tx: ch.tx || '',
    power: ch.power ?? 1, bandwidth: ch.bandwidth ?? 0, step: ch.step ?? 4,
    encryption: ch.encryption ?? 0, pttid: ch.pttid ?? 0, demode: ch.demode ?? 0,
    squelch: ch.squelch ?? 3, scanlistIndex: K8.scanlistToIndex(ch.scanlist),
    signal: ch.signal ?? 0,
    rxToneType: rxType,
    rxCtc: pickTone(ctcss, rxType === 1 ? ch.rxToneText : ''),
    rxDcs: pickTone(dcs, (rxType === 2 || rxType === 3) ? ch.rxToneText : ''),
    txToneType: txType,
    txCtc: pickTone(ctcss, txType === 1 ? ch.txToneText : ''),
    txDcs: pickTone(dcs, (txType === 2 || txType === 3) ? ch.txToneText : ''),
    busy: ch.busy ?? 0, reverse: ch.reverse ?? 0, dtmfDecode: ch.dtmfDecode ?? 0,
    aprsPtt: ch.aprsPtt ?? 0, aprsTxChannel: ch.aprsTxChannel ?? 0,
    aprsSwitch: ch.aprsSwitch ?? 0
  })
})

const derived = computed(() => {
  const rx = K8.mhzToRaw(form.rx)
  const tx = K8.mhzToRaw(form.tx)
  if (!rx || !tx) return { label: t('common.none'), diff: '0' }
  const dir = tx > rx ? t('channelEdit.dirPlus') : (tx < rx ? t('channelEdit.dirMinus') : t('common.none'))
  return { label: dir, diff: (Math.abs(tx - rx) / 100000).toFixed(5) }
})

function validFrequency(raw) {
  const mhz = raw / 100000
  // 与 CPS Util.IsValidFreq 一致：25–76 / 108–600
  return (mhz >= 25 && mhz <= 76) || (mhz >= 108 && mhz <= 600)
}

function save() {
  const rxRaw = K8.mhzToRaw(form.rx)
  const txRaw = K8.mhzToRaw(form.tx)
  if (!validFrequency(rxRaw) || !validFrequency(txRaw)) {
    return MessagePlugin.error(t('channelEdit.freqRangeErr'))
  }
  // 保留原有对象里的其他字段（中继来源、备注、scanStart 等），只覆盖表单字段
  const ch = K8.decorateChannel({
    ...(original.value || {}),
    index,
    name: String(form.name || '').slice(0, 16),
    rx: K8.freqToMhz(rxRaw), tx: K8.freqToMhz(txRaw),
    freqDir: txRaw > rxRaw ? 1 : (txRaw < rxRaw ? 2 : 0),
    power: Number(form.power), bandwidth: Number(form.bandwidth), step: Number(form.step),
    encryption: Number(form.encryption), pttid: Number(form.pttid), demode: Number(form.demode),
    squelch: Number(form.squelch), scanlist: K8.indexToScanlist(Number(form.scanlistIndex)),
    signal: Number(form.signal),
    rxToneType: Number(form.rxToneType),
    rxTone: toneOf(Number(form.rxToneType), form.rxCtc, form.rxDcs),
    txToneType: Number(form.txToneType),
    txTone: toneOf(Number(form.txToneType), form.txCtc, form.txDcs),
    busy: Number(form.busy), reverse: Number(form.reverse), dtmfDecode: Number(form.dtmfDecode),
    aprsPtt: Number(form.aprsPtt), aprsTxChannel: Math.max(0, Math.min(8, Number(form.aprsTxChannel) || 0)),
    aprsSwitch: Number(form.aprsSwitch)
  })
  const channels = (session.getSession().channels || []).filter((item) => Number(item.index) !== index)
  channels.push(ch)
  channels.sort((a, b) => a.index - b.index)
  session.set({ channels })
  MessagePlugin.success(t('channelEdit.saved'))
  router.push('/channels')
}

function clear() {
  const dialog = DialogPlugin.confirm({
    header: t('channelEdit.deleteTitle'),
    body: t('channelEdit.deleteBody'),
    onConfirm: () => {
      session.set({ channels: (session.getSession().channels || []).filter((ch) => Number(ch.index) !== index) })
      dialog.hide()
      router.push('/channels')
    }
  })
}
</script>

<template>
  <div class="page-grid">
    <t-card :title="$t(isNew ? 'channelEdit.newTitle' : 'channelEdit.editTitle', { n: index + 1 })" :subtitle="$t('channelEdit.subtitle')">
      <div class="form-grid">
        <div class="field wide"><label class="field-label">{{ $t('channelEdit.nameField') }}</label><input v-model="form.name" class="input" maxlength="16" :placeholder="$t('channelEdit.namePlaceholder')" /></div>
        <div><label class="field-label">{{ $t('channelEdit.rxFreq') }}</label><input v-model="form.rx" class="input" placeholder="145.500" /></div>
        <div><label class="field-label">{{ $t('channelEdit.txFreq') }}</label><input v-model="form.tx" class="input" placeholder="145.500" /></div>
        <div class="wide"><label class="field-label">{{ $t('channelEdit.dirLabel') }}</label><div class="derived">{{ derived.label }} · {{ derived.diff }} MHz</div></div>
        <div><label class="field-label">{{ $t('channelEdit.scanlist') }}</label><select v-model.number="form.scanlistIndex" class="input"><option v-for="(label, value) in scanlistLabels" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.bandwidth') }}</label><select v-model.number="form.bandwidth" class="input"><option v-for="(label, value) in options.bandwidth" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.power') }}</label><select v-model.number="form.power" class="input"><option v-for="(label, value) in options.power" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.step') }}</label><select v-model.number="form.step" class="input"><option v-for="(label, value) in options.step" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.squelch') }}</label><select v-model.number="form.squelch" class="input"><option v-for="(label, value) in options.squelch" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.encryption') }}</label><select v-model.number="form.encryption" class="input"><option v-for="(label, value) in options.encryption" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.pttid') }}</label><select v-model.number="form.pttid" class="input"><option v-for="(label, value) in options.pttid" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.demode') }}</label><select v-model.number="form.demode" class="input"><option v-for="(label, value) in options.demode" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.signal') }}</label><select v-model.number="form.signal" class="input"><option v-for="(label, value) in options.signalSystem" :key="value" :value="value">{{ tl(label) }}</option></select></div>
      </div>
    </t-card>

    <t-card :title="$t('channelEdit.toneTitle')">
      <div class="form-grid">
        <div><label class="field-label">{{ $t('channelEdit.rxToneType') }}</label><select v-model.number="form.rxToneType" class="input"><option v-for="(label, value) in options.toneType" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.rxToneValue') }}</label><select v-if="form.rxToneType === 1" v-model="form.rxCtc" class="input"><option v-for="tone in ctcss" :key="tone" :value="tone">{{ tone }} Hz</option></select><select v-else-if="form.rxToneType === 2 || form.rxToneType === 3" v-model="form.rxDcs" class="input"><option v-for="tone in dcs" :key="tone" :value="tone">D{{ tone }}</option></select><input v-else class="input" disabled :value="$t('common.none')" /></div>
        <div><label class="field-label">{{ $t('channelEdit.txToneType') }}</label><select v-model.number="form.txToneType" class="input"><option v-for="(label, value) in options.toneType" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.txToneValue') }}</label><select v-if="form.txToneType === 1" v-model="form.txCtc" class="input"><option v-for="tone in ctcss" :key="tone" :value="tone">{{ tone }} Hz</option></select><select v-else-if="form.txToneType === 2 || form.txToneType === 3" v-model="form.txDcs" class="input"><option v-for="tone in dcs" :key="tone" :value="tone">D{{ tone }}</option></select><input v-else class="input" disabled :value="$t('common.none')" /></div>
      </div>
    </t-card>

    <t-card :title="$t('channelEdit.switchTitle')">
      <div class="form-grid">
        <div><label class="field-label">{{ $t('channelEdit.busyLock') }}</label><select v-model.number="form.busy" class="input"><option v-for="(label, value) in options.onOff" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.reverse') }}</label><select v-model.number="form.reverse" class="input"><option v-for="(label, value) in options.onOff" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.signalDecode') }}</label><select v-model.number="form.dtmfDecode" class="input"><option v-for="(label, value) in options.onOff" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.aprsPtt') }}</label><select v-model.number="form.aprsPtt" class="input"><option v-for="(label, value) in options.aprsPtt" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.aprsTxChannel') }}</label><select v-model.number="form.aprsTxChannel" class="input"><option v-for="(label, value) in options.aprsTxChannel" :key="value" :value="value">{{ tl(label) }}</option></select></div>
        <div><label class="field-label">{{ $t('channelEdit.aprsRxSwitch') }}</label><select v-model.number="form.aprsSwitch" class="input"><option v-for="(label, value) in options.onOff" :key="value" :value="value">{{ tl(label) }}</option></select></div>
      </div>
      <div class="row" style="margin-top:18px">
        <t-button theme="primary" @click="save">{{ $t('channelEdit.saveLocal') }}</t-button>
        <t-button variant="outline" @click="router.push('/channels')">{{ $t('common.back') }}</t-button>
        <t-button v-if="!isNew" theme="danger" variant="text" @click="clear">{{ $t('channelEdit.deleteChannel') }}</t-button>
      </div>
    </t-card>
  </div>
</template>
