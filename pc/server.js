'use strict';
/**
 * JARVIS PC — tiny local server (no dependencies).
 * Binds to 127.0.0.1 only, serves the assistant UI and runs whitelisted Windows actions.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const engine = require('./lib/engine');
const sys = require('./lib/system');

const VERSION = '1.0.0';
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

// ------------------------------------------------------------------ server

var quitting = false;

var server = http.createServer(async function (req, res) {
  try {
    if (!localOnly(req)) { sendJson(res, 403, { ok: false, error: 'forbidden' }); return; }
    var url = new URL(req.url, 'http://127.0.0.1:' + PORT);
    var pathname = decodeURIComponent(url.pathname);
    var method = req.method || 'GET';

    if (pathname === '/api/state' && method === 'GET') {
      sendJson(res, 200, { ok: true, version: VERSION, platform: process.platform, host: os.hostname(), windows: sys.IS_WIN });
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

server.on('error', function (err) {
  if (err && err.code === 'EADDRINUSE') {
    console.log('JARVIS is already running at http://127.0.0.1:' + PORT + '/');
    process.exit(0);
  } else {
    console.error('JARVIS server error: ' + (err && err.message || err));
    process.exit(1);
  }
});

server.listen(PORT, HOST, function () {
  console.log('JARVIS PC ' + VERSION + ' is running at http://127.0.0.1:' + PORT + '/');
  console.log('Press Ctrl+C or close this window to stop.');
});
