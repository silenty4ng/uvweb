/**
 * UV-K10Pro 闪存布局（BLE 使用 K8 协议）
 *
 * 所有地址、长度、字段偏移严格对齐官方 CPS 反编译证据：
 *   地址常量   _k7decomp/UV-K10 Pro.decompiled.cs:14218-14252  (g_* 常量)
 *   结构体     :31884 CPS_CHANNEL_INFO / :31940 CPS_VFO_INFO / :32087 CPS_SCAN_INFO
 *              :32106 CPS_GEN_INFO / :32290 CPS_GEN2_INFO / :32448 CPS_DTMF_CONTACT_INFO
 *              :32519 CPS_CHANNEL_IDX_INFO
 *   读取流程   CpsReadChannel(:38432) CpsReadVfo(:38521) CpsReadGen(:38557)
 *              CpsReadGen2(:38551) CpsReadCHN_Idx(:38616) CpsReadScan(:38563)
 *              CpsReadDtmfContact(:38604) CpsReadPassword(:38402)
 * 字段偏移同时与 APK assets/K8.json 的 addr/offset 一致。
 */
import P from './protocol.js'
import GB from './gb18030.js'

const module = { exports: {} }
const exports = module.exports

/** CPS g_* 地址常量（注释内为 CPS 十进制原值） */
const ADDR = {
  offset: 0x00000,          // g_offet_addr = 0
  channel: 0x00000,         // g_channel_addr = 0
  vfo: 0x10000,             // g_vfo_addr = 65536
  channelFlag: 0x11000,     // g_channel_flag_addr = 69632
  fm: 0x12000,              // g_fm_addr = 73728
  gen: 0x13000,             // g_gen_addr = 77824
  gen2: 0x14000,            // g_gen2_addr = 81920
  channelIdx: 0x15000,      // g_channel_idx_addr = 86016
  scan: 0x16000,            // g_scan_addr = 90112
  pwronPassword: 0x17000,   // g_pwron_password_addr = 94208
  cpsPassword: 0x18000,     // g_cps_password = 98304
  hideParam: 0x19000,       // g_hide_param_addr = 102400
  dtmfContact: 0x1A000,     // g_dtmf_contact_addr = 106496
  tone5Contact: 0x1A800,    // g_5tone_contact_addr = 108544
  ultraHighPower: 0x1B000,  // CpsReadUltraHighPowerFlag = 110592 (8B)
  lockFreq: 0x1C000,        // g_lockfreq_addr = 114688
  aprs: 0x1E000,            // g_aprs = 122880
  predefinedSms: 0x2E000,   // CpsReadAprsPreDefineMSM = 188416
  pwronPicture: 0x45000,    // g_pwron_picture = 282624
  resource: 0x50000         // g_resource_addr = 327680
}

/** CPS 结构体长度（全部 Pack=1，无对齐填充） */
const SIZE = {
  channel: 64,              // CPS_CHANNEL_INFO: resv3 结束于 64
  vfo: 64,                  // CPS_VFO_INFO
  channelFlag: 999,         // CPS_CHANNEL_FLAG_INFO.ch
  vfoFlag: 7,               // CPS_CHANNEL_FLAG_INFO.vfo
  scan: 128,                // CPS_SCAN_INFO
  dtmfContact: 24,          // CPS_DTMF_CONTACT_INFO = name[16] + id[8]
  gen: 296,                 // CPS_GEN_INFO: ble_dev_name 结束于 296
  gen2: 112,                // CPS_GEN2_INFO: device_name 结束于 112
  channelIdx: 16,           // CPS_CHANNEL_IDX_INFO = 8 × u16
  pwronPassword: 4,         // CpsReadPassword/CpsWritePassword: ReadBlock(94208, 4)
  ultraHighPower: 8,        // CpsReadUltraHighPowerFlag
  aprs: 256,                // CPS_APRS_Config：AutoReplyText[56] 结束于 256
  hideParam: 168,           // CPS_HIDE_PARAM_INFO：ble_mac[6]@160 + resv10[2]@166，结束于 168
  lockFreq: 160,            // CPS_LOCK_FREQ_INFO：resv7 结束于 160
  contact: 24,              // CPS_DTMF_CONTACT_INFO / CPS_5TONE_CONTACT_INFO = name[16] + id[8]
  page: 4096                // CPS WriteAddr10000_1f000 的整页写入单位
}

const TABLES = {
  channel: { addr: ADDR.channel, count: 999, size: SIZE.channel },
  flag: { addr: ADDR.channelFlag, count: SIZE.channelFlag, size: 1 },
  vfo: { addr: ADDR.vfo, count: 14, size: SIZE.vfo },
  vfoFlag: { addr: ADDR.channelFlag + SIZE.channelFlag, count: SIZE.vfoFlag, size: 1 },
  scan: { addr: ADDR.scan, count: 32, size: SIZE.scan },
  dtmfContact: { addr: ADDR.dtmfContact, count: 16, size: SIZE.dtmfContact },
  tone5Contact: { addr: ADDR.tone5Contact, count: 16, size: SIZE.contact },
  lockFreq: { addr: ADDR.lockFreq, count: 8, size: SIZE.lockFreq }   // LockFreq.MAX_ITEM = 8
}

/** 设置页读写的块，长度取 CPS 对应读取函数的实际长度 */
const SETTINGS_BLOCKS = [
  { addr: ADDR.gen, len: SIZE.gen },                     // CpsReadGen(77824, sizeof CPS_GEN_INFO)
  { addr: ADDR.gen2, len: SIZE.gen2 },                   // CpsReadGen2(81920, sizeof CPS_GEN2_INFO)
  { addr: ADDR.channelIdx, len: SIZE.channelIdx },       // CpsReadCHN_Idx(86016, 16)
  { addr: ADDR.pwronPassword, len: SIZE.pwronPassword }, // CpsReadPassword(94208, 4)
  { addr: ADDR.hideParam, len: SIZE.hideParam },         // CpsReadHideParam(102400, sizeof CPS_HIDE_PARAM_INFO)
  { addr: ADDR.aprs, len: SIZE.aprs },                   // ConvertCpsAprsParam / GetAprsParam(122880, 256)
  { addr: ADDR.ultraHighPower, len: SIZE.ultraHighPower }, // CpsReadUltraHighPowerFlag(110592)
  { addr: ADDR.dtmfContact, len: SIZE.contact * TABLES.dtmfContact.count }, // CpsReadDtmfContact(106496, 24×16)
  { addr: ADDR.tone5Contact, len: SIZE.contact * TABLES.tone5Contact.count }, // CpsRead_5toneContact(108544, 24×16)
  { addr: ADDR.lockFreq, len: SIZE.lockFreq * TABLES.lockFreq.count }  // CpsReadLockFreq(114688, 160×8)
]

/**
 * 收音机频段（FM/LW/MW/SW）@0x12000 整页 4096B
 * CPS：CpsReadFm = ReadBlock(73728, 256 + 512*3 + sizeof(CPS_SW_INFO))
 *      FM/LW/MW 为 CPS_FM_INFO（8B 头 + 33×8B），SW 为 CPS_SW_INFO（8B 头 + 129×8B）
 *      组基址 0x12100 / 0x12300 / 0x12500 / 0x12700（页内 +0x100/0x300/0x500/0x700）
 * 每槽 CPS_FM_FREQ_INFO = u32 freq(10Hz) + u8 demode + u8 resv + u16 bfo = 8B
 *
 * 注意：每组的第 1 个槽（offset 处）是 VFO 频率，不是收音机频道。
 * FM/LW/MW 的可编辑频道为 32 个（33 - 1），SW 为 128 个（129 - 1）。
 * 这也与 APK 的 num_1_32（FM/LW/MW）和 num_1_128（SW）一致。
 */
const FM_PAGE = { addr: ADDR.fm, size: SIZE.page, header: 8, slot: 8 }

/** 收音机解调方式取值（APK radio_demode_option：AM=1、LSB=2、USB=3，0 为 FM） */
const FM_DEMODE_LABELS = ['FM', 'AM', 'LSB', 'USB']

/**
 * FM 组只支持 FM（demode 固定 0）；LW/MW/SW 为 AM/LSB/USB。
 * demodes 为该组允许的取值列表，顺序即 picker 下标。
 *
 * 注意：每组的第 1 个槽（offset + header 处）是 VFO 频率，不是收音机频道。
 * FM/LW/MW 共 33 个槽（1 个 VFO + 32 个频道），SW 共 129 个槽
 * （1 个 VFO + 128 个频道）。这也与 APK 的 num_1_32（FM/LW/MW）和
 * num_1_128（SW）一致。VFO 槽在列表中显示为「VFO」，仍可读写。
 */
const FM_GROUPS = [
  // range：该组允许的频率范围（MHz），对齐 CPS wfm_fm 的 fmRange/LwRange/MwRange/SwRange
  { key: 'fm', label: 'FM', offset: 0x100, slots: 33, demodes: [0], range: [76, 108] },          // 0x12100 CPS_FM_INFO
  { key: 'lw', label: 'LW', offset: 0x300, slots: 33, demodes: [1, 2, 3], range: [0.15, 0.52] },  // 0x12300 CPS_FM_INFO
  { key: 'mw', label: 'MW', offset: 0x500, slots: 33, demodes: [1, 2, 3], range: [0.52, 1.8] },   // 0x12500 CPS_FM_INFO
  { key: 'sw', label: 'SW', offset: 0x700, slots: 129, demodes: [1, 2, 3], range: [1.8, 30] }     // 0x12700 CPS_SW_INFO
]

/** 频率显示用：最多 3 位小数，去掉末尾的 0 */
function fmtBandMhz(v) {
  return String(Math.round(v * 1000) / 1000)
}

/** 某频段的合法频率范围与示例值（CPS wfm_fm：FM 76–108、LW 0.15–0.52、MW 0.52–1.8、SW 1.8–30 MHz） */
function fmRange(group) {
  const g = fmGroup(group)
  const r = (g && g.range) || [0, 0]
  return {
    min: r[0],
    max: r[1],
    text: fmtBandMhz(r[0]) + '–' + fmtBandMhz(r[1]) + ' MHz',
    sample: fmtBandMhz((r[0] + r[1]) / 2)
  }
}

/** 频率（MHz）是否落在该频段范围内；边界含端点，与 CPS ValidateFrequency 判定一致 */
function fmFreqValid(group, mhz) {
  const v = typeof mhz === 'number' ? mhz : parseFloat(mhz)
  const r = fmRange(group)
  return isFinite(v) && v >= r.min && v <= r.max
}

/** BFO（拍频微调）取值范围，对齐 CPS IsValidRange(bfo, -32768, 32768) */
const FM_BFO_MIN = -32768
const FM_BFO_MAX = 32767

/** BFO 是否为合法整数（有符号 16 位） */
function fmBfoValid(v) {
  const n = typeof v === 'number' ? v : parseInt(v, 10)
  return isFinite(n) && n === Math.floor(n) && n >= FM_BFO_MIN && n <= FM_BFO_MAX
}

/** LSB(2)/USB(3) 才需要 BFO 拍频微调；AM/FM 用不到 */
function fmIsSsb(demode) {
  const v = parseInt(demode, 10)
  return v === 2 || v === 3
}

/** 某组允许的解调方式取值与显示名 */
function fmDemodes(group) {
  const g = fmGroup(group)
  const values = (g && g.demodes && g.demodes.length) ? g.demodes : [0]
  return {
    values,
    labels: values.map(v => FM_DEMODE_LABELS[v] || ('M' + v))
  }
}

/**
 * A/B 段当前信道下拉（CPS gen_A_MR_VFO_Items / gen_B_MR_VFO_Items）：
 * 下标 0..998 = CH-001..CH-999，999..1005 = A-F01..A-F07（B 段同理）
 */
function segmentChannelOptions(prefix) {
  const list = []
  for (let i = 1; i <= TABLES.channel.count; i++) list.push('CH-' + String(i).padStart(3, '0'))
  for (let i = 1; i <= 7; i++) list.push(prefix + '-F' + String(i).padStart(2, '0'))
  return list
}

/**
 * 时区下拉（CPS GenerateUtcOffsetItems）：-11:30 → +12:00，步长 30 分钟，共 48 项；
 * 设备里存的是列表下标（0..47），不是分钟数
 */
function timeZoneOptions() {
  const list = []
  for (let i = -690; i <= 720; i += 30) {
    const abs = Math.abs(i)
    const hh = String(Math.floor(abs / 60)).padStart(2, '0')
    const mm = String(abs % 60).padStart(2, '0')
    list.push((i >= 0 ? '+' : '-') + hh + ':' + mm)
  }
  return list
}

/**
 * 即呼信道下拉：0 = 无（设备值 65535），1..999 = CH-001..CH-999（设备值 0..998）
 * 依据 CPS FindChanneIndex：找不到信道返回 65535；GetChannelName：>999 读作 _null
 */
