<script setup>
import { useAppStore } from '../stores'
const store = useAppStore()
</script>

<template>
  <div v-if="store.operation.active" class="operation-bar">
    <span class="dot"></span>
    <strong>{{ store.operation.label }}</strong>
    <div class="track"><div class="fill" :style="{ width: store.operation.progress + '%' }"></div></div>
    <span class="percent">{{ store.operation.progress }}%</span>
  </div>
</template>
