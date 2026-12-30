'use strict';
/**
 * JARVIS PC — pure command parser.
 * No Windows dependencies here, so everything can be unit-tested with plain Node.
 */

function faDigitsToAscii(s) {
  return String(s == null ? '' : s)
    .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); })
    .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); });
}

function normalize(raw) {
  var s = faDigitsToAscii(raw);
  s = s.replace(/[\u064A\u0649\u0626]/g, '\u06CC')   // ي ى ئ → ی
       .replace(/\u0643/g, '\u06A9')                  // ك → ک
       .replace(/\u0629/g, '\u0647')                  // ة → ه
       .replace(/[\u0623\u0625\u0622]/g, '\u0627')    // أ إ آ → ا
       .replace(/\u0624/g, '\u0648');                 // ؤ → و
  s = s.replace(/[\u200C\u200D\u200E\u200F\u00A0\u202A-\u202E\u2066-\u2069]/g, ' ');
  s = s.replace(/[A-Z]/g, function (c) { return c.toLowerCase(); });
  s = s.replace(/[^\p{L}\p{N} .+:/@_%?=&#-]/gu, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

/** Normalise, then collapse known multi-word phrases into single tokens. */
function canonical(raw) {
  var s = ' ' + normalize(raw) + ' ';
  var pairs = [
    [' وای فای ', ' وایفای '], [' وایفای ', ' وایفای '], [' wi fi ', ' وایفای '], [' wifi ', ' وایفای '],
    [' اسکرین شات ', ' اسکرینشات '], [' اسکرینشات ', ' اسکرینشات '], [' screenshot ', ' اسکرینشات '],
    [' عکس صفحه ', ' اسکرینشات '], [' نما گرفت ', ' اسکرینشات '], [' نماگرفت ', ' اسکرینشات '],
    [' تسک منیجر ', ' تسکمنیجر '], [' تسک منیجر ', ' تسکمنیجر '], [' task manager ', ' تسکمنیجر '], [' taskmanager ', ' تسکمنیجر '],
    [' ماشین حساب ', ' ماشینحساب '], [' ماشینحساب ', ' ماشینحساب '],
    [' فایل منیجر ', ' فایل منیجر '], [' فایل ها ', ' فایلها '], [' فایلها ', ' فایلها '],
    [' نوت پد ', ' نوتپد '], [' نوتپد ', ' نوتپد '], [' دفترچه یادداشت ', ' نوتپد '],
    [' مدیا پلیر ', ' مدیاپلیر '], [' پخش کننده موسیقی ', ' مدیاپلیر '],
    [' وی اس کد ', ' vscode '], [' ویژوال استودیو کد ', ' vscode '], [' visual studio code ', ' vscode '], [' vs code ', ' vscode '],
    [' ویژوال استودیو ', ' visualstudio '], [' visual studio ', ' visualstudio '],
    [' حالت پرواز ', ' حالتپرواز '], [' airplane mode ', ' حالتپرواز '],
    [' گیت هاب ', ' گیتهاب '], [' گیتهاب ', ' گیتهاب '], [' github ', ' گیتهاب '],
    [' ویکی پدیا ', ' ویکیپدیا '], [' ویکیپدیا ', ' ویکیپدیا '], [' wikipedia ', ' ویکیپدیا '],
    [' واتس اپ ', ' واتساپ '], [' واتساپ ', ' واتساپ '], [' whatsapp ', ' واتساپ '],
    [' کافه بازار ', ' کافهبازار '], [' کافهبازار ', ' کافهبازار '], [' cafebazaar ', ' کافهبازار '],
    [' جست و جو ', ' جستجو '], [' گوگل کروم ', ' گوگلکروم '], [' google chrome ', ' گوگلکروم '],
    [' مایکروسافت اج ', ' مایکروسافتاج '], [' microsoft edge ', ' مایکروسافتاج '],
    [' مدیا پلیر ', ' مدیاپلیر '], [' ویندوز مدیا پلیر ', ' مدیاپلیر '],
    [' وی پی اس ', ' vps '], [' ای پی ', ' ip '], [' پی سی ', ' کامپیوتر '], [' pc ', ' کامپیوتر '],
    [' پاور پوینت ', ' پاورپوینت '], [' پاورپوینت ', ' پاورپوینت '], [' powerpoint ', ' پاورپوینت '],
    [' پاور شل ', ' پاورشل '], [' power shell ', ' پاورشل '], [' powershell ', ' پاورشل '],
    [' کنترل پنل ', ' کنترلپنل '], [' control panel ', ' کنترلپنل '], [' taskmgr ', ' تسکمنیجر '],
    [' ترجمه گوگل ', ' ترجمهگوگل '], [' google translate ', ' ترجمهگوگل '],
    [' لطفا ', ' '], [' لطفاً ', ' '], [' برام ', ' '], [' برای من ', ' ']
  ];
  for (var i = 0; i < pairs.length; i++) s = s.split(pairs[i][0]).join(pairs[i][1]);
  return s.replace(/\s+/g, ' ').trim();
}

// ------------------------------------------------------------------ wake word

var WAKE_TOKENS = new Set([
  'جارویس', 'جاروس', 'جرویس', 'جارویز', 'جرویز', 'چارویس', 'چارویز', 'چاروس',
  'jarvis', 'jarviz', 'jarves', 'jarwis', 'javes', 'jervis', 'charvis'
]);
var WAKE_PAIRS = new Set(['جا رویس', 'جا رویز', 'جا روبس', 'جار ویس', 'جار ویز', 'چار ویس', 'چار ویز']);

function isWakeToken(t) {
  if (WAKE_TOKENS.has(t)) return true;
  if (/^(جار|چار)/.test(t) && t.length >= 5 && t.length <= 7 && /(یس|ویز|وس|ویس|یز)$/.test(t)) return true;
  if (t.indexOf('جرو') === 0 && t.length >= 4 && t.length <= 6 && /(یس|ویز|وس|یز)$/.test(t)) return true;
  if (/^(jarvi|jarve|jarwi|charvi|jervi)/.test(t)) return true;
  return false;
}

/** Finds the wake word anywhere in a sentence; rest is what follows it. */
function detectWake(raw) {
  var toks = normalize(raw).split(' ').filter(Boolean);
  var idx = -1;
  for (var i = 0; i < toks.length; i++) { if (isWakeToken(toks[i])) { idx = i; break; } }
  if (idx < 0 && toks.length >= 2) {
    for (var j = 0; j < toks.length - 1; j++) {
      if (WAKE_PAIRS.has(toks[j] + ' ' + toks[j + 1])) { idx = j + 1; break; }
    }
  }
  if (idx < 0) return { found: false, rest: '', before: normalize(raw) };
  return {
    found: true,
    rest: toks.slice(idx + 1).join(' '),
    before: toks.slice(0, Math.max(0, idx)).join(' ')
  };
}

/** Drops a wake word near the start of the sentence ("جارویس، کروم رو باز کن"). */
function stripWake(raw) {
  var w = detectWake(raw);
  if (!w.found) return canonical(raw);
  return canonical(w.rest);
}

// ------------------------------------------------------------------ catalogues

var APPS = [
  { id: 'chrome', label: 'کروم', names: ['گوگلکروم', 'کروم', 'chrome', 'google chrome'], exes: ['chrome'], terms: ['chrome'] },
  { id: 'edge', label: 'مایکروسافت اج', names: ['مایکروسافتاج', 'اج', 'edge', 'microsoft edge'], exes: ['msedge'], terms: ['edge'] },
  { id: 'firefox', label: 'فایرفاکس', names: ['فایر فاکس', 'فایرفاکس', 'firefox'], exes: ['firefox'], terms: ['firefox'] },
  { id: 'notepad', label: 'نوتپد', names: ['نوتپد', 'یادداشت', 'notepad'], exes: ['notepad'], terms: ['notepad'] },
  { id: 'calc', label: 'ماشینحساب', names: ['ماشینحساب', 'حسابگر', 'calculator', 'calc'], exes: ['calc'], terms: ['calculator'] },
  { id: 'paint', label: 'نقاشی', names: ['نقاشی', 'پینت', 'paint', 'mspaint'], exes: ['mspaint'], terms: ['paint'] },
  { id: 'taskmgr', label: 'تسکمنیجر', names: ['تسکمنیجر', 'مدیریت وظایف', 'taskmgr'], exes: ['taskmgr'], terms: ['task manager'] },
  { id: 'settings', label: 'تنظیمات', names: ['تنظیمات', 'settings'], uri: 'ms-settings:' },
  { id: 'control', label: 'کنترلپنل', names: ['کنترلپنل', 'control panel'], exes: ['control'], terms: ['control panel'] },
  { id: 'explorer', label: 'فایل منیجر', names: ['اکسپلورر', 'فایل منیجر', 'فایلها', 'این کامپیوتر', 'explorer'], exes: ['explorer.exe'], terms: ['file explorer'] },
  { id: 'cmd', label: 'خط فرمان', names: ['خط فرمان', 'سی ام دی', 'cmd', 'command prompt'], exes: ['cmd'], terms: ['command prompt'] },
  { id: 'powershell', label: 'پاورشل', names: ['پاورشل', 'powershell'], exes: ['powershell'], terms: ['powershell'] },
  { id: 'terminal', label: 'ترمینال', names: ['ترمینال', 'windows terminal'], exes: ['wt'], terms: ['terminal'] },
  { id: 'telegram', label: 'تلگرام', names: ['تلگرام', 'تلگرام دسکتاپ', 'telegram'], exes: [], terms: ['telegram'] },
  { id: 'whatsapp', label: 'واتساپ', names: ['واتساپ', 'whatsapp'], exes: [], terms: ['whatsapp'] },
  { id: 'spotify', label: 'اسپاتیفای', names: ['اسپاتیفای', 'spotify'], exes: [], terms: ['spotify'] },
  { id: 'discord', label: 'دیسکورد', names: ['دیسکورد', 'discord'], exes: [], terms: ['discord'] },
  { id: 'steam', label: 'استیم', names: ['استیم', 'steam'], exes: [], terms: ['steam'] },
  { id: 'word', label: 'ورد', names: ['مایکروسافت ورد', 'ورد', 'microsoft word', 'word'], exes: [], terms: ['word'] },
  { id: 'excel', label: 'اکسل', names: ['مایکروسافت اکسل', 'اکسل', 'excel'], exes: [], terms: ['excel'] },
  { id: 'powerpoint', label: 'پاورپوینت', names: ['پاورپوینت', 'powerpoint'], exes: [], terms: ['powerpoint'] },
  { id: 'vscode', label: 'ویاسکد', names: ['vscode', 'visual studio code', 'کد'], exes: ['code'], terms: ['visual studio code', 'code'] },
  { id: 'visualstudio', label: 'ویژوال استودیو', names: ['visualstudio', 'visual studio'], exes: [], terms: ['visual studio'] },
  { id: 'photoshop', label: 'فتوشاپ', names: ['فتوشاپ', 'photoshop'], exes: [], terms: ['photoshop'] },
  { id: 'blender', label: 'بلندر', names: ['بلندر', 'blender'], exes: [], terms: ['blender'] },
  { id: 'capcut', label: 'کپکات', names: ['کپکات', 'capcut'], exes: [], terms: ['capcut'] },
  { id: 'wmplayer', label: 'مدیاپلیر', names: ['مدیاپلیر', 'wmplayer', 'windows media player'], exes: ['wmplayer'], terms: ['media player'] },
  { id: 'browser', label: 'مرورگر', names: ['مرورگر', 'browser'], browser: true }
];

var SITES = [
  { id: 'youtube', label: 'یوتیوب', names: ['یوتیوب', 'youtube'], url: 'https://www.youtube.com' },
  { id: 'google', label: 'گوگل', names: ['گوگل', 'google'], url: 'https://www.google.com' },
  { id: 'instagram', label: 'اینستاگرام', names: ['اینستاگرام', 'اینستا', 'instagram'], url: 'https://www.instagram.com' },
  { id: 'whatsappweb', label: 'واتساپ وب', names: ['واتساپ وب', 'whatsapp web'], url: 'https://web.whatsapp.com' },
  { id: 'telegramweb', label: 'تلگرام وب', names: ['تلگرام وب', 'telegram web'], url: 'https://web.telegram.org' },
  { id: 'divar', label: 'دیوار', names: ['دیوار', 'divar'], url: 'https://divar.ir' },
  { id: 'aparat', label: 'آپارات', names: ['آپارات', 'اپارات', 'aparat'], url: 'https://www.aparat.com' },
  { id: 'filimo', label: 'فیلیمو', names: ['فیلیمو', 'filimo'], url: 'https://www.filimo.com' },
  { id: 'namava', label: 'نماوا', names: ['نماوا', 'namava'], url: 'https://www.namava.ir' },
  { id: 'github', label: 'گیتهاب', names: ['گیتهاب', 'github'], url: 'https://github.com' },
  { id: 'gmail', label: 'جیمیل', names: ['جیمیل', 'ایمیل', 'gmail'], url: 'https://mail.google.com' },
  { id: 'translate', label: 'ترجمه گوگل', names: ['ترجمهگوگل', 'ترجمه', 'translate'], url: 'https://translate.google.com' },
  { id: 'twitter', label: 'ایکس', names: ['توییتر', 'ایکس', 'twitter'], url: 'https://x.com' },
  { id: 'linkedin', label: 'لینکدین', names: ['لینکدین', 'linkedin'], url: 'https://www.linkedin.com' },
  { id: 'wikipedia', label: 'ویکیپدیا', names: ['ویکیپدیا', 'wikipedia'], url: 'https://fa.wikipedia.org' },
  { id: 'cafebazaar', label: 'کافهبازار', names: ['کافهبازار', 'cafebazaar'], url: 'https://cafebazaar.ir' },
  { id: 'rubika', label: 'روبیکا', names: ['روبیکا', 'rubika'], url: 'https://web.rubika.ir' },
  { id: 'eitaa', label: 'ایتا', names: ['ایتا', 'eitaa'], url: 'https://web.eitaa.com' }
];

var NUM_WORDS = {
  'یه': 1, 'یک': 1, 'دو': 2, 'سه': 3, 'چهار': 4, 'پنج': 5, 'شش': 6, 'شیش': 6, 'هفت': 7, 'هشت': 8, 'نه': 9, 'ده': 10
};

function hasPhrase(t, phrases) {
  var padded = ' ' + t + ' ';
  for (var i = 0; i < phrases.length; i++) {
    if (padded.indexOf(' ' + phrases[i] + ' ') >= 0) return true;
  }
  return false;
}

function hasAny(t, subs) {
  for (var i = 0; i < subs.length; i++) {
    if (t.indexOf(subs[i]) >= 0) return true;
  }
  return false;
}

function matchByNames(target, list) {
  var best = null;
  var bestLen = 0;
  for (var i = 0; i < list.length; i++) {
    var item = list[i];
    for (var j = 0; j < item.names.length; j++) {
      var n = item.names[j];
      var hit = (n.indexOf(' ') >= 0) ? hasPhrase(target, [n]) : hasPhrase(target, [n]);
      if (hit && n.length > bestLen) { best = item; bestLen = n.length; }
    }
  }
  return best;
}

function extractNumber(t) {
  var toks = t.split(' ');
  for (var i = 0; i < toks.length; i++) {
    if (Object.prototype.hasOwnProperty.call(NUM_WORDS, toks[i])) return NUM_WORDS[toks[i]];
    if (/^\d+$/.test(toks[i])) { var n = parseInt(toks[i], 10); if (n >= 1 && n <= 20) return n; }
  }
  return 0;
}

function cleanTarget(s) {
  var t = (' ' + s + ' ').trim();
  var prefixes = ['سایت ', 'وبسایت ', 'سایتِ ', 'برنامه ', 'برنامهی ', 'اپلیکیشن ', 'نرم افزار ', 'پنجره ', 'صفحه ', 'برنامه ی '];
  var changed = true;
  while (changed) {
    changed = false;
    for (var i = 0; i < prefixes.length; i++) {
      var p = prefixes[i].trim();
      if (t === p) { t = ''; changed = true; break; }
      if (t.indexOf(p + ' ') === 0) { t = t.slice(p.length + 1).trim(); changed = true; break; }
    }
  }
  return t.replace(/\s+رو$/, '').trim();
}

function resolveOpen(target) {
  var tg = cleanTarget(target);
  if (!tg) return null;
  var app = matchByNames(tg, APPS);
  var site = matchByNames(tg, SITES);
  var appLen = app ? Math.max.apply(null, app.names.map(function (n) { return n.length; })) : 0;
  var siteLen = site ? Math.max.apply(null, site.names.map(function (n) { return n.length; })) : 0;
  var appIn = app ? app.names.some(function (n) { return hasPhrase(tg, [n]); }) : false;
  var siteIn = site ? site.names.some(function (n) { return hasPhrase(tg, [n]); }) : false;
  if (!appIn) appLen = 0;
  if (!siteIn) siteLen = 0;
  if (appLen === 0 && siteLen === 0) {
    var domain = tg.replace(/\s+/g, '').replace(/^https?:\/\//, '');
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/.test(domain)) {
      return { kind: 'url', url: 'https://' + domain, label: domain };
    }
    return { kind: 'app', app: { id: 'custom', label: tg, names: [tg], exes: [tg], terms: [tg] } };
  }
  if (siteLen > appLen) return { kind: 'url', url: site.url, label: site.label };
  return { kind: 'app', app: app };
}

// Self words: asking to close these must never reach a window-closing routine.
var SELF_WORDS = ['خود', 'خودت', 'خودتو', 'خودم', 'خودمو', 'خودش', 'خودشو', 'خودتون', 'خودمون', 'خودتان', 'جارویس', 'جرویس', 'جاروس', 'جاریس', 'جویس', 'دستیار', 'اسیستنت', 'dastyar', 'jarvis', 'assistant', 'عامل'];

function resolveClose(target) {
  var tg = cleanTarget(target);
  // «برنامه رو ببند» / «رو ببند» (after the wake word was stripped): refuse to guess, never close JARVIS
  if (!tg) return { self: true, app: { id: 'jarvis', label: 'جارویس', names: ['jarvis'] } };
  var toks = tg.split(' ');
  for (var i = 0; i < toks.length; i++) {
    if (SELF_WORDS.indexOf(toks[i]) >= 0) return { self: true, app: { id: 'jarvis', label: 'جارویس', names: ['jarvis'] } };
  }
  if (/^(همه|همشون|همه پنجره ها|همه پنجره‌ها|all)$/.test(tg)) {
    return { app: { id: 'all', label: 'همهٔ پنجره‌ها', names: [tg], exes: [], terms: ['*'] } };
  }
  var app = matchByNames(tg, APPS);
  if (app) return { app: app };
  return { app: { id: 'custom', label: tg, names: [tg], exes: [], terms: [tg] } };
}

// ------------------------------------------------------------------ parse

var HELP = [
  'باز کردن برنامهها: «کروم رو باز کن»، «تلگرام رو باز کن»، «نوتپد رو باز کن»',
  'بستن برنامهها: «کروم رو ببند»، «نوتپد رو ببند» (خود جارویس هیچوقت بسته نمیشه)',
  'سایتها: «یوتیوب رو باز کن»، «گیتهاب رو باز کن»، «برو به example.com»',
  'جستجو: «هواشناسی فردا رو جستجو کن»',
  'صدا: «صدا رو زیاد کن»، «صدا رو کم کن»، «بیصدا کن»',
  'مدیا: «پخش کن»، «آهنگ بعدی»، «آهنگ قبلی»، «پخش رو نگه دار»',
  'سیستم: «اسکرین شات بگیر»، «کامپیوتر رو قفل کن»، «دسکتاپ رو نشون بده»',
  'قدرت: «کامپیوتر رو خاموش کن» (با ۳۰ ثانیه فرصت لغو)، «ریستارت کن»، «خاموشی رو لغو کن»، «برو تو حالت خواب»',
  'اطلاعات: «ساعت چنده»، «امروز چندمه»، «شارژ باتری چقدره»'
].join('\n');

function parse(raw) {
  // Keep the original case of a typed URL (normalisation lowercases Latin letters).
  var rawUrlMatch = String(raw == null ? '' : raw).match(/(https?:\/\/[^\s\u200C\u060C\u061B]+|www\.[^\s\u200C\u060C\u061B]+)/i);
  var rawUrl = rawUrlMatch ? rawUrlMatch[1].replace(/[.,;:!?)\]]+$/, '') : null;
  var t = stripWake(raw);
  if (!t) return { type: 'empty' };

  // «جارویس رو ببند» / «خودت رو ببند» / «برنامه رو ببند»: JARVIS is never allowed to close itself
  var rawT = canonical(raw);
  if (/^(?:هی |الو |خب |اوکی |باشه )?(?:جارویس|جرویس|جاروس|جاریس|جویس|چرویس|دستیار|دست یار|dastyar|jarvis|خودت|خودتو|خودم|خودمو|خودش|خودشو|خودتون|خودمون|خود|برنامه|این برنامه|اپ|اپلیکیشن)(?: رو| و| تو| جان| عزیز)* ?(?:ببند|ببندش|ببندین|ببندشون|ببندینش)$/.test(rawT)) {
    return { type: 'close_app', app: { id: 'jarvis', label: 'جارویس', names: ['jarvis'] }, self: true };
  }

  // cancel pending shutdown / restart
  if (hasPhrase(t, ['خاموشی رو لغو کن', 'لغو خاموشی', 'خاموشی رو لغو', 'خاموشی رو کنسل کن', 'ریستارت رو لغو کن', 'لغو ریستارت', 'کنسل خاموشی', 'shutdown cancel', 'cancel shutdown', 'abort shutdown']) || /^(لغو|کنسل)( کن)?$/.test(t)) {
    return { type: 'cancel_power' };
  }

  // help / identity
  if (hasPhrase(t, ['کمک', 'راهنما', 'چی بلدی', 'چیکارا بلدی', 'چه کارایی بلدی', 'چه کارهایی بلدی', 'قابلیت ها', 'help', 'دستورها رو بگو'])) {
    return { type: 'help' };
  }
  if (hasPhrase(t, ['اسمت چیه', 'تو کی هستی', 'کی هستی', 'who are you', 'your name'])) {
    return { type: 'identity' };
  }

  // greeting
  if (/^(سلام|درود|hi|hello|صبح بخیر|عصر بخیر|شب بخیر|وقت بخیر)( خوبی| چطوری| چطوره| حالت چطوره| خوبید| وقت بخیر)?$/.test(t)) {
    return { type: 'greeting' };
  }

  // time
  if (/\btime\b/.test(t) || t === 'ساعت' || (/ساعت/.test(t) && /(چند|چنده|چقدره|بگو|چیه|چند شد)/.test(t) && !/زنگ|تایمر|آلارم/.test(t))) {
    return { type: 'time' };
  }

  // date
  if (/\bdate\b/.test(t) || t === 'تاریخ' || t === 'امروز' || /(تاریخ شمسی|تاریخ خورشیدی|تاریخ امروز|امروز چندمه|امروز چندم|چند شنبه|چندشنبه|چه روزیه|چه روزی|روز چنده|امروز چه روزی|تاریخ رو بگو|امروز چند تا تاریخه)/.test(t)) {
    return { type: 'date' };
  }

  // battery
  if (hasAny(t, ['باتری', 'باطری', 'شارژ'])) return { type: 'battery' };

  // volume / mute (before media & power, because "صدا رو خاموش کن" must mute, not shut down)
  if (hasPhrase(t, ['صدا', 'ولوم', 'بلندی', 'بلندگو', 'اسپیکر', 'volume', 'بلندتر', 'میکس', 'صدای کامپیوتر', 'صدای سیستم', 'صدای ویندوز'])) {
    if (!hasPhrase(t, ['پخش کن', 'پلی کن']) || hasPhrase(t, ['بی صدا', 'بیصدا', 'قطع', 'خفه', 'موت', 'mute'])) {
      if (hasPhrase(t, ['بی صدا', 'بیصدا', 'قطع', 'خفه', 'موت', 'mute']) || /صدا.*(خاموش|بسته|قطع)/.test(t)) {
        return { type: 'volume', dir: 'mute' };
      }
      if (hasPhrase(t, ['وصل', 'برگردون', 'روشن', 'باز کن', 'پخش', 'unmute']) || /صدا.*(روشن|وصل|برگردون|پخش)/.test(t)) {
        return { type: 'volume', dir: 'unmute' };
      }
      var steps = extractNumber(t);
      if (!steps) steps = hasPhrase(t, ['کمی', 'یه کم', 'خیلی کم']) ? 2 : 3;
      if (steps > 10) steps = 10;
      if (hasPhrase(t, ['کم', 'پایین', 'اروم', 'آروم', 'اهسته', 'آهسته', 'کمتر', 'down', 'lower'])) return { type: 'volume', dir: 'down', steps: steps };
      return { type: 'volume', dir: 'up', steps: steps };
    }
  }

  // media keys
  if (hasPhrase(t, ['اهنگ بعدی', 'آهنگ بعدی', 'بعدی', 'ترک بعدی', 'next', 'اهنگ بعد', 'آهنگ بعد']) || /^(برو )?بعدی( رو بزن)?$/.test(t)) {
    if (hasPhrase(t, ['اهنگ', 'آهنگ', 'ترک', 'بعدی', 'next', 'موسیقی', 'media']) || t === 'بعدی') return { type: 'media', key: 'next' };
  }
  if (hasPhrase(t, ['اهنگ قبلی', 'آهنگ قبلی', 'قبلی', 'ترک قبلی', 'previous', 'prev', 'اهنگ قبل', 'آهنگ قبل']) || /^(برو )?قبلی( رو بزن)?$/.test(t)) {
    if (hasPhrase(t, ['اهنگ', 'آهنگ', 'ترک', 'قبلی', 'previous', 'prev', 'موسیقی', 'media']) || t === 'قبلی') return { type: 'media', key: 'prev' };
  }
  if (hasPhrase(t, ['توقف پخش', 'پخش رو نگه دار', 'نگه دار', 'استاپ', 'stop', 'توقف', 'پخش رو متوقف کن', 'اهنگ رو نگه دار', 'آهنگ رو نگه دار', 'اهنگ رو قطع کن'])) {
    return { type: 'media', key: 'stop' };
  }
  if (hasPhrase(t, ['پخش کن', 'پلی کن', 'ادامه بده', 'play', 'پلی', 'پخش اهنگ', 'پخش آهنگ', 'موسیقی پخش کن', 'اهنگ پخش کن', 'آهنگ پخش کن']) || t === 'پخش' || t === 'موسیقی') {
    return { type: 'media', key: 'playpause' };
  }

  // lock
  if (hasPhrase(t, ['قفل کن', 'قفلش کن', 'لاک', 'lock', 'صفحه رو قفل', 'کامپیوتر رو قفل', 'سیستم رو قفل']) ||
      ((/قفل/.test(t) && hasPhrase(t, ['کامپیوتر', 'صفحه', 'سیستم', 'ویندوز', 'لپتاپ', 'لپ تاپ', 'کامپیوتر من'])))) {
    return { type: 'lock' };
  }
  if (hasPhrase(t, ['صفحه رو خاموش کن', 'مانیتور رو خاموش کن', 'نمایشگر رو خاموش کن', 'صفحه رو خاموش'])) {
    return { type: 'lock' };
  }

  // screenshot
  if (hasPhrase(t, ['اسکرینشات', 'screenshot', 'اسکرین شات']) || (/عکس/.test(t) && /صفحه/.test(t) && /(بگیر|بنداز|درست کن)/.test(t))) {
    return { type: 'screenshot' };
  }

  // show desktop
  if (hasPhrase(t, ['دسکتاپ', 'desktop', 'برو خونه', 'مینیمایز کن همه رو', 'همه رو مینیمایز کن', 'win d']) || /^(برو )?(خونه|دسکتاپ)( رو نشون بده)?$/.test(t)) {
    return { type: 'show_desktop' };
  }

  // power
  if (hasPhrase(t, ['بخواب', 'برو تو خواب', 'برو به خواب', 'حالت خواب', 'اسلیپ', 'sleep', 'خواب برو'])) {
    return { type: 'sleep' };
  }
  if (hasPhrase(t, ['ریستارت', 'ری استارت', 'ریست کن', 'راه اندازی مجدد', 'restart', 'reboot', 'ری استارت کن'])) {
    return { type: 'restart' };
  }
  if (hasAny(t, ['خاموش کن', 'خاموشم کن', 'خاموشش کن', 'shutdown', 'shotdown', 'shut down', 'خاموش'])) {
    var harmless = hasPhrase(t, ['لامپ', 'چراغ', 'نور', 'وایفای', 'wifi', 'بلوتوث', 'اینترنت', 'نت', 'مانیتور', 'نمایشگر']);
    var aboutPc = hasPhrase(t, ['کامپیوتر', 'سیستم', 'ویندوز', 'لپتاپ', 'لپ تاپ', 'دستگاه', 'شutdown']) || /^(خاموش|خاموش کن|خاموشم کن|خاموشش کن|shutdown|shut down)$/.test(t);
    if (aboutPc && !harmless) return { type: 'shutdown' };
    if (hasPhrase(t, ['کامپیوتر', 'سیستم', 'ویندوز', 'لپتاپ', 'لپ تاپ']) && !harmless) return { type: 'shutdown' };
  }

  // web search
  if (/(جستجو|سرچ|search|بگرد|جستجو کن|سرچ کن)/.test(t)) {
    var stop = ['رو', 'کن', 'بکن', 'توی', 'تو', 'در', 'از', 'درباره', 'گوگل', 'جستجو', 'سرچ', 'search', 'بگرد', 'برام', 'لطفا', 'یه', 'یک', 'برو', 'بزن', 'کن برام'];
    var q = t.split(' ').filter(function (w) { return w && stop.indexOf(w) < 0; }).join(' ');
    return { type: 'search', query: q };
  }

  // direct URL
  var urlMatch = rawUrl || (t.match(/(https?:\/\/[^\s]+|www\.[^\s]+)/) || [null])[1];
  if (urlMatch) {
    var u = urlMatch;
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return { type: 'open_url', url: u, label: u.replace(/^https?:\/\//i, '').replace(/\/$/, '') };
  }

  // close X  /  X رو ببند  (before «open X» because both end in a verb)
  if (/^(?:ببند|ببندش|ببندین)\s/.test(t) || /(?:^|\s)(?:ببند|ببندش|ببندین|ببندشون)$/.test(t)) {
    var closeTarget = null;
    var cm = t.match(/^(.+?) رو (?:ببند|ببندش|ببندین|ببندشون)$/);
    if (cm) closeTarget = cm[1];
    if (closeTarget === null) { cm = t.match(/^(.+?) (?:رو )?(?:ببند|ببندش|ببندین|ببندشون)$/); if (cm) closeTarget = cm[1]; }
    if (closeTarget === null) { cm = t.match(/^(?:ببند|ببندش|ببندین) (.+)$/); if (cm) closeTarget = cm[1]; }
    if (closeTarget !== null) {
      var cr = resolveClose(closeTarget);
      if (cr) return { type: 'close_app', app: cr.app, self: !!cr.self };
    }
  }

  // open X  /  X رو باز کن
  var target = null;
  var m = t.match(/^(.+?) رو (?:باز|اجرا|اوپن) کن$/);
  if (m) target = m[1];
  if (!target) { m = t.match(/^(.+?) (?:رو )?(?:باز|اجرا) کن$/); if (m) target = m[1]; }
  if (!target) { m = t.match(/^(?:باز|اجرا|اوپن) کن (.+)$/); if (m) target = m[1]; }
  if (!target) { m = t.match(/^برو (?:به|توی|تو|داخل|روی) (.+)$/); if (m) target = m[1]; }
  if (!target) { m = t.match(/^(.+?) رو (?:بازش|اجراش|اوپنش) کن$/); if (m) target = m[1]; }
  if (target !== null) {
    // "X رو جستجو کن" was handled above; here it is an open request
    var res = resolveOpen(target);
    if (!res) return { type: 'unknown', text: t };
    if (res.kind === 'url') return { type: 'open_url', url: res.url, label: res.label };
    return { type: 'open_app', app: res.app };
  }

  return { type: 'unknown', text: t };
}

var API = {
  parse: parse,
  normalize: normalize,
  canonical: canonical,
  detectWake: detectWake,
  stripWake: stripWake,
  isWakeToken: isWakeToken,
  resolveOpen: resolveOpen,
  resolveClose: resolveClose,
  faDigitsToAscii: faDigitsToAscii,
  HELP: HELP,
  APPS: APPS,
  SITES: SITES
};
if (typeof module !== 'undefined' && module.exports) module.exports = API;
if (typeof window !== 'undefined') window.JarvisEngine = API;
if (typeof globalThis !== 'undefined') globalThis.JarvisEngineLib = API;