function callChannelOptions() {
  const list = ['无']
  for (let i = 1; i <= TABLES.channel.count; i++) list.push('CH-' + String(i).padStart(3, '0'))
  return list
}

/** 连续整数选项，如 8..200 */
function numberRangeOptions(from, to) {
  const list = []
  for (let i = from; i <= to; i++) list.push(String(i))
  return list
}

/**
 * 选项以“单字符”存进 byte[2]（CPS 用 CharToString / StringToBytes 读写），
 * 所以这里做 索引 ↔ 字符码 的换算，而不是索引 ↔ 索引。
 * hasNull = 首项是空值（对应字节 0）。
 */
function charCodeOption(chars, hasNull) {
  const base = hasNull ? 1 : 0
  return {
    toStore: idx => (idx < base ? 0 : chars.charCodeAt(idx - base)),
    fromStore: raw => {
      if (!raw) return hasNull ? 0 : -1
      const i = chars.indexOf(String.fromCharCode(raw & 0xFF))
      return i < 0 ? -1 : i + base
    }
  }
}

/**
 * 选项表：顺序 = 设备存储值（CPS 各项 *Items() / APK K8.json 的 *option 枚举）
 * 空值哨兵统一用 -1 表示（decodeField 越界即 -1，encodeField 遇 -1 跳过不写）
 */
