// Un WhatsApp de mentira con una cuenta (+34600000001) y una amiga, Ana (+34600000002), para
// probar la librería o un programa que la use. Los contactos son tests/signal_peer.ts, compilado
// en $BUILD. El programa es un objeto con `line(tipo, condición, ms)`: ver whatsapp.test.mjs.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { FakeServer, N, child, check, hmac, keyPair, pb, sign, unpb } from "./fake.mjs";

export const build = process.env.BUILD ?? new URL("../build", import.meta.url).pathname;
export const hex = b => Buffer.from(b).toString("hex"), unhex = t => Buffer.from(t, "hex");
export const u = (n, size) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
export const wait = ms => new Promise(done => setTimeout(done, ms));
export async function until(what, get, ms = 8000) { for (const end = Date.now() + ms; Date.now() < end; await wait(10)) { const v = get(); if (v) return v; } throw Error("no ha pasado: " + what); }
export const pad = b => { const n = 1 + Math.floor(Math.random() * 15); return Buffer.concat([b, Buffer.alloc(n, n)]); };
const unpad = b => { const n = b.at(-1); assert.ok(n > 0 && n < 17); assert.ok(b.subarray(-n).every(x => x === n)); return b.subarray(0, -n); };

/** Un dispositivo de otra persona, con su sesión con el nuestro. */
export class Peer {
  constructor(jid) { this.jid = jid; this.queue = []; this.once = true; this.process = spawn(join(build, "signal_peer")); createInterface({ input: this.process.stdout }).on("line", line => this.queue.shift()(line)); }
  ask(...parts) { return new Promise(done => { this.queue.push(done); this.process.stdin.write(parts.join(" ").trim() + "\n"); }); }
  async bundle() {
    const [identity, signed, signature, once] = (await this.ask("keys")).split(" ").map(unhex);
    const out = [N("registration", {}, u(1234, 4)), N("type", {}, Buffer.from([5])), N("identity", {}, identity), N("skey", {}, [N("id", {}, u(7, 3)), N("value", {}, signed), N("signature", {}, signature)])];
    if (this.once) { this.once = false; out.push(N("key", {}, [N("id", {}, u(9, 3)), N("value", {}, once)])); }
    return out;
  }
  async read(enc) { const r = await this.ask(enc.attrs.type, hex(enc.content)); assert.match(r, /^ok /, r); return unpb(unpad(unhex(r.slice(3)))); }
  async enc(message) { const [type, data] = (await this.ask("encrypt", hex(pad(message)))).split(" "); return N("enc", { v: "2", type }, unhex(data)); }
  stop() { this.process.kill(); }
}

export const me = "34600000001:12@s.whatsapp.net", lid = "555:12@lid", ana = "34600000002@s.whatsapp.net", anaLid = "999@lid";
export const code = ref => "https://wa.me/settings/linked_devices#" + ref;

/** El servidor con lo que sabe de cada cuenta. Los nodos que nadie espera quedan en `seen`. */
export async function world() {
  const server = new FakeServer(); await server.start();
  const w = { server, seen: [], keys: new Map(), logins: [], uploads: 0, connection: undefined, folder: join(mkdtempSync(join(tmpdir(), "whatsapp-")), "cuenta"), errors: [],
    peers: [new Peer("999@lid"), new Peer("999:3@lid"), new Peer("555@lid")], ackError: undefined, offline: [] };
  w.peer = jid => w.peers.find(p => p.jid === jid);
  w.next = (what, test) => until(what, () => { const i = w.seen.findIndex(test); return i < 0 ? undefined : w.seen.splice(i, 1)[0]; });
  server.on("login", (payload, c) => { w.connection = c; w.logins.push(payload); w.onLogin(payload, c); });
  server.on("node", (n, c) => Promise.resolve(w.answer(n, c)).catch(e => { w.errors.push(e); }));
  w.onLogin = (payload, c) => {
    if (payload[19]) { c.send(N("iq", { from: "s.whatsapp.net", type: "set", id: "par1", xmlns: "md" }, [N("pair-device", {}, ["2@uno/+", "2@dos"].map(r => N("ref", {}, Buffer.from(r))))])); return; }
    assert.equal(payload[1], 34600000001); assert.equal(payload[18], 12);
    c.send(N("success", { t: String(Math.floor(Date.now() / 1000)), lid }));
    if (w.offline.length) c.send(N("ib", { from: "s.whatsapp.net" }, [N("offline_preview", { count: String(w.offline.length) })]));
  };
  w.answer = async (n, c) => {
    const result = content => c.send(N("iq", { from: "s.whatsapp.net", type: "result", id: n.attrs.id }, content), { pieces: 3 });
    if (n.tag === "ib" && child(n, "offline_batch")) { for (const one of w.offline.splice(0, Number(child(n, "offline_batch").attrs.count))) c.send(one); return; }
    if (n.tag !== "iq" || n.attrs.type === "result" || n.attrs.type === "error") { w.seen.push(n); return; }
    if (n.attrs.xmlns === "encrypt" && child(n, "count")) return result([N("count", { value: String(w.keys.size) })]);
    if (n.attrs.xmlns === "encrypt" && n.attrs.type === "set") {
      w.uploads++; w.identity = child(n, "identity").content; w.signed = child(n, "skey");
      assert.ok(check(w.identity, Buffer.concat([Buffer.from([5]), child(w.signed, "value").content]), child(w.signed, "signature").content), "firma de la clave firmada");
      for (const k of child(n, "list").content) w.keys.set(child(k, "id").content.readUIntBE(0, 3), child(k, "value").content);
      return result();
    }
    if (n.attrs.xmlns === "encrypt") { const users = []; for (const user of child(n, "key").content) users.push(N("user", { jid: user.attrs.jid }, w.peer(user.attrs.jid) ? await w.peer(user.attrs.jid).bundle() : [N("error", { code: "404" })])); w.bundles = (w.bundles ?? 0) + users.length; return result([N("list", {}, users)]); }
    if (n.attrs.xmlns === "usync") {
      w.usyncs = (w.usyncs ?? 0) + 1;
      const known = { [ana]: [anaLid, [0, 3]], [anaLid]: [anaLid, [0, 3]], "555@lid": ["555@lid", [0, 12]], "34600000001@s.whatsapp.net": ["555@lid", [0, 12]] };
      return result([N("usync", { sid: child(n, "usync").attrs.sid }, [N("result"), N("list", {}, child(n, "usync", "list").content.map(user => { const k = known[user.attrs.jid];
        return N("user", { jid: user.attrs.jid }, k ? [N("devices", {}, [N("device-list", {}, k[1].map(id => N("device", { id: String(id), "key-index": "1" })))]), N("lid", { val: k[0] })] : [N("devices", {}, [N("device-list", {}, [])])]); }))])]);
    }
    if (n.attrs.xmlns === "privacy") { w.seen.push(n); return result(); }
    return result();
  };
  w.stop = () => { server.stop(); for (const p of w.peers) p.stop(); };
  return w;
}

