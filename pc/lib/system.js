'use strict';
/**
 * JARVIS PC — Windows actions. Every function returns a Promise and never throws;
 * failures come back as { ok: false, error }.
 */
const { spawn, execFile } = require('node:child_process');

const IS_WIN = process.platform === 'win32';

function clean(s) {
  return String(s == null ? '' : s).replace(/['"\u0060$\r\n;|&<>]/g, '').trim();
}

function runFile(file, args, timeoutMs) {
  return new Promise(function (resolve) {
    try {
      execFile(file, args || [], { timeout: timeoutMs || 15000, windowsHide: true, maxBuffer: 1024 * 1024 }, function (err, stdout, stderr) {
        resolve({
          ok: !err,
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || '').trim(),
          error: err ? String(err.message || err) : ''
        });
      });
    } catch (e) {
      resolve({ ok: false, code: 1, stdout: '', stderr: '', error: String(e && e.message || e) });
    }
  });
}

function ps(script, timeoutMs) {
  return runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], timeoutMs || 20000);
}

function detached(file, args) {
  try {
    var c = spawn(file, args || [], { detached: true, stdio: 'ignore', windowsHide: true });
    c.on('error', function () {});
    c.unref();
    return true;
  } catch (e) { return false; }
}

function guard() {
  if (!IS_WIN) return { ok: false, error: 'not-windows' };
  return null;
}

/** Focus the console session so media keys / overlays stay out of trouble when run from a service-like shell. */
function launch(command) {
  return ps('Start-Process -FilePath ' + command + ' -ErrorAction Stop | Out-Null', 12000);
}

function quote(s) { return "'" + clean(s) + "'"; }

function searchStartMenu(terms) {
  var safeTerms = (terms || []).map(clean).filter(Boolean);
  if (!safeTerms.length) return Promise.resolve({ ok: false, code: 3 });
  var list = '@(' + safeTerms.map(function (t) { return quote(t); }).join(',') + ')';
  var script = [
    '$terms = ' + list,
    '$dirs = @("$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs", "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs")',
    '$links = @()',
    'foreach ($d in $dirs) { if (Test-Path $d) { $links += Get-ChildItem -Path $d -Recurse -Include *.lnk,*.url -ErrorAction SilentlyContinue } }',
    '$hit = $null',
    'foreach ($term in $terms) {',
    '  $m = $links | Where-Object { $_.Name.ToLower().Contains($term.ToLower()) } | Sort-Object { $_.Name.Length } | Select-Object -First 1',
    '  if ($m) { $hit = $m; break }',
    '}',
    'if ($hit) { Start-Process -FilePath $hit.FullName -ErrorAction Stop | Out-Null; Write-Output $hit.FullName; exit 0 }',
    'exit 3'
  ].join('; ');
  return ps(script, 15000);
}

