/**
 * 信道列表 Excel 导入 / 导出（.xlsx，OOXML）。
 *
 * 只依赖 fflate 做 ZIP 压缩/解压，工作簿结构保持最小：
 *   [Content_Types].xml、_rels/.rels、xl/workbook.xml、
 *   xl/_rels/workbook.xml.rels、xl/worksheets/sheet1.xml
 * 读取时同时支持共享字符串（Excel 默认）和内联字符串（本模块导出）。
 *
 * 表头格式固定为“本地化标签 (字段名)”，字段名用于跨语言/跨版本匹配，
 * 用户调整前面的标签也不会影响再次导入。
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import K8 from './layout.js'

/** 导出列顺序与导入可识别字段；toneText 便于人工编辑，原始数据由 encodeTone 还原 */
const FIELDS = [
  { key: 'index', label: '序号', type: 'index' },
  { key: 'name', label: '名称', type: 'text' },
  { key: 'rx', label: '接收频率', type: 'freq' },
  { key: 'tx', label: '发射频率', type: 'freq' },
  { key: 'rxToneType', label: '接收亚音类型', type: 'int' },
  { key: 'rxToneText', label: '接收亚音', type: 'toneText' },
  { key: 'txToneType', label: '发射亚音类型', type: 'int' },
  { key: 'txToneText', label: '发射亚音', type: 'toneText' },
  { key: 'power', label: '功率', type: 'int' },
  { key: 'bandwidth', label: '带宽', type: 'int' },
  { key: 'step', label: '步进', type: 'int' },
  { key: 'squelch', label: '静噪', type: 'int' },
  { key: 'encryption', label: '加密', type: 'int' },
  { key: 'pttid', label: 'PTTID', type: 'int' },
  { key: 'demode', label: '解调方式', type: 'int' },
  { key: 'scanlist', label: '所属扫描列表', type: 'int' },
  { key: 'signal', label: '信令系统', type: 'int' },
  { key: 'aprsPtt', label: 'APRS PTT 控制', type: 'int' },
  { key: 'aprsTxChannel', label: 'APRS 发射信道', type: 'int' },
  { key: 'aprsSwitch', label: 'APRS 开关', type: 'flag' },
  { key: 'busy', label: '繁忙禁发', type: 'flag' },
  { key: 'reverse', label: '倒频', type: 'flag' },
  { key: 'dtmfDecode', label: '信令解码', type: 'flag' }
]

const FIELD_BY_KEY = new Map(FIELDS.map((field) => [field.key, field]))
const TOTAL = K8.TABLES.channel.count
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const pad2 = (n) => String(n).padStart(2, '0')

/** 模板“说明”表的填写提示 */
const TEMPLATE_NOTES = {
  index: '1–999；留空则自动填入空闲槽位，填写则覆盖该槽位',
  name: '信道名称；留空时使用接收频率',
  rx: '接收频率 MHz，必填（25–76 或 108–600）',
  tx: '发射频率 MHz；留空表示与接收频率相同',
  rxToneType: '由亚音下拉值自动判断，一般无需修改',
  rxToneText: '下拉选择无 / 模拟亚音值（如 88.5）/ 数字亚音值（如 023）',
  txToneType: '由亚音下拉值自动判断，一般无需修改',
  txToneText: '下拉选择无 / 模拟亚音值（如 88.5）/ 数字亚音值（如 023）',
  scanlist: '下拉选择无 / 列表 1–32 / 扫描所有MR信道',
  power: '下拉选择低功率 / 高功率 / 超高功率',
  bandwidth: '下拉选择 25KHz / 12.5KHz',
  step: '下拉选择步进值，如 5K',
  squelch: '下拉选择 0–9 静噪等级',
  encryption: '下拉选择关闭或 1–10',
  pttid: '下拉选择关闭 / 开始 / 结束 / 开始和结束',
  demode: '下拉选择 FM / AM / CW',
  signal: '下拉选择 DTMF / 5TONE',
  aprsPtt: '下拉选择无 / 开始 / 结束',
  aprsTxChannel: '下拉选择当前信道或 1–8',
  aprsSwitch: '下拉选择关闭 / 打开；也可填 是/否',
  busy: '下拉选择关闭 / 打开；也可填 是/否',
  reverse: '下拉选择关闭 / 打开；也可填 是/否',
  dtmfDecode: '下拉选择关闭 / 打开；也可填 是/否'
}

