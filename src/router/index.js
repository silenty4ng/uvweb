import { createRouter, createWebHashHistory } from 'vue-router'

const stub = (title) => ({ component: () => import('../views/_Stub.vue'), meta: { title } })

const routes = [
  { path: '/', name: 'device', component: () => import('../views/DeviceView.vue'), meta: { titleKey: 'app.navDeviceBackup' } },
  { path: '/firmware', name: 'firmware', component: () => import('../views/FirmwareView.vue'), meta: { titleKey: 'app.navFirmware' } },
  {
    path: '/firmware/gb18030',
    name: 'firmware-gb18030',
    component: () => import('../views/Gb18030View.vue'),
    meta: { titleKey: 'app.navGb18030Fw', parentLabelKey: 'app.navFirmware', parentPath: '/firmware' }
  },
  { path: '/channels', name: 'channels', component: () => import('../views/ChannelsView.vue'), meta: { titleKey: 'app.navChannels' } },
  { path: '/channel-edit/:index', name: 'channel-edit', component: () => import('../views/ChannelEditView.vue'), meta: { titleKey: 'app.navChannelEdit' } },
  {
    path: '/channels/batch',
    name: 'channel-batch',
    component: () => import('../views/ChannelBatchView.vue'),
    meta: { titleKey: 'app.navChannelBatch', parentLabelKey: 'app.navChannels', parentPath: '/channels', menu: '/channels' }
  },
  { path: '/channel-batch', redirect: '/channels/batch' },
  { path: '/vfo', name: 'vfo', component: () => import('../views/VfoView.vue'), meta: { titleKey: 'app.navVfo' } },
  { path: '/fm', name: 'fm', component: () => import('../views/FmView.vue'), meta: { titleKey: 'app.navFm' } },
  { path: '/settings', name: 'settings', component: () => import('../views/SettingsView.vue'), meta: { titleKey: 'app.navSettings' } },
  { path: '/message', name: 'message', component: () => import('../views/MessageView.vue'), meta: { titleKey: 'app.navMessage' } },
  { path: '/location', name: 'location', component: () => import('../views/LocationSyncView.vue'), meta: { titleKey: 'app.navLocation' } },
  {
    path: '/relay',
    name: 'relay',
    component: () => import('../views/RelayView.vue'),
    meta: { titleKey: 'app.navRelay', parentLabelKey: 'app.navChannels', parentPath: '/channels', menu: '/channels' }
  },
  { path: '/share', name: 'share', component: () => import('../views/ShareView.vue'), meta: { titleKey: 'app.navShare' } }
]

export default createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    return { top: 0 }
  }
})
