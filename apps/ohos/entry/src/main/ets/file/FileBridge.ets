// 设备内文件桥：为 Rust 宿主提供「系统保存位置选择 + 按 URI 落盘」能力。
//
// 背景：鸿蒙的系统文件选择器（@ohos.file.picker 的 DocumentViewPicker）只返回
// URI，不返回文件系统路径；SDK 也没有 URI→路径的反向接口（@ohos.file.fileuri
// 只有 getUriFromPath，@ohos.file.fileAccess 自 API 23 起废弃且仅限系统应用，
// @ohos.file.fs 没有 realpath）。因此宿主（Rust）拿不到可直接落盘的路径，
// 落盘动作必须留在 ArkTS 侧：宿主把导出字节经本桥送来，桥用
// fs.openSync(uri) 打开用户选定的 URI 并写入。
//
// 协议：TCP 行式 JSON——客户端发 {"op":...,"id":N,...} 请求行，桥按行回
// {"event":...,"id":N,...} 事件行。端口 20114（20113 已被 BLE 桥占用）。

import socket from '@ohos.net.socket';
import util from '@ohos.util';
import picker from '@ohos.file.picker';
import fileIo from '@ohos.file.fs';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';

// 新壳内最小依赖：日志与端口常量内联
const log = (message: string): void => console.info('[file] ' + message);
const FILE_BRIDGE_PORT: number = 20114;

// 单次请求的等待上限（毫秒）：用户一直不点保存框，按超时收场。
const REQUEST_TIMEOUT_MS: number = 180000;
// 保存槽位的空闲上限（毫秒）：宿主异常退出后不留悬空 fd 与空文件。
const SLOT_TTL_MS: number = 180000;
// 单块写入上限（字节）：与宿主侧分块上限同量级，超限按协议错误拒绝。
const MAX_CHUNK_BYTES: number = 3 * 1024 * 1024;

/**
 * 桥协议请求行；字段按 op 取用，未用字段缺省。
 */
interface FileBridgeCommand {
  op: string;
  id?: number;
  defaultName?: string;
  token?: string;
  dataBase64?: string;
}

/**
 * 桥协议事件行；按 event 字段路由。
 */
interface FileBridgeEvent {
  event: string;
  id?: number;
  token?: string;
  uri?: string;
  written?: number;
  error?: string;
}

/**
 * 一个待写入的保存槽位：用户在系统选择器里选定的 URI + 已打开的句柄。
 */
interface SaveSlot {
  token: string;
  uri: string;
  // 已打开的文件句柄；首块写入时才打开（此前不占句柄）。
  file: fileIo.File | null;
  // 累计写入字节。
  written: number;
  // 最近一次访问时间（毫秒），用于空闲回收。
  touchedAt: number;
}

// 待写入的保存槽位（令牌 → 槽位）；令牌由桥自增分配。
const slots: Map<string, SaveSlot> = new Map();
// 令牌自增序号。
let tokenSeq: number = 0;
// 当前监听实例与活跃连接，供 stopTessloFileBridge 成对释放
let bridgeServer: socket.TCPSocketServer | null = null;
const bridgeClients: Set<socket.TCPSocketConnection> = new Set();

/**
 * base64 解码为字节数组；解码失败按异常上抛。
 */
function fromBase64(value: string): Uint8Array {
  return new util.Base64Helper().decodeSync(value);
}

/**
 * 下发一行 JSON 事件；连接已断等失败只记录，不向上抛。
 */
function send(client: socket.TCPSocketConnection, payload: FileBridgeEvent): void {
  client.send({data: JSON.stringify(payload) + '\n'}).catch((error: Error) => {
    log(`send failed: ${error.message}`);
  });
}

/**
 * 判定系统选择器的失败是不是「用户取消」。
 *
 * 依据：用户取消时 DocumentViewPicker 以 BusinessError 拒绝，消息里带
 * cancel 字样；部分系统版本直接用 13900042（未定义错误）表达取消。
 * 两种口径都判为取消，避免把取消当成失败弹给用户。
 */
function isCancelledError(error: BusinessError): boolean {
  const message = (error?.message ?? '').toLowerCase();
  if (message.includes('cancel')) {
    return true;
  }
  return error?.code === 13900042;
}

/**
 * 给 Promise 加超时兜底：超时后按异常拒绝，原始 Promise 继续跑但结果作废。
 */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve: (value: T) => void, reject: (error: Error) => void) => {
    const timer: number = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value: T) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: BusinessError) => {
        clearTimeout(timer);
        reject(error as Error);
      }
    );
  });
}

/**
 * 分配下一个保存令牌。
 */
function nextToken(): string {
  tokenSeq += 1;
  return `S${tokenSeq}`;
}

/**
 * 回收空闲超时的槽位：关句柄并丢掉槽位（宿主异常退出后的兜底）。
 */
