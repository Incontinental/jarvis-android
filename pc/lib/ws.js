'use strict';
/**
 * JARVIS PC — minimal RFC 6455 WebSocket server (no dependencies).
 * Only what /live needs: one text/binary stream per connection, ping/pong, close.
 */
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 1 << 20; // 1 MB per message

function acceptKey(key) {
  return crypto.createHash('sha1').update(String(key) + GUID).digest('base64');
}

/** Encode one frame. opts: { mask:boolean, fin:boolean } */
function encodeFrame(opcode, payload, opts) {
  opts = opts || {};
  payload = payload == null ? Buffer.alloc(0) : (Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8'));
  const len = payload.length;
  let head;
  if (len < 126) {
    head = Buffer.alloc(2);
    head[1] = len;
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  head[0] = (opts.fin === false ? 0 : 0x80) | (opcode & 0x0f);
  if (!opts.mask) return Buffer.concat([head, payload]);
  head[1] |= 0x80;
  const mask = crypto.randomBytes(4);
  const body = Buffer.alloc(len);
  for (let i = 0; i < len; i++) body[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([head, mask, body]);
}

/** Incremental parser for client -> server frames. */
class FrameParser {
  constructor(onFrame, maxPayload) {
    this.onFrame = onFrame;
    this.maxPayload = maxPayload || MAX_PAYLOAD;
    this.buf = Buffer.alloc(0);
    this.fragOpcode = 0;
    this.frags = [];
    this.fragSize = 0;
    this.failed = false;
  }

  push(chunk) {
    if (this.failed || !chunk || !chunk.length) return;
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(this.maxPayload)) { this.fail('too-large'); return; }
        len = Number(big);
        off = 10;
      }
      if (len > this.maxPayload) { this.fail('too-large'); return; }
      let maskKey = null;
      if (masked) {
        if (b.length < off + 4) return;
        maskKey = b.subarray(off, off + 4);
        off += 4;
      }
      if (b.length < off + len) return;
      const payload = Buffer.allocUnsafe(len);
      b.copy(payload, 0, off, off + len);
      if (maskKey) for (let i = 0; i < len; i++) payload[i] ^= maskKey[i & 3];
      this.buf = b.subarray(off + len);
      if (this.failed) return;
      this.onFrame(fin, opcode, payload, masked);
    }
  }

  /** RFC 6455: frames from a client must be masked. */
  fail(reason) {
    if (this.failed) return;
    this.failed = true;
    this.onFrame(false, -1, Buffer.alloc(0), false, reason);
  }
}

class WsConnection extends EventEmitter {
  constructor(socket, opts) {
    super();
    this.socket = socket;
    this.maxPayload = (opts && opts.maxPayload) || MAX_PAYLOAD;
    this.closed = false;
    this.isAlive = true;
    this.parser = new FrameParser((fin, opcode, payload, masked, err) => this.onFrame(fin, opcode, payload, masked, err), this.maxPayload);
    socket.setNoDelay(true);
    socket.on('data', (chunk) => { this.isAlive = true; this.parser.push(chunk); });
    socket.on('close', () => this.onSocketClose());
    socket.on('error', () => { this.closed = true; try { socket.destroy(); } catch (e) {} });
    socket.on('end', () => { try { socket.end(); } catch (e) {} });
  }

  onFrame(fin, opcode, payload, masked, err) {
    if (this.closed) return;
    if (err) { this.close(1009, 'message too big'); return; }
    if (opcode === -1) return;
    if (!masked) { this.close(1002, 'client frames must be masked'); return; }
    if (opcode === 0x8) { // close
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
      this.close(code >= 1000 && code < 5000 ? code : 1000, '', true);
      return;
    }
    if (opcode === 0x9) { // ping
      this.write(encodeFrame(0xA, payload));
      return;
    }
    if (opcode === 0xA) { this.isAlive = true; return; } // pong
    if (opcode === 0x1 || opcode === 0x2) {
      if (this.fragOpcode) { this.close(1002, 'unexpected data frame'); return; }
      if (fin) { this.emit('message', opcode === 0x2 ? payload : payload.toString('utf8'), opcode === 0x2); return; }
      this.fragOpcode = opcode;
      this.frags = [payload];
      this.fragSize = payload.length;
      return;
    }
    if (opcode === 0x0) { // continuation
      if (!this.fragOpcode) { this.close(1002, 'unexpected continuation'); return; }
      this.fragSize += payload.length;
      if (this.fragSize > this.maxPayload) { this.close(1009, 'message too big'); return; }
      this.frags.push(payload);
      if (!fin) return;
      const all = Buffer.concat(this.frags);
      const op = this.fragOpcode;
      this.fragOpcode = 0;
      this.frags = [];
      this.fragSize = 0;
      this.emit('message', op === 0x2 ? all : all.toString('utf8'), op === 0x2);
      return;
    }
    this.close(1002, 'unknown opcode');
  }

  write(buf) {
    if (this.closed || this.socket.destroyed) return false;
    if (this.socket.writableLength > 8 * 1024 * 1024) { this.close(1008, 'slow client'); return false; }
    try { this.socket.write(buf); return true; } catch (e) { this.close(1006, ''); return false; }
  }

  sendText(str) { return this.write(encodeFrame(0x1, Buffer.from(String(str), 'utf8'))); }
  sendBinary(buf) { return this.write(encodeFrame(0x2, buf)); }
  ping() { return this.write(encodeFrame(0x9, Buffer.alloc(0))); }

  close(code, reason, echo) {
    if (this.closed) return;
    this.closed = true;
    const why = Buffer.from(String(reason || '').slice(0, 100), 'utf8');
    const payload = Buffer.alloc(2 + why.length);
    payload.writeUInt16BE(code || 1000, 0);
    why.copy(payload, 2);
    try { this.socket.write(encodeFrame(0x8, payload)); } catch (e) {}
    try { this.socket.end(); } catch (e) {}
    // give the kernel a moment to flush the close frame, then make sure it is gone
    const t = setTimeout(() => { try { this.socket.destroy(); } catch (e) {} }, 500);
    if (t.unref) t.unref();
    this.onSocketClose();
  }

  terminate() {
    this.closed = true;
    try { this.socket.destroy(); } catch (e) {}
    this.onSocketClose();
  }

  onSocketClose() {
    if (this.emittedClose) return;
    this.emittedClose = true;
    this.closed = true;
    this.emit('close');
  }
}

/** Complete the HTTP upgrade handshake and return a WsConnection. */
function accept(req, socket, head, opts) {
  const key = req.headers['sec-websocket-key'];
  const res = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    'Sec-WebSocket-Accept: ' + acceptKey(key)
  ];
  socket.write(res.join('\r\n') + '\r\n\r\n');
  const conn = new WsConnection(socket, opts);
  if (head && head.length) conn.parser.push(head);
  return conn;
}

module.exports = { accept, acceptKey, encodeFrame, FrameParser, WsConnection, MAX_PAYLOAD };
