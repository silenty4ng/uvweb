/**
 * K8 信道编解码适配层。
 * 真正的 64 字节布局、选项表与名称表定义在 k8-layout.js。
 */
import K8 from './layout.js'

const module = { exports: {} }
const exports = module.exports

const CHANNEL_SIZE = K8.TABLES.channel.size
const CHANNEL_NAME_SIZE = 16

const POWER_LABELS = K8.OPTIONS.power
const BANDWIDTH_LABELS = K8.OPTIONS.bandwidth
const DIRECTION_LABELS = K8.OPTIONS.direction
const TONE_LABELS = K8.OPTIONS.toneType
const STEP_LABELS = K8.OPTIONS.step
const ENCRYPT_LABELS = K8.OPTIONS.encryption
const PTTID_LABELS = K8.OPTIONS.pttid
const SQUELCH_LABELS = K8.OPTIONS.squelch
const DEMODE_LABELS = K8.OPTIONS.demode
const SIGNAL_LABELS = K8.OPTIONS.signalSystem
const APRS_PTT_LABELS = K8.OPTIONS.aprsPtt
const ON_OFF_LABELS = K8.OPTIONS.onOff
const CTCSS_LABELS = K8.OPTIONS.ctcss
const DCS_LABELS = K8.OPTIONS.dcs
const APRS_CHANNEL_LABELS = K8.OPTIONS.aprsTxChannel
const SCANLIST_LABELS = K8.OPTIONS.scanlist

function decode(raw, index) { return K8.decodeChannel(raw, index) }
function encode(ch, original) { return K8.encodeChannel(ch, original) }
function parseFrequency(input) { return K8.mhzToRaw(input) }
function formatFreq(raw) { return K8.freqToMhz(raw) }
function normalizeMhz(input) { return K8.freqToMhz(K8.mhzToRaw(input)) }
function decodeTone(type, raw) { return K8.decodeTone(type, raw) }
function encodeTone(type, text) { return K8.encodeTone(type, text) }
function scanlistToIndex(byte) { return K8.scanlistToIndex(byte) }
function indexToScanlist(index) { return K8.indexToScanlist(index) }

module.exports = {
  CHANNEL_SIZE, CHANNEL_NAME_SIZE,
  POWER_LABELS, BANDWIDTH_LABELS, DIRECTION_LABELS,
  TONE_LABELS, STEP_LABELS, ENCRYPT_LABELS, PTTID_LABELS,
  SQUELCH_LABELS, DEMODE_LABELS, SIGNAL_LABELS, APRS_PTT_LABELS, ON_OFF_LABELS,
  CTCSS_LABELS, DCS_LABELS, APRS_CHANNEL_LABELS, SCANLIST_LABELS,
  decode, encode, parseFrequency, formatFreq, normalizeMhz, decodeTone, encodeTone,
  scanlistToIndex, indexToScanlist
}

export default module.exports
