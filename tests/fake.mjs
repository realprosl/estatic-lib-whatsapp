// Un WhatsApp de mentira: el servidor (WebSocket, Noise y formato binario) y el móvil que vincula.
// Escrito aparte de la librería, con la criptografía de Node, para que un error no esté en los dos lados.
import { createHash, createHmac, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, hkdfSync, randomBytes, verify as nodeVerify } from "node:crypto";
import { createServer } from "node:http";
import { deflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";

// --- X25519 y XEdDSA ---
const P = 2n ** 255n - 19n, L = 2n ** 252n + 27742317777372353535851937790883648493n;
const mod = (a, m = P) => ((a % m) + m) % m;
const pow = (b, e) => { let r = 1n; for (b = mod(b); e > 0n; e >>= 1n, b = b * b % P) if (e & 1n) r = r * b % P; return r; };
const inv = a => pow(a, P - 2n);
const D = mod(-121665n * inv(121666n));
const B = [15112221349535400772501151409588531511454012693041857206046113283949847762202n, 46316835694926478169428394003475163141307993866256225615783033603165251855960n];
const add = ([x1, y1], [x2, y2]) => { const k = D * x1 % P * x2 % P * y1 % P * y2 % P; return [mod((x1 * y2 + x2 * y1) * inv(1n + k)), mod((y1 * y2 + x1 * x2) * inv(mod(1n - k)))]; };
const times = (n, q = B) => { let r = [0n, 1n]; for (; n > 0n; n >>= 1n, q = add(q, q)) if (n & 1n) r = add(r, q); return r; };
const le = b => BigInt("0x" + Buffer.from(b).reverse().toString("hex"));
const toLe = n => Buffer.from(n.toString(16).padStart(64, "0"), "hex").reverse();
const pack = ([x, y]) => { const b = toLe(y); b[31] |= Number(x & 1n) << 7; return b; };
const sha512 = (...parts) => createHash("sha512").update(Buffer.concat(parts)).digest();
export const sha256 = data => createHash("sha256").update(data).digest();
const privateKey = raw => createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), raw]), format: "der", type: "pkcs8" });
const publicKey = raw => createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b656e032100", "hex"), raw]), format: "der", type: "spki" });
export function keyPair() { const secret = randomBytes(32); return { secret, pub: createPublicKey(privateKey(secret)).export({ format: "der", type: "spki" }).subarray(-32) }; }
const dh = (secret, pub) => diffieHellman({ privateKey: privateKey(secret), publicKey: publicKey(pub) });
export function sign(secret, data) {
  const k = Buffer.from(secret); k[0] &= 248; k[31] = (k[31] & 127) | 64;
  const a = le(k), A = pack(times(a)), r = mod(le(sha512(Buffer.from([254]), Buffer.alloc(31, 255), k, data, randomBytes(64))), L), R = pack(times(r));
  const s = toLe(mod(r + mod(le(sha512(R, A, data)), L) * a, L)); s[31] |= A[31] & 128;
  return Buffer.concat([R, s]);
}
export function check(pub, data, signature) {
  const u = le(pub), ed = toLe(mod((u - 1n) * inv(u + 1n))), plain = Buffer.from(signature);
  ed[31] |= plain[63] & 128; plain[63] &= 127;
  return nodeVerify(null, data, createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), ed]), format: "der", type: "spki" }), plain);
}

// --- Protobuf ---
const varint = n => { const out = []; let v = BigInt(n); while (v > 127n) { out.push(Number(v & 127n) | 128); v >>= 7n; } out.push(Number(v)); return Buffer.from(out); };
/** pb([campo, valor]...): los números van como enteros, lo demás como bytes. */
export const pb = (...fields) => Buffer.concat(fields.map(([f, v]) => typeof v === "number" ? Buffer.concat([varint(f * 8), varint(v)]) : Buffer.concat([varint(f * 8 + 2), varint(Buffer.from(v).length), Buffer.from(v)])));
export function unpb(data) {
  const out = {}; let at = 0;
  const read = () => { let v = 0n, s = 0n, b; do { b = data[at++]; v |= BigInt(b & 127) << s; s += 7n; } while (b & 128); return Number(v); };
  while (at < data.length) { const tag = read(), f = tag >> 3; if ((tag & 7) === 0) out[f] = read(); else if ((tag & 7) === 2) { const n = read(); out[f] = data.subarray(at, at + n); at += n; } else throw Error("tipo " + (tag & 7)); }
  return out;
}

