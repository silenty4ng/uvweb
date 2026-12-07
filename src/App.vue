<script setup>
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { MoonIcon, SunnyIcon } from 'tdesign-icons-vue-next'
import OperationStatusBar from './components/OperationStatusBar.vue'
import ProgressOverlay from './components/ProgressOverlay.vue'
import { useThemeStore } from './stores/theme'

const route = useRoute()
const router = useRouter()
const asideOpen = ref(false)
const theme = useThemeStore()

const groups = [
  {
    title: '设备',
    items: [
      { path: '/', label: '设备与备份' },
      { path: '/firmware', label: '固件升级' },
      { path: '/firmware/gb18030', label: '中文增强固件' }
    ]
  },
  {
    title: '写频',
    items: [
      { path: '/channels', label: '信道' },
      { path: '/fm', label: '收音机' }
    ]
  },
  {
    title: '扩展',
    items: [
      { path: '/settings', label: '设置' },
      { path: '/message', label: 'APRS 消息' },
      { path: '/location', label: '定位同步' },
      { path: '/share', label: '分享码' }
    ]
  }
]

const current = computed(() => route.meta.menu || route.path)
function navigate(value) { router.push(value) }
</script>

<template>
  <t-layout class="app-shell">
    <t-aside class="app-aside">
      <div class="brand">
        <span class="brand-mark">UV</span>
        <div>
          <strong>UVWEB</strong>
          <small>UV-K10 Pro Web CPS</small>
        </div>
      </div>
      <t-menu :value="current" width="100%" theme="light" @change="navigate">
        <t-menu-group v-for="group in groups" :key="group.title" :title="group.title">
          <t-menu-item v-for="item in group.items" :key="item.path" :value="item.path">
            {{ item.label }}
          </t-menu-item>
        </t-menu-group>
      </t-menu>
      <div class="aside-foot">
        <a href="//www.vicicode.com" target="_blank">作者：BD8DFN</a>
      </div>
    </t-aside>
    <t-layout class="app-main">
      <t-header class="app-header">
        <t-button class="nav-toggle" size="small" variant="text" theme="default" @click="asideOpen = true">
          <span class="nav-icon"></span>
        </t-button>
        <span class="page-title"><template v-if="route.meta.parentPath"><a class="crumb-link" @click="router.push(route.meta.parentPath)">{{ route.meta.parentLabel }}</a><span class="crumb-sep">/</span></template>{{ route.meta.title || '设备与备份' }}</span>
        <t-tooltip content="切换亮 / 暗模式">
          <t-button class="theme-toggle" size="small" variant="text" theme="default" @click="theme.toggle()">
            <template #icon>
              <SunnyIcon v-if="theme.isDark" />
              <MoonIcon v-else />
            </template>
          </t-button>
        </t-tooltip>
      </t-header>
      <t-content class="app-content">
        <OperationStatusBar />
        <router-view />
      </t-content>
    </t-layout>
    <ProgressOverlay />
  </t-layout>

  <t-drawer
    v-model:visible="asideOpen"
    :closeOnOverlayClick="true"
    :closeOnEscKeydown="true"
    placement="left"
    size="280px"
    header="导航"
    :footer="false"
    class="theme-drawer"
    @close="asideOpen = false"
  >
    <t-menu :value="current" width="100%" theme="light" @change="navigate">
      <t-menu-group v-for="group in groups" :key="group.title" :title="group.title">
        <t-menu-item v-for="item in group.items" :key="item.path" :value="item.path">
          {{ item.label }}
        </t-menu-item>
      </t-menu-group>
    </t-menu>
    <div class="drawer-foot">
      <t-button variant="text" theme="default" @click="theme.toggle()">
        <template #icon>
          <SunnyIcon v-if="theme.isDark" />
          <MoonIcon v-else />
        </template>
        {{ theme.isDark ? '切换为亮色模式' : '切换为暗色模式' }}
      </t-button>
    </div>
  </t-drawer>
</template>