const OPTIONS = {
  powerSaving: ['关闭', '1:1', '1:2', '1:3', '1:4'],
  // CPS gen_autobacklight_Items / APK auto_backlight_mode_option：关闭 / 1-5s / 10-30s / 常开，共 12 项
  backlight: ['关闭', '1s', '2s', '3s', '4s', '5s',
    '10s', '15s', '20s', '25s', '30s', '背光常开'],
  // APK channel_show_mode_option；索引 3 为扩展项：显示频率+名称
  channelDisplay: ['显示信道频率', '显示信道ID', '显示信道名称', '显示频率+名称'],
  // CPS gen_vox_Items()：关闭 + 1..10。设备存 vox_lvl = 0..9，显示值 = vox_lvl + 1，
  // 所以标签从 1 起（开关由 voxSwitch 单独控制，等价于 CPS 的“关闭”项）
  voxLevel: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
  scanRestore: ['超时恢复', '载波消失恢复', '扫描停止'],
  alarmMode: ['本地告警', '远端告警'],
  repeaterTail: ['关闭', '100', '200', '300', '400', '500', '600', '700', '800', '900', '1000'],
  // CPS gen_mic_Items()：1..5，共 5 档（存储值 0..4）
  micSensitivity: ['1', '2', '3', '4', '5'],
  // APK power_on_interface_select：多一个「无」
  powerOnInterface: ['全屏显示', '欢迎LOGO', '电池电压', '欢迎图片', '无'],
  language: ['中文', '英文'],
  squelch: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
  // APK keyboard_option / CPS gen_sidekey_Items()：0 无 … 11 蓝牙开关，共 12 项
  keyboard: ['无', '高低功率选择', '监听', '信道扫描开关', 'VOX声控开关', '紧急告警开关',
    '收音机开关', '发送1750开关', 'APRS发送', 'APRS短信编辑', '定位开关', '蓝牙开关'],
  // APK signal_decode_response_option
  signalResponse: ['关闭', '提醒', '回复', '提醒&回复'],
  // CPS chn_qttype_Items：_null / qt_ctc / qt_ndcs / qt_idcs
  toneType: ['关闭', '模拟亚音', '数字亚音', '反向数字亚音'],
  // APK audible_type（信道与 APRS 共用，首项为“无”而非“关闭”）
  audibleType: ['无', '模拟亚音', '数字亚音', '反向数字亚音'],
  // CPS frequency_difference_direction_option：无 / + / -
  direction: ['无', '加(+)', '减(-)'],
  bandwidth: ['25KHz', '12.5KHz'],
  power: ['低功率', '高功率', '超高功率'],
  // 与 CPS param_string.vfo_step_Items() / APK step_frequency_option 完全一致（13 项，下标即存储值）
  step: ['1K', '1.5K', '2K', '2.5K', '5K', '6.25K', '8.33K', '9K', '10K', '12.5K', '15K', '20K', '25K'],
  encryption: ['关闭', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
  pttid: ['关闭', '开始', '结束', '开始和结束'],
  demode: ['FM', 'AM', 'CW'],
  // 收音机每槽解调方式（APK radio_demode_option：AM=1、LSB=2、USB=3，0 为 FM）
  radioDemode: ['FM', 'AM', 'LSB', 'USB'],
  signalSystem: ['DTMF', '5TONE'],
  // APK auto_lock_option / CPS chn_on_off_Items：0 = 关闭、1 = 打开
  onOff: ['关闭', '打开'],
  // CPS gen_tot_Items / APK transmit_limit_time_option：0 = 关闭，1..10（分钟，单位在字段标签上）
  transmitLimit: ['关闭', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
  // APK K8.json radio_work_mode_option / CPS RadioWorkMode_Items()
  radioWorkMode: ['收音机+信道接收', '收音机单独工作'],
  // CPS_CHANNEL_IDX_INFO.A_idx / B_idx：当前选中的信道或 VFO 档
  segmentA: segmentChannelOptions('A'),
  segmentB: segmentChannelOptions('B'),
  // CPS GenerateUtcOffsetItems()
  timeZone: timeZoneOptions(),
  // CPS gen_keylock_Items()：0 = 解锁，1 = 上锁
  keyLock: ['解锁', '上锁'],
  // APK num_8_200 / CPS GetGen_Brightness_Items()：界面无操作后自动复位的秒数
  // 字段 key 官方叫 brightness（CPS 也译作“亮度”），但中英文文案都是 ScreenReset[s]
  screenReset: numberRangeOptions(8, 200),
  // CPS gen_main_chn_Items() / APK main_channel_option：0 = A，1 = B
  mainChannel: ['A', 'B'],
  callChannel: callChannelOptions(),
  // 信道所属扫描列表（APK scan_list_option：无 / 1..32 / 扫描所有MR信道）
  // CPS chn_scanlist1_Items 的下标含义：0..31 = 列表 1..32、32 = 全部扫描、33 = 无
  // 设备字节 0..31 / 32 / 0xFF 由 scanlistToIndex / indexToScanlist 换算
  scanlist: ['无'].concat(
    Array.from({ length: TABLES.scan.count }, (_, i) => String(i + 1)),
    ['扫描所有MR信道']
  ),
  // APK aprs_ptt_control_option
  aprsPtt: ['无', '开始', '结束'],
  // APK aprs_tran_channel_option：0 = 当前信道，1..8 = 指定信道
  aprsTxChannel: ['当前信道', '1', '2', '3', '4', '5', '6', '7', '8'],
  // APK aprs_fixbeacon_Items（CPS_APRS_Config.FixedBeacon）
  beaconSource: ['GPS', '固定信标', '蓝牙'],
  // APK BeaconSendFormat_Items：0 正常格式、1 Mic-E
  beaconFormat: ['正常格式', 'Mic-E格式'],
  // APK GenerateFixedLatNsItems / GenerateFixedLonEwItems：界面 0 = N/E、1 = S/W；
  // 设备实际按 ASCII 字符存储（见 aprsLatNs / aprsLonEw 字段的 toStore/fromStore）
  latDirection: ['N', 'S'],
  lonDirection: ['E', 'W'],
  num0_15: numberRangeOptions(0, 15),
  num0_60: numberRangeOptions(0, 60),
  num0_9: numberRangeOptions(0, 9),
  // CPS_APRS_Config.TxInterval 为 byte，CPS/APK/固件均按 0..60 秒处理；
  // 固件加载时会把 >60 的值置 0，所以这里只列合法范围
  aprsTxInterval: (function() {
    const list = []
    for (let i = 0; i <= 60; i++) list.push(i + 's')
    return list
  })(),
  num1_4: numberRangeOptions(1, 4),
  // APK noaa_search_option
  noaaSearch: ['手动搜台', '自动搜台'],
  // APK gen_freq_meter_tot_option
  genFreqTot: numberRangeOptions(8, 32),
  // APK lock_frequency_scheme_option：0 = 自定义，1..8 = 内置方案
  lockScheme: ['自定义', '1', '2', '3', '4', '5', '6', '7', '8'],
  // APK channel_reconfiguration_option
  channelReconfig: ['正常模式', '关闭重配置', '关闭配置和发射'],
  // CPS dtmf_split_Items()：_null + A B C D * #
  dtmfSeparator: ['无', 'A', 'B', 'C', 'D', '*', '#'],
  // CPS dtmf_groupcode_Items()：A B C D * #
  dtmfGroupCode: ['A', 'B', 'C', 'D', '*', '#'],
  // APK 5tone_group_code_option / CPS _5tone_RepeatTone_Items / _5tone_GroupCode_Items
  tone5GroupCode: ['A', 'B', 'C', 'D', 'E'],
  // APK protocol_standard_option
  protocolStandard: ['EIA', 'EEA', 'CCIR', 'ZVEI1', 'ZVEI2', '用户自定义'],
  /**
   * 收音机组配置头（CPS_FM_INFO / CPS_SW_INFO，@0x12000+组偏移）。
   * 注意与设置页的「收音机工作模式」（CPS_GEN_INFO.RadioRxMode @0x13000+32，
   * radio_work_mode_option）是两个完全不同的字段。
   */
  // APK fm_mode_option / CPS gen_fm_mode_Items：0 频率模式、1 信道模式
  fmMode: ['频率模式', '信道模式'],
  // CPS gen_fm_freq_rang_Items：FM 收音机频段范围，0 = 76-88MHz，1 = 88-108MHz
  fmFreqRange: ['76-88', '88-108'],
  // APK num_1_32（FM/LW/MW）与 num_1_128（SW）
  fmChannel: numberRangeOptions(1, 32),
  swChannel: numberRangeOptions(1, 128),
  // APK agc_option：0 = 打开，1..37 为档位
  radioAgc: ['打开'].concat(numberRangeOptions(1, 37)),
  // APK fm_step_option（FM 组 @+3）/ lw_step_option（AM、LSB-USB 步进 @+4/+5）
  fmStep: ['50KHz', '100KHz', '200KHz'],
  lwStep: ['1KHz', '5KHz', '10KHz'],
  // APK lw_bandwidth_option（@+6）/ lsbUsb_bandwidth_option（@+7）
  amBandwidth: ['6KHz', '4KHz', '3KHz', '2KHz', '1KHz', '1.8KHz', '2.5KHz'],
  lsbUsbBandwidth: ['1.2KHz', '2.2KHz', '3KHz', '4KHz', '0.5KHz', '1KHz'],
  // APK GenerateIconIdItems，下标即设备存储值（共 148 项）
  aprsIcon: ['Police', 'Digi', 'Phone', 'DXCluster', 'HF Gateway', 'Small Aircraft',
    'Mobile Satellite', 'Snowmobile', 'Red Cross', 'Boy Scouts', 'House QTH (VHF)', 'X',
    'Dot', 'Numerical CircleO', 'Numerical Circle1', 'Numerical Circle2',
    'Numerical Circle3', 'Numerical Circle4', 'Numerical Circle5', 'Numerical Circle6',
    'Numerical Circle7', 'Numerical Circle8', 'Numerical Circle9', 'Fire',
    'Campground', 'Motorcycle', 'Railroad Engine', 'Car', 'File Server', '(dot)',
    'Aid Station', 'BBS', 'Canoe', 'Emergency', 'Digi(green star)', 'Bank or ATM',
    'HF Gateway', 'Crash Site', 'Cloudy', 'Snow', 'Church', 'Girl Scouts',
    'House (HF)', 'indeterminate', 'Circle', 'Gas Station', 'Hail', 'Park/Picnic Area',
    'NWS Advisory', 'Car', 'Information Kiosk', 'Hurricane', 'Box', 'Blowing Snow',
    'Coastguard', 'Eyeball', 'Grid Square', 'Hotel', 'TCP/IP', 'School', 'MacAPRS',
    'NTS Station', 'Balloon', 'Police', 'Recreational Vehicle', 'Space Shuttle', 'SSTV ',
    'Bus', 'ATV', 'Weather Service', 'Helicopter', 'Yacht (sail boat)', 'WinAPRS',
    'Person', 'Triangle(DF)', 'PBBS', 'Large Aircraft', 'Weather Station', 'Dish Antenna',
    'Ambulance', 'Bicycle', 'Dual Garage', 'Horse (equestrian)', 'Fire Truck', 'Drizzle',
    'Smoke', 'Freezing Rain', 'Snow Shower', 'Haze', 'Rain Shower', 'Lightning',
    'Kenwood', 'Lighthouse', 'Navigation Buoy', 'Parking', 'Earthquake', 'Restaurant',
    'Satellite/PACsat', 'Thunderstorm', 'Sunny', 'VORTAC Nav Aid', 'NWS Site', 'Pharmacy Rx',
    'Wall Cloud', 'Aircraft', 'WX Stn with digi', 'Rain', 'A=ARRL', 'Blowing Dust/Sand',
    'Civil Defense', 'DX Spot', 'Sleet', 'Funnel Cloud', 'Glider', 'Hospital', 'IOTA',
    'Jeep', 'Truck', 'Mic-repeater', 'Node', 'Emergency', 'Rover (puppy dog)',
    'Grid Square', 'Antenna', 'Ship (power boat)', 'Truck Stop', 'Truck (18-wheeler)', 'Van',
    'Water Station', 'X-APRS (Unix)', 'Yagi at QTH', 'Gale Flags', 'Ham Store', 'Indoor short',
    'Work Zone', 'Area Symbols', 'Value Signpost', 'Triangle', 'Small Circle', 'Partly Cloudy',
    'Restrooms', 'Ship/Boat', 'Tornado', 'Truck', 'Van', 'Flooding', 'Fog', 'QuanSheng'],
  // CPS param_string.CtcssString（51 项，单位 Hz）
  ctcss: ['63.0', '67.0', '69.3', '71.9', '74.4', '77.0', '79.7', '82.5', '85.4', '88.5',
    '91.5', '94.8', '97.4', '100.0', '103.5', '107.2', '110.9', '114.8', '118.8', '123.0',
    '127.3', '131.8', '136.5', '141.3', '146.2', '151.4', '156.7', '159.8', '162.2', '165.5',
    '167.9', '171.3', '173.8', '177.3', '179.9', '183.5', '186.2', '189.9', '192.8', '196.6',
    '199.5', '203.5', '206.5', '210.7', '218.1', '225.7', '229.1', '233.6', '241.8', '250.3',
    '254.1'],
  // CPS param_string.DcsString（107 项，三位八进制）
  dcs: ['017', '023', '025', '026', '031', '032', '036', '043', '047', '050',
    '051', '053', '054', '065', '071', '072', '073', '074', '114', '115',
    '116', '122', '125', '131', '132', '134', '143', '145', '152', '155',
    '156', '162', '165', '172', '174', '205', '212', '223', '225', '226',
    '243', '244', '245', '246', '251', '252', '255', '261', '263', '265',
    '266', '271', '274', '306', '311', '315', '325', '331', '332', '343',
    '346', '351', '356', '364', '365', '371', '411', '412', '413', '423',
    '431', '432', '445', '446', '452', '454', '455', '462', '464', '465',
    '466', '503', '506', '516', '523', '526', '532', '546', '565', '606',
    '612', '624', '627', '631', '632', '645', '654', '662', '664', '703',
    '712', '723', '731', '732', '734', '743', '754']
}

/* ---------------------- 亚音（CTCSS / DCS）编解码 ----------------------
 * 对齐 CPS conver_qt_ctc / conver_qt_dcs：
 *   1 模拟亚音  rx_qt/tx_qt = 频率(Hz) × 10，例如 88.5Hz → 885
 *   2 数字亚音 / 3 反向数字亚音 = 3 位八进制码按位打包：((v>>6)&7)((v>>3)&7)(v&7)
 *   0 关闭 → 0
 */
function decodeTone(type, raw) {
  const t = parseInt(type, 10) || 0
  const v = raw >>> 0
  if (t === 1) return (v / 10).toFixed(1)
  if (t === 2 || t === 3) {
    if (!v) return ''
    return String((v >> 6) & 7) + String((v >> 3) & 7) + String(v & 7)
  }
  return ''
}

function encodeTone(type, text) {
  const t = parseInt(type, 10) || 0
  const s = String(text == null ? '' : text).trim()
  if (!s) return 0
  if (t === 1) {
    const n = Math.round(parseFloat(s) * 10)
    return isFinite(n) && n > 0 ? n : 0
  }
  if (t === 2 || t === 3) {
    const digits = s.replace(/\D/g, '').slice(0, 3)
    if (digits.length !== 3) return 0
    let v = 0
    for (let i = 0; i < 3; i++) v |= (parseInt(digits[i], 10) & 7) << (3 * (2 - i))
    return v >>> 0
  }
  return 0
}

/** 按 CPS/APK 亚音类型返回标准选项表：1=CTCSS，2/3=DCS，0=关闭 */
function toneOptionsFor(type) {
  const t = parseInt(type, 10)
  if (t === 1) return OPTIONS.ctcss
  if (t === 2 || t === 3) return OPTIONS.dcs
  return []
}

/** 非标准表文本归一到首项，关闭类型归一为空串；避免设置页写入自由文本 */
function normalizeTone(type, text) {
  const list = toneOptionsFor(type)
  if (!list.length) return ''
  const value = String(text == null ? '' : text).trim()
  return list.includes(value) ? value : list[0]
}

function f(label, key, addr, offset, len, kind, extra) {
  return Object.assign({ label, key, addr, offset, len, kind }, extra || {})
}

const GENERAL_FIELDS = [
  f('设备名称', 'deviceName', 0x14000, 96, 16, 'text'),
  f('开机字符1', 'logo1', 0x13000, 248, 16, 'text'),
  f('开机字符2', 'logo2', 0x13000, 264, 16, 'text'),
  f('开机界面选择', 'powerOnInterfaceSelect', 0x13000, 23, 1, 'option', { options: OPTIONS.powerOnInterface }),
  f('开机密码', 'powerOnPassword', 0x17000, 0, 4, 'password', {
    placeholder: '6 位数字，留空 = 关闭开机密码',
    maxlength: 6
  }),
  f('A段显示', 'aSegmentDisplay', 0x15000, 0, 2, 'option', { options: OPTIONS.segmentA }),
  f('B段显示', 'bSegmentDisplay', 0x15000, 2, 2, 'option', { options: OPTIONS.segmentB }),
  f('蓝牙设备名称', 'bleDeviceName', 0x13000, 280, 16, 'ascii'),
  f('语言配置', 'languageConfig', 0x13000, 35, 1, 'option', { options: OPTIONS.language }),
  f('静噪', 'noiseFloor', 0x13000, 1, 1, 'option', { options: OPTIONS.num0_9 }),
  f('NOAA搜台', 'noaaSearch', 0x13000, 3, 1, 'option', { options: OPTIONS.noaaSearch }),
  // CPS：match_tot 存的是秒数本身（IsValidRange(match_tot, 8, 32)），不是下拉下标，
  // 所以 8..32 要减去 8 才是下标；否则 8 会显示成 16、32 直接越界成“未设置”
  f('对频超时时长[秒]', 'genFreqTot', 0x13000, 45, 1, 'option', {
    options: OPTIONS.genFreqTot,
    toStore: idx => idx + 8,
    fromStore: raw => (raw < 8 || raw > 32 ? -1 : raw - 8)
  }),
  f('发射限时[分钟]', 'transmitLimitTime', 0x13000, 2, 1, 'option', { options: OPTIONS.transmitLimit }),
  f('界面复位[s]', 'brightness', 0x13000, 41, 1, 'option', {
    options: OPTIONS.screenReset,
    toStore: idx => idx + 8,
    fromStore: raw => (raw < 8 || raw > 200 ? -1 : raw - 8)
  }),
  f('VOX开关', 'voxSwitch', 0x13000, 5, 1, 'bool'),
  f('VOX级别', 'voxLevel', 0x13000, 6, 1, 'option', { options: OPTIONS.voxLevel, editableWhen: 'voxSwitch' }),
  // APK：CW频率偏移 / Mic / SBar / 信道显示模式 / 通话许可提示音
  f('FM频段范围', 'fmFreqRange', 0x13000, 48, 1, 'option', { options: OPTIONS.fmFreqRange }),
  f('CW频率偏移', 'cwFrequencyOffset', 0x13000, 50, 2, 'int'),
  f('Mic', 'mic', 0x13000, 7, 1, 'option', { options: OPTIONS.micSensitivity }),
  f('蓝牙', 'bluetooth', 0x13000, 28, 1, 'bool'),
  f('Beep音', 'beep', 0x13000, 16, 1, 'bool'),
  f('时区', 'timeZone', 0x13000, 30, 2, 'option', { options: OPTIONS.timeZone }),
  f('省电模式', 'powerSavingMode', 0x13000, 11, 1, 'option', { options: OPTIONS.powerSaving }),
  f('GPS', 'gps', 0x13000, 39, 1, 'bool'),
  f('自动背光模式', 'autoBacklightMode', 0x13000, 13, 1, 'option', { options: OPTIONS.backlight }),
  f('扫描恢复方式', 'scanRestoreMode', 0x13000, 21, 1, 'option', { options: OPTIONS.scanRestore }),
  f('屏幕背光收发指示', 'screenBacklightIndicator', 0x13000, 33, 1, 'bool'),
  f('报警模式', 'alarmMode', 0x13000, 24, 1, 'option', { options: OPTIONS.alarmMode }),
  // 注意：DTMF / 5tone 各有一个“摇毙码”输入框，键名不能与这里的开关同名
  f('摇毙码开关', 'shakeCodeSwitch', 0x13000, 42, 1, 'bool'),
  f('信令侧音', 'signalSideTone', 0x13000, 43, 1, 'bool'),
  f('信令解码响应', 'signalDecodeResponse', 0x13000, 44, 1, 'option', { options: OPTIONS.signalResponse }),
  f('SBar', 'sbar', 0x13000, 40, 1, 'bool'),
  // 三路背光由设置页的调色盘统一编辑，不在字段列表里单独渲染
  f('红色背光亮度', 'redBacklightBrightness', 0x13000, 36, 1, 'int', { hidden: true }),
  f('绿色背光亮度', 'greenBacklightBrightness', 0x13000, 37, 1, 'int', { hidden: true }),
  f('蓝色背光亮度', 'blueBacklightBrightness', 0x13000, 38, 1, 'int', { hidden: true }),
  f('主信道', 'mainChannel', 0x13000, 0, 1, 'option', { options: OPTIONS.mainChannel }),
  f('VFO模式', 'vfoMode', 0x13000, 8, 1, 'bool'),
  f('信道显示模式', 'channelShowMode', 0x13000, 9, 1, 'option', { options: OPTIONS.channelDisplay }),
  f('过中继尾音消除', 'repeaterTailTone', 0x13000, 26, 1, 'option', { options: OPTIONS.repeaterTail }),
  f('即呼信道', 'callChannel', 0x13000, 14, 2, 'option', {
    options: OPTIONS.callChannel,
    toStore: idx => (idx === 0 ? 0xFFFF : idx - 1),
    fromStore: raw => (raw >= TABLES.channel.count ? 0 : raw + 1)
  }),
  f('尾音消除', 'tailTone', 0x13000, 27, 1, 'bool'),
  f('双守候', 'dualWatch', 0x13000, 12, 1, 'bool'),
  f('通话结束提示音', 'endTalk', 0x13000, 25, 1, 'bool'),
  f('通话许可提示音', 'callPermitTone', 0x13000, 29, 1, 'bool'),
  f('收音机工作模式', 'radioWorkMode', 0x13000, 32, 1, 'option', { options: OPTIONS.radioWorkMode })
]

const KEYBOARD_FIELDS = [
  f('按键1短按', 'key1ShortPress', 0x13000, 17, 1, 'option', { options: OPTIONS.keyboard }),
  f('按键1长按', 'key1LongPress', 0x13000, 18, 1, 'option', { options: OPTIONS.keyboard }),
  f('按键2短按', 'key2ShortPress', 0x13000, 19, 1, 'option', { options: OPTIONS.keyboard }),
  f('按键2长按', 'key2LongPress', 0x13000, 20, 1, 'option', { options: OPTIONS.keyboard }),
  f('按键3短按', 'key3ShortPress', 0x13000, 46, 1, 'option', { options: OPTIONS.keyboard }),
  f('按键3长按', 'key3LongPress', 0x13000, 47, 1, 'option', { options: OPTIONS.keyboard }),
  f('按键锁', 'keyLock', 0x13000, 4, 1, 'option', { options: OPTIONS.keyLock }),
  f('自动上锁', 'autoLock', 0x13000, 22, 1, 'option', { options: OPTIONS.onOff })
]

const DTMF_FIELDS = [
  f('本机ID', 'localId', 0x13000, 120, 8, 'ascii'),
  f('摇毙码', 'dtmfShakeCode', 0x14000, 48, 8, 'ascii'),
  f('唤醒码', 'wakeupCode', 0x14000, 64, 8, 'ascii'),
  // 分隔符号 / 组呼码都以单字符存在 byte[2] 里（CPS CharToString）
  f('分隔符号', 'separator', 0x13000, 64, 2, 'option', Object.assign(
    { options: OPTIONS.dtmfSeparator }, charCodeOption('ABCD*#', true))),
  f('组呼码', 'groupCode', 0x13000, 96, 2, 'option', Object.assign(
    { options: OPTIONS.dtmfGroupCode }, charCodeOption('ABCD*#', false))),
  // CPS CheckItemRang(0, 60, dtmf_reset_time)
  f('自动复位时间[s]', 'autoResetTime', 0x13000, 100, 1, 'option', { options: OPTIONS.num0_60 }),
  f('上线码', 'onLineCode', 0x13000, 136, 16, 'ascii'),
  f('下线码', 'offlineCode', 0x13000, 168, 16, 'ascii'),
  // CPS CheckItemRang(30, 1000, ...)；APK stayTime 也是 30-1000ms
  f('预载波[ms]', 'preCarrierTime', 0x13000, 104, 2, 'int', { min: 30, max: 1000, placeholder: '30-1000' }),
  f('首码持续时间[ms]', 'firstCarrierTime', 0x13000, 108, 2, 'int', { min: 30, max: 1000, placeholder: '30-1000' }),
  f('单码连续时间[ms]', 'singleCarrierTime', 0x13000, 112, 2, 'int', { min: 30, max: 1000, placeholder: '30-1000' }),
  f('单码间隔时间[ms]', 'singleCarrierIntervalTime', 0x13000, 116, 2, 'int', { min: 30, max: 1000, placeholder: '30-1000' }),
  f('*#持续时间', 'stayTime', 0x13000, 66, 2, 'int', { min: 30, max: 1000, placeholder: '30-1000 ms' })
]

/**
 * APRS 参数 @0x1E000（CPS_APRS_Config，Pack=1，共 256B）
 * 偏移依据：_k7decomp/UV-K10 Pro.decompiled.cs:32655-32723（结构体）
 *           :1707-1757（convert_data，含各单位换算）
 *           APK assets/K8.json basic_settings / simulated_settings /
 *           simulated_frequency_settings / filter_setting（offset 一致）
 */
const APRS_FIELDS = [
  // —— 基本 ——
  f('信标源', 'aprsBeaconSource', 0x1E000, 5, 1, 'option', { options: OPTIONS.beaconSource }),
  // CPS_APRS_Config.TxInterval 为 byte，CPS/APK/固件均只支持 0..60 秒
  f('发射间隔', 'aprsTxInterval', 0x1E000, 3, 1, 'option', { options: OPTIONS.aprsTxInterval }),
  // CPS/APK：0..7200 秒，0 = 关闭；固件加载时会把 >7200 的值置 0
  f('定时发送', 'aprsTimedTx', 0x1E000, 34, 2, 'int', {
    placeholder: '0-7200 秒',
    min: 0,
    max: 7200
  }),
  // APK K8.json max=99999（PC CPS 允许到 999999，这里按 APK/现有提示取严值）
  f('信标高度', 'aprsBeaconAlt', 0x1E000, 20, 4, 'int', { min: 0, max: 99999, placeholder: '0-99999 米' }),
  // 固件 0x0800DFBC/0x0800DFD0：+32/+33 按 'N'/'S'、'E'/'W' 字符校验，非字符强制成 N/E。
  // CPS/APK 写的是索引 0/1，设备却存字符；这里按设备格式读写，非字符一律视为未设置。
  f('南北纬', 'aprsLatNs', 0x1E000, 32, 1, 'option', {
    options: OPTIONS.latDirection,
    toStore: idx => (Number(idx) === 1 ? 0x53 : 0x4E),
    fromStore: raw => (raw === 0x53 ? 1 : (raw === 0x4E ? 0 : -1))
  }),
  f('东西经', 'aprsLonEw', 0x1E000, 33, 1, 'option', {
    options: OPTIONS.lonDirection,
    toStore: idx => (Number(idx) === 1 ? 0x57 : 0x45),
    fromStore: raw => (raw === 0x57 ? 1 : (raw === 0x45 ? 0 : -1))
  }),
  // 固定信标坐标：u32 = 度分 × 10000（CPS：(double)FixedLat / 10000.0，格式 0000.0000）
  f('纬度', 'aprsLat', 0x1E000, 24, 4, 'int', {
    scale: 10000, decimals: 4, placeholder: '如 3954.0000 = 39°54.0000′'
  }),
  f('经度', 'aprsLon', 0x1E000, 28, 4, 'int', {
    scale: 10000, decimals: 4, placeholder: '如 11623.0000 = 116°23.0000′'
  }),

  // —— 模拟（发射参数）——
  f('测音', 'aprsTestTone', 0x1E000, 8, 1, 'bool'),
  f('ACK ID', 'aprsAckId', 0x1E000, 4, 1, 'bool'),
  f('自身SSID', 'aprsOwnSsid', 0x1E000, 14, 1, 'option', { options: OPTIONS.num0_15 }),
  f('自身呼号', 'aprsOwnCallsign', 0x1E000, 40, 8, 'ascii', { maxlength: 6 }),
  f('目标SSID', 'aprsTargetSsid', 0x1E000, 15, 1, 'option', { options: OPTIONS.num0_15 }),
  f('目标呼号', 'aprsTargetCallsign', 0x1E000, 48, 8, 'ascii', { maxlength: 6 }),
  f('图标ID', 'aprsIconId', 0x1E000, 6, 1, 'option', { options: OPTIONS.aprsIcon }),
  f('信标发送格式', 'aprsBeaconFormat', 0x1E000, 36, 1, 'option', { options: OPTIONS.beaconFormat }),
  f('消息自动回复', 'aprsAutoReply', 0x1E000, 37, 1, 'option', { options: OPTIONS.onOff }),
  f('消息自动回复间隔［s］', 'aprsAutoReplyInterval', 0x1E000, 38, 1, 'option', {
    options: OPTIONS.num0_60, editableWhen: 'aprsAutoReply'
  }),
  f('带宽', 'aprsBandwidth', 0x1E000, 9, 1, 'option', { options: OPTIONS.bandwidth }),
  // APK audible_type：0 无 / 1 模拟亚音 / 2 数字亚音 / 3 反向数字亚音
  f('亚音频类型', 'aprsToneType', 0x1E000, 10, 1, 'option', { options: OPTIONS.audibleType }),
  // 按亚音类型从 CTCSS/DCS 标准表下拉选择，非表内值由 normalizeTone 归一
  f('发送亚音频', 'aprsTxTone', 0x1E000, 16, 4, 'tone', {
    toneOf: 'aprsToneType', editableWhen: 'aprsToneType'
  }),
  f('功率', 'aprsTxPower', 0x1E000, 11, 1, 'option', { options: OPTIONS.power }),
  f('预载波时间', 'aprsPreCarrierTime', 0x1E000, 12, 2, 'int', { min: 30, max: 1000, placeholder: '30-1000 ms' }),
  f('路径', 'aprsPath', 0x1E000, 56, 56, 'text', { maxlength: 48, placeholder: '如 WIDE1-1,WIDE2-1' }),
  // enc: 该文本字段支持选择字符编码方案（ASCII/GB18030/UTF-8），见设置页 onFieldEnc
  f('定位信息备注文本', 'aprsText', 0x1E000, 112, 56, 'text', { maxlength: 30, enc: true }),
  f('自动回复信息文本', 'aprsAutoReplyText', 0x1E000, 200, 56, 'text', { maxlength: 48, enc: true }),

  // —— 模拟频率 1-8：u32，单位 10Hz（CPS：(double)TxFrequencies[i] / 100000.0）——
  f('频率1', 'aprsFreq1', 0x1E000, 168, 4, 'int', { scale: 100000, decimals: 5, placeholder: 'MHz' }),
  f('频率2', 'aprsFreq2', 0x1E000, 172, 4, 'int', { scale: 100000, decimals: 5, placeholder: 'MHz' }),
  f('频率3', 'aprsFreq3', 0x1E000, 176, 4, 'int', { scale: 100000, decimals: 5, placeholder: 'MHz' }),
  f('频率4', 'aprsFreq4', 0x1E000, 180, 4, 'int', { scale: 100000, decimals: 5, placeholder: 'MHz' }),
  f('频率5', 'aprsFreq5', 0x1E000, 184, 4, 'int', { scale: 100000, decimals: 5, placeholder: 'MHz' }),
  f('频率6', 'aprsFreq6', 0x1E000, 188, 4, 'int', { scale: 100000, decimals: 5, placeholder: 'MHz' }),
  f('频率7', 'aprsFreq7', 0x1E000, 192, 4, 'int', { scale: 100000, decimals: 5, placeholder: 'MHz' }),
  f('频率8', 'aprsFreq8', 0x1E000, 196, 4, 'int', { scale: 100000, decimals: 5, placeholder: 'MHz' }),

  // —— Filter：AprsFilter 一个字节按位拆开（0x1E000 + 7）——
  f('Filter · Position', 'aprsFilterPosition', 0x1E000, 7, 1, 'bool', { bit: 0 }),
  f('Filter · MIC-E', 'aprsFilterMicE', 0x1E000, 7, 1, 'bool', { bit: 1 }),
  f('Filter · Object', 'aprsFilterObject', 0x1E000, 7, 1, 'bool', { bit: 2 }),
  f('Filter · Item', 'aprsFilterItem', 0x1E000, 7, 1, 'bool', { bit: 3 }),
  f('Filter · Message', 'aprsFilterMessage', 0x1E000, 7, 1, 'bool', { bit: 4 }),
  f('Filter · WX', 'aprsFilterWx', 0x1E000, 7, 1, 'bool', { bit: 5 }),
  f('Filter · NMEA', 'aprsFilterNmea', 0x1E000, 7, 1, 'bool', { bit: 6 }),
  f('Filter · Status', 'aprsFilterStatus', 0x1E000, 7, 1, 'bool', { bit: 7 })
]

/**
 * 5tone 参数：字段散落在 CPS_GEN_INFO(0x13000) 与 CPS_GEN2_INFO(0x14000)
 * 偏移依据 CPS_GEN_INFO 结构体（:32106-32288）逐字段累加：
 *   80 _5toneRepeatTone[2]  82 _5tone_protocol  98 _5tone_group_code[2]
 *   101 _5tonef_reset_time  106/110/114/118 四种时长
 *   128 _5tone_id[8]  152 UpCode[16]  184 DnCode[16]  216 起 _5tone_user_freq[15]
 *   CPS_GEN2_INFO: 56 _5tone_kill[8] 72 _5tone_wakeup[8]
 */
const USER_FREQ_HINT = { min: 350, max: 3500, placeholder: '350-3500' }

const TONE5_FIELDS = [
  f('本机ID', 'tone5LocalId', 0x13000, 128, 8, 'ascii', { maxlength: 3 }),
  f('摇毙码', 'tone5ShakeCode', 0x14000, 56, 8, 'ascii', { maxlength: 5 }),
  f('唤醒码', 'tone5WakeupCode', 0x14000, 72, 8, 'ascii', { maxlength: 5 }),
  // 重复音 / 组呼码同样是单字符存 byte[2]（CPS CharToString + _5tone_*_Items 校验）
  f('重复音', 'tone5RepeatBeat', 0x13000, 80, 2, 'option', Object.assign(
    { options: OPTIONS.tone5GroupCode }, charCodeOption('ABCDE', false))),
  f('组呼码', 'tone5GroupCode', 0x13000, 98, 2, 'option', Object.assign(
    { options: OPTIONS.tone5GroupCode }, charCodeOption('ABCDE', false))),
  f('自动复位时间[s]', 'tone5AutoResetTime', 0x13000, 101, 1, 'option', { options: OPTIONS.num0_60 }),
  f('上线码', 'tone5OnLineCode', 0x13000, 152, 16, 'ascii', { maxlength: 14 }),
  f('下线码', 'tone5OfflineCode', 0x13000, 184, 16, 'ascii', { maxlength: 14 }),
  // CPS：carry/first/single_continue 为 30-1000，single_interval 为 0-1000
  f('预载波[ms]', 'tone5PreCarrierTime', 0x13000, 106, 2, 'int', { min: 30, max: 1000, placeholder: '30-1000' }),
  f('首码持续时间[ms]', 'tone5FirstCarrierTime', 0x13000, 110, 2, 'int', { min: 30, max: 1000, placeholder: '30-1000' }),
  f('单码连续时间[ms]', 'tone5SingleCarrierTime', 0x13000, 114, 2, 'int', { min: 30, max: 1000, placeholder: '30-1000' }),
  f('单码间隔时间[ms]', 'tone5SingleCarrierIntervalTime', 0x13000, 118, 2, 'int', { min: 0, max: 1000, placeholder: '0-1000' }),
  f('协议标准', 'tone5Protocol', 0x13000, 82, 1, 'option', { options: OPTIONS.protocolStandard }),
  // CPS Util.IsValidRange(_5tone_user_freq[i], 350, 3500)
  f('用户自定义1', 'tone5UserFreq1', 0x13000, 216, 2, 'int', USER_FREQ_HINT),
  f('用户自定义2', 'tone5UserFreq2', 0x13000, 218, 2, 'int', USER_FREQ_HINT),
  f('用户自定义3', 'tone5UserFreq3', 0x13000, 220, 2, 'int', USER_FREQ_HINT),
  f('用户自定义4', 'tone5UserFreq4', 0x13000, 222, 2, 'int', USER_FREQ_HINT),
  f('用户自定义5', 'tone5UserFreq5', 0x13000, 224, 2, 'int', USER_FREQ_HINT),
  f('用户自定义6', 'tone5UserFreq6', 0x13000, 226, 2, 'int', USER_FREQ_HINT),
  f('用户自定义7', 'tone5UserFreq7', 0x13000, 228, 2, 'int', USER_FREQ_HINT),
  f('用户自定义8', 'tone5UserFreq8', 0x13000, 230, 2, 'int', USER_FREQ_HINT),
  f('用户自定义9', 'tone5UserFreq9', 0x13000, 232, 2, 'int', USER_FREQ_HINT),
  f('用户自定义A', 'tone5UserFreqA', 0x13000, 234, 2, 'int', USER_FREQ_HINT),
  f('用户自定义B', 'tone5UserFreqB', 0x13000, 236, 2, 'int', USER_FREQ_HINT),
  f('用户自定义C', 'tone5UserFreqC', 0x13000, 238, 2, 'int', USER_FREQ_HINT),
  f('用户自定义D', 'tone5UserFreqD', 0x13000, 240, 2, 'int', USER_FREQ_HINT),
  f('用户自定义E', 'tone5UserFreqE', 0x13000, 242, 2, 'int', USER_FREQ_HINT)
]

/**
 * 隐藏参数 @0x19000（CPS_HIDE_PARAM_INFO，168B）
 *  1 air_cps_retry  2 kill_flag  3 encrypt_flag
 *  8 lock_freq_flag  9 lock_freq_sel  10 ChannelReconfig  11 superhighpower
 * 超高功率授权在另一块 @0x1B000（CpsReadUltraHighPowerFlag）
 */
const HIDE_FIELDS = [
  f('摇毙', 'hideShake', 0x19000, 2, 1, 'bool'),
  f('加密通话', 'hideEncryptCall', 0x19000, 3, 1, 'bool'),
  // CPS：air_cps_retry 存的是次数本身（numericUpDown1 最小 1、最大 4），不是下标
  f('空口写频发送次数', 'hideAirCpsRetry', 0x19000, 1, 1, 'option', {
    options: OPTIONS.num1_4,
    toStore: idx => idx + 1,
    fromStore: raw => (raw < 1 || raw > 4 ? -1 : raw - 1)
  }),
  f('锁频标志', 'hideLockFreqFlag', 0x19000, 8, 1, 'bool'),
  f('锁频方案', 'hideLockFreqScheme', 0x19000, 9, 1, 'option', { options: OPTIONS.lockScheme }),
  f('信道重配置', 'hideChannelReconfig', 0x19000, 10, 1, 'option', { options: OPTIONS.channelReconfig }),
  f('超高功率授权', 'ultraHighPowerFlag', 0x1B000, 0, 1, 'bool')
]

const SETTINGS_FIELDS = GENERAL_FIELDS
  .concat(KEYBOARD_FIELDS, DTMF_FIELDS, TONE5_FIELDS, APRS_FIELDS, HIDE_FIELDS)

function rdU16(b, o) { return P.rd16(b, o) }
function rdU32(b, o) { return P.rd32(b, o) }
function putU16(out, o, v) { out.set(P.u16(v & 0xFFFF), o) }
function putU32(out, o, v) { out.set(P.u32(v >>> 0), o) }

/** 开机密码位数：官方 CPS 的 txt_password.MaxLength 与保存校验都是 6 */
const PASSWORD_LENGTH = 6

/** 只保留数字并截断到 6 位，供输入框实时过滤（CPS 的 txt_password_KeyPress 只收数字） */
function normalizePassword(value) {
  return String(value == null ? '' : value).replace(/\D/g, '').slice(0, PASSWORD_LENGTH)
}

/**
 * 开机密码校验，规则与官方 CPS button7_Click 一致：
 * 留空 = 关闭开机密码；非空必须正好 6 位数字（power_on_passwrod_length）。
 */
function checkPassword(value) {
  const text = normalizePassword(value)
  if (!text) return { empty: true, value: '', error: '' }
  if (text.length !== PASSWORD_LENGTH) {
    return { empty: false, value: text, error: '开机密码必须为 6 位数字（当前 ' + text.length + ' 位）' }
  }
  return { empty: false, value: text, error: '' }
}

/**
 * 解码 0x17000 的 4 字节，映射与官方 CPS ConvertCpsPasswordParam 一致：
 *   0 = 密码 000000；1..999999 = 十进制值（补足 6 位便于回写）；其余（含 0xFFFFFFFF）= 未设置。
 */
function decodePassword(block) {
  const b = block instanceof Uint8Array ? block : new Uint8Array(block || [])
  if (b.length < 4) return ''
  const v = rdU32(b, 0)
  if (v === 0) return '000000'
  return v <= 999999 ? String(v).padStart(PASSWORD_LENGTH, '0') : ''
}

function readAscii(bytes, offset, len) {
  let s = ''
  for (let i = 0; i < len; i++) {
    const c = bytes[offset + i]
    if (c === 0 || c === 0xFF) break
    s += (c >= 0x20 && c <= 0x7E) ? String.fromCharCode(c) : '?'
  }
  return s.trim()
}

function writeAscii(out, offset, len, value) {
  out.fill(0, offset, offset + len)
  const s = String(value == null ? '' : value).slice(0, len)
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    out[offset + i] = (c >= 0x20 && c <= 0x7E) ? c : 0x3F
  }
}

/**
 * 定长文本字段编解码。enc 为字符编码方案：
 *   'ascii'（仅可打印字符）| 'gb18030'（默认，与手台/CPS 一致）| 'utf-8'
 */
function decodeText(bytes, offset, len, enc) {
  if (enc === 'ascii') return readAscii(bytes, offset, len)
  if (enc === 'utf-8') return GB.decodeUtf8Bytes(bytes, offset, len)
  // 手台/CPS 的中文名称用内置 GB18030-2022 L1 码表编解码
  return GB.decodeBytes(bytes, offset, len)
}

function encodeText(out, offset, len, value, enc) {
  if (enc === 'ascii') return writeAscii(out, offset, len, value)
  if (enc === 'utf-8') return GB.writeUtf8Bytes(out, offset, len, String(value == null ? '' : value))
  GB.writeBytes(out, offset, len, String(value == null ? '' : value))
}

function decodeField(block, field, enc) {
  const o = field.offset
  switch (field.kind) {
    case 'bool':
      // bit 存在时按位取（APRS 的 AprsFilter 就是一个字节里的 8 个标志）
      if (field.bit !== undefined) return ((block[o] || 0) >> field.bit) & 1
      return block[o] ? 1 : 0
    case 'int': {
      const raw = field.len === 4 ? rdU32(block, o) : (field.len === 2 ? rdU16(block, o) : block[o])
      // scale：设备存的是放大后的整数（10Hz 频率、度分×10000），显示时还原成小数
      if (field.scale) return (raw / field.scale).toFixed(field.decimals == null ? 2 : field.decimals)
      // min/max：设备/固件只接受该范围，读回时也收进范围内（如定时发送 0..7200）
      let v = raw
      if (field.min != null) v = Math.max(field.min, v)
      if (field.max != null) v = Math.min(field.max, v)
      return v
    }
    case 'option': {
      const raw = field.len === 2 ? rdU16(block, o) : block[o]
      const v = field.fromStore ? field.fromStore(raw) : raw
      // 越界 = 设备侧“未设置/异值”（如 A/B 段的 0xFFFF），用 -1 表示，写回时跳过
      return (v < 0 || (field.options && v >= field.options.length)) ? -1 : v
    }
    case 'password': {
      // 0 表示设备侧密码是 000000（官方 CPS 也这样显示）；0xFFFFFFFF / 越界 = 未设置
      return decodePassword(block.slice(o, o + field.len))
    }
    case 'ascii': return readAscii(block, o, field.len)
    case 'text': return decodeText(block, o, field.len, enc)
    // 亚音值：原始 u32，由 decodeSettings 拿到同组的“亚音类型”后再换算
    case 'tone': return rdU32(block, o)
    default: return ''
  }
}

function encodeField(out, field, value, enc) {
  const o = field.offset
  switch (field.kind) {
    case 'bool':
      if (field.bit !== undefined) {
        const mask = 1 << field.bit
        out[o] = value ? (out[o] | mask) : (out[o] & ~mask)
      } else out[o] = value ? 1 : 0
      break
    case 'int': {
      let v = field.scale
        ? Math.round((parseFloat(value) || 0) * field.scale) >>> 0
        : (parseInt(value, 10) || 0)
      // min/max：写入前钳制，避免把固件会判为越界的值（如定时发送 >7200 被置 0）写进去
      if (field.min != null) v = Math.max(field.min, v)
      if (field.max != null) v = Math.min(field.max, v)
      if (field.len === 4) putU32(out, o, v)
      else if (field.len === 2) putU16(out, o, v)
      else out[o] = v & 0xFF
      break
    }
    case 'option': {
      // -1 表示设备侧未设置/异值（见 decodeField），保持原字节不动，避免改成 0 或错误映射值
      const idx = parseInt(value, 10)
      if (!isFinite(idx) || idx < 0 || (field.options && idx >= field.options.length)) break
      const v = field.toStore ? field.toStore(idx) : idx
      if (field.len === 2) putU16(out, o, v); else out[o] = v & 0xFF
      break
    }
    case 'password': {
      // 与官方 CPS 一致：非空必须 6 位数字，按十进制 u32 写入；留空写 0xFFFFFFFF 关闭
      // （APK k8PowerOnPasswordWrite 对空串同样写 0xFF）；校验不通过的值保留设备原值
      const check = checkPassword(value)
      if (check.error) break
      putU32(out, o, check.empty ? 0xFFFFFFFF : parseInt(check.value, 10))
      break
    }
    case 'ascii': writeAscii(out, o, field.len, value); break
    case 'text': encodeText(out, o, field.len, value, enc); break
  }
}

function blockFor(blocks, addr) {
  return blocks && blocks[addr] ? blocks[addr] : new Uint8Array(0)
}

/**
 * 解码全部设置字段。encodings 为可选的字符编码方案表：
 * { [fieldKey]: 'ascii' | 'gb18030' | 'utf-8' }，仅对标记 enc 的文本字段生效。
 */
function decodeSettings(blocks, encodings) {
  const out = {}
  const toneRaw = {}
  SETTINGS_FIELDS.forEach(field => {
    const enc = encodings && encodings[field.key]
    const v = decodeField(blockFor(blocks, field.addr), field, enc)
    if (field.kind === 'tone') toneRaw[field.key] = v
    out[field.key] = v
  })
  // 亚音值依赖同组的“亚音类型”，等全部字段解完再按类型换算并归一到标准表
  SETTINGS_FIELDS.forEach(field => {
    if (field.kind === 'tone') {
      out[field.key] = normalizeTone(out[field.toneOf], decodeTone(out[field.toneOf], toneRaw[field.key]))
    }
  })
  return out
}

/** 基于原始块修改，保留未定义字节。encodings 含义同 decodeSettings */
function encodeSettings(values, originalBlocks, encodings) {
  const out = {}
  SETTINGS_BLOCKS.forEach(b => {
    const src = blockFor(originalBlocks, b.addr)
    const dst = new Uint8Array(b.len)
    if (src.length) dst.set(src.slice(0, b.len), 0)
    out[b.addr] = dst
  })
  SETTINGS_FIELDS.forEach(field => {
    if (!Object.prototype.hasOwnProperty.call(values, field.key)) return
    // -1 = 设备里是越界/未设置的值，用户没动过就不要抹平成 0
    if (values[field.key] === -1) return
    const dst = out[field.addr]
    if (!dst) return
    // 亚音值：归一到 CTCSS/DCS 标准表后，按同组类型打包成 u32
    if (field.kind === 'tone') {
      const type = values[field.toneOf]
      putU32(dst, field.offset, encodeTone(type, normalizeTone(type, values[field.key])))
      return
    }
    encodeField(dst, field, values[field.key], encodings && encodings[field.key])
  })
  return out
}

const SCAN_MEMBER_MAX = 48
const SCAN_MEMBER_EMPTY = 0xFFFF

/**
 * 按信道的 scanlist 字节归组，得到 32 个扫描列表的成员（槽号 0 起）。
 * 32 = 扫描所有MR、0xFF = 无，都不计入成员；与写信道时的重建规则一致。
 */
function scanMembersFromChannels(channels) {
  const groups = Array.from({ length: TABLES.scan.count }, () => [])
  ;(channels || []).forEach((ch) => {
    const index = Number(ch && ch.index)
    if (!Number.isInteger(index) || index < 0 || index >= TABLES.channel.count) return
    const listByte = Number(ch.scanlist)
    if (!Number.isInteger(listByte) || listByte < 0 || listByte > 31) return
    const group = groups[listByte]
    if (group.length < SCAN_MEMBER_MAX) group.push(index)
  })
  return groups
}

/** 用信道归属覆盖扫描表成员，名称/优先信道等字段保持不变 */
function applyScanMembers(list, channels) {
  const groups = scanMembersFromChannels(channels)
  return (list || []).map((item, i) => Object.assign({}, item, { members: groups[i] || [] }))
}

function decodeScan(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  const out = []
  for (let i = 0; i < TABLES.scan.count; i++) {
    const o = i * TABLES.scan.size
    const nameBytes = b.slice(o, o + 16)
    const members = []
    for (let k = 0; k < SCAN_MEMBER_MAX; k++) {
      const v = rdU16(b, o + 24 + k * 2)
      if (v === SCAN_MEMBER_EMPTY || v >= TABLES.channel.count) break
      members.push(v)
    }
    out.push({
      index: i,
      name: decodeText(b, o, 16),
      // 原始名称字节，用于排查“问号”到底来自设备数据还是本地解码
      nameHex: Array.from(nameBytes).map(x => ('0' + x.toString(16)).slice(-2)).join(' ').toUpperCase(),
      priorityChannel1: scanPrioFromStore(rdU16(b, o + 16)),
      priorityChannel2: scanPrioFromStore(rdU16(b, o + 18)),
      members
    })
  }
  return out
}

/**
 * 扫描列表优先信道哨兵（CPS PareScanChannelIdx / FindScanChanneIndex）：
 *   23130 = 当前信道，0xFFFF = 无（CPS 读侧 idx > 999 一律 _null）
 *   ushort[] 成员数组也由 InitParam 填成 ushort.MaxValue
 */
const SCAN_PRIO_CURRENT = 23130
const SCAN_PRIO_NONE = 0xFFFF

function scanPrioFromStore(raw) {
  if (raw === SCAN_PRIO_NONE) return ''
  if (raw === SCAN_PRIO_CURRENT) return 'current'
  return String(raw)
}

function scanPrioToStore(value) {
  if (value === '' || value == null) return SCAN_PRIO_NONE
  if (value === 'current') return SCAN_PRIO_CURRENT
  return (parseInt(value, 10) || 0) & 0xFFFF
}

/**
 * 编码扫描表。
 * 名称只在用户改动过时才重写：解码失败（?）或生僻字未映射时，
 * 直接写回会把 0x3F 固化到设备里，因此未改动一律保留原始字节。
 */
function encodeScan(list, original) {
  const out = new Uint8Array(TABLES.scan.count * TABLES.scan.size)
  if (original && original.length) out.set(new Uint8Array(original).slice(0, out.length), 0)
  for (let i = 0; i < TABLES.scan.count; i++) {
    const item = (list || [])[i]
    if (!item) continue
    const o = i * TABLES.scan.size
    const nextName = item.name == null ? '' : String(item.name)
    if (nextName !== decodeText(out, o, 16)) encodeText(out, o, 16, nextName)
    if (item.priorityChannel1 !== undefined) {
      putU16(out, o + 16, scanPrioToStore(item.priorityChannel1))
    }
    if (item.priorityChannel2 !== undefined) {
      putU16(out, o + 18, scanPrioToStore(item.priorityChannel2))
    }
    // 成员列表：紧凑写入槽号（0 起），不足 48 个填 0xFFFF
    // 只有显式传 members 时才改，保证设置页只改名称/优先级时不碰成员
    if (Array.isArray(item.members)) {
      const n = Math.min(item.members.length, SCAN_MEMBER_MAX)
      for (let k = 0; k < SCAN_MEMBER_MAX; k++) {
        putU16(out, o + 24 + k * 2, k < n ? (item.members[k] & 0xFFFF) : SCAN_MEMBER_EMPTY)
      }
    }
  }
  return out
}

/* ---------------------------- 预设短信 ---------------------------- */

/**
 * 预设短信（APRS）@0x2E000，CPS_PreDefineMesg 64 条 × 256B（Pack=1）：
 *   0   u32  idx        顺序号，>= 64 表示该槽位未使用（CPS 读到即 break）
 *   4   u8   resv1[4]
 *   8   u8   resv2[16]
 *   24  u8   content[48]  文本，APK 用 k8Gb2312NameRead/Write，本项目按 GB18030 处理
 *   72  u8   resv3[184]
 * 依据：_k7decomp/UV-K10 Pro.decompiled.cs:32724-32740（结构体）
 *       :1684-1705（ConvertCpsAprsPreDefineMSMParam，地址 188416、PreDefineMSM_MAX=64）
 *       APK K8.json pre_message_settings（addr 0x2E000、byteSize 256、maxCount 64）
 */
const PRE_MSG = {
  addr: ADDR.predefinedSms,
  count: 64,
  size: 256,
  textOffset: 24,
  textLen: 48
}

function decodePreMessages(raw, enc) {
  const b = raw instanceof Uint8Array ? raw : new Uint8Array(raw || [])
  const out = []
  for (let i = 0; i < PRE_MSG.count; i++) {
    const o = i * PRE_MSG.size
    if (o + PRE_MSG.size > b.length) break
    const idx = rdU32(b, o)
    const text = decodeText(b, o + PRE_MSG.textOffset, PRE_MSG.textLen, enc)
    out.push({
      slot: i,
      idx,
      used: idx < PRE_MSG.count && !!text,
      text,
      textHex: Array.from(b.slice(o + PRE_MSG.textOffset, o + PRE_MSG.textOffset + 16))
        .map(x => ('0' + x.toString(16)).slice(-2)).join(' ').toUpperCase()
    })
  }
  return out
}

/**
 * 编码预设短信。只重写文本有变化的槽位；原本未使用（idx >= 64）
 * 且现在填了文本的槽位，才补写 idx = slot，其余字节一律保留。
 */
function encodePreMessages(list, original, enc) {
  // 没有原始块就不写：否则会把整片短信区（64×256B）刷成 0x00
  if (!original || !original.length) return null
  const out = new Uint8Array(PRE_MSG.count * PRE_MSG.size)
  out.set(new Uint8Array(original).slice(0, out.length), 0)
  ;(list || []).forEach(item => {
    if (!item) return
    const slot = parseInt(item.slot, 10)
    if (!(slot >= 0 && slot < PRE_MSG.count)) return
    const o = slot * PRE_MSG.size
    const next = item.text == null ? '' : String(item.text)
    if (next === decodeText(out, o + PRE_MSG.textOffset, PRE_MSG.textLen, enc)) return
    encodeText(out, o + PRE_MSG.textOffset, PRE_MSG.textLen, next, enc)
    if (next) putU32(out, o, slot)
  })
  return out
}

/* ---------------------------- 开机图片 ---------------------------- */

/**
 * 开机图片 payload @0x45000，格式对齐 CPS_PICTURE_INFO 与 APK StartLogoFormat：
 *   [0..3]    flag u32 LE = 0x9ABC5A5A（5A 5A BC 9A），设备靠它判断有没有有效图片
 *   [4..5]    length u16 LE = 1024（00 04）
 *   [6..7]    resv = FF FF
 *   [8..1031] 1024B 位图：128×64 单色，SSD1306 页格式，8 页 × 128 列，
 *             byte[page*128 + x] 的 bit(y&7) 即像素 (x, page*8 + y&7)
 *   [1032..2063] 保留区，APK 写入时全 0
 *
 * 极性：bit=1 = 原图暗像素，bit=0 = 亮像素（CPS Bmptobin 整体取反、
 *       APK luminance<128 → 1 一致）；预览时 bit=1 画黑。
 * 头必须每次写入都重新生成：出厂 / 清空状态是前 1032B 全 0xFF，
 * 原样写回会让设备判定「无有效图片」→ 开机一片黑。
 */
const START_LOGO = {
  addr: ADDR.pwronPicture,
  size: 2064,
  header: 8,
  bitmap: 1024,
  width: 128,
  height: 64,
  flag: 0x9ABC5A5A,
  headerBytes: [0x5A, 0x5A, 0xBC, 0x9A, 0x00, 0x04, 0xFF, 0xFF]
}

function startLogoFlagValid(b) {
  if (!b || b.length < 4) return false
  const head = START_LOGO.headerBytes
  for (let i = 0; i < 4; i++) if (b[i] !== head[i]) return false
  return true
}

function startLogoBits(payload) {
  const b = payload instanceof Uint8Array ? payload : new Uint8Array(payload || [])
  const bits = new Uint8Array(START_LOGO.bitmap)
  const valid = b.length >= START_LOGO.header + START_LOGO.bitmap
  if (valid) bits.set(b.slice(START_LOGO.header, START_LOGO.header + START_LOGO.bitmap))
  return {
    valid,
    hasImage: startLogoFlagValid(b),
    bits,
    header: Array.from(b.slice(0, START_LOGO.header))
  }
}

/** 位图 → RGBA（128×64）。bit=1 是暗像素画黑，bit=0 画白；scale 为整数放大倍数 */
function startLogoToRgba(bits, scale) {
  const w = START_LOGO.width
  const h = START_LOGO.height
  const s = Math.max(1, Math.round(scale || 1))
  const out = new Uint8ClampedArray(w * s * h * s * 4)
  for (let y = 0; y < h; y++) {
    const pageOff = (y >> 3) * w
    const mask = 1 << (y & 7)
    for (let x = 0; x < w; x++) {
      const v = (bits[pageOff + x] & mask) ? 0 : 255
      for (let dy = 0; dy < s; dy++) {
        const row = (y * s + dy) * w * s
        for (let dx = 0; dx < s; dx++) {
          const i = (row + x * s + dx) * 4
          out[i] = v
          out[i + 1] = v
          out[i + 2] = v
          out[i + 3] = 255
        }
      }
    }
  }
  return out
}

/**
 * RGBA（任意尺寸，等比缩放到 128×64 居中留白）→ 1024B 位图。
 * 阈值 128：暗像素置 bit=1，与 CPS / APK 一致，不做自动反色。
 */
function rgbaToStartLogo(rgba, srcW, srcH) {
  const w = START_LOGO.width
  const h = START_LOGO.height
  const scale = Math.min(w / srcW, h / srcH)
  const dw = Math.max(1, Math.round(srcW * scale))
  const dh = Math.max(1, Math.round(srcH * scale))
  const ox = Math.round((w - dw) / 2)
  const oy = Math.round((h - dh) / 2)

  const dark = []
  for (let y = 0; y < h; y++) {
    dark.push(new Uint8Array(w))
  }
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(srcH - 1, Math.floor(y / scale))
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(srcW - 1, Math.floor(x / scale))
      const i = (sy * srcW + sx) * 4
      const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]
      dark[oy + y][ox + x] = lum < 128 ? 1 : 0
    }
  }

  const bits = new Uint8Array(START_LOGO.bitmap)
  for (let y = 0; y < h; y++) {
    const pageOff = (y >> 3) * w
    const mask = 1 << (y & 7)
    for (let x = 0; x < w; x++) {
      if (dark[y][x]) bits[pageOff + x] |= mask
    }
  }
  return bits
}

