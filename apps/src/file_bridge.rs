//! 鸿蒙文件桥客户端：与 ArkTS 文件桥通信，实现「系统保存位置选择 + 落盘」。
//!
//! 鸿蒙的系统文件选择器（`@ohos.file.picker` 的 `DocumentViewPicker`）只返回
//! URI，SDK 没有 URI→路径的反向接口（`@ohos.file.fileuri` 只有
//! `getUriFromPath`；`@ohos.file.fileAccess` 自 API 23 起废弃且仅限系统应用；
//! `@ohos.file.fs` 没有 `realpath`），因此落盘动作必须由 ArkTS 侧完成：宿主把
//! 导出字节经本桥送到 ArkTS，桥用 `fs.openSync(uri)` 写入用户选定的位置。
//!
//! 协议：TCP 行式 JSON（与 BLE 桥同一套约定），端口 20114（20113 是 BLE 桥）。
//! 错误码沿用宿主既有约定：通道异常 `E_IO`、入参非法 `E_INVALID`、用户取消
//! `E_CANCELLED`；本模块不引入新码。

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};

/// ArkTS 文件桥端口（20113 是 BLE 桥）。
pub const OHOS_FILE_BRIDGE_PORT: u16 = 20114;

/// 保存目标令牌前缀：宿主内部流转的句柄，不是文件系统路径。
///
/// 鸿蒙侧系统选择器只给出 URI，没有路径；令牌把「用户在保存框里选定的位置」
/// 在宿主与 ArkTS 桥之间流转，`project_export_commit` 见到该前缀就走桥落盘。
pub const SAVE_TARGET_PREFIX: &str = "ohos-save://";

/// 稳定错误码（与 `apps/ui/src/platform/errors.ts` 的码表对齐）。
const CODE_IO: &str = "E_IO";
const CODE_INVALID: &str = "E_INVALID";
const CODE_CANCELLED: &str = "E_CANCELLED";
const CODE_UNSUPPORTED: &str = "E_UNSUPPORTED";

/// 等待系统保存框回应的上限：用户要挑目录与文件名，给足时间。
const PICK_TIMEOUT: Duration = Duration::from_secs(150);

/// 写块 / 收尾等短操作的上限。
const IO_TIMEOUT: Duration = Duration::from_secs(30);

/// 连接失败时的重试间隔提示（不自动重试，由调用方决定）。
const CONNECT_RETRY_HINT: &str = "确认鸿蒙壳已启动且文件桥在监听";

/// 用户取消时的稳定错误文本。
const CANCELLED_MESSAGE: &str = "用户取消了选择";

/// 桥不可达时的错误标记（连接被拒：ArkTS 侧文件桥没启动）。
///
/// 能力不可用与通道异常要分开：前者回 `E_UNSUPPORTED`，前端据此回退作品库
/// 导出目录（既有回退链路仍然可用）；后者回 `E_IO`。
const UNREACHABLE_MARKER: &str = "文件桥不可达";

/// 能力不可用时的稳定错误文本（前端据此回退作品库导出目录）。
const UNAVAILABLE_MESSAGE: &str = "当前设备未提供保存位置选择（文件桥不可达）";

/// 一次桥请求的结果。
#[derive(Debug, PartialEq, Eq)]
enum BridgeOutcome {
    /// 桥按期望事件回应。
    Ok(Value),
    /// 用户在系统选择器里取消。
    Cancelled,
    /// 桥回了错误事件（文本为桥侧原文）。
    Failed(String),
}

/// 桥协议的一次往返结果。
#[derive(Debug, PartialEq, Eq)]
enum RoundTrip {
    /// 通道正常。
    Ok(BridgeOutcome),
    /// 通道异常（连接失败 / 读超时 / 协议不匹配）。
    Channel(String),
}

