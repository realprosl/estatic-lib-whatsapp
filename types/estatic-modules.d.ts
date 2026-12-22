// ─── Librerías del runtime (`estatic:*`) ────────────────────────────────
//
// Cada módulo es una librería del runtime y se importa por su nombre:
//
//   import Math from "estatic:math";
//   import { readFile } from "estatic:fs";
//
// Los bloques siguientes están GENERADOS por
// `scripts/generate-estatic-modules-dts.ts` a partir de `runtime/lib/`:
// si cambia una librería, se regenera (`npm run generate:estatic-dts`) y
// `test/unit/estatic-modules-dts.test.ts` falla si el `.d.ts` está viejo.

declare module "estatic:async" {
  export function timeout<T>(task: Promise<T>, ms: number, sentinel: T): Promise<T>;
  export function retry<T>(factory: () => Promise<T>, times: number, delayMs: number, sentinel: T): Promise<T>;
}

declare module "estatic:child_process" {
  export interface SpawnSyncOptions { input?: string }
  export class SpawnSyncReturns {
  status: number;
  stdout: string;
  stderr: string;
  error: Error | undefined;
  constructor(status: number, stdout: string, stderr: string, error: Error | undefined);
  }
  export function spawn(command: string, args?: string[]): ChildProcess;
  export function spawnSync(command: string, args?: string[], options?: SpawnSyncOptions): SpawnSyncReturns;
  export function execSync(command: string, options?: SpawnSyncOptions): Result<string, Error>;
  export default class child_process {
  static spawn(command: string, args?: string[]): ChildProcess;
  static spawnSync(command: string, args?: string[], options?: SpawnSyncOptions): SpawnSyncReturns;
  static execSync(command: string, options?: SpawnSyncOptions): Result<string, Error>;
  }
}

declare module "estatic:date" {
  export function parse(text: string): number;
  export function UTC(year: number, month?: number, date?: number, hours?: number, minutes?: number, seconds?: number, ms?: number): number;
  export function now(): number;
  export default class Date {
  time: number;
  constructor(value?: number | string, month?: number, date?: number, hours?: number, minutes?: number, seconds?: number, ms?: number);
  static now(): number;
  static parse(text: string): number;
  static UTC(year: number, month?: number, date?: number, hours?: number, minutes?: number, seconds?: number, ms?: number): number;
  getTime(): number;
  valueOf(): number;
  getTimezoneOffset(): number;
  getUTCFullYear(): number;
  getUTCMonth(): number;
  getUTCDate(): number;
  getUTCDay(): number;
  getUTCHours(): number;
  getUTCMinutes(): number;
  getUTCSeconds(): number;
  getUTCMilliseconds(): number;
  getFullYear(): number;
  getMonth(): number;
  getDate(): number;
  getDay(): number;
  getHours(): number;
  getMinutes(): number;
  getSeconds(): number;
  getMilliseconds(): number;
  setTime(time: number): number;
  setUTCFullYear(year: number, month?: number, date?: number): number;
  setUTCMonth(month: number, date?: number): number;
  setUTCDate(date: number): number;
  setUTCHours(hours: number, minutes?: number, seconds?: number, ms?: number): number;
  setUTCMinutes(minutes: number, seconds?: number, ms?: number): number;
  setUTCSeconds(seconds: number, ms?: number): number;
  setUTCMilliseconds(ms: number): number;
  setFullYear(year: number, month?: number, date?: number): number;
  setMonth(month: number, date?: number): number;
  setDate(date: number): number;
  setHours(hours: number, minutes?: number, seconds?: number, ms?: number): number;
  setMinutes(minutes: number, seconds?: number, ms?: number): number;
  setSeconds(seconds: number, ms?: number): number;
  setMilliseconds(ms: number): number;
  partUTC(part: number, t: number): number;
  toISOString(): string;
  toJSON(): string;
  toDateString(): string;
  toTimeString(): string;
  toString(): string;
  toUTCString(): string;
  }
}

declare module "estatic:dns" {
  export function lookup(host: string): Promise<Result<string, Error>>;
  export default class dns {
  static lookup(host: string): Promise<Result<string, Error>>;
  }
}

