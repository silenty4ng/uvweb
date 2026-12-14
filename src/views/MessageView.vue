<script setup>
import { onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import { runOnce } from '../core/transport/index.js'
import aprs from '../core/aprs.js'

const { t } = useI18n()
const store = useAppStore()
const DRAFT_KEY = 'uvk10p-aprs-draft'
/** 正文字符编码方案：ascii（默认，仅可打印字符）/ gb18030 / utf-8 */
const ENC_OPTIONS = [
  { value: 'ascii', label: 'ASCII' },
  { value: 'gb18030', label: 'GB18030' },
  { value: 'utf-8', label: 'UTF-8' }
]
const form = reactive({
  destCall: 'APRS', destSsid: '0', srcCall: '', srcSsid: '0',
  addressee: '', path: 'WIDE1-1,WIDE2-1', message: '', encoding: 'ascii'
})
const packetHex = ref('')

onMounted(() => {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (raw) Object.assign(form, JSON.parse(raw))
  } catch (e) {}
  if (!ENC_OPTIONS.some((opt) => opt.value === form.encoding)) form.encoding = 'ascii'
})

function saveDraft() {
  localStorage.setItem(DRAFT_KEY, JSON.stringify(form))
}

function build() {
  const packet = aprs.buildMessage({
    to: form.destCall,
    toSsid: Number(form.destSsid),
    from: form.srcCall,
    fromSsid: Number(form.srcSsid),
    addressee: form.addressee,
    path: form.path,
    message: form.message,
    encoding: form.encoding
  })
  packetHex.value = aprs.hex(packet)
  return packet
}

async function send() {
  try {
    const packet = build()
    await runOnce(store.mode, (transport) => transport.sendAprsPacket(packet), t('ops.sendAprs'))
    saveDraft()
    MessagePlugin.success(t('aprs.sent', { n: packet.length }))
  } catch (err) { MessagePlugin.error(err.message) }
}

/** 预览同样要捕获校验错误，否则非法输入只会在控制台报错、界面上没有提示 */
function preview() {
  try {
    build()
  } catch (err) {
    packetHex.value = ''
    MessagePlugin.error(err.message)
  }
}
</script>

<template>
  <div class="page-grid cols-2">
    <div class="page-grid">
      <t-card :title="$t('aprs.title')">
        <template #actions><TransportSwitch /></template>
        <div class="form-grid">
          <div><label class="field-label">{{ $t('aprs.targetCallsign') }}</label><input v-model="form.destCall" class="input" placeholder="APRS" /></div>
          <div><label class="field-label">{{ $t('aprs.targetSsid') }}</label><input v-model="form.destSsid" class="input" type="number" min="0" max="15" /></div>
          <div><label class="field-label">{{ $t('aprs.sourceCallsign') }}</label><input v-model="form.srcCall" class="input" placeholder="BG1XXX" /></div>
          <div><label class="field-label">{{ $t('aprs.sourceSsid') }}</label><input v-model="form.srcSsid" class="input" type="number" min="0" max="15" /></div>
          <div><label class="field-label">{{ $t('aprs.recipient') }}</label><input v-model="form.addressee" class="input" placeholder="BG1YYY" /></div>
          <div><label class="field-label">{{ $t('aprs.path') }}</label><input v-model="form.path" class="input" placeholder="WIDE1-1,WIDE2-1" /></div>
          <div class="wide"><label class="field-label">{{ $t('aprs.content') }}</label><input v-model="form.message" class="input" :placeholder="$t('aprs.contentPlaceholder')" /></div>
          <div><label class="field-label">{{ $t('aprs.encoding') }}</label>
            <select v-model="form.encoding" class="input">
              <option v-for="opt in ENC_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
          </div>
        </div>
        <div class="row" style="margin-top:16px">
          <t-button variant="outline" @click="preview">{{ $t('aprs.preview') }}</t-button>
          <t-button theme="primary" @click="send">{{ $t('aprs.send') }}</t-button>
          <t-button variant="text" @click="saveDraft">{{ $t('aprs.saveDraft') }}</t-button>
        </div>
      </t-card>
      <t-card v-if="packetHex" :title="$t('aprs.previewTitle')"><div class="mono preview">{{ packetHex }}</div></t-card>
    </div>
    <t-card :title="$t('aprs.infoTitle')">
      <p class="tips">{{ $t('aprs.info1') }}</p>
      <p class="tips">{{ $t('aprs.info2') }}</p>
    </t-card>
  </div>
</template>

<style scoped>
.preview {
  padding: 12px 14px;
  background: var(--uv-board);
  border-radius: 12px;
  color: var(--uv-board-ink);
  box-shadow: inset 0 2px 6px rgba(0, 0, 0, .12);
  word-break: break-all;
  line-height: 1.85;
  font-size: 12px;
}
</style>
