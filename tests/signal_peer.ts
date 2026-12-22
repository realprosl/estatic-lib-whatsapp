// Un extremo del protocolo Signal que se maneja por stdin, para enfrentarlo a otra
// implementación (tests/signal.mjs). Una orden por línea, con los bytes en hexadecimal.
import process from "estatic:process";
import { readFileSync } from "estatic:fs";
import { parseInt } from "estatic:number";
import { toHex, fromHex } from "estatic:crypto";
import { KeyPair, PreKey, Bundle, Session, Opening, generateKeyPair, signedPreKey, openSession, encryptMessage, decryptMessage, readOpening, decryptOpening, saveSession, loadSession } from "../src/signal";

const me: KeyPair = generateKeyPair();
const signed: PreKey = signedPreKey(7, me);
const once: KeyPair = generateKeyPair();
let session: Session = new Session();

function hex(text: string): string { return fromHex(text).value(); }

function answer(line: string): string {
  const p: string[] = line.split(" ");
  // Cada paso pasa por el disco: lo guardado tiene que bastar.
  session = loadSession(saveSession(session));
  if (p[0] == "keys") return [me.publicKey, signed.pair.publicKey, signed.signature, once.publicKey].map(toHex).join(" ");
  if (p[0] == "open") {
    const bundle: Bundle = { registrationId: 1, identity: hex(p[1]), signedId: parseInt(p[2]), signedKey: hex(p[3]), signature: hex(p[4]), preKeyId: parseInt(p[5]), preKey: p.length > 6 ? hex(p[6]) : "" };
    const done = openSession(session, me, bundle);
    return done.isOk() ? "ok" : "error " + done.error();
  }
  if (p[0] == "encrypt") {
    const out = encryptMessage(session, me, 1234, hex(p[1]));
    return out.isOk() ? (out.value().opening ? "pkmsg " : "msg ") + toHex(out.value().data) : "error " + out.error();
  }
  if (p[0] == "pkmsg") {
    const opening = readOpening(hex(p[1]));
    if (!opening.isOk()) return "error " + opening.error();
    const o: Opening = opening.value();
    if (o.signedId != 7) return "error otra clave firmada";
    const key: Optional<KeyPair> = o.preKeyId == 9 ? once : undefined;
    const plain = decryptOpening(session, me, o, signed.pair, key);
    return plain.isOk() ? "ok " + toHex(plain.value()) : "error " + plain.error();
  }
  const plain = decryptMessage(session, me, hex(p[1]));
  return plain.isOk() ? "ok " + toHex(plain.value()) : "error " + plain.error();
}

let input: string = "";
process.stdin.on("data", (chunk: string) => {
  input = input + chunk;
  while (input.includes("\n")) {
    const end: number = input.indexOf("\n");
    const line: string = input.substring(0, end);
    input = input.substring(end + 1);
    print(answer(line));
  }
});