// --- Formato binario ---
const tables = [...readFileSync(new URL("../src/tokens.ts", import.meta.url), "utf8").matchAll(/string\[\] = (\[[^;]*\]);/g)].map(m => JSON.parse(m[1]));
const [single, double] = tables;
export const N = (tag, attrs = {}, content) => ({ tag, attrs, content });
const domains = { "s.whatsapp.net": 0, lid: 1 };
function text(v) {
  if (single.includes(v)) return Buffer.from([single.indexOf(v) + 1]);
  if (double.includes(v)) { const i = double.indexOf(v); return Buffer.from([236 + (i >> 8), i & 255]); }
  if (/^[0-9.-]{1,127}$/.test(v)) { const c = [...v].map(x => "0123456789-.".indexOf(x)); const odd = c.length & 1; if (odd) c.push(15); return Buffer.from([255, c.length / 2 | (odd ? 128 : 0), ...Array.from({ length: c.length / 2 }, (_, i) => c[2 * i] << 4 | c[2 * i + 1])]); }
  return bytes(Buffer.from(v));
}
function bytes(b) { return b.length < 256 ? Buffer.concat([Buffer.from([252, b.length]), b]) : Buffer.concat([Buffer.from([253, b.length >> 16, b.length >> 8 & 255, b.length & 255]), b]); }
function value(v) {
  const m = /^([^@:]*)(?::(\d+))?@(s\.whatsapp\.net|lid|g\.us|broadcast)$/.exec(v);
  if (!m) return text(v);
  if (m[2]) return Buffer.concat([Buffer.from([247, domains[m[3]], Number(m[2])]), text(m[1])]);
  return Buffer.concat([Buffer.from([250]), m[1] ? text(m[1]) : Buffer.from([0]), text(m[3])]);
}
const list = n => n < 256 ? Buffer.from([248, n]) : Buffer.from([249, n >> 8, n & 255]);
export function encodeNode(n) {
  const attrs = Object.entries(n.attrs).filter(([, v]) => v !== undefined);
  const out = [list(1 + attrs.length * 2 + (n.content === undefined ? 0 : 1)), text(n.tag), ...attrs.flatMap(([k, v]) => [text(k), value(String(v))])];
  if (Array.isArray(n.content)) out.push(list(n.content.length), ...n.content.map(encodeNode)); else if (n.content !== undefined) out.push(bytes(Buffer.from(n.content)));
  return Buffer.concat(out);
}
export function decodeNode(data) {
  let at = 1; if (data[0] !== 0) throw Error("opciones " + data[0]);
  const u = n => { let v = 0; while (n--) v = v * 256 + data[at++]; return v; };
  const take = n => { if (at + n > data.length) throw Error("cortado"); return data.subarray(at, at += n); };
  const packed = abc => { const h = u(1); let s = ""; for (const b of take(h & 127)) s += (abc[b >> 4] ?? "") + (abc[b & 15] ?? ""); return h & 128 && abc.length === 16 ? s.slice(0, -1) : s; };
  const size = t => t === 0 ? 0 : t === 248 ? u(1) : t === 249 ? u(2) : (() => { throw Error("lista " + t); })();
  const str = () => { const t = u(1);
    if (t === 0) return ""; if (t <= single.length) return single[t - 1]; if (t >= 236 && t <= 239) return double[(t - 236) * 256 + u(1)];
    if (t === 255) return packed("0123456789-.:"); if (t === 251) return packed("0123456789ABCDEF");
    if (t === 250) { const a = str(), b = str(); return a ? a + "@" + b : b; }
    if (t === 247) { const d = u(1), dev = u(1), a = str(); return a + (dev ? ":" + dev : "") + "@" + ["s.whatsapp.net", "lid"][d]; }
    return raw(t).toString(); };
  const raw = t => take(t === 252 ? u(1) : t === 253 ? u(3) : t === 254 ? u(4) : (() => { throw Error("token " + t); })());
  const node = () => { const n = size(u(1)), tag = str(), attrs = {}; for (let i = 0; i < (n - 1) >> 1; i++) { const k = str(); attrs[k] = str(); }
    if (n % 2) return { tag, attrs }; const t = data[at];
    if (t === 0 || t === 248 || t === 249) { at++; return { tag, attrs, content: Array.from({ length: size(t) }, node) }; } at++; return { tag, attrs, content: raw(t) }; };
  const out = node(); if (at !== data.length) throw Error("sobran bytes"); return out;
}
export const child = (n, ...path) => path.reduce((x, tag) => Array.isArray(x?.content) ? x.content.find(c => c.tag === tag) : undefined, n);

