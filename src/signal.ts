// Protocolo Signal, versión 3: el cifrado de extremo a extremo de WhatsApp. Acuerdo de claves X3DH
// (https://signal.org/docs/specifications/x3dh/) y doble trinquete
// (https://signal.org/docs/specifications/doubleratchet/).
//
// Aquí no se guarda nada: cada función recibe la sesión y las claves, y cambia la sesión que se le
// pasa. Al descifrar solo la cambia si todo ha ido bien, así que un mensaje falso no la estropea.
import { randomBytes, hkdfSha256, hmacSha256, timingSafeEqual, aesCbcEncrypt, aesCbcDecrypt, x25519, x25519PublicKey, xeddsaSign, xeddsaVerify } from "estatic:crypto";
import { byte } from "./bytes";
import { Writer, Fields, parse } from "./proto";

/** Las claves públicas viajan con un 5 delante (curva 25519); aquí se guardan sin él. */
export interface KeyPair { publicKey: string; privateKey: string }
export interface PreKey { id: number; pair: KeyPair; signature: string }

export function generateKeyPair(): KeyPair {
  const privateKey: string = randomBytes(32);
  return { publicKey: x25519PublicKey(privateKey).value(), privateKey: privateKey };
}
export function typed(publicKey: string): string { return byte(5) + publicKey; }
// Sin el 5; "" si no es una clave.
function untyped(key: string): string { return key.length == 33 && key.charCodeAt(0) == 5 ? key.substring(1) : ""; }

export function signedPreKey(id: number, identity: KeyPair): PreKey {
  const pair: KeyPair = generateKeyPair();
  return { id: id, pair: pair, signature: xeddsaSign(identity.privateKey, typed(pair.publicKey)).value() };
}

/** Lo que publica un dispositivo para que le escriban. preKeyId es -1 si no le quedan claves de un uso. */
export interface Bundle { registrationId: number; identity: string; signedId: number; signedKey: string; signature: string; preKeyId: number; preKey: string }

// Claves de mensajes que se saltaron y pueden llegar más tarde.
const maxSkipped: number = 2000;
const maxForward: number = 25000;
const maxReceivers: number = 5;
const maxArchived: number = 20;

export class Chain {
  /** La clave pública del trinquete a la que pertenece. */
  ratchet: string = "";
  key: string = "";
  counter: number = 0;
  skippedCounters: number[];
  skippedKeys: string[];
  constructor() { this.skippedCounters = []; this.skippedKeys = []; }
}

export class SessionState {
  remoteIdentity: string = "";
  rootKey: string = "";
  ratchetPublic: string = "";
  ratchetPrivate: string = "";
  sendKey: string = "";
  sendCounter: number = 0;
  previousCounter: number = 0;
  receivers: Chain[];
  /** La clave con la que se abrió: distingue dos sesiones con la misma persona. */
  baseKey: string = "";
  /** Hasta que contesten, cada mensaje lleva lo necesario para abrir la sesión. */
  pending: boolean = false;
  /** -1: ninguna. */
  pendingPreKeyId: number;
  pendingSignedId: number = 0;
  constructor() { this.receivers = []; this.pendingPreKeyId = -1; }
}

/** Las sesiones con un dispositivo: la primera es la que se usa; las demás, para lo que llegue tarde. */
export class Session {
  states: SessionState[];
  constructor() { this.states = []; }
}

export interface Cipher { data: string; opening: boolean }

function agree(privateKey: string, publicKey: string): string {
  const secret: Result<string, string> = x25519(privateKey, publicKey);
  return secret.isOk() ? secret.value() : "";
}

interface Step { rootKey: string; chainKey: string }
function rootStep(rootKey: string, secret: string): Step {
  const keys: string = hkdfSha256(secret, rootKey, "WhisperRatchet", 64);
  return { rootKey: keys.substring(0, 32), chainKey: keys.substring(32, 64) };
}
function messageKey(chainKey: string): string { return hmacSha256(chainKey, "\x01"); }
function nextChainKey(chainKey: string): string { return hmacSha256(chainKey, "\x02"); }

function archive(session: ref<Session>, fresh: SessionState): void {
  session.states = [fresh, ...session.states.slice(0, maxArchived)];
}