declare module "estatic:fetch" {
  export interface RequestInit { method?: string; headers?: Record<string, string>; body?: string }
  export class Headers {
  names: string[];
  values: string[];
  constructor(names: string[], values: string[]);
  get(name: string): string | undefined;
  has(name: string): boolean;
  }
  export class Response {
  status: number;
  ok: boolean;
  url: string;
  headers: Headers;
  body: string;
  constructor(url: string, status: number, headers: Headers, body: string);
  text(): Promise<string>;
  }
  export default function fetch(url: string, init?: RequestInit): Promise<Result<Response, Error>>;
}

declare module "estatic:fs" {
  export interface MakeDirectoryOptions { recursive?: boolean }
  export interface RmOptions { recursive?: boolean }
  export class Stats {
  size: number;
  mtimeMs: number;
  kind: number;
  constructor(kind: number, size: number, mtimeMs: number);
  isFile(): boolean;
  isDirectory(): boolean;
  }
  export function readFileSync(path: string): Result<string, Error>;
  export function writeFileSync(path: string, data: string): Result<boolean, Error>;
  export function appendFileSync(path: string, data: string): Result<boolean, Error>;
  export function copyFileSync(from: string, to: string): Result<boolean, Error>;
  export function renameSync(from: string, to: string): Result<boolean, Error>;
  export function unlinkSync(path: string): Result<boolean, Error>;
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: MakeDirectoryOptions): Result<boolean, Error>;
  export function rmSync(path: string, options?: RmOptions): Result<boolean, Error>;
  export function readdirSync(path: string): Result<string[], Error>;
  export function statSync(path: string): Result<Stats, Error>;
  export function readFile(path: string): Promise<Result<string, Error>>;
  export function writeFile(path: string, data: string): Promise<Result<boolean, Error>>;
  export function appendFile(path: string, data: string): Promise<Result<boolean, Error>>;
  export function copyFile(from: string, to: string): Promise<Result<boolean, Error>>;
  export function rename(from: string, to: string): Promise<Result<boolean, Error>>;
  export function unlink(path: string): Promise<Result<boolean, Error>>;
  export class FsEvent {
  name: string;
  mask: number;
  constructor(name: string, mask: number);
  path(): string;
  flags(): number;
  }
  export class FsWatcher {
  id: number;
  constructor(id: number);
  valid(): boolean;
  }
  export function watchFs(path: string, callback: (event: FsEvent) => void, recursive?: boolean): FsWatcher;
  export function unwatchFs(watcher: FsWatcher): void;
  export default class fs {
  static readFileSync(path: string): Result<string, Error>;
  static writeFileSync(path: string, data: string): Result<boolean, Error>;
  static appendFileSync(path: string, data: string): Result<boolean, Error>;
  static copyFileSync(from: string, to: string): Result<boolean, Error>;
  static renameSync(from: string, to: string): Result<boolean, Error>;
  static unlinkSync(path: string): Result<boolean, Error>;
  static existsSync(path: string): boolean;
  static mkdirSync(path: string, options?: MakeDirectoryOptions): Result<boolean, Error>;
  static rmSync(path: string, options?: RmOptions): Result<boolean, Error>;
  static readdirSync(path: string): Result<string[], Error>;
  static statSync(path: string): Result<Stats, Error>;
  static readFile(path: string): Promise<Result<string, Error>>;
  static writeFile(path: string, data: string): Promise<Result<boolean, Error>>;
  static appendFile(path: string, data: string): Promise<Result<boolean, Error>>;
  static copyFile(from: string, to: string): Promise<Result<boolean, Error>>;
  static rename(from: string, to: string): Promise<Result<boolean, Error>>;
  static unlink(path: string): Promise<Result<boolean, Error>>;
  static watchFs(path: string, callback: (event: FsEvent) => void, recursive?: boolean): FsWatcher;
  static unwatchFs(watcher: FsWatcher): void;
  }
}

