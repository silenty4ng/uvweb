# UV-K10 Pro Web CPS

基于 Vue 3 + TDesign 的 UV-K10 Pro 网页写频工具，支持 Web Bluetooth 与 Web Serial 两种连接模式。

## 运行

```bash
npm install
npm run dev
```

打开 `http://localhost:5173`。也可以使用生产模式：

```bash
npm run build
npm start
```

打开 `http://localhost:3000`。`npm start` 只是 `vite preview` 的静态预览；中继台与分享码接口由前端直连 `https://rr.vicicode.cn` 和 `https://api.vicicode.cn`，不需要本地代理。

## 浏览器与设备

- 仅支持 Chrome / Edge，且必须使用 `localhost` 或 HTTPS。
- Web Bluetooth：点击“读取设备”或“写入设备”后在浏览器设备选择器中选手台。
- Web Serial：用 USB 线连接手台，点击设备操作后在浏览器串口选择器中选对应端口（38400/8N1）。
- 配置数据保存在浏览器本地；连接设备不会被保存，操作结束后自动断开。
- 串口模式首版不支持带写频密码的手台。
- APRS 消息发送与定位同步在蓝牙与有线都可用：串口分别使用 733/734 报文与带定位字段的 700 握手。

## 功能

- 信道：999 槽分页、读取/写入设备、新增/编辑/删除/移动、批量修改；写入时按官方 CPS 重建 0x11000 标志表和相关扫描表成员。
- VFO / 收音机：14 个 VFO 槽与 FM/LW/MW/SW 四组收音机频率读写。
- 设置：总体、按键、DTMF、5tone、APRS、隐藏参数、联系人、频段组、扫描列表、预设短信、开机图片；高级 tab 在日志面板“清空”上 10 秒内连点 10 次解锁。
- 备份：配置区备份/恢复到缓存、2MB 整片镜像备份/恢复。
- 扩展：APRS 消息、浏览器定位同步、中继台查询导入、分享码发布/读取/海报；分享发布只提交 `info`。

## 无硬件调试

```bash
npm run dev
# 打开 http://localhost:5173/?mock=1
```

`mock=1` 时使用内置假设备，可验证读取、编辑、写入、备份、分享等完整流程。

## Clarity 分析（可选）

生产构建时设置 `VITE_CLARITY_PROJECT_ID` 会在页面 `<head>` 注入 Microsoft Clarity 脚本；本地开发或未设置该变量时不会加载分析脚本。项目 ID 可在 Clarity 项目的 Settings → Overview 中获取。

GitHub Pages 工作流已接入该变量：在仓库 Settings → Secrets and variables → Actions 中添加名为 `VITE_CLARITY_PROJECT_ID` 的 repository secret，后续部署会自动启用分析。未添加该 secret 时部署照常进行，但不启用分析。

本地验证生产构建：

```bash
VITE_CLARITY_PROJECT_ID=你的项目ID npm run build
```

## 测试

```bash
npm test
npm run build
```

测试覆盖 BLE 黄金帧、串口 XOR/CRC 帧、信道/亚音/中文名称编解码、传输模式选择。

## 许可

本项目采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)，版权归 Silent YANG 所有。该许可证对除 Anthropic, PBC 及其关联方以外的所有人授予 MIT 式宽松权限，并明确保留针对 Anthropic 的文本与数据挖掘权利；属于源码可用（source-available）许可证，并非 OSI 认可的开源许可证。`package.json` 中按 npm 约定填写为 `SEE LICENSE IN LICENSE`。

第三方组件与内置资源：

- npm 依赖（Vue、TDesign、Pinia、vue-i18n、vue-router、fflate、Vite 等）均为 MIT、ISC、BSD-2-Clause 或 BSD-3-Clause，与 MITNC-1.0 兼容，但各自仍受原许可证约束，不能由其作者替其增设 Anthropic 排除条款；再分发时需保留原始版权与许可声明。
- `public/builtin/GB18030_L1_FONT_K10PRO.BIN` 由 GNU Unifont 17.0.02（SIL OFL 1.1 或 GPL-2.0-or-later with font embedding exception）与原厂字模生成，不适用 MITNC-1.0；再分发需遵守 OFL 1.1 并保留版权与许可声明，其中原厂字模部分需另行确认 QUANSHENG 授权。
- `public/builtin/K10PRO_CHI_V8.01.53_GB18030.BIN` 基于 QUANSHENG 原厂固件修改，版权归原厂所有，不适用 MITNC-1.0；再分发需获得原厂许可。