function purgeExpiredSlots(): void {
  const now: number = Date.now();
  slots.forEach((slot: SaveSlot, token: string) => {
    if (now - slot.touchedAt <= SLOT_TTL_MS) {
      return;
    }
    closeSlotFile(slot);
    slots.delete(token);
    log(`slot ${token} expired`);
  });
}

/**
 * 关闭槽位的文件句柄（幂等）。
 */
function closeSlotFile(slot: SaveSlot): void {
  if (slot.file === null) {
    return;
  }
  try {
    fileIo.closeSync(slot.file);
  } catch (error) {
    log(`close failed: ${(error as BusinessError).message ?? error}`);
  }
  slot.file = null;
}

/**
 * 放弃一个槽位：只关句柄并丢掉槽位。
 *
 * 不删目标文件：系统保存界面在用户确认时已经建好（并可能截断同名）目标，
 * 宿主侧无法区分「系统新建的空文件」与「用户原有的同名文件」，删文件的风险
 * 大于留一个 0 字节文件的风险。
 */
function discardSlot(slot: SaveSlot): void {
  closeSlotFile(slot);
}

/**
 * 打开系统保存框，让用户选择落盘位置。
 *
 * 用 DocumentViewPicker.save()：系统自带保存界面，用户可改文件名与目录。
 * 选完只拿到 URI（没有路径），因此这里把 URI 存进槽位交给后续写块。
 */
async function handlePickSave(client: socket.TCPSocketConnection, command: FileBridgeCommand,
  context: common.UIAbilityContext): Promise<void> {
  const defaultName: string = (command.defaultName ?? '').trim();
  if (defaultName.length === 0) {
    send(client, {event: 'error', id: command.id, error: 'defaultName is required'});
    return;
  }
  try {
    purgeExpiredSlots();
    const documentPicker = new picker.DocumentViewPicker(context);
    const options = new picker.DocumentSaveOptions();
    options.newFileNames = [defaultName];
    // 不设置 autoCreateEmptyFile：该选项仅在 stage 模型（非 phone）可用，
    // 手机上按默认走——系统保存界面在用户确认时建好目标文件，宿主随后用
    // fs.openSync(uri) 打开它写入。
    const uris: string[] = await withTimeout(
      documentPicker.save(options),
      REQUEST_TIMEOUT_MS,
      'picker timeout'
    );
    if (uris.length === 0) {
      send(client, {event: 'cancelled', id: command.id});
      return;
    }
    const uri: string = uris[0];
    const token: string = nextToken();
    slots.set(token, {
      token: token,
      uri: uri,
      file: null,
      written: 0,
      touchedAt: Date.now()
    });
    log(`save target picked: ${uri}`);
    send(client, {event: 'picked', id: command.id, token: token, uri: uri});
  } catch (error) {
    const business = error as BusinessError;
    log(`pickSave failed: code=${business.code} message=${business.message}`);
    if (isCancelledError(business)) {
      send(client, {event: 'cancelled', id: command.id});
      return;
    }
    send(client, {
      event: 'error',
      id: command.id,
      error: `pickSave failed: ${business.message ?? error}`
    });
  }
}

/**
 * 写一块字节到用户选定的位置。
 *
 * 首块写入时才打开 URI（fs.openSync 明确支持 URI），之后沿用同一句柄顺序
 * 追加。
 */
function handleWriteChunk(client: socket.TCPSocketConnection, command: FileBridgeCommand): void {
  const token: string = command.token ?? '';
  const slot: SaveSlot | undefined = slots.get(token);
  if (slot === undefined) {
    send(client, {event: 'error', id: command.id, error: 'unknown save token'});
    return;
  }
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(command.dataBase64 ?? '');
  } catch (error) {
    send(client, {
      event: 'error',
      id: command.id,
      error: `invalid base64: ${(error as BusinessError).message ?? error}`
    });
    return;
  }
  if (bytes.byteLength > MAX_CHUNK_BYTES) {
    send(client, {event: 'error', id: command.id, error: 'chunk too large'});
    return;
  }
  try {
    if (slot.file === null) {
      slot.file = fileIo.openSync(
        slot.uri,
        fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC
      );
    }
    const buffer: ArrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    fileIo.writeSync(slot.file.fd, buffer);
    slot.written += bytes.byteLength;
    slot.touchedAt = Date.now();
    send(client, {event: 'written', id: command.id, written: slot.written});
  } catch (error) {
    const business = error as BusinessError;
    log(`write failed: ${business.message ?? error}`);
    // 写失败即丢弃槽位：句柄已不可用，重试会以 TRUNC 重开并丢掉已写内容。
    closeSlotFile(slot);
    slots.delete(token);
    send(client, {
      event: 'error',
      id: command.id,
      error: `write failed: ${business.message ?? error}`
    });
  }
}

