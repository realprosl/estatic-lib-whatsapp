// Lo que hay que recordar entre un arranque y otro, en una carpeta: las claves del dispositivo, las
// sesiones y a qué identidad corresponde cada número. Con estos ficheros se puede leer y escribir como
// el dueño de la cuenta, así que la carpeta solo la puede abrir su usuario.
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, readdirSync } from "estatic:fs";
import { spawnSync } from "estatic:child_process";
import { randomBytes, toHex, x25519PublicKey } from "estatic:crypto";
import { Fields, Writer, parse } from "./proto";
import { KeyPair, PreKey, Session, generateKeyPair, signedPreKey, loadSession, saveSession } from "./signal";
import { readBigEndian } from "./bytes";

/** Un token que da el otro lado y que WhatsApp pide para escribirle. */
export interface Trust { token: string; received: number; sent: number }

export class Store {
  folder: string;
  noise: KeyPair;
  identity: KeyPair;
  signed: PreKey;
  registrationId: number = 0;
  /** El secreto que va en el QR. */
  adv: string = "";
  /** "34600111222:5@s.whatsapp.net", o "" si aún no está vinculado. */
  me: string = "";
  /** La misma cuenta por su identidad interna: "123:5@lid". */
  lid: string = "";
  /** La identidad firmada por el móvil: demuestra a los demás que este dispositivo es suyo. */
  account: string = "";
  version: string = "";
  nextPreKey: number = 1;
  preKeyIds: number[];
  preKeySecrets: string[];
  /** Usuario de un número -> usuario de su lid, y al revés. */
  lids: Map<string, string>;
  phones: Map<string, string>;
  trusts: Map<string, Trust>;

  constructor(folder: string) {
    this.folder = folder;
    this.noise = generateKeyPair();
    this.identity = generateKeyPair();
    this.signed = signedPreKey(1, this.identity);
    this.registrationId = readBigEndian(randomBytes(2), 0, 2) % 16380 + 1;
    this.adv = randomBytes(32);
    this.preKeyIds = [];
    this.preKeySecrets = [];
    this.lids = new Map();
    this.phones = new Map();
    this.trusts = new Map();
  }
}

// Se escribe aparte y se cambia de golpe: un corte de luz no deja un fichero a medias.
function put(folder: string, name: string, data: string): Result<boolean, string> {
  const path: string = folder + "/" + name;
  const written = writeFileSync(path + ".tmp", data);
  if (!written.isOk()) return err<boolean>("no se puede escribir en " + folder + ": " + written.error().message);
  const moved = renameSync(path + ".tmp", path);
  return moved.isOk() ? ok(true) : err<boolean>("no se puede escribir en " + folder + ": " + moved.error().message);
}
function get(folder: string, name: string): string {
  if (!existsSync(folder + "/" + name)) return "";
  const data = readFileSync(folder + "/" + name);
  return data.isOk() ? data.value() : "";
}

function pairOf(secret: string): KeyPair {
  const known: Result<string, string> = x25519PublicKey(secret);
  return { publicKey: known.isOk() ? known.value() : "", privateKey: secret };
}

export function openStore(folder: string): Result<Store, string> {
  let out: Store = new Store(folder);
  if (!existsSync(folder + "/sessions")) {
    const made = mkdirSync(folder + "/sessions", { recursive: true });
    if (!made.isOk()) return err<Store>("no se puede crear " + folder + ": " + made.error().message);
  }
  if (spawnSync("chmod", ["700", folder]).status != 0) return err<Store>("no se puede proteger " + folder);
  const device: string = get(folder, "device");
  if (device.length == 0) {
    const saved: Result<boolean, string> = saveDevice(out);
    return saved.isOk() ? ok(out) : err<Store>(saved.error());
  }
  const parsed: Result<Fields, string> = parse(device);
  if (!parsed.isOk() || parsed.value().bytes(1).length != 32 || parsed.value().bytes(2).length != 32) return err<Store>(folder + "/device está dañado");
  const f: Fields = parsed.value();
  out.noise = pairOf(f.bytes(1));
  out.identity = pairOf(f.bytes(2));
  out.signed = { id: f.int(3), pair: pairOf(f.bytes(4)), signature: f.bytes(5) };
  out.registrationId = f.int(6);
  out.adv = f.bytes(7);
  out.me = f.bytes(8);
  out.lid = f.bytes(9);
  out.account = f.bytes(10);
  out.version = f.bytes(11);
  const keys: Result<Fields, string> = parse(get(folder, "prekeys"));
  if (keys.isOk()) {
    out.nextPreKey = Math.max(1, keys.value().int(1));
    for (const one of keys.value().all(2)) {
      const key: Result<Fields, string> = parse(one);
      if (key.isOk()) { out.preKeyIds.push(key.value().int(1)); out.preKeySecrets.push(key.value().bytes(2)); }
    }
  }
  const people: Result<Fields, string> = parse(get(folder, "contacts"));
  if (people.isOk()) {
    for (const one of people.value().all(1)) {
      const pair: Result<Fields, string> = parse(one);
      if (pair.isOk()) { out.lids.set(pair.value().bytes(1), pair.value().bytes(2)); out.phones.set(pair.value().bytes(2), pair.value().bytes(1)); }
    }
    for (const one of people.value().all(2)) {
      const trust: Result<Fields, string> = parse(one);
      if (trust.isOk()) out.trusts.set(trust.value().bytes(1), { token: trust.value().bytes(2), received: trust.value().int(3), sent: trust.value().int(4) });
    }
  }
  return ok(out);
}