/** 模板示例行：用户替换或删除即可，全部字段都有可导入的值 */
const TEMPLATE_SAMPLE = {
  // 内部槽位 0 对应 Excel 中显示的序号 1
  index: 0, name: '示例-请替换', rx: '145.500', tx: '145.500',
  rxToneType: 0, rxToneText: '', txToneType: 0, txToneText: '',
  power: 1, bandwidth: 0, step: 4, squelch: 3, encryption: 0, pttid: 0,
  demode: 0, scanlist: 0xFF, signal: 0, aprsPtt: 0, aprsTxChannel: 0,
  aprsSwitch: 0, busy: 0, reverse: 0, dtmfDecode: 0
}

/** 有枚举选项的字段：Excel 中显示可读名称，导入时还原为设备原始值 */
const optionList = (labels) => labels.map((label, raw) => ({ label, raw }))
const OPTION_FIELDS = {
  rxToneType: optionList(K8.OPTIONS.toneType),
  txToneType: optionList(K8.OPTIONS.toneType),
  power: optionList(K8.OPTIONS.power),
  bandwidth: optionList(K8.OPTIONS.bandwidth),
  step: optionList(K8.OPTIONS.step),
  squelch: optionList(K8.OPTIONS.squelch),
  encryption: optionList(K8.OPTIONS.encryption),
  pttid: optionList(K8.OPTIONS.pttid),
  demode: optionList(K8.OPTIONS.demode),
  signal: optionList(K8.OPTIONS.signalSystem),
  aprsPtt: optionList(K8.OPTIONS.aprsPtt),
  aprsTxChannel: optionList(K8.OPTIONS.aprsTxChannel),
  // 扫描列表选项下标与设备字节不同：0→无、1..32→列表 1..32、33→扫描所有
  scanlist: K8.OPTIONS.scanlist.map((label, i) => ({
    label: i === 0 || i === K8.OPTIONS.scanlist.length - 1 ? label : `列表 ${i}`,
    raw: K8.indexToScanlist(i)
  })),
  aprsSwitch: optionList(K8.OPTIONS.onOff),
  busy: optionList(K8.OPTIONS.onOff),
  reverse: optionList(K8.OPTIONS.onOff),
  dtmfDecode: optionList(K8.OPTIONS.onOff)
}

/** 亚音值下拉：无 + 全部 CTCSS + 全部 DCS；导入时按取值自动判断类型 */
const TONE_VALUES = [{ label: '无' }].concat(
  K8.OPTIONS.ctcss.map((label) => ({ label })),
  K8.OPTIONS.dcs.map((label) => ({ label }))
)
const DROPDOWN_FIELDS = Object.assign({}, OPTION_FIELDS, {
  rxToneText: TONE_VALUES,
  txToneText: TONE_VALUES
})

/* ------------------------------ XLSX 写出 ------------------------------ */

function colName(index) {
  let n = index + 1
  let name = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    name = String.fromCharCode(65 + rem) + name
    n = Math.floor((n - 1) / 26)
  }
  return name
}

function xmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // Excel XML 不允许控制字符
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
}

function cellXml(ref, value, numeric) {
  if (numeric && value !== '' && value != null && Number.isFinite(Number(value))) {
    return `<c r="${ref}"><v>${Number(value)}</v></c>`
  }
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`
}

function buildSheetXml(rows, validations = '') {
  const body = rows.map((row, rowIndex) => {
    const cells = row.map((value, colIndex) => cellXml(
      colName(colIndex) + (rowIndex + 1), value, row.numeric && row.numeric[colIndex]
    ))
    return `<row r="${rowIndex + 1}">${cells.join('')}</row>`
  }).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="${NS}"><sheetData>${body}</sheetData>${validations}</worksheet>`
}

