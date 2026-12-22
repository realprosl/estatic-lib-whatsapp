// El cliente: conexión, vinculación, y mensajes que entran y salen. Una sola tarea lee de la
// conexión (`run`); lo que haya que preguntar al servidor va en tareas aparte, porque la respuesta
// llega por esa misma lectura. Todo corre en un hilo: entre dos `await` nada cambia por debajo.
import { WebSocket, connect } from "estatic:websocket";
import { randomBytes, sha256, hmac, toBase64, toHex, timingSafeEqual, xeddsaSign, xeddsaVerify } from "estatic:crypto";
import { parseInt } from "estatic:number";
import fetch from "estatic:fetch";
import { bigEndian, byte, readBigEndian } from "./bytes";
import { Fields, Writer, parse } from "./proto";
import { Node, XmlNode, node, dataNode, encode, decode, describe } from "./node";
import { Jid, parseJid, makeJid, bareJid, isGroup, isLid, isUser, sessionName, toJid, userServer, lidServer, hostedServer, hostedLidServer } from "./jid";
import { Handshake, Channel, framed, greeting, whatsappRoot } from "./noise";
import { KeyPair, PreKey, Bundle, Session, Cipher, Opening, openSession, encryptMessage, decryptMessage, readOpening, alreadyOpen, decryptOpening, duplicated } from "./signal";
import { Content, Incoming, Quote, loginPayload, registerPayload, readMessage, sentMessage, pad, unpad } from "./messages";
import { Store, Trust, saveDevice, saveContacts, newPreKeys, findPreKey, dropPreKey, hasSession, readSession, writeSession, moveSession, dropSessions, eraseStore } from "./store";

/** La versión de WhatsApp Web que se dice tener. Si el servidor la rechaza, se busca la actual. */
const defaultVersion: string = "2.3000.1059353698";
const browser: string = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";

export interface Message {
  id: string;
  /** Con quién es la conversación: "34600111222@s.whatsapp.net", o "...@lid" si no se sabe el número. */
  chat: string;
  sender: string;
  /** Lo has escrito tú, desde el móvil u otro dispositivo. */
  fromMe: boolean;
  /** El nombre que se ha puesto quien escribe. */
  name: string;
  /** Segundos desde 1970. */
  time: number;
  kind: string;
  text: string;
  about: string;
  edited: boolean;
}

/** Lo que devuelve next():
 *  kind:
 *  qr            text: lo que hay que enseñar como código QR (caduca: vale el último)
 *  paired        el móvil ha aceptado este dispositivo; text: la cuenta
 *  connected     ya se puede enviar y recibir; text: la cuenta
 *  message       message
 *  receipt       text: "delivered", "read" o "played"; message.id y message.chat dicen de cuál
 *  disconnected  se ha cortado y se vuelve a intentar solo; text: por qué
 *  closed        se acabó: no se reintenta; text: por qué
 *  loggedout     como closed, y además hay que vincular otra vez
 *  (vacío)       no ha pasado nada en el plazo, o ya se ha parado */
export interface WhatsAppEvent { kind: string; text: string; message: Message }

export class Sent { id: string = ""; chat: string = ""; message: string = ""; retries: number = 0; }

export class State {
  store: Store;
  url: string;
  root: string;
  name: string;
  debug: boolean = false;
  socket: Optional<WebSocket>;
  channel: Channel;
  input: string = "";
  /** Cambia en cada conexión: lo que se preguntó en otra ya no tendrá respuesta. */
  generation: number = 0;
  ready: boolean = false;
  stopped: boolean = false;
  running: boolean = false;
  /** Por qué hay que dejar esta conexión, si hay que dejarla. */
  leave: string = "";
  leaveText: string = "";
  lastSeen: number = 0;
  counter: number = 0;
  prefix: string;
  events: WhatsAppEvent[];
  waiting: string[];
  answers: Map<string, Node>;
  devices: Map<string, string>;
  retries: Map<string, number>;
  sent: Sent[];
  codes: string[];
  pendingBatch: number = 0;
  uploading: boolean = false;

  constructor(store: Store, url: string, root: string, name: string) {
    this.store = store;
    this.socket = undefined;
    this.url = url;
    this.root = root.length > 0 ? root : whatsappRoot;
    this.name = name;
    this.channel = new Channel("");
    this.prefix = readBigEndian(randomBytes(2), 0, 2) + "." + readBigEndian(randomBytes(2), 0, 2) + "-";
    this.events = [];
    this.waiting = [];
    this.answers = new Map();
    this.devices = new Map();
    this.retries = new Map();
    this.sent = [];
    this.codes = [];
  }
}

function seconds(): number { return Math.floor(Date.now() / 1000); }
function log(s: rc<State>, text: string): void { if (s.debug) printError("[whatsapp] " + text); }
function noMessage(): Message { return { id: "", chat: "", sender: "", fromMe: false, name: "", time: 0, kind: "", text: "", about: "", edited: false }; }
function emit(s: rc<State>, kind: string, text: string): void { s.events.push({ kind: kind, text: text, message: noMessage() }); }
function leave(s: rc<State>, why: string, text: string): void { if (s.leave.length == 0) { s.leave = why; s.leaveText = text; } if (s.socket !== undefined) s.socket.destroy(); }

// Un fallo al guardar no se puede ignorar: con las claves desfasadas no se podría descifrar lo siguiente.
function saved(s: rc<State>, done: Result<boolean, string>): boolean {
  if (done.isOk()) return true;
  leave(s, "stop", done.error());
  return false;
}

async function transmit(s: rc<State>, one: Node): Promise<boolean> {
  if (s.socket === undefined) return false;
  const socket: WebSocket = s.socket;
  log(s, "> " + describe(one));
  // Se cifra y se pone a la cola sin esperar en medio: el orden de los contadores es el de salida.
  const done = await socket.sendBytes(framed(s.channel.seal(encode(one))));
  return done.isOk();
}
async function post(s: rc<State>, one: Node): Promise<void> { await transmit(s, one); }

