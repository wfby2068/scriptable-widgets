// Variables used by Scriptable.
// icon-color: deep-blue; icon-glyph: desktop;
// Mac mini HTTPS 监控。无需手机 Tailscale；使用专用只读密钥。
// 服务器每 20 秒采样；桌面刷新时间由 iOS 决定。
const ENDPOINT = (args.widgetParameter || (args.queryParameters || {}).endpoint || "https://vpn-mini.6106730.xyz/api/mac-mini").trim();
let authReady = false;
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.libraryDirectory(), "mac-mini-monitor-v1.json");
const palette = { white: "f4f7ff", muted: "91a0ba", blue: "60a5fa", green: "5ee0ae", amber: "fbbf24", red: "fb7185" };
const col = x => new Color(x);
const validNumber = x => typeof x === "number" && Number.isFinite(x);
const GB = 1024 ** 3;

function validate(d) {
  if (!d || d.schema_version !== 1 || !validNumber(d.sampled_at) || d.sampled_at <= 0 || d.sampled_at > Date.now()/1000 + 60) throw Error("数据格式异常");
  for (const k of ["memory_used_bytes", "memory_total_bytes", "disk_used_bytes", "disk_total_bytes", "disk_free_bytes", "uptime_seconds"]) {
    if (!validNumber(d[k]) || d[k] < 0) throw Error("指标异常");
  }
  if (!d.memory_total_bytes || !d.disk_total_bytes || d.memory_used_bytes > d.memory_total_bytes || d.disk_used_bytes > d.disk_total_bytes) throw Error("容量异常");
  if (d.cpu_percent !== null && (!validNumber(d.cpu_percent) || d.cpu_percent < 0 || d.cpu_percent > 100)) throw Error("CPU 数据异常");
  return d;
}

async function loadToken() {
  const key = "mac-mini-monitor-token:" + ENDPOINT;
  if (Keychain.contains(key)) return Keychain.get(key);
  // 私人配置单独通过自己的 iCloud 同步，不在代码或 GitHub 中保存密钥。
  try {
    const ic = FileManager.iCloud();
    const path = ic.joinPath(ic.documentsDirectory(), "Mac mini 监控配置.json");
    if (ic.fileExists(path)) {
      await ic.downloadFileFromiCloud(path);
      const saved = JSON.parse(ic.readString(path));
      if (saved.endpoint === ENDPOINT && typeof saved.token === "string" && saved.token.length >= 32) {
        Keychain.set(key, saved.token); return saved.token;
      }
    }
  } catch (_) {}
  if (!config.runsInWidget) {
    const alert = new Alert(); alert.title = "配置 Mac mini 监控";
    alert.message = "输入此接口的专用只读密钥。密钥只存入本机钥匙串。";
    alert.addSecureTextField("监控密钥", ""); alert.addAction("保存"); alert.addCancelAction("取消");
    if (await alert.presentAlert() === 0) {
      const token = alert.textFieldValue(0).trim();
      if (token.length >= 32) { Keychain.set(key, token); return token; }
    }
  }
  return "";
}

async function fetchSample() {
  try {
    if (!/^https:\/\/[a-zA-Z0-9.-]+(?::443)?\/api\/mac-mini$/.test(ENDPOINT)) throw Error("仅支持标准 HTTPS 监控接口");
    const token = await loadToken();
    if (!token) throw Error("请先运行脚本导入监控密钥");
    authReady = true;
    const req = new Request(ENDPOINT);
    req.timeoutInterval = 8;
    req.headers = { Authorization: "Bearer " + token };
    // 公网 HTTPS 使用系统证书校验，不允许不受信任证书或重定向。
    req.allowInsecureRequest = false;
    req.onRedirect = () => null;
    const d = validate(await req.loadJSON());
    if (!req.response || req.response.statusCode !== 200) throw Error("接口暂不可用");
    if (Date.now()/1000 - d.sampled_at > 60) throw Error("服务器采样过期");
    try { fm.writeString(cachePath, JSON.stringify(d)); } catch (_) {}
    return { data: d, offline: false };
  } catch (_) {
    try { return { data: validate(JSON.parse(fm.readString(cachePath))), offline: true }; }
    catch (_) { return { data: null, offline: true }; }
  }
}

function text(parent, value, size = 12, color = palette.white, bold = false) {
  const t = parent.addText(String(value));
  t.font = bold ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  t.textColor = col(color); t.lineLimit = 1; t.minimumScaleFactor = 0.7;
  return t;
}
function ratio(used, total) { return Math.max(0, Math.min(1, used / total)); }
function pct(value) { return validNumber(value) ? Math.round(value) + "%" : "—"; }
function gb(value) { return (value / GB).toFixed(1); }
function gaugeColor(r) { return r >= .9 ? palette.red : r >= .75 ? palette.amber : palette.blue; }
function bar(parent, value, width, tint) {
  const ctx = new DrawContext(); ctx.size = new Size(width, 5); ctx.opaque = false; ctx.respectScreenScale = true;
  ctx.setFillColor(col("26334c")); ctx.fillRect(new Rect(0, 0, width, 5));
  ctx.setFillColor(col(tint)); ctx.fillRect(new Rect(0, 0, Math.max(0, Math.min(1, value)) * width, 5));
  const image = parent.addImage(ctx.getImage()); image.imageSize = new Size(width, 5);
}
function uptime(seconds) {
  const days = Math.floor(seconds/86400), hours = Math.floor(seconds/3600)%24;
  return days ? days + "天 " + hours + "小时" : hours + "小时 " + Math.floor(seconds/60)%60 + "分";
}
function timeLabel(stamp) {
  const f = new DateFormatter(); f.dateFormat = "HH:mm"; return f.string(new Date(stamp * 1000));
}
const thermalNames = { nominal: "正常", fair: "温热", serious: "热压力高", critical: "热压力严重", unknown: "未知" };

