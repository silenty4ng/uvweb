<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '../stores'
import LgTabs from './LgTabs.vue'

const { t } = useI18n()
const store = useAppStore()
const modes = computed(() => [
  { key: 'ble', label: t('transport.ble') },
  { key: 'serial', label: t('transport.serial') }
])
const mock = computed(() => new URLSearchParams(window.location.search).get('mock') === '1')
</script>

<template>
  <div class="row">
    <span class="muted">{{ $t('transport.label') }}</span>
    <LgTabs :items="modes" :model-value="store.mode" @update:model-value="store.setMode" />
    <t-tag v-if="mock" theme="warning" variant="light">{{ $t('transport.mock') }}</t-tag>
    <span class="muted">{{ $t('transport.repick') }}</span>
  </div>
</template>