function nextId(s: rc<State>): string { s.counter = s.counter + 1; return s.prefix + s.counter; }

async function answerOf(s: rc<State>, id: string, timeout: number): Promise<Result<Node, string>> {
  const generation: number = s.generation;
  const limit: number = Date.now() + timeout;
  while (true) {
    if (s.answers.has(id)) {
      const answer: Node = s.answers.get(id) ?? node("");
      s.answers.delete(id);
      return ok(answer);
    }
    if (s.generation != generation || s.leave.length > 0) return err<Node>("se ha cortado la conexión");
    if (Date.now() > limit) { s.waiting = s.waiting.filter((one: string): boolean => one != id); return err<Node>("WhatsApp no contesta"); }
    await sleep(15);
  }
  return err<Node>("WhatsApp no contesta");
}

// Pregunta al servidor y espera su respuesta.
async function ask(s: rc<State>, kind: string, space: string, children: Node[], timeout: number = 30000): Promise<Result<Node, string>> {
  const id: string = nextId(s);
  s.waiting.push(id);
  if (!(await transmit(s, node("iq", ["id", id, "xmlns", space, "type", kind, "to", userServer], children)))) return err<Node>("no hay conexión");
  const answer: Result<Node, string> = await answerOf(s, id, timeout);
  if (!answer.isOk()) return err<Node>(answer.error());
  const got: Node = answer.value();
  if (got.attr("type") == "error") return err<Node>("WhatsApp responde con un error (" + got.child("error").attr("code") + " " + got.child("error").attr("text") + ")");
  return ok(got);
}

// --- Direcciones ---

function learn(s: rc<State>, phone: string, lid: string): void {
  if (!isUser(phone) || !isLid(lid)) return;
  const a: string = parseJid(phone).user;
  const b: string = parseJid(lid).user;
  if (a.length == 0 || b.length == 0 || (s.store.lids.get(a) ?? "") == b) return;
  s.store.lids.set(a, b);
  s.store.phones.set(b, a);
  saved(s, saveContacts(s.store));
}
/** El número, si se conoce; si no, la dirección como está. Sin el dispositivo. */
function visible(s: rc<State>, jid: string): string {
  if (!isLid(jid)) return bareJid(jid);
  const phone: string = s.store.phones.get(parseJid(jid).user) ?? "";
  return phone.length > 0 ? makeJid(phone, userServer) : bareJid(jid);
}
// Las sesiones van por identidad interna. Si había una por número, se muda.
function sessionOf(s: rc<State>, jid: string): string {
  const j: Jid = parseJid(jid);
  const lid: string = isUser(jid) ? s.store.lids.get(j.user) ?? "" : "";
  if (lid.length == 0) return sessionName(jid);
  const name: string = sessionName(makeJid(lid, j.server == hostedServer ? hostedLidServer : lidServer, j.device));
  moveSession(s.store, sessionName(jid), name);
  return name;
}
function isMe(s: rc<State>, jid: string): boolean {
  const user: string = parseJid(jid).user;
  return user.length > 0 && (user == parseJid(s.store.me).user || user == parseJid(s.store.lid).user);
}

// --- Vinculación ---

function qrText(s: rc<State>, code: string): string {
  // El 9 dice que es un cliente web que no es de los navegadores conocidos.
  return "https://wa.me/settings/linked_devices#" + [code, toBase64(s.store.noise.publicKey), toBase64(s.store.identity.publicKey), toBase64(s.store.adv), "9"].join(",");
}
async function showCodes(s: rc<State>): Promise<void> {
  const generation: number = s.generation;
  let wait: number = 60000;
  while (s.codes.length > 0 && s.generation == generation && s.store.me.length == 0) {
    emit(s, "qr", qrText(s, s.codes[0]));
    const until: number = Date.now() + wait;
    const secret: string = s.store.adv;
    while (Date.now() < until && s.generation == generation && s.store.adv == secret && s.store.me.length == 0) await sleep(200);
    // Si el servidor ha pedido otro secreto, el mismo código se enseña otra vez con él.
    if (s.store.adv == secret) s.codes = s.codes.slice(1);
    wait = 20000;
  }
}

async function refuse(s: rc<State>, id: string, code: string, text: string, why: string): Promise<void> {
  await transmit(s, node("iq", ["to", userServer, "type", "error", "id", id], [node("error", ["code", code, "text", text])]));
  emit(s, "disconnected", "no se ha podido vincular: " + why);
}

async function pair(s: rc<State>, one: Node): Promise<void> {
  const id: string = one.attr("id");
  const success: Node = one.child("pair-success");
  const container: Result<Fields, string> = parse(success.child("device-identity").data);
  if (!container.isOk()) { await refuse(s, id, "500", "internal-error", "respuesta ilegible"); return; }
  const c: Fields = container.value();
  const hosted: boolean = c.int(3) == 1;
  const details: string = c.bytes(1);
  if (!timingSafeEqual(hmac("sha256", s.store.adv, (hosted ? byte(6) + byte(5) : "") + details), c.bytes(2))) { await refuse(s, id, "401", "hmac-mismatch", "el código no es el que se enseñó"); return; }
  const signed: Result<Fields, string> = parse(details);
  if (!signed.isOk()) { await refuse(s, id, "500", "internal-error", "identidad ilegible"); return; }
  const identity: Fields = signed.value();
  const deviceDetails: string = identity.bytes(1);
  const accountKey: string = identity.bytes(2);
  const inner: Fields = identity.message(1);
  const prefix: string = byte(6) + byte(inner.int(5) == 1 ? 5 : 0);
  if (!xeddsaVerify(accountKey, prefix + deviceDetails + s.store.identity.publicKey, identity.bytes(3))) { await refuse(s, id, "401", "signature-mismatch", "la firma del móvil no es válida"); return; }
  const mine: string = xeddsaSign(s.store.identity.privateKey, byte(6) + byte(1) + deviceDetails + s.store.identity.publicKey + accountKey).value();
  let full: Writer = new Writer();
  full.bytes(1, deviceDetails);
  full.bytes(2, accountKey);
  full.bytes(3, identity.bytes(3));
  full.bytes(4, mine);
  let reply: Writer = new Writer();
  reply.bytes(1, deviceDetails);
  reply.bytes(3, identity.bytes(3));
  reply.bytes(4, mine);
  const me: string = success.child("device").attr("jid");
  const lid: string = success.child("device").attr("lid");
  if (!isUser(me)) { await refuse(s, id, "500", "internal-error", "falta la cuenta"); return; }
  s.store.account = full.out;
  s.store.me = me;
  s.store.lid = lid;
  if (!saved(s, saveDevice(s.store))) return;
  learn(s, me, lid);
  await transmit(s, node("iq", ["to", userServer, "type", "result", "id", id], [node("pair-device-sign", [], [dataNode("device-identity", reply.out, ["key-index", "" + inner.int(3)])])]));
  emit(s, "paired", visible(s, me));
}

