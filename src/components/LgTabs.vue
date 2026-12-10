<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps({
  /** [{ key, label }] */
  items: { type: Array, default: () => [] },
  modelValue: { type: [String, Number], default: '' }
})
const emit = defineEmits(['update:modelValue'])

const listEl = ref(null)
const lensStyle = ref({})
/** 首帧定位完成前为 false,透镜不加过渡,避免进入页面时从原点飞入 */
const ready = ref(false)
let observer = null

const activeIndex = computed(() => props.items.findIndex((item) => item.key === props.modelValue))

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
  lensStyle.value = {
    opacity: '1',
    width: `${tabRect.width}px`,
    height: `${tabRect.height}px`,
    transform: `translate(${tabRect.left - listRect.left}px, ${tabRect.top - listRect.top}px)`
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
    <span class="lg-tabs__lens" aria-hidden="true" :style="lensStyle"></span>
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
