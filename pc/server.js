'use strict';
/**
 * JARVIS PC — tiny local server (no dependencies).
 * Binds to 127.0.0.1 only, serves the assistant UI and runs whitelisted Windows actions.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFileSync } = require('node:child_process');
const engine = require('./lib/engine');
const sys = require('./lib/system');
const wsLib = require('./lib/ws');
const live = require('./lib/live');
const agent = require('./lib/agent');
const proxyLib = require('./lib/proxy');

const VERSION = '1.2.0';
const PORT = parseInt(process.env.JARVIS_PORT || '8765', 10);
const HOST = '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const ENGINE_FILE = path.join(__dirname, 'lib', 'engine.js');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

// ------------------------------------------------------------------ reply text helpers

function faNum(n) {
  return String(n).replace(/[0-9]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[Number(d)]; });
}

function faTime(d) {
  try {
    return new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  } catch (e) {
    return faNum(String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'));
  }
}

function faDate(d) {
  try {
    var parts = new Intl.DateTimeFormat('fa-IR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).formatToParts(d);
    var get = function (type) { var p = parts.filter(function (x) { return x.type === type; })[0]; return p ? p.value : ''; };
    return get('weekday') + ' ' + get('day') + ' ' + get('month') + ' ' + get('year');
  } catch (e) {
    try { return d.toLocaleDateString('fa-IR'); } catch (e2) { return ''; }
  }
}

function googleSearchUrl(q) {
  return 'https://www.google.com/search?q=' + encodeURIComponent(q);
}

function baseReply(text) {
  return { ok: true, reply: text, action: null };
}

// ------------------------------------------------------------------ plan execution

async function executePlan(plan) {
  switch (plan.type) {
    case 'empty':
      return { ok: false, reply: 'چیزی نشنیدم؛ یه بار دیگه بگو.', action: null };
    case 'greeting':
      return baseReply('سلام! در خدمتم؛ چی کار کنم برات؟');
    case 'identity':
      return baseReply('من جارویس هستم؛ دستیار صوتی کامپیوترت. بگو «کمک» تا لیست کارهایی که بلدم رو بگم.');
    case 'help':
      return baseReply(engine.HELP);
    case 'time':
      return baseReply('الان ساعت ' + faTime(new Date()) + ' دقیقه‌ست.');
    case 'date':
      return baseReply('امروز ' + faDate(new Date()) + ' ـه.');
    case 'battery': {
      var b = await sys.battery();
      if (!b.ok) return { ok: false, reply: 'باتری پیدا نکردم؛ احتمالاً این کامپیوتر باتری نداره.', action: null };
      return baseReply('شارژ باتری ' + faNum(b.percent) + ' درصده' + (b.charging ? ' و در حال شارژه.' : '.'));
    }
    case 'volume': {
      var r = await sys.volume(plan.dir, plan.steps);
      if (!r.ok) return { ok: false, reply: 'نتونستم صدا رو تنظیم کنم.', action: 'volume' };
      if (plan.dir === 'mute') return { ok: true, reply: 'بی‌صدا شد.', action: 'volume' };
      if (plan.dir === 'unmute') return { ok: true, reply: 'صدا رو وصل کردم.', action: 'volume' };
      return { ok: true, reply: 'صدا رو ' + (plan.dir === 'down' ? 'کم کردم' : 'زیاد کردم') + ' (' + faNum(plan.steps || 3) + ' پله).', action: 'volume' };
    }
    case 'media': {
      var m = await sys.media(plan.key);
      if (!m.ok) return { ok: false, reply: 'نتونستم کلید مدیا رو بزنم.', action: 'media' };
      var texts = { next: 'آهنگ بعدی.', prev: 'آهنگ قبلی.', stop: 'پخش رو نگه داشتم.', playpause: 'کلید پخش/توقف رو زدم.' };
      return { ok: true, reply: texts[plan.key] || 'انجام شد.', action: 'media' };
    }
    case 'lock': {
      var l = await sys.lock();
      return { ok: l.ok, reply: l.ok ? 'قفلش کردم.' : 'نتونستم قفل کنم.', action: 'lock' };
    }
    case 'show_desktop': {
      var sd = await sys.showDesktop();
      return { ok: sd.ok, reply: sd.ok ? 'دسکتاپ رو نشون دادم.' : 'نتونستم دسکتاپ رو نشون بدم.', action: 'show_desktop' };
    }
    case 'screenshot': {
      var sc = await sys.screenshot();
      if (!sc.ok) return { ok: false, reply: 'نتونستم اسکرین‌شات بگیرم.', action: 'screenshot' };
      return { ok: true, reply: 'اسکرین‌شات گرفتم و توی پوشهٔ Pictures/JARVIS ذخیره کردم.', action: 'screenshot', detail: sc.file };
    }
    case 'search': {
      var q = (plan.query || '').trim();
      if (!q) return { ok: false, reply: 'چی رو جستجو کنم؟', action: null };
      var su = await sys.openUrl(googleSearchUrl(q));
      return { ok: su.ok, reply: su.ok ? 'دارم «' + q + '» رو توی گوگل جستجو می‌کنم.' : 'نتونستم مرورگر رو باز کنم.', action: 'search' };
    }
    case 'open_url': {
      var ou = await sys.openUrl(plan.url);
      return { ok: ou.ok, reply: ou.ok ? '«' + (plan.label || plan.url) + '» رو باز کردم.' : 'نتونستم «' + (plan.label || plan.url) + '» رو باز کنم.', action: 'open_url' };
    }
    case 'open_app': {
      var app = plan.app || {};
      var oa = await sys.openApp(app);
      if (oa.ok) return { ok: true, reply: '«' + (app.label || 'برنامه') + '» رو باز کردم.', action: 'open_app' };
      if (oa.error === 'not-windows') return { ok: false, reply: 'اجرای دستورهای ویندوزی فقط روی ویندوز فعاله.', action: 'open_app' };
      return { ok: false, reply: 'نتونستم «' + (app.label || 'برنامه') + '» رو پیدا کنم و بازش کنم؛ شاید نصب نیست.', action: 'open_app' };
    }
    case 'shutdown': {
      var sh = await sys.power('shutdown');
      return sh.ok
        ? { ok: true, reply: 'باشه، ۳۰ ثانیهٔ دیگه کامپیوتر خاموش می‌شه. اگه منصرف شدی بگو «خاموشی رو لغو کن».', action: 'shutdown' }
        : { ok: false, reply: 'نتونستم دستور خاموش شدن رو بدم.', action: 'shutdown' };
    }
    case 'restart': {
      var rs = await sys.power('restart');
      return rs.ok
        ? { ok: true, reply: 'باشه، ۳۰ ثانیهٔ دیگه کامپیوتر ری‌استارت می‌شه. برای لغو بگو «خاموشی رو لغو کن».', action: 'restart' }
        : { ok: false, reply: 'نتونستم دستور ری‌استارت رو بدم.', action: 'restart' };
    }
    case 'cancel_power': {
      var cp = await sys.power('cancel');
      return cp.ok
        ? { ok: true, reply: 'باشه، خاموشی/ری‌استارت لغو شد.', action: 'cancel_power' }
        : { ok: false, reply: 'خاموشیِ در انتظاری نبود که لغو بشه.', action: 'cancel_power' };
    }
    case 'sleep': {
      var sl = await sys.power('sleep');
      return { ok: sl.ok, reply: sl.ok ? 'باشه، می‌رم به حالت خواب. شب بخیر!' : 'نتونستم کامپیوتر رو به خواب ببرم.', action: 'sleep' };
    }
    default:
      return { ok: false, reply: 'این یکی رو بلد نیستم. بگو «کمک» تا بگم چه کارهایی از دستم برمیاد.', action: null };
  }
}

// ------------------------------------------------------------------ AI tool execution

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// Called by the Live bridge: the model sends one Persian command, we run it locally.
async function executeTool(command) {
  var text = String(command == null ? '' : command).trim().slice(0, 600);
  if (!text) {
    return { ok: false, plan: 'empty', reply: 'دستور خالی بود و کاری انجام ندادم. لازم نبود run_command صدا بزنی؛ اگر کاربر فقط احوال‌پرسی کرد، خودت کوتاه جواب بده.' };
  }
  var plan = engine.parse(text);
  if (plan.type === 'empty' || plan.type === 'unknown') {
    return {
      ok: false,
      plan: plan.type,
      reply: 'این دستور رو نشناختم و انجامش ندادم. اگر احوال‌پرسی یا سؤال عمومی بود که لازم نبود run_command صدا بزنی؛ خودت جواب بده. اگر دستور بود، از کاربر بخواه همان کار را ساده‌تر و در یک جمله واحد بگه یا بگه «کمک».'
    };
  }
  // small safety pause so rapid repeated tool calls cannot flood key presses
  await sleep(40);
  var result = await executePlan(plan);
  return { ok: !!result.ok, reply: result.reply, plan: plan.type, detail: result.detail || null };
}

// Agent tools: anything run_command does not cover is done with real local capabilities.
async function executeAgentTool(name, args) {
  args = args && typeof args === 'object' ? args : {};
  if (name === 'run_powershell') {
    var r = await agent.runPowerShell(args.command);
    return { ok: !!r.ok, reply: r.reply, plan: 'agent:powershell' };
  }
  if (name === 'type_text') {
    var t = await agent.typeText(args.text);
    return { ok: !!t.ok, reply: t.reply, plan: 'agent:type' };
  }
  if (name === 'press_keys') {
    var k = await agent.pressKeys(args.keys);
    return { ok: !!k.ok, reply: k.reply, plan: 'agent:keys' };
  }
  if (name === 'web_fetch') {
    var w = await agent.fetchUrl(args.url);
    return { ok: !!w.ok, reply: w.reply, plan: 'agent:web' };
  }
  return { ok: false, reply: 'این ابزار ناشناخته‌ست و اجرا نشد.', plan: 'agent' };
}

// ------------------------------------------------------------------ http helpers

function localOnly(req) {
  var h = String(req.headers.host || '').toLowerCase();
  var allowed = ['127.0.0.1:' + PORT, 'localhost:' + PORT, '[::1]:' + PORT];
  if (allowed.indexOf(h) < 0) return false;
  var o = req.headers.origin;
  if (o && allowed.map(function (x) { return 'http://' + x; }).indexOf(String(o).toLowerCase()) < 0) return false;
  return true;
}

function sendJson(res, status, obj) {
  var body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise(function (resolve) {
    var chunks = [];
    var size = 0;
    var done = false;
    req.on('data', function (c) {
      if (done) return;
      size += c.length;
      if (size > limit) { done = true; resolve(null); try { req.destroy(); } catch (e) {} return; }
      chunks.push(c);
    });
    req.on('end', function () { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', function () { if (!done) { done = true; resolve(null); } });
  });
}

function serveFile(res, file, method) {
  fs.readFile(file, function (err, data) {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    var type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer'
    });
    res.end(method === 'HEAD' ? undefined : data);
  });
}

var CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function serveHtml(res, file, method) {
  fs.readFile(file, function (err, data) {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer'
    });
    res.end(method === 'HEAD' ? undefined : data);
  });
}

// ------------------------------------------------------------------ AI status + live socket

function aiStatus() {
  var cfg = live.loadConfig();
  if (!cfg.key) return { ok: false, reason: 'no-key', model: null, voice: null };
  if (typeof WebSocket !== 'function') return { ok: false, reason: 'old-node', model: cfg.model, voice: cfg.voice };
  return { ok: true, reason: '', model: cfg.model, voice: cfg.voice };
}

var liveClients = new Set();

function handleLiveConnection(conn) {
  liveClients.add(conn);
  var bridge = null;
  var send = function (obj) {
    if (!conn.closed) conn.sendText(JSON.stringify(obj));
  };
  var hb = setInterval(function () {
    if (conn.closed) return;
    conn.isAlive = false;
    conn.ping();
    setTimeout(function () { if (!conn.closed && !conn.isAlive) conn.terminate(); }, 15000).unref();
  }, 25000);
  if (hb.unref) hb.unref();
  conn.on('message', function (data, isBinary) {
    if (isBinary || !bridge) return;
    try { bridge.handleClient(data); } catch (e) {}
  });
  conn.on('close', function () {
    clearInterval(hb);
    liveClients.delete(conn);
    if (bridge) { try { bridge.stop(); } catch (e) {} }
  });
  // reload config for every session so dropping a new key/model works without restart
  bridge = live.createBridge({
    config: live.loadConfig(),
    execute: executeTool,
    runTool: executeAgentTool,
    send: send,
    onClose: function () { try { if (!conn.closed) conn.close(1000, 'closed'); } catch (e) {} }
  });
  bridge.start();
}

function handleUpgrade(req, socket, head) {
  socket.on('error', function () { try { socket.destroy(); } catch (e) {} });
  var refuse = function (code, text) {
    try { socket.write('HTTP/1.1 ' + code + ' ' + text + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); } catch (e) {}
    try { socket.destroy(); } catch (e) {}
  };
  try {
    var pathname = '';
    try { pathname = new URL(req.url, 'http://127.0.0.1:' + PORT).pathname; } catch (e) { pathname = ''; }
    if (pathname !== '/live') { refuse(404, 'Not Found'); return; }
    if (!localOnly(req)) { refuse(403, 'Forbidden'); return; }
    var up = String(req.headers.upgrade || '').toLowerCase();
    var keyHdr = req.headers['sec-websocket-key'];
    var ver = String(req.headers['sec-websocket-version'] || '');
    if (up !== 'websocket' || !keyHdr || ver !== '13') { refuse(400, 'Bad Request'); return; }
    var conn = wsLib.accept(req, socket, head);
    handleLiveConnection(conn);
  } catch (e) {
    refuse(400, 'Bad Request');
  }
}

// ------------------------------------------------------------------ server

var quitting = false;

var server = http.createServer(async function (req, res) {
  try {
    if (!localOnly(req)) { sendJson(res, 403, { ok: false, error: 'forbidden' }); return; }
    var url = new URL(req.url, 'http://127.0.0.1:' + PORT);
    var pathname = decodeURIComponent(url.pathname);
    var method = req.method || 'GET';

    if (pathname === '/api/state' && method === 'GET') {
      var aiInfo = aiStatus();
      sendJson(res, 200, {
        ok: true, version: VERSION, platform: process.platform, host: os.hostname(), windows: sys.IS_WIN,
        ai: aiInfo.ok, aiReason: aiInfo.reason, aiModel: aiInfo.model, aiVoice: aiInfo.voice
      });
      return;
    }

    if (pathname === '/api/command' && method === 'POST') {
      var raw = await readBody(req, 16384);
      if (raw == null) { sendJson(res, 413, { ok: false, reply: 'متن خیلی طولانیه.', action: null }); return; }
      var data = null;
      try { data = JSON.parse(raw); } catch (e) { data = null; }
      var text = data && typeof data.text === 'string' ? data.text.slice(0, 600) : '';
      var plan = engine.parse(text);
      // small per-command safety pause so rapid repeated requests cannot flood key presses
      await new Promise(function (r) { setTimeout(r, 40); });
      var result = await executePlan(plan);
      sendJson(res, 200, {
        ok: !!result.ok,
        reply: result.reply,
        action: result.action || null,
        plan: plan.type,
        detail: result.detail || null
      });
      return;
    }

    if (pathname === '/api/quit' && method === 'POST') {
      sendJson(res, 200, { ok: true });
      if (!quitting) {
        quitting = true;
        setTimeout(function () { process.exit(0); }, 200);
      }
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') { sendJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }

    if (pathname === '/' || pathname === '/index.html') { serveHtml(res, path.join(PUBLIC_DIR, 'index.html'), method); return; }
    if (pathname === '/engine.js') { serveFile(res, ENGINE_FILE, method); return; }
    if (pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }

    // static files inside public/
    var rel = pathname.replace(/^\/+/, '');
    var target = path.resolve(PUBLIC_DIR, rel);
    if (target.indexOf(PUBLIC_DIR + path.sep) !== 0) { res.writeHead(403); res.end('Forbidden'); return; }
    if (path.extname(target) === '.html') { serveHtml(res, target, method); return; }
    serveFile(res, target, method);
  } catch (e) {
    try { sendJson(res, 500, { ok: false, error: 'server-error' }); } catch (e2) {}
  }
});

server.on('upgrade', handleUpgrade);

server.on('error', function (err) {
  if (err && err.code === 'EADDRINUSE') {
    console.log('JARVIS is already running at http://127.0.0.1:' + PORT + '/');
    process.exit(0);
  } else {
    console.error('JARVIS server error: ' + (err && err.message || err));
    process.exit(1);
  }
});

// ------------------------------------------------------------------ proxy auto-detect + start

// Node only routes fetch/WebSocket through a proxy when the proxy env vars exist at process start.
// Find a local proxy that can reach Google (VPN/filter-breaker apps) and re-launch once with those vars.
function bootstrapProxy(proxy) {
  if (!proxy || process.platform !== 'win32') return false;
  if (process.env.JARVIS_PROXY_CHILD === '1' || process.env.JARVIS_NO_PROXY_BOOTSTRAP === '1') return false;
  if (process.env.NODE_USE_ENV_PROXY === '1' && (process.env.HTTPS_PROXY || process.env.https_proxy)) return false;
  var child;
  try {
    child = spawn(process.execPath, [process.argv[1]].concat(process.argv.slice(2)), {
      env: Object.assign({}, process.env, {
        NODE_USE_ENV_PROXY: '1',
        HTTPS_PROXY: proxy,
        HTTP_PROXY: proxy,
        https_proxy: proxy,
        http_proxy: proxy,
        NO_PROXY: '127.0.0.1,localhost,::1',
        JARVIS_PROXY_CHILD: '1'
      }),
      stdio: 'inherit',
      windowsHide: false
    });
  } catch (e) {
    return false;
  }
  console.log('Using local proxy ' + proxy + ' for Gemini Live.');
  // The launcher stays alive as a thin supervisor: the child inherits this console, so its logs
  // remain visible and closing the window stops both. (A launcher that exits immediately would
  // take the child down with it on some Windows setups.)
  var exited = false;
  child.once('error', function () {
    if (!exited) { exited = true; listenNow(); }
  });
  child.once('exit', function (code, signal) {
    if (exited) return;
    exited = true;
    if (code && code !== 0) console.error('JARVIS stopped unexpectedly (exit ' + code + ').');
    process.exit(code || 0);
  });
  return true;
}

function listenNow() {
  server.listen(PORT, HOST, function () {
    var st = aiStatus();
    console.log('JARVIS PC ' + VERSION + ' is running at http://127.0.0.1:' + PORT + '/');
    if (st.ok) console.log('Gemini Live is enabled (model: ' + st.model + ', voice: ' + st.voice + ').');
    else if (st.reason === 'old-node') console.log('Gemini key found, but Node.js ' + process.versions.node + ' has no built-in WebSocket; AI mode needs Node 22+. Running classic mode.');
    else console.log('Gemini key not found; classic mode only. Save your key in ' + path.join(os.homedir(), '.jarvis', 'gemini.key') + ' to enable AI.');
    console.log('Press Ctrl+C or close this window to stop.');
  });
}

var bootCfg = live.loadConfig();
if (bootCfg.key && typeof WebSocket === 'function') {
  // Probe local proxies in parallel (JARVIS_PROXY / env proxy / Windows system proxy / local listening ports).
  proxyLib.findWorkingProxy({ excludePort: PORT }).then(function (proxy) {
    if (!bootstrapProxy(proxy)) listenNow();
  }).catch(function () { listenNow(); });
} else {
  listenNow();
}