// --- Claves de un uso ---

function preKeyNode(tag: string, key: PreKey): Node {
  const children: Node[] = [dataNode("id", bigEndian(key.id, 3)), dataNode("value", key.pair.publicKey)];
  if (key.signature.length > 0) children.push(dataNode("signature", key.signature));
  return node(tag, [], children);
}

async function uploadPreKeys(s: rc<State>, count: number): Promise<void> {
  if (s.uploading) return;
  s.uploading = true;
  const fresh: Result<PreKey[], string> = newPreKeys(s.store, count);
  if (!fresh.isOk()) { s.uploading = false; leave(s, "stop", fresh.error()); return; }
  const list: Node[] = [];
  for (const key of fresh.value()) list.push(preKeyNode("key", key));
  const done: Result<Node, string> = await ask(s, "set", "encrypt", [
    dataNode("registration", bigEndian(s.store.registrationId, 4)),
    dataNode("type", byte(5)),
    dataNode("identity", s.store.identity.publicKey),
    node("list", [], list),
    preKeyNode("skey", s.store.signed),
  ]);
  if (!done.isOk()) log(s, "no se han subido las claves: " + done.error());
  s.uploading = false;
}

async function afterLogin(s: rc<State>): Promise<void> {
  const generation: number = s.generation;
  const count: Result<Node, string> = await ask(s, "get", "encrypt", [node("count")]);
  if (count.isOk()) {
    const left: number = parseInt("0" + count.value().child("count").attr("value"));
    if (left < 5 || s.store.preKeyIds.length < 5) await uploadPreKeys(s, left == 0 && s.store.preKeyIds.length == 0 ? 812 : 50);
  }
  if (s.generation != generation) return;
  await ask(s, "set", "passive", [node("active")]);
  if (s.generation != generation || s.leave.length > 0) return;
  s.ready = true;
  emit(s, "connected", visible(s, s.store.me));
}

// Un ping cada 25 s. Si no llega nada en 70 s, la conexión está muerta aunque el sistema no lo sepa.
async function keepAlive(s: rc<State>): Promise<void> {
  const generation: number = s.generation;
  while (true) {
    for (let i: number = 0; i < 50; i++) { await sleep(500); if (s.generation != generation || s.leave.length > 0) return; }
    if (Date.now() - s.lastSeen > 70000) { leave(s, "retry", "WhatsApp no contesta"); return; }
    await transmit(s, node("iq", ["id", nextId(s), "xmlns", "w:p", "type", "get", "to", userServer]));
  }
}

// --- Acuses ---

function reply(one: Node, tag: string, extra: string[]): Node {
  const attributes: string[] = ["id", one.attr("id"), "to", one.attr("from"), "participant", one.attr("participant"), "recipient", one.attr("recipient"), ...extra];
  return node(tag, attributes);
}
function acknowledge(s: rc<State>, one: Node, problem: string = ""): void {
  spawn(post(s, reply(one, "ack", ["class", one.tag, "type", one.tag == "message" ? "" : one.attr("type"), "error", problem])));
}

// --- Mensajes que llegan ---

// Descifra un <enc> de `from` (la dirección de su sesión) y guarda cómo queda la sesión.
function decryptEnc(s: rc<State>, enc: Node, name: string): Result<string, string> {
  let session: Session = readSession(s.store, name);
  let plain: Result<string, string> = err<string>("");
  if (enc.attr("type") == "pkmsg") {
    const opening: Result<Opening, string> = readOpening(enc.data);
    if (!opening.isOk()) return err<string>(opening.error());
    const o: Opening = opening.value();
    if (o.signedId != s.store.signed.id) return err<string>("usa una clave firmada que no es la nuestra");
    const key: Optional<KeyPair> = o.preKeyId < 0 ? undefined : findPreKey(s.store, o.preKeyId);
    const open: boolean = alreadyOpen(session, o);
    if (o.preKeyId >= 0 && key === undefined && !open) return err<string>("usa una clave de un uso que ya no está");
    plain = decryptOpening(session, s.store.identity, o, s.store.signed.pair, key);
    if (!plain.isOk()) return plain;
    // Primero la sesión y luego la clave: al revés, un corte en medio perdería las dos.
    if (!saved(s, writeSession(s.store, name, session))) return err<string>("no se puede guardar la sesión");
    if (o.preKeyId >= 0) dropPreKey(s.store, o.preKeyId);
    return plain;
  }
  plain = decryptMessage(session, s.store.identity, enc.data);
  if (plain.isOk() && !saved(s, writeSession(s.store, name, session))) return err<string>("no se puede guardar la sesión");
  return plain;
}

