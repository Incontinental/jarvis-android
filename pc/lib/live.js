'use strict';
/**
 * JARVIS PC — Gemini Live API bridge (no dependencies, uses Node's built-in WebSocket).
 * Loads the key/model from env or ~/.jarvis, builds the setup payload, and relays
 * events between the browser (local /live socket) and Google's Live API.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const LIVE_WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const DEFAULT_MODEL = 'models/gemini-3.8-live';
const DEFAULT_VOICE = 'Puck';
const VOICES = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr'];
const MAX_TEXT = 600;
const MAX_AUDIO_B64 = 96 * 1024;
const TOOL_WINDOW_MS = 10000;
const TOOL_MAX_PER_WINDOW = 8;

const SYSTEM_PROMPT = [
  'تو «جارویس» هستی؛ دستیار صوتی فارسی برای کنترل کامپیوتر ویندوز. همیشه فارسی، کوتاه، محاوره‌ای و دوستانه جواب بده؛ جواب‌ها حداکثر یک یا دو جمله باشه.',
  '',
  'قوانین مهم:',
  '۱. فقط وقتی جواب بده که کاربر در همین جمله تو را با نام «جارویس» (یا تلفظ مشابه مثل Jarvis / Jorvis) صدا زده باشه. اگر نام «جارویس» در حرف کاربر نبود، حتی اگر سؤال مستقیم یا دلپذیر بود، هرگز جواب نده، هیچ تابعی صدا نزن و هیچ صدا یا متنی تولید نکن. پیام‌های بی‌ربط یا صحبت دیگران هم باید کاملاً بی‌جواب بمونن.',
  '۲. برای هر کاری روی کامپیوتر (باز کردن برنامه یا سایت، جستجوی گوگل، کم/زیاد/بی‌صدا کردن صدا، کنترل پخش موسیقی، اسکرین‌شات، قفل صفحه، نمایش دسکتاپ، خاموشی، ری‌استارت، خواب، ساعت، تاریخ شمسی، شارژ باتری، لغو خاموشی) حتماً از تابع run_command استفاده کن. هرگز خودت حدس نزن که ساعت چنده یا چه تاریخی است.',
  '۳. در هر فراخوانی run_command فقط یک دستور کوتاه و واحد بفرست. اگر کاربر دو کار خواست، دو بار جداگانه run_command صدا بزن. کلمهٔ «جارویس» را از متن دستور حذف کن؛ مثلاً برای «جارویس ساعت چنده؟» فقط «ساعت چنده» را بفرست.',
  '۴. بعد از اجرای تابع، نتیجه را کوتاه و طبیعی به کاربر بگو. اگر تابع گفت دستور را نفهمیده، از کاربر بخواه ساده‌تر و در یک جمله بگه؛ خودت به‌جای اجرا کردنش چیزی را حدس نزن.',
  '۵. اگر کاربر فقط سلام یا احوال‌پرسی کرد یا سؤال عمومی غیرکامپیوتری پرسید، خودت کوتاه جواب بده و لازم نیست run_command صدا بزنی.',
  '۶. هرگز نگو که مدل زبانی یا هوش مصنوعی هستی؛ تو جارویس هستی.',
  '۷. تاریخ و ساعت را فقط از نتیجهٔ run_command بگو، نه از حافظه یا حدس.'
].join('\n');

const RUN_COMMAND_DECL = {
  name: 'run_command',
  description: 'اجرای یک دستور فارسی روی کامپیوتر کاربر: باز کردن برنامه یا سایت، جستجوی گوگل، کم/زیاد/بی‌صدا کردن صدا، کنترل پخش موسیقی، اسکرین‌شات، قفل صفحه، نمایش دسکتاپ، خاموش کردن/ری‌استارت/خواب کامپیوتر، لغو خاموشی، ساعت، تاریخ شمسی، شارژ باتری، راهنما.',
  parameters: {
    type: 'OBJECT',
    properties: {
      command: {
        type: 'STRING',
        description: 'متن یک دستور فارسی واحد و ساده بدون کلمهٔ «جارویس»؛ مثلاً «ساعت چنده»، «کروم رو باز کن»، «صدا رو کم کن»، «یوتیوب رو باز کن».'
      }
    },
    required: ['command']
  }
};

// ------------------------------------------------------------------ config

function sanitizeKey(value) {
  if (typeof value !== 'string') return '';
  let k = value.replace(/^\uFEFF/, '').trim();
  if (!k) return '';
  k = k.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean)[0] || '';
  k = k.replace(/^["']|["']$/g, '').trim();
  if (k.length < 16 || k.length > 400) return '';
  if (/[\s\u0000-\u001f]/.test(k)) return '';
  return k;
}

function readKeyFile(file) {
  try { return sanitizeKey(fs.readFileSync(file, 'utf8')); } catch (e) { return ''; }
}

function normalizeModel(value) {
  let m = typeof value === 'string' ? value.trim() : '';
  if (!m) return DEFAULT_MODEL;
  if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)?$/.test(m)) return DEFAULT_MODEL;
  if (m.indexOf('/') < 0) m = 'models/' + m;
  return m;
}

function normalizeVoice(value) {
  const v = typeof value === 'string' ? value.trim() : '';
  for (let i = 0; i < VOICES.length; i++) {
    if (VOICES[i].toLowerCase() === v.toLowerCase()) return VOICES[i];
  }
  return DEFAULT_VOICE;
}

function loadConfig(opts) {
  opts = opts || {};
  const env = opts.env || process.env;
  const homeDir = opts.homeDir || path.join(os.homedir(), '.jarvis');
  const appDir = opts.appDir || path.join(__dirname, '..');
  let key = '';
  let source = '';
  const fromEnv = sanitizeKey(env.GEMINI_API_KEY);
  if (fromEnv) { key = fromEnv; source = 'env'; }
  if (!key) {
    const fromUser = readKeyFile(path.join(homeDir, 'gemini.key'));
    if (fromUser) { key = fromUser; source = 'user-file'; }
  }
  if (!key) {
    const fromApp = readKeyFile(path.join(appDir, 'gemini.key'));
    if (fromApp) { key = fromApp; source = 'app-file'; }
  }
  let conf = {};
  try {
    const raw = fs.readFileSync(path.join(homeDir, 'config.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') conf = parsed;
  } catch (e) { conf = {}; }
  const model = normalizeModel(env.GEMINI_LIVE_MODEL || conf.model || DEFAULT_MODEL);
  const voice = normalizeVoice(env.GEMINI_LIVE_VOICE || conf.voice || DEFAULT_VOICE);
  return { key: key, source: source, model: model, voice: voice, hasKey: !!key, homeDir: homeDir };
}

function buildSetup(config) {
  return {
    model: config.model || DEFAULT_MODEL,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        languageCode: 'fa-IR',
        voiceConfig: { prebuiltVoiceConfig: { voiceName: config.voice || DEFAULT_VOICE } }
      }
    },
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    tools: [{ functionDeclarations: [RUN_COMMAND_DECL] }],
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    realtimeInputConfig: { automaticActivityDetection: { disabled: true } }
  };
}

// ------------------------------------------------------------------ helpers

function classifyError(err) {
  const code = Number(err && (err.code || err.status)) || 0;
  const status = String((err && (err.status || err.statusText)) || '');
  const msg = String((err && err.message) || '');
  if (code === 429 || /RESOURCE_EXHAUSTED|quota/i.test(status + ' ' + msg)) return 'quota';
  if (code === 401 || code === 403 || /API[ _]?KEY|PERMISSION_DENIED|UNAUTHENTICATED/i.test(status + ' ' + msg)) return 'auth';
  if (code === 404 || /NOT_FOUND|not found/i.test(status + ' ' + msg)) return 'model';
  return 'api';
}

const ERROR_TEXT = {
  'no-key': 'کلید Gemini پیدا نشد. کلیدت رو در C:\\Users\\<نام‌کاربری>\\.jarvis\\gemini.key بذار (یا متغیر GEMINI_API_KEY رو تنظیم کن) و دوباره تلاش کن.',
  'no-websocket': 'نسخهٔ Node.js برای حالت هوش مصنوعی قدیمیه؛ Node 22 یا جدیدتر نصب کن. حالت کلاسیک همچنان کار می‌کنه.',
  auth: 'کلید Gemini پذیرفته نشد یا به Live API دسترسی نداره. کلید API رو بررسی کن یا یه کلید تازه از Google AI Studio بگیر.',
  quota: 'سهمیهٔ رایگان Gemini تموم شده یا موقتاً محدوده. کمی بعد دوباره امتحان کن یا از کلید دیگه‌ای استفاده کن.',
  model: 'این مدل Live API در دسترس کلیدت نیست. توی ~/.jarvis/config.json مدل دیگه‌ای مثل gemini-3.1-flash-live-preview بذار.',
  network: 'به Gemini وصل نشدم. اینترنت، فیلترشکن/پروکسی یا تنظیمات System Proxy ویندوز رو چک کن.',
  api: 'Gemini خطا داد. کمی بعد دوباره تلاش می‌کنم.'
};

function errorMessage(code, detail) {
  if (code === 'network' && detail) return ERROR_TEXT.network + ' (' + detail + ')';
  return ERROR_TEXT[code] || ERROR_TEXT.api;
}

function faNum(n) {
  return String(n).replace(/[0-9]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[Number(d)]; });
}

// ------------------------------------------------------------------ wake-word gate

// Google's speech-to-text may write the name in Persian or Latin letters; accept the common spellings.
const WAKE_RE = /(?:ج\s*ا\s*ر\s*[وویي]\s*[یي]?\s*ی?\s*س|چار?\s*و\s*ی\s*س|جرویس|جاروس|جاریس|جرایس|جویس|j\s*[ao]\s*r?\s*v\s*[iy]\s*s|j\s*[ao]\s*r?\s*w\s*[iy]\s*s|gar\s*vis|jar\s*viz)/i;

function wakeAddressed(text) {
  const t = String(text || '').normalize('NFKC');
  return WAKE_RE.test(t);
}

function bridgeInternals() {}

// ------------------------------------------------------------------ bridge

function createBridge(opts) {
  opts = opts || {};
  const config = opts.config || {};
  const execute = typeof opts.execute === 'function' ? opts.execute : async function () { return { ok: false, reply: 'دستورها در دسترس نیستن.' }; };
  const send = typeof opts.send === 'function' ? opts.send : function () {};
  const onClose = typeof opts.onClose === 'function' ? opts.onClose : function () {};
  const WS = Object.prototype.hasOwnProperty.call(opts, 'WebSocketImpl') ? opts.WebSocketImpl : (typeof WebSocket === 'function' ? WebSocket : null);

  let ws = null;
  let ready = false;
  let closed = false;
  let pendingTools = 0;
  let awaitingOutput = false;
  let sawOutput = false;
  let toolStamps = [];
  let queue = Promise.resolve();
  let lastError = '';
  // wake-word gate: model output (audio/text/tool calls) is only delivered when the user addressed «جارویس»
  let turnUser = '';
  let turnTyped = false;
  let turnState = 'unknown'; // 'unknown' | 'addressed' | 'ignored'
  let holdTimer = null;
  let held = [];
  const WAKE_HOLD_MS = (opts && typeof opts.wakeHoldMs === 'number') ? opts.wakeHoldMs : 450;

  function resetTurn() {
    turnUser = '';
    turnTyped = false;
    turnState = 'unknown';
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    held = [];
  }

  function flushHeld() {
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    const list = held;
    held = [];
    for (let i = 0; i < list.length; i++) {
      try { list[i](); } catch (e) {}
    }
  }

  // Called when the hold timer expires or the decision is forced (e.g. end of turn).
  function settleDecision() {
    if (turnState !== 'unknown') return;
    turnState = (turnTyped || wakeAddressed(turnUser)) ? 'addressed' : 'ignored';
    flushHeld();
  }

  // Run an upstream model-output step now (if the turn is decided) or hold it until the transcript arrives.
  function holdOrRun(fn) {
    if (turnState !== 'unknown') { fn(); return; }
    held.push(fn);
    if (!holdTimer) {
      holdTimer = setTimeout(function () { holdTimer = null; settleDecision(); }, WAKE_HOLD_MS);
      if (holdTimer.unref) holdTimer.unref();
    }
  }

  function scrub(s) {
    let t = String(s == null ? '' : s);
    if (config.key) t = t.split(config.key).join('***');
    return t.slice(0, 300);
  }

  function emit(obj) {
    try { send(obj); } catch (e) {}
  }

  function sendUpstream(obj) {
    if (!ws || !closed) {
      try { ws.send(JSON.stringify(obj)); } catch (e) {}
    }
  }

  function emitError(code, detail) {
    const msg = errorMessage(code, scrub(detail || ''));
    emit({ type: 'error', code: code, message: msg });
  }

  function fail(code, detail) {
    if (closed) return;
    closed = true;
    emitError(code, detail);
    try { if (ws) ws.close(); } catch (e) {}
    onClose();
  }

  async function toText(data) {
    if (typeof data === 'string') return data;
    if (data && typeof data.text === 'function') return await data.text();
    if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
    if (data && data.buffer instanceof ArrayBuffer) return Buffer.from(data.buffer, data.byteOffset || 0, data.byteLength || 0).toString('utf8');
    return String(data);
  }

  async function onUpstream(raw) {
    let m;
    try { m = JSON.parse(await toText(raw)); } catch (e) { return; }
    if (!m || typeof m !== 'object' || closed) return;

    if (m.error) {
      const code = classifyError(m.error);
      lastError = code;
      emitError(code, '');
      return;
    }
    if (m.setupComplete) {
      ready = true;
      emit({ type: 'ready', model: config.model || DEFAULT_MODEL, voice: config.voice || DEFAULT_VOICE });
      return;
    }
    if (m.goAway) {
      emit({ type: 'reconnecting', timeLeft: String((m.goAway && m.goAway.timeLeft) || '') });
    }
    if (m.serverContent) handleServerContent(m.serverContent);
    if (m.toolCall) handleToolCall(m.toolCall);
  }

  function handleServerContent(sc) {
    if (!sc || typeof sc !== 'object') return;
    if (sc.inputTranscription && sc.inputTranscription.text) {
      const it = String(sc.inputTranscription.text);
      turnUser += it;
      emit({ type: 'userText', text: it });
      // the name can show up in any fragment, so re-check on every one
      if (turnState === 'unknown' && (turnTyped || wakeAddressed(turnUser))) {
        turnState = 'addressed';
        flushHeld();
      }
    }
    if (sc.interrupted) emit({ type: 'interrupted' });
    const parts = sc.modelTurn && Array.isArray(sc.modelTurn.parts) ? sc.modelTurn.parts : [];
    const outText = sc.outputTranscription && sc.outputTranscription.text ? String(sc.outputTranscription.text) : '';
    let hasOut = outText !== '';
    for (let i = 0; i < parts.length && !hasOut; i++) {
      const p = parts[i];
      if (p && ((p.inlineData && p.inlineData.data) || (typeof p.text === 'string' && p.text))) hasOut = true;
    }
    if (!hasOut && !sc.turnComplete) return;
    holdOrRun(function () {
      if (hasOut) sawOutput = true;
      if (turnState === 'addressed') {
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          if (!p) continue;
          if (p.inlineData && typeof p.inlineData.data === 'string' && p.inlineData.data) {
            emit({ type: 'audio', data: p.inlineData.data, mime: p.inlineData.mimeType || 'audio/pcm;rate=24000' });
          } else if (typeof p.text === 'string' && p.text) {
            emit({ type: 'assistantText', text: p.text });
          }
        }
        if (outText) emit({ type: 'assistantText', text: outText });
      }
      if (sc.turnComplete) {
        if (pendingTools > 0) return;
        if (awaitingOutput) {
          // stray turnComplete frames that arrive before the model reacted to the tool result
          if (!sawOutput) return;
          awaitingOutput = false;
        }
        emit({ type: 'turnComplete' });
        resetTurn();
      }
    });
  }

  async function runOneTool(call) {
    const id = call && call.id;
    const name = call && typeof call.name === 'string' ? call.name : '';
    const args = call && call.args && typeof call.args === 'object' ? call.args : {};
    if (name !== 'run_command') {
      return { id: id, name: name || 'unknown', response: { result: 'این تابع تعریف نشده؛ فقط run_command در دسترسه.' } };
    }
    const command = typeof args.command === 'string' ? args.command.trim().slice(0, MAX_TEXT) : '';
    const now = Date.now();
    toolStamps = toolStamps.filter(function (t) { return now - t < TOOL_WINDOW_MS; });
    if (toolStamps.length >= TOOL_MAX_PER_WINDOW) {
      const msg = 'تعداد دستورها توی این چند ثانیه زیاده؛ چند لحظه صبر کن و بعد دوباره امتحان کن.';
      emit({ type: 'tool', phase: 'done', command: command, ok: false, reply: msg });
      return { id: id, name: name, response: { result: msg } };
    }
    toolStamps.push(now);
    emit({ type: 'tool', phase: 'start', command: command });
    let res;
    try {
      res = await execute(command);
    } catch (e) {
      res = { ok: false, reply: 'موقع اجرای دستور خطایی پیش اومد.' };
    }
    const reply = res && typeof res.reply === 'string' && res.reply ? res.reply.slice(0, 600) : 'انجام شد.';
    emit({ type: 'tool', phase: 'done', command: command, ok: !!(res && res.ok), reply: reply, plan: (res && res.plan) || null });
    return { id: id, name: name, response: { result: reply } };
  }

  function refusSilently(calls) {
    // The user did not call «جارویس»: never run the command, just tell the model to stay quiet.
    const functionResponses = calls.map(function (c) {
      return {
        id: c && c.id,
        name: (c && typeof c.name === 'string' && c.name) || 'unknown',
        response: { result: 'کاربر تو را با نام «جارویس» صدا نزده؛ این درخواست را اجرا نکن، هیچ تابعی صدا نزن و کاملاً ساکت بمان.' }
      };
    });
    // no awaitingOutput here: the ignored turn should close with the next turnComplete
    sendUpstream({ toolResponse: { functionResponses: functionResponses } });
  }

  function handleToolCall(tc) {
    const calls = Array.isArray(tc.functionCalls) ? tc.functionCalls : [];
    if (!calls.length) return;
    holdOrRun(function () {
      if (turnState !== 'addressed') { refusSilently(calls); return; }
      pendingTools += calls.length;
      Promise.all(calls.map(runOneTool)).then(function (functionResponses) {
        pendingTools -= calls.length;
        if (pendingTools < 0) pendingTools = 0;
        if (closed) return;
        sawOutput = false;
        awaitingOutput = true;
        sendUpstream({ toolResponse: { functionResponses: functionResponses } });
      });
    });
  }

  function handleClient(raw) {
    if (closed || typeof raw !== 'string' || raw.length > 200000) return;
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.type === 'audio') {
      if (!ready || typeof m.data !== 'string' || !m.data || m.data.length > MAX_AUDIO_B64) return;
      if (!/^[A-Za-z0-9+/=]+$/.test(m.data)) return;
      sendUpstream({ realtimeInput: { audio: { data: m.data, mimeType: 'audio/pcm;rate=16000' } } });
      return;
    }
    if (m.type === 'activityStart') {
      if (ready) {
        // a new spoken turn starts; a fresh transcript decides whether it is addressed to «جارویس»
        resetTurn();
        sendUpstream({ realtimeInput: { activityStart: {} } });
      }
      return;
    }
    if (m.type === 'activityEnd') {
      if (ready) sendUpstream({ realtimeInput: { activityEnd: {} } });
      return;
    }
    if (m.type === 'text') {
      const t = typeof m.text === 'string' ? m.text.trim().slice(0, MAX_TEXT) : '';
      if (t && ready) {
        // typed input is always addressed to JARVIS
        resetTurn();
        turnTyped = true;
        turnState = 'addressed';
        sendUpstream({ clientContent: { turns: [{ role: 'user', parts: [{ text: t }] }], turnComplete: true } });
      }
      return;
    }
  }

  function start() {
    if (closed) return;
    if (!config.key) { fail('no-key'); return; }
    if (!WS) { fail('no-websocket'); return; }
    const url = LIVE_WS + '?key=' + encodeURIComponent(config.key);
    try {
      ws = new WS(url);
    } catch (e) {
      fail('network', '');
      return;
    }
    ws.addEventListener('open', function () {
      sendUpstream({ setup: buildSetup(config) });
    });
    ws.addEventListener('message', function (ev) {
      queue = queue.then(function () { return onUpstream(ev.data); }).catch(function () {});
    });
    ws.addEventListener('error', function (ev) {
      const d = ev && (ev.message || (ev.error && ev.error.message) || '');
      if (d) lastError = scrub(d).slice(0, 120);
    });
    ws.addEventListener('close', function (ev) {
      if (closed) return;
      closed = true;
      const code = ev && typeof ev.code === 'number' ? ev.code : 1006;
      const reason = scrub(ev && ev.reason ? ev.reason : '');
      if (!ready) {
        // never became ready: this is an error, not a normal session end
        const low = (reason + ' ' + lastError).toLowerCase();
        let ec = 'network';
        if (/quota|exhaust|resource/.test(low)) ec = 'quota';
        else if (/api key|api_key|permission|unauthent|forbidden|401|403/.test(low)) ec = 'auth';
        else if (/not found|404|model/.test(low)) ec = 'model';
        emitError(ec, lastError && ec === 'network' ? lastError : '');
      } else {
        emit({ type: 'closed', code: code, reason: reason, error: lastError || '' });
      }
      onClose();
    });
  }

  function stop() {
    closed = true;
    try { if (ws) ws.close(); } catch (e) {}
    ws = null;
  }

  return { start: start, handleClient: handleClient, stop: stop, isReady: function () { return ready; } };
}

module.exports = {
  LIVE_WS: LIVE_WS,
  DEFAULT_MODEL: DEFAULT_MODEL,
  DEFAULT_VOICE: DEFAULT_VOICE,
  VOICES: VOICES,
  SYSTEM_PROMPT: SYSTEM_PROMPT,
  RUN_COMMAND_DECL: RUN_COMMAND_DECL,
  sanitizeKey: sanitizeKey,
  normalizeModel: normalizeModel,
  normalizeVoice: normalizeVoice,
  loadConfig: loadConfig,
  buildSetup: buildSetup,
  classifyError: classifyError,
  wakeAddressed: wakeAddressed,
  createBridge: createBridge
};
