'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const wsLib = require('../lib/ws');
const live = require('../lib/live');

const flush = (ms) => new Promise((r) => setTimeout(r, ms || 15));

// ------------------------------------------------------------------ ws.js

class FakeWS {
  constructor(url) {
    this.url = url;
    this.sent = [];
    this.listeners = {};
    this.closed = false;
    FakeWS.last = this;
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() { this.closed = true; }
  emit(type, ev) { (this.listeners[type] || []).forEach((fn) => fn(ev || {})); }
  push(obj) { this.emit('message', { data: JSON.stringify(obj) }); }
  pushRaw(data) { this.emit('message', { data: data }); }
}

test('ws: acceptKey matches the RFC 6455 example', () => {
  assert.strictEqual(wsLib.acceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
});

test('ws: encodeFrame builds short, 16-bit and 64-bit length headers', () => {
  const small = wsLib.encodeFrame(0x1, Buffer.from('hi'));
  assert.strictEqual(small[0], 0x81);
  assert.strictEqual(small[1], 2);
  assert.strictEqual(small.subarray(2).toString(), 'hi');

  const mid = wsLib.encodeFrame(0x2, Buffer.alloc(300));
  assert.strictEqual(mid[0], 0x82);
  assert.strictEqual(mid[1], 126);
  assert.strictEqual(mid.readUInt16BE(2), 300);
  assert.strictEqual(mid.length, 4 + 300);

  const big = wsLib.encodeFrame(0x1, Buffer.alloc(70000));
  assert.strictEqual(big[1], 127);
  assert.strictEqual(Number(big.readBigUInt64BE(2)), 70000);
  assert.strictEqual(big.length, 10 + 70000);
});

test('ws: FrameParser decodes masked frames, fragments and rejects unmasked frames', () => {
  const frames = [];
  const parser = new wsLib.FrameParser((fin, opcode, payload, masked, err) => frames.push({ fin, opcode, payload, masked, err }));
  const masked = wsLib.encodeFrame(0x1, Buffer.from('سلام'), { mask: true });
  assert.strictEqual(masked[1] & 0x80, 0x80);
  parser.push(masked);
  assert.strictEqual(frames.length, 1);
  assert.strictEqual(frames[0].payload.toString('utf8'), 'سلام');

  // fragmented text message: "hel" + "lo" (the parser reports raw frames; WsConnection reassembles)
  const part1 = wsLib.encodeFrame(0x1, Buffer.from('hel'), { mask: true, fin: false });
  const part2 = wsLib.encodeFrame(0x0, Buffer.from('lo'), { mask: true, fin: true });
  // split bytes across chunk boundaries to exercise buffering
  parser.push(part1.subarray(0, 3));
  parser.push(Buffer.concat([part1.subarray(3), part2.subarray(0, 2)]));
  parser.push(part2.subarray(2));
  assert.strictEqual(frames.length, 3);
  assert.strictEqual(frames[1].opcode, 0x1);
  assert.strictEqual(frames[1].fin, false);
  assert.strictEqual(frames[2].opcode, 0x0);
  assert.strictEqual(frames[2].fin, true);
  assert.strictEqual(frames[2].payload.toString('utf8'), 'lo');

  // unmasked client frame is flagged masked=false; WsConnection rejects it (see next test)
  const unmasked = wsLib.encodeFrame(0x1, Buffer.from('x'));
  parser.push(unmasked);
  assert.strictEqual(frames.length, 4);
  assert.strictEqual(frames[3].masked, false);
  assert.strictEqual(frames[3].payload.toString(), 'x');

  // WsConnection closes when a client sends an unmasked frame
  const { EventEmitter } = require('node:events');
  class Sock extends EventEmitter {
    constructor() { super(); this.writableLength = 0; this.destroyed = false; }
    setNoDelay() {}
    write() { return true; }
    end() {}
    destroy() {}
  }
  const conn = new wsLib.WsConnection(new Sock());
  let got = 0;
  conn.on('message', () => got++);
  conn.parser.push(unmasked);
  assert.strictEqual(got, 0, 'unmasked frames must not be delivered');
  assert.strictEqual(conn.closed, true);
});

test('ws: WsConnection reassembles fragmented messages, answers pings and closes cleanly', () => {
  const { EventEmitter } = require('node:events');
  class FakeSocket extends EventEmitter {
    constructor() { super(); this.chunks = []; this.destroyed = false; this.writableLength = 0; }
    setNoDelay() {}
    write(buf) { this.chunks.push(Buffer.from(buf)); return true; }
    end() {}
    destroy() { this.destroyed = true; }
  }
  const sock = new FakeSocket();
  const conn = new wsLib.WsConnection(sock);
  const messages = [];
  let closes = 0;
  conn.on('message', (data, isBinary) => messages.push({ data, isBinary }));
  conn.on('close', () => { closes++; });

  // "سلام" split into two fragments that arrive byte-by-byte across the boundary
  const text = Buffer.from('سلام', 'utf8');
  const f1 = wsLib.encodeFrame(0x1, text.subarray(0, 3), { mask: true, fin: false });
  const f2 = wsLib.encodeFrame(0x0, text.subarray(3), { mask: true, fin: true });
  conn.parser.push(Buffer.concat([f1, f2]));
  assert.strictEqual(messages.length, 1);
  assert.strictEqual(messages[0].data, 'سلام');
  assert.strictEqual(messages[0].isBinary, false);

  // binary message
  conn.parser.push(wsLib.encodeFrame(0x2, Buffer.from([1, 2, 3]), { mask: true }));
  assert.strictEqual(messages.length, 2);
  assert.strictEqual(messages[1].isBinary, true);
  assert.deepStrictEqual([...messages[1].data], [1, 2, 3]);

  // ping -> pong frame with the same payload
  sock.chunks.length = 0;
  conn.parser.push(wsLib.encodeFrame(0x9, Buffer.from('p'), { mask: true }));
  assert.strictEqual(sock.chunks.length, 1);
  assert.strictEqual(sock.chunks[0][0], 0x8a); // FIN + pong
  assert.strictEqual(sock.chunks[0].subarray(2).toString(), 'p');

  // sendText produces an unmasked text frame
  sock.chunks.length = 0;
  assert.strictEqual(conn.sendText('ok'), true);
  assert.strictEqual(sock.chunks[0][0], 0x81);
  assert.strictEqual(sock.chunks[0].subarray(2).toString(), 'ok');

  // close frame from the client closes the connection once
  conn.parser.push(wsLib.encodeFrame(0x8, Buffer.from([0x03, 0xe8]), { mask: true }));
  assert.strictEqual(conn.closed, true);
  assert.strictEqual(closes, 1);

  // after close, further frames are ignored
  conn.parser.push(wsLib.encodeFrame(0x1, Buffer.from('late'), { mask: true }));
  assert.strictEqual(messages.length, 2);
});

test('ws: FrameParser enforces the payload limit', () => {
  const frames = [];
  const parser = new wsLib.FrameParser((fin, opcode, payload, masked, err) => frames.push({ err }), 32);
  const fakeHeader = Buffer.alloc(10);
  fakeHeader[0] = 0x81; fakeHeader[1] = 127; fakeHeader.writeBigUInt64BE(BigInt(1000), 2);
  parser.push(fakeHeader);
  assert.strictEqual(parser.failed, true);
  assert.ok(frames[0].err);
});

// ------------------------------------------------------------------ config

test('live: sanitizeKey strips whitespace/quotes and rejects junk', () => {
  assert.strictEqual(live.sanitizeKey('  "AQ.abc1234567890abcdef"  \n'), 'AQ.abc1234567890abcdef');
  assert.strictEqual(live.sanitizeKey('FIRSTLINE-1234567890abcdef\nsecond line'), 'FIRSTLINE-1234567890abcdef');
  assert.strictEqual(live.sanitizeKey('short'), '');
  assert.strictEqual(live.sanitizeKey('has space inside 1234567890'), '');
  assert.strictEqual(live.sanitizeKey(null), '');
});

test('live: normalizeModel / normalizeVoice', () => {
  assert.strictEqual(live.normalizeModel(''), live.DEFAULT_MODEL);
  assert.strictEqual(live.normalizeModel('gemini-3.1-flash-live-preview'), 'models/gemini-3.1-flash-live-preview');
  assert.strictEqual(live.normalizeModel('models/gemini-4-live'), 'models/gemini-4-live');
  assert.strictEqual(live.normalizeModel('bad model!'), live.DEFAULT_MODEL);
  assert.strictEqual(live.normalizeVoice('kore'), 'Kore');
  assert.strictEqual(live.normalizeVoice('nope'), live.DEFAULT_VOICE);
});

test('live: loadConfig prefers env, then ~/.jarvis/gemini.key, then app dir', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-live-'));
  const home = path.join(tmp, 'home');
  const app = path.join(tmp, 'app');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(app, { recursive: true });

  // nothing anywhere
  let cfg = live.loadConfig({ env: {}, homeDir: home, appDir: app });
  assert.strictEqual(cfg.key, '');
  assert.strictEqual(cfg.hasKey, false);
  assert.strictEqual(cfg.model, live.DEFAULT_MODEL);
  assert.strictEqual(cfg.voice, live.DEFAULT_VOICE);

  // app dir key
  fs.writeFileSync(path.join(app, 'gemini.key'), 'APPKEY-1234567890abcdef\n');
  cfg = live.loadConfig({ env: {}, homeDir: home, appDir: app });
  assert.strictEqual(cfg.source, 'app-file');
  assert.strictEqual(cfg.key, 'APPKEY-1234567890abcdef');

  // user key wins over app key
  fs.writeFileSync(path.join(home, 'gemini.key'), 'USERKEY-1234567890abcdef\n');
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ model: 'gemini-4-live', voice: 'kore' }));
  cfg = live.loadConfig({ env: {}, homeDir: home, appDir: app });
  assert.strictEqual(cfg.source, 'user-file');
  assert.strictEqual(cfg.key, 'USERKEY-1234567890abcdef');
  assert.strictEqual(cfg.model, 'models/gemini-4-live');
  assert.strictEqual(cfg.voice, 'Kore');

  // env wins over everything
  cfg = live.loadConfig({ env: { GEMINI_API_KEY: 'ENVKEY-1234567890abcdef' }, homeDir: home, appDir: app });
  assert.strictEqual(cfg.source, 'env');
  assert.strictEqual(cfg.key, 'ENVKEY-1234567890abcdef');

  // broken config.json is ignored
  fs.writeFileSync(path.join(home, 'config.json'), '{not json');
  cfg = live.loadConfig({ env: {}, homeDir: home, appDir: app });
  assert.strictEqual(cfg.model, live.DEFAULT_MODEL);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('live: buildSetup requests Persian audio, manual VAD, transcriptions and run_command', () => {
  const setup = live.buildSetup({ model: 'models/gemini-3.8-live', voice: 'Puck' });
  assert.strictEqual(setup.model, 'models/gemini-3.8-live');
  assert.deepStrictEqual(setup.generationConfig.responseModalities, ['AUDIO']);
  assert.strictEqual(setup.generationConfig.speechConfig.languageCode, 'fa-IR');
  assert.strictEqual(setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Puck');
  assert.strictEqual(setup.realtimeInputConfig.automaticActivityDetection.disabled, true);
  assert.deepStrictEqual(setup.inputAudioTranscription, {});
  assert.deepStrictEqual(setup.outputAudioTranscription, {});
  const decl = setup.tools[0].functionDeclarations[0];
  assert.strictEqual(decl.name, 'run_command');
  assert.deepStrictEqual(decl.parameters.required, ['command']);
  const prompt = setup.systemInstruction.parts[0].text;
  assert.match(prompt, /جارویس/);
  assert.match(prompt, /run_command/);
  assert.match(prompt, /فقط یک دستور/);
});

test('live: classifyError maps quota/auth/model errors', () => {
  assert.strictEqual(live.classifyError({ code: 429, status: 'RESOURCE_EXHAUSTED' }), 'quota');
  assert.strictEqual(live.classifyError({ code: 403, status: 'PERMISSION_DENIED' }), 'auth');
  assert.strictEqual(live.classifyError({ message: 'API key not valid' }), 'auth');
  assert.strictEqual(live.classifyError({ code: 404, status: 'NOT_FOUND' }), 'model');
  assert.strictEqual(live.classifyError({ code: 500, status: 'INTERNAL' }), 'api');
});

// ------------------------------------------------------------------ bridge

function makeBridge(opts) {
  opts = opts || {};
  const events = [];
  const calls = [];
  const config = { key: 'TESTKEY-1234567890abcdef', model: 'models/gemini-3.8-live', voice: 'Puck' };
  const bridge = live.createBridge({
    config: config,
    execute: async (cmd) => {
      calls.push(cmd);
      return opts.execute ? opts.execute(cmd) : { ok: true, reply: 'انجام شد: ' + cmd, plan: 'time' };
    },
    send: (e) => events.push(e),
    onClose: () => { events.push({ type: 'local-close' }); },
    WebSocketImpl: FakeWS
  });
  return { bridge, events, calls, config };
}

test('bridge: opens the Live socket with the key, sends setup and relays audio/turnComplete', async () => {
  const { bridge, events, config } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  assert.match(ws.url, /^wss:\/\/generativelanguage\.googleapis\.com\/ws\/google\.ai\.generativelanguage\.v1beta\.GenerativeService\.BidiGenerateContent\?key=TESTKEY-1234567890abcdef$/);

  ws.emit('open');
  assert.strictEqual(ws.sent.length, 1);
  assert.strictEqual(ws.sent[0].setup.model, config.model);

  ws.push({ setupComplete: {} });
  await flush();
  assert.deepStrictEqual(events[0], { type: 'ready', model: config.model, voice: config.voice });

  // binary upstream messages also arrive as JSON text
  ws.pushRaw(Buffer.from(JSON.stringify({ serverContent: { inputTranscription: { text: 'جارویس' } } })));
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] } } });
  ws.push({ serverContent: { outputTranscription: { text: 'بله؟' }, turnComplete: true } });
  await flush();

  assert.ok(events.some((e) => e.type === 'userText' && e.text === 'جارویس'));
  assert.ok(events.some((e) => e.type === 'audio' && e.data === 'QUJD' && /24000/.test(e.mime)));
  assert.ok(events.some((e) => e.type === 'assistantText' && e.text === 'بله؟'));
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1);
});