function askAgain(s: rc<State>, one: Node, why: string): void {
  const id: string = one.attr("id");
  const count: number = Math.max(s.retries.get(id) ?? 0, parseInt("0" + one.child("enc").attr("count"))) + 1;
  s.retries.set(id, count);
  acknowledge(s, one);
  log(s, "no se puede descifrar " + id + " (" + why + "), intento " + count);
  if (count >= 5) return;
  const children: Node[] = [
    node("retry", ["count", "" + count, "id", id, "t", one.attr("t"), "v", "1"]),
    dataNode("registration", bigEndian(s.store.registrationId, 4)),
  ];
  if (count > 1 || why == "no hay sesión") {
    const fresh: Result<PreKey[], string> = newPreKeys(s.store, 1);
    if (!fresh.isOk()) { leave(s, "stop", fresh.error()); return; }
    children.push(node("keys", [], [
      dataNode("type", byte(5)), dataNode("identity", s.store.identity.publicKey),
      preKeyNode("key", fresh.value()[0]), preKeyNode("skey", s.store.signed),
      dataNode("device-identity", s.store.account),
    ]));
  }
  const receipt: Node = reply(one, "receipt", ["type", "retry", "category", one.attr("type") == "peer_msg" ? "peer" : ""]);
  receipt.children = children;
  spawn(post(s, receipt));
}

function receiveMessage(s: rc<State>, one: Node): void {
  const from: string = one.attr("from");
  const many: boolean = isGroup(from) || from.endsWith("@broadcast");
  const sender: string = many ? one.attr("participant") : from;
  if (from.length == 0 || sender.length == 0 || from.endsWith("@newsletter")) { acknowledge(s, one); return; }
  const lid: string = many ? one.attr("participant_lid") : one.attr("sender_lid");
  const phone: string = many ? one.attr("participant_pn") : one.attr("sender_pn");
  if (isUser(sender)) learn(s, sender, lid); else learn(s, phone, sender);
  const fromMe: boolean = isMe(s, sender);
  if (fromMe && !many) {
    const recipient: string = one.attr("recipient");
    if (isLid(recipient)) learn(s, one.attr("peer_recipient_pn"), recipient); else learn(s, recipient, one.attr("peer_recipient_lid"));
  }
  const name: string = sessionOf(s, sender);
  let known: boolean = false;
  for (const enc of one.all("enc")) {
    if (enc.attr("type") != "msg" && enc.attr("type") != "pkmsg") {
      // Los de grupo (skmsg) aún no se leen: se dan por recibidos para que no los repitan.
      known = known || enc.attr("type") == "skmsg";
      continue;
    }
    const sealed: Result<string, string> = decryptEnc(s, enc, name);
    if (!sealed.isOk()) {
      if (s.leave.length > 0) return;
      if (sealed.error() == duplicated) { known = true; continue; }
      askAgain(s, one, sealed.error());
      return;
    }
    known = true;
    const plain: Result<string, string> = enc.attr("v") == "3" ? ok(sealed.value()) : unpad(sealed.value());
    const read: Result<Incoming, string> = plain.isOk() ? readMessage(plain.value()) : err<Incoming>(plain.error());
    if (!read.isOk()) { acknowledge(s, one, "491"); return; }
    const incoming: Incoming = read.value();
    if (fromMe && incoming.history) spawn(post(s, node("receipt", ["id", one.attr("id"), "type", "hist_sync", "to", bareJid(s.store.me)])));
    if (incoming.system || many) continue;
    const other: string = fromMe ? (incoming.destination.length > 0 ? incoming.destination : one.attr("recipient").length > 0 ? one.attr("recipient") : from) : from;
    const content: Content = incoming.content;
    s.events.push({ kind: "message", text: "", message: {
      id: one.attr("id"), chat: visible(s, other), sender: visible(s, sender), fromMe: fromMe, name: one.attr("notify"),
      time: parseInt("0" + one.attr("t")), kind: content.kind, text: content.text, about: content.about, edited: content.edited } });
  }
  if (!known) { acknowledge(s, one); return; }
  s.retries.delete(one.attr("id"));
  // "inactive": ha llegado, pero nadie lo ha visto aquí. Las marcas azules las pone markRead.
  spawn(post(s, reply(one, "receipt", ["type", fromMe ? (one.attr("type") == "peer_msg" ? "peer_msg" : "sender") : "inactive"])));
  if (one.attr("category") == "peer") spawn(post(s, node("receipt", ["id", one.attr("id"), "type", "peer_msg", "to", bareJid(s.store.me)])));
}

// --- Enviar ---

function readBundle(one: Node): Result<Bundle, string> {
  if (one.has("error")) return err<Bundle>("sin claves (" + one.child("error").attr("code") + ")");
  const keys: Node = one.has("keys") ? one.child("keys") : one;
  const signed: Node = keys.child("skey");
  const once: Node = keys.child("key");
  const out: Bundle = {
    registrationId: readBigEndian(one.child("registration").data, 0, 4), identity: keys.child("identity").data,
    signedId: readBigEndian(signed.child("id").data, 0, 3), signedKey: signed.child("value").data, signature: signed.child("signature").data,
    preKeyId: once.child("value").data.length == 32 ? readBigEndian(once.child("id").data, 0, 3) : -1, preKey: once.child("value").data };
  return out.identity.length == 32 && out.signedKey.length == 32 ? ok(out) : err<Bundle>("claves incompletas");
}

// Abre sesión con los dispositivos que se diga, con las claves que publican.
async function openSessions(s: rc<State>, devices: string[]): Promise<void> {
  if (devices.length == 0) return;
  const users: Node[] = [];
  for (const device of devices) users.push(node("user", ["jid", device, "reason", "identity"]));
  const answer: Result<Node, string> = await ask(s, "get", "encrypt", [node("key", [], users)]);
  if (!answer.isOk()) { log(s, "no se piden las claves: " + answer.error()); return; }
  for (const user of answer.value().child("list").all("user")) {
    const bundle: Result<Bundle, string> = readBundle(user);
    if (!bundle.isOk()) { log(s, user.attr("jid") + ": " + bundle.error()); continue; }
    startSession(s, sessionOf(s, user.attr("jid")), bundle.value());
  }
}
function startSession(s: rc<State>, name: string, bundle: Bundle): void {
  let session: Session = readSession(s.store, name);
  const opened: Result<boolean, string> = openSession(session, s.store.identity, bundle);
  if (opened.isOk()) saved(s, writeSession(s.store, name, session)); else log(s, name + ": " + opened.error());
}

