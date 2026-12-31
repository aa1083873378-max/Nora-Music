import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/noto-sans-sc/index.css";
import "@fontsource-variable/noto-sans-jp/index.css";
import "./settings.css";

const $ = (id) => document.getElementById(id);
const progress = document.querySelector("progress");
let phase;
function display(s) {
  if (s.error) {
    $("error").textContent = s.error;
    return;
  }
  phase = s.phase;
  const messages = {
    idle: ["自动更新已关闭", ""],
    checking: ["正在检查更新…", ""],
    current: ["已是最新版本", ""],
    available: ["发现新版本 " + s.next, "点击下方按钮下载新版本安装包"],
    downloading: ["正在下载 " + s.next + " · " + s.percent + "%", ""],
    ready: ["版本 " + s.next + " 已就绪", "退出时自动安装"],
    installing: ["正在准备安装…", ""],
    paused: ["更新已暂停", ""],
    access: ["暂时无法连接", "请检查网络，或在下方切换下载线路。"],
    signature: ["更新签名无效", "已阻止此更新，请联系发布者。"],
    integrity: ["文件校验失败", "已阻止安装，请重新检查更新。"],
    error: ["更新未完成", "请检查网络和磁盘空间，或切换线路后继续。"],
  };
  const busy = ["checking", "downloading"].includes(phase);
  const [title, detail] = s.installed
    ? messages[phase]
    : ["解压版", "自动更新不可用"];
  $("status").textContent = title;
  $("detail").textContent = detail;
  $("detail").hidden = !detail;
  $("version").textContent = (s.platform || "Windows") + " · " + s.version;
  $("toggle").setAttribute("aria-checked", String(s.enabled));
  $("toggle").disabled = busy || !s.installed || phase === "installing";
  $("route").value = s.route;
  $("route").disabled = $("toggle").disabled || phase === "ready";
  $("remove").hidden = !s.hasToken;
  $("remove").disabled = $("toggle").disabled;
  progress.hidden = phase !== "downloading";
  progress.value = s.percent;
  $("wave").classList.toggle("running", busy);
  $("check").hidden = !s.enabled || !s.installed;
  $("check").disabled = phase === "installing";
  $("check").textContent =
    phase === "ready"
      ? "立即重启安装"
      : phase === "available"
        ? "下载更新"
        : busy
          ? "暂停"
          : phase === "paused"
            ? "继续更新"
            : "检查更新";
}
async function act(name) {
  $("error").textContent = "";
  if (name === "close") return window.close();
  if (name === "check") {
    if (phase === "ready") name = "install";
    else if (phase === "available") name = "download";
    else if (["checking", "downloading"].includes(phase)) name = "pause";
  }
  try {
    display(
      await window.updates.action(
        name,
        name === "route" ? $("route").value : undefined,
      ),
    );
  } catch {
    $("error").textContent = "无法读取更新状态，请重新打开窗口";
  }
}
if (window.updates) {
  window.updates.subscribe(display);
  for (const button of document.querySelectorAll("button"))
    button.onclick = () => act(button.id);
  $("route").onchange = () => act("route");
  document.onkeydown = (e) => {
    if (e.key === "Escape") window.close();
  };
  act("status");
} else {
  display({
    installed: false,
    enabled: false,
    route: "system",
    version: "Web",
    phase: "idle",
  });
  $("website").onclick = () =>
    location.assign(
      "https://github.com/aa1083873378-max/Nora-Music/releases/latest",
    );
}