test('bridge: tool call runs the real executor locally and returns the result', async () => {
  const { bridge, events, calls } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  ws.push({ serverContent: { inputTranscription: { text: 'جارویس ساعت چنده' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'ساعت چنده' }, id: 'call_1' }] } });
  ws.push({ serverContent: { turnComplete: true } }); // arrives with/right after the tool call
  await flush(40);

  assert.deepStrictEqual(calls, ['ساعت چنده']);
  assert.ok(events.some((e) => e.type === 'tool' && e.phase === 'start' && e.command === 'ساعت چنده'));
  assert.ok(events.some((e) => e.type === 'tool' && e.phase === 'done' && e.ok === true && e.reply === 'انجام شد: ساعت چنده'));
  const resp = ws.sent.find((m) => m.toolResponse);
  assert.ok(resp, 'toolResponse was sent upstream');
  assert.strictEqual(resp.toolResponse.functionResponses[0].id, 'call_1');
  assert.strictEqual(resp.toolResponse.functionResponses[0].name, 'run_command');
  assert.strictEqual(resp.toolResponse.functionResponses[0].response.result, 'انجام شد: ساعت چنده');
  // the turnComplete of the tool-calling turn must not be reported as the end of the answer
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 0);

  // a late turnComplete before any model output is still suppressed
  ws.push({ serverContent: { turnComplete: true } });
  await flush();
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 0);

  // the real answer: audio + turnComplete
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush();
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1);
});

