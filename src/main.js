import { createApp } from 'vue'
import { createPinia } from 'pinia'
import TDesign from 'tdesign-vue-next'
import 'tdesign-vue-next/es/style/index.css'
import './styles/theme.css'
import App from './App.vue'
import router from './router'
import { useThemeStore } from './stores/theme'
import i18n, { setLocale } from './i18n'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.use(TDesign)
app.use(i18n)
useThemeStore().init()
setLocale(i18n.global.locale.value)
app.mount('#app')