/** 把若干张表打包为 xlsx；第一张表始终用于信道数据，读取时只读第一张 */
function buildZip(sheets) {
  const overrides = sheets.map((_, i) =>
    `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  ).join('')
  const sheetTags = sheets.map((sheet, i) =>
    `<sheet name="${xmlEscape(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"` +
    `${sheet.hidden ? ' state="hidden"' : ''}/>`
  ).join('')
  const sheetRels = sheets.map((_, i) =>
    `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
  ).join('')

  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      overrides + '</Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>${sheetTags}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheetRels + '</Relationships>')
  }
  sheets.forEach((sheet, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(buildSheetXml(sheet.rows, sheet.validations || ''))
  })
  return zipSync(files, { level: 6 })
}

function headerRow(translate) {
  const header = FIELDS.map((field) => `${translate(field.label)} (${field.key})`)
  header.numeric = []
  return header
}

/** 枚举字段的可读值：名称 (原始值)；名称为数字时不重复显示括号 */
function displayCellValue(field, value, translate) {
  if (field.type === 'toneText' && (value === '' || value == null)) return translate('无')
  if (value === '' || value == null) return ''
  if (field.key === 'index') return (Number(value) || 0) + 1
  if (OPTION_FIELDS[field.key]) {
    const raw = Number(value)
    const item = OPTION_FIELDS[field.key].find((entry) => entry.raw === raw)
    if (!item) return String(value)
    const label = translate(item.label)
    return label === String(raw) ? label : `${label} (${raw})`
  }
  return value
}

function numericFlags() {
  return FIELDS.map((field) =>
    field.type !== 'text' && field.type !== 'toneText' && !OPTION_FIELDS[field.key]
  )
}

const OPTION_SHEET_NAME = '选项'
const DROPDOWN_LAST_ROW = 1001

/** 隐藏选项表 + 第一张表的 dataValidations：枚举与亚音字段各一列下拉值 */
function buildOptionSheet(translate) {
  const keys = Object.keys(DROPDOWN_FIELDS)
  const max = Math.max(...keys.map((key) => DROPDOWN_FIELDS[key].length))
  const header = keys.slice()
  header.numeric = []
  const rows = [header]
  for (let i = 0; i < max; i++) {
    const row = keys.map((key) => {
      const item = DROPDOWN_FIELDS[key][i]
      if (!item) return ''
      return item.raw == null ? translate(item.label) : displayCellValue({ key }, item.raw, translate)
    })
    row.numeric = []
    rows.push(row)
  }

  const validations = keys.map((key, col) => {
    const target = colName(FIELDS.findIndex((field) => field.key === key))
    const source = colName(col)
    // 每列下拉范围只覆盖本列实际选项数，避免引用到其他列补齐用的空行
    const count = DROPDOWN_FIELDS[key].length
    const formula = `'${OPTION_SHEET_NAME}'!$${source}$2:$${source}$${count + 1}`
    return `<dataValidation type="list" allowBlank="1" showInputMessage="1" ` +
      `showErrorMessage="1" errorStyle="stop" sqref="${target}2:${target}${DROPDOWN_LAST_ROW}">` +
      `<formula1>${xmlEscape(formula)}</formula1></dataValidation>`
  }).join('')
  return {
    rows,
    validations: `<dataValidations count="${keys.length}">${validations}</dataValidations>`
  }
}

/** 生成 xlsx 字节；translate 用于把中文列标签翻成当前界面语言 */
export function buildWorkbook(channels, options = {}) {
  const translate = typeof options.translate === 'function' ? options.translate : (s) => s
  const rows = [headerRow(translate)]

  ;(channels || []).forEach((ch) => {
    const row = FIELDS.map((field) => displayCellValue(field, ch[field.key], translate))
    row.numeric = numericFlags()
    rows.push(row)
  })

  const dropdown = buildOptionSheet(translate)
  return buildZip([
    { name: 'Channels', rows, validations: dropdown.validations },
    { name: OPTION_SHEET_NAME, rows: dropdown.rows, hidden: true }
  ])
}

