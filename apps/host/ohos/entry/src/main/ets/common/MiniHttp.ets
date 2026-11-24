// MiniHttp：回环 HTTP 服务公共框架（抽自 AssetServer 模式，规范 §10.3）。
// 职责：仅绑定 127.0.0.1、解析请求（含 Content-Length body）、路径 `..` 拦截、
// 统一信封 {ok:true,data} | {ok:false,error} 响应；业务路由由各服务注入。
import socket from '@ohos.net.socket';
import util from '@ohos.util';

import { log } from './AppLog';

// 解析后的请求（路径已 decode + 去 query；body 为 UTF-8 文本）
export interface HttpRequest {
  method: string;
  path: string;
  query: Map<string, string>;
  body: string;
}

// 信封错误体（与 web 侧 PlatformError 对齐）
export interface HttpErrorBody {
  code: string;
  message: string;
  retryable: boolean;
}

// 业务处理器返回值：ok 时 payload 进 data 字段；大响应改用 body 分段产出（chunked 发送）
export interface HttpResult {
  status: number;
  ok: boolean;
  payload?: Object;
  body?: HttpBodyStream;
  error?: HttpErrorBody;
}

// 大响应（如带全部素材的作品 bundle）的分段产出器：依次返回下一段响应体字节，
// 取尽后返回 null。响应以 Transfer-Encoding: chunked 逐段发送，内存占用与响应大小无关——
// 整包 JSON 序列化后一次性编码，30MB 素材的作品在真机触发 ArkTS 堆 OOM（不可捕获，应用被杀）
export interface HttpBodyStream {
  next(): Uint8Array | null;
}

// 业务路由函数
export type HttpHandler = (request: HttpRequest) => Promise<HttpResult>;

// 每个具名服务的监听实例与活跃连接（成对启停）
interface ServiceEntry {
  server: socket.TCPSocketServer;
  clients: Set<socket.TCPSocketConnection>;
}

// 已启动服务表：服务名 -> 实例
const services: Map<string, ServiceEntry> = new Map();

// listen 撞 TIME_WAIT 时的重试参数（仅自己的旧实例会占端口）
const LISTEN_RETRY: number = 5;
const LISTEN_RETRY_DELAY_MS: number = 1000;
// 响应后等对端关闭的兜底时长
const RESPONSE_CLOSE_GUARD_MS: number = 5000;
// 请求头上限（请求行 + 全部头）：仍未见到结束空行即视为异常请求，直接断开
const MAX_HEADER_BYTES: number = 64 * 1024;

// 已解析的请求头
interface RequestHead {
  // 头部总长（含结尾空行）
  length: number;
  contentLength: number;
}

/**
 * 构造 200 信封结果。
 *
 * @param payload - data 字段内容（interface / 数组 / Record 均可）。
 * @returns HttpResult。
 */
export function ok(payload?: Object): HttpResult {
  return {status: 200, ok: true, payload: payload};
}

/**
 * 构造错误信封结果。
 *
 * @param status - HTTP 状态码。
 * @param code - 稳定错误码（web 侧映射 PlatformError.code）。
 * @param message - 诊断信息。
 * @param retryable - 是否可重试。
 * @returns HttpResult。
 */
export function fail(status: number, code: string, message: string,
  retryable: boolean = false): HttpResult {
  return {status: status, ok: false, error: {code: code, message: message, retryable: retryable}};
}

/**
 * 序列化信封响应报文。
 */
function envelopeResponse(result: HttpResult): Uint8Array {
  // 用 deprecated 的 encode 而非 encodeInto：后者在 SDK d.ts 中单参/双参两个签名并存，
  // ArkTS 运行时重载绑定错位（真机崩在 encodeInto(x).byteLength，JS_ERROR 杀进程，2026-11-17）
  const encoder: util.TextEncoder = new util.TextEncoder();
  // ArkTS 无对象字面量动态键：分别构造两种信封
  let bodyText: string;
  if (result.ok) {
    bodyText = result.payload === undefined
      ? '{"ok":true}'
      : `{"ok":true,"data":${JSON.stringify(result.payload)}}`;
  } else {
    const error: HttpErrorBody = result.error ?? {code: 'E_IO', message: 'unknown', retryable: false};
    bodyText = `{"ok":false,"error":${JSON.stringify(error)}}`;
  }
  const body: Uint8Array = encoder.encode(bodyText);
  const head: Uint8Array = encoder.encode(responseHead(result.status, body.byteLength));
  const output: Uint8Array = new Uint8Array(head.byteLength + body.byteLength);
  output.set(head, 0);
  output.set(body, head.byteLength);
  return output;
}

