// Direcciones de WhatsApp: "34600111222@s.whatsapp.net" (un número), "123@lid" (su identidad
// interna), "34600111222:5@s.whatsapp.net" (su dispositivo 5), "...@g.us" (un grupo).

export const userServer: string = "s.whatsapp.net";
export const lidServer: string = "lid";
export const groupServer: string = "g.us";
export const hostedServer: string = "hosted";
export const hostedLidServer: string = "hosted.lid";

export class Jid {
  user: string = "";
  device: number = 0;
  server: string = "";
}

function digits(text: string): number {
  let out: number = 0;
  for (let i: number = 0; i < text.length; i++) out = out * 10 + (text.charCodeAt(i) - 48);
  return out;
}
function isNumber(text: string): boolean { return text.length > 0 && text.length < 16 && text.split("").every((c: string): boolean => c >= "0" && c <= "9"); }

export function parseJid(text: string): Jid {
  let out: Jid = new Jid();
  const at: number = text.indexOf("@");
  if (at < 0) { out.server = text; return out; }
  out.server = text.substring(at + 1);
  out.user = text.substring(0, at);
  const colon: number = out.user.indexOf(":");
  if (colon >= 0 && isNumber(out.user.substring(colon + 1))) {
    out.device = digits(out.user.substring(colon + 1));
    out.user = out.user.substring(0, colon);
  }
  return out;
}

export function makeJid(user: string, server: string, device: number = 0): string {
  return user + (device > 0 ? ":" + device : "") + "@" + server;
}
/** La persona, sin el dispositivo. */
export function bareJid(jid: string): string { const j: Jid = parseJid(jid); return makeJid(j.user, plainServer(j.server)); }
/** Las cuentas alojadas por Meta son de la misma persona. */
export function plainServer(server: string): string { return server == hostedServer ? userServer : server == hostedLidServer ? lidServer : server; }
export function isGroup(jid: string): boolean { return jid.endsWith("@" + groupServer); }
export function isLid(jid: string): boolean { return jid.endsWith("@" + lidServer) || jid.endsWith("@" + hostedLidServer); }
export function isUser(jid: string): boolean { return jid.endsWith("@" + userServer) || jid.endsWith("@" + hostedServer); }

/** El dominio que llevan en binario las direcciones con dispositivo. */
export function domainOf(server: string): number { return server == lidServer ? 1 : server == hostedServer ? 128 : server == hostedLidServer ? 129 : 0; }
export function serverOf(domain: number): string { return domain == 1 ? lidServer : domain == 128 ? hostedServer : domain == 129 ? hostedLidServer : userServer; }

/** Con quién es una sesión de Signal: "usuario.dispositivo", y el dominio si no es un número. */
export function sessionName(jid: string): string {
  const j: Jid = parseJid(jid);
  const domain: number = domainOf(j.server);
  return j.user + (domain > 0 ? "_" + domain : "") + "." + j.device;
}

/** De lo que escribe una persona ("+34 600 11 12 22" o una dirección) a una dirección. "" si no vale. */
export function toJid(text: string): string {
  const clean: string = text.trim();
  if (clean.includes("@")) return clean;
  const phone: string = clean.split("").filter((c: string): boolean => c >= "0" && c <= "9").join("");
  const other: string[] = clean.split("").filter((c: string): boolean => !"0123456789+-(). ".includes(c));
  return phone.length >= 7 && phone.length <= 15 && other.length == 0 ? makeJid(phone, userServer) : "";
}