/** 用新位图生成官方格式 payload：头强制重建、保留区清零，固定 2064B */
function packStartLogo(bits) {
  const src = bits instanceof Uint8Array ? bits : new Uint8Array(bits || [])
  if (src.length < START_LOGO.bitmap) return null
  const out = new Uint8Array(START_LOGO.size)
  out.set(START_LOGO.headerBytes, 0)
  out.set(src.slice(0, START_LOGO.bitmap), START_LOGO.header)
  return out
}

/** 位图整体反色（黑白互换），返回新数组，不改原数据 */
function invertStartLogoBits(bits) {
  const src = bits instanceof Uint8Array ? bits : new Uint8Array(bits || [])
  const out = new Uint8Array(START_LOGO.bitmap)
  for (let i = 0; i < START_LOGO.bitmap; i++) out[i] = (src[i] || 0) ^ 0xFF
  return out
}

/* ---------------------------- 收音机频段 ---------------------------- */

function fmGroup(key) {
  if (key && typeof key === 'object') return key
  return FM_GROUPS.find(g => g.key === key) || FM_GROUPS[0]
}

function fmSlotOffset(group, index) {
  return fmGroup(group).offset + FM_PAGE.header + index * FM_PAGE.slot
}

/** 解析某组的槽位列表；空槽判定 freq 为 0 或 0xFFFFFFFF；bfo 为有符号 16 位 */
function decodeFmSlots(bytes, group) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  const g = fmGroup(group)
  const allowed = (g.demodes && g.demodes.length) ? g.demodes : [0]
  const out = []
  for (let i = 0; i < g.slots; i++) {
    const off = fmSlotOffset(g, i)
    const hasData = off + FM_PAGE.slot <= b.length
    const freqRaw = hasData ? rdU32(b, off) : 0
    let demode = hasData ? b[off + 4] : allowed[0]
    // 该组不支持的取值（例如 FM 组出现 AM）按组内首个可用值显示
    if (allowed.indexOf(demode) < 0) demode = allowed[0]
    const empty = !hasData || freqRaw === 0 || freqRaw === 0xFFFFFFFF
    // BFO 以 u16 存放有符号值（负数补码），空槽不保留残留值
    const bfo = empty || !hasData ? 0 : (rdU16(b, off + 6) << 16) >> 16
    out.push({
      index: i,
      isVfo: i === 0,          // 每组的第 1 个槽是 VFO 频率，不是收音机频道
      freqRaw,
      freq: empty ? '' : freqToMhz(freqRaw),
      empty,
      demode,
      demodeLabel: FM_DEMODE_LABELS[demode] || ('M' + demode),
      bfo,
      bfoText: bfo > 0 ? '+' + bfo : String(bfo),
      // 仅在 LSB/USB 且非空槽时展示 BFO
      showBfo: !empty && bfo !== 0 && fmIsSsb(demode)
    })
  }
  return out
}