test('bridge: sequential tool calls in one turn each get a response', async () => {
  const { bridge, events, calls } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  ws.push({ serverContent: { inputTranscription: { text: 'جارویس' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'ساعت چنده' }, id: 'a' }] } });
  await flush(30);
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'صدا رو کم کن' }, id: 'b' }] } });
  await flush(30);
  ws.push({ serverContent: { turnComplete: true } });
  ws.push({ serverContent: { outputTranscription: { text: 'باشه' }, turnComplete: true } });
  await flush();

  assert.deepStrictEqual(calls, ['ساعت چنده', 'صدا رو کم کن']);
  const responses = ws.sent.filter((m) => m.toolResponse).map((m) => m.toolResponse.functionResponses[0].id);
  assert.deepStrictEqual(responses, ['a', 'b']);
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1);
});

test('bridge: unknown function names are answered without execution', async () => {
  const { bridge, calls } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();
  ws.push({ serverContent: { inputTranscription: { text: 'جارویس' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'rm_rf', args: {}, id: 'x' }] } });
  await flush(30);
  assert.deepStrictEqual(calls, []);
  const resp = ws.sent.find((m) => m.toolResponse);
  assert.ok(/تعریف نشده/.test(resp.toolResponse.functionResponses[0].response.result));
});

test('bridge: client audio/activity/text messages are forwarded with the right shape', async () => {
  const { bridge } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');

  // before setupComplete every realtime message is dropped
  bridge.handleClient(JSON.stringify({ type: 'audio', data: 'QUJD' }));
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  bridge.handleClient(JSON.stringify({ type: 'text', text: 'سلام' }));
  assert.strictEqual(ws.sent.length, 1); // only setup

  ws.push({ setupComplete: {} });
  await flush();

  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  bridge.handleClient(JSON.stringify({ type: 'audio', data: 'QUJD' }));
  bridge.handleClient(JSON.stringify({ type: 'activityEnd' }));
  bridge.handleClient(JSON.stringify({ type: 'text', text: '  ساعت چنده  ' }));
  // junk is ignored
  bridge.handleClient('not json');
  bridge.handleClient(JSON.stringify({ type: 'audio', data: '<script>' }));
  bridge.handleClient(JSON.stringify({ type: 'audio', data: 12345 }));
  bridge.handleClient(JSON.stringify({ type: 'nope' }));

  const afterSetup = ws.sent.slice(1);
  assert.deepStrictEqual(afterSetup[0], { realtimeInput: { activityStart: {} } });
  assert.deepStrictEqual(afterSetup[1], { realtimeInput: { audio: { data: 'QUJD', mimeType: 'audio/pcm;rate=16000' } } });
  assert.deepStrictEqual(afterSetup[2], { realtimeInput: { activityEnd: {} } });
  assert.deepStrictEqual(afterSetup[3], { clientContent: { turns: [{ role: 'user', parts: [{ text: 'ساعت چنده' }] }], turnComplete: true } });
  assert.strictEqual(afterSetup.length, 4);
});