/// 用户在系统保存框里选定的落盘目标。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SaveTarget {
    /// 宿主内部令牌（写块与收尾用它）。
    pub token: String,
    /// 系统选择器返回的 URI（落盘位置标识；鸿蒙侧没有路径形态）。
    pub uri: String,
}

/// 文件桥客户端：一条持久连接 + 行式 JSON 请求 / 事件。
struct FileBridgeClient {
    /// 桥端口。
    port: u16,
    /// 与桥的连接。
    stream: Option<TcpStream>,
    /// 读缓冲。
    reader: Option<BufReader<TcpStream>>,
    /// 请求序号。
    next_id: u64,
    /// 上一次请求是否以通道异常收场（需要丢掉连接后重连）。
    broken: bool,
}

impl FileBridgeClient {
    /// 新建客户端（首次使用时才连接）。
    fn new(port: u16) -> Self {
        Self {
            port,
            stream: None,
            reader: None,
            next_id: 1,
            broken: false,
        }
    }

    /// 确保持久连接。
    fn ensure(&mut self) -> Result<(), String> {
        if self.stream.is_some() {
            return Ok(());
        }
        let stream = TcpStream::connect(("127.0.0.1", self.port)).map_err(|error| {
            format!("{UNREACHABLE_MARKER}：连接失败：{error}（{CONNECT_RETRY_HINT}）")
        })?;
        let reader = BufReader::new(stream.try_clone().map_err(|error| error.to_string())?);
        self.reader = Some(reader);
        self.stream = Some(stream);
        Ok(())
    }

    /// 丢掉当前连接（通道异常后重连）。
    fn reset(&mut self) {
        self.stream = None;
        self.reader = None;
        self.broken = false;
    }

    /// 发送一行 JSON。
    fn send(&mut self, value: Value) -> Result<(), String> {
        self.ensure()?;
        let stream = self
            .stream
            .as_mut()
            .ok_or_else(|| "文件桥未连接".to_string())?;
        let mut line = serde_json::to_string(&value).map_err(|error| error.to_string())?;
        line.push('\n');
        stream
            .write_all(line.as_bytes())
            .map_err(|error| error.to_string())
    }

    /// 读一行 JSON 事件。
    fn read_event(&mut self) -> Result<Value, String> {
        let reader = self
            .reader
            .as_mut()
            .ok_or_else(|| "文件桥未连接".to_string())?;
        let mut line = String::new();
        let read = reader
            .read_line(&mut line)
            .map_err(|error| error.to_string())?;
        if read == 0 {
            return Err("文件桥已关闭".to_string());
        }
        serde_json::from_str(line.trim()).map_err(|error| error.to_string())
    }

    /// 发一次请求并等回对应事件。
    ///
    /// @param payload - 请求体（`id` 由本方法补齐）。
    /// @param expect - 期望的事件名。
    /// @param timeout - 读超时。
    /// @returns 桥事件结果。
    fn request(&mut self, mut payload: Value, expect: &str, timeout: Duration) -> RoundTrip {
        let id = self.next_id;
        self.next_id += 1;
        if let Some(map) = payload.as_object_mut() {
            map.insert("id".to_string(), json!(id));
        }
        if let Err(error) = self.send(payload) {
            self.broken = true;
            return RoundTrip::Channel(error);
        }
        let stream = match self.stream.as_mut() {
            Some(stream) => stream,
            None => {
                self.broken = true;
                return RoundTrip::Channel("文件桥未连接".to_string());
            }
        };
        if let Err(error) = stream.set_read_timeout(Some(timeout)) {
            self.broken = true;
            return RoundTrip::Channel(error.to_string());
        }
        loop {
            let value = match self.read_event() {
                Ok(value) => value,
                Err(error) => {
                    self.broken = true;
                    return RoundTrip::Channel(error);
                }
            };
            let same_id = value.get("id").and_then(Value::as_u64) == Some(id);
            let kind = value
                .get("event")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if kind == "error" && (same_id || value.get("id").is_none()) {
                let text = value
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("文件桥错误")
                    .to_string();
                return RoundTrip::Ok(BridgeOutcome::Failed(text));
            }
            if kind == "cancelled" && (same_id || value.get("id").is_none()) {
                return RoundTrip::Ok(BridgeOutcome::Cancelled);
            }
            if same_id && kind == expect {
                return RoundTrip::Ok(BridgeOutcome::Ok(value));
            }
        }
    }
}

