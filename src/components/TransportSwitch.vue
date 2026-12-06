<script setup>
import { computed } from 'vue'
import { useAppStore } from '../stores'

const store = useAppStore()
const modes = [
  { value: 'ble', label: '蓝牙 BLE' },
  { value: 'serial', label: 'USB 串口' }
]
const mock = computed(() => new URLSearchParams(window.location.search).get('mock') === '1')
</script>

<template>
  <div class="row">
    <span class="muted">连接方式</span>
    <t-button
      v-for="item in modes"
      :key="item.value"
      size="small"
      :theme="store.mode === item.value ? 'primary' : 'default'"
      :variant="store.mode === item.value ? 'base' : 'outline'"
      @click="store.setMode(item.value)"
    >{{ item.label }}</t-button>
    <t-tag v-if="mock" theme="warning" variant="light">模拟设备</t-tag>
    <span class="muted">每次设备操作都会重新选择设备</span>
  </div>
</template>