test('bridge: upstream errors are classified and the local socket is closed', async () => {
  const { bridge, events } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();
  ws.push({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota exceeded for TESTKEY-1234567890abcdef' } });
  await flush();
  const err = events.find((e) => e.type === 'error');
  assert.ok(err);
  assert.strictEqual(err.code, 'quota');
  assert.ok(!JSON.stringify(events).includes('TESTKEY-1234567890abcdef'), 'the key must never leak to the browser');
  ws.emit('close', { code: 1011, reason: '' });
  await flush();
  assert.ok(events.some((e) => e.type === 'local-close'));
});

test('bridge: closing before setupComplete without an error is reported as a network error', async () => {
  const { bridge, events } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.emit('close', { code: 1006, reason: '' });
  await flush();
  const err = events.find((e) => e.type === 'error');
  assert.ok(err);
  assert.strictEqual(err.code, 'network');
  assert.ok(events.some((e) => e.type === 'local-close'));
});

test('bridge: a clean close after ready is reported as closed (so the UI can reconnect)', async () => {
  const { bridge, events } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();
  ws.push({ goAway: { timeLeft: '5s' } });
  await flush();
  assert.ok(events.some((e) => e.type === 'reconnecting'));
  ws.emit('close', { code: 1000, reason: 'done' });
  await flush();
  assert.ok(events.some((e) => e.type === 'closed' && e.code === 1000));
  assert.ok(!events.some((e) => e.type === 'error'));
});

test('bridge: missing key or missing WebSocket fails cleanly', async () => {
  const events = [];
  const b1 = live.createBridge({ config: { key: '', model: 'models/gemini-3.8-live' }, send: (e) => events.push(e), WebSocketImpl: FakeWS });
  b1.start();
  assert.strictEqual(events.find((e) => e.type === 'error').code, 'no-key');

  const events2 = [];
  const b2 = live.createBridge({ config: { key: 'TESTKEY-1234567890abcdef', model: 'models/gemini-3.8-live' }, send: (e) => events2.push(e), WebSocketImpl: null });
  // simulate an old Node where global WebSocket is missing
  const saved = global.WebSocket;
  try {
    global.WebSocket = undefined;
    b2.start();
  } finally {
    global.WebSocket = saved;
  }
  assert.strictEqual(events2.find((e) => e.type === 'error').code, 'no-websocket');
});

test('bridge: execute() exceptions and empty commands are handled', async () => {
  const { bridge, events } = makeBridge({ execute: async () => { throw new Error('boom'); } });
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();
  ws.push({ serverContent: { inputTranscription: { text: 'جارویس کروم رو باز کن' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'کروم رو باز کن' }, id: 'e1' }] } });
  await flush(40);
  const done = events.find((e) => e.type === 'tool' && e.phase === 'done');
  assert.ok(done && done.ok === false);
  const resp = ws.sent.find((m) => m.toolResponse);
  assert.ok(resp.toolResponse.functionResponses[0].response.result.length > 0);
});