// Los dispositivos de cada persona. Lo aprendido vale hasta que el servidor avisa de un cambio.
async function devicesOf(s: rc<State>, people: string[]): Promise<Result<string[], string>> {
  const missing: string[] = people.filter((jid: string): boolean => (s.devices.get(jid) ?? "").length == 0);
  if (missing.length > 0) {
    const users: Node[] = [];
    for (const jid of missing) users.push(node("user", ["jid", jid]));
    const query: Node = node("usync", ["sid", nextId(s), "mode", "query", "last", "true", "index", "0", "context", "message"], [
      node("query", [], [node("devices", ["version", "2"]), node("lid")]), node("list", [], users)]);
    const answer: Result<Node, string> = await ask(s, "get", "usync", [query]);
    if (!answer.isOk()) return err<string[]>(answer.error());
    for (const user of answer.value().child("usync").child("list").all("user")) {
      const jid: string = bareJid(user.attr("jid"));
      learn(s, jid, user.child("lid").attr("val"));
      const j: Jid = parseJid(jid);
      const found: string[] = [];
      for (const device of user.child("devices").child("device-list").all("device")) {
        const server: string = device.attr("is_hosted") == "true" ? (j.server == lidServer ? hostedLidServer : hostedServer) : j.server;
        found.push(makeJid(j.user, server, parseInt("0" + device.attr("id"))));
      }
      if (found.length > 0) s.devices.set(jid, found.join(" "));
    }
  }
  const out: string[] = [];
  for (const jid of people) for (const device of (s.devices.get(jid) ?? "").split(" ")) if (device.length > 0) out.push(device);
  return ok(out);
}

// Los que no son este mismo dispositivo.
function others(s: rc<State>, devices: string[]): string[] {
  const mine: number = parseJid(s.store.me).device;
  return devices.filter((jid: string): boolean => !(isMe(s, jid) && parseJid(jid).device == mine));
}

function encryptFor(s: rc<State>, device: string, plain: string, extra: string[]): Result<Node, string> {
  const name: string = sessionOf(s, device);
  let session: Session = readSession(s.store, name);
  const sealed: Result<Cipher, string> = encryptMessage(session, s.store.identity, s.store.registrationId, pad(plain));
  if (!sealed.isOk()) return err<Node>(sealed.error());
  if (!saved(s, writeSession(s.store, name, session))) return err<Node>("no se puede guardar la sesión");
  return ok(dataNode("enc", sealed.value().data, ["v", "2", "type", sealed.value().opening ? "pkmsg" : "msg", ...extra]));
}

function messageId(s: rc<State>): string {
  return "3EB0" + toHex(sha256(bigEndian(seconds(), 8) + parseJid(s.store.me).user + "@c.us" + randomBytes(16)).substring(0, 9)).toUpperCase();
}

const week: number = 604800;
function freshToken(s: rc<State>, user: string): string {
  const trust: Trust = s.store.trusts.get(user) ?? { token: "", received: 0, sent: 0 };
  return trust.received >= (Math.floor(seconds() / week) - 3) * week ? trust.token : "";
}
// Una vez por semana se da al otro el permiso para escribirnos, como hace la aplicación.
async function giveToken(s: rc<State>, lid: string): Promise<void> {
  const user: string = parseJid(lid).user;
  const trust: Trust = s.store.trusts.get(user) ?? { token: "", received: 0, sent: 0 };
  const now: number = seconds();
  if (Math.floor(trust.sent / week) >= Math.floor(now / week)) return;
  const done: Result<Node, string> = await ask(s, "set", "privacy", [node("tokens", [], [node("token", ["jid", lid, "t", "" + now, "type", "trusted_contact"])])]);
  if (!done.isOk()) return;
  const latest: Trust = s.store.trusts.get(user) ?? { token: "", received: 0, sent: 0 };
  s.store.trusts.set(user, { token: latest.token, received: latest.received, sent: now });
  saved(s, saveContacts(s.store));
}

