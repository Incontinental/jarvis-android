'use strict';
/**
 * JARVIS PC — local proxy discovery (no dependencies).
 * Gemini Live must go through a working HTTP proxy when the user runs a VPN/filter-breaker.
 * Node only honours proxy env vars that exist at process start, so before listening the server
 * finds a local proxy that can open a CONNECT tunnel to Google and re-launches itself with it.
 */
const net = require('node:net');
const { execFileSync } = require('node:child_process');

const CONNECT_HOST = 'generativelanguage.googleapis.com';
const CONNECT_PORT = 443;
const CONNECT_TIMEOUT_MS = 4000;

// Typical local proxy ports, tried first (v2rayN, Clash, Arman VPN, ...).
const KNOWN_PROXY_PORTS = [20808, 10808, 10809, 10810, 10811, 10820, 7890, 7897, 1080, 8889, 20171, 20172, 12334, 8080, 8118, 9050, 1081, 2080, 20170, 7891, 9090, 6152, 6153];

// "http://127.0.0.1:1080" or "host:port" (Windows ProxyServer may be "http=...;https=...") -> "http://host:port", or ''
function parseProxyServer(value) {
  var v = String(value || '').trim();
  if (!v) return '';
  if (v.indexOf('=') >= 0) {
    var map = {};
    v.split(';').forEach(function (part) {
      var i = part.indexOf('=');
      if (i > 0) map[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
    });
    v = map.https || map.http || ''; // SOCKS entries are skipped: Node's env proxy only speaks HTTP
  }
  if (!v) return '';
  var m = /^(?:(https?|socks[45]?):\/\/)?([A-Za-z0-9.\-]+):(\d{1,5})$/.exec(v);
  if (!m) return '';
  if (m[1] && !/^https?$/i.test(m[1])) return '';
  var port = parseInt(m[3], 10);
  if (!(port > 0 && port < 65536)) return '';
  return 'http://' + m[2] + ':' + port;
}

function readSystemProxy() {
  if (process.platform !== 'win32') return '';
  try {
    var out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], { encoding: 'utf8', windowsHide: true, timeout: 4000 });
    var en = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/.exec(out);
    if (!en || parseInt(en[1], 16) !== 1) return '';
    var srv = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/.exec(out);
    return srv ? parseProxyServer(srv[1]) : '';
  } catch (e) {
    return '';
  }
}

// Can this HTTP proxy open a tunnel to Google? Resolves true only on "200" to CONNECT.
function probeConnect(host, port, timeoutMs) {
  return new Promise(function (resolve) {
    var settled = false;
    var sock = net.connect({ host: host, port: port });
    var done = function (ok) {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch (e) {}
      resolve(!!ok);
    };
    sock.setTimeout(timeoutMs || CONNECT_TIMEOUT_MS, function () { done(false); });
    sock.on('connect', function () {
      try {
        sock.write('CONNECT ' + CONNECT_HOST + ':' + CONNECT_PORT + ' HTTP/1.1\r\nHost: ' + CONNECT_HOST + ':' + CONNECT_PORT + '\r\nProxy-Connection: keep-alive\r\n\r\n');
      } catch (e) { done(false); }
    });
    var buf = '';
    sock.on('data', function (d) {
      buf += d.toString('latin1');
      if (buf.length > 2048) { done(false); return; }
      var i = buf.indexOf('\r\n');
      if (i < 0) return;
      done(/^HTTP\/1\.[01]\s+200\b/.test(buf.slice(0, i).trim()));
    });
    sock.on('error', function () { done(false); });
    sock.on('close', function () { done(false); });
  });
}

// Ports on 127.0.0.1 that are listening right now (from netstat), known proxy ports first.
function listLocalProxyPorts(excludePort) {
  if (process.platform !== 'win32') return [];
  var out = '';
  try { out = execFileSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true, timeout: 6000 }); } catch (e) { return []; }
  var ports = [];
  out.split(/\r?\n/).forEach(function (line) {
    var m = /^\s*TCP\s+127\.0\.0\.1:(\d+)\s+\S+\s+LISTENING\s+\d+\s*$/i.exec(line);
    if (!m) return;
    var p = parseInt(m[1], 10);
    if (!p || p === excludePort || ports.indexOf(p) >= 0) return;
    ports.push(p);
  });
  ports.sort(function (a, b) {
    var ia = KNOWN_PROXY_PORTS.indexOf(a);
    var ib = KNOWN_PROXY_PORTS.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a - b;
  });
  return ports;
}

// Ordered candidate list: JARVIS_PROXY env -> HTTPS_PROXY/HTTP_PROXY env -> Windows system proxy -> local listening ports.
function proxyCandidates(opts) {
  opts = opts || {};
  var env = opts.env || process.env;
  var list = [];
  var add = function (p) { p = parseProxyServer(p); if (p && list.indexOf(p) < 0) list.push(p); };
  add(env.JARVIS_PROXY || '');
  add(env.HTTPS_PROXY || env.https_proxy || '');
  add(env.HTTP_PROXY || env.http_proxy || '');
  var sys = Object.prototype.hasOwnProperty.call(opts, 'systemProxy') ? opts.systemProxy : readSystemProxy();
  if (sys) add(sys);
  var ports = opts.localPorts || listLocalProxyPorts(opts.excludePort);
  (ports || []).forEach(function (p) { if (/^\d+$/.test(String(p))) add('http://127.0.0.1:' + p); });
  return list;
}

// Probe every candidate in parallel; the first one by priority that tunnels to Google wins. '' if none works.
function findWorkingProxy(opts) {
  opts = opts || {};
  var list = proxyCandidates(opts);
  if (!list.length) return Promise.resolve('');
  var timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : CONNECT_TIMEOUT_MS;
  return Promise.all(list.map(function (url) {
    var u;
    try { u = new URL(url); } catch (e) { return Promise.resolve(false); }
    return probeConnect(u.hostname, parseInt(u.port, 10) || 80, timeoutMs);
  })).then(function (results) {
    for (var i = 0; i < list.length; i++) if (results[i]) return list[i];
    return '';
  }, function () { return ''; });
}

module.exports = {
  CONNECT_HOST: CONNECT_HOST,
  CONNECT_PORT: CONNECT_PORT,
  CONNECT_TIMEOUT_MS: CONNECT_TIMEOUT_MS,
  KNOWN_PROXY_PORTS: KNOWN_PROXY_PORTS,
  parseProxyServer: parseProxyServer,
  readSystemProxy: readSystemProxy,
  probeConnect: probeConnect,
  listLocalProxyPorts: listLocalProxyPorts,
  proxyCandidates: proxyCandidates,
  findWorkingProxy: findWorkingProxy
};
