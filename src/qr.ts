// Códigos QR en modo de bytes con corrección baja, los que hace falta para vincular un móvil.
// El algoritmo es el del estándar ISO/IEC 18004.

// Bytes de corrección por bloque y número de bloques, por versión (1 a 40), nivel L.
const correction: number[] = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30];
const blocks: number[] = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25];

// Aritmética del cuerpo GF(256) con el polinomio 0x11d.
function multiply(a: number, b: number): number {
  let out: number = 0;
  for (let i: number = 7; i >= 0; i--) {
    out = (out * 2) ^ ((out >> 7) * 285);
    out = out ^ (((b >> i) & 1) * a);
  }
  return out;
}
function divisor(degree: number): number[] {
  let out: number[] = [];
  for (let i: number = 0; i < degree; i++) out.push(i == degree - 1 ? 1 : 0);
  let root: number = 1;
  for (let i: number = 0; i < degree; i++) {
    for (let j: number = 0; j < degree; j++) {
      out[j] = multiply(out[j], root);
      if (j + 1 < degree) out[j] = out[j] ^ out[j + 1];
    }
    root = multiply(root, 2);
  }
  return out;
}
function remainder(data: number[], by: number[]): number[] {
  let out: number[] = by.map((x: number): number => 0);
  for (const value of data) {
    const factor: number = value ^ out[0];
    for (let i: number = 0; i < out.length; i++) out[i] = (i + 1 < out.length ? out[i + 1] : 0) ^ multiply(by[i], factor);
  }
  return out;
}

// Módulos que quedan para datos y corrección, en bits.
function capacity(version: number): number {
  let out: number = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const marks: number = Math.floor(version / 7) + 2;
    out = out - ((25 * marks - 10) * marks - 55);
    if (version >= 7) out = out - 36;
  }
  return out;
}
function dataBytes(version: number): number { return Math.floor(capacity(version) / 8) - correction[version - 1] * blocks[version - 1]; }

class Grid {
  size: number;
  dark: boolean[];
  /** Los que no son datos: marcas, formato… No se enmascaran. */
  fixed: boolean[];
  constructor(size: number) {
    this.size = size;
    this.dark = [];
    this.fixed = [];
    for (let i: number = 0; i < size * size; i++) { this.dark.push(false); this.fixed.push(false); }
  }
  mark(x: number, y: number, dark: boolean): void {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    this.dark[y * this.size + x] = dark;
    this.fixed[y * this.size + x] = true;
  }
}

function alignment(version: number, size: number): number[] {
  if (version == 1) return [];
  const count: number = Math.floor(version / 7) + 2;
  const step: number = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  let out: number[] = [6];
  for (let i: number = count - 2; i >= 0; i--) out.push(size - 7 - i * step);
  return out;
}

function finder(g: ref<Grid>, cx: number, cy: number): void {
  for (let dy: number = -4; dy <= 4; dy++) for (let dx: number = -4; dx <= 4; dx++) {
    const far: number = Math.max(Math.abs(dx), Math.abs(dy));
    g.mark(cx + dx, cy + dy, far != 2 && far != 4);
  }
}

// Nivel L (01) y la máscara, protegidos con un código BCH.
function formatBits(g: ref<Grid>, mask: number): void {
  const data: number = 8 + mask;
  let rest: number = data;
  for (let i: number = 0; i < 10; i++) rest = (rest * 2) ^ ((rest >> 9) * 1335);
  const bits: number = (data * 1024 + rest) ^ 21522;
  const size: number = g.size;
  for (let i: number = 0; i < 15; i++) {
    const on: boolean = ((bits >> i) & 1) == 1;
    if (i < 6) g.mark(8, i, on);
    else if (i < 8) g.mark(8, i + 1, on);
    else if (i == 8) g.mark(7, 8, on);
    else g.mark(14 - i, 8, on);
    if (i < 8) g.mark(size - 1 - i, 8, on);
    else g.mark(8, size - 15 + i, on);
  }
  g.mark(8, size - 8, true);
}

