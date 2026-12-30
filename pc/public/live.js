(function () {
  'use strict';
  // JARVIS PC — Gemini Live audio bridge for the browser.
  // Captures the mic at 16 kHz PCM16, gates silence locally (manual VAD), streams speech to the
  // local server's /live socket, and plays the 24 kHz PCM16 audio that comes back.

  var AC = window.AudioContext || window.webkitAudioContext || null;

  function supported() {
    return !!(AC && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof window.WebSocket === 'function' && typeof window.btoa === 'function');
  }

  function bytesToB64(u8) {
    var s = '';
    var CH = 0x8000;
    for (var i = 0; i < u8.length; i += CH) {
      s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + CH)));
    }
    return window.btoa(s);
  }

  function b64ToBytes(b64) {
    var bin = window.atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // Streaming linear resampler (Float32 in, Float32 out) for the rare case the browser ignores 16 kHz.
  function makeResampler(fromRate, toRate) {
    if (fromRate === toRate) return function (x) { return x; };
    var ratio = fromRate / toRate;
    var pos = 0;
    var offset = 0;
    var prevLast = 0;
    return function (input) {
      var n = input.length;
      var out = [];
      var limit = offset + n - 1;
      while (pos <= limit) {
        var i0 = Math.floor(pos);
        var f = pos - i0;
        var a, b;
        if (i0 + 1 < offset) { pos += ratio; continue; }
        if (i0 >= offset) a = input[i0 - offset];
        else if (i0 === offset - 1) a = prevLast;
        else { a = input[0]; }
        if (i0 + 1 >= offset) b = input[Math.min(n - 1, i0 + 1 - offset)];
        else b = prevLast;
        out.push(a + (b - a) * f);
        pos += ratio;
      }
      prevLast = input[n - 1];
      offset += n;
      return out;
    };
  }

  /**
   * callbacks: onReady, onError, onClosed, onReconnecting, onUserText, onAssistantText,
   *            onTool, onTurnComplete, onInterrupted, onSpeaking, onListening, onTalking, onStatus
   */
  function create(callbacks) {
    var cb = callbacks || {};
    var emit = function (name, arg) { if (typeof cb[name] === 'function') { try { cb[name](arg); } catch (e) {} } };

    var ws = null;
    var token = 0;
    var running = false;
    var ready = false;
    var stream = null;
    var capCtx = null;
    var capNode = null;
    var capSrc = null;
    var capGain = null;
    var playCtx = null;
    var sources = [];
    var playTimer = 0;
    var nextPlayTime = 0;
    var resample = null;
    var wantFree = false;
    var lastLevelAt = 0;
    // Typed messages take priority: while their answer is pending the mic is held back so
    // background noise cannot hijack the typed turn.
    var typedUntil = 0;

    // local VAD state
    var speaking = false;
    var loud = 0;
    var quiet = 0;
    var pre = [];
    var noise = 0.004;
    var gate = {
      preRoll: 3,           // 3 x 64 ms of audio sent before speech is detected
      startFrames: 2,       // ~128 ms above threshold to open the mic
      endFrames: 13,        // ~830 ms below threshold to close it (a short pause inside a request is not a new turn)
      minThr: 0.011,
      maxThr: 0.06,
      noiseMult: 2.6
    };

    function send(obj) {
      if (!ws || ws.readyState !== 1) return false;
      try { ws.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
    }

    // ---------------------------------------------------------------- playback

    function ensurePlayCtx() {
      if (!AC) return null;
      if (!playCtx) {
        try { playCtx = new AC({ sampleRate: 24000 }); } catch (e) { try { playCtx = new AC(); } catch (e2) { playCtx = null; } }
        if (playCtx) {
          nextPlayTime = 0;
          playCtx.onstatechange = function () {
            if (playCtx && playCtx.state === 'running' && sources.length === 0) emit('onSpeaking', false);
          };
        }
      }
      return playCtx;
    }

    function resumePlayback() {
      var c = ensurePlayCtx();
      if (c && c.state === 'suspended') { try { c.resume(); } catch (e) {} }
    }

    function dropPlayback() {
      for (var i = 0; i < sources.length; i++) { try { sources[i].stop(); } catch (e) {} }
      sources = [];
      if (playCtx) nextPlayTime = playCtx.currentTime;
      clearTimeout(playTimer);
      emit('onSpeaking', false);
    }

    function playing() { return sources.length > 0; }

    function playChunk(b64, mime) {
      var c = ensurePlayCtx();
      if (!c) return;
      if (c.state !== 'running') {
        try { c.resume(); } catch (e) {}
        if (c.state !== 'running') return; // no user gesture yet; skip this chunk rather than queueing a backlog
      }
      var rate = /rate=(\d+)/.exec(String(mime || ''));
      var sr = rate ? parseInt(rate[1], 10) : 24000;
      if (!(sr >= 8000 && sr <= 48000)) sr = 24000;
      var bytes;
      try { bytes = b64ToBytes(b64); } catch (e) { return; }
      var n = bytes.length >> 1;
      if (!n) return;
      var view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
      var f32 = new Float32Array(n);
      for (var i = 0; i < n; i++) f32[i] = view.getInt16(i * 2, true) / 32768;
      var buf;
      try { buf = c.createBuffer(1, n, sr); } catch (e) { return; }
      buf.getChannelData(0).set(f32);
      var src = c.createBufferSource();
      src.buffer = buf;
      src.connect(c.destination);
      var now = c.currentTime;
      if (nextPlayTime < now + 0.03) nextPlayTime = now + 0.06;
      try { src.start(nextPlayTime); } catch (e) { return; }
      nextPlayTime += buf.duration;
      sources.push(src);
      src.onended = function () {
        var idx = sources.indexOf(src);
        if (idx >= 0) sources.splice(idx, 1);
        if (sources.length === 0) { nextPlayTime = 0; emit('onSpeaking', false); }
      };
      emit('onSpeaking', true);
    }

    // ---------------------------------------------------------------- capture + local VAD

    function computeRms(x) {
      var s = 0;
      for (var i = 0; i < x.length; i++) s += x[i] * x[i];
      return Math.sqrt(s / (x.length || 1));
    }

    function toInt16B64(x) {
      var u8 = new Uint8Array(x.length * 2);
      var dv = new DataView(u8.buffer);
      for (var i = 0; i < x.length; i++) {
        var s = Math.max(-1, Math.min(1, x[i]));
        dv.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
      }
      return bytesToB64(u8);
    }

    function sendAudio(b64) {
      if (!ready) return;
      send({ type: 'audio', data: b64 });
    }

    function openSpeech() {
      speaking = true;
      quiet = 0;
      send({ type: 'activityStart' });
      for (var i = 0; i < pre.length; i++) sendAudio(pre[i]);
      pre = [];
      emit('onTalking', true);
    }

    function closeSpeech() {
      if (!speaking) return;
      speaking = false;
      loud = 0;
      pre = [];
      send({ type: 'activityEnd' });
      emit('onTalking', false);
    }

    function onFrame(x, sampleRate) {
      if (!ready) return;
      if (Date.now() < typedUntil) {
        if (speaking) closeSpeech();
        pre = [];
        return;
      }
      var rms = computeRms(x);
      var now = Date.now();
      if (now - lastLevelAt >= 85) { lastLevelAt = now; emit('onLevel', Math.min(1, rms * 7)); }
      var thr = Math.min(gate.maxThr, Math.max(gate.minThr, noise * gate.noiseMult));
      if (playing()) thr = Math.min(0.09, thr * 1.9);
      var b64 = toInt16B64(resample ? (resample(x) || []) : x);
      if (!b64) return;
      if (!speaking) {
        pre.push(b64);
        if (pre.length > gate.preRoll) pre.shift();
        if (rms > thr) loud++; else loud = Math.max(0, loud - 1);
        if (rms < thr) noise = noise * 0.96 + rms * 0.04;
        if (loud >= gate.startFrames) openSpeech();
      } else {
        sendAudio(b64);
        if (rms < thr * 0.8) quiet++; else quiet = 0;
        if (quiet >= gate.endFrames) closeSpeech();
      }
    }

    function stopCapture() {
      try { if (capNode) { capNode.onaudioprocess = null; capNode.disconnect(); } } catch (e) {}
      try { if (capSrc) capSrc.disconnect(); } catch (e) {}
      try { if (capGain) capGain.disconnect(); } catch (e) {}
      try { if (capCtx && capCtx.state !== 'closed') capCtx.close(); } catch (e) {}
      capNode = capSrc = capGain = capCtx = null;
      try { if (stream) stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e) {}
      stream = null;
      speaking = false; loud = 0; quiet = 0; pre = []; noise = 0.004;
      emit('onListening', false);
      emit('onTalking', false);
    }

    function startCapture(my) {
      if (!supported()) {
        emit('onError', { code: 'unsupported', message: 'این مرورگر از میکروفون/صدا پشتیبانی کافی نداره؛ Chrome یا Edge رو باز کن.' });
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        emit('onError', { code: 'mic', message: 'مرورگر اجازهٔ دسترسی به میکروفون رو نمی‌ده. صفحه رو روی http://127.0.0.1 باز کن و اجازهٔ میکروفون رو «Allow» کن.' });
        return;
      }
      navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        video: false
      }).then(function (st) {
        if (my !== token || !running) { try { st.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} return; }
        stream = st;
        var ctx;
        try { ctx = new AC({ sampleRate: 16000 }); } catch (e) { ctx = new AC(); }
        capCtx = ctx;
        if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) {} }
        resample = makeResampler(ctx.sampleRate || 48000, 16000);
        var src = ctx.createMediaStreamSource(st);
        var node = ctx.createScriptProcessor(1024, 1, 1);
        var gain = ctx.createGain();
        gain.gain.value = 0;
        node.onaudioprocess = function (ev) {
          if (my !== token) return;
          try {
            var inp = ev.inputBuffer.getChannelData(0);
            var copy = new Float32Array(inp.length);
            copy.set(inp);
            onFrame(copy, ctx.sampleRate || 16000);
          } catch (e) {}
        };
        src.connect(node);
        node.connect(gain);
        gain.connect(ctx.destination);
        capSrc = src; capNode = node; capGain = gain;
        emit('onListening', true);
      }).catch(function (err) {
        if (my !== token) return;
        var name = err && err.name ? err.name : '';
        var msg;
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          msg = 'اجازهٔ میکروفون داده نشد. روی آیکون میکروفون توی نوار آدرس مرورگر بزن و «Allow» رو انتخاب کن، بعد دوباره هوش مصنوعی رو روشن کن.';
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          msg = 'میکروفونی پیدا نشد. اتصال میکروفون یا هدستت رو چک کن.';
        } else if (name === 'NotReadableError') {
          msg = 'میکروفون در اختیار برنامهٔ دیگه‌ایه یا وصل نشده. چک کن و دوباره امتحان کن.';
        } else {
          msg = 'نتونستم به میکروفون وصل بشم (' + (name || 'خطای ناشناخته') + ').';
        }
        emit('onError', { code: 'mic', message: msg });
      });
    }

    // ---------------------------------------------------------------- socket

    function wsUrl() {
      var proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
      return proto + window.location.host + '/live';
    }

    function connect() {
      if (!running) return;
      ready = false;
      var my = ++token;
      var socket;
      try { socket = new window.WebSocket(wsUrl()); } catch (e) {
        emit('onError', { code: 'network', message: 'اتصال به سرور محلی جارویس برقرار نشد.' });
        emit('onClosed', { code: 1006, reason: '', error: '' });
        return;
      }
      ws = socket;
      emit('onStatus', 'connecting');
      socket.onopen = function () {
        if (my !== token) { try { socket.close(); } catch (e) {} return; }
        resumePlayback();
      };
      socket.onmessage = function (ev) {
        if (my !== token) return;
        var m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (!m || typeof m !== 'object') return;
        switch (m.type) {
          case 'ready':
            ready = true;
            typedUntil = 0;
            if (wantFree) send({ type: 'freeMode', on: true });
            emit('onReady', { model: m.model, voice: m.voice });
            startCapture(my);
            break;
          case 'userText':
            emit('onUserText', { text: m.text });
            break;
          case 'assistantText':
            emit('onAssistantText', { text: m.text });
            break;
          case 'audio':
            if (typeof m.data === 'string') playChunk(m.data, m.mime);
            break;
          case 'tool':
            emit('onTool', { phase: m.phase, command: m.command || '', ok: !!m.ok, reply: m.reply || '', plan: m.plan || null });
            break;
          case 'interrupted':
            dropPlayback();
            emit('onInterrupted', {});
            break;
          case 'turnComplete':
            typedUntil = 0;
            emit('onTurnComplete', {});
            break;
          case 'session':
            emit('onSession', !!m.open);
            break;
          case 'freeMode':
            wantFree = !!m.on;
            emit('onFreeMode', !!m.on);
            break;
          case 'reconnecting':
            emit('onReconnecting', { timeLeft: m.timeLeft || '' });
            break;
          case 'error':
            emit('onError', { code: m.code || 'api', message: m.message || 'خطای Gemini' });
            break;
          case 'closed':
            emit('onStatus', 'closed');
            break;
          default:
            break;
        }
      };
      socket.onerror = function () {
        if (my !== token) return;
        // onclose always follows; nothing to do here
      };
      socket.onclose = function (ev) {
        if (my !== token) return;
        var wasReady = ready;
        ready = false;
        typedUntil = 0;
        stopCapture();
        dropPlayback();
        ws = null;
        emit('onClosed', { code: ev && typeof ev.code === 'number' ? ev.code : 1006, reason: (ev && ev.reason) || '', error: '', wasReady: wasReady });
      };
    }

    // ---------------------------------------------------------------- public API

    function start() {
      if (running) return;
      running = true;
      resumePlayback();
      connect();
    }

    function stop() {
      running = false;
      token++;
      ready = false;
      typedUntil = 0;
      try { if (ws) ws.close(); } catch (e) {}
      ws = null;
      stopCapture();
      dropPlayback();
      if (playCtx) { try { playCtx.close(); } catch (e) {} playCtx = null; }
    }

    function sendText(text) {
      var t = String(text == null ? '' : text).trim();
      if (!t || !ready) return false;
      var ok = send({ type: 'text', text: t.slice(0, 600) });
      if (ok) {
        typedUntil = Date.now() + 15000;
        if (speaking) closeSpeech();
        pre = [];
      }
      return ok;
    }

    function setFreeMode(on) {
      wantFree = !!on;
      send({ type: 'freeMode', on: wantFree });
      return wantFree;
    }

    function isReady() { return ready; }
    function isRunning() { return running; }

    return {
      start: start,
      stop: stop,
      sendText: sendText,
      setFreeMode: setFreeMode,
      isReady: isReady,
      isRunning: isRunning,
      unlockAudio: function () { resumePlayback(); if (capCtx && capCtx.state === 'suspended') { try { capCtx.resume(); } catch (e) {} } },
      _gate: gate
    };
  }

  window.JarvisLive = { supported: supported, create: create };
})();
