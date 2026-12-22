// La librería entera contra un WhatsApp de mentira (world.mjs): vincular, enviar, recibir y los
// fallos. Lo lanza test.sh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { N, child, pb, unpb } from "./fake.mjs";
import { ana, anaLid, build, delivered, hex, link, openFrom, receiptFor, u, until, world } from "./world.mjs";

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