function drawFixed(g: ref<Grid>, version: number): void {
  const size: number = g.size;
  for (let i: number = 0; i < size; i++) { g.mark(6, i, i % 2 == 0); g.mark(i, 6, i % 2 == 0); }
  finder(g, 3, 3);
  finder(g, size - 4, 3);
  finder(g, 3, size - 4);
  const places: number[] = alignment(version, size);
  const last: number = places.length - 1;
  for (let i: number = 0; i <= last; i++) for (let j: number = 0; j <= last; j++) {
    if ((i == 0 && j == 0) || (i == 0 && j == last) || (i == last && j == 0)) continue;
    for (let dy: number = -2; dy <= 2; dy++) for (let dx: number = -2; dx <= 2; dx++) g.mark(places[i] + dx, places[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) != 1);
  }
  formatBits(g, 0);
  if (version < 7) return;
  let rest: number = version;
  for (let i: number = 0; i < 12; i++) rest = (rest * 2) ^ ((rest >> 11) * 7973);
  const bits: number = version * 4096 + rest;
  for (let i: number = 0; i < 18; i++) {
    const on: boolean = ((bits >> i) & 1) == 1;
    const a: number = size - 11 + i % 3;
    const b: number = Math.floor(i / 3);
    g.mark(a, b, on);
    g.mark(b, a, on);
  }
}

function drawData(g: ref<Grid>, data: number[]): void {
  const size: number = g.size;
  let i: number = 0;
  for (let right: number = size - 1; right >= 1; right -= 2) {
    if (right == 6) right = 5;
    for (let step: number = 0; step < size; step++) for (let j: number = 0; j < 2; j++) {
      const x: number = right - j;
      const up: boolean = ((right + 1) & 2) == 0;
      const y: number = up ? size - 1 - step : step;
      if (!g.fixed[y * size + x] && i < data.length * 8) {
        g.dark[y * size + x] = ((data[i >> 3] >> (7 - (i & 7))) & 1) == 1;
        i = i + 1;
      }
    }
  }
}

function masked(mask: number, x: number, y: number): boolean {
  if (mask == 0) return (x + y) % 2 == 0;
  if (mask == 1) return y % 2 == 0;
  if (mask == 2) return x % 3 == 0;
  if (mask == 3) return (x + y) % 3 == 0;
  if (mask == 4) return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 == 0;
  if (mask == 5) return (x * y) % 2 + (x * y) % 3 == 0;
  if (mask == 6) return ((x * y) % 2 + (x * y) % 3) % 2 == 0;
  return ((x + y) % 2 + (x * y) % 3) % 2 == 0;
}
function applyMask(g: ref<Grid>, mask: number): void {
  for (let y: number = 0; y < g.size; y++) for (let x: number = 0; x < g.size; x++) {
    const at: number = y * g.size + x;
    if (!g.fixed[at] && masked(mask, x, y)) g.dark[at] = !g.dark[at];
  }
}

// Lo difícil que es de leer: rachas, cuadros de un color y desequilibrio.
function penalty(g: constRef<Grid>): number {
  const size: number = g.size;
  let out: number = 0;
  let total: number = 0;
  for (let turn: number = 0; turn < 2; turn++) for (let a: number = 0; a < size; a++) {
    let run: number = 0;
    let before: boolean = false;
    let recent: number = 0;
    for (let b: number = 0; b < size; b++) {
      const on: boolean = turn == 0 ? g.dark[a * size + b] : g.dark[b * size + a];
      run = b > 0 && on == before ? run + 1 : 1;
      if (run == 5) out = out + 3; else if (run > 5) out = out + 1;
      before = on;
      // 1011101 con cuatro claros a un lado: se confunde con una esquina.
      recent = (recent * 2 + (on ? 1 : 0)) % 2048;
      if (b >= 10 && (recent == 1488 || recent == 93)) out = out + 40;
      if (turn == 0 && on) total = total + 1;
    }
  }
  for (let y: number = 0; y + 1 < size; y++) for (let x: number = 0; x + 1 < size; x++) {
    const on: boolean = g.dark[y * size + x];
    if (on == g.dark[y * size + x + 1] && on == g.dark[(y + 1) * size + x] && on == g.dark[(y + 1) * size + x + 1]) out = out + 3;
  }
  return out + Math.floor(Math.abs(total * 20 - size * size * 10) / (size * size)) * 10;
}

