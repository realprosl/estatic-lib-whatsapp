// La librería entera contra un WhatsApp de mentira (fake.mjs): vincular, enviar, recibir y los
// fallos. Los contactos son tests/signal_peer.ts. Lo lanza test.sh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { FakeServer, N, child, check, hmac, keyPair, pb, sign, unpb } from "./fake.mjs";

const build = process.env.BUILD ?? new URL("../build", import.meta.url).pathname;
const hex = b => Buffer.from(b).toString("hex"), unhex = t => Buffer.from(t, "hex");
const u = (n, size) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
const wait = ms => new Promise(done => setTimeout(done, ms));
async function until(what, get, ms = 8000) { for (const end = Date.now() + ms; Date.now() < end; await wait(10)) { const v = get(); if (v) return v; } throw Error("no ha pasado: " + what); }
const pad = b => { const n = 1 + Math.floor(Math.random() * 15); return Buffer.concat([b, Buffer.alloc(n, n)]); };
const unpad = b => { const n = b.at(-1); assert.ok(n > 0 && n < 17); assert.ok(b.subarray(-n).every(x => x === n)); return b.subarray(0, -n); };

/** Un dispositivo de otra persona, con su sesión con el nuestro. */
class Peer {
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

class Bot {
  constructor(server, folder) {
    this.lines = []; this.log = "";
    this.process = spawn(join(build, "bot"), [server.url, hex(server.root.pub), folder]);
    createInterface({ input: this.process.stdout }).on("line", line => this.lines.push(line.split("\t")));
    this.process.stderr.on("data", d => { this.log += d; }); this.done = new Promise(end => this.process.on("exit", end));
  }
  tell(...parts) { this.process.stdin.write(parts.join("\t") + "\n"); }
  /** La siguiente línea de ese tipo que cumpla `test`; la quita. */
  async line(kind, test = () => true, ms) { const l = await until("línea " + kind + "\n" + JSON.stringify(this.lines), () => this.lines.find(x => x[0] === kind && test(x)), ms); this.lines.splice(this.lines.indexOf(l), 1); return l; }
}

const me = "34600000001:12@s.whatsapp.net", lid = "555:12@lid", ana = "34600000002@s.whatsapp.net", anaLid = "999@lid";
const code = ref => "https://wa.me/settings/linked_devices#" + ref;

/** El servidor con lo que sabe de cada cuenta. Los nodos que nadie espera quedan en `seen`. */
async function world() {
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
      const known = { [ana]: [anaLid, [0, 3]], [anaLid]: [anaLid, [0, 3]], "555@lid": ["555@lid", [0, 12]] };
      return result([N("usync", { sid: child(n, "usync").attrs.sid }, [N("result"), N("list", {}, child(n, "usync", "list").content.map(user => { const k = known[user.attrs.jid];
        return N("user", { jid: user.attrs.jid }, k ? [N("devices", {}, [N("device-list", {}, k[1].map(id => N("device", { id: String(id), "key-index": "1" })))]), N("lid", { val: k[0] })] : [N("devices", {}, [N("device-list", {}, [])])]); }))])]);
    }
    if (n.attrs.xmlns === "privacy") { w.seen.push(n); return result(); }
    return result();
  };
  w.stop = () => { server.stop(); for (const p of w.peers) p.stop(); };
  return w;
}

