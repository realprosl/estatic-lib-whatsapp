// Protobuf sin esquema: cada mensaje dice qué campos escribe y lee (src/messages.ts).
import { fromBytes } from "estatic:crypto";

function varint(value: number): string {
  // Un entero negativo son 10 bytes en complemento a dos; WhatsApp no manda ninguno que haga falta.
  let left: number = Math.max(0, Math.floor(value));
  const out: number[] = [];
  while (left >= 128) { out.push(left % 128 + 128); left = Math.floor(left / 128); }
  out.push(left);
  return fromBytes(out);
}

/** Se escriben los campos en orden y `out` es el mensaje. */
export class Writer {
  out: string = "";
  int(field: number, value: number): void { this.out = this.out + varint(field * 8) + varint(value); }
  bool(field: number, value: boolean): void { this.int(field, value ? 1 : 0); }
  /** Bytes, texto u otro mensaje: los tres se escriben igual. */
  bytes(field: number, value: string): void { this.out = this.out + varint(field * 8 + 2) + varint(value.length) + value; }
  /** Como bytes, pero un valor vacío no se escribe. */
  some(field: number, value: string): void { if (value.length > 0) this.bytes(field, value); }
}

/** Los campos de un mensaje. Lo que no está se lee como "", 0 o false, como en proto3. */
export class Fields {
  numbers: number[];
  ints: number[];
  texts: string[];
  constructor() { this.numbers = []; this.ints = []; this.texts = []; }

  has(field: number): boolean { return this.numbers.includes(field); }
  /** Si un campo se repite vale el último. */
  bytes(field: number): string { const at: number = this.numbers.lastIndexOf(field); return at < 0 ? "" : this.texts[at]; }
  int(field: number): number { const at: number = this.numbers.lastIndexOf(field); return at < 0 ? 0 : this.ints[at]; }
  bool(field: number): boolean { return this.int(field) != 0; }
  all(field: number): string[] {
    const out: string[] = [];
    for (let i: number = 0; i < this.numbers.length; i++) if (this.numbers[i] == field) out.push(this.texts[i]);
    return out;
  }
  /** Un mensaje dentro de este; vacío si no está o está mal. */
  message(field: number): Fields {
    const inner: Result<Fields, string> = parse(this.bytes(field));
    return inner.isOk() ? inner.value() : new Fields();
  }
}

export function parse(data: string): Result<Fields, string> {
  let out: Fields = new Fields();
  let at: number = 0;
  // Un varint desde `at`; -1 si no acaba. Los de más de 53 bits pierden precisión.
  let value: number = 0;
  while (at < data.length) {
    let parts: number[] = [];
    // La etiqueta y, según el tipo, un segundo varint (el valor o la longitud).
    for (let turn: number = 0; turn < 2; turn++) {
      value = 0;
      let scale: number = 1;
      let last: number = 128;
      for (let k: number = 0; last >= 128; k++) {
        if (at >= data.length || k > 9) return err<Fields>("protobuf: entero cortado");
        last = data.charCodeAt(at);
        at = at + 1;
        value = value + (last % 128) * scale;
        scale = scale * 128;
      }
      parts.push(value);
      if (turn == 0 && (value % 8 == 1 || value % 8 == 5)) break;
    }
    const field: number = Math.floor(parts[0] / 8);
    const wire: number = parts[0] % 8;
    if (field == 0) return err<Fields>("protobuf: campo 0");
    let size: number = 0;
    if (wire == 1) size = 8;
    else if (wire == 5) size = 4;
    else if (wire == 2) size = parts[1];
    else if (wire != 0) return err<Fields>("protobuf: tipo desconocido");
    if (size > data.length - at) return err<Fields>("protobuf: campo cortado");
    out.numbers.push(field);
    out.ints.push(wire == 0 ? parts[1] : 0);
    out.texts.push(wire == 2 ? data.substring(at, at + size) : "");
    at = at + size;
  }
  return ok(out);
}
