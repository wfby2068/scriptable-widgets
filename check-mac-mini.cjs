const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(__dirname + '/mac-mini-widget.js', 'utf8');
const sample = JSON.parse(fs.readFileSync(__dirname + '/mac-mini-fixture.json', 'utf8'));
sample.sampled_at = Date.now()/1000;

async function run(family, payload, cached, fails = false) {
  const strings = [];
  let rendered = false, done = false;
  const node = () => ({
    addStack: node, addSpacer() {}, setPadding() {}, centerAlignContent() {}, bottomAlignContent() {}, layoutHorizontally() {}, layoutVertically() {},
    addText(s) { strings.push(s); return {}; }, addImage() { return {applyFittingContentMode() {}}; },
    async presentSmall() {}, async presentMedium() {}, async presentLarge() {}
  });
  const storage = new Map(cached ? [['cache/mac-mini-monitor-v1.json', JSON.stringify(cached)]] : []);
  const sandbox = {
    console, Date, Keychain: {contains: () => true, get: () => 'synthetic-test-token-only', set() {}}, args: {widgetParameter:'https://vpn-mini.6106730.xyz/api/mac-mini'}, config: {widgetFamily: family, runsInWidget: true},
    Color: class {}, Size: class {constructor(width,height){this.width=width;this.height=height;}}, Rect: class {constructor(x,y,width,height){Object.assign(this,{x,y,width,height});}}, Point: class {}, Path: class {move() {} addLine() {}}, LinearGradient: class {}, ListWidget: class { constructor() { return node(); } },
    DrawContext: class {setFillColor() {} fillRect() {} fillEllipse() {} setFont() {} setTextColor() {} setTextAlignedLeft() {} setTextAlignedRight() {} setTextAlignedCenter() {} addPath() {} setLineWidth() {} setStrokeColor() {} strokePath() {}
      drawTextInRect(s,r) {strings.push(s);assert(r.x>=0 && r.y>=0 && r.x+r.width<=this.size.width+.01 && r.y+r.height<=this.size.height+.01,'text outside canvas: '+s);}
      getImage() {return {};}},
    Font: {semiboldSystemFont() {}, systemFont() {}, boldMonospacedSystemFont() {}, regularMonospacedSystemFont() {}}, DateFormatter: class {string() {return '17:15';}},
    FileManager: {local: () => ({libraryDirectory: () => 'cache', joinPath: (a,b) => a+'/'+b,
      writeString: (p,s) => storage.set(p,s), readString: p => { if (!storage.has(p)) throw Error('no cache'); return storage.get(p); }})},
    Request: class { constructor(url) { assert.equal(url, 'https://vpn-mini.6106730.xyz/api/mac-mini'); }
      async loadJSON() { if (fails) throw Error('offline'); assert.equal(this.onRedirect(), null); assert.equal(this.allowInsecureRequest, false); assert.equal(this.headers.Authorization, "Bearer synthetic-test-token-only"); this.response = {statusCode: 200}; return payload; } },
    Script: {name: () => 'Mac mini 监控', setWidget() {rendered=true;}, complete() {done=true;}}
  };
  assert(!source.includes('w.backgroundImage='), 'Metrics must remain in foreground for Clear mode');
  await vm.runInNewContext('(async()=>{' + source + '})()', sandbox);
  assert(rendered && done);assert(source.includes('w.addImage(renderPanel'), 'Foreground metrics required');assert(source.includes('c.opaque=false'), 'No opaque metric canvas');assert(source.includes('&refresh=1&family='), 'Tap refresh must preserve preview size'); return strings.join(' ');
}
(async () => {
  for (const family of ['small','medium','large']) {
    const result = await run(family, sample); assert(result.includes(family==='small'?'Mac mini':'已连接')); assert(!result.includes('NaN')); assert(result.includes('处理器'));
    assert((await run(family,null,sample,true)).includes('旧数据'));
    assert((await run(family,null,null,true)).includes('暂时无法连接'));
    assert((await run(family,{...sample,sampled_at: Date.now()/1000-3600})).includes('暂时无法连接'));
    assert((await run(family,{...sample,memory_total_bytes:0})).includes('暂时无法连接'));
    const missing = await run(family,{...sample,cpu_percent:null,temperature_c:null,fan_rpm:null}); assert(missing.includes('—'));
  }
  console.log('Passed: 3 sizes × live/offline/cache/stale/invalid/missing-sensor cases (mock Scriptable runtime; not iPhone layout verification).');
})().catch(e => {console.error(e);process.exit(1);});
