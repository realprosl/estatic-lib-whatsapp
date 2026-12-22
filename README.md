# whatsapp

Cliente de WhatsApp para [Estatic](https://github.com/realprosl/estatic_ts). Se vincula al móvil con
un código QR, como WhatsApp Web, y envía y recibe mensajes. Escrito entero en Estatic: el protocolo,
el cifrado de extremo a extremo y el QR. No necesita Node ni un navegador.

> **No es una librería oficial.** WhatsApp no la ha aprobado y puede bloquear los números que usen
> clientes así. Prueba con un número secundario, no mandes mensajes en masa ni a quien no te conoce.
> La vía oficial para empresas es la [Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api).

## Estado

Probada de principio a fin contra un servidor de mentira, y el cifrado contra otra implementación.
**Aún no se ha probado con el WhatsApp de verdad.**

| Hecho | Falta |
|---|---|
| Vincular con QR, reconectar solo, desvincular | Vincular con código de 8 cifras o con passkey |
| Enviar y recibir texto en chats individuales, y contestar citando | Grupos (llegan, pero no se leen) |
| Reacciones, «escribiendo…», marcas azules y acuses | Descargar y enviar fotos, audios y ficheros |
| Saber que llega una foto, un audio…, con su pie | Historial anterior a la vinculación |

## Instalar

```sh
etsc install https://github.com/realprosl/estatic-lib-whatsapp
```

Hace falta un etsc con `estatic:crypto` y `estatic:websocket`.

## Usar

```ts
import { WhatsApp, qrLines } from "whatsapp/whatsapp";

const opened = await WhatsApp.open({ folder: "/home/yo/.mi-bot", name: "Mi bot" });
if (!opened.isOk()) print(opened.error());
const wa: WhatsApp = opened.value();

while (true) {
  const event = await wa.next();
  if (event.kind == "") break;                                  // se ha parado
  if (event.kind == "qr") for (const row of qrLines(event.text)) print(row);
  if (event.kind == "message" && !event.message.fromMe) {
    const sent = await wa.sendText(event.message.chat, "¡Hola!");
    if (!sent.isOk()) print(sent.error());
  }
}
```

En el móvil: **WhatsApp > Dispositivos vinculados > Vincular un dispositivo**. Cada QR caduca: vale el
último. La siguiente vez ya no lo pide. [`examples/eco.ts`](./examples/eco.ts) contesta a quien escriba.

| | |
|---|---|
| `wa.next(ms)` | lo siguiente que ocurra: `qr`, `paired`, `connected`, `message`, `receipt`, `disconnected` (vuelve solo), `closed` o `loggedout` |
| `wa.sendText(a, texto, citando?)` | `a` es un número con prefijo (`"+34 600 11 12 22"`) o el `chat` de un mensaje. Da el id, o el motivo |
| `wa.react(mensaje, "👍")` | |
| `wa.markRead(chat, ids)`, `wa.typing(chat, true)` | |
| `wa.stop()`, `wa.logout()` | desconectar, o desvincular y borrar las claves |

- Lo que falla devuelve un `Result`. `closed` y `loggedout` son definitivos.
- **La carpeta `folder` da acceso a tu WhatsApp**: guárdala como una contraseña y no la copies. Se crea
  solo para tu usuario. No abras la misma con dos programas a la vez.
- Mientras una tarea espera en `next()`, otras pueden enviar.
- Con `debug: true` escribe en stderr lo que se cruza con el servidor, sin el contenido de los mensajes
  pero con números de teléfono.
- WhatsApp retira las versiones viejas de su cliente web. Si rechaza la nuestra, busca la actual en
  `web.whatsapp.com` y sigue.

## Por dentro

| Fichero | |
|---|---|
| `whatsapp.ts` | lo público |
| `src/client.ts` | conexión, vinculación, y mensajes que entran y salen |
| `src/signal.ts` | el cifrado de extremo a extremo (X3DH y doble trinquete) |
| `src/noise.ts` | la conexión cifrada y la comprobación de que es WhatsApp |
| `src/node.ts`, `src/tokens.ts` | el formato binario de las órdenes |
| `src/proto.ts`, `src/messages.ts` | Protobuf y los mensajes |
| `src/store.ts` | lo que se guarda en la carpeta |
| `src/jid.ts`, `src/qr.ts`, `src/bytes.ts` | direcciones, códigos QR y bytes |

`./test.sh` compila la librería y la enfrenta a un WhatsApp de mentira (`tests/fake.mjs`, escrito aparte
y con la criptografía de Node).

El protocolo no está documentado. Se ha seguido el comportamiento de
[whatsmeow](https://github.com/tulir/whatsmeow) y [Baileys](https://github.com/WhiskeySockets/Baileys);
la tabla de palabras de `src/tokens.ts` es la de Baileys (licencia MIT).

## Publicar una versión

```sh
git tag v0.1.0 && git push --tags
```