/** Manda `message` (Protobuf) a una persona y espera a que WhatsApp lo acepte. Devuelve su id. */
export async function send(s: rc<State>, to: string, message: string, kind: string): Promise<Result<string, string>> {
  if (!s.ready) return err<string>("WhatsApp no está conectado");
  const jid: string = bareJid(toJid(to));
  if (!isUser(jid) && !isLid(jid)) return err<string>(isGroup(jid) ? "enviar a grupos aún no está hecho" : "no es un número de teléfono: " + to);
  let target: string = jid;
  if (isUser(jid)) {
    // Pedir sus dispositivos trae también su identidad interna, que es a la que se escribe.
    if ((s.store.lids.get(parseJid(jid).user) ?? "").length == 0) {
      const looked: Result<string[], string> = await devicesOf(s, [jid]);
      if (!looked.isOk()) return err<string>(looked.error());
    }
    const lid: string = s.store.lids.get(parseJid(jid).user) ?? "";
    if (lid.length == 0) return err<string>("ese número no está en WhatsApp: " + parseJid(jid).user);
    target = makeJid(lid, lidServer);
  }
  const mine: string = bareJid(s.store.lid.length > 0 ? s.store.lid : s.store.me);
  const found: Result<string[], string> = await devicesOf(s, target == mine ? [mine] : [target, mine]);
  if (!found.isOk()) return err<string>(found.error());
  const everyone: string[] = found.value();
  const devices: string[] = others(s, everyone);
  await openSessions(s, devices.filter((device: string): boolean => !hasSession(s.store, sessionOf(s, device))));

  const id: string = messageId(s);
  const extra: string[] = kind == "reaction" ? ["decrypt-fail", "hide"] : [];
  const participants: Node[] = [];
  let opening: boolean = false;
  let reached: number = 0;
  for (const device of devices) {
    const enc: Result<Node, string> = encryptFor(s, device, isMe(s, device) ? sentMessage(target, message) : message, extra);
    if (!enc.isOk()) { log(s, device + ": " + enc.error()); continue; }
    if (enc.value().attr("type") == "pkmsg") opening = true;
    if (!isMe(s, device) || target == mine) reached = reached + 1;
    participants.push(node("to", ["jid", device], [enc.value()]));
  }
  if (reached == 0 && target != mine) return err<string>("no se ha podido cifrar para ningún dispositivo de " + to);
  const children: Node[] = [node("participants", [], participants)];
  if (opening) children.push(dataNode("device-identity", s.store.account));
  const token: string = freshToken(s, parseJid(target).user);
  if (token.length > 0) children.push(dataNode("tctoken", token));
  // Se recuerda: si a algún dispositivo no le llega bien, lo pedirá otra vez.
  let record: Sent = new Sent();
  record.id = id;
  record.chat = target;
  record.message = message;
  s.sent.push(record);
  if (s.sent.length > 256) s.sent = s.sent.slice(s.sent.length - 256);

  s.waiting.push(id);
  const phone: string = s.store.phones.get(parseJid(target).user) ?? "";
  const sentOk: boolean = await transmit(s, node("message", ["id", id, "type", kind, "to", target, "peer_recipient_pn", phone.length > 0 ? makeJid(phone, userServer) : ""], children));
  if (!sentOk) return err<string>("se ha cortado la conexión");
  const answer: Result<Node, string> = await answerOf(s, id, 60000);
  if (!answer.isOk()) return err<string>(answer.error() + "; puede que el mensaje sí haya salido");
  const code: string = answer.value().attr("error");
  if (code.length > 0) return err<string>("WhatsApp no acepta el mensaje (error " + code + ")" + (code == "463" ? ": limita a quién puedes escribir por primera vez; prueba desde el móvil" : ""));
  const expected: string = answer.value().attr("phash");
  if (expected.length > 0 && expected != listHash(everyone)) { s.devices.delete(target); s.devices.delete(mine); }
  if (target != mine) spawn(giveToken(s, target));
  return ok(id);
}
// El resumen de los dispositivos a los que se ha mandado; el servidor dice el suyo si no coincide.
function listHash(devices: string[]): string {
  const names: string[] = devices.map((jid: string): string => { const j: Jid = parseJid(jid); return j.user + ".0:" + j.device + "@" + j.server; });
  names.sort();
  return "2:" + toBase64(sha256(names.join("")).substring(0, 6)).replaceAll("=", "");
}

// Un dispositivo no pudo leer un mensaje nuestro: se le manda otra vez, solo a él.
async function resend(s: rc<State>, one: Node): Promise<void> {
  const retry: Node = one.child("retry");
  const id: string = retry.attr("id");
  let at: number = -1;
  for (let i: number = 0; i < s.sent.length; i++) if (s.sent[i].id == id) at = i;
  if (at < 0) return;
  let record: Sent = s.sent[at];
  record.retries = record.retries + 1;
  s.sent[at] = record;
  if (record.retries > 10) return;
  const device: string = one.attr("participant").length > 0 ? one.attr("participant") : one.attr("from");
  const name: string = sessionOf(s, device);
  const count: number = parseInt("0" + retry.attr("count"));
  if (one.has("keys")) {
    const bundle: Result<Bundle, string> = readBundle(one);
    if (bundle.isOk()) startSession(s, name, bundle.value());
  } else if (count >= 2 || !hasSession(s.store, name)) await openSessions(s, [device]);
  const enc: Result<Node, string> = encryptFor(s, device, isMe(s, device) ? sentMessage(record.chat, record.message) : record.message, ["count", "" + count]);
  if (!enc.isOk()) { log(s, "no se puede reenviar " + id + ": " + enc.error()); return; }
  const children: Node[] = [enc.value()];
  if (enc.value().attr("type") == "pkmsg") children.push(dataNode("device-identity", s.store.account));
  await transmit(s, node("message", ["to", one.attr("from"), "type", "text", "id", id, "t", retry.attr("t"), "device_fanout", "false", "participant", one.attr("participant"), "recipient", one.attr("recipient")], children));
}

function receiveReceipt(s: rc<State>, one: Node): void {
  acknowledge(s, one);
  const sort: string = one.attr("type");
  if (sort == "retry") { spawn(resend(s, one)); return; }
  const from: string = one.attr("from");
  const text: string = sort.length == 0 ? "delivered" : sort;
  if (isGroup(from) || isMe(s, from) || !["delivered", "read", "played"].includes(text)) return;
  const ids: string[] = [one.attr("id")];
  for (const item of one.child("list").all("item")) ids.push(item.attr("id"));
  for (const id of ids) {
    let about: Message = noMessage();
    about.id = id;
    about.chat = visible(s, from);
    about.time = parseInt("0" + one.attr("t"));
    s.events.push({ kind: "receipt", text: text, message: about });
  }
}

