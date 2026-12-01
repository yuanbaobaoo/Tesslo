//! Scratch Link 协议核心：JSON-RPC 编解码、BLE 会话状态机与适配器接口。
//!
//! 本 crate 先实现协议与假适配器，原生 BLE 适配器由平台层实现后注入。

#![deny(missing_docs)]

use std::collections::HashMap;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// JSON-RPC 请求。
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Request {
    /// 固定 `2.0`。
    pub jsonrpc: String,
    /// 请求 ID。
    pub id: Value,
    /// 方法名。
    pub method: String,
    /// 参数。
    #[serde(default)]
    pub params: Value,
}

/// JSON-RPC 错误。
#[derive(Debug, Clone, Serialize)]
pub struct RpcError {
    /// 错误码。
    pub code: i32,
    /// 说明。
    pub message: String,
}

/// JSON-RPC 响应（成功或失败）。
#[derive(Debug, Clone, Serialize)]
pub struct Response {
    /// 固定 `2.0`。
    pub jsonrpc: &'static str,
    /// 对应请求 ID。
    pub id: Value,
    /// 结果。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    /// 错误。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<RpcError>,
}

impl Response {
    /// 成功响应。
    pub fn ok(id: Value, result: Value) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: Some(result),
            error: None,
        }
    }

    /// 失败响应。
    pub fn err(id: Value, code: i32, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: None,
            error: Some(RpcError {
                code,
                message: message.into(),
            }),
        }
    }
}

/// 一个可发现的外设。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Peripheral {
    /// 平台外设 ID。
    pub id: String,
    /// 广播名。
    pub name: String,
    /// 信号强度。
    pub rssi: i32,
}

/// BLE 适配器：扫描、连接与 GATT 操作由平台层实现。
pub trait BleAdapter {
    /// 按名称/前缀扫描。
    fn scan(&mut self, name: Option<&str>, name_prefix: Option<&str>) -> Vec<Peripheral>;
    /// 连接并返回服务表（UUID → 特征 UUID 列表）。
    fn connect(&mut self, peripheral_id: &str) -> Result<HashMap<String, Vec<String>>, String>;
    /// 断开。
    fn disconnect(&mut self, peripheral_id: &str) -> Result<(), String>;
}

/// 假适配器：无硬件环境下的协议测试/回退。
#[derive(Debug, Default)]
pub struct FakeAdapter {
    /// 已连接外设。
    connected: HashMap<String, HashMap<String, Vec<String>>>,
}

impl BleAdapter for FakeAdapter {
    fn scan(&mut self, name: Option<&str>, name_prefix: Option<&str>) -> Vec<Peripheral> {
        let device = Peripheral {
            id: "fake-peripheral".to_string(),
            name: "Fake micro:bit".to_string(),
            rssi: -42,
        };
        let matches = name.is_none_or(|expected| expected == device.name)
            && name_prefix.is_none_or(|prefix| device.name.starts_with(prefix));
        if matches { vec![device] } else { Vec::new() }
    }

    fn connect(&mut self, peripheral_id: &str) -> Result<HashMap<String, Vec<String>>, String> {
        if peripheral_id != "fake-peripheral" {
            return Err("unknown peripheral".to_string());
        }
        let services = HashMap::from([(
            "0000180f-0000-1000-8000-00805f9b34fb".to_string(),
            vec!["00002a19-0000-1000-8000-00805f9b34fb".to_string()],
        )]);
        self.connected
            .insert(peripheral_id.to_string(), services.clone());
        Ok(services)
    }

    fn disconnect(&mut self, peripheral_id: &str) -> Result<(), String> {
        self.connected.remove(peripheral_id);
        Ok(())
    }
}

/// 一条 Scratch Link 会话。
pub struct Session<A: BleAdapter> {
    /// 适配器。
    adapter: A,
    /// 已连接外设。
    connected: HashMap<String, HashMap<String, Vec<String>>>,
}

impl<A: BleAdapter> Session<A> {
    /// 新建会话。
    pub fn new(adapter: A) -> Self {
        Self {
            adapter,
            connected: HashMap::new(),
        }
    }