// ------------------------------------------------------------------ wake-word gate

test('wake: wakeAddressed recognises Persian and Latin spellings', () => {
  for (const t of ['جارویس', 'جارویس، ساعت چنده؟', 'Jarvis open chrome', 'Jorvis ساعت چند', 'hey جارویس', 'چارویس', 'jarvis', 'JARVIS',
    'جارویس', 'جرویس', 'جاروس', 'جاریس', 'جویس', 'چرویس', 'جاربيس', 'جرويس', 'جر ويس', 'Jorvi', 'Jorvi ساعت چند؟', 'Jarwis', 'Jarvez', 'Jervis', 'Garvis', 'Charvis', 'JAR VIS']) {
    assert.strictEqual(live.wakeAddressed(t), true, 'expected addressed: ' + t);
  }
  for (const t of ['امروز هوا خیلی خوبه، نه؟', 'ساعت چنده', '', null, undefined, 'open the window', 'جرس', 'جاری', 'چرا', 'جواد', 'give me the file', 'jar', 'java']) {
    assert.strictEqual(live.wakeAddressed(t), false, 'expected ignored: ' + t);
  }
});

test('wake: extra call phrases (سلام، jj.iq، دستیار، wake up) and stop phrases', () => {
  const wake = ['سلام', 'سلام خوبی', 'سلام چطوری', 'سلام، ساعت چنده؟', 'salam', 'هی سلام', 'الو سلام', 'دستیار', 'دستیار ساعت چنده', 'دست یار', 'dast yar',
    'wake up', 'Wake up Jarvis', 'ویک آپ', 'ویکاپ', 'jj.iq', 'jj iq', 'j j . i q', 'JJ.IQ', 'g g iq', 'جی جی آی کیو', 'جی جی دات آی کیو'];
  for (const t of wake) assert.strictEqual(live.wakeAddressed(t), true, 'expected addressed: ' + t);
  const notWake = ['سلامت باشی', 'سلامتی', 'اوضاع خوبه', 'دستت درد نکنه', 'دستیارم', 'jj', 'iq'];
  for (const t of notWake) assert.strictEqual(live.wakeAddressed(t), false, 'expected ignored: ' + t);

  const stops = ['تمام', 'تموم', 'تمامه', 'تمومه', 'خاموش', 'خاموش شو', 'پایان', 'حرف نزن', 'حرف نزن دیگه', 'خدافظ', 'خداحافظ', 'خفه شو', 'بخواب', 'برو بخواب', 'sleep', 'goodbye', 'bye',
    'تمومه دیگه', 'تمام لطفا', 'جارویس تمام', 'هی تمام', 'خب تمومه', 'خدافظ جارویس', 'jarvis bye', 'سلام تمام', 'wake up bye'];
  for (const t of stops) assert.strictEqual(live.isStopPhrase(t), true, 'expected stop: ' + t);
  // commands that merely contain one of these words are NOT stop phrases
  const notStops = ['خاموش کن', 'کامپیوتر رو خاموش کن', 'صدا رو خاموش کن', 'برو تو حالت خواب', 'حالت خواب', 'خواب', 'تموم شد؟', 'سلام خوبی', 'ساعت چنده', 'تمامش کن', 'بخوابون', 'sleep mode', 'کروم رو ببند', 'پایان بازی'];
  for (const t of notStops) assert.strictEqual(live.isStopPhrase(t), false, 'expected not a stop: ' + t);
});

test('wake: speech without the name is ignored: no audio, no text, no execution, but turn closes', async () => {
  const { bridge, events, calls } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  ws.push({ serverContent: { inputTranscription: { text: 'امروز هوا خیلی خوبه، نه؟' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'صدا رو کم کن' }, id: 'g1' }] } });
  ws.push({ serverContent: { outputTranscription: { text: 'آره واقعاً' }, turnComplete: true } });
  await flush(700);

  assert.deepStrictEqual(calls, [], 'no tool may run without the wake word');
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 0);
  assert.strictEqual(events.filter((e) => e.type === 'assistantText').length, 0);
  assert.ok(events.some((e) => e.type === 'userText' && e.text === 'امروز هوا خیلی خوبه، نه؟'), 'heard text is still shown');
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1, 'the turn must still be closed for the UI');
  const resp = ws.sent.find((m) => m.toolResponse);
  assert.ok(resp, 'a silent refusal is sent instead of the tool result');
  assert.strictEqual(resp.toolResponse.functionResponses[0].id, 'g1');

  // the next, addressed turn still works
  events.length = 0;
  ws.push({ serverContent: { inputTranscription: { text: 'جارویس ساعت چنده' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'ساعت چنده' }, id: 'g2' }] } });
  await flush(60);
  assert.deepStrictEqual(calls, ['ساعت چنده']);
});