function receiveNotification(s: rc<State>, one: Node): void {
  acknowledge(s, one);
  const sort: string = one.attr("type");
  const from: string = one.attr("from");
  if (sort == "encrypt") {
    if (one.has("count") && parseInt("0" + one.child("count").attr("value")) < 5) spawn(uploadPreKeys(s, 50));
    if (one.has("identity")) {
      // Ha reinstalado WhatsApp: sus sesiones de antes ya no valen.
      const j: Jid = parseJid(from);
      dropSessions(s.store, j.user);
      const lid: string = isLid(from) ? j.user : s.store.lids.get(j.user) ?? "";
      if (lid.length > 0) dropSessions(s.store, lid + "_1");
      s.devices.clear();
    }
  } else if (sort == "devices") {
    learn(s, from, one.attr("lid"));
    s.devices.delete(bareJid(from));
    if (one.attr("lid").length > 0) s.devices.delete(bareJid(one.attr("lid")));
    const lid: string = s.store.lids.get(parseJid(from).user) ?? "";
    if (lid.length > 0) s.devices.delete(makeJid(lid, lidServer));
  } else if (sort == "privacy_token") {
    const lid: string = one.attr("sender_lid").length > 0 ? parseJid(one.attr("sender_lid")).user : isLid(from) ? parseJid(from).user : s.store.lids.get(parseJid(from).user) ?? "";
    for (const token of one.child("tokens").all("token")) {
      if (lid.length == 0 || token.attr("type") != "trusted_contact" || token.data.length == 0) continue;
      const before: Trust = s.store.trusts.get(lid) ?? { token: "", received: 0, sent: 0 };
      s.store.trusts.set(lid, { token: token.data, received: parseInt("0" + token.attr("t")), sent: before.sent });
      saved(s, saveContacts(s.store));
    }
  } else if (sort == "companion_reg_refresh") {
    if (s.store.me.length == 0) { s.store.adv = randomBytes(32); saved(s, saveDevice(s.store)); }
  } else if (sort == "passkey_prologue_request") {
    emit(s, "disconnected", "esta cuenta pide una clave de acceso (passkey) para vincular, y eso aún no está hecho");
  }
}

// --- La conexión ---

function receiveNode(s: rc<State>, one: Node): void {
  log(s, "< " + describe(one));
  const id: string = one.attr("id");
  if ((one.tag == "iq" || one.tag == "ack") && s.waiting.includes(id)) {
    s.waiting = s.waiting.filter((other: string): boolean => other != id);
    s.answers.set(id, one);
    return;
  }
  // Lo que se acumuló sin conexión llega por tandas, que hay que ir pidiendo.
  if (one.names.includes("offline")) {
    s.pendingBatch = s.pendingBatch + 1;
    if (s.pendingBatch >= 100) { s.pendingBatch = 0; spawn(post(s, offlineBatch())); }
  }
  if (one.tag == "message") receiveMessage(s, one);
  else if (one.tag == "receipt") receiveReceipt(s, one);
  else if (one.tag == "notification") receiveNotification(s, one);
  else if (one.tag == "call") acknowledge(s, one);
  else if (one.tag == "iq") {
    if (one.has("pair-device")) {
      spawn(post(s, node("iq", ["to", one.attr("from"), "id", id, "type", "result"])));
      s.codes = [];
      for (const code of one.child("pair-device").all("ref")) s.codes.push(code.data);
      spawn(showCodes(s));
    } else if (one.has("pair-success")) spawn(pair(s, one));
    else if (one.attr("type") == "get" && one.attr("xmlns") == "urn:xmpp:ping") spawn(post(s, node("iq", ["to", one.attr("from"), "id", id, "type", "result"])));
  } else if (one.tag == "success") {
    if (s.store.lid.length == 0 && one.attr("lid").length > 0) { s.store.lid = one.attr("lid"); saved(s, saveDevice(s.store)); }
    learn(s, s.store.me, s.store.lid);
    spawn(afterLogin(s));
  } else if (one.tag == "ib") {
    if (one.has("offline_preview")) { s.pendingBatch = 0; spawn(post(s, offlineBatch())); }
  } else if (one.tag == "stream:error") {
    const conflict: string = one.child("conflict").attr("type");
    if (one.attr("code") == "515") leave(s, "restart", "");
    else if (conflict == "replaced") leave(s, "stop", "otro programa se ha conectado con este mismo dispositivo");
    else if (one.attr("code") == "401" || conflict == "device_removed") leave(s, "forget", "el móvil ha desvinculado este dispositivo");
    else leave(s, "retry", "WhatsApp ha cerrado la conexión (" + one.attr("code") + ")");
  } else if (one.tag == "failure") {
    const reason: string = one.attr("reason");
    if (reason == "401" || reason == "403" || reason == "406") leave(s, "forget", "WhatsApp ha cerrado la sesión de este dispositivo (" + reason + ")");
    else if (reason == "402") leave(s, "stop", "WhatsApp ha bloqueado la cuenta temporalmente (" + one.attr("expire") + " s)");
    else if (reason == "405") leave(s, "outdated", "WhatsApp pide una versión más nueva");
    else if (reason.startsWith("5")) leave(s, "retry", "WhatsApp no está disponible (" + reason + ")");
    else leave(s, "stop", "WhatsApp rechaza la conexión (" + reason + " " + one.attr("message") + ")");
  }
}
function offlineBatch(): Node { return node("ib", [], [node("offline_batch", ["count", "100"])]); }

// La siguiente trama entera que haya en la entrada, si la hay.
function takeFrame(s: rc<State>): Optional<string> {
  if (s.input.length < 3) return undefined;
  const size: number = readBigEndian(s.input, 0, 3);
  if (s.input.length < 3 + size) return undefined;
  const out: string = s.input.substring(3, 3 + size);
  s.input = s.input.substring(3 + size);
  return out;
}

