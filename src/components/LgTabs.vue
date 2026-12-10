<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps({
  /** [{ key, label }] */
  items: { type: Array, default: () => [] },
  modelValue: { type: [String, Number], default: '' }
})
const emit = defineEmits(['update:modelValue'])

const listEl = ref(null)
const lensEl = ref(null)
const lensStyle = ref({})
/** 首帧定位完成前为 false,透镜不加过渡,避免进入页面时从原点飞入 */
const ready = ref(false)
let observer = null
let geometry = null

const activeIndex = computed(() => props.items.findIndex((item) => item.key === props.modelValue))

/* 弹簧过冲按整段位移计算,跨多个按钮时可能超过半个按钮宽;这里按距离动态收窄 y1 */
const SPRING_Y1_MAX = 1.56
const SPRING_X1 = 0.34
const SPRING_X2 = 0.64

/** cubic-bezier(x1, y1, x2, 1) 的最大过冲比例,可解析为 4u³/(1+3u)², u = y1 - 1 */
function overshootFor(y1) {
  const u = y1 - 1
  return (4 * u ** 3) / ((1 + 3 * u) ** 2)
}
const NATURAL_OVERSHOOT = overshootFor(SPRING_Y1_MAX)

function y1ForOvershoot(ratio) {
  if (ratio <= 0) return 1
  if (ratio >= NATURAL_OVERSHOOT) return SPRING_Y1_MAX
  let lo = 1
  let hi = SPRING_Y1_MAX
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2
    if (overshootFor(mid) < ratio) lo = mid
    else hi = mid
  }
  // 取下界,避免四舍五入后过冲略微超过上限
  return lo
}

/** 过冲上限取按钮 1/4 宽(横向)或 1/4 高(换行/尺寸变化),反推不超过该上限的弹簧曲线 */
function cappedTiming(from, to) {
  const ratios = []
  const add = (delta, cap) => {
    const distance = Math.abs(delta)
    if (distance > 0.01) ratios.push(cap / distance)
  }
  add(to.x - from.x, Math.min(from.width, to.width) / 4)
  add(to.y - from.y, Math.min(from.height, to.height) / 4)
  add(to.width - from.width, to.width / 4)
  add(to.height - from.height, to.height / 4)
  const ratio = Math.min(NATURAL_OVERSHOOT, ...(ratios.length ? ratios : [NATURAL_OVERSHOOT]))
  const y1 = y1ForOvershoot(ratio)
  return `cubic-bezier(${SPRING_X1}, ${y1}, ${SPRING_X2}, 1)`
}

/** 透镜按激活项实测几何定位；物理坐标在 RTL 下同样成立，换行时支持跨行移动 */
function measure() {
  const list = listEl.value
  if (!list) return
  const tab = list.querySelector('.lg-tabs__tab.active')
  if (!tab) {
    lensStyle.value = { opacity: '0' }
    return
  }
  const listRect = list.getBoundingClientRect()
  const tabRect = tab.getBoundingClientRect()
  const next = {
    x: tabRect.left - listRect.left,
    y: tabRect.top - listRect.top,
    width: tabRect.width,
    height: tabRect.height
  }
  if (lensEl.value) lensEl.value.style.transitionTimingFunction = geometry ? cappedTiming(geometry, next) : ''
  geometry = next
  lensStyle.value = {
    opacity: '1',
    width: `${next.width}px`,
    height: `${next.height}px`,
    transform: `translate(${next.x}px, ${next.y}px)`
  }
}

watch(() => [props.modelValue, props.items], () => nextTick(measure))

onMounted(() => {
  measure()
  observer = new ResizeObserver(measure)
  observer.observe(listEl.value)
  document.fonts?.ready?.then(measure)
  // 连续两帧后再启用过渡,确保首帧以最终位置直接绘制
  requestAnimationFrame(() => requestAnimationFrame(() => { ready.value = true }))
})

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div ref="listEl" class="lg-tabs" :class="{ 'lg-tabs--ready': ready }" role="tablist">
    <span ref="lensEl" class="lg-tabs__lens" aria-hidden="true" :style="lensStyle"></span>
    <button
      v-for="item in items"
      :key="item.key"
      class="lg-tabs__tab"
      role="tab"
      :class="{ active: item.key === modelValue }"
      :aria-selected="item.key === modelValue"
      @click="emit('update:modelValue', item.key)"
    ><span class="lg-tabs__label">{{ item.label }}</span></button>
  </div>
</template>