/** 导入模板：信道表含一行示例，“说明”表列出每个字段的填写规则 */
export function buildTemplateWorkbook(options = {}) {
  const translate = typeof options.translate === 'function' ? options.translate : (s) => s
  const sample = FIELDS.map((field) => displayCellValue(field, TEMPLATE_SAMPLE[field.key], translate))
  sample.numeric = numericFlags()

  const notesHeader = ['字段名 (field)', '名称', '填写说明']
  notesHeader.numeric = []
  const valueNote = ['值格式', '下拉选择', '枚举与亚音字段提供下拉列表；频差方向由收发频率自动计算，不在表中。请从下拉项中选择，或填写「名称 (原始值)」。']
  valueNote.numeric = []
  const notesRows = FIELDS.map((field) => {
    const row = [field.key, translate(field.label), TEMPLATE_NOTES[field.key] || '整数，按设备取值；留空保持默认']
    row.numeric = []
    return row
  })

  const dropdown = buildOptionSheet(translate)
  return buildZip([
    { name: 'Channels', rows: [headerRow(translate), sample], validations: dropdown.validations },
    { name: '说明', rows: [notesHeader, valueNote, ...notesRows] },
    { name: OPTION_SHEET_NAME, rows: dropdown.rows, hidden: true }
  ])
}

function fileName() {
  const d = new Date()
  return 'channels-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) +
    '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()) + '.xlsx'
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 导出当前本地信道为 xlsx，返回下载文件名 */
export function exportChannelsExcel(channels, options = {}) {
  const bytes = buildWorkbook(channels, options)
  const name = options.fileName || fileName()
  downloadBlob(new Blob([bytes], { type: XLSX_TYPE }), name)
  return name
}

/** 下载导入模板，返回文件名 */
export function exportTemplateWorkbook(options = {}) {
  const bytes = buildTemplateWorkbook(options)
  const name = options.fileName || 'channels-template.xlsx'
  downloadBlob(new Blob([bytes], { type: XLSX_TYPE }), name)
  return name
}

/* ------------------------------ XLSX 读入 ------------------------------ */

function xmlDecode(value) {
  return String(value == null ? '' : value)
    .replace(/&#x([0-9A-Fa-f]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function textNodes(xml) {
  const out = []
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g
  let match
  while ((match = re.exec(xml))) out.push(xmlDecode(match[1]))
  return out.join('')
}

function colIndex(ref) {
  const match = /^([A-Z]+)/.exec(String(ref || '').toUpperCase())
  if (!match) return -1
  let n = 0
  for (const ch of match[1]) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** 解析工作簿第一张表，返回稀疏行数组（行内按列号索引） */
export function readWorkbook(bytes) {
  const files = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []))
  let sheetName = 'xl/worksheets/sheet1.xml'
  if (!files[sheetName]) {
    const rels = strFromU8(files['xl/_rels/workbook.xml.rels'] || new Uint8Array(0))
    const match = /Target="([^"]*worksheets\/[^"]+\.xml)"/.exec(rels)
    if (match) sheetName = 'xl/' + match[1].replace(/^\//, '').replace(/^xl\//, '')
  }
  const sheetBytes = files[sheetName]
  if (!sheetBytes) throw new Error('Excel 中没有可读取的工作表')

  let shared = []
  if (files['xl/sharedStrings.xml']) {
    const xml = strFromU8(files['xl/sharedStrings.xml'])
    shared = Array.from(xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g), (m) => textNodes(m[1]))
  }

  const xml = strFromU8(sheetBytes)
  const rows = []
  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g
  let rowMatch
  while ((rowMatch = rowRe.exec(xml))) {
    const numberMatch = /\br="(\d+)"/.exec(rowMatch[1])
    const rowNumber = numberMatch ? Number(numberMatch[1]) : rows.length + 1
    const cells = []
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
    let cellMatch
    while ((cellMatch = cellRe.exec(rowMatch[2]))) {
      const attrs = cellMatch[1]
      const body = cellMatch[2] || ''
      const refMatch = /\br="([A-Z]+\d+)"/i.exec(attrs)
      const column = colIndex(refMatch ? refMatch[1] : '')
      if (column < 0) continue
      const typeMatch = /\bt="([^"]+)"/.exec(attrs)
      const type = typeMatch ? typeMatch[1] : 'n'
      let value = ''
      if (type === 'inlineStr') {
        value = textNodes(body)
      } else {
        const valueMatch = /<v>([\s\S]*?)<\/v>/.exec(body)
        value = valueMatch ? xmlDecode(valueMatch[1]) : ''
        if (type === 's') value = shared[Number(value)] || ''
      }
      cells[column] = value
    }
    rows[rowNumber - 1] = cells
  }
  return rows
}