// Una conexión, de principio a fin.
async function session(s: rc<State>): Promise<void> {
  s.generation = s.generation + 1;
  s.leave = "";
  s.leaveText = "";
  s.ready = false;
  s.input = "";
  s.waiting = [];
  s.answers.clear();
  const opened = await connect(s.url, { headers: { "Origin": "https://web.whatsapp.com", "User-Agent": browser, "Cache-Control": "no-cache", "Pragma": "no-cache" }, timeout: 20000 });
  if (!opened.isOk()) { leave(s, "retry", opened.error().message); return; }
  if (s.stopped) { opened.value().destroy(); return; }
  const socket: WebSocket = opened.value();
  s.socket = socket;
  let shake: Handshake = new Handshake(s.root);
  await socket.sendBytes(greeting() + framed(shake.hello()));
  const limit: number = Date.now() + 20000;
  let handshaking: boolean = true;
  while (s.leave.length == 0) {
    const frame: Optional<string> = takeFrame(s);
    if (frame === undefined) {
      const more = await socket.receive(handshaking ? Math.max(1, limit - Date.now()) : 10000000);
      if (!more.isOk()) { leave(s, "retry", more.error().message); break; }
      s.lastSeen = Date.now();
      s.input = s.input + more.value().data;
      continue;
    }
    const data: string = frame ?? "";
    if (handshaking) {
      const me: Jid = parseJid(s.store.me);
      const version: string = s.store.version.length > 0 ? s.store.version : defaultVersion;
      const payload: string = s.store.me.length > 0 ? loginPayload(version, me.user, me.device) : registerPayload(version, s.name, s.store.registrationId, s.store.identity, s.store.signed);
      const last: Result<string, string> = shake.finish(data, s.store.noise, payload, seconds());
      if (!last.isOk()) { leave(s, "retry", last.error()); break; }
      s.channel = new Channel(shake.salt);
      handshaking = false;
      await socket.sendBytes(framed(last.value()));
      spawn(keepAlive(s));
      continue;
    }
    const plain: Result<string, string> = s.channel.open(data);
    if (!plain.isOk()) { leave(s, "retry", "datos alterados en la conexión"); break; }
    const one: Result<Node, string> = decode(plain.value());
    if (one.isOk()) receiveNode(s, one.value()); else log(s, "orden ilegible: " + one.error());
  }
  s.ready = false;
  s.socket = undefined;
  socket.destroy();
}

// WhatsApp retira las versiones viejas de su cliente web. La actual sale en su página.
async function currentVersion(): Promise<string> {
  const page = await fetch("https://web.whatsapp.com/", { headers: { "User-Agent": browser, "Accept": "text/html", "Accept-Language": "en", "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "none" } });
  if (!page.isOk()) return "";
  const answer = page.value();
  const text: string = await answer.text();
  const mark: string = "\"client_revision\":";
  const at: number = text.indexOf(mark);
  if (at < 0) return "";
  const revision: number = parseInt(text.substring(at + mark.length, at + mark.length + 12));
  return revision > 1000 ? "2.3000." + revision : "";
}

/** Se conecta, y si se corta lo vuelve a intentar, hasta que se pare o no tenga sentido seguir. */
export async function run(s: rc<State>): Promise<void> {
  if (s.running) return;
  s.running = true;
  let wait: number = 1000;
  let updated: boolean = false;
  while (!s.stopped) {
    const start: number = Date.now();
    await session(s);
    if (s.stopped) break;
    if (Date.now() - start > 60000) wait = 1000;
    if (s.leave == "restart") continue;
    if (s.leave == "outdated" && !updated) {
      updated = true;
      const version: string = await currentVersion();
      if (version.length > 0 && version != s.store.version) { s.store.version = version; if (saveDevice(s.store).isOk()) continue; }
    }
    if (s.leave == "forget") { eraseStore(s.store.folder); s.stopped = true; emit(s, "loggedout", s.leaveText); break; }
    if (s.leave != "retry") { s.stopped = true; emit(s, "closed", s.leaveText); break; }
    emit(s, "disconnected", s.leaveText);
    const until: number = Date.now() + wait;
    while (Date.now() < until && !s.stopped) await sleep(100);
    wait = Math.min(60000, wait * 2);
  }
  s.running = false;
}

/** El siguiente suceso. Si no hay ninguno en `timeout` milisegundos, o ya se ha parado, uno con kind "". */
export async function next(s: rc<State>, timeout: number): Promise<WhatsAppEvent> {
  const limit: number = Date.now() + timeout;
  while (s.events.length == 0) {
    if (Date.now() >= limit || (s.stopped && !s.running)) return { kind: "", text: "", message: noMessage() };
    await sleep(25);
  }
  const first: WhatsAppEvent = s.events[0];
  s.events = s.events.slice(1);
  return first;
}

export async function markRead(s: rc<State>, chat: string, ids: string[]): Promise<boolean> {
  if (!s.ready || ids.length == 0) return false;
  const items: Node[] = [];
  for (const id of ids.slice(1)) items.push(node("item", ["id", id]));
  return await transmit(s, node("receipt", ["id", ids[0], "type", "read", "to", wire(s, chat), "t", "" + seconds()], items.length > 0 ? [node("list", [], items)] : []));
}
export async function typing(s: rc<State>, chat: string, on: boolean): Promise<boolean> {
  if (!s.ready) return false;
  return await transmit(s, node("chatstate", ["to", wire(s, chat)], [node(on ? "composing" : "paused")]));
}
/** La dirección con la que se habla de alguien al servidor. */
export function wire(s: rc<State>, chat: string): string {
  const jid: string = bareJid(toJid(chat));
  const lid: string = isUser(jid) ? s.store.lids.get(parseJid(jid).user) ?? "" : "";
  return lid.length > 0 ? makeJid(lid, lidServer) : jid;
}
export function halt(s: rc<State>): void {
  s.stopped = true;
  if (s.socket !== undefined) s.socket.destroy();
}
/** Se borra de la lista de dispositivos vinculados del móvil, y olvida las claves. */
export async function logout(s: rc<State>): Promise<Result<boolean, string>> {
  if (s.ready) {
    const done: Result<Node, string> = await ask(s, "set", "md", [node("remove-companion-device", ["jid", s.store.me, "reason", "user_initiated"])]);
    if (!done.isOk()) return err<boolean>(done.error());
  }
  halt(s);
  eraseStore(s.store.folder);
  return ok(true);
}