/**
 * 写入一个槽位：freq(10Hz) + demode + bfo，resv 归零。
 * 频率超出该频段范围、或 bfo 超出 -32768~32767 时拒绝写入；
 * 未传 bfo 时保留原字节（避免其他调用方误清 SSB 微调）。
 */
function writeFmSlot(bytes, group, index, ch) {
  const g = fmGroup(group)
  if (!(index >= 0 && index < g.slots)) return false
  const raw = mhzToRaw(ch && ch.freq)
  if (!fmFreqValid(g, raw / 100000)) return false
  let bfo = null
  if (ch && ch.bfo !== undefined && ch.bfo !== null && ch.bfo !== '') {
    bfo = typeof ch.bfo === 'number' ? ch.bfo : parseInt(ch.bfo, 10)
    if (!fmBfoValid(bfo)) return false
  }
  const off = fmSlotOffset(g, index)
  if (!bytes || off + FM_PAGE.slot > bytes.length) return false
  putU32(bytes, off, raw)
  bytes[off + 4] = (parseInt(ch && ch.demode, 10) || 0) & 0xFF
  bytes[off + 5] = 0
  if (bfo !== null) putU16(bytes, off + 6, bfo & 0xFFFF)
  return true
}

function clearFmSlot(bytes, group, index) {
  const g = fmGroup(group)
  if (!(index >= 0 && index < g.slots)) return false
  const off = fmSlotOffset(g, index)
  if (!bytes || off + FM_PAGE.slot > bytes.length) return false
  bytes.fill(0, off, off + FM_PAGE.slot)
  return true
}