/**
 * 构造响应头。contentLength 为负表示 chunked（正文长度由分段产出器决定）。
 *
 * @param status - HTTP 状态码。
 * @param contentLength - 正文长度；负数为 chunked。
 * @returns 响应头文本。
 */
function responseHead(status: number, contentLength: number): string {
  const lengthLine: string = contentLength >= 0
    ? `Content-Length: ${contentLength}\r\n`
    : 'Transfer-Encoding: chunked\r\n';
  return `HTTP/1.1 ${status} ${status === 200 ? 'OK' : 'Error'}\r\n` +
    'Content-Type: application/json; charset=utf-8\r\n' +
    lengthLine +
    'Access-Control-Allow-Origin: *\r\n' +
    'Connection: close\r\n\r\n';
}

/**
 * 把一段响应体包装成一个 HTTP chunk（十六进制长度 + CRLF + 数据 + CRLF）。
 *
 * @param piece - 一段响应体字节。
 * @returns 可直接发送的完整 chunk。
 */
function chunkFrame(piece: Uint8Array): ArrayBuffer {
  const head: Uint8Array = new util.TextEncoder().encode(`${piece.byteLength.toString(16)}\r\n`);
  const frame: Uint8Array = new Uint8Array(head.byteLength + piece.byteLength + 2);
  frame.set(head, 0);
  frame.set(piece, head.byteLength);
  frame[head.byteLength + piece.byteLength] = 13;
  frame[head.byteLength + piece.byteLength + 1] = 10;
  return frame.buffer;
}

/**
 * 解析请求头：定位头部结束，取 Content-Length。
 *
 * @param headText - 累计收到的文本（至少含请求行与全部头）。
 * @returns 头部总长与 body 长度；头部尚未结束返回 null。
 */
function parseHead(headText: string): RequestHead | null {
  const headerEnd: number = headText.indexOf('\r\n\r\n');
  if (headerEnd < 0) {
    return null;
  }
  let contentLength: number = 0;
  const lines: Array<string> = headText.substring(0, headerEnd).split('\r\n');
  for (let index: number = 1; index < lines.length; index += 1) {
    const line: string = lines[index];
    const colon: number = line.indexOf(':');
    if (colon > 0 && line.substring(0, colon).trim().toLowerCase() === 'content-length') {
      const parsed: number = Number(line.substring(colon + 1).trim());
      if (!Number.isNaN(parsed) && parsed >= 0) {
        contentLength = parsed;
      }
    }
  }
  return {length: headerEnd + 4, contentLength: contentLength};
}

/**
 * 把先后收到的字节块拼成一段连续字节（只在请求收全后调用一次）。
 *
 * @param chunks - 字节块。
 * @param total - 总字节数。
 * @returns 连续的字节视图。
 */
