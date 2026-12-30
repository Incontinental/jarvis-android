(function () {
  'use strict';
  // JARVIS Orb — the small top-center always-on-top panel that appears when the main window is
  // minimized or closed. It shows a glowing ball of blue sand that reacts to the user's voice.
  // It mirrors the main page over BroadcastChannel; if the main page is gone it can run the voice
  // conversation itself (Gemini Live bridge from /live.js) so JARVIS keeps listening while hidden.

  var qs = new URLSearchParams(window.location.search);
  var MODE = qs.get('mode') === 'voice' ? 'voice' : 'mirror';
  var ORB_ID = qs.get('id') || '';
  var LIVE = window.JarvisLive || null;
  var canLive = !!(LIVE && LIVE.supported());
  var AI_PREF_KEY = 'jarvis_pc_ai_v1';
  var FREE_PREF_KEY = 'jarvis_pc_free_v1';

  var panel = document.getElementById('panel');
  var stage = document.getElementById('stage');
  var canvas = document.getElementById('sand');
  var ctx = canvas.getContext('2d');
  var elMode = document.getElementById('modeTag');
  var elStatus = document.getElementById('status');
  var elHint = document.getElementById('hint');
  var elMeter = document.getElementById('meterFill');
  var btnBack = document.getElementById('btnBack');

  // ---------------------------------------------------------------- state

  var view = { phase: 'idle', title: 'در انتظار…', hint: 'پنجرهٔ اصلی کمینه شده؛ با حرف زدن جارویس موج می‌زنه.', level: 0, speaking: false };
  var brain = 'off';          // off | starting | on
  var brainCtl = null;
  var brainRetryTimer = 0;
  var brainRetry = 0;
  var brainFree = false;
  var brainBlocked = false;
  var brainError = '';
  var brainInfo = { listening: false, talking: false, speaking: false, session: false, level: 0 };
  var lastHeartbeat = Date.now(); // a fresh orb waits a few seconds before assuming the main page is gone
  var mainHidden = true;
  var takeoverBusy = false;
  var restoring = false;
  var aiOffByUser = false;

  // visuals
  var energy = 0;
  var pulse = 0;
  var rotY = 0;
  var particles = [];
  var stageW = 0, stageH = 0, cx = 0, cy = 0, R = 60;
  var lastT = 0;
  var PALETTE = [];
  (function () {
    for (var i = 0; i < 24; i++) {
      var t = i / 23;
      var r = Math.round(40 + 110 * t * t);
      var g = Math.round(105 + 135 * t);
      var b = Math.round(255 - 10 * t);
      PALETTE.push('rgb(' + r + ',' + g + ',' + b + ')');
    }
  })();

  function setText(el, t) { if (el && el.textContent !== t) el.textContent = t; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // ---------------------------------------------------------------- HUD

  function renderHud() {
    var phase, title, hint, tag;
    if (brain !== 'off') {
      tag = 'صدا';
      if (brain === 'starting') {
        phase = 'connecting'; title = 'دارم به جارویس وصل می‌شم…'; hint = 'یه لحظه صبر کن…';
      } else if (brainError) {
        phase = 'idle'; title = 'میکروفون در دسترس نیست'; hint = brainError;
      } else if (brainInfo.speaking) {
        phase = 'aispeaking'; title = 'دارم جواب می‌دم…'; hint = 'صدای جارویس رو از همین پنل می‌شنوی؛ برای بستن مکالمه بگو «تمام» یا «خدافظ».';
      } else if (brainInfo.talking) {
        phase = 'aitalking'; title = 'می‌شنوم…'; hint = 'بعد از جملت جواب می‌دم.';
      } else if (brainInfo.session) {
        phase = 'aiopen'; title = 'مکالمه بازه'; hint = 'هر چی بگی جواب می‌دم؛ برای بستن بگو «تمام»، «خاموش»، «پایان» یا «خدافظ».';
      } else if (brainInfo.listening) {
        phase = 'ailistening'; title = 'گوش می‌دم…'; hint = 'بگو «جارویس»، «سلام»، «jj.iq»، «دستیار» یا «wake up» تا مکالمه باز بشه.';
      } else {
        phase = 'connecting'; title = 'دارم وصل می‌شم…'; hint = 'اتصال به جارویس قطع شده؛ دوباره تلاش می‌کنم…';
      }
    } else {
      tag = 'آینه';
      phase = view.phase || 'idle';
      title = view.title || 'در انتظار…';
      hint = view.hint || 'پنجرهٔ اصلی کمینه شده؛ با حرف زدن جارویس موج می‌زنه.';
    }
    if (panel.getAttribute('data-phase') !== phase) panel.setAttribute('data-phase', phase);
    if (panel.getAttribute('data-mode') !== MODE) panel.setAttribute('data-mode', MODE);
    if (panel.getAttribute('data-brain') !== (brain !== 'off' ? '1' : '0')) panel.setAttribute('data-brain', brain !== 'off' ? '1' : '0');
    setText(elMode, tag);
    setText(elStatus, title);
    setText(elHint, hint);
  }

  // ---------------------------------------------------------------- BroadcastChannel with the main page

  var ch = (typeof window.BroadcastChannel === 'function') ? new BroadcastChannel('jarvis-orb') : null;

  function postOrb(on) {
    if (!ch) return;
    try { ch.postMessage({ type: 'orb', brain: !!on, id: ORB_ID }); } catch (e) {}
  }

  if (ch) {
    ch.onmessage = function (ev) {
      var m = ev && ev.data;
      if (!m || typeof m !== 'object' || m.type !== 'state') return;
      lastHeartbeat = Date.now();
      mainHidden = m.hidden !== false;
      view.phase = String(m.phase || 'idle');
      view.title = String(m.title || 'در انتظار…');
      view.hint = String(m.hint || '');
      view.level = clamp(Number(m.level) || 0, 0, 1);
      view.speaking = !!m.speaking;
      // the main window is visible again: stop being the voice brain and go back to mirroring
      if (brain !== 'off' && !mainHidden) stopBrain(false);
      renderHud();
    };
    try { ch.postMessage({ type: 'hello', id: ORB_ID }); } catch (e) {}
  }

  // ---------------------------------------------------------------- voice brain (when the main page is gone)

  function readPrefs() {
    var ai = true, free = false;
    try { ai = window.localStorage.getItem(AI_PREF_KEY) !== '0'; } catch (e) { ai = true; }
    try { free = window.localStorage.getItem(FREE_PREF_KEY) === '1'; } catch (e) { free = false; }
    return { ai: ai, free: free };
  }

  function brainCallbacks() {
    return {
      onReady: function () {
        if (brain === 'off') return;
        brain = 'on';
        brainRetry = 0;
        brainError = '';
        brainInfo.listening = true;
        renderHud();
      },
      onListening: function (on) { brainInfo.listening = !!on; renderHud(); },
      onTalking: function (on) { brainInfo.talking = !!on; renderHud(); },
      onSpeaking: function (on) { brainInfo.speaking = !!on; renderHud(); },
      onLevel: function (l) { brainInfo.level = clamp(Number(l) || 0, 0, 1); },
      onSession: function (open) { brainInfo.session = !!open; renderHud(); },
      onFreeMode: function (on) { brainInfo.free = !!on; if (brainFree !== !!on) { brainFree = !!on; if (brainCtl) { try { brainCtl.setFreeMode(brainFree); } catch (e) {} } } renderHud(); },
      onReconnecting: function () {
        brainInfo.listening = false; brainInfo.talking = false; brainInfo.speaking = false;
        renderHud();
      },
      onError: function (ev) {
        if (brain === 'off' || !ev) return;
        if (ev.code === 'mic' || ev.code === 'unsupported') {
          brainBlocked = true;
          brainError = ev.message || 'میکروفون در دسترس نیست.';
          stopBrain(true);
          renderHud();
        } else if (ev.code === 'network' || ev.code === 'api') {
          brainError = '';
        }
      },
      onTurnComplete: function () {},
      onClosed: function () {
        if (brain === 'off') return;
        brainInfo.listening = false; brainInfo.talking = false; brainInfo.speaking = false;
        brainInfo.session = false;
        if (brain === 'starting') { brain = 'on'; }
        renderHud();
        scheduleBrainReconnect();
      }
    };
  }

  function spawnBrainController() {
    if (brain === 'off') return;
    try { if (brainCtl) brainCtl.stop(); } catch (e) {}
    brainCtl = LIVE.create(brainCallbacks());
    if (brainFree) { try { brainCtl.setFreeMode(true); } catch (e) {} }
    try { brainCtl.start(); } catch (e) {}
  }

  function scheduleBrainReconnect() {
    clearTimeout(brainRetryTimer);
    var delay = Math.min(3000, 500 + brainRetry * 400);
    brainRetry = Math.min(brainRetry + 1, 20);
    brainRetryTimer = setTimeout(function () {
      brainRetryTimer = 0;
      if (brain === 'off' || brainBlocked) return;
      spawnBrainController();
      renderHud();
    }, delay);
  }

  function startBrain() {
    if (brain !== 'off' || brainBlocked || !canLive) return;
    var prefs = readPrefs();
    if (!prefs.ai) {
      // the user turned the AI off in the main window: stay a silent mirror, never grab the mic
      aiOffByUser = true;
      brainBlocked = true;
      view.phase = 'idle';
      view.title = 'هوش مصنوعی خاموشه';
      view.hint = 'برای روشن کردنش پنجرهٔ اصلی رو باز کن (روی همین پنل کلیک کن).';
      renderHud();
      return;
    }
    brain = 'starting';
    brainError = '';
    brainFree = prefs.free;
    brainInfo = { listening: false, talking: false, speaking: false, session: false, level: 0 };
    postOrb(true);
    renderHud();
    spawnBrainController();
  }

  function stopBrain(blocked) {
    clearTimeout(brainRetryTimer);
    brainRetryTimer = 0;
    brainRetry = 0;
    var c = brainCtl;
    brainCtl = null;
    if (c) { try { c.stop(); } catch (e) {} }
    if (blocked) brainBlocked = true;
    brainInfo = { listening: false, talking: false, speaking: false, session: false, level: 0 };
    if (brain !== 'off') {
      brain = 'off';
      postOrb(false);
    }
    renderHud();
  }

  function checkTakeover() {
    if (brain !== 'off' || brainBlocked || takeoverBusy || !canLive) return;
    var silent = Date.now() - lastHeartbeat > 3000;
    if (MODE !== 'voice' && !silent) return;
    takeoverBusy = true;
    fetch('/api/state').then(function (r) { return r.json(); }).catch(function () { return null; }).then(function (st) {
      takeoverBusy = false;
      if (brain !== 'off' || brainBlocked) return;
      if (!st || !st.ok || !st.ai) {
        if (MODE === 'voice') {
          brainBlocked = true;
          view.title = 'هوش مصنوعی در دسترس نیست';
          view.hint = 'کلید Gemini تنظیم نشده؛ روی همین پنل کلیک کن تا پنجرهٔ اصلی برگرده.';
          renderHud();
        }
        return;
      }
      if (MODE !== 'voice' && Date.now() - lastHeartbeat <= 3000) return;
      startBrain();
    });
  }

  setInterval(function () {
    if (brain === 'off') checkTakeover();
  }, 400);

  // ---------------------------------------------------------------- restore the main window

  function restoreMain() {
    if (restoring) return;
    restoring = true;
    if (brain !== 'off') stopBrain(false);
    fetch('/api/overlay/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then(function (r) { return r.json(); })
      .catch(function () { return null; })
      .then(function (res) {
        restoring = false;
        if (res && res.ok) setTimeout(closeOrb, 700);
      });
  }

  function closeOrb() {
    try { window.close(); } catch (e) {}
  }

  function announceClosed() {
    try {
      var body = JSON.stringify({ page: 'orb', event: 'closed', id: ORB_ID });
      if (navigator.sendBeacon) navigator.sendBeacon('/api/overlay/event', new Blob([body], { type: 'application/json' }));
    } catch (e) {}
  }

  panel.addEventListener('click', function () { restoreMain(); });
  btnBack.addEventListener('click', function (ev) { ev.stopPropagation(); restoreMain(); });
  window.addEventListener('pagehide', announceClosed);

  // First gesture anywhere inside the orb unlocks browser audio so the voice brain can speak.
  panel.addEventListener('pointerdown', function () {
    if (brainCtl) { try { brainCtl.unlockAudio(); } catch (e) {} }
  }, true);

  // ---------------------------------------------------------------- blue sand ball canvas

  function resizeCanvas() {
    var w = stage.clientWidth || 300;
    var h = stage.clientHeight || 200;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    stageW = w; stageH = h;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx = w / 2; cy = h / 2;
    R = Math.max(34, Math.min(w, h) * 0.36);
    ctx.fillStyle = '#03060f';
    ctx.fillRect(0, 0, w, h);
  }

  function initParticles() {
    particles = [];
    var N = 860;
    var golden = Math.PI * (3 - Math.sqrt(5));
    for (var i = 0; i < N; i++) {
      var y = 1 - (i / (N - 1)) * 2;
      var rad = Math.sqrt(Math.max(0, 1 - y * y));
      var th = golden * i;
      var ux = Math.cos(th) * rad;
      var uy = y;
      var uz = Math.sin(th) * rad;
      // most grains sit near the surface, some fill the inside so the ball looks like sand, not a shell
      var rf = 0.30 + 0.72 * Math.pow(Math.random(), 0.42);
      particles.push({
        ux: ux, uy: uy, uz: uz, rf: rf, ph: Math.random() * Math.PI * 2,
        x: ux * rf, y: uy * rf, z: uz * rf,
        vx: 0, vy: 0, vz: 0,
        size: 0.65 + Math.random() * 1.25,
        tone: Math.random(),
        sx: 0, sy: 0, hasPrev: false
      });
    }
  }

  function drawCoreGlow(amount) {
    var gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.55);
    gr.addColorStop(0, 'rgba(70, 160, 255, ' + (0.18 + 0.14 * amount).toFixed(3) + ')');
    gr.addColorStop(0.45, 'rgba(30, 90, 255, ' + (0.09 + 0.08 * amount).toFixed(3) + ')');
    gr.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.55, 0, Math.PI * 2);
    ctx.fill();
  }

  function frame(now) {
    if (!lastT) lastT = now;
    var dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    requestAnimationFrame(frame);
    if (!stageW) return;

    // what drives the sand: mirror level from the main page, local mic level, or JARVIS speaking
    var lvl = brain !== 'off' ? brainInfo.level : view.level;
    var speaking = brain !== 'off' ? brainInfo.speaking : view.speaking;
    if (speaking) lvl = Math.max(lvl, 0.42 + 0.22 * Math.sin(now * 0.009));
    lvl = clamp(lvl, 0, 1);
    // the visual drive is a softened copy of the mic level so a loud voice excites the ball without blowing it out
    var drive = Math.pow(lvl, 0.8) * 0.72;
    energy += (drive - energy) * Math.min(1, dt * 9);
    pulse *= Math.exp(-dt * 2.8);
    rotY += dt * (0.26 + energy * 1.15 + pulse * 1.4);
    var tilt = 0.34 + 0.10 * Math.sin(now * 0.00045);

    var cr = Math.cos(rotY), sr = Math.sin(rotY);
    var ct = Math.cos(tilt), st = Math.sin(tilt);
    var t = now * 0.001;
    var amp = 0.05 + 0.50 * energy + 0.45 * pulse;
    var k = 26 + 40 * energy;
    var fov = 3.1;
    var lim = 1.42;
    var baseR = R * 0.0165;

    // trail fade (not a full clear, so the grains leave faint blue trails)
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(3, 6, 15, 0.30)';
    ctx.fillRect(0, 0, stageW, stageH);

    ctx.globalCompositeOperation = 'lighter';
    drawCoreGlow(energy);

    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      // rotating base point of the ball
      var br = p.rf * (1 + 0.03 * Math.sin(t * 2.1 + p.ph) + energy * 0.09);
      var bx = p.ux * br, by = p.uy * br, bz = p.uz * br;
      var rx = bx * cr + bz * sr;
      var rz = -bx * sr + bz * cr;
      var ryy = by * ct - rz * st;
      var rzz = by * st + rz * ct;

      // swirl + turbulence: grains churn like sand in a globe, much more when the user speaks
      var nx = Math.sin(p.uy * 9.0 + t * (1.3 + energy * 3.2) + p.ph) + Math.cos(p.uz * 7.0 - t * 1.1 + p.ph * 0.7);
      var ny = Math.sin(p.uz * 9.0 + t * 1.2 + p.ph * 1.7) + Math.cos(p.ux * 8.0 + t * 0.9);
      var nz = Math.sin(p.ux * 9.0 - t * 1.4 + p.ph * 0.6) + Math.cos(p.uy * 8.0 + t * 1.05);

      p.vx += ((rx - p.x) * k + nx * amp) * dt;
      p.vy += ((ryy - p.y) * k + ny * amp) * dt;
      p.vz += ((rzz - p.z) * k + nz * amp) * dt;

      var damp = Math.exp(-3.1 * dt);
      p.vx *= damp; p.vy *= damp; p.vz *= damp;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;

      // stay inside the glass globe: reflect the outward velocity off the invisible wall
      var rr = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
      if (rr > lim) {
        var ix = p.x / rr, iy = p.y / rr, iz = p.z / rr;
        p.x = ix * lim; p.y = iy * lim; p.z = iz * lim;
        var vn = p.vx * ix + p.vy * iy + p.vz * iz;
        if (vn > 0) { p.vx -= vn * ix * 1.6; p.vy -= vn * iy * 1.6; p.vz -= vn * iz * 1.6; }
      }

      var persp = fov / (fov + p.z);
      var sx = cx + p.x * R * persp;
      var sy = cy + p.y * R * persp;
      var speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
      var heat = clamp(p.tone * 0.30 + speed * 0.26 + energy * 0.30 + pulse * 0.22, 0, 1);
      var col = PALETTE[Math.round(heat * 23)];
      var depth = clamp((persp - 0.72) * 2.3, 0, 1);
      var alpha = clamp((0.22 + 0.52 * depth) * (0.60 + 0.30 * energy + 0.25 * pulse), 0.05, 0.72);
      var rad2 = baseR * p.size * persp * (0.85 + 0.40 * energy + 0.45 * pulse);
      if (rad2 < 0.45) rad2 = 0.45;

      if (p.hasPrev && rad2 > 0.7) {
        var dx = sx - p.sx, dy = sy - p.sy;
        if (dx * dx + dy * dy > 0.35) {
          ctx.globalAlpha = alpha * 0.55;
          ctx.strokeStyle = col;
          ctx.lineWidth = rad2 * 1.15;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.sx, p.sy);
          ctx.lineTo(sx, sy);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = alpha;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(sx, sy, rad2, 0, Math.PI * 2);
      ctx.fill();
      p.sx = sx; p.sy = sy; p.hasPrev = true;
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // HUD meter under the title (mic level)
    var pct = Math.round(clamp(Math.max(lvl, energy * 0.85), 0, 1) * 100);
    if (elMeter._pct !== pct) { elMeter._pct = pct; elMeter.style.width = pct + '%'; }
  }

  // ---------------------------------------------------------------- boot

  resizeCanvas();
  initParticles();
  renderHud();
  window.addEventListener('resize', resizeCanvas);
  requestAnimationFrame(frame);

  if (MODE === 'voice') {
    if (!canLive) {
      brainBlocked = true;
      view.title = 'مرورگر از میکروفون پشتیبانی نمی‌کنه';
      view.hint = 'روی همین پنل کلیک کن تا پنجرهٔ اصلی برگرده.';
    } else {
      checkTakeover();
    }
  }
  renderHud();
})();
