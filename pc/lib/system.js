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

module.exports = {
  IS_WIN: IS_WIN,
  openApp: openApp,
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
