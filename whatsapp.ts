// Cliente de WhatsApp en Estatic: se vincula al móvil con un código QR, como WhatsApp Web, y envía
// y recibe mensajes. No es una librería oficial de WhatsApp (ver README).
//
//   import { WhatsApp, qrLines } from "whatsapp/whatsapp";
//   const opened = await WhatsApp.open({ folder: "/home/yo/.mi-bot" });
//   const wa = opened.value();
//   while (true) {
//     const event = await wa.next();
//     if (event.kind == "") break;                          // se ha parado
//     if (event.kind == "qr") for (const row of qrLines(event.text)) print(row);
//     if (event.kind == "message" && !event.message.fromMe) await wa.sendText(event.message.chat, "¡Hola!");
//   }
import { State, Message, WhatsAppEvent, run, next, send, markRead, typing, wire, halt, logout } from "./src/client";
import { Store, openStore } from "./src/store";
import { textMessage, reactionMessage, messageKey } from "./src/messages";

export { Message, WhatsAppEvent } from "./src/client";
export { qrLines, qrRows } from "./src/qr";
export { toJid } from "./src/jid";

export interface WhatsAppOptions {
  /** Donde guarda las claves de la cuenta. Quien tenga esta carpeta puede usar tu WhatsApp. */
  folder: string;
  /** El nombre que se ve en el móvil, en Dispositivos vinculados. */
  name?: string;
  /** Escribe en stderr lo que se cruza con el servidor (sin el contenido de los mensajes). */
  debug?: boolean;
  /** Para las pruebas: otro servidor, y la clave (hexadecimal) que firma sus certificados. */
  url?: string;
  root?: string;
}

const forever: number = 10000000000;

/** Una cuenta. Las copias son la misma. */
export class WhatsApp {
  state: rc<State>;
  constructor(state: rc<State>) { this.state = state; }

  /** Abre la carpeta y empieza a conectarse. Lo que pasa después sale por next(). */
  static async open(options: WhatsAppOptions): Promise<Result<WhatsApp, string>> { return start(options); }

  /** Lo siguiente que ocurra (ver WhatsAppEvent). Con kind "", no ha pasado nada en `timeout` ms o se ha parado. */
  next(timeout: number = forever): Promise<WhatsAppEvent> { return next(this.state, timeout); }

  /** Manda un texto. `to`: un número con prefijo ("+34 600 11 12 22") o el `chat` de un mensaje. Devuelve su id.
   *  Con `about` contesta citando ese mensaje. */
  sendText(to: string, text: string, about?: Message): Promise<Result<string, string>> { return sendText(this.state, to, text, about); }
  /** Pone un emoji a un mensaje, o lo quita con "". */
  react(to: Message, emoji: string): Promise<Result<string, string>> { return react(this.state, to, emoji); }
  /** Pone las marcas azules. */
  markRead(chat: string, ids: string[]): Promise<boolean> { return markRead(this.state, chat, ids); }
  /** Enseña «escribiendo…», o lo quita. */
  typing(chat: string, on: boolean): Promise<boolean> { return typing(this.state, chat, on); }

  /** La cuenta vinculada, o "" si aún no hay ninguna. */
  account(): string { return this.state.store.me; }
  isReady(): boolean { return this.state.ready; }
  isStopped(): boolean { return this.state.stopped; }
  /** Se desconecta. La cuenta sigue vinculada para la próxima vez. */
  stop(): void { halt(this.state); }
  /** Desvincula este dispositivo y borra sus claves. */
  logout(): Promise<Result<boolean, string>> { return logout(this.state); }
}

function start(options: WhatsAppOptions): Result<WhatsApp, string> {
  const store: Result<Store, string> = openStore(options.folder);
  if (!store.isOk()) return err<WhatsApp>(store.error());
  const state: rc<State> = new State(store.value(), options.url ?? "wss://web.whatsapp.com/ws/chat", options.root ?? "", options.name ?? "Estatic");
  state.debug = options.debug ?? false;
  spawn(run(state));
  return ok(new WhatsApp(state));
}

async function sendText(s: rc<State>, to: string, text: string, about?: Message): Promise<Result<string, string>> {
  if (text.length == 0) return err<string>("el mensaje está vacío");
  let message: string = textMessage(text);
  if (about !== undefined) { const m: Message = about; message = textMessage(text, { id: m.id, sender: wire(s, m.sender), text: m.text }); }
  return await send(s, to, message, "text");
}
async function react(s: rc<State>, to: Message, emoji: string): Promise<Result<string, string>> {
  return await send(s, to.chat, reactionMessage(messageKey(wire(s, to.chat), to.id, to.fromMe), emoji, Date.now()), "reaction");
}
