<div align="center">
  <img src="build/Nora.png" width="76" alt="">
  <h1>Nora</h1>
  <p>为网易云音乐账号设计的第三方播放器 · Windows、macOS、Linux 与本地网页</p>
  <p>
    <strong><a href="https://github.com/aa1083873378-max/Nora-Music/releases/download/v0.3.0/Nora-Setup-0.3.0-x64.exe">Windows x64</a></strong>
    &nbsp; · &nbsp;
    <a href="https://github.com/aa1083873378-max/Nora-Music/releases/download/v0.3.0/Nora-Setup-0.3.0-arm64.exe">Windows ARM64</a>
    &nbsp; · &nbsp;
    <a href="https://github.com/aa1083873378-max/Nora-Music/releases/download/v0.3.0/Nora-0.3.0-mac-arm64.dmg">macOS (M 系列)</a>
    &nbsp; · &nbsp;
    <a href="https://github.com/aa1083873378-max/Nora-Music/releases/download/v0.3.0/Nora-0.3.0-mac-x64.dmg">macOS (Intel)</a>
    <br>
    <a href="https://github.com/aa1083873378-max/Nora-Music/releases/download/v0.3.0/Nora-0.3.0-linux-x64.AppImage">Linux x64 AppImage</a>
    &nbsp; · &nbsp;
    <a href="https://github.com/aa1083873378-max/Nora-Music/releases/download/v0.3.0/Nora-0.3.0-linux-x64.deb">deb</a>
    &nbsp; · &nbsp;
    <a href="https://github.com/aa1083873378-max/Nora-Music/releases/download/v0.3.0/Nora-0.3.0-linux-arm64.AppImage">Linux ARM64</a>
    &nbsp; · &nbsp;
    <a href="https://github.com/aa1083873378-max/Nora-Music/releases/download/v0.3.0/Nora-Web-0.3.0.zip">本地网页版</a>
    &nbsp; · &nbsp;
    <a href="https://github.com/aa1083873378-max/Nora-Music/releases/latest">全部下载</a>
  </p>
</div>

![Nora 首页，专辑墙与播放栏](docs/home.jpg)

## 开始听歌

- **Windows（x64 / ARM64）**　运行安装包，打开 Nora，用网易云音乐 App 扫码登录。无需另装 Node.js。
- **macOS（Apple Silicon / Intel）**　打开 `.dmg` 并将 Nora 拖入「应用程序」。因未进行商业公证，首次打开若提示无法验证或已损坏，请在终端执行 `xattr -cr /Applications/Nora.app`。
- **Linux（x64 / ARM64）**　AppImage 版执行 `chmod +x Nora-*.AppImage` 后直接运行；Debian / Ubuntu 也可使用 `sudo apt install ./Nora-*.deb`。
- **本地网页（跨平台）**　安装 [Node.js 24.2 或更高版本](https://nodejs.org/zh-cn/download)，解压整个 Web 压缩包，按系统运行 `Nora.cmd`（Windows）、`Nora.command`（macOS）或 `./nora.sh`（Linux）。使用期间保持终端开启。

## 常用操作

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/guide/find-music.jpg"><img src="docs/guide/find-music.jpg" width="100%" alt="左侧栏的「发现」入口，以及右侧搜索结果中的单曲、歌手、专辑和歌单分类"></a>
      <p><strong>找音乐</strong>　点左侧栏的<a href="docs/guide/discover.jpg">「发现」</a>查看新发行和排行榜。搜索后可切换单曲、歌手、专辑或歌单。</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/guide/save.png"><img src="docs/guide/save.png" width="100%" alt="歌曲右键菜单中的喜欢和加入歌单"></a>
      <p><strong>收藏歌曲</strong>　点播放栏的心形按钮标记喜欢。右键歌曲，选「加入歌单」，也可以新建私密歌单。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/guide/queue.png"><img src="docs/guide/queue.png" width="100%" alt="播放队列左侧的拖动手柄和顶部的清空按钮"></a>
      <p><strong>接着听</strong>　重开后点播放，从上次进度继续。拖动队列左侧序号排序，右键移除单曲，点垃圾桶清空队列。</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/guide/settings.png"><img src="docs/guide/settings.png" width="100%" alt="播放设置中的预取下一首、淡入淡出和响度均衡"></a>
      <p><strong>调整播放</strong>　在右上角「播放设置」调整预取、淡入淡出和响度均衡。点播放栏的音质标签切换音质。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/guide/lyrics.png"><img src="docs/guide/lyrics.png" width="100%" alt="同步歌词与右上角的翻译和罗马音开关"></a>
      <p><strong>看歌词</strong>　点左下角的封面或歌名，点歌词跳转。右上角可开关翻译和罗马音，主界面可打开桌面歌词。</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/guide/recommendations.png"><img src="docs/guide/recommendations.png" width="100%" alt="推荐页中的换一批和下一首播放"></a>
      <p><strong>听新歌</strong>　在播放页切到「推荐」，或点队列顶部的星光图标开启连续推荐。右键可隐藏歌曲或屏蔽歌手。</p>
    </td>
  </tr>
</table>

歌曲、试听范围和可用音质由网易云音乐及账号权限决定。喜欢和歌单编辑会同步到网易云账号。Nora 不提供音频下载。

[更新与本地数据](docs/usage.md) · [开发与测试](docs/development.md) · [反馈问题](https://github.com/aa1083873378-max/Nora-Music/issues)

## Contributors

- [Legacy](https://github.com/aa1083873378-max) · 项目作者与维护者
- [Codex](https://github.com/codex)（OpenAI）· AI 辅助开发、性能优化、测试与文档
- [Antigravity](https://antigravity.google)（Google DeepMind）· 跨平台拓展（macOS / Linux / Windows ARM64）与多平台 CI 发版

Nora 与网易云音乐无隶属关系。
