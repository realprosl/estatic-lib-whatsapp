// Lo que no necesita servidor. Sale con 1 si algo falla.
import process from "estatic:process";
import { sha256, toHex, fromHex } from "estatic:crypto";
import { qrRows, qrLines } from "../src/qr";
import { toJid, bareJid, sessionName, parseJid } from "../src/jid";
import { node, encode, decode, describe } from "../src/node";
import { parse } from "../src/proto";
import { pad, unpad } from "../src/messages";

let failures: number = 0;
function equal(what: string, got: string, expected: string): void {
  if (got == expected) return;
  failures = failures + 1;
  print("FALLO " + what + ": " + got + " y no " + expected);
}
// Huellas de códigos comparados módulo a módulo con los de OpenCV, y leídos con su lector.
function qrDigest(size: number): string {
  const text: string = "https://wa.me/settings#2@Aa+/=".repeat(100).substring(0, size);
  return toHex(sha256(qrRows(text).map((row: boolean[]): string => row.map((dark: boolean): string => dark ? "1" : "0").join("")).join("\n"))).substring(0, 16);
}
equal("qr de 17", qrDigest(17), "015cc48ef9f28e5b");
equal("qr de 134", qrDigest(134), "bc5bd83af043adb5");
equal("qr de 300", qrDigest(300), "8302ed50ca916809");
equal("qr que no cabe", "" + qrRows("x".repeat(2954)).length, "0");
equal("filas de un qr", "" + qrLines("hola").length, "13");

equal("número", toJid(" +34 (600) 11-12.22 "), "34600111222@s.whatsapp.net");
equal("no es un número", toJid("ana") + toJid("12") + toJid("600x111222"), "");
equal("persona", bareJid("34600111222:5@hosted"), "34600111222@s.whatsapp.net");
equal("sesión", sessionName("99:3@lid") + " " + sessionName("34@s.whatsapp.net"), "99_1.3 34.0");
equal("dispositivo", "" + parseJid("34:7@s.whatsapp.net").device, "7");

const order = node("iq", ["id", "1.2-3", "to", "34600111222:5@s.whatsapp.net", "vacío", "", "hex", "ABC", "año", "ñ"], [node("query")]);
const text: string = "<iq id=\"1.2-3\" to=\"34600111222:5@s.whatsapp.net\" hex=\"ABC\" año=\"ñ\"><query/></iq>";
equal("nodo", describe(order), text);
const back = decode(encode(order));
equal("nodo, ida y vuelta", back.isOk() ? describe(back.value()) : back.error(), text);
// Nada que mande el servidor puede tumbar el programa: ni cortado, ni con cualquier byte cambiado.
const bytes: string = encode(order);
for (let i: number = 0; i < bytes.length; i++) {
  if (decode(bytes.substring(0, i)).isOk()) equal("nodo cortado en " + i, "vale", "error");
  for (const other of ["00", "7f", "f7", "f8", "f9", "fa", "fc", "fe", "ff"]) decode(bytes.substring(0, i) + fromHex(other).value() + bytes.substring(i + 1));
}
for (const bad of ["08", "0a05aa", "0affffffffffffffffff01", "ffffffffffffffffffffff", "03"]) equal("protobuf " + bad, parse(fromHex(bad).value()).isOk() ? "vale" : "error", "error");
for (let i: number = 0; i < 200; i++) if (unpad(pad("hola")).value() != "hola") equal("relleno", "mal", "bien");
equal("relleno falso", unpad("hola").isOk() || unpad("").isOk() || unpad("a\x05").isOk() ? "vale" : "error", "error");

if (failures > 0) process.exit(1);
print("unit: todo bien");
