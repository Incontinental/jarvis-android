'use strict';
/**
 * JARVIS PC — agent tools (no dependencies).
 * Gives the Gemini Live model real capabilities on the local Windows machine:
 *   - run_powershell: run a PowerShell snippet and return its output
 *   - type_text: type Persian/English text into the focused window
 *   - press_keys: press a key or key combination (enter, ctrl+c, alt+tab, win+d, ...)
 *   - web_fetch: fetch a web page and return readable text
 * Everything runs locally; nothing is sent anywhere except the text results the model asked for.
 */
const { spawn } = require('node:child_process');

const PS_TIMEOUT_MS = 30000;
const REPLY_MAX = 3500;
const PS_MAX_CMD = 6000;
const TYPE_MAX = 3000;
const FETCH_TIMEOUT_MS = 15000;
const FETCH_MAX_BYTES = 600000;
const FETCH_MAX_TEXT = 4000;

// ------------------------------------------------------------------ PowerShell safety filter

// Commands that could destroy the system or leak secrets are refused even if the model asks for them.
function isDangerousPs(command) {
  const s = String(command == null ? '' : command);
  if (/\b(format-volume|clear-disk|remove-partition|initialize-disk|diskpart|bcdedit|vssadmin|wbadmin|takeown)\b/i.test(s)) return 'عملیات سطح دیسک یا سیستم';
  if (/\bcipher(\.exe)?\s+\/w/i.test(s)) return 'عملیات سطح دیسک یا سیستم';
  if (/\b(shutdown(\.exe)?|restart-computer|stop-computer)\b/i.test(s)) return 'خاموش یا ری‌استارت کردن (باید از run_command استفاده شود)';
  // Closing apps/processes is only allowed through run_command («X رو ببند»), which protects JARVIS itself.
  if (/\b(stop-process|spps|taskkill|tskill|pkill|pskill|kill)\b|\.kill\s*\(|\.closemainwindow\s*\(|\.terminate\s*\(|process\.(kill|exit)\s*\(|invoke-cimmethod[^\n]*terminate/i.test(s)) return 'بستن پروسه‌ها یا برنامه‌ها (برای بستن برنامه از run_command با «X رو ببند» استفاده کن)';
  if (/\bwmic(\.exe)?\b[^\n]*\b(delete|terminate|call)\b/i.test(s)) return 'بستن پروسه‌ها یا برنامه‌ها (برای بستن برنامه از run_command با «X رو ببند» استفاده کن)';
  if (/\s-(enc|encodedcommand|ec|e)\b|frombase64string|::\s*create\s*\(/i.test(s)) return 'اجرای کد پنهان‌شده یا داینامیک';
  if (/api\/quit\b/i.test(s)) return 'بستن سرور جارویس';
  if (/\b(remove-item|rmdir|rd|del|erase|ri|move-item|mv|rename-item|rni|ren|set-content|add-content|out-file|copy-item|cpi|clear-content|tee-object)\b/i.test(s) && /jarvispc/i.test(s)) return 'تغییر یا حذف فایل‌های برنامهٔ جارویس';
  if (/\bjarvispc\b/i.test(s) && /(>|>>|\bset-content\b|\bout-file\b)/i.test(s)) return 'تغییر یا حذف فایل‌های برنامهٔ جارویس';
  if (/gemini\.key|\.jarvis[\\/]|keystore\.properties|id_rsa|\.ssh[\\/]/i.test(s)) return 'فایل‌های کلید و رمز';
  if (/\b(invoke-expression|iex)\b/i.test(s)) return 'اجرای کد دانلودشده';
  if (/\b(remove-item|rmdir|rd|del|erase|rm)\b/i.test(s) && /(-recurse\b|\/s\b)/i.test(s) && /(c:\\windows|c:\\users|system32|\$env:(systemroot|windir|userprofile)|\$home)\b/i.test(s)) return 'پاک کردن پوشهٔ سیستمی یا پوشهٔ کاربر';
  if (/remove-item\b[^\n]*\bc:\\\*?\s+(-recurse|-r\b)/i.test(s)) return 'پاک کردن ریشهٔ درایو';
  return '';
}

function clip(text, max) {
  const t = String(text == null ? '' : text);
  if (t.length <= max) return t;
  return t.slice(0, max) + '… (ادامهٔ خروجی کوتاه شد)';
}

function runPowerShell(command) {
  return new Promise(function (resolve) {
    const cmd = String(command == null ? '' : command).trim();
    if (!cmd) { resolve({ ok: false, reply: 'دستور PowerShell خالی بود.' }); return; }
    if (cmd.length > PS_MAX_CMD) { resolve({ ok: false, reply: 'دستور PowerShell خیلی طولانیه؛ کوتاه‌تر و مرحله‌به‌مرحله بفرست.' }); return; }
    if (process.platform !== 'win32') { resolve({ ok: false, reply: 'اجرای PowerShell فقط روی ویندوز فعاله.' }); return; }
    const danger = isDangerousPs(cmd);
    if (danger) {
      resolve({ ok: false, reply: 'این دستور به‌خاطر ایمنی اجرا نشد (' + danger + '). اگه واقعاً لازمه، کاربر باید خودش انجامش بده.' });
      return;
    }
    const script = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Continue'; try { & ([scriptblock]::Create($env:JARVIS_PS_CMD)) } catch { Write-Output ('خطا: ' + $_.Exception.Message); exit 1 }";
    const env = Object.assign({}, process.env, { JARVIS_PS_CMD: cmd });
    let child;
    try {
      child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
        env: env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (e) {
      resolve({ ok: false, reply: 'نتونستم PowerShell رو اجرا کنم.' });
      return;
    }
    let out = '';
    let err = '';
    let done = false;
    const finish = function (ok, reply) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: ok, reply: reply });
    };
    const timer = setTimeout(function () {
      try { child.kill(); } catch (e) {}
      finish(false, 'دستور بیشتر از ۳۰ ثانیه طول کشید و متوقفش کردم. برای کارهای طولانی‌تر، اجرا رو در پس‌زمینه شروع کن یا مرحله‌به‌مرحله برو.');
    }, PS_TIMEOUT_MS);
    child.stdout.on('data', function (d) { out += d.toString('utf8'); if (out.length > 80000) out = out.slice(0, 80000); });
    child.stderr.on('data', function (d) { err += d.toString('utf8'); if (err.length > 20000) err = err.slice(0, 20000); });
    child.on('error', function () { finish(false, 'نتونستم PowerShell رو اجرا کنم.'); });
    child.on('close', function (code) {
      const text = (out + (err ? (out.trim() ? '\n' : '') + err : '')).replace(/\r\n/g, '\n').trim();
      if (!text) {
        if (code === 0) finish(true, 'انجام شد؛ خروجی نداشت.');
        else finish(false, 'اجرا نشد (کد خروج ' + code + ') و خروجی هم نداشت.');
        return;
      }
      finish(code === 0, clip(text, REPLY_MAX) + (code === 0 ? '' : '\n(کد خروج ' + code + ')'));
    });
  });
}

// ------------------------------------------------------------------ keyboard input

function typeText(text) {
  return new Promise(function (resolve) {
    const t = String(text == null ? '' : text);
    if (!t) { resolve({ ok: false, reply: 'متنی برای تایپ کردن نبود.' }); return; }
    if (t.length > TYPE_MAX) { resolve({ ok: false, reply: 'متن برای یک بار تایپ کردن خیلی طولانیه؛ تکه‌تکه بفرست.' }); return; }
    if (process.platform !== 'win32') { resolve({ ok: false, reply: 'تایپ کردن فقط روی ویندوز فعاله.' }); return; }
    const script = [
      "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8",
      "Add-Type -TypeDefinition @\"",
      "using System;",
      "using System.Runtime.InteropServices;",
      "public static class JvType {",
      "  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }",
      "  [StructLayout(LayoutKind.Explicit, Size = 40)] public struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KEYBDINPUT ki; }",
      "  [DllImport(\"user32.dll\", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);",
      "  public static void Key(ushort vk, uint flags) {",
      "    INPUT[] a = new INPUT[1]; a[0].type = 1; a[0].ki.wVk = vk; a[0].ki.dwFlags = flags;",
      "    SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));",
      "  }",
      "  public static void Char(char c) {",
      "    if (c == '\\n') { Key(0x0D, 0); System.Threading.Thread.Sleep(8); Key(0x0D, 2); return; }",
      "    if (c == '\\r') return;",
      "    if (c == '\\t') { Key(0x09, 0); Key(0x09, 2); return; }",
      "    INPUT[] a = new INPUT[2];",
      "    a[0].type = 1; a[0].ki.wScan = (ushort)c; a[0].ki.dwFlags = 4;",
      "    a[1].type = 1; a[1].ki.wScan = (ushort)c; a[1].ki.dwFlags = 6;",
      "    SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));",
      "  }",
      "}",
      "\"@",
      "$t = $env:JARVIS_PS_TEXT",
      "foreach ($ch in $t.ToCharArray()) { [JvType]::Char($ch); Start-Sleep -Milliseconds 6 }",
      "$n = $t.Length",
      "Write-Output ('تایپ شد (' + $n + ' کاراکتر).')"
    ].join('\n');
    const env = Object.assign({}, process.env, { JARVIS_PS_TEXT: t });
    let child;
    try {
      child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
        env: env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (e) { resolve({ ok: false, reply: 'نتونستم ابزار تایپ رو اجرا کنم.' }); return; }
    let out = '';
    let done = false;
    const finish = function (ok, reply) { if (done) return; done = true; clearTimeout(timer); resolve({ ok: ok, reply: reply }); };
    const timer = setTimeout(function () { try { child.kill(); } catch (e) {} finish(false, 'تایپ کردن طول کشید و متوقفش کردم.'); }, Math.min(60000, 15000 + t.length * 12));
    child.stdout.on('data', function (d) { out += d.toString('utf8'); });
    child.stderr.on('data', function (d) { out += d.toString('utf8'); });
    child.on('error', function () { finish(false, 'نتونستم ابزار تایپ رو اجرا کنم.'); });
    child.on('close', function (code) {
      const text = out.trim();
      if (code === 0) finish(true, 'متن در پنجرهٔ فعال تایپ شد. اگه پنجرهٔ درستی فعال نبود، اول اون پنجره رو باز/فعال کن و دوباره بگو.');
      else finish(false, 'تایپ کردن انجام نشد' + (text ? ': ' + clip(text, 300) : '.'));
    });
  });
}

const VK_MODS = { ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5B, windows: 0x5B };
const VK_KEYS = {
  enter: 0x0D, return: 0x0D, tab: 0x09, esc: 0x1B, escape: 0x1B, space: 0x20, backspace: 0x08, back: 0x08,
  delete: 0x2E, del: 0x2E, insert: 0x2D, ins: 0x2D, up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  home: 0x24, end: 0x23, pageup: 0x21, pgup: 0x21, pagedown: 0x22, pgdn: 0x22,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75, f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7A, f12: 0x7B,
  printscreen: 0x2C, capslock: 0x14, plus: 0xBB, minus: 0xBD, comma: 0xBC, period: 0xBE, slash: 0xBF, backslash: 0xDC, semicolon: 0xBA, quote: 0xDE, backtick: 0xC0
};

function parseKeyCombo(combo) {
  const raw = String(combo == null ? '' : combo).trim().toLowerCase();
  if (!raw) return { error: 'ترکیب کلید خالی بود.' };
  const parts = raw.split('+').map(function (p) { return p.trim(); }).filter(Boolean);
  if (!parts.length) return { error: 'ترکیب کلید خالی بود.' };
  const mods = [];
  let keyVk = 0;
  // trailing '+' (e.g. "ctrl++") is not supported; every part must be a modifier or a key
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const isLast = i === parts.length - 1;
    if (VK_MODS[p] !== undefined) {
      if (isLast && parts.length > 1) return { error: 'آخرین بخش باید خودِ کلید باشد، نه مودیفایر.' };
      mods.push({ name: p, vk: VK_MODS[p] });
      continue;
    }
    if (!isLast) return { error: 'بخش ناشناخته در ترکیب کلید: ' + p };
    if (VK_KEYS[p] !== undefined) keyVk = VK_KEYS[p];
    else if (/^[a-z]$/.test(p)) keyVk = 0x41 + (p.charCodeAt(0) - 97);
    else if (/^[0-9]$/.test(p)) keyVk = 0x30 + (p.charCodeAt(0) - 48);
    else return { error: 'کلید ناشناخته: ' + p };
  }
  if (!keyVk) return { error: 'کلید اصلی مشخص نبود.' };
  return { mods: mods, keyVk: keyVk };
}

// Key combinations that close the focused window/tab/app: JARVIS must never close itself with them either.
function isCloseCombo(parsed) {
  if (!parsed || parsed.error) return false;
  const mods = parsed.mods.map(function (m) { return m.name === 'control' ? 'ctrl' : (m.name === 'windows' ? 'win' : m.name); }).sort().join('+');
  const vk = parsed.keyVk;
  if (mods === 'alt' && vk === 0x73) return true; // alt+f4
  if (mods === 'ctrl' && (vk === 0x57 || vk === 0x51 || vk === 0x73)) return true; // ctrl+w / ctrl+q / ctrl+f4
  if (mods === 'ctrl+shift' && vk === 0x57) return true; // ctrl+shift+w
  return false;
}

function pressKeys(combo) {
  return new Promise(function (resolve) {
    if (process.platform !== 'win32') { resolve({ ok: false, reply: 'زدن کلید فقط روی ویندوز فعاله.' }); return; }
    const parsed = parseKeyCombo(combo);
    if (parsed.error) { resolve({ ok: false, reply: parsed.error + ' مثال: enter، tab، ctrl+c، ctrl+v، alt+tab، win+d.' }); return; }
    const closing = isCloseCombo(parsed);
    const seq = [];
    parsed.mods.forEach(function (m) { seq.push(m.vk + ':0'); });
    seq.push(parsed.keyVk + ':0');
    seq.push(parsed.keyVk + ':2');
    parsed.mods.slice().reverse().forEach(function (m) { seq.push(m.vk + ':2'); });
    const script = [
      "Add-Type -TypeDefinition @\"",
      "using System;",
      "using System.Runtime.InteropServices;",
      "using System.Text;",
      "public static class JvKeys {",
      "  [DllImport(\"user32.dll\")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);",
      "  [DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow();",
      "  [DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);",
      "  public static void Send(int vk, uint flags) { keybd_event((byte)vk, 0, flags, UIntPtr.Zero); }",
      "  public static string Title() { StringBuilder sb = new StringBuilder(512); GetWindowText(GetForegroundWindow(), sb, 512); return sb.ToString(); }",
      "}",
      "\"@",
      "if ($env:JARVIS_PS_CLOSE -eq '1') {",
      "  $ft = [JvKeys]::Title()",
      "  if ($ft -match 'JARVIS') { Write-Output ('JARVIS-BLOCKED:' + $ft); exit 3 }",
      "}",
      "$seq = $env:JARVIS_PS_KEYS.Split(',')",
      "foreach ($s in $seq) { $p = $s.Split(':'); [JvKeys]::Send([int]$p[0], [uint32]$p[1]); Start-Sleep -Milliseconds 35 }",
      "Write-Output 'کلیدها زده شد.'"
    ].join('\n');
    const env = Object.assign({}, process.env, { JARVIS_PS_KEYS: seq.join(','), JARVIS_PS_CLOSE: closing ? '1' : '0' });
    let child;
    try {
      child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
        env: env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (e) { resolve({ ok: false, reply: 'نتونستم ابزار کلید رو اجرا کنم.' }); return; }
    let out = '';
    let done = false;
    const finish = function (ok, reply) { if (done) return; done = true; clearTimeout(timer); resolve({ ok: ok, reply: reply }); };
    const timer = setTimeout(function () { try { child.kill(); } catch (e) {} finish(false, 'زدن کلید طول کشید و متوقفش کردم.'); }, 15000);
    child.stdout.on('data', function (d) { out += d.toString('utf8'); });
    child.stderr.on('data', function (d) { out += d.toString('utf8'); });
    child.on('error', function () { finish(false, 'نتونستم ابزار کلید رو اجرا کنم.'); });
    child.on('close', function (code) {
      if (code === 3 && out.indexOf('JARVIS-BLOCKED') >= 0) {
        finish(false, 'پنجرهٔ فعال خودِ جارویسه و اجازه نمی‌دم بسته بشه؛ اول یه پنجرهٔ دیگه رو فعال کن.');
      } else if (code === 0) finish(true, 'کلید «' + String(combo).trim() + '» زده شد.');
      else finish(false, 'زدن کلید انجام نشد' + (out.trim() ? ': ' + clip(out.trim(), 300) : '.'));
    });
  });
}

// ------------------------------------------------------------------ web fetch

function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-fA-F]{1,6});/g, function (m, h) { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ' '; } })
    .replace(/&#(\d{1,7});/g, function (m, d) { try { return String.fromCodePoint(parseInt(d, 10)); } catch (e) { return ' '; } })
    .replace(/&nbsp;/gi, ' ').replace(/&zwnj;/gi, '\u200c').replace(/&zwj;/gi, '\u200d')
    .replace(/&rlm;/gi, '\u200f').replace(/&lrm;/gi, '\u200e')
    .replace(/&quot;/gi, '"').replace(/&apos;/gi, "'").replace(/&#39;/g, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');
}

function htmlToText(html) {
  let h = String(html || '');
  let title = '';
  const tm = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(h);
  if (tm) title = decodeEntities(tm[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  h = h.replace(/<!--[\s\S]*?-->/g, ' ');
  h = h.replace(/<(script|style|noscript|svg|canvas|template|iframe|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  h = h.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, '\n');
  h = h.replace(/<[^>]+>/g, ' ');
  h = decodeEntities(h);
  h = h.replace(/[ \t\u00a0]+/g, ' ').replace(/\n\s*\n+/g, '\n').replace(/\n[ \t]+/g, '\n').trim();
  return { title: title, text: h };
}

function fetchUrl(url) {
  return new Promise(function (resolve) {
    let u;
    try { u = new URL(String(url == null ? '' : url).trim()); } catch (e) { resolve({ ok: false, reply: 'آدرس وب معتبر نبود.' }); return; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') { resolve({ ok: false, reply: 'فقط آدرس‌های http و https خونده می‌شن.' }); return; }
    if (typeof fetch !== 'function') { resolve({ ok: false, reply: 'نسخهٔ Node.js برای خوندن وب قدیمیه (Node 22+ لازمه).' }); return; }
    const ctrl = new AbortController();
    const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, FETCH_TIMEOUT_MS);
    fetch(u.href, {
      method: 'GET',
      redirect: 'follow',
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.8'
      }
    }).then(function (res) {
      if (!res.ok) { clearTimeout(timer); resolve({ ok: false, reply: 'سایت پاسخ ' + res.status + ' داد و صفحه خونده نشد.' }); return null; }
      const ct = String(res.headers.get('content-type') || '').toLowerCase();
      if (/^(image|audio|video|application\/(pdf|zip|octet-stream))/.test(ct)) { clearTimeout(timer); resolve({ ok: false, reply: 'این آدرس فایل غیرمتنیه (نوع: ' + ct.split(';')[0] + ') و نمی‌تونم متنش رو بخونم.' }); return null; }
      return res.arrayBuffer().then(function (buf) {
        clearTimeout(timer);
        let text = Buffer.from(buf.slice(0, FETCH_MAX_BYTES)).toString('utf8');
        let title = '';
        if (/html|xml/.test(ct) || /<html|<body|<title/i.test(text)) {
          const parsed = htmlToText(text);
          title = parsed.title;
          text = parsed.text;
        } else {
          text = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        }
        if (!text) { resolve({ ok: false, reply: 'صفحه محتوای متنی قابل‌خوندنی نداشت (شاید با جاوااسکریپت ساخته می‌شه).' }); return; }
        const body = clip(text, FETCH_MAX_TEXT);
        resolve({ ok: true, reply: (title ? 'عنوان: ' + title + '\n' : '') + 'متن صفحه (' + u.hostname + '):\n' + body });
      });
    }).catch(function (e) {
      clearTimeout(timer);
      const msg = e && e.name === 'AbortError' ? 'خواندن صفحه بیشتر از ۱۵ ثانیه طول کشید.' : 'نتونستم صفحه رو باز کنم (اینترنت، فیلترشکن/پروکسی یا آدرس رو چک کن).';
      resolve({ ok: false, reply: msg });
    });
  });
}

module.exports = {
  isDangerousPs: isDangerousPs,
  runPowerShell: runPowerShell,
  typeText: typeText,
  parseKeyCombo: parseKeyCombo,
  isCloseCombo: isCloseCombo,
  pressKeys: pressKeys,
  htmlToText: htmlToText,
  fetchUrl: fetchUrl
};
