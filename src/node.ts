// Las órdenes que se cruzan con WhatsApp son XML en un formato binario propio: cada nodo tiene un
// nombre, atributos, y dentro otros nodos o bytes. Las palabras frecuentes van como tokens.
import { fromBytes } from "estatic:crypto";
import { inflateAll } from "estatic:zlib";
import { singleTokens, doubleTokens } from "./tokens";
import { Jid, parseJid, makeJid, domainOf, serverOf, userServer, lidServer, hostedServer, hostedLidServer } from "./jid";
import { bigEndian, byte, readBigEndian } from "./bytes";

/** Un nodo. Los hijos se comparten, no se copian. */
export type Node = rc<XmlNode>;
export class XmlNode {
  tag: string = "";
  names: string[];
  values: string[];
  children: rc<XmlNode>[];
  /** Los bytes de dentro, si no son nodos. */
  data: string = "";
  constructor() { this.names = []; this.values = []; this.children = []; }

  /** Un atributo, o "" si no está. Las direcciones salen como texto. */
  attr(name: string): string { const at: number = this.names.indexOf(name); return at < 0 ? "" : this.values[at]; }
  has(name: string): boolean { return this.child(name).tag.length > 0; }
  /** El primer hijo con ese nombre, o un nodo sin nombre. */
  child(name: string): rc<XmlNode> {
    for (const one of this.children) if (one.tag == name) return one;
    return new XmlNode();
  }
  all(name: string): rc<XmlNode>[] { return this.children.filter((one: rc<XmlNode>): boolean => one.tag == name); }
}

/** node("iq", ["type", "get", "id", "1"], [hijos]). Un atributo vacío no se manda. */
export function node(tag: string, attributes: string[] = [], children: Node[] = []): Node {
  let out: Node = new XmlNode();
  out.tag = tag;
  for (let i: number = 0; i + 1 < attributes.length; i += 2) {
    if (attributes[i + 1].length == 0) continue;
    out.names.push(attributes[i]);
    out.values.push(attributes[i + 1]);
  }
  out.children = children;
  return out;
}
export function dataNode(tag: string, data: string, attributes: string[] = []): Node {
  let out: Node = node(tag, attributes);
  out.data = data;
  return out;
}

/** Para los registros: <iq type="get" id="1">…</iq>. Los bytes solo dicen cuántos son. */
export function describe(one: Node): string {
  let attributes: string = "";
  for (let i: number = 0; i < one.names.length; i++) attributes = attributes + " " + one.names[i] + "=\"" + one.values[i] + "\"";
  let inside: string = "";
  for (const child of one.children) inside = inside + describe(child);
  if (inside.length > 0) return "<" + one.tag + attributes + ">" + inside + "</" + one.tag + ">";
  return "<" + one.tag + attributes + (one.data.length > 0 ? ">" + one.data.length + " bytes</" + one.tag + ">" : "/>");
}

let positions: Map<string, number> = new Map();
// 1-235: un byte. Desde 1000: dos bytes (1000 + tabla * 256 + posición).
function tokenOf(text: string): number {
  if (positions.size == 0) {
    for (let i: number = doubleTokens.length - 1; i >= 0; i--) positions.set(doubleTokens[i], 1000 + i);
    for (let i: number = singleTokens.length - 1; i >= 0; i--) positions.set(singleTokens[i], i + 1);
  }
  return positions.get(text) ?? 0;
}

function lengthPrefix(size: number): string {
  if (size < 256) return fromBytes([252, size]);
  if (size < 1048576) return byte(253) + bigEndian(size, 3);
  return byte(254) + bigEndian(size, 4);
}
function listStart(size: number): string {
  if (size == 0) return byte(0);
  return size < 256 ? fromBytes([248, size]) : byte(249) + bigEndian(size, 2);
}

const nibbles: string = "0123456789-.";
const hexadecimal: string = "0123456789ABCDEF";
// Dos caracteres por byte, si todos son del alfabeto. "" si no se puede.
function packed(text: string, alphabet: string, tag: number): string {
  if (text.length == 0 || text.length > 127) return "";
  const codes: number[] = [];
  for (let i: number = 0; i < text.length; i++) {
    const at: number = alphabet.indexOf(text.substring(i, i + 1));
    if (at < 0) return "";
    codes.push(at);
  }
  const odd: boolean = codes.length % 2 == 1;
  if (odd) codes.push(15);
  const out: number[] = [tag, codes.length / 2 + (odd ? 128 : 0)];
  for (let i: number = 0; i < codes.length; i += 2) out.push(codes[i] * 16 + codes[i + 1]);
  return fromBytes(out);
}

function encodeText(text: string): string {
  const token: number = tokenOf(text);
  if (token >= 1000) return fromBytes([236 + Math.floor((token - 1000) / 256), (token - 1000) % 256]);
  if (token > 0) return byte(token);
  const digits: string = packed(text, nibbles, 255);
  if (digits.length > 0) return digits;
  const hex: string = packed(text, hexadecimal, 251);
  return hex.length > 0 ? hex : lengthPrefix(text.length) + text;
}

const servers: string[] = [userServer, lidServer, hostedServer, hostedLidServer, "g.us", "c.us", "broadcast", "newsletter", "bot"];
function encodeValue(text: string): string {
  const at: number = text.indexOf("@");
  if (at < 0 || !servers.includes(text.substring(at + 1))) return encodeText(text);
  const jid: Jid = parseJid(text);
  const domain: number = domainOf(jid.server);
  if (domain >= 128 || (jid.device > 0 && (domain == 1 || jid.server == userServer))) return fromBytes([247, domain, jid.device]) + encodeText(jid.user);
  return byte(250) + (jid.user.length == 0 ? byte(0) : encodeText(jid.user)) + encodeText(jid.server);
}