async function link(w, bot, { wrongSecret = false } = {}) {
  const [, qr] = await bot.line("qr");
  assert.ok(qr.startsWith(code("2@uno/+,")), qr);
  const [, noise, identity, adv, client] = qr.split("#")[1].split(",");
  const login = w.logins.at(-1)[19] && unpb(w.logins.at(-1)[19]);
  assert.equal(w.connection.noise.toString("base64"), noise);
  assert.equal(login[3].toString("base64"), identity); assert.equal(client, "9");
  assert.ok(check(login[3], Buffer.concat([Buffer.from([5]), login[5]]), login[6]));
  assert.equal(unpb(login[8])[1].toString(), "Prueba");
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
async function delivered(w, text, { ack = true } = {}) {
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
async function openFrom(w, peer) {
  const [id, key] = [...w.keys][0]; w.keys.delete(id);
  assert.equal(await peer.ask("open", hex(w.identity), child(w.signed, "id").content.readUIntBE(0, 3), hex(child(w.signed, "value").content), hex(child(w.signed, "signature").content), id, hex(key)), "ok");
}
const receiptFor = (w, id, type) => w.next(`acuse ${type} de ${id}`, n => n.tag === "receipt" && n.attrs.id === id && n.attrs.type === type);

test("vincular, enviar, recibir, cortes y desvincular", { timeout: 180000 }, async t => {
  const w = await world(); let bot = new Bot(w.server, w.folder);
  t.after(() => { bot.process.kill(); w.stop(); rmSync(join(w.folder, ".."), { recursive: true, force: true }); });
  try {
    await link(w, bot);
    assert.equal(w.uploads, 1); assert.equal(w.keys.size, 812);
    assert.equal(statSync(w.folder).mode & 0o777, 0o700, "la carpeta de las claves es privada");

    // Enviar: abre sesión con los tres dispositivos; el segundo mensaje no vuelve a preguntar nada.
    bot.tell("send", "+34 600 00 00 02", "hola año 🎉");
    const first = await delivered(w, "hola año 🎉");
    assert.equal((await bot.line("sent"))[1], first.attrs.id);
    await w.next("permiso para escribir", n => n.attrs.xmlns === "privacy" && child(n, "tokens", "token").attrs.jid === anaLid);
    const asked = [w.usyncs, w.bundles];
    bot.tell("send", ana, "segundo"); await delivered(w, "segundo"); await bot.line("sent");
    assert.deepEqual([w.usyncs, w.bundles], asked);

    // Recibir, comprimido y con las dos formas de decir quién es.
    const phone = w.peer("999@lid"), web = w.peer("999:3@lid"), own = w.peer("555@lid");
    w.connection.send(N("message", { from: ana, sender_lid: anaLid, id: "M1", type: "text", t: "1766390002", notify: "Ana" }, [await phone.enc(pb([1, "¿qué tal?\nbien"]))]), { zip: true });
    assert.deepEqual((await bot.line("message")).slice(1), ["M1", ana, ana, "Ana", "1766390002", "text", "¿qué tal?\\nbien", "", ""]);
    await receiptFor(w, "M1", "inactive");
    const quoted = pb([40, pb([1, pb([6, pb([1, "cito"], [17, pb([1, first.attrs.id])])])])]);
    w.connection.send(N("message", { from: "999:3@lid", sender_pn: ana, id: "M2", type: "text", t: "1766390003", notify: "Ana" }, [await web.enc(quoted)]));
    assert.deepEqual((await bot.line("message")).slice(6, 9), ["text", "cito", first.attrs.id]);
    const photo = await phone.enc(pb([3, pb([1, "url"], [3, "una foto"])])), edit = await phone.enc(pb([12, pb([1, pb([3, "M1"])], [2, 14], [14, pb([1, "corregido"])])])), gone = await phone.enc(pb([12, pb([1, pb([3, "M1"])], [2, 0])]));
    // Desordenados: el último llega primero.
    for (const [id, enc] of [["M5", gone], ["M4", edit], ["M3", photo]]) w.connection.send(N("message", { from: anaLid, id, type: "media", t: "1766390004" }, [enc]));
    assert.deepEqual((await bot.line("message", l => l[1] === "M3")).slice(6, 9), ["image", "una foto", ""]);
    assert.deepEqual((await bot.line("message", l => l[1] === "M4")).slice(6), ["text", "corregido", "M1", "editado"]);
    assert.deepEqual((await bot.line("message", l => l[1] === "M5")).slice(6, 9), ["deleted", "", "M1"]);

    // Contestar citando, reaccionar y marcas azules.
    bot.tell("answer", "respuesta"); await delivered(w, "respuesta"); await bot.line("sent");
    const context = unpb(unpb(w.lastRead[6])[17]); assert.equal(context[2].toString(), anaLid);
    bot.tell("react", "👍"); const reaction = await delivered(w, "👍"); assert.equal(reaction.attrs.type, "reaction"); await bot.line("sent");
    bot.tell("read"); const read = await w.next("leído", n => n.tag === "receipt" && n.attrs.type === "read"); assert.equal(read.attrs.to, anaLid); assert.equal(child(read, "list", "item").attrs.id, "OTRO");
    await w.next("escribiendo", n => n.tag === "chatstate" && child(n, "composing"));

    // Lo que escribo desde el móvil, y un mensaje interno del móvil que no hay que enseñar.
    w.connection.send(N("message", { from: "555@lid", recipient: anaLid, id: "Y1", type: "text", t: "1766390005" }, [await own.enc(pb([31, pb([1, anaLid], [2, pb([1, "desde el móvil"])])]))]));
    assert.deepEqual((await bot.line("message")).slice(1, 8), ["Y1", ana, "34600000001@s.whatsapp.net", "yo", "1766390005", "text", "desde el móvil"]);
    await receiptFor(w, "Y1", "sender");
    w.connection.send(N("message", { from: "555@lid", id: "H1", type: "text", category: "peer", t: "1766390006" }, [await own.enc(pb([12, pb([2, 5], [6, pb([1, "historial"])])]))]));
    await receiptFor(w, "H1", "hist_sync"); await receiptFor(w, "H1", "peer_msg");

    // Un acuse, y un repetido: se vuelve a dar por recibido sin enseñarlo dos veces.
    w.connection.send(N("receipt", { from: "999:3@lid", id: first.attrs.id, type: "read", t: "1766390007" }, [N("list", {}, [N("item", { id: "X2" })])]));
    assert.deepEqual((await bot.line("receipt")).slice(1), ["read", first.attrs.id, ana]); assert.equal((await bot.line("receipt"))[2], "X2");
    const twice = N("message", { from: anaLid, id: "D1", type: "text", t: "1766390008" }, [await phone.enc(pb([1, "una vez"]))]);
    w.connection.send(twice); w.connection.send(twice); await bot.line("message", l => l[7] === "una vez"); await receiptFor(w, "D1", "inactive"); await receiptFor(w, "D1", "inactive");
    assert.equal(bot.lines.filter(l => l[0] === "message").length, 0);

    // Un mensaje que no se puede leer: lo pide otra vez y, a la segunda, manda claves para abrir otra sesión.
    const broken = async count => N("message", { from: anaLid, id: "R1", type: "text", t: "1766390009" }, [N("enc", { v: "2", type: "msg", count }, Buffer.concat([Buffer.from([0x33]), randomBytes(60)]))]);
    w.connection.send(await broken()); let retry = await receiptFor(w, "R1", "retry"); assert.equal(child(retry, "retry").attrs.count, "1"); assert.equal(child(retry, "keys"), undefined);
    w.connection.send(await broken("1")); retry = await receiptFor(w, "R1", "retry"); assert.equal(child(retry, "retry").attrs.count, "2");
    const k = child(retry, "keys");
    assert.equal(await phone.ask("open", hex(child(k, "identity").content), child(k, "skey", "id").content.readUIntBE(0, 3), hex(child(k, "skey", "value").content), hex(child(k, "skey", "signature").content), child(k, "key", "id").content.readUIntBE(0, 3), hex(child(k, "key", "value").content)), "ok");
    w.connection.send(N("message", { from: anaLid, id: "R1", type: "text", t: "1766390009" }, [await phone.enc(pb([1, "ahora sí"]))])); await bot.line("message", l => l[7] === "ahora sí");
    // Y al revés: un dispositivo suyo no pudo leer el nuestro.
    bot.tell("send", ana, "se perdió"); const lost = await delivered(w, "se perdió"); await bot.line("sent");
    w.connection.send(N("receipt", { from: "999:3@lid", id: lost.attrs.id, type: "retry", t: "1766390010" }, [N("retry", { count: "2", id: lost.attrs.id, t: "1766390010", v: "1" }), N("registration", {}, u(1234, 4))]));
    const again = await w.next("reenvío", n => n.tag === "message" && n.attrs.id === lost.attrs.id); assert.equal(again.attrs.to, "999:3@lid"); assert.equal(again.attrs.device_fanout, "false");
    assert.equal((await web.read(child(again, "enc")))[1].toString(), "se perdió"); assert.equal(child(again, "enc").attrs.count, "2");

    // Grupos: se dan por recibidos y no molestan.
    w.connection.send(N("message", { from: "123@g.us", participant: anaLid, participant_pn: ana, id: "G1", type: "text", t: "1766390011" }, [N("enc", { v: "2", type: "skmsg" }, randomBytes(50))])); const group = await receiptFor(w, "G1", "inactive"); assert.equal(group.attrs.participant, anaLid);
    // Errores al enviar.
    bot.tell("send", "+34 699 99 99 99", "nadie"); assert.match((await bot.line("notsent"))[1], /no está en WhatsApp/);
    bot.tell("send", "hola", "x"); assert.match((await bot.line("notsent"))[1], /no es un número/);
    bot.tell("send", "1@g.us", "x"); assert.match((await bot.line("notsent"))[1], /grupos/);
    w.ackError = "463"; bot.tell("send", ana, "no"); await delivered(w, "no"); assert.match((await bot.line("notsent"))[1], /463/); w.ackError = undefined;
    // Un token de confianza se adjunta en el siguiente.
    w.connection.send(N("notification", { from: ana, sender_lid: anaLid, type: "privacy_token", id: "N1" }, [N("tokens", {}, [N("token", { type: "trusted_contact", t: String(Math.floor(Date.now() / 1000)) }, Buffer.from("confío"))])])); await w.next("acuse", n => n.tag === "ack" && n.attrs.id === "N1");
    bot.tell("send", ana, "con token"); assert.equal(child(await delivered(w, "con token"), "tctoken").content.toString(), "confío"); await bot.line("sent");
    // Pocas claves: sube más.
    w.connection.send(N("notification", { from: "s.whatsapp.net", type: "encrypt", id: "N2" }, [N("count", { value: "3" })])); await until("más claves", () => w.uploads === 2);

    // Un corte: vuelve solo, y pide lo que llegó mientras tanto.
    w.offline = [N("message", { from: anaLid, id: "O1", type: "text", t: "1766390012", offline: "1" }, [await phone.enc(pb([1, "sin conexión"]))])];
    w.connection.close(); await bot.line("disconnected"); await bot.line("connected"); await bot.line("message", l => l[7] === "sin conexión");
    // Un servidor que no es WhatsApp no pasa de la puerta.
    w.server.badCertificate = true; const logins = w.logins.length; w.connection.close(); await bot.line("disconnected"); assert.match((await bot.line("disconnected"))[1], /no es de WhatsApp/); assert.equal(w.logins.length, logins);
    w.server.badCertificate = false; await bot.line("connected", undefined, 20000);

    // Cerrar y volver a abrir: sigue vinculado y las sesiones valen.
    bot.tell("stop"); assert.equal(await bot.done, 0);
    bot = new Bot(w.server, w.folder); await bot.line("connected"); assert.equal(bot.lines.filter(l => l[0] === "qr").length, 0);
    bot.tell("send", ana, "de vuelta"); await delivered(w, "de vuelta"); await bot.line("sent");
    w.connection.send(N("message", { from: anaLid, id: "Z1", type: "text", t: "1766390013" }, [await phone.enc(pb([1, "te leo"]))])); await bot.line("message", l => l[7] === "te leo");

    // Desvincular desde el móvil borra las claves.
    w.connection.send(N("stream:error", { code: "401" }, [N("conflict", { type: "device_removed" })])); await bot.line("loggedout"); assert.equal(await bot.done, 0);
    assert.deepEqual(existsSync(w.folder) ? readdirSync(w.folder) : [], []);
    assert.deepEqual(w.errors, []); assert.doesNotMatch(bot.log, /ilegible/);
  } catch (e) { e.message += "\n--- registro\n" + bot.log.split("\n").slice(-25).join("\n").slice(-5000) + "\n" + JSON.stringify(bot.lines) + "\n" + w.errors.map(x => x.stack).join("\n"); throw e; }
});

test("un QR con otro secreto no vincula, y otro programa con la misma cuenta lo para", { timeout: 60000 }, async t => {
  const w = await world(), bot = new Bot(w.server, w.folder);
  t.after(() => { bot.process.kill(); w.stop(); rmSync(join(w.folder, ".."), { recursive: true, force: true }); });
  await link(w, bot, { wrongSecret: true }); assert.match((await bot.line("disconnected"))[1], /no se ha podido vincular/);
  w.connection.send(N("stream:error", {}, [N("conflict", { type: "replaced" })])); await bot.line("closed"); assert.equal(await bot.done, 0);
  assert.ok(existsSync(join(w.folder, "device")));
});
