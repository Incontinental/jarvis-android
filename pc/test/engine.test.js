'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, canonical, detectWake, stripWake, resolveClose } = require('../lib/engine');

test('normalisation and wake word', () => {
  assert.equal(canonical('  اسکرین   شات  '), 'اسکرینشات');
  assert.equal(canonical('لطفا ماشین حساب رو باز کن'), 'ماشینحساب رو باز کن');
  const w = detectWake('سلام جارویس کروم رو باز کن');
  assert.equal(w.found, true);
  assert.equal(w.rest, 'کروم رو باز کن');
  assert.equal(detectWake('جا رویس').found, true);
  assert.equal(detectWake('چارویس').found, true);
  assert.equal(detectWake('سلام خوبی').found, false);
  assert.equal(stripWake('جارویس، کروم رو باز کن'), 'کروم رو باز کن');
});

test('open apps and sites', () => {
  let p = parse('کروم رو باز کن');
  assert.equal(p.type, 'open_app'); assert.equal(p.app.id, 'chrome');
  p = parse('تلگرام رو باز کن');
  assert.equal(p.type, 'open_app'); assert.equal(p.app.id, 'telegram');
  p = parse('گوگل کروم رو باز کن');
  assert.equal(p.type, 'open_app'); assert.equal(p.app.id, 'chrome');
  p = parse('تسک منیجر رو باز کن');
  assert.equal(p.type, 'open_app'); assert.equal(p.app.id, 'taskmgr');
  p = parse('یوتیوب رو باز کن');
  assert.equal(p.type, 'open_url'); assert.equal(p.url, 'https://www.youtube.com');
  p = parse('سایت گوگل رو باز کن');
  assert.equal(p.type, 'open_url'); assert.equal(p.url, 'https://www.google.com');
  p = parse('برو به example.com');
  assert.equal(p.type, 'open_url'); assert.equal(p.url, 'https://example.com');
  p = parse('https://github.com/Incontinental/jarvis-android رو باز کن');
  assert.equal(p.type, 'open_url'); assert.equal(p.url, 'https://github.com/Incontinental/jarvis-android');
  p = parse('باز کن نوت پد');
  assert.equal(p.type, 'open_app'); assert.equal(p.app.id, 'notepad');
  p = parse('جارویس کروم رو باز کن');
  assert.equal(p.type, 'open_app'); assert.equal(p.app.id, 'chrome');
});

test('search', () => {
  let p = parse('هواشناسی فردا رو جستجو کن');
  assert.equal(p.type, 'search'); assert.equal(p.query, 'هواشناسی فردا');
  p = parse('توی گوگل درباره هوش مصنوعی سرچ کن');
  assert.equal(p.type, 'search'); assert.equal(p.query, 'هوش مصنوعی');
  p = parse('جستجو کن');
  assert.equal(p.type, 'search'); assert.equal(p.query, '');
});

test('volume and mute', () => {
  let p = parse('صدا رو زیاد کن');
  assert.deepEqual(p, { type: 'volume', dir: 'up', steps: 3 });
  p = parse('صدا رو کم کن');
  assert.equal(p.type, 'volume'); assert.equal(p.dir, 'down');
  p = parse('صدا رو سه پله زیاد کن');
  assert.equal(p.steps, 3);
  p = parse('صدا رو ده پله کم کن');
  assert.equal(p.dir, 'down'); assert.equal(p.steps, 10);
  p = parse('بی صدا کن');
  assert.equal(p.type, 'volume'); assert.equal(p.dir, 'mute');
  p = parse('صدا رو بیصدا کن');
  assert.equal(p.dir, 'mute');
  p = parse('صدا رو خاموش کن');
  assert.equal(p.type, 'volume'); assert.equal(p.dir, 'mute');
  p = parse('صدا رو وصل کن');
  assert.equal(p.dir, 'unmute');
  p = parse('بلندتر کن');
  assert.equal(p.type, 'volume'); assert.equal(p.dir, 'up');
});

test('media keys', () => {
  assert.deepEqual(parse('آهنگ بعدی'), { type: 'media', key: 'next' });
  assert.deepEqual(parse('اهنگ قبلی'), { type: 'media', key: 'prev' });
  assert.deepEqual(parse('پخش کن'), { type: 'media', key: 'playpause' });
  assert.deepEqual(parse('موسیقی پخش کن'), { type: 'media', key: 'playpause' });
  assert.deepEqual(parse('پخش رو نگه دار'), { type: 'media', key: 'stop' });
});

