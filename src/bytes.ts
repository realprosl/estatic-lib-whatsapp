// Enteros dentro de cadenas de bytes (en el dialecto, un string son bytes).
import { fromBytes } from "estatic:crypto";

export function byte(value: number): string { return fromBytes([value]); }

/** `value` en `size` bytes, con el más significativo primero. */
export function bigEndian(value: number, size: number): string {
  const out: number[] = [];
  for (let k: number = size - 1; k >= 0; k--) out.push(Math.floor(value / 2 ** (8 * k)) % 256);
  return fromBytes(out);
}

/** El número que hay en `size` bytes desde `at`. Los que faltan cuentan como 0. */
export function readBigEndian(data: constRef<string>, at: number, size: number): number {
  let out: number = 0;
  for (let k: number = 0; k < size; k++) out = out * 256 + (at + k < data.length ? data.charCodeAt(at + k) : 0);
  return out;
}
