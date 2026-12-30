(function () {
  'use strict';

  var E = window.JarvisEngine || null;
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  var synth = window.speechSynthesis || null;
  var Live = window.JarvisLive || null;

  function $(id) { return document.getElementById(id); }
  var els = {
    orb: $('orb'), title: $('phaseTitle'), hint: $('phaseHint'), transcript: $('transcript'),
    notice: $('notice'), btnMic: $('btnMic'), btnTts: $('btnTts'), btnHands: $('btnHands'),
    btnAi: $('btnAi'), btnFree: $('btnFree'),
    btnQuit: $('btnQuit'), btnClear: $('btnClear'), form: $('askForm'), input: $('askInput'),
    log: $('log'), logEmpty: $('logEmpty')
  };

  var PHASES = {
    idle: ['شنونده خاموشه', 'برای شروع دکمهٔ «روشن کردن شنونده» رو بزن.'],
    wake: ['شنونده فعاله', 'بگو «جارویس»، «سلام»، «jj.iq»، «دستیار» یا «wake up» و بعد دستورت رو بگو.'],
    command: ['بگو چی لازم داری…', 'مثلاً «کروم رو باز کن» یا «صدا رو کم کن».'],
    processing: ['دارم انجام می‌دم…', 'یه لحظه صبر کن.'],
    speaking: ['دارم جواب می‌دم…', 'جواب رو برات می‌خونم.'],
    connecting: ['دارم به دستیار هوشمند وصل می‌شم…', 'یه لحظه صبر کن…'],
    ailistening: ['هوش مصنوعی فعاله', 'بگو «جارویس»، «سلام»، «jj.iq»، «دستیار» یا «wake up»؛ بعدش مکالمه باز می‌مونه.'],
    aiopen: ['مکالمه بازه', 'هر چی بگی جواب می‌دم؛ برای بستن بگو «تمام»، «خاموش»، «پایان» یا «خدافظ».'],
    aifree: ['حالت گفتگوی آزاد روشنه', 'هر چی بگی می‌شنوم و انجام می‌دم؛ لازم نیست «جارویس» بگی. برای بستن بگو «تمام» یا «خدافظ».'],
    aitalking: ['می‌شنوم…', 'بعد از جملت جواب می‌دم.'],
    aiprocessing: ['دارم انجام می‌دم…', 'دستورت رو دارم اجرا می‌کنم.'],
    aispeaking: ['دارم جواب می‌دم…', 'صدای جارویس رو می‌شنوی.']
  };

  var AI_PREF_KEY = 'jarvis_pc_ai_v1';
  var FREE_PREF_KEY = 'jarvis_pc_free_v1';
  var AI_ERR_REASONS = {
    'no-key': 'کلید Gemini پیدا نشد؛ حالت کلاسیک فعاله.',
    'old-node': 'نسخهٔ Node.js برای هوش مصنوعی قدیمیه (Node 22+ لازمه)؛ حالت کلاسیک فعاله.'
  };

  var WELCOME = 'سلام! من جارویس هستم؛ دستیار صوتی کامپیوترت. بگو «جارویس» و بعد دستورت رو بگو، یا بزن «کمک» تا لیست کارها رو بگم.';
  var VOICE_MISSING = 'صدای فارسی روی ویندوز پیدا نشد؛ جواب‌ها رو می‌نویسم. برای صدا: Settings → Time & language → Language & region → Add a language → فارسی → Speech.';
  var SR_MISSING = 'مرورگرت تشخیص گفتار (Web Speech) رو نداره. این صفحه رو با Chrome یا Edge باز کن؛ فعلاً می‌تونی دستور رو تایپ کنی.';
  var LOG_KEY = 'jarvis_pc_log_v1';
  var CMD_WINDOW_MS = 8000;
  var WAKE_BUZZ_MS = 25;

  var state = {
    handsFree: true,
    listening: false,
    running: false,
    mode: 'idle',      // 'idle' | 'wake' | 'command' | 'manual'
    tts: true,
    busy: false,
    speaking: false,
    transcript: '',
    noticeText: '',
    noticeErr: false,
    voicesLoaded: false,
    voiceWarned: false,
    backoff: 0,
    // --- Gemini Live (AI) mode ---
    aiAvailable: false,
    aiReason: '',
    aiModel: '',
    aiMode: false,
    aiConnecting: false,
    aiTalking: false,
    aiMic: false,
    freeChat: false,
    sessionOpen: false
  };

  var current = null;
  var restartTimer = 0;
  var cmdTimer = 0;
  var voices = [];
  var logs = [];

  // --- Gemini Live (AI) runtime ---
  var liveCtl = null;
  var aiRetry = 0;
  var aiRetryTimer = 0;
  var aiTurnTimer = 0;
  var aiLastError = null;
  var aiTurn = null;
  var aiUserPref = true;

  // --- top-center orb overlay + BroadcastChannel relay (only when the page is the main app window, ?main=1) ---
  var IS_MAIN = /[?&]main=1(?:&|$)/.test(window.location.search);
  var orbCh = (typeof window.BroadcastChannel === 'function') ? new window.BroadcastChannel('jarvis-orb') : null;
  var orbLevel = 0;
  var orbLastPostAt = 0;
  var orbVoiceBrain = false; // the orb page took over the AI (main window gone) → this page stops its own Live session

  function overlaySignal(ev) {
    if (!IS_MAIN) return;
    var body = JSON.stringify({ page: 'main', event: ev });
    try {
      if (ev !== 'visible' && navigator.sendBeacon) navigator.sendBeacon('/api/overlay/event', new Blob([body], { type: 'application/json' }));
      else fetch('/api/overlay/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
    } catch (e) {}
  }

  function orbStateMsg() {
    var phase = derivePhase();
    return {
      type: 'state', from: 'main', phase: phase, level: orbLevel,
      speaking: !!state.speaking, talking: !!(state.aiTalking || state.aiMic),
      session: !!state.sessionOpen, freeChat: !!state.freeChat,
      ai: !!state.aiMode, connected: !!state.aiMode && !state.aiConnecting,
      hidden: document.visibilityState === 'hidden',
      title: PHASES[phase][0], hint: PHASES[phase][1], ts: Date.now()
    };
  }

  function relayOrb(force) {
    if (!orbCh) return;
    if (!force && Date.now() - orbLastPostAt < 70) return;
    orbLastPostAt = Date.now();
    try { orbCh.postMessage(orbStateMsg()); } catch (e) {}
  }

  function relayLevel(level) {
    orbLevel = Math.max(0, Math.min(1, Number(level) || 0));
    relayOrb(false);
  }

  function pauseAiForOrb() {
    // the orb became the voice brain: let go of the mic and the Live session without changing the user's AI preference
    clearTimeout(aiRetryTimer);
    aiRetryTimer = 0;
    stopAiController();
    state.aiConnecting = false;
    state.aiMic = false;
    state.aiTalking = false;
    state.speaking = false;
    state.sessionOpen = false;
    state.transcript = '';
    aiTurn = null;
    render();
  }

  function resumeAiFromOrb() {
    orbVoiceBrain = false;
    if (state.aiMode && aiUserPref && Live && Live.supported() && !liveCtl) startAiController();
  }

  function initOrbBridge() {
    if (!IS_MAIN || !orbCh) return;
    orbCh.onmessage = function (ev) {
      var m = ev && ev.data;
      if (!m || typeof m !== 'object') return;
      if (m.type === 'hello') { relayOrb(true); return; }
      if (m.type === 'orb') {
        if (m.brain) {
          if (!orbVoiceBrain) { orbVoiceBrain = true; pauseAiForOrb(); }
        } else if (orbVoiceBrain) {
          resumeAiFromOrb();
        }
        relayOrb(true);
      }
    };
    function onHidden() { overlaySignal('hidden'); }
    function onVisible() {
      if (document.visibilityState !== 'visible') return;
      overlaySignal('visible');
      if (orbVoiceBrain) resumeAiFromOrb();
      relayOrb(true);
    }
    window.addEventListener('pagehide', onHidden);
    window.addEventListener('beforeunload', onHidden);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') onHidden(); else onVisible();
    });
    window.addEventListener('pageshow', onVisible);
    window.addEventListener('focus', function () { if (document.visibilityState === 'visible') overlaySignal('visible'); });
    overlaySignal('visible');
    setInterval(function () { relayOrb(true); }, 450);
    relayOrb(true);
  }

  // ------------------------------------------------------------------ small helpers

  function buzz() {
    try { if (navigator.vibrate) navigator.vibrate(WAKE_BUZZ_MS); } catch (e) {}
  }

  function setNotice(text, isErr) {
    state.noticeText = text || '';
    state.noticeErr = !!isErr;
    render();
  }

  function clearNotice() {
    if (state.noticeText) { state.noticeText = ''; state.noticeErr = false; }
  }

  function derivePhase() {
    if (state.aiMode) {
      if (state.speaking) return 'aispeaking';
      if (state.aiTalking) return 'aitalking';
      if (state.busy) return 'aiprocessing';
      if (state.aiConnecting || !state.aiMic) return 'connecting';
      if (state.freeChat) return 'aifree';
      if (state.sessionOpen) return 'aiopen';
      return 'ailistening';
    }
    if (state.busy) return 'processing';
    if (state.speaking) return 'speaking';
    if (state.listening && (state.mode === 'command' || state.mode === 'manual')) return 'command';
    if (state.listening && state.mode === 'wake') return 'wake';
    return 'idle';
  }

  function pickVoice() {
    if (!synth) return null;
    for (var i = 0; i < voices.length; i++) {
      if (/^fa([-_]|$)/i.test(String(voices[i].lang || ''))) return voices[i];
    }
    return null;
  }

  function render() {
    var phase = derivePhase();
    els.orb.dataset.phase = phase;
    els.title.textContent = PHASES[phase][0];
    els.hint.textContent = PHASES[phase][1];
    els.transcript.textContent = state.transcript ? '«' + state.transcript + '»' : '';
    var ai = state.aiMode;
    els.btnMic.textContent = state.listening ? 'خاموش کردن شنونده' : 'روشن کردن شنونده';
    els.btnMic.classList.toggle('stop', state.listening);
    els.btnMic.disabled = ai || !SR;
    els.btnTts.classList.toggle('on', state.tts);
    els.btnTts.setAttribute('aria-pressed', state.tts ? 'true' : 'false');
    els.btnTts.disabled = ai;
    els.btnHands.classList.toggle('on', state.handsFree);
    els.btnHands.setAttribute('aria-pressed', state.handsFree ? 'true' : 'false');
    els.btnHands.disabled = ai || !SR;
    if (els.btnAi) {
      els.btnAi.classList.toggle('on', ai);
      els.btnAi.setAttribute('aria-pressed', ai ? 'true' : 'false');
      els.btnAi.disabled = !state.aiAvailable;
      els.btnAi.textContent = state.aiAvailable ? (ai ? 'هوش مصنوعی: روشن' : 'هوش مصنوعی: خاموش') : 'هوش مصنوعی در دسترس نیست';
      els.btnAi.title = state.aiAvailable
        ? ('Gemini Live' + (state.aiModel ? ' — ' + state.aiModel.replace(/^models\//, '') : ''))
        : (AI_ERR_REASONS[state.aiReason] || 'برای فعال شدن، کلید Gemini رو تنظیم کن.');
    }
    if (els.btnFree) {
      els.btnFree.classList.toggle('on', ai && state.freeChat);
      els.btnFree.setAttribute('aria-pressed', (ai && state.freeChat) ? 'true' : 'false');
      els.btnFree.disabled = !ai;
      els.btnFree.textContent = state.freeChat ? 'گفتگوی آزاد: روشن' : 'گفتگوی آزاد: خاموش';
    }

    var msg = state.noticeText;
    var err = state.noticeErr;
    if (!msg && !ai && state.tts && synth && state.voicesLoaded && !pickVoice()) { msg = VOICE_MISSING; err = false; }
    if (msg) {
      els.notice.textContent = msg;
      els.notice.hidden = false;
      els.notice.classList.toggle('err', !!err);
    } else {
      els.notice.hidden = true;
      els.notice.textContent = '';
    }
  }

  function showTranscript(text) {
    state.transcript = text || '';
    els.transcript.textContent = state.transcript ? '«' + state.transcript + '»' : '';
  }

  // ------------------------------------------------------------------ speech synthesis (replies)

  function loadVoices() {
    if (!synth) return;
    try { voices = synth.getVoices() || []; } catch (e) { voices = []; }
    if (voices.length) state.voicesLoaded = true;
    render();
  }

  function speak(text, done) {
    var finish = function () { if (done) done(); };
    if (!state.tts || !text) { finish(); return; }
    if (!synth) { setNotice('مرورگرت از پاسخ صوتی پشتیبانی نمی‌کنه؛ جواب‌ها رو می‌نویسم.', false); finish(); return; }
    var voice = pickVoice();
    if (!voice) {
      setNotice(VOICE_MISSING, false);
      finish();
      return;
    }
    clearNotice();
    try { synth.cancel(); } catch (e) {}
    pauseForSpeech();
    var u = new SpeechSynthesisUtterance(String(text));
    u.lang = voice.lang || 'fa-IR';
    u.voice = voice;
    u.rate = 1.0;
    u.pitch = 1.0;
    var finished = false;
    var end = function () {
      if (finished) return;
      finished = true;
      state.speaking = false;
      clearTimeout(failsafe);
      resumeAfterSpeech();
      finish();
      render();
    };
    var failsafe = 0;
    u.onend = end;
    u.onerror = end;
    state.speaking = true;
    render();
    try { synth.resume(); } catch (e) {}
    try { synth.speak(u); } catch (e) { end(); return; }
    // safety net: never keep the mic muted forever if the engine skips onend
    failsafe = setTimeout(end, Math.min(45000, 3500 + String(text).length * 110));
  }

  // ------------------------------------------------------------------ speech recognition (input)

  function startRec() {
    if (state.aiMode) return;
    if (!SR || !state.listening || state.running || state.speaking) return;
    clearTimeout(restartTimer);
    var rec;
    try { rec = new SR(); } catch (e) { setNotice(SR_MISSING, true); return; }
    rec.lang = 'fa-IR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    current = rec;
    rec.onstart = function () { if (current !== rec) return; state.running = true; render(); };
    rec.onresult = function (ev) { if (current === rec) onResult(ev); };
    rec.onerror = function (ev) { if (current === rec) onError(ev); };
    rec.onend = function () {
      if (current !== rec) return;
      state.running = false;
      current = null;
      if (state.listening && !state.speaking && !state.busy) {
        var delay = state.backoff || 450;
        restartTimer = setTimeout(startRec, delay);
      }
      render();
    };
    try {
      rec.start();
    } catch (e) {
      restartTimer = setTimeout(startRec, 700);
    }
  }

  function pauseForSpeech() {
    var r = current;
    if (!r) return;
    try { r.abort(); } catch (e) {}
  }

  function resumeAfterSpeech() {
    if (!state.listening) return;
    clearTimeout(restartTimer);
    restartTimer = setTimeout(startRec, 380);
  }

  function stopCurrentRec() {
    clearTimeout(restartTimer);
    var r = current;
    current = null;
    state.running = false;
    if (r) { try { r.abort(); } catch (e) {} }
  }

  function onError(ev) {
    var code = ev && ev.error ? ev.error : 'unknown';
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      state.listening = false;
      state.mode = 'idle';
      stopCurrentRec();
      setNotice('اجازهٔ میکروفون به این صفحه داده نشد. روی آیکون میکروفون توی نوار آدرس مرورگر بزن و «Allow» رو انتخاب کن، بعد دوباره «روشن کردن شنونده» رو بزن.', true);
      return;
    }
    if (code === 'language-not-supported') {
      state.listening = false;
      state.mode = 'idle';
      stopCurrentRec();
      setNotice('تشخیص گفتار فارسی توی این مرورگر در دسترس نیست. با Chrome یا Edge امتحان کن.', true);
      return;
    }
    if (code === 'audio-capture') {
      setNotice('میکروفونی پیدا نشد. اتصال میکروفون یا هدستت رو چک کن.', true);
      state.backoff = 3000;
      return;
    }
    if (code === 'network') {
      state.backoff = 2500;
      setNotice('تشخیص گفتار مرورگر به اینترنت نیاز داره و الان در دسترس نیست؛ هر چند لحظه دوباره تلاش می‌کنم. می‌تونی دستور رو تایپ کنی.', true);
      return;
    }
    if (code === 'aborted') return;
    if (code === 'no-speech') { state.backoff = 0; return; }
    if (code === 'bad-grammar') return;
  }

  function hasCommandChars(s) {
    try { return /[\p{L}\p{N}]{2,}/u.test(s); } catch (e) { return String(s).replace(/[^\w\u0600-\u06FF]/g, '').length >= 2; }
  }

  function armCommandTimer(ms) {
    clearTimeout(cmdTimer);
    cmdTimer = setTimeout(function () {
      if (state.mode !== 'command' || state.busy) return;
      state.mode = state.handsFree ? 'wake' : 'idle';
      state.transcript = '';
      render();
    }, ms);
  }

  function armFromWake(rest, isFinal) {
    if (state.mode !== 'command') {
      state.mode = 'command';
      buzz();
    }
    armCommandTimer(CMD_WINDOW_MS);
    var clean = String(rest || '').trim();
    if (isFinal && hasCommandChars(clean)) {
      clearTimeout(cmdTimer);
      submitCommand(clean);
      return;
    }
    if (clean) showTranscript(clean);
    render();
  }

  function onInterim(text) {
    if (!text || state.busy) return;
    if (state.mode === 'wake') {
      showTranscript(text);
      if (E) {
        var w = E.detectWake(text);
        if (w.found) armFromWake(w.rest, false);
      }
    } else if (state.mode === 'command') {
      showTranscript(text);
      armCommandTimer(CMD_WINDOW_MS);
    } else if (state.mode === 'manual') {
      showTranscript(text);
    }
  }

  function onFinal(text) {
    var t = String(text || '').trim();
    if (!t) return;
    if (state.mode === 'wake') {
      if (!E) return;
      var w = E.detectWake(t);
      if (w.found) armFromWake(w.rest, true);
    } else if (state.mode === 'command') {
      var clean = t;
      if (E) { var w2 = E.detectWake(clean); if (w2.found) clean = w2.rest; }
      clean = String(clean || '').trim();
      if (clean) {
        clearTimeout(cmdTimer);
        submitCommand(clean);
      } else {
        armCommandTimer(CMD_WINDOW_MS);
      }
    } else if (state.mode === 'manual') {
      clearTimeout(cmdTimer);
      submitCommand(t);
    }
  }

  function onResult(ev) {
    state.backoff = 0;
    var interim = '';
    for (var i = ev.resultIndex; i < ev.results.length; i++) {
      var res = ev.results[i];
      if (!res || !res[0]) continue;
      var txt = String(res[0].transcript || '').trim();
      if (!txt) continue;
      if (res.isFinal) onFinal(txt); else interim += (interim ? ' ' : '') + txt;
    }
    if (interim) onInterim(interim);
  }

  // ------------------------------------------------------------------ commands

  function submitCommand(raw) {
    var text = String(raw || '').trim();
    if (!text) return;
    if (state.busy) return;
    if (state.aiMode && liveCtl && liveCtl.isReady()) {
      var t = ensureAiTurn();
      t.user = (cleanUserText(t) ? cleanUserText(t) + ' ' : '') + text;
      state.transcript = cleanUserText(t);
      state.busy = true;
      touchAiTurn();
      render();
      liveCtl.sendText(text);
      return;
    }
    state.busy = true;
    clearTimeout(cmdTimer);
    showTranscript(text);
    render();
    var entry = { t: Date.now(), heard: text, reply: '…', ok: true, pending: true };
    logs.push(entry);
    trimLogs();
    renderLog();
    saveLog();
    fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text })
    }).then(function (r) { return r.json(); })
      .then(function (data) { finishCommand(entry, data); })
      .catch(function () {
        finishCommand(entry, { ok: false, reply: 'ارتباط با سرور محلی جارویس برقرار نشد. مطمئن شو پنجرهٔ JARVIS بازه و دوباره تلاش کن.' });
      });
  }

  function finishCommand(entry, data) {
    state.busy = false;
    entry.ok = !!(data && data.ok);
    entry.reply = (data && data.reply) ? String(data.reply) : 'جوابی نگرفتم.';
    delete entry.pending;
    saveLog();
    renderLog();
    var fromVoiceCommand = (state.mode === 'command');
    if (fromVoiceCommand) {
      state.mode = state.handsFree ? 'wake' : 'idle';
      state.transcript = '';
    }
    render();
    speak(entry.reply, function () {
      if (state.mode === 'manual') {
        state.listening = false;
        state.mode = 'idle';
        state.transcript = '';
        stopCurrentRec();
      }
      render();
    });
  }

  // ------------------------------------------------------------------ log list

  function trimLogs() { if (logs.length > 40) logs = logs.slice(logs.length - 40); }

  function loadLog() {
    try {
      var raw = window.localStorage.getItem(LOG_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      logs = Array.isArray(arr) ? arr.filter(function (x) { return x && typeof x.heard === 'string'; }).slice(-40) : [];
    } catch (e) { logs = []; }
  }

  function saveLog() {
    try {
      var keep = logs.filter(function (x) { return !x.pending; });
      window.localStorage.setItem(LOG_KEY, JSON.stringify(keep.slice(-40)));
    } catch (e) {}
  }

  function faTimeOf(ms) {
    try {
      return new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
    } catch (e) {
      var d = new Date(ms);
      return String(d.getHours()) + ':' + String(d.getMinutes());
    }
  }

  function renderLog() {
    while (els.log.firstChild) els.log.removeChild(els.log.firstChild);
    var list = logs.slice().reverse();
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var li = document.createElement('li');
      if (!item.ok) li.className = 'bad';
      var h = document.createElement('div');
      h.className = 'heard';
      h.textContent = '«' + item.heard + '»';
      var r = document.createElement('div');
      r.className = 'reply';
      r.textContent = item.pending ? 'در حال اجرا…' : item.reply;
      var tm = document.createElement('time');
      tm.textContent = faTimeOf(item.t);
      li.appendChild(h);
      li.appendChild(r);
      li.appendChild(tm);
      els.log.appendChild(li);
    }
    els.logEmpty.hidden = logs.length > 0;
  }

  // ------------------------------------------------------------------ Gemini Live (AI) mode

  function meaningfulText(s) {
    var t = String(s || '').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    try { if (!/[\p{L}\p{N}]/u.test(t)) return ''; } catch (e) { if (!/[A-Za-z0-9\u0600-\u06FF]/.test(t)) return ''; }
    return t;
  }

  function cleanUserText(turn) {
    return String((turn && turn.user) || '').replace(/\s+/g, ' ').trim();
  }

  function ensureAiTurn() {
    if (!aiTurn) aiTurn = { user: '', assistant: '', tool: null, entry: null };
    return aiTurn;
  }

  function touchAiTurn() {
    clearTimeout(aiTurnTimer);
    aiTurnTimer = setTimeout(function () {
      if (state.aiMode && aiTurn && (aiTurn.entry || aiTurn.user || aiTurn.assistant)) finalizeAiTurn(true);
    }, 45000);
  }

  function finalizeAiTurn(force) {
    clearTimeout(aiTurnTimer);
    var turn = aiTurn;
    aiTurn = null;
    state.busy = false;
    if (!turn) { render(); return; }
    var user = cleanUserText(turn);
    var assistant = meaningfulText(turn.assistant);
    var tool = turn.tool;
    var entry = turn.entry;
    if (entry) {
      entry.reply = assistant || (tool && tool.reply) || 'انجام شد.';
      entry.ok = tool ? !!tool.ok : true;
      delete entry.pending;
      saveLog();
      renderLog();
    } else if (assistant) {
      logs.push({ t: Date.now(), heard: user || '—', reply: assistant, ok: true });
      trimLogs();
      saveLog();
      renderLog();
    }
    state.transcript = '';
    render();
  }

  function stopAiController() {
    clearTimeout(aiRetryTimer);
    aiRetryTimer = 0;
    if (liveCtl) {
      var c = liveCtl;
      liveCtl = null;
      try { c.stop(); } catch (e) {}
    }
  }

  function stopAiInternal() {
    state.aiMode = false;
    state.aiConnecting = false;
    state.aiTalking = false;
    state.aiMic = false;
    state.speaking = false;
    state.busy = false;
    state.sessionOpen = false;
    stopAiController();
    clearTimeout(aiTurnTimer);
    aiTurn = null;
    state.transcript = '';
    render();
  }

  function aiUserTextCommit(text) {
    var entry = aiTurn && aiTurn.entry;
    if (entry) {
      if (!entry.heard || entry.heard === 'دستور') entry.heard = text;
      renderLog();
    }
  }

  function startAiController() {
    stopAiController();
    if (!state.aiMode || orbVoiceBrain || !Live) return;
    state.aiConnecting = true;
    state.aiMic = false;
    state.speaking = false;
    state.aiTalking = false;
    state.busy = false;
    state.sessionOpen = false;
    state.transcript = '';
    aiTurn = null;
    render();
    liveCtl = Live.create({
      onReady: function () {
        if (!state.aiMode) return;
        state.aiConnecting = false;
        aiRetry = 0;
        aiLastError = null;
        clearNotice();
        render();
      },
      onListening: function (on) { if (!state.aiMode) return; state.aiMic = !!on; render(); relayOrb(true); },
      onTalking: function (on) { if (!state.aiMode) return; state.aiTalking = !!on; render(); relayOrb(true); },
      onSpeaking: function (on) { if (!state.aiMode) return; state.speaking = !!on; render(); relayOrb(true); },
      onLevel: function (level) { if (!state.aiMode) return; relayLevel(level); },
      onSession: function (open) {
        if (!state.aiMode) return;
        state.sessionOpen = !!open;
        // hidden window: opening cancels a pending orb hand-over; closing (stop phrase) hands over to the orb
        if (open) overlaySignal('active'); else overlaySignal('bye');
        render();
        relayOrb(true);
      },
      onFreeMode: function (on) {
        state.freeChat = !!on;
        saveFreePref();
        render();
        relayOrb(true);
      },
      onUserText: function (ev) {
        if (!state.aiMode) return;
        var turn = ensureAiTurn();
        turn.user += String((ev && ev.text) || '');
        touchAiTurn();
        state.transcript = cleanUserText(turn);
        aiUserTextCommit(state.transcript);
        render();
      },
      onTool: function (ev) {
        if (!state.aiMode) return;
        var turn = ensureAiTurn();
        touchAiTurn();
        var cmd = String((ev && ev.command) || '').trim();
        if (ev.phase === 'start') {
          turn.tool = { command: cmd, reply: '', ok: true };
          if (!turn.entry) {
            turn.entry = { t: Date.now(), heard: cleanUserText(turn) || cmd || 'دستور', reply: 'در حال اجرا…', ok: true, pending: true };
            logs.push(turn.entry);
            trimLogs();
          } else {
            turn.entry.reply = 'در حال اجرا…';
            turn.entry.pending = true;
          }
          state.busy = true;
          saveLog();
          renderLog();
          render();
        } else if (ev.phase === 'done') {
          turn.tool = { command: cmd, reply: String((ev && ev.reply) || ''), ok: !!(ev && ev.ok) };
          if (turn.entry) {
            turn.entry.ok = !!(ev && ev.ok);
            turn.entry.reply = meaningfulText(turn.assistant) || String((ev && ev.reply) || 'انجام شد.');
            renderLog();
          }
        }
      },
      onAssistantText: function (ev) {
        if (!state.aiMode) return;
        var turn = ensureAiTurn();
        turn.assistant += String((ev && ev.text) || '');
        touchAiTurn();
        var m = meaningfulText(turn.assistant);
        if (turn.entry && m) { turn.entry.reply = m; renderLog(); }
      },
      onTurnComplete: function () { if (state.aiMode) finalizeAiTurn(false); },
      onInterrupted: function () { if (state.aiMode && state.speaking) { state.speaking = false; render(); } },
      onReconnecting: function () {},
      onError: function (ev) {
        if (!state.aiMode || !ev) return;
        if (ev.code === 'mic' || ev.code === 'unsupported') {
          aiLastError = null;
          fallbackToClassic(ev.message || 'میکروفون در دسترس نیست.');
          return;
        }
        aiLastError = { code: ev.code || 'api', message: ev.message || 'خطای Gemini' };
      },
      onClosed: function (info) { handleAiClosed(info || {}); }
    });
    liveCtl.start();
  }

  function scheduleAiReconnect(delay, notice) {
    clearTimeout(aiRetryTimer);
    state.aiConnecting = true;
    if (notice) setNotice(notice, false); else render();
    aiRetryTimer = setTimeout(function () {
      aiRetryTimer = 0;
      if (!state.aiMode || orbVoiceBrain) return;
      startAiController();
    }, delay);
  }

  function handleAiClosed(info) {
    if (!state.aiMode || orbVoiceBrain) return;
    state.aiConnecting = true;
    state.aiMic = false;
    state.aiTalking = false;
    state.speaking = false;
    if (aiTurn && (aiTurn.entry || aiTurn.user || aiTurn.assistant)) finalizeAiTurn(true);
    var err = aiLastError;
    aiLastError = null;
    if (err) {
      if ((err.code === 'network' || err.code === 'api') && aiRetry < 2) {
        aiRetry++;
        scheduleAiReconnect(aiRetry * 900, '');
        return;
      }
      fallbackToClassic(err.message);
      return;
    }
    if (info.wasReady) {
      if (aiRetry < 8) { aiRetry++; scheduleAiReconnect(450, ''); return; }
      fallbackToClassic('اتصال هوش مصنوعی مدام قطع می‌شه؛ فعلاً حالت کلاسیک رو روشن کردم.');
      return;
    }
    if (aiRetry < 2) { aiRetry++; scheduleAiReconnect(aiRetry * 900, ''); return; }
    fallbackToClassic('به Gemini وصل نشدم؛ حالت کلاسیک رو روشن کردم. اینترنت، پروکسی یا کلید API رو چک کن.');
  }

  function fallbackToClassic(message) {
    stopAiInternal();
    aiRetry = 0;
    aiLastError = null;
    if (SR && E) {
      beginListening(false);
      if (message) setNotice(message, true);
    } else {
      setNotice(message || '', true);
      render();
    }
  }

  function startAi() {
    if (!state.aiAvailable || !Live || !Live.supported()) {
      setNotice('این مرورگر از حالت هوش مصنوعی پشتیبانی نمی‌کنه؛ Chrome یا Edge رو باز کن.', true);
      return;
    }
    stopListening();
    try { if (synth) synth.cancel(); } catch (e) {}
    state.aiMode = true;
    aiRetry = 0;
    aiLastError = null;
    clearNotice();
    startAiController();
  }

  function toggleAi() {
    if (!state.aiAvailable) return;
    if (state.aiMode) {
      stopAiInternal();
      aiRetry = 0;
      aiLastError = null;
      aiUserPref = false;
      saveAiPref();
      clearNotice();
      if (SR && E) beginListening(false); else render();
    } else {
      aiUserPref = true;
      saveAiPref();
      startAi();
    }
  }

  function unlockAudio() {
    if (liveCtl) { try { liveCtl.unlockAudio(); } catch (e) {} }
  }

  // ------------------------------------------------------------------ controls

  function beginListening(manual) {
    if (state.aiMode) return;
    if (!SR) { setNotice(SR_MISSING, true); return; }
    state.listening = true;
    state.mode = manual ? 'manual' : (state.handsFree ? 'wake' : 'manual');
    state.transcript = '';
    clearNotice();
    render();
    startRec();
  }

  function stopListening() {
    state.listening = false;
    state.mode = 'idle';
    state.transcript = '';
    clearTimeout(cmdTimer);
    stopCurrentRec();
    render();
  }

  els.btnMic.addEventListener('click', function () {
    if (state.aiMode) return;
    if (state.listening) stopListening(); else beginListening(true);
  });

  els.btnHands.addEventListener('click', function () {
    if (state.aiMode) return;
    state.handsFree = !state.handsFree;
    if (state.handsFree) {
      if (!state.listening) { beginListening(false); return; }
      if (state.mode === 'manual') state.mode = 'wake';
      state.transcript = '';
      render();
    } else {
      if (state.listening && state.mode !== 'command') { stopListening(); return; }
      if (state.listening && state.mode === 'command') {
        // let the pending command window finish, then stay idle
        render();
      }
    }
  });

  els.btnTts.addEventListener('click', function () {
    if (state.aiMode) return;
    state.tts = !state.tts;
    if (!state.tts) { try { if (synth) synth.cancel(); } catch (e) {} }
    else { clearNotice(); loadVoices(); }
    render();
  });

  if (els.btnAi) els.btnAi.addEventListener('click', toggleAi);

  if (els.btnFree) els.btnFree.addEventListener('click', function () {
    if (!state.aiMode) return;
    state.freeChat = !state.freeChat;
    saveFreePref();
    if (liveCtl) { try { liveCtl.setFreeMode(state.freeChat); } catch (e) {} }
    render();
  });

  els.btnClear.addEventListener('click', function () {
    logs = [];
    saveLog();
    renderLog();
  });

  els.btnQuit.addEventListener('click', function () {
    if (!window.confirm('جارویس بسته بشه؟ برای استفادهٔ دوباره start.bat رو اجرا کن.')) return;
    stopListening();
    stopAiController();
    fetch('/api/quit', { method: 'POST' }).then(function () {
      setNotice('سرور جارویس بسته شد. می‌تونی این تب رو ببندی.', false);
    }).catch(function () {
      setNotice('سرور جارویس در دسترس نبود.', true);
    });
  });

  els.form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var v = els.input.value.trim();
    if (!v) return;
    els.input.value = '';
    submitCommand(v);
  });

  // ------------------------------------------------------------------ init

  function loadAiPref() {
    try { aiUserPref = window.localStorage.getItem(AI_PREF_KEY) !== '0'; } catch (e) { aiUserPref = true; }
  }

  function saveAiPref() {
    try { window.localStorage.setItem(AI_PREF_KEY, aiUserPref ? '1' : '0'); } catch (e) {}
  }

  function loadFreePref() {
    try { state.freeChat = window.localStorage.getItem(FREE_PREF_KEY) === '1'; } catch (e) { state.freeChat = false; }
  }

  function saveFreePref() {
    try { window.localStorage.setItem(FREE_PREF_KEY, state.freeChat ? '1' : '0'); } catch (e) {}
  }

  function startClassic() {
    if (!SR) {
      setNotice(SR_MISSING, true);
      els.btnMic.disabled = true;
      els.btnHands.disabled = true;
      render();
    } else if (!E) {
      setNotice('موتور دستورها بارگذاری نشد؛ صفحه رو دوباره باز کن.', true);
    } else {
      setTimeout(function () { beginListening(false); }, 350);
    }
  }

  function initVoices() {
    if (!synth) return;
    loadVoices();
    try { synth.onvoiceschanged = loadVoices; } catch (e) {}
    setTimeout(loadVoices, 700);
    setTimeout(loadVoices, 2000);
  }

  function init() {
    loadLog();
    loadAiPref();
    loadFreePref();
    renderLog();
    render();
    initVoices();
    document.addEventListener('pointerdown', unlockAudio, true);
    document.addEventListener('keydown', unlockAudio, true);
    initOrbBridge();

    fetch('/api/state')
      .then(function (r) { return r.json(); })
      .catch(function () { return null; })
      .then(function (st) {
        if (st && st.ok) {
          state.aiAvailable = !!st.ai;
          state.aiReason = st.aiReason || '';
          state.aiModel = st.aiModel || '';
        }
        render();
        if (state.aiAvailable && aiUserPref && Live && Live.supported()) {
          startAi();
          return;
        }
        if (state.aiAvailable && aiUserPref && Live && !Live.supported()) {
          setNotice('مرورگرت از حالت هوش مصنوعی پشتیبانی نمی‌کنه؛ حالت کلاسیک فعال شد. برای حالت هوش مصنوعی این صفحه رو با Chrome یا Edge باز کن.', false);
        }
        if (!st || !st.ok) {
          // state endpoint unavailable (e.g. opened as a plain file): classic mode still works through relative APIs only when served
        }
        startClassic();
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
