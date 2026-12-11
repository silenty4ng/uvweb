<script setup>
import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '../stores'
import advanced from '../core/advanced.js'

const { t } = useI18n()
const store = useAppStore()
const body = ref(null)

function clear() {
  const result = advanced.recordClearTap()
  store.clearLogs()
  if (result === 'unlock') MessagePlugin.success(t('log.unlock'))
  else if (result === 'lock') MessagePlugin.info(t('log.relock'))
}

async function copy() {
  const text = store.logs.map((item) => `${item.time} [${item.level}] ${item.message}`).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    MessagePlugin.success(t('log.copied'))
  } catch (e) {
    MessagePlugin.error(t('common.copyFail') + e.message)
  }
}

defineExpose({ scrollToBottom: async () => { await nextTick(); if (body.value) body.value.scrollTop = body.value.scrollHeight } })
</script>

<template>
  <t-card :title="$t('log.title')" class="log-card">
    <template #actions>
      <t-space size="small">
        <t-button size="small" variant="text" @click="copy">{{ $t('log.copy') }}</t-button>
        <t-button size="small" variant="text" theme="danger" @click="clear">{{ $t('log.clear') }}</t-button>
      </t-space>
    </template>
    <div ref="body" class="log-body mono" :class="{ empty: !store.logs.length }">
      <div v-if="!store.logs.length" class="muted">{{ $t('log.empty') }}</div>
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
  background: var(--uv-board);
  border-radius: 12px;
  color: var(--uv-board-ink);
  box-shadow: inset 0 2px 6px rgba(0, 0, 0, .12);
  font-size: 12px; line-height: 1.75;
}
.log-line { display: flex; gap: 8px; padding: 1px 0; }
.log-body.empty { display: flex; align-items: center; justify-content: center; color: var(--uv-board-muted); }
.log-time { color: var(--uv-board-muted); flex: none; font-variant-numeric: tabular-nums; }
.log-level { width: 48px; flex: none; font-size: 10.5px; letter-spacing: .04em; color: var(--uv-board-muted); }
.log-line.error .log-level,
.log-line.error span:last-child { color: var(--uv-board-error); }
.log-line.warn .log-level,
.log-line.warn span:last-child { color: var(--uv-board-warn); }
.log-line.ok .log-level,
.log-line.ok span:last-child { color: var(--uv-board-ok); }
</style>
