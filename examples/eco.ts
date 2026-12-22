// Contesta «eco: …» a quien escriba. etsc run examples/eco.ts
import process from "estatic:process";
import { WhatsApp, qrLines } from "../whatsapp";

const opened = await WhatsApp.open({ folder: (process.env["HOME"] ?? ".") + "/.whatsapp-eco", name: "Eco", url: process.env["WHATSAPP_URL"], root: process.env["WHATSAPP_ROOT"], debug: (process.env["DEBUG"] ?? "").length > 0 });
if (!opened.isOk()) { print(opened.error()); process.exit(1); }
const wa: WhatsApp = opened.value();

while (true) {
  const event = await wa.next();
  if (event.kind == "") break;
  if (event.kind == "qr") {
    print("En el móvil: WhatsApp > Dispositivos vinculados > Vincular un dispositivo");
    for (const row of qrLines(event.text)) print(row);
  } else if (event.kind == "message") {
    const m = event.message;
    print((m.fromMe ? "yo a " + m.chat : m.name + " (" + m.sender + ")") + ": " + (m.kind == "text" ? m.text : "[" + m.kind + "] " + m.text));
    if (!m.fromMe && m.kind == "text") {
      const sent = await wa.sendText(m.chat, "eco: " + m.text, m);
      if (!sent.isOk()) print("no se ha enviado: " + sent.error());
    }
  } else print(event.kind + " " + event.text);
}