// --- Servidor ---
const iv = n => { const b = Buffer.alloc(12); b.writeUInt32BE(n, 8); return b; };
const seal = (key, n, data, aad = "") => { const c = createCipheriv("aes-256-gcm", key, iv(n)); c.setAAD(Buffer.from(aad)); return Buffer.concat([c.update(data), c.final(), c.getAuthTag()]); };
const open = (key, n, data, aad = "") => { const c = createDecipheriv("aes-256-gcm", key, iv(n)); c.setAAD(Buffer.from(aad)); c.setAuthTag(data.subarray(-16)); return Buffer.concat([c.update(data.subarray(0, -16)), c.final()]); };
const hkdf = (secret, salt) => { const k = Buffer.from(hkdfSync("sha256", secret, salt, "", 64)); return [k.subarray(0, 32), k.subarray(32)]; };

/** Emite "login" (ClientPayload, conexión) y "node" (nodo, conexión). */
export class FakeServer extends EventEmitter {
  root = keyPair(); middle = keyPair(); key = keyPair(); connections = []; badCertificate = false;
  certificate() {
    const now = Math.floor(Date.now() / 1000), dates = [[4, now - 1000], [5, now + 1000]];
    const middle = pb([1, 7], [2, 0], [3, this.middle.pub], ...dates), leaf = pb([1, 9], [2, 7], [3, this.key.pub], ...dates);
    const signer = this.badCertificate ? keyPair() : this.root;
    return pb([1, pb([1, leaf], [2, sign(this.middle.secret, leaf)])], [2, pb([1, middle], [2, sign(signer.secret, middle)])]);
  }
  async start() {
    this.http = createServer();
    this.http.on("upgrade", (request, socket) => this.upgrade(request, socket));
    await new Promise(done => this.http.listen(0, "127.0.0.1", done));
    this.url = `ws://127.0.0.1:${this.http.address().port}/ws/chat`;
  }
  stop() { for (const c of this.connections) c.socket.destroy(); this.http.close(); }
  upgrade(request, socket) {
    if (request.headers.origin !== "https://web.whatsapp.com") { socket.end("HTTP/1.1 403 No\r\n\r\n"); return; }
    socket.on("error", () => {});
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + createHash("sha1").update(request.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64") + "\r\n\r\n");
    const c = new Connection(this, socket); this.connections.push(c);
  }
}
class Connection {
  constructor(server, socket) {
    this.server = server; this.socket = socket; this.input = Buffer.alloc(0); this.frames = Buffer.alloc(0); this.stage = 0; this.out = 0; this.in = 0;
    socket.on("data", chunk => { this.input = Buffer.concat([this.input, chunk]); this.websocket(); });
  }
  websocket() {
    while (this.input.length >= 2) {
      let size = this.input[1] & 127, at = 2;
      if (size === 126) { if (this.input.length < 4) return; size = this.input.readUInt16BE(2); at = 4; } else if (size === 127) { if (this.input.length < 10) return; size = Number(this.input.readBigUInt64BE(2)); at = 10; }
      if (this.input.length < at + 4 + size) return;
      const mask = this.input.subarray(at, at + 4), data = Buffer.from(this.input.subarray(at + 4, at + 4 + size)).map((b, i) => b ^ mask[i & 3]), op = this.input[0] & 15;
      this.input = this.input.subarray(at + 4 + size);
      if (op === 2) { this.frames = Buffer.concat([this.frames, data]); this.read(); }
    }
  }
  read() {
    if (this.stage === 0) { if (this.frames.length < 4) return; if (this.frames.subarray(0, 4).toString("latin1") !== "WA\x06\x03") throw Error("saludo"); this.frames = this.frames.subarray(4); this.stage = 1; }
    while (this.frames.length >= 3) {
      const size = this.frames.readUIntBE(0, 3); if (this.frames.length < 3 + size) return;
      const data = this.frames.subarray(3, 3 + size); this.frames = this.frames.subarray(3 + size); this.frame(data);
    }
  }
  /** `pieces`: en cuántos mensajes de WebSocket se parte. */
  raw(data, pieces = 1) {
    const all = Buffer.concat([Buffer.from([data.length >> 16, data.length >> 8 & 255, data.length & 255]), data]), step = Math.ceil(all.length / pieces);
    for (let i = 0; i < all.length; i += step) { const p = all.subarray(i, i + step), h = p.length < 126 ? Buffer.from([130, p.length]) : p.length < 65536 ? Buffer.from([130, 126, p.length >> 8, p.length & 255]) : Buffer.concat([Buffer.from([130, 127, 0, 0, 0, 0]), Buffer.from([p.length >>> 24, p.length >> 16 & 255, p.length >> 8 & 255, p.length & 255])]); this.socket.write(Buffer.concat([h, p])); }
  }
  mix(data) { this.hash = sha256(Buffer.concat([this.hash, data])); }
  key(secret, pub) { [this.salt, this.k] = hkdf(dh(secret, pub), this.salt); this.n = 0; }
  frame(data) {
    if (this.stage === 1) {
      const hello = unpb(unpb(data)[2]), mine = this.mine = keyPair(), name = Buffer.from("Noise_XX_25519_AESGCM_SHA256\0\0\0\0");
      this.salt = name; this.hash = sha256(Buffer.concat([name, Buffer.from("WA\x06\x03")])); this.mix(hello[1]); this.mix(mine.pub);
      this.key(mine.secret, hello[1]); const known = seal(this.k, 0, this.server.key.pub, this.hash); this.mix(known);
      this.key(this.server.key.secret, hello[1]); const cert = seal(this.k, 0, this.server.certificate(), this.hash); this.mix(cert); this.n = 1;
      this.raw(pb([3, pb([1, mine.pub], [2, known], [3, cert])])); this.stage = 2;
    } else if (this.stage === 2) {
      const finish = unpb(unpb(data)[4]);
      this.noise = open(this.k, this.n, finish[1], this.hash); this.mix(finish[1]); this.key(this.mine.secret, this.noise);
      const payload = open(this.k, 0, finish[2], this.hash);
      [this.readKey, this.writeKey] = hkdf(Buffer.alloc(0), this.salt); this.stage = 3;
      this.server.emit("login", unpb(payload), this);
    } else { const node = decodeNode(open(this.readKey, this.in++, data)); this.server.emit("node", node, this); }
  }
  send(node, { zip = false, pieces = 1 } = {}) { const b = encodeNode(node); this.raw(seal(this.writeKey, this.out++, zip ? Buffer.concat([Buffer.from([2]), deflateSync(b)]) : Buffer.concat([Buffer.from([0]), b])), pieces); }
  close() { this.socket.destroy(); }
}
export const hmac = (key, ...parts) => createHmac("sha256", key).update(Buffer.concat(parts)).digest();