/** 组配置头的字段顺序（与设备字节一一对应） */
const FM_CONFIG_KEYS = ['mode', 'channel', 'agc', 'fmStep', 'amStep', 'lsbStep', 'amBand', 'lsbBand']

/** 每个配置字段的合法取值上限（选项表长度），用于识别设备里的“未设置”字节 */
function fmConfigLimits(group) {
  const g = fmGroup(group)
  return [
    OPTIONS.fmMode.length,
    (g.key === 'sw' ? OPTIONS.swChannel : OPTIONS.fmChannel).length,
    OPTIONS.radioAgc.length,
    OPTIONS.fmStep.length,
    OPTIONS.lwStep.length,
    OPTIONS.lwStep.length,
    OPTIONS.amBandwidth.length,
    OPTIONS.lsbUsbBandwidth.length
  ]
}

/** 组配置头：mode(0 频率/1 信道)、当前信道、AGC、步进、带宽；越界字节记为 -1（未设置） */
function decodeFmConfig(bytes, group) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  const base = fmGroup(group).offset
  const limits = fmConfigLimits(group)
  const out = {}
  FM_CONFIG_KEYS.forEach((key, i) => {
    const raw = base + i < b.length ? b[base + i] : -1
    out[key] = raw < 0 || raw >= limits[i] ? -1 : raw
  })
  return out
}