test('wake: a tool call that arrives before the transcript waits briefly and then runs when addressed', async () => {
  const { bridge, events, calls } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  ws.push({ serverContent: { inputTranscription: { text: 'جار' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'ساعت چنده' }, id: 'h1' }] } });
  await flush(30);
  assert.deepStrictEqual(calls, [], 'held until the decision');
  // the rest of the name arrives as the next transcription fragment
  ws.push({ serverContent: { inputTranscription: { text: 'ویس ساعت چنده' } } });
  await flush(60);
  assert.deepStrictEqual(calls, ['ساعت چنده']);
  assert.ok(events.some((e) => e.type === 'tool' && e.phase === 'done'));
});

test('wake: typed text is always treated as addressed', async () => {
  const { bridge, calls } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  bridge.handleClient(JSON.stringify({ type: 'text', text: 'ساعت چنده' }));
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'ساعت چنده' }, id: 't1' }] } });
  await flush(60);
  assert.deepStrictEqual(calls, ['ساعت چنده']);
});

// ------------------------------------------------------------------ agent tools + free chat

function makeAgentBridge() {
  const events = [];
  const calls = [];
  const toolCalls = [];
  const config = { key: 'TESTKEY-1234567890abcdef', model: 'models/gemini-3.8-live', voice: 'Puck' };
  const bridge = live.createBridge({
    config: config,
    execute: async (cmd) => { calls.push(cmd); return { ok: true, reply: 'انجام شد: ' + cmd, plan: 'time' }; },
    runTool: async (name, args) => { toolCalls.push({ name: name, args: args }); return { ok: true, reply: name + ' ok', plan: 'agent' }; },
    send: (e) => events.push(e),
    onClose: () => { events.push({ type: 'local-close' }); },
    WebSocketImpl: FakeWS
  });
  return { bridge, events, calls, toolCalls };
}

test('live: buildSetup exposes the agent tools after run_command', () => {
  const setup = live.buildSetup({ model: 'models/gemini-3.8-live', voice: 'Puck' });
  const decls = setup.tools[0].functionDeclarations;
  assert.deepStrictEqual(decls.map((d) => d.name), ['run_command', 'run_powershell', 'type_text', 'press_keys', 'web_fetch']);
  for (const n of ['run_powershell', 'type_text', 'press_keys', 'web_fetch']) {
    const d = decls.find((x) => x.name === n);
    assert.ok(d && d.parameters && d.parameters.type === 'OBJECT' && d.parameters.required.length === 1, n + ' needs one required argument');
    assert.strictEqual(d.parameters.properties[d.parameters.required[0]].type, 'STRING');
  }
  assert.match(live.SYSTEM_PROMPT, /ایجنت/);
  assert.match(live.SYSTEM_PROMPT, /run_powershell/);
  assert.match(live.SYSTEM_PROMPT, /type_text/);
  assert.match(live.SYSTEM_PROMPT, /press_keys/);
  assert.match(live.SYSTEM_PROMPT, /web_fetch/);
  assert.match(live.SYSTEM_PROMPT, /خطرناک/);
});

test('bridge: agent tools go to runTool while run_command keeps using execute', async () => {
  const { bridge, events, calls, toolCalls } = makeAgentBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  ws.push({ serverContent: { inputTranscription: { text: 'جارویس پوشهٔ دانلود رو باز کن' } } });
  ws.push({ toolCall: { functionCalls: [
    { name: 'run_powershell', args: { command: 'Start-Process explorer $env:USERPROFILE\\Downloads' }, id: 'p1' },
    { name: 'web_fetch', args: { url: 'https://example.com' }, id: 'w1' }
  ] } });
  await flush(40);

  assert.deepStrictEqual(calls, []);
  assert.deepStrictEqual(toolCalls.map((c) => c.name), ['run_powershell', 'web_fetch']);
  assert.strictEqual(toolCalls[0].args.command, 'Start-Process explorer $env:USERPROFILE\\Downloads');
  const resp = ws.sent.find((m) => m.toolResponse);
  assert.deepStrictEqual(resp.toolResponse.functionResponses.map((r) => [r.id, r.name, r.response.result]), [
    ['p1', 'run_powershell', 'run_powershell ok'],
    ['w1', 'web_fetch', 'web_fetch ok']
  ]);
  assert.ok(events.some((e) => e.type === 'tool' && e.phase === 'start' && e.tool === 'run_powershell' && /Start-Process/.test(e.command)));
  assert.ok(events.some((e) => e.type === 'tool' && e.phase === 'done' && e.tool === 'web_fetch' && e.plan === 'agent'));

  // finish the answer turn, then run_command must still be routed to the classic engine
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush();
  ws.push({ serverContent: { inputTranscription: { text: 'جارویس ساعت چنده' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'ساعت چنده' }, id: 'c1' }] } });
  await flush(40);
  assert.deepStrictEqual(calls, ['ساعت چنده']);
  assert.strictEqual(toolCalls.length, 2);
});