async function main() {
  const { data: d, offline } = await fetchSample();
  const family = config.widgetFamily || "medium";
  const small = family === "small", large = family === "large";
  const w = new ListWidget(); w.setPadding(14, 14, 13, 14);
  const gradient = new LinearGradient(); gradient.colors = [col("17253e"), col("0b1221")]; gradient.locations = [0, 1]; w.backgroundGradient = gradient;
  w.url = "scriptable:///run?scriptName=" + encodeURIComponent(Script.name()) + "&endpoint=" + encodeURIComponent(ENDPOINT);
  w.refreshAfterDate = new Date(Date.now() + 5*60*1000);
  const head = w.addStack(); head.centerAlignContent();
  text(head, "Mac mini", small ? 14 : 16, palette.white, true); head.addSpacer();
  text(head, offline ? "离线" : "已连接", 10, offline ? palette.amber : palette.green);
  if (!d) {
    w.addSpacer(); text(w, "暂时无法连接", 16, palette.white, true); w.addSpacer(5);
    const hint = text(w, authReady ? "请检查网络后点击重试" : "请先打开 Scriptable 导入监控密钥", 11, palette.muted); hint.lineLimit = 2;
    w.addSpacer();
  } else {
    const mem = ratio(d.memory_used_bytes, d.memory_total_bytes), disk = ratio(d.disk_used_bytes, d.disk_total_bytes);
    const temp = validNumber(d.temperature_c) ? Math.round(d.temperature_c) + "°C" : "—";
    if (small) {
      w.addSpacer(7);
      const cpu = w.addStack(); cpu.bottomAlignContent(); text(cpu, pct(d.cpu_percent), 29, palette.white, true); cpu.addSpacer(5); text(cpu, "CPU", 10, palette.muted);
      w.addSpacer(5);
      for (const [label, value, r] of [["内存", gb(d.memory_used_bytes) + "/" + Math.round(d.memory_total_bytes/GB) + "G", mem], ["硬盘", Math.round(d.disk_free_bytes/GB) + "G可用", disk]]) {
        const row = w.addStack(); text(row, label, 10, palette.muted); row.addSpacer(); text(row, value, 10);
        w.addSpacer(3); bar(w, r, 122, gaugeColor(r)); w.addSpacer(5);
      }
    } else {
      w.addSpacer(10);
      const grid = w.addStack(); grid.layoutHorizontally();
      const metrics = [
        ["CPU", pct(d.cpu_percent), "处理器使用率", validNumber(d.cpu_percent) ? d.cpu_percent/100 : 0],
        ["内存", pct(mem*100), gb(d.memory_used_bytes) + "/" + Math.round(d.memory_total_bytes/GB) + " GB", mem],
        ["硬盘", pct(disk*100), Math.round(d.disk_free_bytes/GB) + " GB 可用", disk]
      ];
      metrics.forEach(([label, value, detail, r], index) => {
        if (index) grid.addSpacer();
        const cell = grid.addStack(); cell.layoutVertically();
        text(cell, label, 11, palette.muted); cell.addSpacer(3); text(cell, value, large ? 30 : 25, palette.white, true);
        cell.addSpacer(5); bar(cell, r, 82, gaugeColor(r)); cell.addSpacer(5); text(cell, detail, 10, palette.muted);
      });
      w.addSpacer(large ? 10 : 9);
      const sensors = w.addStack(); text(sensors, "温度 " + temp, 11, palette.muted); sensors.addSpacer();
      text(sensors, "风扇 " + (validNumber(d.fan_rpm) ? Math.round(d.fan_rpm) + " rpm" : "—"), 11, palette.muted);
      if (large) {
        w.addSpacer(10);
        for (const [label, value] of [["芯片", d.chip || "—"], ["硬盘容量", gb(d.disk_total_bytes) + " GB"], ["热状态", thermalNames[d.thermal_state] || "未知"], ["已运行", uptime(d.uptime_seconds)]]) {
          const row = w.addStack(); text(row, label, 12, palette.muted); row.addSpacer(); text(row, value, 12); w.addSpacer(5);
        }
      }
    }
    w.addSpacer();
    const ageMinutes = Math.max(0, Math.floor((Date.now()/1000 - d.sampled_at)/60));
    const old = offline || ageMinutes >= 15;
    const foot = w.addStack();
    text(foot, old ? "旧数据 · " + timeLabel(d.sampled_at) : "采样 " + timeLabel(d.sampled_at), 9, old ? palette.amber : palette.muted);
    if (!small) { foot.addSpacer(); text(foot, large ? "点击重新获取" : "运行 " + uptime(d.uptime_seconds), 9, palette.muted); }
    if (small) { w.addSpacer(3); text(w, "温度 " + temp, 9, palette.muted); }
  }
  Script.setWidget(w);
  if (!config.runsInWidget) {
    if (small) await w.presentSmall(); else if (large) await w.presentLarge(); else await w.presentMedium();
  }
  Script.complete();
}
await main();