/** Abre una sesión para escribir a un dispositivo con las claves que publica. */
export function openSession(session: ref<Session>, me: KeyPair, bundle: Bundle): Result<boolean, string> {
  if (bundle.identity.length != 32 || bundle.signedKey.length != 32) return err<boolean>("claves del destinatario no válidas");
  if (!xeddsaVerify(bundle.identity, typed(bundle.signedKey), bundle.signature)) return err<boolean>("la firma de las claves del destinatario no es válida");
  const base: KeyPair = generateKeyPair();
  const one: string = agree(me.privateKey, bundle.signedKey);
  const two: string = agree(base.privateKey, bundle.identity);
  const three: string = agree(base.privateKey, bundle.signedKey);
  const four: string = bundle.preKeyId >= 0 ? agree(base.privateKey, bundle.preKey) : "";
  if (one.length == 0 || two.length == 0 || three.length == 0 || (bundle.preKeyId >= 0 && four.length == 0)) return err<boolean>("claves del destinatario no válidas");
  const keys: string = hkdfSha256(byte(255).repeat(32) + one + two + three + four, "", "WhisperText", 64);
  const ratchet: KeyPair = generateKeyPair();
  const step: Step = rootStep(keys.substring(0, 32), agree(ratchet.privateKey, bundle.signedKey));
  let state: SessionState = new SessionState();
  let first: Chain = new Chain();
  first.ratchet = bundle.signedKey;
  first.key = keys.substring(32, 64);
  state.remoteIdentity = bundle.identity;
  state.rootKey = step.rootKey;
  state.sendKey = step.chainKey;
  state.ratchetPublic = ratchet.publicKey;
  state.ratchetPrivate = ratchet.privateKey;
  state.receivers = [first];
  state.baseKey = base.publicKey;
  state.pending = true;
  state.pendingPreKeyId = bundle.preKeyId;
  state.pendingSignedId = bundle.signedId;
  archive(session, state);
  return ok(true);
}

interface MessageKeys { cipher: string; mac: string; iv: string }
function messageKeys(seed: string): MessageKeys {
  const keys: string = hkdfSha256(seed, "", "WhisperMessageKeys", 80);
  return { cipher: keys.substring(0, 32), mac: keys.substring(32, 64), iv: keys.substring(64, 80) };
}
// Versión 3 (la actual) y 3 (la mínima), en un byte.
const version: string = "\x33";
function macOf(key: string, sender: string, receiver: string, message: string): string {
  return hmacSha256(key, typed(sender) + typed(receiver) + message).substring(0, 8);
}

export function encryptMessage(session: ref<Session>, me: KeyPair, registrationId: number, plain: string): Result<Cipher, string> {
  if (session.states.length == 0) return err<Cipher>("no hay sesión");
  let state: SessionState = session.states[0];
  if (state.sendKey.length == 0) return err<Cipher>("la sesión no puede enviar");
  const keys: MessageKeys = messageKeys(messageKey(state.sendKey));
  const body: Result<string, string> = aesCbcEncrypt(keys.cipher, keys.iv, plain);
  if (!body.isOk()) return err<Cipher>(body.error());
  let inner: Writer = new Writer();
  inner.bytes(1, typed(state.ratchetPublic));
  inner.int(2, state.sendCounter);
  inner.int(3, state.previousCounter);
  inner.bytes(4, body.value());
  const message: string = version + inner.out;
  const sealed: string = message + macOf(keys.mac, me.publicKey, state.remoteIdentity, message);
  state.sendKey = nextChainKey(state.sendKey);
  state.sendCounter = state.sendCounter + 1;
  session.states[0] = state;
  if (!state.pending) return ok({ data: sealed, opening: false });
  let outer: Writer = new Writer();
  if (state.pendingPreKeyId >= 0) outer.int(1, state.pendingPreKeyId);
  outer.bytes(2, typed(state.baseKey));
  outer.bytes(3, typed(me.publicKey));
  outer.bytes(4, sealed);
  outer.int(5, registrationId);
  outer.int(6, state.pendingSignedId);
  return ok({ data: version + outer.out, opening: true });
}

function goodVersion(data: string): boolean { return data.length > 0 && Math.floor(data.charCodeAt(0) / 16) == 3; }

// Avanza la cadena hasta `counter` guardando las claves que se saltan.
function advance(chain: ref<Chain>, counter: number): boolean {
  if (counter - chain.counter > maxForward) return false;
  while (chain.counter < counter) {
    chain.skippedCounters.push(chain.counter);
    chain.skippedKeys.push(messageKey(chain.key));
    chain.key = nextChainKey(chain.key);
    chain.counter = chain.counter + 1;
  }
  const extra: number = chain.skippedCounters.length - maxSkipped;
  if (extra > 0) { chain.skippedCounters = chain.skippedCounters.slice(extra); chain.skippedKeys = chain.skippedKeys.slice(extra); }
  return true;
}

function receiverIndex(state: constRef<SessionState>, ratchet: string): number {
  for (let i: number = 0; i < state.receivers.length; i++) if (state.receivers[i].ratchet == ratchet) return i;
  return -1;
}

/** El error de un mensaje que ya se descifró antes: no hay que pedirlo otra vez. */
export const duplicated: string = "mensaje repetido";