function headerKey(text) {
  const raw = String(text == null ? '' : text).trim()
  if (FIELD_BY_KEY.has(raw)) return raw
  const paren = /\(([A-Za-z][A-Za-z0-9]*)\)\s*$/.exec(raw)
  if (paren && FIELD_BY_KEY.has(paren[1])) return paren[1]
  const field = FIELDS.find((item) => item.label === raw)
  return field ? field.key : ''
}

function findHeader(rows) {
  const limit = Math.min(rows.length, 12)
  for (let i = 0; i < limit; i++) {
    const map = new Map()
    ;(rows[i] || []).forEach((value, column) => {
      const key = headerKey(value)
      if (key && !map.has(key)) map.set(key, column)
    })
    if (map.has('index') || map.has('name') || map.has('rx') || map.has('frequency')) return { row: i, map }
  }
  return null
}

function firstFree(used) {
  for (let i = 0; i < TOTAL; i++) if (!used.has(i)) return i
  return -1
}

function intValue(text, min, max, strict = false) {
  if (text === '' || text == null) return null
  const n = parseInt(String(text).trim(), 10)
  if (!isFinite(n) || (strict && (n < min || n > max))) return null
  return strict ? n : Math.max(min, Math.min(max, n))
}

function flagValue(text) {
  const s = String(text == null ? '' : text).trim().toLowerCase()
  if (!s) return null
  if (['true', 'yes', 'y', 'on', '是', '开', '启用'].includes(s)) return 1
  if (['false', 'no', 'n', 'off', '否', '关', '关闭'].includes(s)) return 0
  return null
}

function normalizeLabel(text) {
  return String(text == null ? '' : text).trim().replace(/\s+/g, '').toLowerCase()
}

/** 为每种枚举字段建立“中文/当前语言名称 → 原始值”的反查表 */
function buildAliases(translate) {
  const aliases = {}
  Object.keys(OPTION_FIELDS).forEach((key) => {
    const map = new Map()
    OPTION_FIELDS[key].forEach((item) => {
      ;[item.label, translate(item.label)].forEach((label) => {
        map.set(normalizeLabel(label), item.raw)
      })
    })
    aliases[key] = map
  })
  return aliases
}

/** 枚举字段解析：只认下拉值“名称 (原始值)”或可读名称，不再接受纯数字 */
function parseOptionValue(key, text, aliases) {
  const s = String(text == null ? '' : text).trim()
  if (!s) return null
  const paren = /\((\d+)\)\s*$/.exec(s)
  if (paren) return Number(paren[1])
  const hit = aliases[key] && aliases[key].get(normalizeLabel(s))
  return hit == null ? null : hit
}

function parseFreq(text) {
  return K8.freqToMhz(K8.mhzToRaw(text))
}

