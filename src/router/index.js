import { createRouter, createWebHashHistory } from 'vue-router'
import Stub from '../views/_Stub.vue'
import DeviceView from '../views/DeviceView.vue'
import FirmwareView from '../views/FirmwareView.vue'
import Gb18030View from '../views/Gb18030View.vue'
import ChannelsView from '../views/ChannelsView.vue'
import ChannelEditView from '../views/ChannelEditView.vue'
import ChannelBatchView from '../views/ChannelBatchView.vue'
import VfoView from '../views/VfoView.vue'
import FmView from '../views/FmView.vue'
import SettingsView from '../views/SettingsView.vue'
import MessageView from '../views/MessageView.vue'
import LocationSyncView from '../views/LocationSyncView.vue'
import RelayView from '../views/RelayView.vue'
import ShareView from '../views/ShareView.vue'

const stub = (title) => ({ component: Stub, meta: { title } })

const routes = [
  { path: '/', name: 'device', component: DeviceView, meta: { titleKey: 'app.navDeviceBackup' } },
  { path: '/firmware', name: 'firmware', component: FirmwareView, meta: { titleKey: 'app.navFirmware' } },
  {
    path: '/firmware/gb18030',
    name: 'firmware-gb18030',
    component: Gb18030View,
    meta: { titleKey: 'app.navGb18030Fw', parentLabelKey: 'app.navFirmware', parentPath: '/firmware' }
  },
  { path: '/channels', name: 'channels', component: ChannelsView, meta: { titleKey: 'app.navChannels' } },
  { path: '/channel-edit/:index', name: 'channel-edit', component: ChannelEditView, meta: { titleKey: 'app.navChannelEdit' } },
  {
    path: '/channels/batch',
    name: 'channel-batch',
    component: ChannelBatchView,
    meta: { titleKey: 'app.navChannelBatch', parentLabelKey: 'app.navChannels', parentPath: '/channels', menu: '/channels' }
  },
  { path: '/channel-batch', redirect: '/channels/batch' },
  { path: '/vfo', name: 'vfo', component: VfoView, meta: { titleKey: 'app.navVfo' } },
  { path: '/fm', name: 'fm', component: FmView, meta: { titleKey: 'app.navFm' } },
  { path: '/settings', name: 'settings', component: SettingsView, meta: { titleKey: 'app.navSettings' } },
  { path: '/message', name: 'message', component: MessageView, meta: { titleKey: 'app.navMessage' } },
  { path: '/location', name: 'location', component: LocationSyncView, meta: { titleKey: 'app.navLocation' } },
  { path: '/relay', name: 'relay', component: RelayView, meta: { titleKey: 'app.navRelay' } },
  { path: '/share', name: 'share', component: ShareView, meta: { titleKey: 'app.navShare' } }
]

export default createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    return { top: 0 }
  }
})