/**
 * 收尾：关句柄、丢掉槽位；回一个落盘位置标识（URI）。
 */
function handleCloseFile(client: socket.TCPSocketConnection, command: FileBridgeCommand): void {
  const token: string = command.token ?? '';
  const slot: SaveSlot | undefined = slots.get(token);
  if (slot === undefined) {
    send(client, {event: 'error', id: command.id, error: 'unknown save token'});
    return;
  }
  closeSlotFile(slot);
  slots.delete(token);
  log(`save target closed: ${slot.written} bytes -> ${slot.uri}`);
  send(client, {event: 'closed', id: command.id, uri: slot.uri});
}

/**
 * 放弃保存目标：关句柄、清理可能残留的空文件、丢掉槽位。
 */
function handleAbortFile(client: socket.TCPSocketConnection, command: FileBridgeCommand): void {
  const token: string = command.token ?? '';
  const slot: SaveSlot | undefined = slots.get(token);
  if (slot === undefined) {
    send(client, {event: 'aborted', id: command.id});
    return;
  }
  discardSlot(slot);
  slots.delete(token);
  send(client, {event: 'aborted', id: command.id});
}

/**
 * 处理单条桥命令；任何失败都以 error / cancelled 事件回执，绝不静默丢命令。
 */
async function handleCommand(client: socket.TCPSocketConnection, command: FileBridgeCommand,
  context: common.UIAbilityContext): Promise<void> {
  if (command.op === 'ping') {
    send(client, {event: 'pong', id: command.id});
    return;
  }
  if (command.op === 'pickSave') {
    await handlePickSave(client, command, context);
    return;
  }
  if (command.op === 'writeChunk') {
    handleWriteChunk(client, command);
    return;
  }
  if (command.op === 'closeFile') {
    handleCloseFile(client, command);
    return;
  }
  if (command.op === 'abortFile') {
    handleAbortFile(client, command);
    return;
  }
  send(client, {event: 'error', id: command.id, error: `unsupported op: ${command.op}`});
}

/**
 * 处理单个客户端连接：按行拆包分发命令。
 */
function handleConnection(client: socket.TCPSocketConnection,
  context: common.UIAbilityContext): void {
  const decoder: util.TextDecoder = util.TextDecoder.create('utf-8');
  let pending: string = '';

  client.on('message', (info: socket.SocketMessageInfo) => {
    pending += decoder.decode(new Uint8Array(info.message));
    let newline: number = pending.indexOf('\n');
    while (newline >= 0) {
      const line: string = pending.slice(0, newline).trim();
      pending = pending.slice(newline + 1);
      newline = pending.indexOf('\n');
      if (line.length === 0) continue;
      let command: FileBridgeCommand;
      try {
        command = JSON.parse(line) as FileBridgeCommand;
      } catch (error) {
        send(client, {event: 'error', error: 'invalid json'});
        continue;
      }
      if (typeof command.op !== 'string' || command.op.length === 0) {
        send(client, {event: 'error', error: 'op must be a non-empty string'});
        continue;
      }
      // handleCommand 内部已兜底；挂 catch 防 floating promise
      handleCommand(client, command, context).catch((error: Error) => {
        log(`command failed: ${error.message}`);
      });
    }
  });

  client.on('close', () => {
    bridgeClients.delete(client);
  });
}

/**
 * 启动文件桥；端口默认 20114（20113 是 BLE 桥）。
 *
 * @param port 监听端口
 * @param context UIAbility 上下文（系统选择器需要它才能拉起界面）
 * @returns 监听就绪后 resolve
 */
export async function startTessloFileBridge(port: number = FILE_BRIDGE_PORT,
  context: common.UIAbilityContext): Promise<void> {
  const server = socket.constructTCPSocketServerInstance();
  await server.listen({address: '127.0.0.1', port: port, family: 1});
  bridgeServer = server;
  log(`file bridge listening on 127.0.0.1:${port}`);
  server.on('connect', (client: socket.TCPSocketConnection) => {
    bridgeClients.add(client);
    handleConnection(client, context);
  });
}

/**
 * 停止文件桥：关闭全部客户端连接、丢掉全部槽位并停止监听；可重复调用。
 *
 * @returns 全部资源关闭后 resolve
 */
export async function stopTessloFileBridge(): Promise<void> {
  for (const slot of slots.values()) {
    closeSlotFile(slot);
  }
  slots.clear();
  for (const client of bridgeClients) {
    try {
      await client.close();
    } catch (error) {
      log(`bridge client close failed: ${(error as BusinessError).message ?? error}`);
    }
  }
  bridgeClients.clear();
  const server: socket.TCPSocketServer | null = bridgeServer;
  bridgeServer = null;
  if (server !== null) {
    try {
      await server.close();
    } catch (error) {
      log(`bridge server close failed: ${(error as BusinessError).message ?? error}`);
    }
  }
}