declare module "estatic:http" {
    interface RequestInit { method?: string; headers?: Record<string, string>; body?: string }
    class Headers {
    names: string[];
    values: string[];
    constructor(names: string[], values: string[]);
    get(name: string): string | undefined;
    has(name: string): boolean;
    }
    class FetchResponse {
    status: number;
    ok: boolean;
    url: string;
    headers: Headers;
    body: string;
    constructor(url: string, status: number, headers: Headers, body: string);
    text(): Promise<string>;
    }
  export function createServer(): Server;
  export function param(request: Request, name: string): string;
  export function query(request: Request, name: string): string;
  export function header(request: Request, name: string): string;
  export function express(): Server;
  export function server(): Server;
  export function get(url: string): Promise<Result<HttpClientResponse, string>>;
  export function post(url: string, body: string, contentType?: string): Promise<Result<HttpClientResponse, string>>;
  export function fetch(url: string, init?: RequestInit): Promise<Result<FetchResponse, Error>>;
  export function websocket(server: constRef<Server>, path: string, onOpen: (id: number) => void, onMessage: (id: number, text: string) => void, onClose: (id: number) => void): void;
  export function wsSend(id: number, text: string): boolean;
  export function wsClose(id: number): void;
  export function wsPath(id: number): string;
  export function wsParam(id: number, name: string): string;
  export function wsQuery(id: number, name: string): string;
  export function wsHeader(id: number, name: string): string;
  export function wsBroadcast(path: string, text: string): number;
  export function wsCount(): number;
  export default class http {
  static createServer(): Server;
  static param(request: Request, name: string): string;
  static query(request: Request, name: string): string;
  static header(request: Request, name: string): string;
  static websocket(server: constRef<Server>, path: string, onOpen: (id: number) => void, onMessage: (id: number, text: string) => void, onClose: (id: number) => void): void;
  static wsSend(id: number, text: string): boolean;
  static wsClose(id: number): void;
  static wsPath(id: number): string;
  static wsParam(id: number, name: string): string;
  static wsQuery(id: number, name: string): string;
  static wsHeader(id: number, name: string): string;
  static wsBroadcast(path: string, text: string): number;
  static wsCount(): number;
  static express(): Server;
  static server(): Server;
  static get(url: string): Promise<Result<HttpClientResponse, string>>;
  static post(url: string, body: string, contentType?: string): Promise<Result<HttpClientResponse, string>>;
  static fetch(url: string, init?: RequestInit): Promise<Result<FetchResponse, Error>>;
  }
}

declare module "estatic:http/drogon" {
    interface RequestInit { method?: string; headers?: Record<string, string>; body?: string }
    class Headers {
    names: string[];
    values: string[];
    constructor(names: string[], values: string[]);
    get(name: string): string | undefined;
    has(name: string): boolean;
    }
    class FetchResponse {
    status: number;
    ok: boolean;
    url: string;
    headers: Headers;
    body: string;
    constructor(url: string, status: number, headers: Headers, body: string);
    text(): Promise<string>;
    }
  export function createServer(): Server;
  export function param(request: Request, name: string): string;
  export function query(request: Request, name: string): string;
  export function header(request: Request, name: string): string;
  export function express(): Server;
  export function server(): Server;
  export function get(url: string): Promise<Result<HttpClientResponse, string>>;
  export function post(url: string, body: string, contentType?: string): Promise<Result<HttpClientResponse, string>>;
  export function fetch(url: string, init?: RequestInit): Promise<Result<FetchResponse, Error>>;
  export function websocket(server: constRef<Server>, path: string, onOpen: (id: number) => void, onMessage: (id: number, text: string) => void, onClose: (id: number) => void): void;
  export function wsSend(id: number, text: string): boolean;
  export function wsClose(id: number): void;
  export function wsPath(id: number): string;
  export function wsParam(id: number, name: string): string;
  export function wsQuery(id: number, name: string): string;
  export function wsHeader(id: number, name: string): string;
  export function wsBroadcast(path: string, text: string): number;
  export function wsCount(): number;
  export default class http {
  static createServer(): Server;
  static param(request: Request, name: string): string;
  static query(request: Request, name: string): string;
  static header(request: Request, name: string): string;
  static websocket(server: constRef<Server>, path: string, onOpen: (id: number) => void, onMessage: (id: number, text: string) => void, onClose: (id: number) => void): void;
  static wsSend(id: number, text: string): boolean;
  static wsClose(id: number): void;
  static wsPath(id: number): string;
  static wsParam(id: number, name: string): string;
  static wsQuery(id: number, name: string): string;
  static wsHeader(id: number, name: string): string;
  static wsBroadcast(path: string, text: string): number;
  static wsCount(): number;
  static express(): Server;
  static server(): Server;
  static get(url: string): Promise<Result<HttpClientResponse, string>>;
  static post(url: string, body: string, contentType?: string): Promise<Result<HttpClientResponse, string>>;
  static fetch(url: string, init?: RequestInit): Promise<Result<FetchResponse, Error>>;
  }
}

