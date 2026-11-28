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

// Neon instrument panel. Geometry uses points and is rasterized at screen scale.
function ratio(a,b) { return Math.max(0,Math.min(1,a/b)); }
function gb(n) { return (n/GB).toFixed(1); }
function pct(n) { return validNumber(n) ? Math.round(n)+"%" : "—"; }
function timeLabel(t) { const f=new DateFormatter(); f.dateFormat="HH:mm";return f.string(new Date(t*1000)); }
function uptime(s) {return Math.floor(s/86400)+"天"+String(Math.floor(s/3600)%24).padStart(2,"0")+"时";}
function renderPanel(d,offline,family) {
  const small=family==="small", large=family==="large";
  const W=small?170:364,H=large?382:170;
  const c=new DrawContext();c.size=new Size(W,H);c.opaque=false;c.respectScreenScale=true;
  const C={bg:"080d14",panel:"101a25",line:"c0d0df",dim:"e3edf7",text:"ffffff",cyan:"64ebd5",blue:"80b9ff",warn:"ffb86b",red:"ff7c92"};
  function fill(hex,x,y,w,h,a=1){c.setFillColor(new Color(hex,a));c.fillRect(new Rect(x,y,w,h));}
  function label(s,x,y,w,size=10,hex=C.dim,align="left",mono=false,bold=false){
    c.setFont(mono?(bold?Font.boldMonospacedSystemFont(size):Font.regularMonospacedSystemFont(size)):(bold?Font.semiboldSystemFont(size):Font.systemFont(size)));
    c.setTextColor(new Color(hex));
    if(align==="right")c.setTextAlignedRight();else if(align==="center")c.setTextAlignedCenter();else c.setTextAlignedLeft();
    c.drawTextInRect(String(s),new Rect(x,y,w,size*1.5+2));
  }
  function line(x,y,x2,y2,color=C.line,width=.5,a=.32){const p=new Path();p.move(new Point(x,y));p.addLine(new Point(x2,y2));c.addPath(p);c.setLineWidth(width);c.setStrokeColor(new Color(color,a));c.strokePath();}
  function dot(x,y,r,hex,a=1){c.setFillColor(new Color(hex,a));c.fillEllipse(new Rect(x-r,y-r,r*2,r*2));}
  function arc(cx,cy,r,start,end,hex,width,a=1){
    if(end<=start)return;
    const p=new Path(),steps=Math.max(2,Math.ceil((end-start)/3));
    for(let i=0;i<=steps;i++){let t=(start+(end-start)*i/steps)*Math.PI/180;let q=new Point(cx+Math.cos(t)*r,cy+Math.sin(t)*r);if(i===0)p.move(q);else p.addLine(q);}
    c.addPath(p);c.setStrokeColor(new Color(hex,a));c.setLineWidth(width);c.strokePath();
  }
  function segments(x,y,width,r,hex){let count=30,gap=2,sw=(width-(count-1)*gap)/count;for(let i=0;i<count;i++)fill(i/count<r?hex:C.line,x+i*(sw+gap),y,sw,4,i/count<r?1:.25);}
  function meter(cx,cy,r,value){
    let v=validNumber(value)?value/100:0;
    for(let i=0;i<=30;i++){let t=(135+i*9)*Math.PI/180;let major=i%5===0;line(cx+Math.cos(t)*(r+5),cy+Math.sin(t)*(r+5),cx+Math.cos(t)*(r+(major?9:7)),cy+Math.sin(t)*(r+(major?9:7)),i/30<=v?C.cyan:C.line,major?1:.6,i/30<=v?1:.4);}
    arc(cx,cy,r,135,405,C.line,4,.3);
    arc(cx,cy,r,135,135+270*v,C.cyan,11,.07);arc(cx,cy,r,135,135+270*v,C.cyan,7,.12);arc(cx,cy,r,135,135+270*v,C.cyan,3.5);
    if(v>0){let t=(135+270*v)*Math.PI/180;dot(cx+Math.cos(t)*r,cy+Math.sin(t)*r,2.8,C.cyan);}
    label(pct(value),cx-r,cy-19,r*2,small?25:28,C.text,"center",true,true);
    label("处理器",cx-r,cy+12,r*2,9,C.cyan,"center",true);
  }
  // All metric artwork is a transparent foreground image; Clear mode may remove only the widget background.
  fill(C.cyan,small?13:16,14,3,small?13:17);
  label("Mac mini",small?23:27,small?11:10,120,small?13:18,C.text,"left",false,true);
  let stale=offline||!!(d&&Date.now()/1000-d.sampled_at>=900);
  const status=stale?C.warn:C.cyan;
  dot(W-19,21,6,status,.08);dot(W-19,21,2,status);
  if(!small)label(stale?"离线 · 旧数据":"已连接",W-130,14,98,8,status,"right",true);
  line(14,39,W-14,39);
  if(!d){
    label("—",16,55,W-32,32,C.cyan,"center",true);
    label("暂时无法连接",16,98,W-32,13,C.text,"center");
    label(authReady?"检查网络后点击重试":"请先运行脚本导入密钥",12,124,W-24,small?9:11,C.dim,"center");
    return c.getImage();
  }
  const mem=ratio(d.memory_used_bytes,d.memory_total_bytes),disk=ratio(d.disk_used_bytes,d.disk_total_bytes);
  const temp=validNumber(d.temperature_c)?Math.round(d.temperature_c)+"°C":"—";
  const fan=validNumber(d.fan_rpm)?Math.round(d.fan_rpm):"—";
  const memColor=mem>=.9?C.warn:C.blue;
  if(small){
    meter(85,79,29,d.cpu_percent);
    label("内存",14,116,33,9);label(gb(d.memory_used_bytes)+"/"+Math.round(d.memory_total_bytes/GB)+"G",51,114,104,11,C.blue,"right",true);
    segments(14,132,142,mem,memColor);
    label("硬盘",14,141,33,9);label(Math.round(d.disk_free_bytes/GB)+"G 可用",51,139,104,10,C.text,"right",true);
    label(stale?"旧数据 "+timeLabel(d.sampled_at):temp+" · "+timeLabel(d.sampled_at),14,155,142,8,stale?C.warn:C.dim,"center",true);
  }else{
    meter(64,91,34,d.cpu_percent);
    label("运行 "+uptime(d.uptime_seconds),14,130,100,8,C.dim,"center",true);
    line(114,52,114,137);
    label("内存",130,49,135,9,C.dim,"left",true);
    label(pct(mem*100),267,45,81,21,memColor,"right",true,true);
    label(gb(d.memory_used_bytes)+" / "+Math.round(d.memory_total_bytes/GB)+" GB",130,65,150,11,C.text,"left",true);
    segments(130,84,218,mem,memColor);
    label("硬盘",130,97,135,9,C.dim,"left",true);
    label(pct(disk*100),267,93,81,21,C.cyan,"right",true,true);
    label(Math.round(d.disk_free_bytes/GB)+" GB 可用",130,113,150,11,C.text,"left",true);
    segments(130,132,218,disk,C.cyan);
    line(14,147,W-14,147);
    if(!large){
      label("温度",16,154,30,8,C.dim,"left",true);label(temp,48,149,52,12,C.text,"left",true,true);
      label("风扇",114,154,26,8,C.dim,"left",true);label(fan+" 转/分",141,152,100,10,C.text,"left",true);
      label((stale?"旧数据 ":"点按刷新 ")+timeLabel(d.sampled_at),254,154,94,8,stale?C.warn:C.dim,"right",true);
    }else{
      label(d.chip||"Apple 芯片",16,155,220,9,C.dim,"left",true);
      label("温度与散热",16,182,230,9,C.dim,"left",true);
      fill("ffffff",14,202,336,76,.08);
      fill(C.cyan,14,202,2,76,.6);
      label("温度",29,213,110,10);label(temp,27,232,143,29,validNumber(d.temperature_c)&&d.temperature_c>=90?C.warn:C.text,"left",true,true);
      line(182,216,182,263);
      label("风扇 · 转/分",198,213,132,10);label(fan,196,235,135,25,C.text,"left",true,true);
      const thermal={nominal:"正常",fair:"温热",serious:"热压力高",critical:"热压力严重",unknown:"未知"};
      label("热状态",16,293,120,11);label(thermal[d.thermal_state]||"未知",200,292,148,12,C.cyan,"right");
      label("硬盘容量",16,319,120,11);label(gb(d.disk_total_bytes)+" GB",200,318,148,12,C.text,"right",true);
      line(14,348,W-14,348);
      label((stale?"旧数据 · ":"采样 ")+timeLabel(d.sampled_at),16,361,180,9,stale?C.warn:C.dim,"left",true);
      label("点击刷新",247,361,101,9,C.dim,"right");
    }
  }
  return c.getImage();
}
async function main(){
  const {data,offline}=await fetchSample();const family=config.widgetFamily||(args.queryParameters||{}).family||"medium";
  const w=new ListWidget();w.setPadding(0,0,0,0);
  w.backgroundColor=new Color("0d1521");
  // Foreground content remains visible when iOS replaces the background with glass.
  const artwork=w.addImage(renderPanel(data,offline,family));
  artwork.resizable=true;artwork.applyFittingContentMode();
  artwork.imageSize=new Size(family==="small"?170:364,family==="large"?382:170);
  w.url="scriptable:///run?scriptName="+encodeURIComponent(Script.name())+"&endpoint="+encodeURIComponent(ENDPOINT)+"&refresh=1&family="+encodeURIComponent(family);
  w.refreshAfterDate=new Date(Date.now()+5*60*1000);
  Script.setWidget(w);
  if(!config.runsInWidget){if(family==="small")await w.presentSmall();else if(family==="large")await w.presentLarge();else await w.presentMedium();}
  Script.complete();
}
await main();
