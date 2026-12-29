/* JARVIS for Android — landing page interactions (no dependencies) */
(function () {
  "use strict";
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------------- nav ---------------- */
  var nav = document.getElementById("nav");
  var links = document.getElementById("navLinks");
  var menuBtn = document.getElementById("menuBtn");
  function onScroll() { if (nav) nav.classList.toggle("scrolled", window.scrollY > 12); }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  if (menuBtn && links) {
    menuBtn.addEventListener("click", function () {
      var open = links.classList.toggle("open");
      menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    links.addEventListener("click", function (e) {
      if (e.target.closest("a")) { links.classList.remove("open"); menuBtn.setAttribute("aria-expanded", "false"); }
    });
  }

  /* ---------------- reveal on scroll ---------------- */
  var reveals = Array.prototype.slice.call(document.querySelectorAll(".reveal"));
  if ("IntersectionObserver" in window && !reduceMotion) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    reveals.forEach(function (el) { io.observe(el); });
  } else {
    reveals.forEach(function (el) { el.classList.add("in"); });
  }

  /* ---------------- command explorer ---------------- */
  var COMMANDS = [
    { c: "چراغ و قفل", s: "چراغ قوه رو روشن کن", r: "چراغ قوه روشن شد." },
    { c: "چراغ و قفل", s: "چراغ قوه رو خاموش کن", r: "چراغ قوه خاموش شد." },
    { c: "چراغ و قفل", s: "گوشی رو قفل کن", r: "گوشی قفل شد." },
    { c: "چراغ و قفل", s: "منوی خاموشی رو باز کن", r: "منوی خاموشی باز شد؛ خاموش یا ری‌استارت رو انتخاب کن." },
    { c: "چراغ و قفل", s: "گوشی رو خاموش کن", r: "با روت یا Device Owner مستقیم خاموش می‌شه؛ وگرنه منوی خاموشی باز می‌شه." },
    { c: "چراغ و قفل", s: "گوشی رو ری‌استارت کن", r: "با روت یا Device Owner گوشی ری‌استارت می‌شه." },

    { c: "اتصالات", s: "وای فای رو روشن کن", r: "با روت مستقیم روشن می‌شه؛ وگرنه پنل وای‌فای باز می‌شه." },
    { c: "اتصالات", s: "وای فای رو خاموش کن", r: "با روت مستقیم خاموش می‌شه؛ وگرنه پنل وای‌فای باز می‌شه." },
    { c: "اتصالات", s: "هات اسپات رو روشن کن", r: "با روت (و اسم و رمز دلخواه) روشن می‌شه؛ وگرنه تنظیمات هات‌اسپات باز می‌شه." },
    { c: "اتصالات", s: "بلوتوث رو خاموش کن", r: "با روت مستقیم، وگرنه پنل بلوتوث باز می‌شه." },
    { c: "اتصالات", s: "حالت پرواز رو خاموش کن", r: "با روت مستقیم، وگرنه پنل حالت پرواز باز می‌شه." },
    { c: "اتصالات", s: "دیتا رو قطع کن", r: "با روت مستقیم قطع می‌شه؛ وگرنه پنل اینترنت باز می‌شه." },
    { c: "اتصالات", s: "مکان رو روشن کن", r: "با روت مستقیم، وگرنه تنظیمات مکان باز می‌شه." },

    { c: "صدا و رسانه", s: "صدا رو زیاد کن", r: "صدا زیاد شد." },
    { c: "صدا و رسانه", s: "صدا رو کم کن", r: "صدا کم شد." },
    { c: "صدا و رسانه", s: "صدا رو قطع کن", r: "صدا قطع شد." },
    { c: "صدا و رسانه", s: "آهنگ بعدی", r: "آهنگ بعدی پخش شد." },
    { c: "صدا و رسانه", s: "موسیقی رو نگه دار", r: "پخش موسیقی متوقف شد." },
    { c: "صدا و رسانه", s: "گوشی رو لرزشی کن", r: "گوشی روی حالت لرزشی رفت." },
    { c: "صدا و رسانه", s: "گوشی رو بی‌صدا کن", r: "گوشی بی‌صدا شد." },

    { c: "برنامه و وب", s: "تلگرام رو باز کن", r: "برنامه باز شد؛ اگر نصب نبود، نسخه وبش باز می‌شه." },
    { c: "برنامه و وب", s: "یوتیوب رو باز کن", r: "برنامه باز شد؛ اگر نصب نبود، نسخه وبش باز می‌شه." },
    { c: "برنامه و وب", s: "تنظیمات بلوتوث رو باز کن", r: "تنظیمات بلوتوث باز شد." },
    { c: "برنامه و وب", s: "هواشناسی فردا رو جستجو کن", r: "دارم «هواشناسی فردا» رو توی گوگل جستجو می‌کنم." },
    { c: "برنامه و وب", s: "سایت خودم رو باز کن", r: "کلمه کلیدی دلخواه: هر عبارتی رو به یه سایت، برنامه یا جمله وصل کن." },

    { c: "سیستم", s: "اسکرین شات بگیر", r: "اسکرین‌شات گرفته شد." },
    { c: "سیستم", s: "برگرد", r: "برگشتم عقب." },
    { c: "سیستم", s: "برو خونه", r: "رفتم صفحه اصلی." },
    { c: "سیستم", s: "برنامه‌های اخیر", r: "برنامه‌های اخیر باز شد." },
    { c: "سیستم", s: "نوار اعلان رو باز کن", r: "نوار اعلان باز شد." },
    { c: "سیستم", s: "تنظیمات سریع رو باز کن", r: "تنظیمات سریع باز شد." },

    { c: "اطلاعات", s: "ساعت چنده", r: "ساعتت رو می‌گم؛ دقیق و روی خود گوشی." },
    { c: "اطلاعات", s: "امروز چندمه", r: "تاریخ امروز رو به شمسی می‌گم." },
    { c: "اطلاعات", s: "شارژ گوشی چقدره", r: "درصد شارژ باتری رو می‌گم." },
    { c: "اطلاعات", s: "سلام جارویس", r: "سلام! در خدمتم." },
    { c: "اطلاعات", s: "کمک", r: "لیست کارهایی که بلدم رو برات می‌خونم." },
    { c: "اطلاعات", s: "خاموش شو", r: "باشه، فعلاً گوش نمی‌دم." },

    { c: "زمان و یادآور", s: "ساعت ۷ و نیم آلارم بذار", r: "آلارم ۷:۳۰ تنظیم شد." },
    { c: "زمان و یادآور", s: "تایمر ۵ دقیقه", r: "تایمر ۵ دقیقه تنظیم شد." },
    { c: "زمان و یادآور", s: "تایمر یک ساعت و نیم", r: "تایمر ۹۰ دقیقه تنظیم شد." }
  ];

  var ICON_MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></svg>';
  var ICON_SPARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/></svg>';

  var grid = document.getElementById("cmdGrid");
  var filterWrap = document.getElementById("cmdFilters");
  var searchInput = document.getElementById("cmdSearch");
  var emptyEl = document.getElementById("cmdEmpty");
  var countEl = document.getElementById("cmdCount");
  var cats = ["همه"];
  COMMANDS.forEach(function (x) { if (cats.indexOf(x.c) === -1) cats.push(x.c); });
  var activeCat = "همه";

  function fa(n) { return String(n).replace(/[0-9]/g, function (d) { return "۰۱۲۳۴۵۶۷۸۹"[+d]; }); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (m) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[m]; }); }

  function render() {
    if (!grid) return;
    var q = (searchInput && searchInput.value || "").trim();
    var list = COMMANDS.filter(function (x) {
      var okCat = activeCat === "همه" || x.c === activeCat;
      var okQ = !q || x.s.indexOf(q) !== -1 || x.r.indexOf(q) !== -1 || x.c.indexOf(q) !== -1;
      return okCat && okQ;
    });
    grid.innerHTML = list.map(function (x) {
      return '<article class="cmd"><div class="say-line">' + ICON_MIC + '<span>«' + esc(x.s) + '»</span></div>' +
        '<div class="do-line">' + ICON_SPARK + '<span>' + esc(x.r) + '</span></div>' +
        '<div class="cat">' + esc(x.c) + '</div></article>';
    }).join("");
    if (emptyEl) emptyEl.hidden = list.length !== 0;
    if (countEl) countEl.textContent = fa(list.length) + " دستور از " + fa(COMMANDS.length) + " دستور";
  }

  if (filterWrap) {
    filterWrap.innerHTML = cats.map(function (c, i) {
      return '<button type="button" class="filter' + (i === 0 ? " active" : "") + '" data-cat="' + esc(c) + '">' + esc(c) + "</button>";
    }).join("");
    filterWrap.addEventListener("click", function (e) {
      var b = e.target.closest(".filter");
      if (!b) return;
      activeCat = b.getAttribute("data-cat");
      Array.prototype.forEach.call(filterWrap.querySelectorAll(".filter"), function (el) { el.classList.toggle("active", el === b); });
      render();
    });
  }
  if (searchInput) searchInput.addEventListener("input", render);
  render();

  /* ---------------- simulated orb + typing demo inside the phone mockup ---------------- */
  var phoneOrb = document.getElementById("phoneOrb");
  var sayEl = document.getElementById("sayLine");
  var statusEl = document.getElementById("statusTitle");
  var heardEl = document.getElementById("lastHeard");
  var replyEl = document.getElementById("lastReply");

  var rms = 0.2, target = 0.2, lastT = 0;
  function tick(t) {
    if (t - lastT > 70) {
      lastT = t;
      target = 0.12 + Math.random() * (Math.random() > 0.72 ? 0.78 : 0.28);
      rms += (target - rms) * 0.35;
      if (phoneOrb) phoneOrb.style.setProperty("--rms", rms.toFixed(3));
    }
    requestAnimationFrame(tick);
  }
  if (phoneOrb && !reduceMotion) requestAnimationFrame(tick);

  var DEMO = [
    { say: "چراغ قوه رو روشن کن", heard: "چراغ قوه رو روشن کن", reply: "چراغ قوه روشن شد." },
    { say: "وای فای رو خاموش کن", heard: "وای فای رو خاموش کن", reply: "با روت مستقیم خاموش می‌شه؛ وگرنه پنل وای‌فای باز می‌شه." },
    { say: "گوشی رو قفل کن", heard: "گوشی رو قفل کن", reply: "گوشی قفل شد." },
    { say: "ساعت ۷ و نیم آلارم بذار", heard: "ساعت ۷ و نیم آلارم بذار", reply: "آلارم ۷:۳۰ تنظیم شد." },
    { say: "تلگرام رو باز کن", heard: "تلگرام رو باز کن", reply: "برنامه باز شد؛ اگر نصب نبود، نسخه وبش باز می‌شه." }
  ];

  function typeText(text, done) {
    if (!sayEl) { done && done(); return; }
    if (reduceMotion) { sayEl.textContent = "«" + text + "»"; done && done(); return; }
    var i = 0;
    sayEl.innerHTML = '<span class="cursor"></span>';
    var t = setInterval(function () {
      i++;
      sayEl.textContent = "«" + text.slice(0, i) + "»";
      if (i >= text.length) {
        clearInterval(t);
        setTimeout(function () { sayEl.textContent = "«" + text + "»"; done && done(); }, 450);
      }
    }, 62);
  }

  var demoIdx = 0;
  function runDemo() {
    if (!sayEl) return;
    var d = DEMO[demoIdx % DEMO.length];
    if (statusEl) statusEl.textContent = "شنونده فعاله";
    typeText(d.say, function () {
      if (statusEl) statusEl.textContent = "دارم انجام می‌دم…";
      setTimeout(function () {
        if (heardEl) heardEl.textContent = "«" + d.heard + "»";
        if (replyEl) replyEl.textContent = d.reply;
        if (statusEl) setTimeout(function () { if (statusEl) statusEl.textContent = "شنونده فعاله"; }, 4000);
        demoIdx++;
        setTimeout(runDemo, reduceMotion ? 6000 : 5200);
      }, 650);
    });
  }
  if (sayEl && !reduceMotion) {
    sayEl.textContent = "«چراغ قوه رو روشن کن»";
    if (heardEl) heardEl.textContent = "«چراغ قوه رو روشن کن»";
    if (replyEl) replyEl.textContent = "چراغ قوه روشن شد.";
    setTimeout(runDemo, 2600);
  }

  /* ---------------- footer year ---------------- */
  var y = document.getElementById("year");
  if (y) y.textContent = fa(new Date().getFullYear());
})();
