// Los mensajes de WhatsApp en Protobuf. Solo los campos que se usan; los números son los de los
// esquemas que publican whatsmeow (https://github.com/tulir/whatsmeow) y Baileys.
import { hash, randomBytes, fromBytes } from "estatic:crypto";
import { bigEndian, byte } from "./bytes";
import { Fields, Writer, parse } from "./proto";
import { KeyPair, PreKey } from "./signal";

/** Lo que se escribe o llega en un chat. */
export interface Content {
  /** text, image, video, audio, document, sticker, contact, location, reaction, poll, deleted u other. */
  kind: string;
  /** El texto, o el pie de una foto, el nombre de un fichero, el emoji de una reacción… */
  text: string;
  /** El id del mensaje al que responde, reacciona, edita o borra. */
  about: string;
  edited: boolean;
}

/** Para contestar citando. */
export interface Quote { id: string; sender: string; text: string }

export function textMessage(text: string, quote?: Quote): string {
  let out: Writer = new Writer();
  const about: Quote = quote ?? { id: "", sender: "", text: "" };
  if (about.id.length == 0) { out.bytes(1, text); return out.out; }
  let quoted: Writer = new Writer();
  quoted.bytes(1, about.text);
  let context: Writer = new Writer();
  context.bytes(1, about.id);
  context.bytes(2, about.sender);
  context.bytes(3, quoted.out);
  let extended: Writer = new Writer();
  extended.bytes(1, text);
  extended.bytes(17, context.out);
  out.bytes(6, extended.out);
  return out.out;
}
export function messageKey(chat: string, id: string, fromMe: boolean): string {
  let out: Writer = new Writer();
  out.bytes(1, chat);
  out.bool(2, fromMe);
  out.bytes(3, id);
  return out.out;
}
export function reactionMessage(key: string, emoji: string, now: number): string {
  let inner: Writer = new Writer();
  inner.bytes(1, key);
  inner.bytes(2, emoji);
  inner.int(4, now);
  let out: Writer = new Writer();
  out.bytes(46, inner.out);
  return out.out;
}
/** Lo mismo, para nuestros otros dispositivos: lleva a quién iba. */
export function sentMessage(chat: string, message: string): string {
  let inner: Writer = new Writer();
  inner.bytes(1, chat);
  inner.bytes(2, message);
  let out: Writer = new Writer();
  out.bytes(31, inner.out);
  return out.out;
}

/** Relleno de 1 a 15 bytes, para no delatar la longitud. */
export function pad(plain: string): string {
  const size: number = randomBytes(1).charCodeAt(0) % 15 + 1;
  return plain + byte(size).repeat(size);
}
export function unpad(padded: string): Result<string, string> {
  const size: number = padded.length == 0 ? 0 : padded.charCodeAt(padded.length - 1);
  if (size == 0 || size > padded.length || padded.substring(padded.length - size) != byte(size).repeat(size)) return err<string>("relleno no válido");
  return ok(padded.substring(0, padded.length - size));
}

function empty(kind: string, text: string, about: string, edited: boolean): Content { return { kind: kind, text: text, about: about, edited: edited }; }

// Envoltorios que llevan dentro otro mensaje (temporales, de una sola vez, con pie…).
const wrappers: number[] = [40, 37, 55, 59, 53, 58, 62, 74, 104, 118];

/** Un mensaje descifrado. `destination` solo está en los que mandamos desde otro dispositivo. */
export interface Incoming { content: Content; destination: string; system: boolean; history: boolean }

export function readMessage(data: string): Result<Incoming, string> {
  const parsed: Result<Fields, string> = parse(data);
  if (!parsed.isOk()) return err<Incoming>(parsed.error());
  let m: Fields = parsed.value();
  let destination: string = "";
  if (m.has(31)) { destination = m.message(31).bytes(1); m = m.message(31).message(2); }
  for (let depth: number = 0; depth < 4; depth++) {
    let inside: Fields = new Fields();
    for (const field of wrappers) if (m.has(field) && inside.numbers.length == 0) inside = m.message(field).message(1);
    if (inside.numbers.length == 0) break;
    m = inside;
  }
  const content: Content = readContent(m);
  const protocol: Fields = m.message(12);
  const system: boolean = m.has(12) && !(protocol.int(2) == 0 && protocol.has(1)) && protocol.int(2) != 14;
  return ok({ content: content, destination: destination, system: system, history: protocol.has(6) });
}