declare module "estatic:json" {
  export function stringify<T>(value: T, replacer?: string[], space?: number | string): string;
  export function parse<T = JsonValue>(text: string): Result<T, Error>;
  export function objectGet(value: constRef<JsonValue>, key: string): JsonValue;
  export function objectKeys(value: constRef<JsonValue>): string[];
  export function arrayGet(value: constRef<JsonValue>, index: number): JsonValue;
  export function arrayLength(value: constRef<JsonValue>): number;
  export function asString(value: constRef<JsonValue>): string;
  export function asNumber(value: constRef<JsonValue>): number;
  export function asBool(value: constRef<JsonValue>): boolean;
  export function isObject(value: constRef<JsonValue>): boolean;
  export function isArray(value: constRef<JsonValue>): boolean;
  export function isString(value: constRef<JsonValue>): boolean;
  export function isNumber(value: constRef<JsonValue>): boolean;
  export function isBool(value: constRef<JsonValue>): boolean;
  export function isNull(value: constRef<JsonValue>): boolean;
  export function escape(text: string): string;
  export function jsonObjectGet(value: constRef<JsonValue>, key: string): JsonValue;
  export function jsonObjectKeys(value: constRef<JsonValue>): string[];
  export function jsonArrayGet(value: constRef<JsonValue>, index: number): JsonValue;
  export function jsonArrayLength(value: constRef<JsonValue>): number;
  export function jsonAsString(value: constRef<JsonValue>): string;
  export function jsonAsNumber(value: constRef<JsonValue>): number;
  export function jsonAsBool(value: constRef<JsonValue>): boolean;
  export function jsonIsObject(value: constRef<JsonValue>): boolean;
  export function jsonIsArray(value: constRef<JsonValue>): boolean;
  export function jsonIsString(value: constRef<JsonValue>): boolean;
  export function jsonIsNumber(value: constRef<JsonValue>): boolean;
  export function jsonIsBool(value: constRef<JsonValue>): boolean;
  export function jsonIsNull(value: constRef<JsonValue>): boolean;
  export function jsonEscape(text: string): string;
  export default class JSON {
  static stringify<T>(value: T, replacer?: string[], space?: number | string): string;
  static parse<T = JsonValue>(text: string): Result<T, Error>;
  static objectGet(value: constRef<JsonValue>, key: string): JsonValue;
  static objectKeys(value: constRef<JsonValue>): string[];
  static arrayGet(value: constRef<JsonValue>, index: number): JsonValue;
  static arrayLength(value: constRef<JsonValue>): number;
  static asString(value: constRef<JsonValue>): string;
  static asNumber(value: constRef<JsonValue>): number;
  static asBool(value: constRef<JsonValue>): boolean;
  static isObject(value: constRef<JsonValue>): boolean;
  static isArray(value: constRef<JsonValue>): boolean;
  static isString(value: constRef<JsonValue>): boolean;
  static isNumber(value: constRef<JsonValue>): boolean;
  static isBool(value: constRef<JsonValue>): boolean;
  static isNull(value: constRef<JsonValue>): boolean;
  static escape(text: string): string;
  }
}

declare module "estatic:math" {
  export const E: number;
  export const LN10: number;
  export const LN2: number;
  export const LOG10E: number;
  export const LOG2E: number;
  export const PI: number;
  export const SQRT1_2: number;
  export const SQRT2: number;
  export function round(x: number): number;
  export function sign(x: number): number;
  export function pow(x: number, y: number): number;
  export function min(...values: number[]): number;
  export function max(...values: number[]): number;
  export function hypot(...values: number[]): number;
  export default class Math {
  static E: number;
  static LN10: number;
  static LN2: number;
  static LOG10E: number;
  static LOG2E: number;
  static PI: number;
  static SQRT1_2: number;
  static SQRT2: number;
  static abs(x: number): number;
  static acos(x: number): number;
  static acosh(x: number): number;
  static asin(x: number): number;
  static asinh(x: number): number;
  static atan(x: number): number;
  static atan2(y: number, x: number): number;
  static atanh(x: number): number;
  static cbrt(x: number): number;
  static ceil(x: number): number;
  static clz32(x: number): number;
  static cos(x: number): number;
  static cosh(x: number): number;
  static exp(x: number): number;
  static expm1(x: number): number;
  static floor(x: number): number;
  static fround(x: number): number;
  static hypot(...values: number[]): number;
  static imul(a: number, b: number): number;
  static log(x: number): number;
  static log10(x: number): number;
  static log1p(x: number): number;
  static log2(x: number): number;
  static max(...values: number[]): number;
  static min(...values: number[]): number;
  static pow(x: number, y: number): number;
  static random(): number;
  static round(x: number): number;
  static sign(x: number): number;
  static sin(x: number): number;
  static sinh(x: number): number;
  static sqrt(x: number): number;
  static tan(x: number): number;
  static tanh(x: number): number;
  static trunc(x: number): number;
  }
}

