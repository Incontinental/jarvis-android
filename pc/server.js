'use strict';
/**
 * JARVIS PC — tiny local server (no dependencies).
 * Binds to 127.0.0.1 only, serves the assistant UI and runs whitelisted Windows actions.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFile, execFileSync } = require('node:child_process');
const engine = require('./lib/engine');
const sys = require('./lib/system');
const wsLib = require('./lib/ws');
const live = require('./lib/live');
const agent = require('./lib/agent');
const proxyLib = require('./lib/proxy');

const VERSION = '1.4.0';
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
    case 'close_app': {
      var capp = plan.app || {};
      // JARVIS must never close itself in any way.
      if (plan.self || capp.id === 'jarvis') {
        return { ok: true, reply: 'خودمو نمی‌بندم! من هیچ‌وقت خودم یا سرورم رو نمی‌بندم؛ اگه می‌خوای پنجره‌م بسته بشه، خودت ضربدر بالای پنجره رو بزن.', action: 'close_app', refused: true };
      }
      var cl = await sys.closeApp(capp);
      if (cl.error === 'not-windows') return { ok: false, reply: 'بستن برنامه‌ها فقط روی ویندوز فعاله.', action: 'close_app' };
      if (!cl.ok) return { ok: false, reply: 'نتونستم پنجره‌های «' + (capp.label || 'برنامه') + '» رو ببندم.', action: 'close_app' };
      if (!cl.closed) return { ok: false, reply: 'پنجره‌ای از «' + (capp.label || 'برنامه') + '» باز نبود که ببندم.', action: 'close_app' };
      return { ok: true, reply: '«' + (capp.label || 'برنامه') + '» رو بستم (' + faNum(cl.closed) + ' پنجره).', action: 'close_app' };
    }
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

// ------------------------------------------------------------------ top-center orb overlay

// When the main window is minimized or closed, a small always-on-top «JARVIS Orb» panel opens at the
// top-center of the screen. It runs in a small Chrome/Edge app window served by this server and talks
// to the main page through BroadcastChannel (mirror mode) or runs its own Live bridge (voice mode).
var ORB_W = 360, ORB_H = 450;
var WIN_PS1 = path.join(__dirname, 'tools', 'win.ps1');
var overlay = { orb: null, orbId: null, mainVisible: true, timer: null, child: null, metrics: { oi: 39, ow: 16 } };

// The orb should look like a frameless panel hanging from the top edge of the screen, with no title bar
// and no close/maximize/minimize buttons. Chrome draws its own window buttons inside the app window,
// so the helper moves the window up by the browser frame overhead (the difference between the page's
// outer and inner size, measured by the orb page and reported to /api/overlay/metrics). The title bar
// then sits just above the top of the screen and only the page viewport is visible, flush with the top.
function orbPinArgs() {
  return ['-W', String(ORB_W), '-H', String(ORB_H), '-InsetY', String(overlay.metrics.oi), '-InsetX', String(overlay.metrics.ow)];
}

function findBrowserExe() {
  var pf = process.env.ProgramFiles || 'C:\\Program Files';
  var pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  var local = process.env.LOCALAPPDATA || '';
  var list = [
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe')
  ];
  if (local) list.push(path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  list.push(path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  list.push(path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  for (var i = 0; i < list.length; i++) {
    try { if (fs.existsSync(list[i])) return list[i]; } catch (e) {}
  }
  return '';
}

// Optional troubleshooting: set JARVIS_WINLOG to a file path to log every window-helper run there.
function winLog(action, text) {
  var file = process.env.JARVIS_WINLOG;
  if (!file) return;
  try { fs.appendFileSync(file, new Date().toISOString() + ' ' + action + ' ' + text + '\n'); } catch (e) {}
}

function runWinHelper(action, timeoutMs, extra) {
  return new Promise(function (resolve) {
    if (process.platform !== 'win32' || !fs.existsSync(WIN_PS1)) {
      winLog(action, 'skip platform=' + process.platform + ' ps1=' + fs.existsSync(WIN_PS1));
      resolve({ ok: false, out: '' });
      return;
    }
    try {
      var args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', WIN_PS1, '-Action', action].concat(extra || []);
      execFile('powershell.exe', args, { timeout: timeoutMs || 12000, windowsHide: true, maxBuffer: 262144 }, function (err, stdout, stderr) {
        var out = String(stdout || '').trim();
        winLog(action, 'err=' + (err ? (err.message + ' code=' + err.code + ' killed=' + err.killed + ' signal=' + err.signal) : 'none') + ' out=' + JSON.stringify(out) + ' stderr=' + JSON.stringify(String(stderr || '').trim().slice(0, 300)));
        resolve({ ok: !err, out: out });
      });
    } catch (e) { winLog(action, 'throw ' + (e && e.message)); resolve({ ok: false, out: '' }); }
  });
}

// Starts the browser as its own GUI process. windowsHide stays off for GUI apps: with it, a freshly started
// Chrome creates its first window hidden.
function spawnBrowser(file, args) {
  try {
    var c = spawn(file, args || [], { detached: true, stdio: 'ignore', windowsHide: false });
    c.on('error', function () {});
    c.unref();
    return c;
  } catch (e) { return null; }
}

function closeOrbWindow() {
  overlay.orb = null;
  overlay.orbId = null;
  overlay.child = null;
  if (process.platform === 'win32') runWinHelper('close-orb', 8000);
}

function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function spawnOrb(mode) {
  if (process.platform !== 'win32') return false;
  var exe = findBrowserExe();
  if (!exe) return false;
  // close any previous orb window first so only one panel exists, then open the new one and pin it.
  // Detach it before closing, so the closing panel's own "closed" report is not taken for an unexpected vanish.
  overlay.orb = null;
  overlay.orbId = null;
  overlay.child = null;
  await runWinHelper('close-orb', 6000);
  if (overlay.mainVisible) return false; // the main window came back while we were cleaning up
  var id = String(Date.now()) + '-' + Math.floor(Math.random() * 1000);
  var url = 'http://127.0.0.1:' + PORT + '/orb.html?mode=' + encodeURIComponent(mode) + '&id=' + encodeURIComponent(id);
  var args = ['--app=' + url, '--window-size=' + ORB_W + ',' + ORB_H];
  winLog('spawn', 'mode=' + mode + ' id=' + id);
  overlay.orb = mode;
  overlay.orbId = id;
  overlay.child = spawnBrowser(exe, args);
  var pinArgs = ['-WaitMs', '5000'].concat(orbPinArgs());
  runWinHelper('pin', 14000, pinArgs).then(async function (r) {
    // A Chrome that is still shutting down after its last window closed can swallow the first launch,
    // so when no panel was found, launch once more (only if this orb is still the one we want).
    if (r.ok && /^pinned/.test(r.out)) return;
    await wait(500);
    if (overlay.orbId !== id || overlay.mainVisible) return;
    overlay.child = spawnBrowser(exe, args);
    runWinHelper('pin', 14000, pinArgs);
  });
  return true;
}

function overlayClearTimer() {
  if (overlay.timer) { clearTimeout(overlay.timer); overlay.timer = null; }
}

function overlaySchedule(mode, delay) {
  overlayClearTimer();
  overlay.timer = setTimeout(function () {
    overlay.timer = null;
    if (overlay.mainVisible) return;
    if (overlay.orb === mode) return;
    spawnOrb(mode);
  }, delay);
  if (overlay.timer.unref) overlay.timer.unref();
}

// page: 'main' | 'orb'.  main events: visible | hidden | bye | active.
function overlayEvent(page, event, id) {
  winLog('event', page + ':' + event + ' id=' + (id || '-') + ' current=' + (overlay.orbId || '-') + ' orb=' + (overlay.orb || '-') + ' mainVisible=' + overlay.mainVisible);
  if (page === 'orb') {
    // only the orb window that is still current may report itself closed (an old one closing during a hand-over is ignored)
    if (event === 'closed' && (!id || id === overlay.orbId)) {
      overlay.orb = null;
      overlay.orbId = null;
      overlay.child = null;
      // The panel vanished while the main window is still away (crash, accidental close): bring it back after a pause.
      // A normal restore makes the main page visible first, which cancels this pending timer.
      if (!overlay.mainVisible) overlaySchedule('mirror', 2500);
    }
    return { ok: true };
  }
  if (event === 'visible') {
    overlay.mainVisible = true;
    overlayClearTimer();
    if (overlay.orb) closeOrbWindow();
  } else if (event === 'hidden') {
    overlay.mainVisible = false;
    overlaySchedule('mirror', 700);
  } else if (event === 'bye') {
    if (overlay.mainVisible) return { ok: true };
    // the stop phrase closed the conversation while the window is away: hand over to the voice orb
    overlaySchedule(aiStatus().ok ? 'voice' : 'mirror', 1400);
  } else if (event === 'active') {
    // JARVIS was called again while hidden: cancel a pending hand-over to the voice orb
    overlayClearTimer();
  } else {
    return { ok: false, error: 'bad-event' };
  }
  return { ok: true, orb: overlay.orb, mainVisible: overlay.mainVisible };
}

async function overlayRestore() {
  // called when the orb is clicked: bring the main window back (or reopen it if it was closed)
  var r = await runWinHelper('restore-main', 8000);
  if (r.ok && /^restored/.test(r.out)) return { ok: true, how: 'restored' };
  var exe = findBrowserExe();
  if (exe) {
    spawnBrowser(exe, ['--app=http://127.0.0.1:' + PORT + '/?main=1', '--window-size=1100,820']);
    // a fresh Chrome remembers the last window size (often the small orb), so make sure the main window is full-sized
    await runWinHelper('frame-main', 12000, ['-WaitMs', '7000']);
    return { ok: true, how: 'reopened' };
  }
  return { ok: false, error: 'no-browser' };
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

    if (pathname === '/api/overlay' && method === 'GET') {
      sendJson(res, 200, { ok: true, orb: overlay.orb, mainVisible: overlay.mainVisible });
      return;
    }

    if (pathname === '/api/overlay/event' && method === 'POST') {
      var oraw = await readBody(req, 4096);
      var odata = null;
      try { odata = JSON.parse(oraw || '{}'); } catch (e) { odata = null; }
      if (!odata || typeof odata !== 'object') { sendJson(res, 400, { ok: false, error: 'bad-body' }); return; }
      var ores = overlayEvent(odata.page === 'orb' ? 'orb' : 'main', typeof odata.event === 'string' ? odata.event : '', typeof odata.id === 'string' ? odata.id : '');
      sendJson(res, 200, ores);
      return;
    }

    if (pathname === '/api/overlay/restore' && method === 'POST') {
      var orest = await overlayRestore();
      sendJson(res, 200, orest);
      return;
    }

    if (pathname === '/api/overlay/metrics' && method === 'POST') {
      // the orb page reports how much taller/wider the browser window is than the page itself
      // (outer - inner). The orb is re-pinned once if that differs from the current assumption, so the
      // native title bar is hidden above the screen edge on any DPI/title-bar size.
      var mraw = await readBody(req, 1024);
      var mdata = null;
      try { mdata = JSON.parse(mraw || '{}'); } catch (e) { mdata = null; }
      var moi = Math.round(Number(mdata && mdata.oi)), mow = Math.round(Number(mdata && mdata.ow));
      if (!mdata || !isFinite(moi) || !isFinite(mow) || moi < 0 || mow < 0) { sendJson(res, 400, { ok: false, error: 'bad-metrics' }); return; }
      moi = Math.min(160, moi); mow = Math.min(80, mow);
      var mchanged = (moi !== overlay.metrics.oi || mow !== overlay.metrics.ow);
      overlay.metrics.oi = moi; overlay.metrics.ow = mow;
      winLog('metrics', 'oi=' + moi + ' ow=' + mow + ' changed=' + mchanged + ' orb=' + (overlay.orb || '-'));
      if (mchanged && overlay.orb && !overlay.mainVisible && process.platform === 'win32') {
        runWinHelper('pin', 10000, ['-WaitMs', '1200'].concat(orbPinArgs()));
      }
      sendJson(res, 200, { ok: true, oi: overlay.metrics.oi, ow: overlay.metrics.ow });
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