/// 全局客户端（宿主命令之间复用一条连接；通道异常后自动重连）。
static BRIDGE_CLIENT: Mutex<Option<FileBridgeClient>> = Mutex::new(None);

/// 取全局客户端锁。
fn client_lock() -> Result<MutexGuard<'static, Option<FileBridgeClient>>, String> {
    BRIDGE_CLIENT
        .lock()
        .map_err(|_| format!("[{CODE_IO}] 文件桥客户端锁失败"))
}

/// 借全局客户端做一次桥操作：通道异常后丢掉连接（下次重连）。
fn with_client<T>(
    operation: impl FnOnce(&mut FileBridgeClient) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = client_lock()?;
    if guard.is_none() {
        *guard = Some(FileBridgeClient::new(OHOS_FILE_BRIDGE_PORT));
    }
    let client = guard.as_mut().expect("刚写入的客户端");
    let result = operation(client);
    if client.broken {
        client.reset();
    }
    result
}

/// 在给定客户端上发一次请求：通道异常映射成 `E_IO` 宿主错误。
fn request_on(
    client: &mut FileBridgeClient,
    payload: Value,
    expect: &str,
    timeout: Duration,
) -> Result<BridgeOutcome, String> {
    match client.request(payload, expect, timeout) {
        RoundTrip::Ok(outcome) => Ok(outcome),
        RoundTrip::Channel(error) => Err(format!("[{CODE_IO}] 文件桥通道异常：{error}")),
    }
}

/// 把桥结果映射成宿主错误文本（取消与失败分流）。
fn outcome_error(outcome: BridgeOutcome) -> Option<String> {
    match outcome {
        BridgeOutcome::Ok(_) => None,
        BridgeOutcome::Cancelled => Some(format!("[{CODE_CANCELLED}] {CANCELLED_MESSAGE}")),
        BridgeOutcome::Failed(text) => Some(format!("[{CODE_IO}] 文件桥错误：{text}")),
    }
}

/// 判断导出目标文本是不是桥保存令牌；是则返回令牌主体。
///
/// @param text - 导出目标文本。
/// @returns 令牌主体（非空且合法）。
pub fn save_target_token(text: &str) -> Option<&str> {
    let body = text.trim().strip_prefix(SAVE_TARGET_PREFIX)?;
    if valid_target_id(body) {
        Some(body)
    } else {
        None
    }
}

/// 校验令牌主体：非空，且只含字母、数字、`-` 与 `_`。
///
/// 令牌由桥自增分配（`S` + 序号）；收紧字符集后，路径形态的入参一律判非法，
/// 不会被当成令牌发往桥。
///
/// @param id - 令牌主体。
/// @returns 合法时为 true。
fn valid_target_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
}

/// 打开系统保存框，让用户选择落盘位置。
///
/// @param default_name - 默认文件名（调用方已校验不含路径分隔符）。
/// @returns 令牌与落盘位置标识（URI）。
pub fn pick_save_target(default_name: &str) -> Result<SaveTarget, String> {
    with_client(|client| pick_save_target_on(client, default_name))
}