declare module "estatic:net" {
  export class Socket {
  connection: TcpConnection;
  constructor(connection: TcpConnection);
  read(maxBytes?: number): Promise<Result<string, Error>>;
  write(data: string): Promise<Result<number, Error>>;
  readUntil(maxBytes: number, timeout: number, token: CancellationToken): Promise<Result<string, Error>>;
  writeUntil(data: string, timeout: number, token: CancellationToken): Promise<Result<number, Error>>;
  end(): void;
  destroy(): void;
  }
  export class Server {
  listener: TcpListener;
  constructor(listener: TcpListener);
  accept(): Promise<Result<Socket, Error>>;
  acceptUntil(timeout: number, token: CancellationToken): Promise<Result<Socket, Error>>;
  close(): void;
  }
  export function listen(port: number, host?: string): Result<Server, Error>;
  export function connect(port: number, host?: string): Promise<Result<Socket, Error>>;
  export function connectUntil(port: number, host: string, timeout: number): Promise<Result<Socket, Error>>;
  export default class net {
  static listen(port: number, host?: string): Result<Server, Error>;
  static connect(port: number, host?: string): Promise<Result<Socket, Error>>;
  }
}

declare module "estatic:number" {
  export const NaN: number;
  export const Infinity: number;
  export function toFixed(x: number, digits?: number): string;
  export function toExponential(x: number, digits?: number): string;
  export function toPrecision(x: number, precision?: number): string;
  export function toString(x: number, radix?: number): string;
  export function isNaN(x: number): boolean;
  export function isFinite(x: number): boolean;
  export function isInteger(x: number): boolean;
  export function isSafeInteger(x: number): boolean;
  export function parseFloat(text: string): number;
  export function parseInt(text: string, radix?: number): number;
  export default class Number {
  static EPSILON: number;
  static MAX_SAFE_INTEGER: number;
  static MIN_SAFE_INTEGER: number;
  static MAX_VALUE: number;
  static MIN_VALUE: number;
  static POSITIVE_INFINITY: number;
  static NEGATIVE_INFINITY: number;
  static NaN: number;
  static isNaN(x: number): boolean;
  static isFinite(x: number): boolean;
  static isInteger(x: number): boolean;
  static isSafeInteger(x: number): boolean;
  static parseFloat(text: string): number;
  static parseInt(text: string, radix?: number): number;
  }
}

declare module "estatic:path" {
  export const sep: string;
  export const delimiter: string;
  export function normalizePath(path: string): string;
  export function pathDirectory(path: string): string;
  export interface ParsedPath { root: string; dir: string; base: string; ext: string; name: string }
  export function isAbsolute(path: string): boolean;
  export function normalize(path: string): string;
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
  export function relative(from: string, to: string): string;
  export function dirname(path: string): string;
  export function basename(path: string, ext?: string): string;
  export function extname(path: string): string;
  export function parse(path: string): ParsedPath;
  export function format(parts: ParsedPath): string;
  export default class path {
  static sep: string;
  static delimiter: string;
  static isAbsolute(p: string): boolean;
  static normalize(p: string): string;
  static join(...paths: string[]): string;
  static resolve(...paths: string[]): string;
  static relative(from: string, to: string): string;
  static dirname(p: string): string;
  static basename(p: string, ext?: string): string;
  static extname(p: string): string;
  static parse(p: string): ParsedPath;
  static format(parts: ParsedPath): string;
  }
}

declare module "estatic:process" {
    function argumentOf(index: number): string;
    function argumentTotal(): number;
    function exitWith(code: number): void;
  export class Process {
  argv: string[];
  argc: number;
  env: Record<string, string>;
  platform: string;
  pid: number;
  stdin: ProcessReadable;
  stdout: ProcessWritable;
  stderr: ProcessWritable;
  constructor();
  cwd(): string;
  exit(code?: number): void;
  }
  const process: Process;
  export default process;
  export function argument(index: number): string;
  export function argumentCount(): number;
  export function exitProcess(code: number): void;
}