    /// 处理一条 JSON-RPC 文本；解析失败返回 Null id 的错误响应。
    pub fn handle_text(&mut self, text: &str) -> Response {
        let request: Request = match serde_json::from_str(text) {
            Ok(request) => request,
            Err(error) => {
                return Response::err(Value::Null, -32700, format!("parse error: {error}"));
            }
        };
        self.handle(request)
    }

    /// 处理一条请求。
    pub fn handle(&mut self, request: Request) -> Response {
        let id = request.id.clone();
        match request.method.as_str() {
            "discover" => {
                let name = request.params.get("name").and_then(Value::as_str);
                let prefix = request.params.get("namePrefix").and_then(Value::as_str);
                let peripherals = self
                    .adapter
                    .scan(name, prefix)
                    .into_iter()
                    .map(|device| json!({"peripheralId": device.id, "name": device.name, "rssi": device.rssi}))
                    .collect::<Vec<_>>();
                Response::ok(id, json!({"peripherals": peripherals}))
            }
            "connect" => {
                let Some(peripheral_id) =
                    request.params.get("peripheralId").and_then(Value::as_str)
                else {
                    return Response::err(id, -32602, "missing peripheralId");
                };
                match self.adapter.connect(peripheral_id) {
                    Ok(services) => {
                        self.connected
                            .insert(peripheral_id.to_string(), services.clone());
                        Response::ok(id, json!({"services": services}))
                    }
                    Err(error) => Response::err(id, -32000, error),
                }
            }
            "disconnect" => {
                let Some(peripheral_id) =
                    request.params.get("peripheralId").and_then(Value::as_str)
                else {
                    return Response::err(id, -32602, "missing peripheralId");
                };
                self.connected.remove(peripheral_id);
                match self.adapter.disconnect(peripheral_id) {
                    Ok(()) => Response::ok(id, json!({})),
                    Err(error) => Response::err(id, -32000, error),
                }
            }
            other => Response::err(id, -32601, format!("unknown method: {other}")),
        }
    }

