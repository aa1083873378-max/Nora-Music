# 开发与测试

[返回首页](../README.md)

支持 Windows、macOS 与 Linux，需要 Node.js 24.2+ 和 npm。界面基于 React、TypeScript 和 Vite，桌面端使用 Electron，本地服务通过 NeteaseCloudMusicApi 访问网易云音乐。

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
- 桌面与网页打包：
  - `npm run dist:win` / `npm run dist:win:all` 构建 Windows x64（或 x64 + ARM64）安装包。
  - `npm run dist:mac` 在 macOS 上构建 Apple Silicon 与 Intel `.dmg`（采用 ad-hoc 签名）。
  - `npm run dist:linux` 在 Linux 上构建 x64 与 ARM64 `AppImage` 和 `deb`。
  - `npm run dist:web` 从已打包的桌面产物提取跨平台独立网页发行包。
- 打包后可运行 `node tests/desktop.mjs`、`node tests/desktop-windows.mjs`、`node tests/login-roundtrip.mjs` 和 `node tests/volume.mjs` 验证桌面集成。

## 多平台 CI 与发布

仓库通过 `.github/workflows/build.yml` 在 GitHub Actions 上覆盖 `windows-latest`、`windows-11-arm`、`macos-latest`、`ubuntu-latest` 和 `ubuntu-24.04-arm` 测试矩阵，并在 `workflow_dispatch` 时并行打包 Windows x64/ARM64、macOS arm64/x64、Linux x64/ARM64（AppImage 与 deb）及跨平台 Web ZIP。

维护者在推送到 `main` 后运行 `npm run release`（即 `node windows/release.mjs --ci`），自动触发或复用对应提交的云端构建产物，使用本机 DPAPI 加密私钥（或环境变量 `NORA_RELEASE_KEY`）在本地完成全部 Ed25519 签名、摘要校验与 GitHub Release 发布。普通构建和运行无需密钥或 GitHub 登录。请勿提交构建产物和个人数据。
