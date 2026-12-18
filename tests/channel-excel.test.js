import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import K8 from '../src/core/layout.js'
import {
  buildWorkbook, buildTemplateWorkbook, readWorkbook, parseChannelRows,
  importChannelsExcel, buildChannelRaw
} from '../src/core/channel-excel.js'

function sampleChannels() {
  const patch = {
    index: 7,
    rx: '145.500',
    tx: '145.500',
    name: '中继台',
    power: 1,
    bandwidth: 0,
    step: 4,
    squelch: 3,
    rxToneType: 1,
    rxTone: K8.encodeTone(1, '88.5'),
    txToneType: 2,
    txTone: K8.encodeTone(2, '023'),
    scanlist: 2,
    aprsSwitch: 1,
    busy: 1
  }
  return [K8.decorateChannel(K8.decodeChannel(K8.encodeChannel(patch), 7))]
}

function fakeFile(bytes) {
  return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
}

describe('信道 Excel 导出导入', () => {
  it('导出的 xlsx 可完成字段往返，包含中文名称与亚音', async () => {
    const bytes = buildWorkbook(sampleChannels())
    const rows = readWorkbook(bytes)
    assert.equal(rows.length, 2)
    assert.ok(String(rows[0][0]).includes('(index)'))
    assert.ok(String(rows[0][1]).includes('(name)'))

    const result = await importChannelsExcel(fakeFile(bytes))
    assert.equal(result.channels.length, 1)
    assert.equal(result.skipped, 0)
    const ch = result.channels[0]
    assert.equal(ch.index, 7)
    assert.equal(ch.name, '中继台')
    assert.equal(ch.rx, '145.5')
    assert.equal(ch.tx, '145.5')
    assert.equal(ch.power, 1)
    assert.equal(ch.rxToneText, '88.5')
    assert.equal(ch.txToneText, '023')
    assert.equal(ch.scanlist, 2)
    assert.equal(ch.aprsSwitch, 1)
    assert.equal(ch.busy, 1)
  })

  it('跨语言表头（保留字段名）与共享字符串均可导入', async () => {
    // 模拟 Excel 重新保存：表头改为其他语言，字符串放入 sharedStrings
    const shared = ['No. (index)', 'Channel Name (name)', 'Repeater']
    const sheet = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c>' +
      '<c r="C1" t="inlineStr"><is><t>(rx)</t></is></c></row>' +
      '<row r="2"><c r="A2"><v>3</v></c><c r="B2" t="s"><v>2</v></c>' +
      '<c r="C2" t="inlineStr"><is><t>430.125</t></is></c></row>' +
      '</sheetData></worksheet>'
    const sharedXml = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3">' +
      shared.map((s) => `<si><t>${s}</t></si>`).join('') + '</sst>'
    const xlsx = zipSync({
      'xl/sharedStrings.xml': strToU8(sharedXml),
      'xl/worksheets/sheet1.xml': strToU8(sheet)
    }, { level: 6 })

    const result = await importChannelsExcel(fakeFile(xlsx))
    assert.equal(result.channels.length, 1)
    assert.equal(result.channels[0].name, 'Repeater')
    assert.equal(result.channels[0].rx, '430.125')
  })

  it('空序号填入空闲槽位，非法与重复槽位被跳过', async () => {
    const rows = [
      ['(name)', '(rx)', '(tx)', '(index)'],
      ['A', '145.500', '145.500', ''],
      ['B', '146.500', '', '0'],
      ['C', '147.500', '', '1'],
      ['C2', '147.600', '', '1'],
      ['D', '148.500', '', ''],
      ['', '', '', '']
    ]
    const result = parseChannelRows(rows, { existing: [{ index: 0 }] })
    assert.equal(result.channels.length, 3)
    assert.equal(result.skipped, 2)
    assert.deepEqual(result.channels.map((ch) => ch.index), [1, 0, 2])
    assert.equal(result.channels[0].name, 'A')
    assert.equal(result.channels[2].name, 'D')
  })

  it('导入后重建的记录与标志可被解码', async () => {
    const { channels } = await importChannelsExcel(fakeFile(buildWorkbook(sampleChannels())))
    const { records, flags } = buildChannelRaw(channels)
    assert.equal(records.length, K8.TABLES.channel.count * 64)
    assert.equal(flags[7], K8.flagForFreq('145.5'))
    const decoded = K8.decodeChannel(records.slice(7 * 64, 8 * 64), 7)
    assert.equal(decoded.name, '中继台')
    assert.equal(decoded.txToneText, '023')
  })

  it('模板含信道示例行与字段说明表，且本身可直接导入', async () => {
    const bytes = buildTemplateWorkbook()
    const files = unzipSync(bytes)
    assert.ok(files['xl/worksheets/sheet2.xml'])
    const notes = strFromU8(files['xl/worksheets/sheet2.xml'])
    assert.ok(notes.includes('index'))
    assert.ok(notes.includes('填写说明'))
    assert.ok(notes.includes('值格式'))
    assert.ok(!notes.includes('freqDir'))

    const rows = readWorkbook(bytes)
    assert.equal(rows.length, 2)
    assert.ok(String(rows[0][0]).includes('(index)'))
    assert.equal(String(rows[1][0]), '1')

    const { channels, skipped } = await importChannelsExcel(fakeFile(bytes))
    assert.equal(skipped, 0)
    assert.equal(channels.length, 1)
    assert.equal(channels[0].index, 0)
    assert.equal(channels[0].name, '示例-请替换')
    assert.equal(channels[0].rx, '145.5')
  })

  it('模板表头本地化后仍可导入', async () => {
    const bytes = buildTemplateWorkbook({ translate: (s) => '[' + s + ']' })
    const { channels } = await importChannelsExcel(fakeFile(bytes))
    assert.equal(channels.length, 1)
    assert.equal(channels[0].tx, '145.5')
  })

  it('枚举值导出为可读名称并保留原始值', () => {
    const rows = readWorkbook(buildWorkbook(sampleChannels()))
    const header = rows[0]
    const data = rows[1]
    const value = (key) => String(data[header.findIndex((h) => String(h).endsWith(`(${key})`))])
    assert.equal(value('power'), '高功率 (1)')
    assert.equal(value('step'), '5K (4)')
    assert.equal(value('txToneType'), '数字亚音 (2)')
    assert.equal(value('scanlist'), '列表 3 (2)')
    assert.equal(value('aprsSwitch'), '打开 (1)')
  })

  it('导出与模板均包含隐藏选项表和下拉校验', () => {
    const cases = [
      { bytes: buildWorkbook(sampleChannels()), optionSheet: 'xl/worksheets/sheet2.xml' },
      { bytes: buildTemplateWorkbook(), optionSheet: 'xl/worksheets/sheet3.xml' }
    ]
    cases.forEach(({ bytes, optionSheet }) => {
      const files = unzipSync(bytes)
      const workbook = strFromU8(files['xl/workbook.xml'])
      assert.ok(workbook.includes('state="hidden"'))
      const sheet = strFromU8(files['xl/worksheets/sheet1.xml'])
      assert.ok(sheet.includes('<dataValidations count="19">'))
      assert.ok(sheet.includes('type="list"'))
      assert.ok(sheet.includes('sqref="I2:I1001"'))
      assert.ok(sheet.includes('sqref="F2:F1001"'))
      // 下拉范围按各列实际选项数生成，不引用补齐空行（功率 3 项、亚音 159 项）
      assert.ok(sheet.includes('&apos;选项&apos;!$C$2:$C$4'))
      assert.ok(sheet.includes('&apos;选项&apos;!$R$2:$R$160'))
      assert.ok(sheet.includes('&apos;选项&apos;!$D$2:$D$3'))
      const options = strFromU8(files[optionSheet])
      assert.ok(options.includes('高功率 (1)'))
      assert.ok(options.includes('无 (255)'))
      assert.ok(options.includes('88.5'))
      assert.ok(options.includes('023'))
    })
  })

  it('导入支持下拉值与可读名称，纯数字不再作为枚举值', () => {
    const rows = [
      ['(index)', '(name)', '(rx)', '(tx)', '(power)', '(bandwidth)', '(txToneType)', '(txToneText)', '(scanlist)', '(busy)', '(freqDir)'],
      ['1', '文字导入', '145.500', '145.500', '高功率', '12.5KHz', '模拟亚音', '88.5', '列表 2', '是', '减(-) (2)'],
      ['2', '下拉导入', '146.500', '146.700', '超高功率 (2)', '25KHz (0)', '数字亚音 (2)', '023', '无 (255)', '关闭 (0)', '无 (0)'],
      ['3', '纯数字', '147.500', '147.300', '2', '0', '2', '023', '255', '0', '加(+) (1)']
    ]
    const { channels, skipped } = parseChannelRows(rows)
    assert.equal(skipped, 0)
    assert.equal(channels.length, 3)
    const [a, b, c] = channels
    assert.equal(a.power, 1)
    assert.equal(a.bandwidth, 1)
    assert.equal(a.txToneType, 1)
    assert.equal(a.txToneText, '88.5')
    assert.equal(a.scanlist, 1)
    assert.equal(a.busy, 1)
    assert.equal(b.power, 2)
    assert.equal(b.bandwidth, 0)
    assert.equal(b.txToneType, 2)
    assert.equal(b.txToneText, '023')
    assert.equal(b.scanlist, 0xFF)
    assert.equal(b.busy, 0)
    // 纯数字行仍会导入信道，但枚举字段保持默认值
    assert.equal(c.power, 0)
    assert.equal(c.scanlist, 0xFF)
    assert.equal(c.busy, 0)
    // 频差方向始终按 rx/tx 自动计算，同名旧列被忽略
    assert.equal(a.freqDir, 0)
    assert.equal(b.freqDir, 1)
    assert.equal(c.freqDir, 2)
  })

  it('亚音下拉值自动判断类型', () => {
    const rows = [
      ['(index)', '(name)', '(rx)', '(rxToneText)', '(txToneText)'],
      ['1', 'A', '145.500', '88.5', '023'],
      ['2', 'B', '146.500', '无', '无']
    ]
    const { channels } = parseChannelRows(rows)
    assert.equal(channels[0].rxToneType, 1)
    assert.equal(channels[0].rxToneText, '88.5')
    assert.equal(channels[0].txToneType, 2)
    assert.equal(channels[0].txToneText, '023')
    assert.equal(channels[1].rxToneType, 0)
    assert.equal(channels[1].rxToneText, '')
    assert.equal(channels[1].txToneType, 0)
  })

  it('本地化枚举名称也可导入', () => {
    const translate = (s) => ({ 高功率: 'HIGH', 打开: 'ON', 模拟亚音: 'CTCSS' }[s] || s)
    const rows = [
      ['(index)', '(name)', '(rx)', '(power)', '(busy)', '(rxToneType)'],
      ['1', '本地化', '145.500', 'HIGH', 'ON', 'CTCSS']
    ]
    const { channels } = parseChannelRows(rows, { translate })
    assert.equal(channels[0].power, 1)
    assert.equal(channels[0].busy, 1)
    assert.equal(channels[0].rxToneType, 1)
  })

  it('拒绝没有表头的文件', () => {
    assert.throws(() => parseChannelRows([['a', 'b'], ['1', '2']]), /表头/)
  })
})