function concatChunks(chunks: Array<Uint8Array>, total: number): Uint8Array {
  const output: Uint8Array = new Uint8Array(new ArrayBuffer(total));
  let offset: number = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

/**
 * 解析请求行 + 头 + body；返回 null 表示还需继续收数据。
 *
 * @param raw - 累计收到的文本。
 * @param receivedBytes - 累计收到的字节数（HTTP 头是 ASCII，可精确推算 body 起点）。
 * @returns 完整请求或 null。
 */
function parseRequest(raw: string, receivedBytes: number): HttpRequest | null {
  const headerEnd: number = raw.indexOf('\r\n\r\n');
  if (headerEnd < 0) {
    return null;
  }
  const headerText: string = raw.substring(0, headerEnd);
  const lines: Array<string> = headerText.split('\r\n');
  const requestLine: Array<string> = (lines[0] ?? '').split(' ');
  if (requestLine.length < 2) {
    return null;
  }
  const method: string = requestLine[0];
  const rawTarget: string = requestLine[1];
  const queryStart: number = rawTarget.indexOf('?');
  let path: string = queryStart >= 0 ? rawTarget.substring(0, queryStart) : rawTarget;
  const query: Map<string, string> = new Map();
  if (queryStart >= 0) {
    const pairs: Array<string> = rawTarget.substring(queryStart + 1).split('&');
    for (const pair of pairs) {
      const equal: number = pair.indexOf('=');
      if (equal > 0) {
        query.set(pair.substring(0, equal), decodeURIComponent(pair.substring(equal + 1)));
      }
    }
  }
  try {
    path = decodeURIComponent(path);
  } catch (error) {
    // 非法转义保持原样，交给路由白名单拒绝
  }
  // Content-Length 定长读取 body
  let contentLength: number = 0;
  for (let index = 1; index < lines.length; index += 1) {
    const line: string = lines[index];
    const colon: number = line.indexOf(':');
    if (colon > 0 && line.substring(0, colon).trim().toLowerCase() === 'content-length') {
      const parsed: number = Number(line.substring(colon + 1).trim());
      if (!Number.isNaN(parsed) && parsed >= 0) {
        contentLength = parsed;
      }
    }
  }
  // body 完整性：头部与分隔符均为 ASCII 单字节，字节数即字符数
  const bodyStart: number = headerEnd + 4;
  const receivedBodyBytes: number = receivedBytes - bodyStart;
  if (receivedBodyBytes < contentLength) {
    return null; // body 未收全
  }
  const body: string = contentLength > 0 ? raw.substring(bodyStart, bodyStart + contentLength) : '';
  // 安全线：路径逃逸一律交给路由层判断，这里仅暴露原文
  return {method: method, path: path, query: query, body: body};
}

/**
 * 响应完成后的连接收尾：等对端读到响应并主动关闭（Connection: close 语义），
 * 服务端不先发 FIN——服务端主动 close 会让监听端口进入 TIME_WAIT，
 * Ability 销毁重建后重 listen 会 EEXIST（真机复现过，2026-11-17）。
 * 对端不守规矩时由兜底定时器关闭。
 */
const finishResponse = (name: string, client: socket.TCPSocketConnection): void => {
  const guardTimer: number = setTimeout(() => {
    client.close();
  }, RESPONSE_CLOSE_GUARD_MS);
  client.on('close', () => {
    clearTimeout(guardTimer);
  });
};

/**
 * 发送响应：普通信封一次性发送；带分段产出器的响应用 chunked 逐段发送
 * （内存占用与响应大小无关）。
 *
 * @param name - 服务名（日志）。
 * @param client - 客户端连接。
 * @param result - 处理结果。
 */
async function sendResult(name: string, client: socket.TCPSocketConnection,
  result: HttpResult): Promise<void> {
  const encoder: util.TextEncoder = new util.TextEncoder();
  const stream: HttpBodyStream | undefined = result.body;
  if (stream === undefined) {
    await client.send({data: envelopeResponse(result).buffer});
  } else {
    await client.send({data: encoder.encode(responseHead(result.status, -1)).buffer});
    let piece: Uint8Array | null = stream.next();
    while (piece !== null) {
      if (piece.byteLength > 0) {
        await client.send({data: chunkFrame(piece)});
      }
      piece = stream.next();
    }
    await client.send({data: encoder.encode('0\r\n\r\n').buffer});
  }
  finishResponse(name, client);
}

/**
 * 启动一个具名回环 HTTP 服务（幂等：已启动则先停再启，
 * 覆盖 Ability 销毁重建时 onCreate 重跑的常态场景）。
 *
 * @param name - 服务名（日志与停止时标识，须唯一）。
 * @param port - 监听端口（Ports.ets 登记）。
 * @param handler - 业务路由。
 * @returns 监听就绪后 resolve。
 */
export async function startMiniHttp(name: string, port: number, handler: HttpHandler): Promise<void> {
  if (services.has(name)) {
    log(`mini-http [${name}] already started; restarting for ability re-create`);
    await stopMiniHttp(name);
  }
  const server: socket.TCPSocketServer = socket.constructTCPSocketServerInstance();
  // TIME_WAIT 残留（上一生命周期服务端连接未完全释放）时延迟重试：
  // 端口只属于本服务（Ports.ets 登记），占用者只会是自己的旧实例
  let lastError: Error | null = null;
  for (let attempt: number = 0; attempt < LISTEN_RETRY; attempt += 1) {
    try {
      await server.listen({address: '127.0.0.1', port: port, family: 1});
      lastError = null;
      break;
    } catch (error) {
      lastError = error as Error;
      log(`mini-http [${name}] listen attempt ${attempt + 1} failed: ${lastError.message}`);
      await new Promise<void>(resolve => setTimeout(resolve, LISTEN_RETRY_DELAY_MS));
    }
  }
  if (lastError !== null) {
    throw lastError;
  }
  services.set(name, {server: server, clients: new Set()});
  log(`mini-http [${name}] listening on 127.0.0.1:${port}`);
  server.on('connect', (client: socket.TCPSocketConnection) => {
    const entry: ServiceEntry | undefined = services.get(name);
    if (entry === undefined) {
      client.close();
      return;
    }
    entry.clients.add(client);
    const decoder: util.TextDecoder = util.TextDecoder.create('utf-8');
    // 请求体按块收集、收全后一次性拼接再整体解码。此前逐块追加到字符串：大请求体下是平方级
    // 拷贝（真机实测 44MB 的保存请求耗时 185s，主线程全程被占），且逐块解码会切坏
    // 跨块的多字节字符
    const chunks: Array<Uint8Array> = [];
    let receivedBytes: number = 0;
    let headText: string = '';
    let head: RequestHead | null = null;
    client.on('message', (info: socket.SocketMessageInfo) => {
      const chunk: Uint8Array = new Uint8Array(info.message);
      chunks.push(chunk);
      receivedBytes += chunk.byteLength;
      if (head === null) {
        // 头部是 ASCII：只累积到头部结束为止，不参与后面的整体解码
        headText += decoder.decodeToString(chunk);
        head = parseHead(headText);
        if (head === null) {
          if (headText.length > MAX_HEADER_BYTES) {
            log(`mini-http [${name}] request header too large; closing`);
            client.close();
          }
          return;
        }
      }
      if (receivedBytes < head.length + head.contentLength) {
        return; // body 未收全
      }
      const raw: string = decoder.decodeToString(concatChunks(chunks, receivedBytes));
      chunks.length = 0;
      const request: HttpRequest | null = parseRequest(raw, receivedBytes);
      if (request === null) {
        // 头部已完整却解析不出请求行：请求非法，不必再等
        client.close();
        return;
      }
      // CORS 预检：ArkWeb fetch 的 JSON POST 会先发 OPTIONS（非简单请求），
      // 不回预检会导致页面侧全部写请求失败（真机实测 2026-11-18；
      // GET 是简单请求无预检，curl 无 CORS，故此前仅页面 POST 失败）
      if (request.method === 'OPTIONS') {
        const preflight: Uint8Array = new util.TextEncoder().encodeInto(
          'HTTP/1.1 204 No Content\r\n' +
          'Access-Control-Allow-Origin: *\r\n' +
          'Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n' +
          'Access-Control-Allow-Headers: Content-Type\r\n' +
          'Access-Control-Max-Age: 86400\r\n' +
          'Content-Length: 0\r\n' +
          'Connection: close\r\n\r\n');
        client.send({data: preflight.buffer}).then(() => {
          client.close(); // 预检连接即关（无 TIME_WAIT 顾虑：客户端发起的下一个请求是新连接）
        }).catch(() => {
          client.close();
        });
        return;
      }
      handler(request).then((result: HttpResult) => {
        sendResult(name, client, result).catch((error: Error) => {
          log(`mini-http [${name}] response failed: ${error.message}`);
          client.close();
        });
      }).catch((error: Error) => {
        log(`mini-http [${name}] handler failed: ${error.message}`);
        sendResult(name, client, fail(500, 'E_IO', error.message)).catch(() => {
          client.close();
        });
      });
    });
    client.on('close', () => {
      entry.clients.delete(client);
    });
  });
}

/**
 * 停止一个具名服务：关闭全部客户端连接并停止监听；可重复调用。
 *
 * @param name - 服务名。
 * @returns 全部资源关闭后 resolve。
 */
export async function stopMiniHttp(name: string): Promise<void> {
  const entry: ServiceEntry | undefined = services.get(name);
  if (entry === undefined) {
    return;
  }
  services.delete(name);
  for (const client of entry.clients) {
    try {
      await client.close();
    } catch (error) {
      log(`mini-http [${name}] client close failed: ${(error as Error).message}`);
    }
  }
  entry.clients.clear();
  try {
    await entry.server.close();
  } catch (error) {
    log(`mini-http [${name}] server close failed: ${(error as Error).message}`);
  }
}