test('bridge: long agent output reaches the model in full but is clipped in the UI event', async () => {
  const events = [];
  const long = 'خروجی-'.repeat(500);
  const bridge = live.createBridge({
    config: { key: 'TESTKEY-1234567890abcdef', model: 'models/gemini-3.8-live', voice: 'Puck' },
    execute: async () => ({ ok: true, reply: 'x', plan: 'time' }),
    runTool: async () => ({ ok: true, reply: long, plan: 'agent:powershell' }),
    send: (e) => events.push(e),
    WebSocketImpl: FakeWS
  });
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();
  ws.push({ serverContent: { inputTranscription: { text: 'جارویس لیست فایل‌ها رو بگیر' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_powershell', args: { command: 'Get-ChildItem' }, id: 'l1' }] } });
  await flush(40);
  const resp = ws.sent.find((m) => m.toolResponse);
  assert.strictEqual(resp.toolResponse.functionResponses[0].response.result, long);
  const done = events.find((e) => e.type === 'tool' && e.phase === 'done');
  assert.strictEqual(done.reply.length, 600);
  assert.strictEqual(done.plan, 'agent:powershell');
});

test('bridge: unknown function names stay refused even when runTool is available', async () => {
  const { bridge, toolCalls } = makeAgentBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();
  ws.push({ serverContent: { inputTranscription: { text: 'جارویس' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'rm_rf', args: {}, id: 'x' }] } });
  await flush(30);
  assert.deepStrictEqual(toolCalls, []);
  const resp = ws.sent.find((m) => m.toolResponse);
  assert.ok(/تعریف نشده/.test(resp.toolResponse.functionResponses[0].response.result));
});

test('free mode: speech without the wake word is answered and tools run until free mode is turned off', async () => {
  const { bridge, events, toolCalls } = makeAgentBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  bridge.handleClient(JSON.stringify({ type: 'freeMode', on: true }));
  const note = ws.sent[ws.sent.length - 1];
  assert.ok(note.clientContent, 'the model is told about the mode switch');
  assert.match(note.clientContent.turns[0].parts[0].text, /گفتگوی آزاد/);
  assert.strictEqual(note.clientContent.turnComplete, false, 'the note must not trigger a spoken reply');

  // no «جارویس» in this turn at all
  ws.push({ serverContent: { inputTranscription: { text: 'امروز هوا خیلی خوبه، نه؟' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_powershell', args: { command: 'Get-Date' }, id: 'fm1' }] } });
  await flush(40);
  assert.deepStrictEqual(toolCalls.map((c) => c.name), ['run_powershell']);
  assert.strictEqual(toolCalls[0].args.command, 'Get-Date');
  const resp = ws.sent.find((m) => m.toolResponse);
  assert.strictEqual(resp.toolResponse.functionResponses[0].id, 'fm1');

  // the spoken answer that follows the tool result
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, outputTranscription: { text: 'آره' }, turnComplete: true } });
  await flush(60);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 1);
  assert.ok(events.some((e) => e.type === 'assistantText' && e.text === 'آره'));
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1);

  // switch free mode off: the wake gate must be back
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'freeMode', on: false }));
  const note2 = ws.sent[ws.sent.length - 1];
  assert.ok(note2.clientContent);
  assert.match(note2.clientContent.turns[0].parts[0].text, /خاموش/);
  ws.push({ serverContent: { inputTranscription: { text: 'امروز هوا خیلی خوبه، نه؟' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_powershell', args: { command: 'Get-Date' }, id: 'fm2' }] } });
  ws.push({ serverContent: { outputTranscription: { text: 'آره' }, turnComplete: true } });
  await flush(700);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 0, 'audio is suppressed again');
  assert.strictEqual(toolCalls.length, 1, 'no tool runs without the wake word after free mode is off');
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1, 'the ignored turn still closes');
});

test('free mode: a tool call that arrives before the transcript runs once the decision timer passes', async () => {
  const { bridge, events, toolCalls } = makeAgentBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();
  bridge.handleClient(JSON.stringify({ type: 'freeMode', on: true }));
  ws.push({ toolCall: { functionCalls: [{ name: 'press_keys', args: { keys: 'win+d' }, id: 'k1' }] } });
  await flush(30);
  assert.deepStrictEqual(toolCalls, [], 'held until the wake-hold timer decides');
  await flush(520);
  assert.deepStrictEqual(toolCalls.map((c) => c.name), ['press_keys']);
  assert.ok(events.some((e) => e.type === 'tool' && e.phase === 'start' && e.command === 'کلید: win+d'));
});

test('typed text: a mic activityStart right after a typed message does not swallow its reply', async () => {
  const { bridge, events, calls } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  bridge.handleClient(JSON.stringify({ type: 'text', text: 'ساعت چنده؟' }));
  // microphone activity is detected while the model is still answering the typed message
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'ساعت چنده' }, id: 'ty1' }] } });
  ws.push({ serverContent: { inputTranscription: { text: 'صدای پس‌زمینه' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(80);
  assert.deepStrictEqual(calls, ['ساعت چنده']);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 1);
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1);
});

test('typed text: the grace window is short and does not open the mic gate for later speech', async () => {
  const events = [];
  const calls = [];
  const bridge = live.createBridge({
    config: { key: 'TESTKEY-1234567890abcdef', model: 'models/gemini-3.8-live', voice: 'Puck' },
    execute: async (cmd) => { calls.push(cmd); return { ok: true, reply: 'ok', plan: 'time' }; },
    send: (e) => events.push(e),
    wakeHoldMs: 40,
    typedGraceMs: 60,
    WebSocketImpl: FakeWS
  });
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  bridge.handleClient(JSON.stringify({ type: 'text', text: 'ساعت چنده؟' }));
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(30);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 1, 'the typed message itself is answered');

  // let the grace window pass, then a spoken turn without the name must be ignored again
  await flush(120);
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'امروز هوا خیلی خوبه، نه؟' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(150);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 0);
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1);
});

// ------------------------------------------------------------------ Persian speech: pauses, late transcripts