declare module "estatic:process/args" {
  export function argument(index: number): string;
  export function argumentCount(): number;
  export function exitProcess(code: number): void;
}

declare module "estatic:regexp" {
  export default class RegExp {
  source: string;
  flags: string;
  lastIndex: number;
  global: boolean;
  ignoreCase: boolean;
  multiline: boolean;
  sticky: boolean;
  lastMatchIndex: number;
  constructor(pattern: string, flags?: string);
  exec(text: string): string[] | undefined;
  test(text: string): boolean;
  toString(): string;
  }
}

declare module "estatic:terminal" {
  export function write(text: string): boolean;
  export function writeLine(text: string): boolean;
  export function flush(): boolean;
  export function isTTY(): boolean;
  export function supportsAnsi(): boolean;
  export function columns(): number;
  export function rows(): number;
  export function color(name: string): boolean;
  export function background(name: string): boolean;
  export function style(name: string): boolean;
  export function reset(): boolean;
  export function clear(): boolean;
  export function clearLine(): boolean;
  export function moveTo(column: number, row: number): boolean;
  export function moveBy(columns: number, rows: number): boolean;
  export function hideCursor(): boolean;
  export function showCursor(): boolean;
  export default class terminal {
  static write(text: string): boolean;
  static writeLine(text: string): boolean;
  static flush(): boolean;
  static isTTY(): boolean;
  static supportsAnsi(): boolean;
  static columns(): number;
  static rows(): number;
  static color(name: string): boolean;
  static background(name: string): boolean;
  static style(name: string): boolean;
  static reset(): boolean;
  static clear(): boolean;
  static clearLine(): boolean;
  static moveTo(column: number, row: number): boolean;
  static moveBy(columns: number, rows: number): boolean;
  static hideCursor(): boolean;
  static showCursor(): boolean;
  }
}

declare module "estatic:tls" {
  export interface TlsOptions { cert: string; key: string }
  export interface TlsConnectOptions {
    
    ca?: string;
    
    servername?: string;
    
    rejectUnauthorized?: boolean;
    
    timeout?: number;
  }
  export class TlsSocket {
  connection: TlsConnection;
  constructor(connection: TlsConnection);
  read(maxBytes?: number, timeout?: number): Promise<Result<string, Error>>;
  write(data: string, timeout?: number): Promise<Result<number, Error>>;
  end(): void;
  destroy(): void;
  }
  export class TlsServer {
  context: TlsContext;
  listener: Optional<TcpListener>;
  constructor(context: TlsContext);
  listen(port: number, host?: string): Result<boolean, Error>;
  accept(timeout?: number): Promise<Result<TlsSocket, Error>>;
  close(): void;
  }
  export function createServer(options: TlsOptions): Result<TlsServer, Error>;
  export function connect(port: number, host: string, options?: TlsConnectOptions): Promise<Result<TlsSocket, Error>>;
  export default class tls {
  static createServer(options: TlsOptions): Result<TlsServer, Error>;
  static connect(port: number, host: string, options?: TlsConnectOptions): Promise<Result<TlsSocket, Error>>;
  }
}

declare module "estatic:websocket" {
  export interface WebSocketOptions {
    
    headers?: Record<string, string>;
    
    timeout?: number;
    
    maxMessage?: number;
    
    ca?: string;
    rejectUnauthorized?: boolean;
  }
  export interface WebSocketMessage { data: string; binary: boolean }
  export class WebSocketConnection {
  plain: Optional<Socket>;
  secure: Optional<TlsSocket>;
  input: string;
  output: string;
  writing: boolean;
  maxMessage: number;
  parts: string;
  partsBinary: boolean;
  partial: boolean;
  closeSent: boolean;
  finished: boolean;
  code: number;
  reason: string;
  constructor();
  }
  export class WebSocket {
  connection: rc<WebSocketConnection>;
  constructor(connection: rc<WebSocketConnection>);
  send(text: string): Promise<Result<boolean, Error>>;
  sendBytes(data: string): Promise<Result<boolean, Error>>;
  /** Siguiente mensaje. Si se agota el plazo da error, pero la conexión sigue abierta. */
  receive(timeout?: number): Promise<Result<WebSocketMessage, Error>>;
  /** Se despide y corta. */
  close(code?: number, reason?: string): Promise<void>;
  /** Corta sin despedirse: quien espera en receive recibe un error. */
  destroy(): void;
  isOpen(): boolean;
  /** 0 mientras está abierta. */
  closeCode(): number;
  closeReason(): string;
  }
  export function connect(url: string, options?: WebSocketOptions): Promise<Result<WebSocket, Error>>;
}

