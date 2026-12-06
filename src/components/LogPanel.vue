<script setup>
import { nextTick, ref } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { useAppStore } from '../stores'
import advanced from '../core/advanced.js'

const store = useAppStore()
const body = ref(null)

function clear() {
  const result = advanced.recordClearTap()
  store.clearLogs()
  if (result === 'unlock') MessagePlugin.success('高级设置项已解锁')
  else if (result === 'lock') MessagePlugin.info('高级设置项已重新隐藏')
}

async function copy() {
  const text = store.logs.map((item) => `${item.time} [${item.level}] ${item.message}`).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    MessagePlugin.success('日志已复制')
  } catch (e) {
    MessagePlugin.error('复制失败：' + e.message)
  }
}

defineExpose({ scrollToBottom: async () => { await nextTick(); if (body.value) body.value.scrollTop = body.value.scrollHeight } })
</script>

<template>
  <t-card title="通信日志" class="log-card">
    <template #actions>
      <t-space size="small">
        <t-button size="small" variant="text" @click="copy">复制</t-button>
        <t-button size="small" variant="text" theme="danger" @click="clear">清空</t-button>
      </t-space>
    </template>
    <div ref="body" class="log-body mono" :class="{ empty: !store.logs.length }">
      <div v-if="!store.logs.length" class="muted">暂无日志</div>
      <div v-for="(item, index) in store.logs" :key="index" class="log-line" :class="item.level">
        <span class="log-time">{{ item.time }}</span>
        <span class="log-level">{{ item.level }}</span>
        <span>{{ item.message }}</span>
      </div>
    </div>
  </t-card>
</template>

<style scoped>
.log-card { height: 100%; }
.log-body {
  height: 360px; overflow: auto;
  padding: 12px 14px;
  background: #0b1220;
  border-radius: 10px;
  color: #cbd5e1;
  font-size: 12px; line-height: 1.75;
}
.log-line { display: flex; gap: 8px; padding: 1px 0; }
.log-body.empty { display: flex; align-items: center; justify-content: center; color: #64748b; }
.log-time { color: #64748b; flex: none; font-variant-numeric: tabular-nums; }
.log-level { width: 48px; flex: none; font-size: 10.5px; letter-spacing: .04em; color: #94a3b8; }
.log-line.error .log-level { color: #f87171; }
.log-line.error span:last-child { color: #fca5a5; }
.log-line.warn .log-level { color: #fbbf24; }
.log-line.warn span:last-child { color: #fcd34d; }
.log-line.ok .log-level { color: #34d399; }
.log-line.ok span:last-child { color: #a7f3d0; }
</style>
