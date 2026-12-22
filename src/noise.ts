// La conexión cifrada con el servidor: Noise XX (https://noiseprotocol.org) con X25519, AES-256-GCM
// y SHA-256, y la comprobación de que al otro lado está WhatsApp.
import { sha256, hkdfSha256, aesGcmEncrypt, aesGcmDecrypt, x25519, xeddsaVerify, timingSafeEqual, fromHex } from "estatic:crypto";
import { bigEndian, byte } from "./bytes";
import { dictionaryVersion } from "./tokens";
import { Fields, Writer, parse } from "./proto";
import { KeyPair, generateKeyPair } from "./signal";

/** La clave con la que WhatsApp firma los certificados de sus servidores. */
export const whatsappRoot: string = "142375574d0a587166aae71ebe516437c4a28b73e3695c6ce1f7f9545da8ee6b";
/** Lo primero que se manda: "WA", la versión del protocolo y la del diccionario. */
export function greeting(): string { return "WA" + byte(6) + byte(dictionaryVersion); }

function counterIv(counter: number): string { return byte(0).repeat(8) + bigEndian(counter, 4); }

export class Handshake {
  me: KeyPair;
  root: string;
  hash: string;
  salt: string;
  key: string;
  counter: number = 0;

  constructor(root: string) {
    this.me = generateKeyPair();
    this.root = root;
    const name: string = "Noise_XX_25519_AESGCM_SHA256" + byte(0).repeat(4);
    this.hash = sha256(name + greeting());
    this.salt = name;
    this.key = name;
  }
  authenticate(data: string): void { this.hash = sha256(this.hash + data); }
  /** "" si la clave del otro lado no vale: el cifrado que siga fallará. */
  mix(privateKey: string, publicKey: string): void {
    const secret: Result<string, string> = x25519(privateKey, publicKey);
    const keys: string = hkdfSha256(secret.isOk() ? secret.value() : "", this.salt, "", 64);
    this.salt = keys.substring(0, 32);
    this.key = keys.substring(32, 64);
    this.counter = 0;
  }
  encrypt(plain: string): string {
    const sealed: string = aesGcmEncrypt(this.key, counterIv(this.counter), plain, this.hash).value();
    this.counter = this.counter + 1;
    this.authenticate(sealed);
    return sealed;
  }
  decrypt(sealed: string): Result<string, string> {
    const plain: Result<string, string> = aesGcmDecrypt(this.key, counterIv(this.counter), sealed, this.hash);
    this.counter = this.counter + 1;
    this.authenticate(sealed);
    return plain;
  }

  /** El primer mensaje. */
  hello(): string {
    this.authenticate(this.me.publicKey);
    let inner: Writer = new Writer();
    inner.bytes(1, this.me.publicKey);
    let out: Writer = new Writer();
    out.bytes(2, inner.out);
    return out.out;
  }

  /** La respuesta a lo que contesta el servidor: quiénes somos (`payload`), cifrado. `now` en segundos. */
  finish(answer: string, device: KeyPair, payload: string, now: number): Result<string, string> {
    const parsed: Result<Fields, string> = parse(answer);
    if (!parsed.isOk()) return err<string>(parsed.error());
    const hello: Fields = parsed.value().message(3);
    const ephemeral: string = hello.bytes(1);
    if (ephemeral.length != 32) return err<string>("respuesta incompleta del servidor");
    this.authenticate(ephemeral);
    this.mix(this.me.privateKey, ephemeral);
    const known: Result<string, string> = this.decrypt(hello.bytes(2));
    if (!known.isOk() || known.value().length != 32) return err<string>("el servidor no ha probado quién es");
    this.mix(this.me.privateKey, known.value());
    const certificate: Result<string, string> = this.decrypt(hello.bytes(3));
    if (!certificate.isOk()) return err<string>("el servidor no ha probado quién es");
    const problem: string = checkCertificate(certificate.value(), known.value(), fromHex(this.root).value(), now);
    if (problem.length > 0) return err<string>(problem);
    let inner: Writer = new Writer();
    inner.bytes(1, this.encrypt(device.publicKey));
    this.mix(device.privateKey, ephemeral);
    inner.bytes(2, this.encrypt(payload));
    let out: Writer = new Writer();
    out.bytes(4, inner.out);
    return ok(out.out);
  }
}

// WhatsApp firma un certificado intermedio, y este el del servidor. "" si todo cuadra.
function checkCertificate(data: string, serverKey: string, root: string, now: number): string {
  const parsed: Result<Fields, string> = parse(data);
  if (!parsed.isOk()) return "certificado de WhatsApp ilegible";
  const leaf: Fields = parsed.value().message(1);
  const middle: Fields = parsed.value().message(2);
  if (!xeddsaVerify(root, middle.bytes(1), middle.bytes(2))) return "el servidor no es de WhatsApp (certificado intermedio)";
  const middleDetails: Fields = middle.message(1);
  if (middleDetails.int(2) != 0 || !xeddsaVerify(middleDetails.bytes(3), leaf.bytes(1), leaf.bytes(2))) return "el servidor no es de WhatsApp (certificado)";
  const leafDetails: Fields = leaf.message(1);
  if (leafDetails.int(2) != middleDetails.int(1) || !timingSafeEqual(leafDetails.bytes(3), serverKey)) return "el certificado no es de este servidor";
  for (const one of [middleDetails, leafDetails]) if (now < one.int(4) || now > one.int(5)) return "el certificado del servidor ha caducado (o el reloj de este equipo está mal)";
  return "";
}

/** El cifrado de la conexión ya abierta: una clave y un contador por sentido. */
export class Channel {
  writeKey: string;
  readKey: string;
  written: number = 0;
  read: number = 0;
  constructor(salt: string) {
    const keys: string = hkdfSha256("", salt, "", 64);
    this.writeKey = keys.substring(0, 32);
    this.readKey = keys.substring(32, 64);
  }
  seal(plain: string): string {
    const out: string = aesGcmEncrypt(this.writeKey, counterIv(this.written), plain).value();
    this.written = this.written + 1;
    return out;
  }
  open(sealed: string): Result<string, string> {
    const out: Result<string, string> = aesGcmDecrypt(this.readKey, counterIv(this.read), sealed);
    this.read = this.read + 1;
    return out;
  }
}

/** Cada trama lleva delante su longitud, en 3 bytes. */
export function framed(data: string): string { return bigEndian(data.length, 3) + data; }