    /// 已连接外设数量。
    pub fn connected_count(&self) -> usize {
        self.connected.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discover_and_connect() {
        let mut session = Session::new(FakeAdapter::default());
        let response =
            session.handle_text(r#"{"jsonrpc":"2.0","id":1,"method":"discover","params":{}}"#);
        let value = serde_json::to_value(&response).expect("响应");
        assert_eq!(value["result"]["peripherals"][0]["name"], "Fake micro:bit");

        let response = session.handle_text(
            r#"{"jsonrpc":"2.0","id":2,"method":"connect","params":{"peripheralId":"fake-peripheral"}}"#,
        );
        let value = serde_json::to_value(&response).expect("响应");
        assert!(value["result"]["services"].is_object());
        assert_eq!(session.connected_count(), 1);

        let response = session.handle_text(
            r#"{"jsonrpc":"2.0","id":3,"method":"disconnect","params":{"peripheralId":"fake-peripheral"}}"#,
        );
        assert!(response.error.is_none());
        assert_eq!(session.connected_count(), 0);
    }

    #[test]
    fn rejects_unknown_method_and_bad_json() {
        let mut session = Session::new(FakeAdapter::default());
        let unknown = session.handle_text(r#"{"jsonrpc":"2.0","id":4,"method":"nope"}"#);
        assert_eq!(unknown.error.expect("错误").code, -32601);
        let broken = session.handle_text("{");
        assert_eq!(broken.error.expect("错误").code, -32700);
    }

    #[test]
    fn filters_by_name_prefix() {
        let mut session = Session::new(FakeAdapter::default());
        let response = session.handle_text(
            r#"{"jsonrpc":"2.0","id":5,"method":"discover","params":{"namePrefix":"Nope"}}"#,
        );
        let value = serde_json::to_value(&response).expect("响应");
        assert_eq!(
            value["result"]["peripherals"].as_array().map(Vec::len),
            Some(0)
        );
    }
}

// ---------------------------------------------------------------------------
// WebSocket 服务：在回环地址上跑 Scratch Link 协议。
// ---------------------------------------------------------------------------

use std::io;
use std::net::{SocketAddr, TcpListener, ToSocketAddrs};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::{self, JoinHandle};

use tungstenite::Message;

/// 运行中的 Link 服务。
pub struct Server {
    /// 监听地址。
    addr: SocketAddr,
    /// 停止标记。
    stop: Arc<AtomicBool>,
    /// accept 线程。
    handle: Option<JoinHandle<()>>,
}

impl Server {
    /// 在 `addr` 上启动服务；每个连接用 `factory` 新建适配器。
    ///
    /// @param addr - 监听地址（测试可用端口 0）。
    /// @param factory - 适配器工厂。
    pub fn start<A, F>(addr: impl ToSocketAddrs, factory: F) -> io::Result<Self>
    where
        A: BleAdapter + Send + 'static,
        F: Fn() -> A + Send + Sync + 'static,
    {
        let listener = TcpListener::bind(addr)?;
        listener.set_nonblocking(true)?;
        let addr = listener.local_addr()?;
        let stop = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&stop);
        let factory = Arc::new(factory);
        let handle = thread::spawn(move || {
            while !flag.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let _ = stream.set_nonblocking(false);
                        let factory = Arc::clone(&factory);
                        thread::spawn(move || {
                            let _ = serve_connection(stream, factory());
                        });
                    }
                    Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });
        Ok(Self {
            addr,
            stop,
            handle: Some(handle),
        })
    }

    /// 监听地址。
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    /// 停止服务（等待 accept 线程退出）。
    pub fn stop(mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// 处理单条 WebSocket 连接。
fn serve_connection<A: BleAdapter>(stream: std::net::TcpStream, adapter: A) -> Result<(), String> {
    let mut socket = tungstenite::accept(stream).map_err(|error| error.to_string())?;
    let mut session = Session::new(adapter);
    loop {
        match socket.read() {
            Ok(Message::Text(text)) => {
                let response = session.handle_text(text.as_str());
                let payload =
                    serde_json::to_string(&response).map_err(|error| error.to_string())?;
                socket
                    .send(Message::Text(payload))
                    .map_err(|error| error.to_string())?;
            }
            Ok(Message::Binary(bytes)) => {
                if let Ok(text) = std::str::from_utf8(&bytes) {
                    let response = session.handle_text(text);
                    let payload =
                        serde_json::to_string(&response).map_err(|error| error.to_string())?;
                    socket
                        .send(Message::Text(payload))
                        .map_err(|error| error.to_string())?;
                }
            }
            Ok(Message::Close(_)) | Err(_) => break,
            Ok(_) => {}
        }
    }
    Ok(())
}

#[cfg(test)]
mod server_tests {
    use super::*;

    #[test]
    fn websocket_round_trip() {
        let server = Server::start("127.0.0.1:0", FakeAdapter::default).expect("启动");
        let url = format!("ws://{}/scratch/ble", server.addr());
        let (mut socket, _) = tungstenite::connect(url).expect("连接");
        socket
            .send(Message::Text(
                r#"{"jsonrpc":"2.0","id":1,"method":"discover","params":{}}"#.into(),
            ))
            .expect("发送");
        let reply = socket.read().expect("接收");
        let text = reply.into_text().expect("文本");
        assert!(text.contains("Fake micro:bit"), "{text}");
        let _ = socket.close(None);
        server.stop();
    }
}

// ---------------------------------------------------------------------------
// OHOS BLE 适配器：通过 ArkTS 桥的 TCP 行式 JSON 通信。
// ---------------------------------------------------------------------------

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;

/// ArkTS BLE 桥端口。
pub const OHOS_BLE_BRIDGE_PORT: u16 = 20113;

/// 通过 127.0.0.1:20113 桥接 ArkTS 蓝牙能力的适配器。
pub struct OhosBleAdapter {
    /// 与桥的连接。
    stream: Option<TcpStream>,
    /// 读缓冲。
    reader: Option<BufReader<TcpStream>>,
    /// 请求序号。
    next_id: u64,
}

impl Default for OhosBleAdapter {
    fn default() -> Self {
        Self {
            stream: None,
            reader: None,
            next_id: 1,
        }
    }
}

impl OhosBleAdapter {
    /// 新建适配器（首次使用时连接桥）。
    pub fn new() -> Self {
        Self::default()
    }

    /// 确保持久连接。
    fn ensure(&mut self) -> Result<(), String> {
        if self.stream.is_some() {
            return Ok(());
        }
        let stream = TcpStream::connect(("127.0.0.1", OHOS_BLE_BRIDGE_PORT))
            .map_err(|error| format!("连接 BLE 桥失败：{error}"))?;
        stream
            .set_read_timeout(Some(Duration::from_secs(8)))
            .map_err(|error| error.to_string())?;
        let reader = BufReader::new(stream.try_clone().map_err(|error| error.to_string())?);
        self.reader = Some(reader);
        self.stream = Some(stream);
        Ok(())
    }

    /// 发送一行 JSON。
    fn send(&mut self, value: Value) -> Result<(), String> {
        self.ensure()?;
        let stream = self
            .stream
            .as_mut()
            .ok_or_else(|| "BLE 桥未连接".to_string())?;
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
            .ok_or_else(|| "BLE 桥未连接".to_string())?;
        let mut line = String::new();
        let read = reader
            .read_line(&mut line)
            .map_err(|error| error.to_string())?;
        if read == 0 {
            return Err("BLE 桥已关闭".to_string());
        }
        serde_json::from_str(line.trim()).map_err(|error| error.to_string())
    }

    /// 等待指定 id 的事件（error 或目标事件）。
    fn wait_for(&mut self, id: u64, event: &str) -> Result<Value, String> {
        loop {
            let value = self.read_event()?;
            let same_id = value.get("id").and_then(Value::as_u64) == Some(id);
            let kind = value
                .get("event")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if kind == "error" && (same_id || value.get("id").is_none()) {
                return Err(value
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("BLE 桥错误")
                    .to_string());
            }
            if same_id && kind == event {
                return Ok(value);
            }
        }
    }
}

impl BleAdapter for OhosBleAdapter {
    fn scan(&mut self, name: Option<&str>, name_prefix: Option<&str>) -> Vec<Peripheral> {
        if self.send(json!({"op": "scan"})).is_err() {
            return Vec::new();
        }
        let mut found = Vec::new();
        loop {
            let Ok(value) = self.read_event() else { break };
            match value.get("event").and_then(Value::as_str) {
                Some("scan") => {
                    let id = value
                        .get("deviceId")
                        .and_then(Value::as_str)
                        .unwrap_or_default();
                    let device_name = value
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or_default();
                    let matches = name.is_none_or(|expected| expected == device_name)
                        && name_prefix.is_none_or(|prefix| device_name.starts_with(prefix));
                    if matches && !id.is_empty() {
                        found.push(Peripheral {
                            id: id.to_string(),
                            name: device_name.to_string(),
                            rssi: value.get("rssi").and_then(Value::as_i64).unwrap_or(0) as i32,
                        });
                    }
                }
                Some("scanEnd") => break,
                Some("error") => break,
                _ => {}
            }
        }
        found
    }

    fn connect(&mut self, peripheral_id: &str) -> Result<HashMap<String, Vec<String>>, String> {
        let id = self.next_id;
        self.next_id += 1;
        self.send(json!({"op": "connect", "id": id, "deviceId": peripheral_id}))?;
        self.wait_for(id, "connect")?;
        let id = self.next_id;
        self.next_id += 1;
        self.send(json!({"op": "getServices", "id": id}))?;
        let services = self.wait_for(id, "services")?;
        let mut result = HashMap::new();
        if let Some(list) = services.get("serviceList").and_then(Value::as_array) {
            for service in list {
                let uuid = service
                    .get("uuid")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let characters = service
                    .get("characteristics")
                    .and_then(Value::as_array)
                    .map(|items| {
                        items
                            .iter()
                            .filter_map(|item| item.get("uuid").and_then(Value::as_str))
                            .map(str::to_string)
                            .collect()
                    })
                    .unwrap_or_default();
                if !uuid.is_empty() {
                    result.insert(uuid.to_string(), characters);
                }
            }
        }
        Ok(result)
    }

    fn disconnect(&mut self, peripheral_id: &str) -> Result<(), String> {
        if self.stream.is_none() {
            return Ok(());
        }
        self.send(json!({"op": "disconnect", "deviceId": peripheral_id}))
    }
}
