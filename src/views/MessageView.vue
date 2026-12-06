<script setup>
import { onMounted, reactive, ref } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import TransportSwitch from '../components/TransportSwitch.vue'
import { runOnce } from '../core/transport/index.js'
import aprs from '../core/aprs.js'

const store = useAppStore()
const DRAFT_KEY = 'uvk10p-aprs-draft'
const form = reactive({
  destCall: 'APRS', destSsid: '0', srcCall: '', srcSsid: '0',
  addressee: '', path: 'WIDE1-1,WIDE2-1', message: ''
})
const packetHex = ref('')

onMounted(() => {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (raw) Object.assign(form, JSON.parse(raw))
  } catch (e) {}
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
    message: form.message
  })
  packetHex.value = aprs.hex(packet)
  return packet
}

async function send() {
  try {
    const packet = build()
    await runOnce(store.mode, (transport) => transport.sendAprsPacket(packet), '发送 APRS 消息')
    saveDraft()
    MessagePlugin.success(`消息已发送（${packet.length} B）`)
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
      <t-card title="APRS 消息">
        <template #actions><TransportSwitch /></template>
        <div class="form-grid">
          <div><label class="field-label">目标呼号</label><input v-model="form.destCall" class="input" placeholder="APRS" /></div>
          <div><label class="field-label">目标 SSID</label><input v-model="form.destSsid" class="input" type="number" min="0" max="15" /></div>
          <div><label class="field-label">源呼号</label><input v-model="form.srcCall" class="input" placeholder="BG1XXX" /></div>
          <div><label class="field-label">源 SSID</label><input v-model="form.srcSsid" class="input" type="number" min="0" max="15" /></div>
          <div><label class="field-label">收件人</label><input v-model="form.addressee" class="input" placeholder="BG1YYY" /></div>
          <div><label class="field-label">路径</label><input v-model="form.path" class="input" placeholder="WIDE1-1,WIDE2-1" /></div>
          <div class="wide"><label class="field-label">消息内容（仅可见 ASCII）</label><input v-model="form.message" class="input" placeholder="Hello from UV-K10 Pro" /></div>
        </div>
        <div class="row" style="margin-top:16px">
          <t-button variant="outline" @click="preview">预览帧</t-button>
          <t-button theme="primary" @click="send">发送到设备</t-button>
          <t-button variant="text" @click="saveDraft">保存草稿</t-button>
        </div>
      </t-card>
      <t-card v-if="packetHex" title="AX.25 帧预览"><div class="mono preview">{{ packetHex }}</div></t-card>
    </div>
    <t-card title="说明">
      <p class="tips">消息经 AX.25/APRS 编码后，通过 type 733 报文发给手台，由手台自行发射。呼号只接受 A–Z0–9，消息内容只接受可打印 ASCII。</p>
      <p class="tips">蓝牙与 USB 串口都支持；每次发送都会重新选择设备，发送完成后自动断开。</p>
    </t-card>
  </div>
</template>

<style scoped>
.preview {
  padding: 12px 14px;
  background: #0b1220;
  border-radius: 10px;
  color: #cbd5e1;
  word-break: break-all;
  line-height: 1.85;
  font-size: 12px;
}
</style>
