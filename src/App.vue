<script setup>
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { MoonIcon, SunnyIcon } from 'tdesign-icons-vue-next'
import OperationStatusBar from './components/OperationStatusBar.vue'
import ProgressOverlay from './components/ProgressOverlay.vue'
import { useThemeStore } from './stores/theme'
import { locale as currentLocale, setLocale, LOCALES, tdesignLocale } from './i18n'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const asideOpen = ref(false)
const theme = useThemeStore()

const groups = computed(() => [
  {
    title: t('app.navGroupDevice'),
    items: [
      { path: '/', label: t('app.navDeviceBackup') },
      { path: '/firmware', label: t('app.navFirmware') },
      { path: '/firmware/gb18030', label: t('app.navGb18030Fw') }
    ]
  },
  {
    title: t('app.navGroupWrite'),
    items: [
      { path: '/channels', label: t('app.navChannels') },
      { path: '/fm', label: t('app.navFm') }
    ]
  },
  {
    title: t('app.navGroupExt'),
    items: [
      { path: '/settings', label: t('app.navSettings') },
      { path: '/message', label: t('app.navMessage') },
      { path: '/location', label: t('app.navLocation') },
      { path: '/share', label: t('app.navShare') }
    ]
  }
])

const appVersion = __APP_VERSION__
const showIcp = computed(() => window.location.hostname === 'uv.vicicode.cn')
const current = computed(() => route.meta.menu || route.path)
const pageTitle = computed(() => (route.meta.titleKey ? t(route.meta.titleKey) : t('app.navDeviceBackup')))
const parentLabel = computed(() => (route.meta.parentLabelKey ? t(route.meta.parentLabelKey) : ''))
function navigate(value) { router.push(value) }
</script>

<template>
  <t-config-provider :global-config="tdesignLocale">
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
          <a href="//www.vicicode.com" target="_blank">{{ $t('app.author') }}</a>
        </div>
      </t-aside>
      <t-layout class="app-main">
        <t-header class="app-header">
          <t-button class="nav-toggle" size="small" variant="text" theme="default" @click="asideOpen = true">
            <span class="nav-icon"></span>
          </t-button>
          <span class="page-title"><template v-if="route.meta.parentPath"><a class="crumb-link" @click="router.push(route.meta.parentPath)">{{ parentLabel }}</a><span class="crumb-sep">/</span></template>{{ pageTitle }}</span>
          <t-select class="lang-select" size="small" :value="currentLocale" @change="setLocale">
            <t-option v-for="item in LOCALES" :key="item.value" :value="item.value" :label="item.label" />
          </t-select>
          <t-tooltip :content="$t('app.toggleTheme')">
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
        <t-footer class="app-footer">
          <a v-if="showIcp" href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">蜀ICP备2024089755号-1</a>
          <a href="https://github.com/silenty4ng/uvweb" target="_blank" rel="noreferrer">Version - {{ appVersion }}</a>
        </t-footer>
      </t-layout>
      <ProgressOverlay />
    </t-layout>

    <t-drawer
      v-model:visible="asideOpen"
      :closeOnOverlayClick="true"
      :closeOnEscKeydown="true"
      placement="left"
      size="280px"
      :header="$t('app.navigation')"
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
        <t-select class="drawer-lang" size="small" :value="currentLocale" @change="setLocale">
          <t-option v-for="item in LOCALES" :key="item.value" :value="item.value" :label="item.label" />
        </t-select>
        <t-button variant="text" theme="default" @click="theme.toggle()">
          <template #icon>
            <SunnyIcon v-if="theme.isDark" />
            <MoonIcon v-else />
          </template>
          {{ theme.isDark ? $t('app.toLight') : $t('app.toDark') }}
        </t-button>
      </div>
    </t-drawer>
  </t-config-provider>
</template>