function encodeNode(one: Node): string {
  const content: boolean = one.children.length > 0 || one.data.length > 0;
  let out: string = listStart(1 + one.names.length * 2 + (content ? 1 : 0)) + encodeText(one.tag);
  for (let i: number = 0; i < one.names.length; i++) out = out + encodeText(one.names[i]) + encodeValue(one.values[i]);
  if (one.children.length > 0) {
    out = out + listStart(one.children.length);
    for (const child of one.children) out = out + encodeNode(child);
  }
  else if (one.data.length > 0) out = out + lengthPrefix(one.data.length) + one.data;
  return out;
}

/** Lo que se cifra y se manda: un byte de opciones (0: sin comprimir) y el nodo. */
export function encode(one: Node): string { return byte(0) + encodeNode(one); }

class Reader {
  data: string;
  at: number = 0;
  failed: string = "";
  constructor(data: string) { this.data = data; }

  fail(why: string): void { if (this.failed.length == 0) this.failed = why; }
  uint(size: number): number {
    if (this.at + size > this.data.length) { this.fail("mensaje cortado"); return 0; }
    this.at = this.at + size;
    return readBigEndian(this.data, this.at - size, size);
  }
  take(size: number): string {
    if (this.at + size > this.data.length) { this.fail("mensaje cortado"); return ""; }
    this.at = this.at + size;
    return this.data.substring(this.at - size, this.at);
  }
  listSize(tag: number): number {
    if (tag == 0) return 0;
    if (tag == 248) return this.uint(1);
    if (tag == 249) return this.uint(2);
    this.fail("se esperaba una lista y hay " + tag);
    return 0;
  }
  packed(alphabet: string): string {
    const head: number = this.uint(1);
    const bytes: string = this.take(head % 128);
    let out: string = "";
    for (let i: number = 0; i < bytes.length; i++) {
      const both: number = bytes.charCodeAt(i);
      out = out + alphabet.substring(Math.floor(both / 16), Math.floor(both / 16) + 1) + alphabet.substring(both % 16, both % 16 + 1);
    }
    // Con un número impar de caracteres, el último medio byte es relleno (15).
    return head >= 128 && alphabet.length == 16 && out.length > 0 ? out.substring(0, out.length - 1) : out;
  }
  // Un texto, una dirección o unos bytes, según su primer byte.
  value(depth: number = 0): string {
    const tag: number = this.uint(1);
    if (this.failed.length > 0 || tag == 0) return "";
    if (depth > 4) { this.fail("dirección no válida"); return ""; }
    if (tag <= singleTokens.length) return singleTokens[tag - 1];
    if (tag >= 236 && tag <= 239) return doubleTokens[(tag - 236) * 256 + this.uint(1)];
    if (tag == 252) return this.take(this.uint(1));
    if (tag == 253) return this.take(this.uint(3) % 1048576);
    if (tag == 254) return this.take(this.uint(4));
    if (tag == 255) return this.packed("0123456789-.:");
    if (tag == 251) return this.packed(hexadecimal);
    if (tag == 250) { const user: string = this.value(depth + 1); const server: string = this.value(depth + 1); return user.length > 0 ? user + "@" + server : server; }
    if (tag == 247) { const domain: number = this.uint(1); const device: number = this.uint(1); return makeJid(this.value(depth + 1), serverOf(domain), device); }
    // Direcciones de Messenger (246) y de otras aplicaciones (245).
    if (tag == 246) { const user: string = this.value(depth + 1); const device: number = this.uint(2); return makeJid(user, this.value(depth + 1), device); }
    if (tag == 245) { const user: string = this.value(depth + 1); const device: number = this.uint(2); this.uint(2); return makeJid(user, this.value(depth + 1), device); }
    this.fail("token desconocido " + tag);
    return "";
  }
  node(depth: number = 0): Node {
    let out: Node = new XmlNode();
    if (depth > 64) { this.fail("demasiados niveles"); return out; }
    const size: number = this.listSize(this.uint(1));
    out.tag = this.value();
    if (size == 0 || out.tag.length == 0) this.fail("nodo sin nombre");
    for (let i: number = 0; i < Math.floor((size - 1) / 2) && this.failed.length == 0; i++) { out.names.push(this.value()); out.values.push(this.value()); }
    if (size % 2 == 1 || this.failed.length > 0) return out;
    const tag: number = this.at < this.data.length ? this.data.charCodeAt(this.at) : 0;
    if (tag == 0 || tag == 248 || tag == 249) {
      const count: number = this.listSize(this.uint(1));
      for (let i: number = 0; i < count && this.failed.length == 0; i++) out.children.push(this.node(depth + 1));
    } else out.data = this.value();
    return out;
  }
}

const largest: number = 67108864;

export function decode(data: string): Result<Node, string> {
  if (data.length < 2) return err<Node>("mensaje vacío");
  let plain: string = data.substring(1);
  if (Math.floor(data.charCodeAt(0) / 2) % 2 == 1) {
    const inflated: Result<string, string> = inflateAll(plain, largest);
    if (!inflated.isOk()) return err<Node>(inflated.error());
    plain = inflated.value();
  }
  let reader: Reader = new Reader(plain);
  const out: Node = reader.node();
  return reader.failed.length > 0 ? err<Node>(reader.failed) : ok(out);
}