// Trabaja sobre `state`, que es una copia: quien llama la guarda solo si sale bien.
function decryptWith(state: ref<SessionState>, me: KeyPair, data: string): Result<string, string> {
  const message: string = data.substring(0, data.length - 8);
  const parsed: Result<Fields, string> = parse(message.substring(1));
  if (!parsed.isOk()) return err<string>(parsed.error());
  const fields: Fields = parsed.value();
  const ratchet: string = untyped(fields.bytes(1));
  const counter: number = fields.int(2);
  if (ratchet.length == 0 || !fields.has(2) || !fields.has(4)) return err<string>("mensaje incompleto");
  let at: number = receiverIndex(state, ratchet);
  if (at < 0) {
    // Una clave nueva del otro lado: gira el trinquete, primero para recibir y luego para enviar.
    const received: Step = rootStep(state.rootKey, agree(state.ratchetPrivate, ratchet));
    let fresh: Chain = new Chain();
    fresh.ratchet = ratchet;
    fresh.key = received.chainKey;
    state.receivers.push(fresh);
    if (state.receivers.length > maxReceivers) state.receivers = state.receivers.slice(state.receivers.length - maxReceivers);
    const mine: KeyPair = generateKeyPair();
    const secret: string = agree(mine.privateKey, ratchet);
    if (secret.length == 0) return err<string>("clave no válida");
    const sent: Step = rootStep(received.rootKey, secret);
    state.rootKey = sent.rootKey;
    state.sendKey = sent.chainKey;
    state.previousCounter = state.sendCounter;
    state.sendCounter = 0;
    state.ratchetPublic = mine.publicKey;
    state.ratchetPrivate = mine.privateKey;
    at = state.receivers.length - 1;
  }
  let chain: Chain = state.receivers[at];
  let seed: string = "";
  if (counter < chain.counter) {
    const saved: number = chain.skippedCounters.indexOf(counter);
    if (saved < 0) return err<string>(duplicated);
    seed = chain.skippedKeys[saved];
    chain.skippedCounters = chain.skippedCounters.filter((value: number): boolean => value != counter);
    chain.skippedKeys = [...chain.skippedKeys.slice(0, saved), ...chain.skippedKeys.slice(saved + 1)];
  } else {
    if (!advance(chain, counter)) return err<string>("mensaje demasiado adelantado");
    seed = messageKey(chain.key);
    chain.key = nextChainKey(chain.key);
    chain.counter = chain.counter + 1;
  }
  const keys: MessageKeys = messageKeys(seed);
  if (!timingSafeEqual(macOf(keys.mac, state.remoteIdentity, me.publicKey, message), data.substring(data.length - 8))) return err<string>("el mensaje no es de esta sesión");
  const plain: Result<string, string> = aesCbcDecrypt(keys.cipher, keys.iv, fields.bytes(4));
  if (!plain.isOk()) return err<string>(plain.error());
  state.receivers[at] = chain;
  // Si ha contestado, ya tiene la sesión.
  state.pending = false;
  return ok(plain.value());
}

/** Descifra un mensaje normal ("msg") con la sesión que toque. */
export function decryptMessage(session: ref<Session>, me: KeyPair, data: string): Result<string, string> {
  if (!goodVersion(data) || data.length < 10) return err<string>("versión de mensaje desconocida");
  if (session.states.length == 0) return err<string>("no hay sesión");
  let problem: string = "";
  for (let i: number = 0; i < session.states.length; i++) {
    let copy: SessionState = session.states[i];
    const plain: Result<string, string> = decryptWith(copy, me, data);
    if (plain.isOk()) {
      // La que funciona pasa a ser la primera.
      session.states = [copy, ...session.states.slice(0, i), ...session.states.slice(i + 1)];
      return ok(plain.value());
    }
    // Un repetido es un repetido aunque no sea de otra sesión.
    if (problem.length == 0 || plain.error() == duplicated) problem = plain.error();
  }
  return err<string>(problem);
}

/** Un mensaje que abre sesión ("pkmsg"). Dice qué claves nuestras usa: hay que buscarlas para descifrarlo. */
export interface Opening { registrationId: number; preKeyId: number; signedId: number; baseKey: string; identity: string; message: string }

export function readOpening(data: string): Result<Opening, string> {
  if (!goodVersion(data)) return err<Opening>("versión de mensaje desconocida");
  const parsed: Result<Fields, string> = parse(data.substring(1));
  if (!parsed.isOk()) return err<Opening>(parsed.error());
  const f: Fields = parsed.value();
  const out: Opening = { registrationId: f.int(5), preKeyId: f.has(1) ? f.int(1) : -1, signedId: f.int(6), baseKey: untyped(f.bytes(2)), identity: untyped(f.bytes(3)), message: f.bytes(4) };
  if (out.baseKey.length == 0 || out.identity.length == 0 || out.message.length < 10) return err<Opening>("mensaje de apertura incompleto");
  return ok(out);
}