/// 在给定客户端上打开系统保存框。
fn pick_save_target_on(
    client: &mut FileBridgeClient,
    default_name: &str,
) -> Result<SaveTarget, String> {
    if default_name.trim().is_empty() {
        return Err(format!("[{CODE_INVALID}] 默认文件名不能为空"));
    }
    let outcome = match request_on(
        client,
        json!({"op": "pickSave", "defaultName": default_name}),
        "picked",
        PICK_TIMEOUT,
    ) {
        Ok(outcome) => outcome,
        Err(error) => {
            // 桥不可达 = 该能力当前不可用：回 E_UNSUPPORTED，前端回退作品库导出目录。
            if error.contains(UNREACHABLE_MARKER) {
                return Err(format!("[{CODE_UNSUPPORTED}] {UNAVAILABLE_MESSAGE}"));
            }
            return Err(error);
        }
    };
    let value = match outcome {
        BridgeOutcome::Ok(value) => value,
        other => return Err(outcome_error(other).expect("非成功结果必有错误文本")),
    };
    let token = value
        .get("token")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let uri = value
        .get("uri")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if token.is_empty() || uri.is_empty() {
        return Err(format!("[{CODE_IO}] 文件桥未回传保存目标"));
    }
    Ok(SaveTarget {
        token: format!("{SAVE_TARGET_PREFIX}{token}"),
        uri,
    })
}

/// 往保存目标写一块字节。
///
/// @param id - 保存令牌主体（`save_target_token` 解析出的部分）。
/// @param bytes - 字节块。
/// @returns 累计已写字节。
pub fn write_save_chunk(id: &str, bytes: &[u8]) -> Result<u64, String> {
    with_client(|client| write_save_chunk_on(client, id, bytes))
}

/// 在给定客户端上写一块字节。
fn write_save_chunk_on(
    client: &mut FileBridgeClient,
    id: &str,
    bytes: &[u8],
) -> Result<u64, String> {
    if !valid_target_id(id) {
        return Err(format!("[{CODE_INVALID}] 保存目标令牌非法：{id}"));
    }
    let outcome = request_on(
        client,
        json!({"op": "writeChunk", "token": id, "dataBase64": STANDARD.encode(bytes)}),
        "written",
        IO_TIMEOUT,
    )?;
    let value = match outcome {
        BridgeOutcome::Ok(value) => value,
        other => return Err(outcome_error(other).expect("非成功结果必有错误文本")),
    };
    Ok(value
        .get("written")
        .and_then(Value::as_u64)
        .unwrap_or_default())
}

/// 收尾保存目标：关闭句柄，返回落盘位置标识（URI）。
///
/// @param id - 保存令牌主体（`save_target_token` 解析出的部分）。
/// @returns 落盘位置标识。
pub fn close_save_target(id: &str) -> Result<String, String> {
    with_client(|client| close_save_target_on(client, id))
}

/// 在给定客户端上收尾保存目标。
fn close_save_target_on(client: &mut FileBridgeClient, id: &str) -> Result<String, String> {
    if !valid_target_id(id) {
        return Err(format!("[{CODE_INVALID}] 保存目标令牌非法：{id}"));
    }
    let outcome = request_on(
        client,
        json!({"op": "closeFile", "token": id}),
        "closed",
        IO_TIMEOUT,
    )?;
    let value = match outcome {
        BridgeOutcome::Ok(value) => value,
        other => return Err(outcome_error(other).expect("非成功结果必有错误文本")),
    };
    Ok(value
        .get("uri")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string())
}