test('conversation: a wake phrase opens the session, follow-up turns need no wake word, and a stop phrase closes it', async () => {
  const { bridge, events, calls } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  // first segment: only the name (Persian speech often splits «جارویس» from the request)
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'Jorvi' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(80);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 1, 'the name alone is addressed');
  assert.ok(events.some((e) => e.type === 'session' && e.open === true), 'the session opens');

  // the user pauses; a new mic segment without the name is still answered
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'ساعت چنده' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(80);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 1, 'the request after the name is answered');
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1);

  // a tool call in a follow-up segment runs too
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'صدا رو کم کن' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'صدا رو کم کن' }, id: 'wc1' }] } });
  await flush(60);
  assert.deepStrictEqual(calls, ['صدا رو کم کن']);

  // «تمام» ends the conversation (the goodbye itself is still answered)
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'تمام' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(60);
  assert.ok(events.some((e) => e.type === 'session' && e.open === false), 'the stop phrase closes the session');

  // after that, speech without the name is ignored again
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'امروز هوا خیلی خوبه، نه؟' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(700);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 0, 'the closed session ignores plain speech again');
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1);
});

test('conversation: stop phrases are ignored when closed, and a stop phrase also turns off free chat', async () => {
  const { bridge, events, calls } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  // nothing is open yet: a stop phrase alone must not be answered and must not emit any session event
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'تمام' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(700);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 0, 'a stop phrase with no open conversation is ignored');
  assert.strictEqual(events.filter((e) => e.type === 'session').length, 0, 'no session event is emitted');
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1, 'the turn still closes');
  assert.deepStrictEqual(calls, []);

  // a regular turn in this state is ignored too
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'امروز هوا چطوره' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(700);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 0);

  // free chat on: every turn is addressed; a stop phrase ends it and turns free chat off
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'freeMode', on: true }));
  assert.ok(events.some((e) => e.type === 'freeMode' && e.on === true));
  ws.push({ serverContent: { inputTranscription: { text: 'امروز هوا چطوره' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(60);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 1, 'free chat answers without the wake word');

  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'خدافظ' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(60);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 1, 'the goodbye itself is still spoken');
  assert.ok(events.some((e) => e.type === 'freeMode' && e.on === false), 'the stop phrase turns free chat off');

  // now free chat is off and no session is open: plain speech is ignored again
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'امروز هوا چطوره' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(700);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 0, 'speech without the name is ignored once free chat and the session are closed');
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1);
});

test('conversation: «سلام» opens the session with no name, and a typed stop phrase closes it', async () => {
  const { bridge, events, calls } = makeBridge();
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  // «سلام» now calls JARVIS and opens the conversation
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'سلام' } } });
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(60);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 1, '«سلام» is answered');
  assert.ok(events.some((e) => e.type === 'session' && e.open === true), '«سلام» opens the session');

  // a tool call in the next segment runs without any wake word
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'activityStart' }));
  ws.push({ serverContent: { inputTranscription: { text: 'صدا رو کم کن' } } });
  ws.push({ toolCall: { functionCalls: [{ name: 'run_command', args: { command: 'صدا رو کم کن' }, id: 's1' }] } });
  await flush(60);
  assert.deepStrictEqual(calls, ['صدا رو کم کن']);

  // a typed stop phrase ends the conversation
  events.length = 0;
  bridge.handleClient(JSON.stringify({ type: 'text', text: 'تمام' }));
  assert.ok(ws.sent.some((m) => m.clientContent && m.clientContent.turns[0].parts[0].text === 'تمام'), 'the typed message is forwarded');
  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(60);
  assert.ok(events.some((e) => e.type === 'session' && e.open === false), 'the typed stop phrase closes the session');
});

test('wake hold: model audio waits while no transcript exists yet, then a late «جارویس» lets it through', async () => {
  const events = [];
  const bridge = live.createBridge({
    config: { key: 'TESTKEY-1234567890abcdef', model: 'models/gemini-3.8-live', voice: 'Puck' },
    execute: async () => ({ ok: true, reply: 'ok', plan: 'time' }),
    send: (e) => events.push(e),
    wakeHoldMs: 40,
    wakeHoldNoTextMs: 500,
    WebSocketImpl: FakeWS
  });
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] } } });
  ws.push({ serverContent: { turnComplete: true } });
  await flush(130); // past the normal hold, still inside the no-transcript wait
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 0, 'still held: no transcript yet');

  ws.push({ serverContent: { inputTranscription: { text: 'Jorvis ساعت چنده' } } });
  await flush(30);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 1);
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1);
});

test('wake hold: when no transcript ever arrives the turn is dropped after the extra wait', async () => {
  const events = [];
  const bridge = live.createBridge({
    config: { key: 'TESTKEY-1234567890abcdef', model: 'models/gemini-3.8-live', voice: 'Puck' },
    execute: async () => ({ ok: true, reply: 'ok', plan: 'time' }),
    send: (e) => events.push(e),
    wakeHoldMs: 40,
    wakeHoldNoTextMs: 180,
    WebSocketImpl: FakeWS
  });
  bridge.start();
  const ws = FakeWS.last;
  ws.emit('open');
  ws.push({ setupComplete: {} });
  await flush();

  ws.push({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await flush(100);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 0, 'held before the transcript');
  await flush(260);
  assert.strictEqual(events.filter((e) => e.type === 'audio').length, 0, 'dropped: never addressed');
  assert.strictEqual(events.filter((e) => e.type === 'turnComplete').length, 1, 'the turn still closes');
});
