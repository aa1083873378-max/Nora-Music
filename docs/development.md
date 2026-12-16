# 开发与测试

[返回首页](../README.md)

使用 Windows x64、Node.js 24.2+ 和 npm。界面基于 React、TypeScript 和 Vite，桌面端使用 Electron，本地服务通过 NeteaseCloudMusicApi 访问网易云音乐。

```sh
npm ci
npm run build
npm start
```

在浏览器打开终端显示的本机网址。另开终端执行 `npm run dev` 监听前端改动，刷新页面查看。后端改动需要重启服务。

## 验证

- `npm test` 运行离线单元测试。
- `npm run test:web` 使用 Chrome 和临时内存服务测试账号、搜索、缓存、队列、音频衔接与小窗。请先关闭相同构建的本地服务。
- `node tests/update-ui.mjs` 检查更新界面和实际渲染字体。
- `node tests/web.mjs browser` 使用独立游客环境验证在线播放、歌词与搜索。
- `npm run dist:win` 构建 Windows x64 安装包。完成后运行 `npm run dist:web` 从同一构建提取独立网页发行包。
- 打包后可运行 `node tests/desktop.mjs`、`node tests/desktop-windows.mjs`、`node tests/login-roundtrip.mjs` 和 `node tests/volume.mjs` 验证 Windows 集成。

发行脚本仅用于持有原签名密钥的维护者。普通构建和运行无需密钥或 GitHub 登录。请勿提交构建产物和个人数据。
