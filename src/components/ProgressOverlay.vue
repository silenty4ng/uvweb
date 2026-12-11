<script setup>
import { useAppStore } from '../stores'
import { tl } from '../i18n'
const store = useAppStore()
</script>

<template>
  <div v-if="store.operation.active" class="overlay">
    <div class="panel">
      <strong>{{ tl(store.operation.label) }}</strong>
      <div class="track"><div class="fill" :style="{ width: store.operation.progress + '%' }"></div></div>
      <span class="muted">{{ $t('status.overlay') }}</span>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed; inset: 0; z-index: 100;
  display: grid; place-items: center;
  background: rgba(27, 40, 34, .45);
  backdrop-filter: blur(3px);
}
.panel {
  width: 344px;
  padding: 24px;
  background: var(--uv-paper);
  border-radius: 20px;
  border: 1.5px solid var(--uv-line);
  box-shadow: var(--uv-shadow-pop);
  display: grid; gap: 14px; text-align: center;
}
.panel strong { font-size: 14.5px; font-weight: 800; letter-spacing: -.01em; color: var(--uv-ink); }
.track { height: 7px; border-radius: 99px; background: var(--uv-paper-sunk); overflow: hidden; }
.fill {
  height: 100%; border-radius: 99px;
  background: linear-gradient(90deg, #8cc47c, #5b9553);
  transition: width .2s ease;
}
</style>
