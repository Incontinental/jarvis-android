(function () {
  'use strict';

  var E = window.JarvisEngine || null;
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  var synth = window.speechSynthesis || null;

  function $(id) { return document.getElementById(id); }
  var els = {
    orb: $('orb'), title: $('phaseTitle'), hint: $('phaseHint'), transcript: $('transcript'),
    notice: $('notice'), btnMic: $('btnMic'), btnTts: $('btnTts'), btnHands: $('btnHands'),
    btnQuit: $('btnQuit'), btnClear: $('btnClear'), form: $('askForm'), input: $('askInput'),
    log: $('log'), logEmpty: $('logEmpty')
  };

  var PHASES = {
    idle: ['شنونده خاموشه', 'برای شروع دکمهٔ «روشن کردن شنونده» رو بزن.'],
    wake: ['شنونده فعاله', 'کافیه بگی «جارویس»؛ بعدش دستورت رو بگو.'],
    command: ['بگو چی لازم داری…', 'مثلاً «کروم رو باز کن» یا «صدا رو کم کن».'],
    processing: ['دارم انجام می‌دم…', 'یه لحظه صبر کن.'],
    speaking: ['دارم جواب می‌دم…', 'جواب رو برات می‌خونم.']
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
    backoff: 0
  };

  var current = null;
  var restartTimer = 0;
  var cmdTimer = 0;
  var voices = [];
  var logs = [];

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
    els.btnMic.textContent = state.listening ? 'خاموش کردن شنونده' : 'روشن کردن شنونده';
    els.btnMic.classList.toggle('stop', state.listening);
    els.btnMic.disabled = !SR;
    els.btnTts.classList.toggle('on', state.tts);
    els.btnTts.setAttribute('aria-pressed', state.tts ? 'true' : 'false');
    els.btnHands.classList.toggle('on', state.handsFree);
    els.btnHands.setAttribute('aria-pressed', state.handsFree ? 'true' : 'false');
    els.btnHands.disabled = !SR;

    var msg = state.noticeText;
    var err = state.noticeErr;
    if (!msg && state.tts && synth && state.voicesLoaded && !pickVoice()) { msg = VOICE_MISSING; err = false; }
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

  // ------------------------------------------------------------------ controls

  function beginListening(manual) {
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
    if (state.listening) stopListening(); else beginListening(true);
  });

  els.btnHands.addEventListener('click', function () {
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
    state.tts = !state.tts;
    if (!state.tts) { try { if (synth) synth.cancel(); } catch (e) {} }
    else { clearNotice(); loadVoices(); }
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

  function init() {
    loadLog();
    renderLog();
    render();

    if (!SR) {
      setNotice(SR_MISSING, true);
      els.btnMic.disabled = true;
      els.btnHands.disabled = true;
    } else if (!E) {
      setNotice('موتور دستورها بارگذاری نشد؛ صفحه رو دوباره باز کن.', true);
    } else {
      setTimeout(function () { beginListening(false); }, 350);
    }

    if (synth) {
      loadVoices();
      try { synth.onvoiceschanged = loadVoices; } catch (e) {}
      setTimeout(loadVoices, 700);
      setTimeout(loadVoices, 2000);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