/** 回写组配置头（只动传入的字段，其余保留；-1 表示未设置，跳过不写） */
function encodeFmConfig(bytes, group, cfg) {
  const base = fmGroup(group).offset
  if (!bytes || base + FM_CONFIG_KEYS.length > bytes.length || !cfg) return false
  FM_CONFIG_KEYS.forEach((k, i) => {
    if (cfg[k] === undefined || cfg[k] === null || cfg[k] === '') return
    const v = parseInt(cfg[k], 10)
    if (!isFinite(v) || v < 0) return
    bytes[base + i] = Math.max(0, Math.min(255, v))
  })
  return true
}

function freqToMhz(raw) {
  if (!raw || raw === 0xFFFFFFFF) return ''
  return (raw / 100000).toFixed(5).replace(/0+$/, '').replace(/\.$/, '')
}

function mhzToRaw(text) {
  const v = parseFloat(String(text || '').trim())
  if (!isFinite(v) || v <= 0) return 0
  return Math.round(v * 100000) >>> 0
}

function decodeChannelName(bytes, offset) {
  return decodeText(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []), offset || 0, 16)
}

function encodeChannelName(name) {
  const out = new Uint8Array(16)
  encodeText(out, 0, 16, name)
  return out
}

/**
 * 重算信道共用的派生展示字段（功率、带宽、收发亚音、频率文本）。
 * 编辑保存、批量修改、中继导入之后都必须调用，否则列表会退回显示原始字节值
 * （功率变成 0/1/2，亚音变成空），编辑页也会因为缺少文本而显示空选项。
 */
function decorateChannel(ch) {
  if (!ch) return ch
  ch.rxToneText = decodeTone(ch.rxToneType, ch.rxTone)
  ch.txToneText = decodeTone(ch.txToneType, ch.txTone)
  ch.rxLabel = ch.rx ? ch.rx + ' MHz' : '-'
  ch.txLabel = ch.tx ? ch.tx + ' MHz' : '-'
  const power = parseInt(ch.power, 10)
  ch.powerLabel = isFinite(power)
    ? (OPTIONS.power[power] || ('P' + power))
    : ''
  const bandwidth = parseInt(ch.bandwidth, 10)
  ch.bandwidthLabel = isFinite(bandwidth)
    ? (OPTIONS.bandwidth[bandwidth] || ('BW' + bandwidth))
    : ''
  return ch
}

function decodeChannel(raw, index) {
  const b = raw instanceof Uint8Array ? raw : new Uint8Array(raw || [])
  const rxRaw = rdU32(b, 0)
  const diffRaw = rdU32(b, 4)
  const dir = b[12] & 0x0F
  // 与 CPS convert_data(CPS_CHANNEL_INFO) 一致：dir=1 加差频、dir=2 减差频、其余（含 0）tx=rx。
  // dir=0 时设备可能残留非零 diff，不能按 rx+diff 算出一个不存在的发射频率。
  const txRaw = dir === 1 ? ((rxRaw + diffRaw) >>> 0)
    : (dir === 2 ? ((rxRaw - diffRaw) >>> 0) : rxRaw)
  const ch = {
    index,
    size: b.length,
    rx: freqToMhz(rxRaw),
    tx: freqToMhz(txRaw),
    name: decodeText(b, 24, 16),
    aprsPtt: b[8],
    aprsTxChannel: b[9],
    rxToneType: b[10] & 0x0F,
    txToneType: b[11] & 0x0F,
    freqDir: b[12] & 0x0F,
    bandwidth: b[13],
    step: b[14],
    encryption: b[15],
    power: b[16],
    busy: b[17] ? 1 : 0,
    reverse: b[18] ? 1 : 0,
    dtmfDecode: b[19] ? 1 : 0,
    pttid: b[20],
    demode: b[21],
    scanlist: b[22],
    squelch: b[23],
    rxTone: rdU32(b, 40),
    txTone: rdU32(b, 44),
    signal: b[60],
    aprsSwitch: b[61] ? 1 : 0
  }
  return decorateChannel(ch)
}

/**
 * 编码 64B 信道记录。
 * 只写入 ch 中确实存在的字段，其余字节保留 original 的原值——
 * 编辑页只提交部分字段（名称/频率/功率等），不能因此把扫描表、静噪、
 * 亚音值、APRS、保留位清成 0。
 */
function encodeChannel(ch, original) {
  const src = ch || {}
  const out = new Uint8Array(TABLES.channel.size)
  if (original && original.length) out.set(new Uint8Array(original).slice(0, out.length), 0)

  const missing = v => v === undefined || v === null || v === ''
  const byte = (off, v, mask) => {
    if (missing(v)) return
    const n = parseInt(v, 10)
    out[off] = (isNaN(n) ? 0 : n) & (mask == null ? 0xFF : mask)
  }
  const flag = (off, v) => {
    if (missing(v)) return
    out[off] = v ? 1 : 0
  }

  const rx = mhzToRaw(src.rx)
  const tx = mhzToRaw(src.tx)
  if (rx) putU32(out, 0, rx)
  if (rx && tx) putU32(out, 4, (tx >= rx ? (tx - rx) : (rx - tx)) >>> 0)

  byte(8, src.aprsPtt)
  byte(9, src.aprsTxChannel)
  byte(10, src.rxToneType, 0x0F)
  byte(11, src.txToneType, 0x0F)
  byte(12, src.freqDir, 0x0F)
  byte(13, src.bandwidth)
  byte(14, src.step)
  byte(15, src.encryption)
  byte(16, src.power)
  flag(17, src.busy)
  flag(18, src.reverse)
  flag(19, src.dtmfDecode)
  byte(20, src.pttid)
  byte(21, src.demode)
  byte(22, src.scanlist)
  byte(23, src.squelch)
  if (!missing(src.name)) encodeText(out, 24, 16, String(src.name))
  if (!missing(src.rxTone)) putU32(out, 40, src.rxTone >>> 0)
  if (!missing(src.txTone)) putU32(out, 44, src.txTone >>> 0)
  byte(60, src.signal)
  flag(61, src.aprsSwitch)
  return out
}

/** 官方 CPS 有效判定：flag < 7（CpsReadChannel / WriteChannel 均为 array[i] < 7） */
function isValidFlag(flag) { return flag < 7 }

/** APK k8FlagRead 判定：(flag & 0x0F) != 0x0F，仅用于诊断对比 */
function isValidFlagApk(flag) { return (flag & 0x0F) !== 0x0F }

/** 频段号：对齐 CPS param_string.freq_rang 的 7 个区间（0 B0 25–76 … 6 B6 470–600） */
function flagForFreq(rxMhz) {
  const mhz = parseFloat(String(rxMhz || '').trim())
  if (!isFinite(mhz) || mhz <= 0) return 0xFF
  if (mhz >= 470 && mhz <= 600) return 6
  if (mhz >= 400) return 5
  if (mhz >= 350) return 4
  if (mhz >= 174) return 3
  if (mhz >= 136) return 2
  if (mhz >= 108) return 1
  if (mhz >= 25 && mhz <= 76) return 0
  return 0xFF
}

/** 信道 scanlist 字节 → OPTIONS.scanlist 下标（0 = 无） */
function scanlistToIndex(byte) {
  const n = parseInt(byte, 10)
  // CPS 读侧：(scanlist > 32) ? 33 : scanlist → 只认 0..32，其余一律“无”
  if (!isFinite(n) || n < 0 || n > 32) return 0
  return n + 1
}

/** OPTIONS.scanlist 下标 → 信道 scanlist 字节 */
function indexToScanlist(index) {
  const n = parseInt(index, 10) || 0
  if (n <= 0) return 0xFF
  if (n > 32) return 32
  return n - 1
}

/* ---------------------- 联系人表（DTMF / 5tone） ---------------------- */

/**
 * 联系人表：CPS_DTMF_CONTACT_INFO / CPS_5TONE_CONTACT_INFO = name[16] + id[8]
 * DTMF @0x1A000、5tone @0x1A800，各 16 条（CpsReadDtmfContact / CpsRead_5toneContact）
 */
function decodeContacts(bytes, count) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  const n = count || TABLES.dtmfContact.count
  const list = []
  for (let i = 0; i < n; i++) {
    const off = i * SIZE.contact
    if (off + SIZE.contact > b.length) break
    list.push({ index: i, name: decodeText(b, off, 16), id: readAscii(b, off + 16, 8) })
  }
  return list
}

function encodeContacts(list, count) {
  const n = count || TABLES.dtmfContact.count
  const out = new Uint8Array(SIZE.contact * n)
  for (let i = 0; i < n; i++) {
    const item = (list || [])[i] || {}
    const off = i * SIZE.contact
    encodeText(out, off, 16, item.name || '')
    writeAscii(out, off + 16, 8, item.id || '')
  }
  return out
}

/* ---------------------- 锁频 / 频段组 ---------------------- */