/// 放弃保存目标：关闭句柄并清理可能残留的空文件。
///
/// 放弃失败不阻断调用方（导出失败路径上原始错误优先）。
///
/// @param id - 保存令牌主体（`save_target_token` 解析出的部分）。
/// @returns 放弃结果。
pub fn abort_save_target(id: &str) -> Result<(), String> {
    if !valid_target_id(id) {
        return Ok(());
    }
    // 放弃是清理动作：任何失败都不阻断调用方（导出失败路径上原始错误优先）。
    let _ = with_client(|client| {
        let outcome = request_on(
            client,
            json!({"op": "abortFile", "token": id}),
            "aborted",
            IO_TIMEOUT,
        )?;
        match outcome {
            BridgeOutcome::Ok(_) => Ok(()),
            BridgeOutcome::Cancelled => Ok(()),
            BridgeOutcome::Failed(_) => Ok(()),
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::io::BufRead;
    use std::net::TcpListener;
    use std::thread;

    /// 起一个假桥：接受一条连接、读掉请求行后按脚本逐行回事件；返回监听端口。
    fn spawn_fake_bridge(script: &[&'static str]) -> u16 {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("监听");
        let port = listener.local_addr().expect("本地地址").port();
        let script = script.to_vec();
        thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let mut reader = BufReader::new(stream.try_clone().expect("克隆连接"));
            let mut request = String::new();
            let _ = reader.read_line(&mut request);
            for event in script {
                let _ = writeln!(stream, "{event}");
            }
            let _ = stream.flush();
        });
        port
    }

    /// 起一个假桥：读掉若干请求行后按脚本逐行回事件。
    fn spawn_fake_bridge_multi(requests: usize, script: &[&'static str]) -> u16 {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("监听");
        let port = listener.local_addr().expect("本地地址").port();
        let script = script.to_vec();
        thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let mut reader = BufReader::new(stream.try_clone().expect("克隆连接"));
            for _ in 0..requests {
                let mut request = String::new();
                if reader.read_line(&mut request).unwrap_or(0) == 0 {
                    return;
                }
            }
            for event in script {
                let _ = writeln!(stream, "{event}");
            }
            let _ = stream.flush();
        });
        port
    }

    /// 起一个假桥：每读掉一条请求行就回一条事件（与真实桥的交互节奏一致）。
    fn spawn_fake_bridge_interactive(script: &[&'static str]) -> u16 {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("监听");
        let port = listener.local_addr().expect("本地地址").port();
        let script = script.to_vec();
        thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let mut reader = BufReader::new(stream.try_clone().expect("克隆连接"));
            for event in script {
                let mut request = String::new();
                if reader.read_line(&mut request).unwrap_or(0) == 0 {
                    return;
                }
                let _ = writeln!(stream, "{event}");
                let _ = stream.flush();
            }
        });
        port
    }

    #[test]
    fn save_target_token_recognises_only_well_formed_tokens() {
        assert_eq!(save_target_token("ohos-save://S1"), Some("S1"));
        // 前后空白按宿主口径忽略。
        assert_eq!(save_target_token("  ohos-save://S7\n"), Some("S7"));
        // 普通路径不是令牌。
        assert_eq!(save_target_token("/Users/me/a.tess"), None);
        // 前缀后为空不算令牌（入参非法）。
        assert_eq!(save_target_token("ohos-save://"), None);
        assert_eq!(save_target_token(""), None);
        // 令牌主体只允许字母数字与 `-` / `_`：路径形态一律不认。
        assert_eq!(save_target_token("ohos-save://../etc"), None);
        assert_eq!(save_target_token("ohos-save://a b"), None);
        assert_eq!(save_target_token("ohos-save://S-1_x"), Some("S-1_x"));
    }

    #[test]
    fn bridge_outcome_maps_to_stable_error_codes() {
        // 用户取消 → E_CANCELLED（前端按取消静默处理）。
        assert_eq!(
            outcome_error(BridgeOutcome::Cancelled),
            Some("[E_CANCELLED] 用户取消了选择".to_string())
        );
        // 桥侧失败 → E_IO。
        assert_eq!(
            outcome_error(BridgeOutcome::Failed("picker timeout".to_string())),
            Some("[E_IO] 文件桥错误：picker timeout".to_string())
        );
        // 成功不带错误。
        assert_eq!(outcome_error(BridgeOutcome::Ok(json!({}))), None);
    }

    #[test]
    fn request_returns_picked_event_payload() {
        let port = spawn_fake_bridge(&[
            r#"{"event":"picked","id":1,"token":"S1","uri":"file://docs/a.tess"}"#,
        ]);
        let mut client = FileBridgeClient::new(port);
        let outcome = client.request(
            json!({"op": "pickSave", "defaultName": "a.tess"}),
            "picked",
            Duration::from_secs(5),
        );
        match outcome {
            RoundTrip::Ok(BridgeOutcome::Ok(value)) => {
                assert_eq!(value.get("token").and_then(Value::as_str), Some("S1"));
                assert_eq!(
                    value.get("uri").and_then(Value::as_str),
                    Some("file://docs/a.tess")
                );
            }
            other => panic!("期望 picked 事件，实际：{other:?}"),
        }
    }

    #[test]
    fn request_maps_cancelled_event_to_cancelled_outcome() {
        let port = spawn_fake_bridge(&[r#"{"event":"cancelled","id":1}"#]);
        let mut client = FileBridgeClient::new(port);
        let outcome = client.request(
            json!({"op": "pickSave", "defaultName": "a.tess"}),
            "picked",
            Duration::from_secs(5),
        );
        assert_eq!(outcome, RoundTrip::Ok(BridgeOutcome::Cancelled));
    }

    #[test]
    fn request_maps_bridge_error_event_to_failed_outcome() {
        let port = spawn_fake_bridge(&[r#"{"event":"error","id":1,"error":"picker timeout"}"#]);
        let mut client = FileBridgeClient::new(port);
        let outcome = client.request(
            json!({"op": "pickSave", "defaultName": "a.tess"}),
            "picked",
            Duration::from_secs(5),
        );
        assert_eq!(
            outcome,
            RoundTrip::Ok(BridgeOutcome::Failed("picker timeout".to_string()))
        );
    }

    #[test]
    fn request_reports_channel_error_when_bridge_is_absent() {
        // 先占一个端口再释放，连接必然失败。
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("监听");
        let port = listener.local_addr().expect("本地地址").port();
        drop(listener);
        let mut client = FileBridgeClient::new(port);
        let outcome = client.request(json!({"op": "ping"}), "pong", Duration::from_secs(2));
        assert!(matches!(outcome, RoundTrip::Channel(_)), "{outcome:?}");
    }

    #[test]
    fn write_chunk_sends_base64_and_reads_accumulated_bytes() {
        let port = spawn_fake_bridge(&[r#"{"event":"written","id":1,"written":5}"#]);
        let mut client = FileBridgeClient::new(port);
        let outcome = client.request(
            json!({
                "op": "writeChunk",
                "token": "S1",
                "dataBase64": STANDARD.encode(b"hello")
            }),
            "written",
            Duration::from_secs(5),
        );
        match outcome {
            RoundTrip::Ok(BridgeOutcome::Ok(value)) => {
                assert_eq!(value.get("written").and_then(Value::as_u64), Some(5));
            }
            other => panic!("期望 written 事件，实际：{other:?}"),
        }
    }

    #[test]
    fn close_file_returns_location_identifier() {
        let port = spawn_fake_bridge(&[r#"{"event":"closed","id":1,"uri":"file://docs/a.tess"}"#]);
        let mut client = FileBridgeClient::new(port);
        let outcome = client.request(
            json!({"op": "closeFile", "token": "S1"}),
            "closed",
            Duration::from_secs(5),
        );
        match outcome {
            RoundTrip::Ok(BridgeOutcome::Ok(value)) => {
                assert_eq!(
                    value.get("uri").and_then(Value::as_str),
                    Some("file://docs/a.tess")
                );
            }
            other => panic!("期望 closed 事件，实际：{other:?}"),
        }
    }

    #[test]
    fn request_ignores_unrelated_events_until_target_arrives() {
        // 桥可能先回别的 id 的事件；按 id 匹配，不误判。
        let port = spawn_fake_bridge_multi(
            1,
            &[
                r#"{"event":"written","id":99,"written":1}"#,
                r#"{"event":"picked","id":1,"token":"S1","uri":"file://docs/a.tess"}"#,
            ],
        );
        let mut client = FileBridgeClient::new(port);
        let outcome = client.request(
            json!({"op": "pickSave", "defaultName": "a.tess"}),
            "picked",
            Duration::from_secs(5),
        );
        assert!(
            matches!(outcome, RoundTrip::Ok(BridgeOutcome::Ok(_))),
            "{outcome:?}"
        );
    }

    #[test]
    fn abort_target_tolerates_unknown_token() {
        // 令牌格式非法时放弃操作按成功处理（导出失败路径上原始错误优先）。
        assert_eq!(abort_save_target("not-a-token"), Ok(()));
    }

    #[test]
    fn pick_save_target_returns_prefixed_token_and_uri() {
        let port = spawn_fake_bridge(&[
            r#"{"event":"picked","id":1,"token":"S1","uri":"file://docs/a.tess"}"#,
        ]);
        let mut client = FileBridgeClient::new(port);
        let target = pick_save_target_on(&mut client, "a.tess").expect("选中位置");
        assert_eq!(target.token, "ohos-save://S1");
        assert_eq!(target.uri, "file://docs/a.tess");
    }

    #[test]
    fn pick_save_target_rejects_empty_default_name() {
        let mut client = FileBridgeClient::new(1);
        let error = pick_save_target_on(&mut client, "  ").expect_err("空文件名");
        assert!(error.starts_with("[E_INVALID]"), "{error}");
    }

    #[test]
    fn pick_save_target_maps_unreachable_bridge_to_unsupported() {
        // 桥不可达（ArkTS 侧文件桥没启动）= 能力不可用：回 E_UNSUPPORTED，
        // 前端据此回退作品库导出目录（既有回退链路仍然可用）。
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("监听");
        let port = listener.local_addr().expect("本地地址").port();
        drop(listener);
        let mut client = FileBridgeClient::new(port);
        let error = pick_save_target_on(&mut client, "a.tess").expect_err("桥不可达");
        assert!(error.starts_with("[E_UNSUPPORTED]"), "{error}");
        assert!(error.contains(UNAVAILABLE_MESSAGE), "{error}");
    }

    #[test]
    fn pick_save_target_maps_cancel_to_cancelled_error() {
        let port = spawn_fake_bridge(&[r#"{"event":"cancelled","id":1}"#]);
        let mut client = FileBridgeClient::new(port);
        let error = pick_save_target_on(&mut client, "a.tess").expect_err("取消");
        assert_eq!(error, "[E_CANCELLED] 用户取消了选择");
    }

    #[test]
    fn write_and_close_save_target_round_trip() {
        // 假桥按请求节奏逐条回应（writeChunk / closeFile）。
        let port = spawn_fake_bridge_interactive(&[
            r#"{"event":"written","id":1,"written":5}"#,
            r#"{"event":"closed","id":2,"uri":"file://docs/a.tess"}"#,
        ]);
        let mut client = FileBridgeClient::new(port);
        let written = write_save_chunk_on(&mut client, "S1", b"hello").expect("写块");
        assert_eq!(written, 5);
        let uri = close_save_target_on(&mut client, "S1").expect("收尾");
        assert_eq!(uri, "file://docs/a.tess");
    }

    #[test]
    fn write_save_target_rejects_malformed_token() {
        let mut client = FileBridgeClient::new(1);
        // 路径形态的入参不是令牌主体：按入参非法拒绝，不发往桥。
        let error = write_save_chunk_on(&mut client, "/tmp/a.tess", b"x").expect_err("非法令牌");
        assert!(error.starts_with("[E_INVALID]"), "{error}");
        let error = write_save_chunk_on(&mut client, "", b"x").expect_err("空令牌");
        assert!(error.starts_with("[E_INVALID]"), "{error}");
    }
}