async function openApp(app) {
  var g = guard(); if (g) return g;
  if (!app) return { ok: false, error: 'no-app' };
  try {
    if (app.browser) {
      var r0 = await launch('"https://www.google.com"');
      return { ok: r0.ok, via: 'default-browser', error: r0.error };
    }
    if (app.uri) {
      var r1 = await launch(quote(app.uri));
      if (r1.ok) return { ok: true, via: app.uri };
    }
    var exes = app.exes || [];
    for (var i = 0; i < exes.length; i++) {
      var r2 = await launch(quote(exes[i]));
      if (r2.ok) return { ok: true, via: exes[i] };
    }
    var found = await searchStartMenu(app.terms || app.names || []);
    if (found.ok) return { ok: true, via: found.stdout };
    return { ok: false, error: 'not-found' };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

async function openUrl(url) {
  var g = guard(); if (g) return g;
  var u = clean(url);
  if (!/^https?:\/\/[^\s]+$/i.test(u)) return { ok: false, error: 'bad-url' };
  var r = await launch('"' + u + '"');
  return { ok: r.ok, error: r.error };
}

/** Sends a virtual key press a number of times using user32 keybd_event. */
function pressKey(vk, times) {
  var n = Math.max(1, Math.min(20, parseInt(times, 10) || 1));
  var script = [
    '$sig = \'[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);\'',
    '$k = Add-Type -MemberDefinition $sig -Name JarvisKey -Namespace JarvisNative -PassThru',
    'for ($i = 0; $i -lt ' + n + '; $i++) {',
    '  $k::keybd_event(' + vk + ', 0, 0, [UIntPtr]::Zero)',
    '  $k::keybd_event(' + vk + ', 0, 2, [UIntPtr]::Zero)',
    '  Start-Sleep -Milliseconds 70',
    '}'
  ].join('; ');
  return ps(script, 15000);
}

var VK = {
  VOLUME_MUTE: '0xAD', VOLUME_DOWN: '0xAE', VOLUME_UP: '0xAF',
  MEDIA_NEXT: '0xB0', MEDIA_PREV: '0xB1', MEDIA_STOP: '0xB2', MEDIA_PLAY_PAUSE: '0xB3'
};

async function volume(dir, steps) {
  var g = guard(); if (g) return g;
  if (dir === 'mute' || dir === 'unmute') return pressKey(VK.VOLUME_MUTE, 1);
  if (dir === 'down') return pressKey(VK.VOLUME_DOWN, steps || 3);
  return pressKey(VK.VOLUME_UP, steps || 3);
}

async function media(key) {
  var g = guard(); if (g) return g;
  var vk = VK.MEDIA_PLAY_PAUSE;
  if (key === 'next') vk = VK.MEDIA_NEXT;
  else if (key === 'prev') vk = VK.MEDIA_PREV;
  else if (key === 'stop') vk = VK.MEDIA_STOP;
  return pressKey(vk, 1);
}

async function lock() {
  var g = guard(); if (g) return g;
  var ok = detached('rundll32.exe', ['user32.dll,LockWorkStation']);
  return { ok: ok };
}

async function showDesktop() {
  var g = guard(); if (g) return g;
  return ps('(New-Object -ComObject Shell.Application).ToggleDesktop()', 10000);
}

async function screenshot() {
  var g = guard(); if (g) return g;
  var script = [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    '$b = [System.Windows.Forms.SystemInformation]::VirtualScreen',
    '$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
    '$g = [System.Drawing.Graphics]::FromImage($bmp)',
    '$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)',
    '$dir = Join-Path $env:USERPROFILE "Pictures\\JARVIS"',
    'New-Item -ItemType Directory -Force -Path $dir | Out-Null',
    '$file = Join-Path $dir ("screenshot-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".png")',
    '$bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)',
    '$g.Dispose(); $bmp.Dispose()',
    'Write-Output $file'
  ].join('; ');
  var r = await ps(script, 20000);
  return { ok: r.ok && !!r.stdout, file: r.stdout, error: r.error };
}

async function battery() {
  var g = guard(); if (g) return g;
  var script = '$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; if ($b) { Write-Output ($b.EstimatedChargeRemaining.ToString() + " " + $b.BatteryStatus) } else { exit 3 }';
  var r = await ps(script, 15000);
  if (!r.ok || !r.stdout) return { ok: false, error: 'no-battery' };
  var parts = r.stdout.split(' ');
  var pct = parseInt(parts[0], 10);
  var status = parseInt(parts[1], 10);
  if (isNaN(pct)) return { ok: false, error: 'no-battery' };
  return { ok: true, percent: pct, charging: status === 2 /* charging */ || status === 6 || status === 7 || status === 8 || status === 9 };
}

async function power(action) {
  var g = guard(); if (g) return g;
  if (action === 'cancel') {
    var a = await runFile('shutdown.exe', ['/a'], 10000);
    return { ok: a.ok };
  }
  if (action === 'shutdown') {
    var okS = detached('shutdown.exe', ['/s', '/t', '30']);
    return { ok: okS, delay: 30 };
  }
  if (action === 'restart') {
    var okR = detached('shutdown.exe', ['/r', '/t', '30']);
    return { ok: okR, delay: 30 };
  }
  if (action === 'sleep') {
    var r = await ps('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState("Suspend", $false, $false)', 10000);
    return { ok: r.ok };
  }
  return { ok: false, error: 'bad-action' };
}

// Windows whose title is one of JARVIS's own windows are never closed by closeApp.
var CLOSE_SKIP_TITLES = ['JARVIS Orb', 'JARVIS برای ویندوز', 'JARVIS PC server'];
var CLOSE_PROC_ALIASES = { calc: ['calculatorapp'], settings: ['systemsettings'], wmplayer: ['wmplayer', 'music.ui', 'video.ui'] };

/** Politely closes the windows of an app (WM_CLOSE) and never touches JARVIS's own windows. */
async function closeApp(app) {
  var g = guard(); if (g) return g;
  if (!app) return { ok: false, error: 'no-app' };
  var terms = [];
  var procs = [];
  if (app.browser) {
    terms = ['chrome', 'google chrome', 'msedge', 'microsoft edge', 'firefox', 'brave', 'opera'];
    procs = ['chrome', 'msedge', 'firefox', 'brave', 'opera'];
  } else if (app.terms && app.terms.indexOf('*') >= 0) {
    terms = ['*'];
  } else {
    (app.terms || []).forEach(function (t) { terms.push(t); });
    (app.names || []).forEach(function (t) { terms.push(t); });
    (app.exes || []).forEach(function (x) { procs.push(String(x).replace(/\.exe$/i, '').toLowerCase()); });
    var aliases = CLOSE_PROC_ALIASES[app.id] || [];
    aliases.forEach(function (x) { procs.push(x); });
  }
  var uniq = function (list) {
    var out = [];
    list.forEach(function (x) {
      var v = clean(x).toLowerCase();
      if (!v && terms !== list) return;
      if (!v || v.length > 60 || out.indexOf(v) >= 0) return;
      out.push(v);
    });
    return out.slice(0, 24);
  };
  terms = uniq(terms);
  procs = uniq(procs);
  if (!terms.length && !procs.length) return { ok: false, error: 'no-target' };
  var script = [
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Text;',
    'using System.Diagnostics;',
    'using System.Runtime.InteropServices;',
    'public static class JvClose {',
    '  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);',
    '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);',
    '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
    '  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);',
    '  public static int CloseMatching(string[] terms, string[] procs, string[] skip) {',
    '    int n = 0;',
    '    EnumWindows(delegate(IntPtr h, IntPtr l) {',
    '      if (!IsWindowVisible(h)) return true;',
    '      StringBuilder tb = new StringBuilder(512); GetWindowText(h, tb, 512);',
    '      string title = tb.ToString();',
    '      if (title.Length == 0) return true;',
    '      StringBuilder cb = new StringBuilder(256); GetClassName(h, cb, 256);',
    '      string cls = cb.ToString();',
    '      if (cls == "ConsoleWindowClass" || cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd") return true;',
    '      string low = title.ToLowerInvariant();',
    '      for (int i = 0; i < skip.Length; i++) { string s = skip[i].ToLowerInvariant(); if (s.Length > 0 && (low == s || low.StartsWith(s + " ") || low.StartsWith(s + " -"))) return true; }',
    '      string pname = "";',
    '      try { uint pid; GetWindowThreadProcessId(h, out pid); if (pid != 0) pname = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch (Exception) {}',
    '      bool hit = false;',
    '      for (int i = 0; i < terms.Length && !hit; i++) { string t = terms[i].ToLowerInvariant(); if (t == "*") hit = true; else if (t.Length > 0 && low.Contains(t)) hit = true; }',
    '      for (int i = 0; i < procs.Length && !hit; i++) { if (procs[i].Length > 0 && pname == procs[i]) hit = true; }',
    '      if (hit) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); n++; }',
    '      return true;',
    '    }, IntPtr.Zero);',
    '    return n;',
    '  }',
    '}',
    '"@',
    '$terms = @($env:JARVIS_CLOSE_TERMS.Split([char]10) | Where-Object { $_.Trim().Length -gt 0 })',
    '$procs = @($env:JARVIS_CLOSE_PROCS.Split([char]10) | Where-Object { $_.Trim().Length -gt 0 })',
    '$skip = @($env:JARVIS_CLOSE_SKIP.Split([char]10) | Where-Object { $_.Trim().Length -gt 0 })',
    'Write-Output ([JvClose]::CloseMatching($terms, $procs, $skip))'
  ].join('\n');
  var env = Object.assign({}, process.env, {
    JARVIS_CLOSE_TERMS: terms.join('\n'),
    JARVIS_CLOSE_PROCS: procs.join('\n'),
    JARVIS_CLOSE_SKIP: CLOSE_SKIP_TITLES.join('\n')
  });
  return new Promise(function (resolve) {
    try {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 25000, windowsHide: true, env: env, maxBuffer: 1024 * 1024 }, function (err, stdout, stderr) {
        if (err) { resolve({ ok: false, error: String(err.message || err) }); return; }
        var n = parseInt(String(stdout || '').trim(), 10);
        if (isNaN(n)) { resolve({ ok: false, error: String(stderr || 'bad-output') }); return; }
        resolve({ ok: true, closed: n });
      });
    } catch (e) { resolve({ ok: false, error: String(e && e.message || e) }); }
  });
}

module.exports = {
  IS_WIN: IS_WIN,
  openApp: openApp,
  closeApp: closeApp,
  openUrl: openUrl,
  volume: volume,
  media: media,
  lock: lock,
  showDesktop: showDesktop,
  screenshot: screenshot,
  battery: battery,
  power: power,
  _clean: clean
};