declare module "estatic:worker_threads" {
  export class Worker {
  threadId: number;
  constructor(filename: string);
  constructor(filename: string, options: unknown);
  on<T>(event: "message", listener: (value: T) => void): Worker;
  on(event: "messageerror", listener: (error: Error) => void): Worker;
  on(event: "online", listener: () => void): Worker;
  on(event: "error", listener: (error: Error) => void): Worker;
  on(event: "exit", listener: (code: number) => void): Worker;
  once<T>(event: "message", listener: (value: T) => void): Worker;
  once(event: "messageerror", listener: (error: Error) => void): Worker;
  once(event: "online", listener: () => void): Worker;
  once(event: "error", listener: (error: Error) => void): Worker;
  once(event: "exit", listener: (code: number) => void): Worker;
  removeAllListeners(event: string): Worker;
  postMessage<T>(value: T): void;
  terminate(): Promise<number>;
  ref(): void;
  unref(): void;
  }
  export class MessagePort {
  on<T>(event: "message", listener: (value: T) => void): MessagePort;
  on(event: "messageerror", listener: (error: Error) => void): MessagePort;
  once<T>(event: "message", listener: (value: T) => void): MessagePort;
  removeAllListeners(event: string): MessagePort;
  postMessage<T>(value: T): void;
  close(): void;
  }
  export class WorkerData {
  }
  export const isMainThread: boolean;
  export const threadId: number;
  export const parentPort: MessagePort | undefined;
  export const workerData: WorkerData;
  export function fail(error: Error): void;
}

declare module "estatic:crypto" {
  export function randomBytes(size: number): string;
  export function hash(algorithm: "md5" | "sha1" | "sha256" | "sha384" | "sha512", data: string): string;
  export function hmac(algorithm: "md5" | "sha1" | "sha256" | "sha384" | "sha512", key: string, data: string): string;
  export function sha256(data: string): string;
  export function sha512(data: string): string;
  export function hmacSha256(key: string, data: string): string;
  export function hkdfSha256(secret: string, salt: string, info: string, length: number): string;
  export function pbkdf2Sha256(password: string, salt: string, iterations: number, length: number): string;
  export function timingSafeEqual(a: string, b: string): boolean;
  export function aesGcmEncrypt(key: string, iv: string, data: string, aad?: string): Result<string, string>;
  export function aesGcmDecrypt(key: string, iv: string, data: string, aad?: string): Result<string, string>;
  export function aesCbcEncrypt(key: string, iv: string, data: string): Result<string, string>;
  export function aesCbcDecrypt(key: string, iv: string, data: string): Result<string, string>;
  export function aesCtr(key: string, iv: string, data: string): Result<string, string>;
  export function x25519PublicKey(privateKey: string): Result<string, string>;
  export function x25519(privateKey: string, publicKey: string): Result<string, string>;
  export function ed25519PublicKey(privateKey: string): Result<string, string>;
  export function ed25519Sign(privateKey: string, data: string): Result<string, string>;
  export function ed25519Verify(publicKey: string, data: string, signature: string): boolean;
  export function xeddsaSign(privateKey: string, data: string): Result<string, string>;
  export function xeddsaVerify(publicKey: string, data: string, signature: string): boolean;
  export function toHex(data: string): string;
  export function fromHex(text: string): Result<string, string>;
  export function toBase64(data: string): string;
  export function fromBase64(text: string): Result<string, string>;
  export function fromBytes(values: number[]): string;
}

declare module "estatic:dynlib" {
  export function openLibrary(path: string): Result<number, string>;
  export function closeLibrary(handle: number): boolean;
  export function libraryExports(handle: number): string;
  export function callLibrary(handle: number, name: string, args: string[]): Result<string, string>;
  export function encodeList(items: string[]): string;
  export function decodeList(text: string): Result<string[], string>;
}

declare module "estatic:zlib" {
  export function crc32(data: string): number;
  export function adler32(data: string): number;
  export function version(): string;
  export function deflate(data: string, level: number): string;
  export function inflate(data: string, size: number): string;
  export function inflateAll(data: string, limit?: number): Result<string, string>;
}