/** LockFreq.ConvertData（:12233-12236）：IsEnable 时 flag 写这个魔数，否则 0 */
const LOCK_FLAG_MAGIC = 1515886710
const LOCK_BANDS = 7
/** 未配置哨兵：CPS :12318 / :2649 用 band_rx_start[0] == uint.MaxValue 判定 */
const LOCK_BLANK = 0xFFFFFFFF
/** CPS param_string.freq_rang（:19640-19644）：7 组默认收发频段 MHz */
const LOCK_DEFAULT_RANGES = [
  [25, 76], [108, 136], [136, 174], [174, 350], [350, 400], [400, 470], [470, 600]
]
/** CPS :12329-12331：默认禁止发射的频段下标 */
const LOCK_DEFAULT_TX_OFF = [0, 1, 4]

/**
 * 锁频 / 频段组 @0x1C000（CPS_LOCK_FREQ_INFO，160B × 8）
 *   0 flag(int)  8 name[8]
 *   16 band_enable[7]  24 band_tx_enable[7]
 *   32/64/96/128 分别为 rx_start / rx_end / tx_start / tx_end（u32，单位 10Hz）
 */
function decodeLockFreq(bytes, count) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  const n = count || TABLES.lockFreq.count
  const list = []
  for (let i = 0; i < n; i++) {
    const off = i * SIZE.lockFreq
    if (off + SIZE.lockFreq > b.length) break
    // 出厂未配置：CPS 用默认频段展开，而不是显示空白（:12318-12332）
    const untouched = rdU32(b, off + 32) === LOCK_BLANK
    const bands = []
    for (let k = 0; k < LOCK_BANDS; k++) {
      if (untouched) {
        const r = LOCK_DEFAULT_RANGES[k]
        bands.push({
          enable: true,
          txEnable: LOCK_DEFAULT_TX_OFF.indexOf(k) < 0,
          rxStart: r[0].toFixed(5),
          rxEnd: r[1].toFixed(5),
          txStart: r[0].toFixed(5),
          txEnd: r[1].toFixed(5)
        })
        continue
      }
      bands.push({
        enable: !!b[off + 16 + k],
        txEnable: !!b[off + 24 + k],
        rxStart: freqToMhz(rdU32(b, off + 32 + k * 4)),
        rxEnd: freqToMhz(rdU32(b, off + 64 + k * 4)),
        txStart: freqToMhz(rdU32(b, off + 96 + k * 4)),
        txEnd: freqToMhz(rdU32(b, off + 128 + k * 4))
      })
    }
    list.push({
      index: i,
      use: rdU32(b, off) === LOCK_FLAG_MAGIC,
      name: decodeText(b, off + 8, 8),
      bands
    })
  }
  return list
}

function lockFreqRaw(text) {
  const s = String(text == null ? '' : text).trim()
  return s ? mhzToRaw(s) : LOCK_BLANK
}

/** 基于原块修改，未提交的条目不丢失 */
function encodeLockFreq(list, original, count) {
  const n = count || TABLES.lockFreq.count
  const out = new Uint8Array(SIZE.lockFreq * n)
  const src = original instanceof Uint8Array ? original : new Uint8Array(0)
  if (src.length) out.set(src.slice(0, out.length), 0)
  for (let i = 0; i < n; i++) {
    const item = (list || [])[i]
    if (!item) continue
    const off = i * SIZE.lockFreq
    putU32(out, off, item.use ? LOCK_FLAG_MAGIC : 0)
    encodeText(out, off + 8, 8, item.name || '')
    ;(item.bands || []).forEach((band, k) => {
      if (k >= LOCK_BANDS) return
      out[off + 16 + k] = band.enable ? 1 : 0
      out[off + 24 + k] = band.txEnable ? 1 : 0
      // 空频率写回 CPS 的“未配置”哨兵，而不是 0（0 会被当成有效频率 0MHz）
      putU32(out, off + 32 + k * 4, lockFreqRaw(band.rxStart))
      putU32(out, off + 64 + k * 4, lockFreqRaw(band.rxEnd))
      putU32(out, off + 96 + k * 4, lockFreqRaw(band.txStart))
      putU32(out, off + 128 + k * 4, lockFreqRaw(band.txEnd))
    })
  }
  return out
}

/* ---------------------- VFO（CPS_VFO_INFO，64B × 14） ---------------------- */

/**
 * VFO 槽位按 A/B 频段交错存放：物理槽 0..13 = A-F01,B-F01,…,A-F07,B-F07。
 * 与 CPS ConvertCpsVfoParam 的读取顺序及 APK K8.json vfo.dataList[].staticName 一致。
 */
const VFO_SLOT_LABELS = (function () {
  const list = []
  for (let i = 1; i <= 7; i++) {
    const n = String(i).padStart(2, '0')
    list.push('A-F' + n, 'B-F' + n)
  }
  return list
})()

/** 各槽标称频段，来自 APK K8.json vfo.dataList[].staticHelperText，仅作显示提示 */
const VFO_SLOT_BANDS = [
  '25-76MHz', '25-76MHz',
  '108-136MHz', '108-136MHz',
  '136-174MHz', '136-174MHz',
  '174-350MHz', '174-350MHz',
  '350-400MHz', '350-400MHz',
  '400-470MHz', '400-470MHz',
  '470-600MHz', '470-600MHz'
]

function vfoSlotLabel(index) {
  const i = parseInt(index, 10)
  return Number.isInteger(i) && i >= 0 && i < VFO_SLOT_LABELS.length
    ? VFO_SLOT_LABELS[i] : ''
}

function vfoSlotBand(index) {
  const i = parseInt(index, 10)
  return Number.isInteger(i) && i >= 0 && i < VFO_SLOT_BANDS.length
    ? VFO_SLOT_BANDS[i] : ''
}

/**
 * 解码单条 CPS_VFO_INFO。
 * 与 CPS_CHANNEL_INFO 虽同为 64B，但 byte22/24-39/56-59/62-63 为保留字段，
 * byte48/52 是扫描起止频率；名称是 APK 静态标签，不在记录内。
 */
function decodeVfo(raw, index) {
  const b = raw instanceof Uint8Array ? raw : new Uint8Array(raw || [])
  const rxRaw = rdU32(b, 0)
  const diffRaw = rdU32(b, 4)
  const dir = b[12] & 0x0F
  // 与 CPS convert_data 一致：dir=1 加差频、dir=2 减差频、其余（含 0）tx=rx。
  // dir=0 时设备可能残留非零 diff，不能按 rx+diff 算出一个不存在的发射频率。
  const txRaw = dir === 1 ? ((rxRaw + diffRaw) >>> 0)
    : (dir === 2 ? ((rxRaw - diffRaw) >>> 0) : rxRaw)
  const i = index | 0
  const vfo = {
    index: i,
    slot: i,
    size: b.length,
    label: vfoSlotLabel(i),
    bandRange: vfoSlotBand(i),
    name: vfoSlotLabel(i),
    rx: freqToMhz(rxRaw),
    tx: freqToMhz(txRaw),
    diff: freqToMhz(diffRaw),
    aprsPtt: b[8],
    aprsTxChannel: b[9],
    rxToneType: b[10] & 0x0F,
    txToneType: b[11] & 0x0F,
    freqDir: dir,
    bandwidth: b[13],
    step: b[14],
    encryption: b[15],
    power: b[16],
    busy: b[17] ? 1 : 0,
    reverse: b[18] ? 1 : 0,
    dtmfDecode: b[19] ? 1 : 0,
    pttid: b[20],
    demode: b[21],
    squelch: b[23],
    rxTone: rdU32(b, 40),
    txTone: rdU32(b, 44),
    scanStart: freqToMhz(rdU32(b, 48)),
    scanEnd: freqToMhz(rdU32(b, 52)),
    signal: b[60],
    aprsSwitch: b[61] ? 1 : 0
  }
  vfo.rxToneText = decodeTone(vfo.rxToneType, vfo.rxTone)
  vfo.txToneText = decodeTone(vfo.txToneType, vfo.txTone)
  vfo.rxLabel = vfo.rx ? vfo.rx + ' MHz' : '-'
  vfo.txLabel = vfo.tx ? vfo.tx + ' MHz' : '-'
  vfo.powerLabel = OPTIONS.power[vfo.power] || ('P' + vfo.power)
  vfo.bandwidthLabel = OPTIONS.bandwidth[vfo.bandwidth] || ('BW' + vfo.bandwidth)
  return vfo
}

/** 编码单条 CPS_VFO_INFO：只写 VFO 自有字段，保留字段原样带回 */
function encodeVfo(ch, original) {
  const src = ch || {}
  const out = new Uint8Array(SIZE.vfo)
  if (original && original.length) out.set(new Uint8Array(original).slice(0, out.length), 0)

  const missing = v => v === undefined || v === null || v === ''
  const byte = (off, v, mask) => {
    if (missing(v)) return
    const n = parseInt(v, 10)
    out[off] = (isNaN(n) ? 0 : n) & (mask == null ? 0xFF : mask)
  }
  const flag = (off, v) => {
    if (missing(v)) return
    out[off] = v ? 1 : 0
  }

  const rx = mhzToRaw(src.rx)
  const tx = mhzToRaw(src.tx)
  if (rx) putU32(out, 0, rx)
  if (rx && tx) putU32(out, 4, (tx >= rx ? (tx - rx) : (rx - tx)) >>> 0)

  byte(8, src.aprsPtt)
  byte(9, src.aprsTxChannel)
  byte(10, src.rxToneType, 0x0F)
  byte(11, src.txToneType, 0x0F)
  byte(12, src.freqDir, 0x0F)
  byte(13, src.bandwidth)
  byte(14, src.step)
  byte(15, src.encryption)
  byte(16, src.power)
  flag(17, src.busy)
  flag(18, src.reverse)
  flag(19, src.dtmfDecode)
  byte(20, src.pttid)
  byte(21, src.demode)
  byte(23, src.squelch)
  if (!missing(src.rxTone)) putU32(out, 40, src.rxTone >>> 0)
  if (!missing(src.txTone)) putU32(out, 44, src.txTone >>> 0)
  // VFO 专有字段；空串跳过写入，保留原值（写 0 会被设备当成 0MHz）
  if (!missing(src.scanStart)) putU32(out, 48, mhzToRaw(src.scanStart))
  if (!missing(src.scanEnd)) putU32(out, 52, mhzToRaw(src.scanEnd))
  byte(60, src.signal)
  flag(61, src.aprsSwitch)
  return out
}

function decodeVfoList(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  const list = []
  for (let i = 0; i < TABLES.vfo.count; i++) {
    const off = i * SIZE.vfo
    if (off + SIZE.vfo > b.length) break
    list.push(decodeVfo(b.slice(off, off + SIZE.vfo), i))
  }
  return list
}

function encodeVfoSlot(index, ch, original) {
  const b = original instanceof Uint8Array ? original : new Uint8Array(0)
  const off = Math.max(0, index | 0) * SIZE.vfo
  const src = b.length >= off + SIZE.vfo ? b.slice(off, off + SIZE.vfo) : new Uint8Array(SIZE.vfo)
  return encodeVfo(ch, src)
}

module.exports = {
  ADDR, SIZE, TABLES, SETTINGS_BLOCKS, OPTIONS, scanlistToIndex, indexToScanlist,
  FM_PAGE, FM_GROUPS, FM_DEMODE_LABELS, fmGroup, fmRange, fmFreqValid, fmBfoValid, fmIsSsb, FM_BFO_MIN, FM_BFO_MAX, fmDemodes, fmSlotOffset,
  decodeFmSlots, writeFmSlot, clearFmSlot, decodeFmConfig, encodeFmConfig,
  START_LOGO, startLogoBits, startLogoToRgba, rgbaToStartLogo, packStartLogo, invertStartLogoBits,
  PRE_MSG, decodePreMessages, encodePreMessages,
  GENERAL_FIELDS, KEYBOARD_FIELDS, DTMF_FIELDS, TONE5_FIELDS, APRS_FIELDS, HIDE_FIELDS,
  SETTINGS_FIELDS,
  decodeSettings, encodeSettings, decodeField, encodeField,
  PASSWORD_LENGTH, normalizePassword, checkPassword, decodePassword,
  decodeContacts, encodeContacts,
  LOCK_FLAG_MAGIC, LOCK_BANDS, decodeLockFreq, encodeLockFreq,
  VFO_SLOT_LABELS, VFO_SLOT_BANDS, vfoSlotLabel, vfoSlotBand,
  decodeVfo, encodeVfo, decodeVfoList, encodeVfoSlot,
  decodeScan, encodeScan, scanMembersFromChannels, applyScanMembers,
  SCAN_PRIO_CURRENT, SCAN_PRIO_NONE, SCAN_MEMBER_MAX, SCAN_MEMBER_EMPTY,
  decodeChannel, encodeChannel, decorateChannel, decodeChannelName, encodeChannelName, decodeTone, encodeTone,
  toneOptionsFor, normalizeTone,
  freqToMhz, mhzToRaw, isValidFlag, isValidFlagApk, flagForFreq
}

export default module.exports
