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
  { path: '/', name: 'device', component: DeviceView, meta: { title: '设备与备份' } },
  { path: '/firmware', name: 'firmware', component: FirmwareView, meta: { title: '固件升级' } },
  {
    path: '/firmware/gb18030',
    name: 'firmware-gb18030',
    component: Gb18030View,
    meta: { title: '中文增强固件', parentLabel: '固件升级', parentPath: '/firmware' }
  },
  { path: '/channels', name: 'channels', component: ChannelsView, meta: { title: '信道' } },
  { path: '/channel-edit/:index', name: 'channel-edit', component: ChannelEditView, meta: { title: '编辑信道' } },
  {
    path: '/channels/batch',
    name: 'channel-batch',
    component: ChannelBatchView,
    meta: { title: '批量编辑', parentLabel: '信道', parentPath: '/channels', menu: '/channels' }
  },
  { path: '/channel-batch', redirect: '/channels/batch' },
  { path: '/vfo', name: 'vfo', component: VfoView, meta: { title: 'VFO' } },
  { path: '/fm', name: 'fm', component: FmView, meta: { title: '收音机' } },
  { path: '/settings', name: 'settings', component: SettingsView, meta: { title: '设置' } },
  { path: '/message', name: 'message', component: MessageView, meta: { title: 'APRS 消息' } },
  { path: '/location', name: 'location', component: LocationSyncView, meta: { title: '定位同步' } },
  { path: '/relay', name: 'relay', component: RelayView, meta: { title: '中继台' } },
  { path: '/share', name: 'share', component: ShareView, meta: { title: '分享码' } }
]

export default createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    return { top: 0 }
  }
})
