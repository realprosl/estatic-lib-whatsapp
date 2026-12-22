// El cliente, manejado por stdin y stdout para tests/whatsapp.test.mjs. Uso: bot <url> <raíz> <carpeta>
import process from "estatic:process";
import { WhatsApp, WhatsAppEvent, Message } from "../whatsapp";

const opened = await WhatsApp.open({ folder: process.argv[4], name: "Prueba", url: process.argv[2], root: process.argv[3], debug: true });
if (!opened.isOk()) { print("fallo\t" + opened.error()); process.exit(1); }
const wa: WhatsApp = opened.value();
let last: Message[] = [];

function show(parts: string[]): void { print(parts.map((part: string): string => part.replaceAll("\t", " ").replaceAll("\n", "\\n")).join("\t")); }

async function send(to: string, text: string): Promise<void> {
  const done = await wa.sendText(to, text);
  show(done.isOk() ? ["sent", done.value(), text] : ["notsent", done.error(), text]);
}
async function answer(text: string): Promise<void> {
  const about: Message = last[last.length - 1];
  const done = await wa.sendText(about.chat, text, about);
  show(done.isOk() ? ["sent", done.value(), text] : ["notsent", done.error(), text]);
}
async function react(emoji: string): Promise<void> { const done = await wa.react(last[last.length - 1], emoji); show([done.isOk() ? "sent" : "notsent", "", emoji]); }
async function read(): Promise<void> { const m: Message = last[last.length - 1]; await wa.typing(m.chat, true); await wa.markRead(m.chat, [m.id, "OTRO"]); }

async function listen(): Promise<void> {
  while (true) {
    const event: WhatsAppEvent = await wa.next();
    if (event.kind.length == 0) break;
    const m: Message = event.message;
    if (event.kind == "message") { last.push(m); show(["message", m.id, m.chat, m.sender, m.fromMe ? "yo" : m.name, "" + m.time, m.kind, m.text, m.about, m.edited ? "editado" : ""]); }
    else show([event.kind, event.text, m.id, m.chat]);
  }
  print("fin");
  process.exit(0);
}

let input: string = "";
process.stdin.on("data", (chunk: string) => {
  input = input + chunk;
  while (input.includes("\n")) {
    const end: number = input.indexOf("\n");
    const p: string[] = input.substring(0, end).split("\t");
    input = input.substring(end + 1);
    if (p[0] == "send") spawn(send(p[1], p[2]));
    if (p[0] == "answer") spawn(answer(p[1]));
    if (p[0] == "react") spawn(react(p[1]));
    if (p[0] == "read") spawn(read());
    if (p[0] == "stop") wa.stop();
  }
});
await listen();