/** Las filas del código (true: oscuro), sin margen. Vacío si el texto no cabe. */
export function qrRows(text: string): boolean[][] {
  let version: number = 1;
  while (version <= 40 && dataBytes(version) < text.length + (version < 10 ? 2 : 3)) version = version + 1;
  const none: boolean[][] = [];
  if (version > 40) return none;
  // Modo bytes (4), la longitud, el texto, y un final con relleno. Todo desplazado medio byte.
  let half: number[] = [4];
  if (version >= 10) { half.push(Math.floor(text.length / 4096) % 16); half.push(Math.floor(text.length / 256) % 16); }
  half.push(Math.floor(text.length / 16) % 16);
  half.push(text.length % 16);
  for (let i: number = 0; i < text.length; i++) { const value: number = text.charCodeAt(i); half.push(value >> 4); half.push(value & 15); }
  half.push(0);
  let data: number[] = [];
  for (let i: number = 0; i + 1 < half.length; i += 2) data.push(half[i] * 16 + half[i + 1]);
  const room: number = dataBytes(version);
  for (let k: number = 0; data.length < room; k++) data.push(k % 2 == 0 ? 236 : 17);

  // Se reparte en bloques, cada uno con su corrección, y se intercalan.
  const count: number = blocks[version - 1];
  const extra: number = correction[version - 1];
  const total: number = Math.floor(capacity(version) / 8);
  const short: number = count - total % count;
  const shortSize: number = Math.floor(total / count) - extra;
  const by: number[] = divisor(extra);
  let parts: number[][] = [];
  let checks: number[][] = [];
  let at: number = 0;
  for (let i: number = 0; i < count; i++) {
    const size: number = shortSize + (i < short ? 0 : 1);
    const part: number[] = data.slice(at, at + size);
    at = at + size;
    parts.push(part);
    checks.push(remainder(part, by));
  }
  let mixed: number[] = [];
  for (let i: number = 0; i <= shortSize; i++) for (const part of parts) if (i < part.length) mixed.push(part[i]);
  for (let i: number = 0; i < extra; i++) for (const check of checks) mixed.push(check[i]);

  let g: Grid = new Grid(version * 4 + 17);
  drawFixed(g, version);
  drawData(g, mixed);
  let best: number = 0;
  let least: number = -1;
  for (let mask: number = 0; mask < 8; mask++) {
    applyMask(g, mask);
    formatBits(g, mask);
    const cost: number = penalty(g);
    if (least < 0 || cost < least) { least = cost; best = mask; }
    applyMask(g, mask);
  }
  applyMask(g, best);
  formatBits(g, best);
  let out: boolean[][] = [];
  for (let y: number = 0; y < g.size; y++) out.push(g.dark.slice(y * g.size, (y + 1) * g.size));
  return out;
}

/** El código para un terminal: dos filas por línea, con su margen. Los claros van con el color
 *  del texto, así que se lee en un terminal oscuro; en uno claro, `inverted`. */
export function qrLines(text: string, inverted: boolean = false): string[] {
  const rows: boolean[][] = qrRows(text);
  const size: number = rows.length;
  const margin: number = 2;
  let out: string[] = [];
  if (size == 0) return out;
  for (let y: number = -margin; y < size + margin; y += 2) {
    let line: string = "";
    for (let x: number = -margin; x < size + margin; x++) {
      const inside: boolean = x >= 0 && x < size;
      const top: boolean = (inside && y >= 0 && y < size && rows[y][x]) == inverted;
      const bottom: boolean = (inside && y + 1 >= 0 && y + 1 < size && rows[y + 1][x]) == inverted;
      line = line + (top ? (bottom ? "█" : "▀") : bottom ? "▄" : " ");
    }
    out.push(line);
  }
  return out;
}