/** 把稀疏行数组还原为信道对象；显式序号按槽位覆盖，空序号填入空闲槽位 */
export function parseChannelRows(rows, options = {}) {
  const header = findHeader(rows || [])
  if (!header) throw new Error('不是有效的信道 Excel：找不到表头行')
  const translate = typeof options.translate === 'function' ? options.translate : (s) => s
  const aliases = buildAliases(translate)
  const noneLabels = new Set(['none', 'off', '关闭', '无', normalizeLabel(translate('无'))].map(normalizeLabel))

  const occupied = new Set((options.existing || [])
    .map((ch) => Number(ch.index))
    .filter((i) => Number.isInteger(i) && i >= 0 && i < TOTAL))
  const assigned = new Set()
  const channels = []
  let skipped = 0

  const get = (cells, key) => {
    const column = header.map.get(key)
    if (column == null) return ''
    const value = cells[column]
    return value == null ? '' : String(value).trim()
  }

  for (let r = header.row + 1; r < rows.length; r++) {
    const cells = rows[r] || []
    const indexText = get(cells, 'index')
    const rxText = get(cells, 'rx') || get(cells, 'frequency')
    const txText = get(cells, 'tx')
    const name = get(cells, 'name')
    if (!rxText && !txText && !indexText && !name) continue

    let index
    if (indexText) {
      const n = intValue(indexText, 1, TOTAL, true)
      // 1 为 Excel 中的第一个槽位，内部序号从 0 开始
      index = n == null ? -1 : n - 1
      if (index < 0 || assigned.has(index)) { skipped++; continue }
    } else {
      index = firstFree(new Set([...occupied, ...assigned]))
      if (index < 0) { skipped++; continue }
    }

    const rx = parseFreq(rxText || txText)
    if (!rx) { skipped++; continue }
    const tx = txText ? parseFreq(txText) : rx
    const ch = K8.decodeChannel(new Uint8Array(K8.TABLES.channel.size), index)
    // 空白记录解出的 scanlist=0 表示“扫描列表 1”，导入默认应为“无”
    ch.scanlist = 0xFF
    ch.rx = rx
    ch.tx = tx || rx
    ch.name = name || rx
    // 频差方向不暴露给用户，始终按收发频率计算，旧文件中的同名列会被忽略
    const rxNum = parseFloat(ch.rx)
    const txNum = parseFloat(ch.tx)
    ch.freqDir = txNum > rxNum ? 1 : (txNum < rxNum ? 2 : 0)

    FIELDS.forEach((field) => {
      if (['index', 'name', 'rx', 'tx', 'rxToneText', 'txToneText'].includes(field.key)) return
      const value = get(cells, field.key)
      if (!value) return
      if (OPTION_FIELDS[field.key]) {
        let raw = parseOptionValue(field.key, value, aliases)
        if (raw == null && field.type === 'flag') raw = flagValue(value)
        if (raw != null) ch[field.key] = Math.max(0, Math.min(0xFF, raw))
        return
      }
      const n = intValue(value, 0, field.key === 'rxTone' || field.key === 'txTone' ? 0xFFFFFFFF : 0xFF)
      if (n != null) ch[field.key] = n
    })

    ;['rx', 'tx'].forEach((side) => {
      const text = get(cells, side + 'ToneText')
      if (!text) return
      if (noneLabels.has(normalizeLabel(text))) {
        ch[side + 'ToneType'] = 0
        ch[side + 'Tone'] = 0
        return
      }
      // 下拉值自带类型信息：模拟亚音值走 CTCSS，数字亚音值走 DCS（保留反向数字）
      if (K8.OPTIONS.ctcss.includes(text)) ch[side + 'ToneType'] = 1
      else if (K8.OPTIONS.dcs.includes(text)) {
        ch[side + 'ToneType'] = ch[side + 'ToneType'] === 3 ? 3 : 2
      }
      ch[side + 'Tone'] = K8.encodeTone(ch[side + 'ToneType'], text)
    })

    channels.push(K8.decorateChannel(ch))
    assigned.add(index)
  }
  return { channels, skipped }
}

export async function importChannelsExcel(file, options = {}) {
  let bytes
  try {
    const buffer = file && typeof file.arrayBuffer === 'function' ? await file.arrayBuffer() : file
    bytes = new Uint8Array(buffer)
  } catch (err) {
    throw new Error('读取 Excel 文件失败：' + err.message)
  }
  if (!bytes.length) throw new Error('Excel 文件为空')
  const rows = readWorkbook(bytes)
  return parseChannelRows(rows, options)
}

/** 按导入后的信道重建 64B 原始记录与频段标志，供写入设备使用 */
export function buildChannelRaw(channels) {
  const size = K8.TABLES.channel.size
  const records = new Uint8Array(TOTAL * size).fill(0xFF)
  const flags = new Uint8Array(K8.TABLES.flag.count).fill(0xFF)
  ;(channels || []).forEach((ch) => {
    const index = Number(ch.index)
    if (!Number.isInteger(index) || index < 0 || index >= TOTAL) return
    records.set(K8.encodeChannel(ch), index * size)
    flags[index] = K8.flagForFreq(ch.rx)
  })
  return { records, flags }
}

export { FIELDS as EXCEL_FIELDS }
export default {
  buildWorkbook, buildTemplateWorkbook, exportChannelsExcel, exportTemplateWorkbook,
  readWorkbook, parseChannelRows, importChannelsExcel, buildChannelRaw
}
