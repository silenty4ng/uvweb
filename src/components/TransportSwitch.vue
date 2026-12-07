<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '../stores'

const { t } = useI18n()
const store = useAppStore()
const modes = computed(() => [
  { value: 'ble', label: t('transport.ble') },
  { value: 'serial', label: t('transport.serial') }
])
const mock = computed(() => new URLSearchParams(window.location.search).get('mock') === '1')
</script>

<template>
  <div class="row">
    <span class="muted">{{ $t('transport.label') }}</span>
    <t-button
      v-for="item in modes"
      :key="item.value"
      size="small"
      :theme="store.mode === item.value ? 'primary' : 'default'"
      :variant="store.mode === item.value ? 'base' : 'outline'"
      @click="store.setMode(item.value)"
    >{{ item.label }}</t-button>
    <t-tag v-if="mock" theme="warning" variant="light">{{ $t('transport.mock') }}</t-tag>
    <span class="muted">{{ $t('transport.repick') }}</span>
  </div>
</template>