/** Si la sesión que abre este mensaje ya está abierta (llegan varios hasta que se contesta). */
export function alreadyOpen(session: constRef<Session>, opening: Opening): boolean {
  return session.states.some((state: SessionState): boolean => state.baseKey == opening.baseKey && state.remoteIdentity == opening.identity);
}

/** Descifra un mensaje de apertura. `preKey` es la clave de un uso que pide, si pide alguna. */
export function decryptOpening(session: ref<Session>, me: KeyPair, opening: Opening, signed: KeyPair, preKey: Optional<KeyPair>): Result<string, string> {
  if (alreadyOpen(session, opening)) return decryptMessage(session, me, opening.message);
  const one: string = agree(signed.privateKey, opening.identity);
  const two: string = agree(me.privateKey, opening.baseKey);
  const three: string = agree(signed.privateKey, opening.baseKey);
  const four: string = preKey === undefined ? "" : agree(preKey.privateKey, opening.baseKey);
  if (one.length == 0 || two.length == 0 || three.length == 0) return err<string>("claves no válidas");
  const keys: string = hkdfSha256(byte(255).repeat(32) + one + two + three + four, "", "WhisperText", 64);
  let state: SessionState = new SessionState();
  state.remoteIdentity = opening.identity;
  state.rootKey = keys.substring(0, 32);
  state.sendKey = keys.substring(32, 64);
  state.ratchetPublic = signed.publicKey;
  state.ratchetPrivate = signed.privateKey;
  state.baseKey = opening.baseKey;
  const plain: Result<string, string> = decryptWith(state, me, opening.message);
  if (!plain.isOk()) return err<string>(plain.error());
  archive(session, state);
  return ok(plain.value());
}

// --- Guardar y leer una sesión ---

function saveChain(chain: constRef<Chain>): string {
  let w: Writer = new Writer();
  w.bytes(1, chain.ratchet);
  w.bytes(2, chain.key);
  w.int(3, chain.counter);
  for (let i: number = 0; i < chain.skippedCounters.length; i++) { w.int(4, chain.skippedCounters[i]); w.bytes(5, chain.skippedKeys[i]); }
  return w.out;
}
function loadChain(data: string): Chain {
  let out: Chain = new Chain();
  const parsed: Result<Fields, string> = parse(data);
  if (!parsed.isOk()) return out;
  const f: Fields = parsed.value();
  out.ratchet = f.bytes(1);
  out.key = f.bytes(2);
  out.counter = f.int(3);
  for (let i: number = 0; i < f.numbers.length; i++) if (f.numbers[i] == 4) out.skippedCounters.push(f.ints[i]);
  out.skippedKeys = f.all(5);
  return out;
}

export function saveSession(session: constRef<Session>): string {
  let all: Writer = new Writer();
  for (const state of session.states) {
    let w: Writer = new Writer();
    w.bytes(1, state.remoteIdentity);
    w.bytes(2, state.rootKey);
    w.bytes(3, state.ratchetPublic);
    w.bytes(4, state.ratchetPrivate);
    w.bytes(5, state.sendKey);
    w.int(6, state.sendCounter);
    w.int(7, state.previousCounter);
    w.bytes(8, state.baseKey);
    w.bool(9, state.pending);
    if (state.pendingPreKeyId >= 0) w.int(10, state.pendingPreKeyId);
    w.int(11, state.pendingSignedId);
    for (const chain of state.receivers) w.bytes(12, saveChain(chain));
    all.bytes(1, w.out);
  }
  return all.out;
}

export function loadSession(data: string): Session {
  let out: Session = new Session();
  const parsed: Result<Fields, string> = parse(data);
  if (!parsed.isOk()) return out;
  for (const one of parsed.value().all(1)) {
    const read: Result<Fields, string> = parse(one);
    if (!read.isOk()) continue;
    const f: Fields = read.value();
    let state: SessionState = new SessionState();
    state.remoteIdentity = f.bytes(1);
    state.rootKey = f.bytes(2);
    state.ratchetPublic = f.bytes(3);
    state.ratchetPrivate = f.bytes(4);
    state.sendKey = f.bytes(5);
    state.sendCounter = f.int(6);
    state.previousCounter = f.int(7);
    state.baseKey = f.bytes(8);
    state.pending = f.bool(9);
    state.pendingPreKeyId = f.has(10) ? f.int(10) : -1;
    state.pendingSignedId = f.int(11);
    for (const chain of f.all(12)) state.receivers.push(loadChain(chain));
    out.states.push(state);
  }
  return out;
}