export async function link(w, bot, { wrongSecret = false, name = "Prueba" } = {}) {
  const [, qr] = await bot.line("qr");
  assert.ok(qr.startsWith(code("2@uno/+,")), qr);
  const [, noise, identity, adv, client] = qr.split("#")[1].split(",");
  const login = w.logins.at(-1)[19] && unpb(w.logins.at(-1)[19]);
  assert.equal(w.connection.noise.toString("base64"), noise);
  assert.equal(login[3].toString("base64"), identity); assert.equal(client, "9");
  assert.ok(check(login[3], Buffer.concat([Buffer.from([5]), login[5]]), login[6]));
  assert.equal(unpb(login[8])[1].toString(), name);
  const account = keyPair(), details = pb([1, 77], [2, 1766390000], [3, 4]);
  const signed = pb([1, details], [2, account.pub], [3, sign(account.secret, Buffer.concat([Buffer.from([6, 0]), details, login[3]]))]);
  const secret = wrongSecret ? randomBytes(32) : Buffer.from(adv, "base64");
  w.connection.send(N("iq", { from: "s.whatsapp.net", type: "set", id: "par2", t: "1766390000" }, [N("pair-success", {}, [N("device-identity", {}, pb([1, signed], [2, hmac(secret, signed)])), N("device", { jid: me, lid }), N("platform", { name: "android" })])]));
  const answer = await w.next("respuesta a la vinculación", n => n.attrs.id === "par2");
  if (wrongSecret) { assert.equal(answer.attrs.type, "error"); return; }
  const mine = unpb(child(answer, "pair-device-sign", "device-identity").content);
  assert.equal(child(answer, "pair-device-sign", "device-identity").attrs["key-index"], "4");
  assert.equal(mine[2], undefined, "la clave de la cuenta no se manda");
  assert.ok(check(login[3], Buffer.concat([Buffer.from([6, 1]), details, login[3], account.pub]), mine[4]), "firma del dispositivo");
  w.account = account;
  assert.equal((await bot.line("paired"))[1], "34600000001@s.whatsapp.net");
  w.connection.send(N("stream:error", { code: "515" })); w.connection.close();
  assert.equal((await bot.line("connected", undefined, 60000))[1], "34600000001@s.whatsapp.net");
  assert.equal(w.logins.at(-1)[19], undefined);
}

/** Comprueba un envío del cliente: que lo pueda leer cada dispositivo. Devuelve el nodo. */
export async function delivered(w, text, { ack = true } = {}) {
  const n = await w.next("mensaje " + text, x => x.tag === "message");
  assert.equal(n.attrs.to, anaLid); assert.equal(n.attrs.peer_recipient_pn, ana);
  const to = child(n, "participants").content;
  assert.deepEqual(to.map(t => t.attrs.jid).sort(), ["555@lid", "999:3@lid", "999@lid"]);
  for (const one of to) {
    const m = await w.peer(one.attrs.jid).read(one.content[0]);
    if (one.attrs.jid === "555@lid") { const sent = unpb(m[31]); assert.equal(sent[1].toString(), anaLid); w.lastRead = unpb(sent[2]); assert.equal((w.lastRead[1] ?? unpb(w.lastRead[6] ?? w.lastRead[46])[1 + !!w.lastRead[46]]).toString(), text); }
    else w.lastRead = m;
  }
  if (to.some(t => t.content[0].attrs.type === "pkmsg")) { const id = unpb(child(n, "device-identity").content); assert.deepEqual(Buffer.from(id[2]), Buffer.from(w.account.pub)); }
  if (ack) w.connection.send(N("ack", { class: "message", id: n.attrs.id, from: n.attrs.to, t: "1766390001", error: w.ackError }));
  return n;
}
/** El contacto abre sesión con las claves que ha subido el cliente. */
export async function openFrom(w, peer) {
  const [id, key] = [...w.keys][0]; w.keys.delete(id);
  assert.equal(await peer.ask("open", hex(w.identity), child(w.signed, "id").content.readUIntBE(0, 3), hex(child(w.signed, "value").content), hex(child(w.signed, "signature").content), id, hex(key)), "ok");
}
export const receiptFor = (w, id, type) => w.next(`acuse ${type} de ${id}`, n => n.tag === "receipt" && n.attrs.id === id && n.attrs.type === type);