function readContent(m: Fields): Content {
  if (m.has(1)) return empty("text", m.bytes(1), "", false);
  if (m.has(6)) return empty("text", m.message(6).bytes(1), m.message(6).message(17).bytes(1), false);
  if (m.has(12)) {
    const p: Fields = m.message(12);
    if (p.int(2) == 14) {
      const inner: Fields = p.message(14);
      const text: string = inner.has(1) ? inner.bytes(1) : inner.has(6) ? inner.message(6).bytes(1) : inner.message(3).bytes(3) + inner.message(9).bytes(7) + inner.message(7).bytes(20);
      return empty("text", text, p.message(1).bytes(3), true);
    }
    return empty("deleted", "", p.message(1).bytes(3), false);
  }
  if (m.has(46)) return empty("reaction", m.message(46).bytes(2), m.message(46).message(1).bytes(3), false);
  if (m.has(3)) return empty("image", m.message(3).bytes(3), m.message(3).message(17).bytes(1), false);
  if (m.has(9)) return empty("video", m.message(9).bytes(7), m.message(9).message(17).bytes(1), false);
  if (m.has(66)) return empty("video", "", "", false);
  if (m.has(8)) return empty("audio", "", m.message(8).message(17).bytes(1), false);
  if (m.has(7)) {
    const d: Fields = m.message(7);
    return empty("document", d.bytes(8) + (d.has(20) && d.bytes(20) != d.bytes(8) ? "\n" + d.bytes(20) : ""), d.message(17).bytes(1), false);
  }
  if (m.has(26)) return empty("sticker", "", m.message(26).message(17).bytes(1), false);
  if (m.has(4)) return empty("contact", m.message(4).bytes(1), "", false);
  if (m.has(5)) return empty("location", m.message(5).bytes(3), "", false);
  for (const field of [49, 60, 64, 111, 119]) if (m.has(field)) return empty("poll", m.message(field).bytes(2), "", false);
  return empty("other", "", "", false);
}

// --- Lo que se dice al conectar ---

/** "2.3000.1059353698" -> [2, 3000, 1059353698], en Protobuf. */
function versionFields(version: string): string {
  let out: Writer = new Writer();
  version.split(".").forEach((part: string, i: number) => { out.int(i + 1, digits(part)); });
  return out.out;
}
function digits(text: string): number { let out: number = 0; for (let i: number = 0; i < text.length; i++) out = out * 10 + text.charCodeAt(i) - 48; return out; }

function basePayload(version: string): string {
  let agent: Writer = new Writer();
  agent.int(1, 14);                       // navegador
  agent.bytes(2, versionFields(version));
  agent.bytes(3, "000");
  agent.bytes(4, "000");
  agent.bytes(5, "0.1");
  agent.bytes(6, "");
  agent.bytes(7, "Desktop");
  agent.bytes(8, "0.1");
  agent.int(10, 0);
  agent.bytes(11, "en");
  agent.bytes(12, "US");
  let web: Writer = new Writer();
  web.int(4, 0);
  let out: Writer = new Writer();
  out.bytes(5, agent.out);
  out.bytes(6, web.out);
  out.int(12, 1);
  out.int(13, 1);
  return out.out;
}

/** El de un dispositivo ya vinculado. */
export function loginPayload(version: string, user: string, device: number): string {
  let out: Writer = new Writer();
  out.int(1, digits(user));
  out.bool(3, true);
  out.int(18, device);
  out.int(24, 1);
  out.bool(33, true);
  out.bool(41, true);
  return basePayload(version) + out.out;
}

/** El de uno nuevo, que pide vincularse. `name` es el que se ve en el móvil. */
export function registerPayload(version: string, name: string, registrationId: number, identity: KeyPair, signed: PreKey): string {
  let history: Writer = new Writer();
  history.int(3, 10240);
  history.bool(4, true);
  let props: Writer = new Writer();
  props.bytes(1, name);
  let propsVersion: Writer = new Writer();
  propsVersion.int(1, 0);
  propsVersion.int(2, 1);
  propsVersion.int(3, 0);
  props.bytes(2, propsVersion.out);
  props.int(3, 0);
  props.bool(4, false);
  props.bytes(5, history.out);
  let pairing: Writer = new Writer();
  pairing.bytes(1, bigEndian(registrationId, 4));
  pairing.bytes(2, byte(5));
  pairing.bytes(3, identity.publicKey);
  pairing.bytes(4, bigEndian(signed.id, 3));
  pairing.bytes(5, signed.pair.publicKey);
  pairing.bytes(6, signed.signature);
  pairing.bytes(7, hash("md5", version));
  pairing.bytes(8, props.out);
  let out: Writer = new Writer();
  out.bool(3, false);
  out.bytes(19, pairing.out);
  out.bool(33, false);
  return basePayload(version) + out.out;
}