export function saveDevice(s: constRef<Store>): Result<boolean, string> {
  let w: Writer = new Writer();
  w.bytes(1, s.noise.privateKey);
  w.bytes(2, s.identity.privateKey);
  w.int(3, s.signed.id);
  w.bytes(4, s.signed.pair.privateKey);
  w.bytes(5, s.signed.signature);
  w.int(6, s.registrationId);
  w.bytes(7, s.adv);
  w.some(8, s.me);
  w.some(9, s.lid);
  w.some(10, s.account);
  w.some(11, s.version);
  return put(s.folder, "device", w.out);
}

export function savePreKeys(s: constRef<Store>): Result<boolean, string> {
  let w: Writer = new Writer();
  w.int(1, s.nextPreKey);
  for (let i: number = 0; i < s.preKeyIds.length; i++) {
    let one: Writer = new Writer();
    one.int(1, s.preKeyIds[i]);
    one.bytes(2, s.preKeySecrets[i]);
    w.bytes(2, one.out);
  }
  return put(s.folder, "prekeys", w.out);
}

export function saveContacts(s: constRef<Store>): Result<boolean, string> {
  let w: Writer = new Writer();
  for (const [phone, lid] of s.lids) {
    let one: Writer = new Writer();
    one.bytes(1, phone);
    one.bytes(2, lid);
    w.bytes(1, one.out);
  }
  for (const [user, trust] of s.trusts) {
    let one: Writer = new Writer();
    one.bytes(1, user);
    one.bytes(2, trust.token);
    one.int(3, trust.received);
    one.int(4, trust.sent);
    w.bytes(2, one.out);
  }
  return put(s.folder, "contacts", w.out);
}

/** Claves nuevas de un uso, ya guardadas. */
export function newPreKeys(s: ref<Store>, count: number): Result<PreKey[], string> {
  let out: PreKey[] = [];
  for (let i: number = 0; i < count; i++) {
    const pair: KeyPair = generateKeyPair();
    // Los ids viajan en 3 bytes.
    if (s.nextPreKey > 16777214) s.nextPreKey = 1;
    out.push({ id: s.nextPreKey, pair: pair, signature: "" });
    s.preKeyIds.push(s.nextPreKey);
    s.preKeySecrets.push(pair.privateKey);
    s.nextPreKey = s.nextPreKey + 1;
  }
  const saved: Result<boolean, string> = savePreKeys(s);
  return saved.isOk() ? ok(out) : err<PreKey[]>(saved.error());
}
export function findPreKey(s: constRef<Store>, id: number): Optional<KeyPair> {
  const at: number = s.preKeyIds.indexOf(id);
  if (at < 0) return undefined;
  return pairOf(s.preKeySecrets[at]);
}
export function dropPreKey(s: ref<Store>, id: number): void {
  const at: number = s.preKeyIds.indexOf(id);
  if (at < 0) return;
  s.preKeyIds = [...s.preKeyIds.slice(0, at), ...s.preKeyIds.slice(at + 1)];
  s.preKeySecrets = [...s.preKeySecrets.slice(0, at), ...s.preKeySecrets.slice(at + 1)];
  savePreKeys(s);
}

// Un nombre de fichero no puede llevar cualquier cosa que mande el servidor.
function fileOf(name: string): string {
  const plain: boolean = name.split("").every((c: string): boolean => (c >= "0" && c <= "9") || c == "_" || c == ".");
  return "sessions/" + (plain && !name.startsWith(".") && name.length < 60 ? name : "x" + toHex(name).substring(0, 200));
}
export function hasSession(s: constRef<Store>, name: string): boolean { return existsSync(s.folder + "/" + fileOf(name)); }
export function readSession(s: constRef<Store>, name: string): Session { return loadSession(get(s.folder, fileOf(name))); }
export function writeSession(s: constRef<Store>, name: string, session: Session): Result<boolean, string> { return put(s.folder, fileOf(name), saveSession(session)); }
export function moveSession(s: constRef<Store>, from: string, to: string): void {
  if (hasSession(s, from) && !hasSession(s, to)) renameSync(s.folder + "/" + fileOf(from), s.folder + "/" + fileOf(to));
}
/** Las de todos los dispositivos de alguien: "123_1" borra 123_1.0, 123_1.5… */
export function dropSessions(s: constRef<Store>, user: string): void {
  const names = readdirSync(s.folder + "/sessions");
  if (!names.isOk()) return;
  for (const name of names.value()) if (name.startsWith(user + ".")) rmSync(s.folder + "/sessions/" + name);
}

/** Olvida la cuenta: hay que volver a vincular. */
export function eraseStore(folder: string): void {
  for (const name of ["device", "prekeys", "contacts"]) rmSync(folder + "/" + name);
  rmSync(folder + "/sessions", { recursive: true });
}
