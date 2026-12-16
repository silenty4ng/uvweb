/**
 * 信道与收音机频道自动排序。
 *
 * 排序只重排本地缓存中的槽位顺序，需点击“写入设备”才会下发手台。
 * 信道排序返回保持原 index 的浅拷贝列表，由调用方统一重建 64B 记录与标志表；
 * 收音机排序直接在原始块内搬移 8B 槽位，保留 VFO 槽与组配置头。
 */
import K8 from './layout.js'

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

function num(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/**
 * 按字段排序信道，返回新数组（不改入参，原 index 保持不变）。
 * key: name | rx | tx | power | index；desc 为 true 时降序。
 * 值相同的项按原槽位序号排列，保证排序结果稳定。
 */
export function sortChannels(channels, key, desc = false) {
  const list = (channels || []).slice()
  list.sort((a, b) => {
    let cmp = 0
    if (key === 'name') {
      cmp = collator.compare(String((a && a.name) || ''), String((b && b.name) || ''))
    } else if (key === 'rx' || key === 'tx' || key === 'power') {
      cmp = num(a && a[key]) - num(b && b[key])
    } else {
      cmp = Number(a && a.index) - Number(b && b.index)
    }
    if (cmp === 0) return Number(a && a.index) - Number(b && b.index)
    return desc ? -cmp : cmp
  })
  return list
}

/**
 * 在收音机原始块内重排某组的频道槽位，返回新的 Uint8Array。
 * 槽 0 是 VFO 频率，始终留在原位；按 freq/demode 排序时空槽排到末尾，
 * 按 index 排序则完全还原槽位顺序。每个槽的 8B（频率/解调/BFO）整体
 * 搬移，组配置头与其他频段的数据不受影响。
 * key: freq | demode | index；desc 为 true 时降序。
 */
export function sortFmSlots(raw, group, key, desc = false) {
  const b = raw instanceof Uint8Array ? raw : new Uint8Array(raw || [])
  const g = K8.fmGroup(group)
  const out = new Uint8Array(b)
  const slots = K8.decodeFmSlots(b, g).slice(1)
  slots.sort((a, c) => {
    if (key !== 'index' && a.empty !== c.empty) return a.empty ? 1 : -1
    if (a.empty) return a.index - c.index
    let cmp = 0
    if (key === 'freq') cmp = num(a.freq) - num(c.freq)
    else if (key === 'demode') cmp = num(a.demode) - num(c.demode)
    else cmp = a.index - c.index
    if (cmp === 0) return a.index - c.index
    return desc ? -cmp : cmp
  })
  slots.forEach((slot, i) => {
    const dst = K8.fmSlotOffset(g, i + 1)
    if (dst + K8.FM_PAGE.slot > out.length) return
    const src = K8.fmSlotOffset(g, slot.index)
    const block = src + K8.FM_PAGE.slot <= b.length
      ? b.slice(src, src + K8.FM_PAGE.slot)
      : new Uint8Array(K8.FM_PAGE.slot)
    out.set(block, dst)
  })
  return out
}
