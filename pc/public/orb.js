(function () {
  'use strict';
  // JARVIS Orb — the small top-center always-on-top panel that appears when the main window is
  // minimized or closed. It shows a glowing globe of blue sand that reacts strongly to the user's voice.
  // It mirrors the main page over BroadcastChannel; if the main page is gone it can run the voice
  // conversation itself (Gemini Live bridge from /live.js) so JARVIS keeps listening while hidden.

  var qs = new URLSearchParams(window.location.search);
  var MODE = qs.get('mode') === 'voice' ? 'voice' : 'mirror';
  var ORB_ID = qs.get('id') || '';
  var LIVE = window.JarvisLive || null;
  var canLive = !!(LIVE && LIVE.supported());
  var AI_PREF_KEY = 'jarvis_pc_ai_v1';
  var FREE_PREF_KEY = 'jarvis_pc_free_v1';
  var REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  var panel = document.getElementById('panel');
  var stage = document.getElementById('stage');
  var canvas = document.getElementById('sand');
  var ctx = canvas.getContext('2d');
  var elMode = document.getElementById('modeTag');
  var elStatus = document.getElementById('status');
  var elHint = document.getElementById('hint');
  var elMeter = document.getElementById('meterFill');
  var btnBack = document.getElementById('btnBack');
  var orbitEls = [document.querySelector('.orbit.o1'), document.querySelector('.orbit.o2'), document.querySelector('.orbit.o3')];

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

  function setText(el, t) { if (el && el.textContent !== t) el.textContent = t; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // ---------------------------------------------------------------- frameless geometry

  // The orb window is moved up by the browser frame overhead so Chrome's title bar (and its
  // close / maximize / minimize buttons) sits above the top edge of the screen. The page tells the
  // server how tall/wide the frame actually is (window outer size minus page inner size), so the
  // helper can hide it exactly on any DPI or Chrome version. Sent once per geometry; the server
  // only re-pins when the numbers differ from what it assumed.
  var metricsKey = '';
  var metricsTimer = 0;
  function reportMetrics() {
    var oi = Math.round(window.outerHeight - window.innerHeight);
    var ow = Math.round(window.outerWidth - window.innerWidth);
    if (!(oi >= 0 && ow >= 0 && oi < 400 && ow < 200)) return;
    var key = oi + 'x' + ow + '@' + window.innerWidth + 'x' + window.innerHeight;
    if (key === metricsKey) return;
    metricsKey = key;
    fetch('/api/overlay/metrics', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oi: oi, ow: ow }) }).catch(function () {});
  }
  function queueMetrics() {
    clearTimeout(metricsTimer);
    metricsTimer = setTimeout(reportMetrics, 120);
  }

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

  // ---------------------------------------------------------------- blue sand globe (canvas)

  var energy = 0;        // fast voice drive: jumps up on every syllable, relaxes slowly (can pass 1)
  var slowEnergy = 0;    // slow baseline, used to detect new syllables (onset) for shockwaves
  var burst = 0;         // short-lived onset punch (0..1)
  var flash = 0;         // quick glow flash on each syllable
  var rotY = 0.35;
  var orbitAng = [0.5, 2.3, 4.1];
  var rings = [];
  var stars = [];
  var motes = [];
  var particles = [];
  var stageW = 0, stageH = 0, cx = 0, cy = 0, R = 84;
  var lastT = 0;
  var PALETTE = [];

  (function () {
    // deep cobalt → electric blue → cyan → ice white
    var stops = [[24, 56, 224], [34, 108, 255], [64, 170, 255], [140, 224, 255], [238, 251, 255]];
    for (var i = 0; i < 48; i++) {
      var t = i / 47 * (stops.length - 1);
      var a = Math.min(stops.length - 2, Math.floor(t));
      var f = t - a;
      var c0 = stops[a], c1 = stops[a + 1];
      PALETTE.push('rgb(' + Math.round(c0[0] + (c1[0] - c0[0]) * f) + ',' + Math.round(c0[1] + (c1[1] - c0[1]) * f) + ',' + Math.round(c0[2] + (c1[2] - c0[2]) * f) + ')');
    }
  })();

  function resizeCanvas() {
    var w = stage.clientWidth || 330;
    var h = stage.clientHeight || 240;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    stageW = w; stageH = h;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx = w / 2; cy = h / 2;
    R = Math.max(30, Math.min(w, h) * 0.335);
    ctx.clearRect(0, 0, w, h);
  }

  function initScene() {
    stars = [];
    for (var i = 0; i < 34; i++) stars.push({ x: Math.random(), y: Math.random() * 0.92, r: 0.4 + Math.random() * 1.0, ph: Math.random() * 6.283, sp: 0.5 + Math.random() * 1.8, tone: Math.random() });
    motes = [];
    for (var m = 0; m < 18; m++) motes.push({ a: Math.random() * 6.283, d: 1.14 + Math.random() * 0.5, sp: (Math.random() < 0.5 ? -1 : 1) * (0.10 + Math.random() * 0.22), s: 0.5 + Math.random() * 1.1, ph: Math.random() * 6.283, tone: Math.random() });

    particles = [];
    var N = 1150;
    var golden = Math.PI * (3 - Math.sqrt(5));
    for (var k = 0; k < N; k++) {
      var y = 1 - (k / (N - 1)) * 2;
      var rad = Math.sqrt(Math.max(0, 1 - y * y));
      var th = golden * k + (Math.random() - 0.5) * 0.24;
      var ux = Math.cos(th) * rad + (Math.random() - 0.5) * 0.03;
      var uy = y + (Math.random() - 0.5) * 0.03;
      var uz = Math.sin(th) * rad + (Math.random() - 0.5) * 0.03;
      var ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
      ux /= ul; uy /= ul; uz /= ul;
      // most grains live in a thick shell near the glass (so it reads as a ball of sand), some drift inside as dust
      var shell = Math.random() < 0.62;
      var rf = shell ? 0.80 + Math.random() * 0.22 : 0.18 + Math.random() * 0.62;
      var ang = Math.random() * 6.283;
      particles.push({
        ux: ux, uy: uy, uz: uz, rf: rf, ph: Math.random() * 6.283,
        shell: shell, dir: Math.random() * 6.283,
        x: ux * rf, y: uy * rf, z: uz * rf,
        vx: 0, vy: 0, vz: 0,
        size: 0.55 + Math.random() * 1.2 + (Math.random() < 0.07 ? 0.9 : 0),
        tone: Math.random(),
        tw: 0.7 + Math.random() * 2.4,
        sx: 0, sy: 0, hasPrev: false
      });
    }
  }

  function spawnRing(power, r0) {
    rings.push({ r: r0, v: 55 + 165 * power, life: 0, max: 0.8 + 0.6 * power, w: 0.8 + 2.0 * power, a: 0.26 + 0.44 * power, hot: power });
    if (rings.length > 12) rings.shift();
  }

  function drawGlow(en, Rv) {
    // wide soft aura around the globe; the colour drifts from cobalt (idle) to cyan (voice)
    var w = Math.min(1, en);
    var rgb = Math.round(50 + 34 * w) + ',' + Math.round(118 + 66 * w) + ',255,';
    var g = ctx.createRadialGradient(cx, cy, Rv * 0.15, cx, cy, Rv * 1.9);
    g.addColorStop(0, 'rgba(' + rgb + (0.24 + 0.20 * en).toFixed(3) + ')');
    g.addColorStop(0.42, 'rgba(' + rgb + (0.10 + 0.10 * en).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + rgb + '0)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, Rv * 1.9, 0, Math.PI * 2); ctx.fill();
  }

  function drawRings(dt) {
    for (var i = rings.length - 1; i >= 0; i--) {
      var g = rings[i];
      g.life += dt;
      if (g.life >= g.max) { rings.splice(i, 1); continue; }
      g.r += g.v * dt;
      g.v *= Math.exp(-dt * 1.7);
      var f = g.life / g.max;
      var a = clamp(g.a * (1 - f) * (1 - f), 0, 1);
      ctx.strokeStyle = g.hot > 0.6 ? '#cdf3ff' : '#62b9ff';
      ctx.globalAlpha = a;
      ctx.lineWidth = Math.max(0.6, g.w * (1 - 0.55 * f));
      ctx.beginPath(); ctx.arc(cx, cy, g.r, 0, Math.PI * 2); ctx.stroke();
      if (g.w > 1.3) {
        ctx.globalAlpha = clamp(a * 0.32, 0, 1);
        ctx.lineWidth = g.w * 3.2;
        ctx.beginPath(); ctx.arc(cx, cy, g.r, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawSand(t, dt, rotY, tilt, Rv, amp, k, lim, fov, en, en1) {
    var cr = Math.cos(rotY), sr = Math.sin(rotY);
    var ct = Math.cos(tilt), st = Math.sin(tilt);
    var damp = Math.exp(-2.9 * dt);
    var baseR = R * 0.0168;
    var expand = 1 + 0.065 * en + 0.085 * burst;
    var sparkle = 0.35 + 0.65 * en1;

    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      // base point of the rotating ball (breathing with the voice)
      var br = p.rf * expand * (1 + 0.03 * Math.sin(t * 2.1 + p.ph));
      var bx = p.ux * br, by = p.uy * br, bz = p.uz * br;
      var rx = bx * cr + bz * sr;
      var rz = -bx * sr + bz * cr;
      var ryy = by * ct - rz * st;
      var rzz = by * st + rz * ct;

      // two cheap turbulence waves per axis: gentle drift when idle, hard churning when the user speaks
      var nx = Math.sin(p.uy * 7.5 + t * (1.1 + en * 3.6) + p.ph);
      var ny = Math.sin(p.uz * 8.0 + t * (0.95 + en * 2.8) + p.ph * 1.7 + 1.3);
      var nz = Math.sin(p.ux * 8.5 - t * (1.25 + en * 3.1) + p.ph * 0.6 + 2.1);

      p.vx += ((rx - p.x) * k + nx * amp) * dt;
      p.vy += ((ryy - p.y) * k + ny * amp) * dt;
      p.vz += ((rzz - p.z) * k + nz * amp) * dt;
      p.vx *= damp; p.vy *= damp; p.vz *= damp;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;

      // stay inside the glass globe: bounce softly off the invisible wall
      var rr = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
      if (rr > lim) {
        var ix = p.x / rr, iy = p.y / rr, iz = p.z / rr;
        p.x = ix * lim; p.y = iy * lim; p.z = iz * lim;
        var vn = p.vx * ix + p.vy * iy + p.vz * iz;
        if (vn > 0) { p.vx -= vn * ix * 1.55; p.vy -= vn * iy * 1.55; p.vz -= vn * iz * 1.55; }
      }

      var persp = fov / (fov + p.z);
      var sx = cx + p.x * Rv * persp;
      var sy = cy + p.y * Rv * persp;
      var speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
      var heat = clamp(p.tone * 0.26 + speed * 0.30 + en * 0.34 + burst * 0.26, 0, 1);
      var depth = clamp((persp - 0.70) * 2.3, 0, 1);
      var twinkle = 0.82 + 0.18 * Math.sin(t * p.tw + p.ph);
      var alpha = clamp((0.16 + 0.58 * depth) * (0.62 + 0.42 * en + 0.34 * burst) * twinkle, 0.04, 0.92);
      var rad2 = baseR * p.size * persp * (0.85 + 0.50 * en + 0.60 * burst) * (1 + 0.25 * Math.sin(t * p.tw * 1.3 + p.dir));
      if (rad2 < 0.42) rad2 = 0.42;
      var col = PALETTE[Math.round(heat * 47)];

      // motion trails: short and faint when calm, long glowing streaks when the voice pushes the sand
      if (p.hasPrev) {
        var dx = sx - p.sx, dy = sy - p.sy;
        var d2 = dx * dx + dy * dy;
        if (d2 > 0.30 && d2 < 900) {
          ctx.globalAlpha = alpha * (0.30 + 0.42 * en1 + 0.25 * burst);
          ctx.strokeStyle = col;
          ctx.lineWidth = rad2 * 1.05;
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

      // a soft halo on the brightest foreground grains makes the globe sparkle instead of looking flat
      if (p.shell && depth > 0.62 && heat > 0.48 && (i & 3) === 0) {
        ctx.globalAlpha = alpha * sparkle * 0.22;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(sx, sy, rad2 * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      p.sx = sx; p.sy = sy; p.hasPrev = true;
    }
    ctx.globalAlpha = 1;
  }

  function drawGlass(Rv, en, fl) {
    // glassy rim: soft inner glow band + crisp edge
    var rim = ctx.createRadialGradient(cx, cy, Rv * 0.70, cx, cy, Rv * 1.06);
    rim.addColorStop(0, 'rgba(0,0,0,0)');
    rim.addColorStop(0.72, 'rgba(70,150,255,' + (0.09 + 0.10 * en).toFixed(3) + ')');
    rim.addColorStop(0.93, 'rgba(150,220,255,' + (0.22 + 0.16 * en).toFixed(3) + ')');
    rim.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = rim;
    ctx.beginPath(); ctx.arc(cx, cy, Rv * 1.06, 0, Math.PI * 2); ctx.fill();

    ctx.globalAlpha = 0.46 + 0.28 * en;
    ctx.strokeStyle = 'rgba(170,228,255,0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, Rv * 0.985, 0, Math.PI * 2); ctx.stroke();

    // curved specular highlight on the upper-left of the glass
    ctx.save();
    ctx.globalAlpha = 0.32 + 0.12 * en + 0.15 * fl;
    ctx.translate(cx, cy);
    ctx.rotate(-0.62);
    var hg = ctx.createRadialGradient(-Rv * 0.40, -Rv * 0.62, 0, -Rv * 0.40, -Rv * 0.62, Rv * 0.55);
    hg.addColorStop(0, 'rgba(235,250,255,0.95)');
    hg.addColorStop(0.4, 'rgba(160,220,255,0.35)');
    hg.addColorStop(1, 'rgba(120,190,255,0)');
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.ellipse(-Rv * 0.40, -Rv * 0.62, Rv * 0.50, Rv * 0.17, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = 0.20 + 0.10 * fl;
    ctx.translate(cx, cy);
    ctx.rotate(-0.62);
    ctx.strokeStyle = 'rgba(220,245,255,0.9)';
    ctx.lineWidth = Math.max(1, Rv * 0.022);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.ellipse(-Rv * 0.40, -Rv * 0.62, Rv * 0.40, Rv * 0.125, 0, Math.PI * 1.08, Math.PI * 1.62); ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawMotes(t, dt, Rv, en) {
    var boost = 1 + 2.4 * en;
    for (var i = 0; i < motes.length; i++) {
      var m = motes[i];
      m.a += m.sp * dt * boost;
      var d = m.d + 0.05 * Math.sin(t * 0.7 + m.ph);
      var x = cx + Math.cos(m.a) * Rv * d;
      var y = cy + Math.sin(m.a) * Rv * d * 0.96;
      var a = (0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 1.8 + m.ph))) * (0.55 + 0.45 * Math.min(1, en));
      ctx.globalAlpha = clamp(a, 0, 0.8);
      ctx.fillStyle = m.tone > 0.78 ? '#d9ccff' : '#c2ebff';
      ctx.beginPath(); ctx.arc(x, y, m.s * (1 + 0.5 * en), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    if (!lastT) lastT = now;
    var dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    requestAnimationFrame(frame);
    if (!stageW) return;
    var t = now * 0.001;

    // ----- voice drive: fast attack, slower release, plus an onset punch on every new syllable
    var lvl = brain !== 'off' ? brainInfo.level : view.level;
    var speaking = brain !== 'off' ? brainInfo.speaking : view.speaking;
    lvl = clamp(Number(lvl) || 0, 0, 1);
    if (speaking) {
      // JARVIS is talking: a rich synthetic wave so the globe dances along with the answer
      var wave = 0.5 + 0.5 * Math.sin(t * 11.5) * Math.sin(t * 4.1 + 0.7);
      lvl = Math.max(lvl, 0.34 + 0.42 * wave);
    }
    var target = clamp(Math.pow(lvl, 0.62) * 1.18, 0, 1.25);
    var rise = target - energy;
    energy += rise * Math.min(1, dt * (rise > 0 ? 26 : 5.5));
    slowEnergy += (energy - slowEnergy) * Math.min(1, dt * 1.7);
    var onset = clamp((energy - slowEnergy) * 3.4, 0, 1);
    burst = Math.max(burst * Math.exp(-dt * 3.4), onset);
    if (onset > 0.17 && rings.length < 12) spawnRing(clamp(onset, 0.22, 1), R * 0.94);
    flash = Math.max(flash * Math.exp(-dt * 7), clamp(onset * 1.3, 0, 1));

    var en = clamp(energy, 0, 1.25);
    var en1 = Math.min(1, en);
    rotY += dt * (0.20 + 2.0 * en + 1.4 * burst) * (REDUCED ? 0.3 : 1);
    var tilt = 0.32 + 0.10 * Math.sin(t * 0.42) + 0.08 * Math.sin(t * 1.7) * en;
    var Rv = R * (1 + 0.085 * en + 0.05 * burst + 0.012 * Math.sin(t * 2.3));
    var amp = 0.035 + 0.46 * en + 1.2 * burst;
    var k = 22 + 62 * en1;
    var lim = 1.26 + 0.22 * en + 0.10 * burst;
    var fov = 3.2;

    // orbit rings spin faster as the voice gets louder
    var os = REDUCED ? 0.25 : 1;
    orbitAng[0] += dt * (0.32 + 2.3 * en + 1.5 * burst) * os;
    orbitAng[1] -= dt * (0.20 + 1.4 * en + 0.9 * burst) * os;
    orbitAng[2] += dt * (0.26 + 1.7 * en + 1.1 * burst) * os;
    for (var oi = 0; oi < orbitEls.length; oi++) {
      if (orbitEls[oi]) orbitEls[oi].style.transform = 'translate(-50%,-50%) rotate(' + orbitAng[oi].toFixed(3) + 'rad)';
    }

    // ----- fade the previous frame (keeps the canvas transparent so the CSS aura shows through)
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.27)';
    ctx.fillRect(0, 0, stageW, stageH);
    ctx.globalCompositeOperation = 'lighter';

    // ----- stars
    for (var s = 0; s < stars.length; s++) {
      var st = stars[s];
      var tw = 0.5 + 0.5 * Math.sin(t * st.sp + st.ph);
      ctx.globalAlpha = clamp((0.14 + 0.44 * tw * tw) * (0.8 + 0.5 * en1), 0, 0.9);
      ctx.fillStyle = st.tone > 0.8 ? '#cfc6ff' : '#bfe4ff';
      var sx0 = st.x * stageW + Math.sin(t * 0.2 + st.ph) * 2.5;
      var sy0 = st.y * stageH - en * 3;
      ctx.beginPath(); ctx.arc(sx0, sy0, st.r, 0, Math.PI * 2); ctx.fill();
    }

    drawGlow(en, Rv);
    drawRings(dt);
    drawSand(t, dt, rotY, tilt, Rv, amp, k, lim, fov, en, en1);

    // flash when a loud syllable hits
    if (flash > 0.02) {
      var fg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Rv * 1.75);
      fg.addColorStop(0, 'rgba(130, 200, 255, ' + (0.20 * flash).toFixed(3) + ')');
      fg.addColorStop(0.5, 'rgba(60, 130, 255, ' + (0.10 * flash).toFixed(3) + ')');
      fg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = fg;
      ctx.beginPath(); ctx.arc(cx, cy, Rv * 1.75, 0, Math.PI * 2); ctx.fill();
    }

    drawGlass(Rv, en, flash);
    drawMotes(t, dt, Rv, en);

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // HUD meter under the title (mic level)
    var pct = Math.round(clamp(Math.max(lvl, en * 0.9), 0, 1) * 100);
    if (elMeter._pct !== pct) { elMeter._pct = pct; elMeter.style.width = pct + '%'; }
  }

  // ---------------------------------------------------------------- boot

  resizeCanvas();
  initScene();
  renderHud();
  window.addEventListener('resize', function () { resizeCanvas(); queueMetrics(); });
  requestAnimationFrame(frame);
  reportMetrics();
  setTimeout(reportMetrics, 900);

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