test('system commands', () => {
  assert.equal(parse('کامپیوتر رو قفل کن').type, 'lock');
  assert.equal(parse('صفحه رو قفل کن').type, 'lock');
  assert.equal(parse('صفحه رو خاموش کن').type, 'lock');
  assert.equal(parse('اسکرین شات بگیر').type, 'screenshot');
  assert.equal(parse('اسکرینشات بگیر').type, 'screenshot');
  assert.equal(parse(' nucleotide ').type, 'unknown');
  assert.equal(parse('دسکتاپ رو نشون بده').type, 'show_desktop');
});

test('power', () => {
  assert.equal(parse('کامپیوتر رو خاموش کن').type, 'shutdown');
  assert.equal(parse('خاموش کن').type, 'shutdown');
  assert.equal(parse('ریستارت کن').type, 'restart');
  assert.equal(parse('خاموشی رو لغو کن').type, 'cancel_power');
  assert.equal(parse('لغو').type, 'cancel_power');
  assert.equal(parse('برو تو حالت خواب').type, 'sleep');
});

test('close app: «X رو ببند» closes the right app and never lets JARVIS close itself', () => {
  let p = parse('کروم رو ببند');
  assert.equal(p.type, 'close_app'); assert.equal(p.app.id, 'chrome'); assert.ok(!p.self);
  p = parse('نوت‌پد رو ببند');
  assert.equal(p.type, 'close_app'); assert.equal(p.app.id, 'notepad');
  p = parse('واتساپ رو ببند');
  assert.equal(p.type, 'close_app'); assert.equal(p.app.id, 'whatsapp');
  p = parse('ببند کروم');
  assert.equal(p.type, 'close_app'); assert.equal(p.app.id, 'chrome');
  p = parse('تلگرام رو ببندش');
  assert.equal(p.type, 'close_app'); assert.equal(p.app.id, 'telegram');
  p = parse('همه رو ببند');
  assert.equal(p.type, 'close_app'); assert.deepEqual(p.app.terms, ['*']);

  // self-close attempts are flagged as such and never become an ordinary app
  for (const t of ['خودت رو ببند', 'خودتو ببند', 'جارویس رو ببند', 'برنامه رو ببند', 'خودمو ببند', 'دستیار رو ببند', 'jarvis رو ببند']) {
    const q = parse(t);
    assert.equal(q.type, 'close_app', 'expected close_app for: ' + t);
    assert.equal(q.self, true, 'expected the self-close flag for: ' + t);
    assert.equal(q.app.id, 'jarvis', 'expected the jarvis target for: ' + t);
  }
  assert.equal(resolveClose('خودم').self, true);
  assert.equal(resolveClose('').self, true);
  assert.equal(resolveClose('کروم').app.id, 'chrome');

  // an unknown app is closed by its own words
  p = parse('فلان برنامه رو ببند');
  assert.equal(p.type, 'close_app'); assert.equal(p.app.id, 'custom'); assert.deepEqual(p.app.terms, ['فلان برنامه']);

  // these stay exactly what they were
  assert.equal(parse('خاموش کن').type, 'shutdown');
  assert.equal(parse('کامپیوتر رو خاموش کن').type, 'shutdown');
  assert.equal(parse('صدا رو خاموش کن').type, 'volume');
  assert.equal(parse('برو تو حالت خواب').type, 'sleep');
  assert.equal(parse('کروم رو باز کن').type, 'open_app');
  assert.equal(parse('خاموشی رو لغو کن').type, 'cancel_power');
});

test('info and chat', () => {
  assert.equal(parse('ساعت چنده').type, 'time');
  assert.equal(parse('ساعت رو بگو').type, 'time');
  assert.equal(parse('امروز چندمه').type, 'date');
  assert.equal(parse('تاریخ امروز').type, 'date');
  assert.equal(parse('تاریخ شمسی').type, 'date');
  assert.equal(parse('تاریخ خورشیدی').type, 'date');
  assert.equal(parse('شارژ باتری چقدره').type, 'battery');
  assert.equal(parse('چی بلدی').type, 'help');
  assert.equal(parse('کمک').type, 'help');
  assert.equal(parse('سلام').type, 'greeting');
  assert.equal(parse('سلام خوبی').type, 'greeting');
  assert.equal(parse('اسمت چیه').type, 'identity');
  assert.equal(parse('').type, 'empty');
  assert.equal(parse('فلان بهمان').type, 'unknown');
});
