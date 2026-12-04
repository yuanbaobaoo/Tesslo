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

/// Link 层稳定错误码（与 `apps/ui/src/platform/errors.ts` 的码表对齐；
/// 码值是协议字段，不得改名）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LinkErrorCode {
    /// 权限被拒（蓝牙授权未通过等）。
    NoAuth,
}

impl LinkErrorCode {
    /// 稳定码文本。
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NoAuth => "E_NO_AUTH",
        }
    }

    /// 宿主错误文本（`[稳定码] 中文诊断`）；前端按码解析，文本只作兜底。
    pub fn to_text(self, message: &str) -> String {
        format!("[{}] {}", self.as_str(), message)
    }
}

/// BLE 适配器：扫描、连接与 GATT 操作由平台层实现。
pub trait BleAdapter {
    /// 按名称/前缀扫描。
    ///
    /// 扫不到设备不算失败（返回空列表）；失败时返回宿主错误文本，
    /// 文本带稳定码前缀（如 `[E_NO_AUTH] 蓝牙权限被拒绝`），供前端按码分流。
    fn scan(
        &mut self,
        name: Option<&str>,
        name_prefix: Option<&str>,
    ) -> Result<Vec<Peripheral>, String>;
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
    fn scan(
        &mut self,
        name: Option<&str>,
        name_prefix: Option<&str>,
    ) -> Result<Vec<Peripheral>, String> {
        let device = Peripheral {
            id: "fake-peripheral".to_string(),
            name: "Fake micro:bit".to_string(),
            rssi: -42,
        };
        let matches = name.is_none_or(|expected| expected == device.name)
            && name_prefix.is_none_or(|prefix| device.name.starts_with(prefix));
        Ok(if matches { vec![device] } else { Vec::new() })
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
                match self.adapter.scan(name, prefix) {
                    Ok(peripherals) => {
                        let peripherals = peripherals
                            .into_iter()
                            .map(|device| {
                                json!({"peripheralId": device.id, "name": device.name, "rssi": device.rssi})
                            })
                            .collect::<Vec<_>>();
                        Response::ok(id, json!({"peripherals": peripherals}))
                    }
                    // 适配器失败原样上抛：错误文本已带稳定码前缀。
                    Err(error) => Response::err(id, -32000, error),
                }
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

    #[test]
    fn stable_code_text_carries_bracket_prefix() {
        assert_eq!(LinkErrorCode::NoAuth.as_str(), "E_NO_AUTH");
        assert_eq!(
            LinkErrorCode::NoAuth.to_text("蓝牙权限被拒绝"),
            "[E_NO_AUTH] 蓝牙权限被拒绝"
        );
    }

    /// 只在测试里用的失败适配器：扫描固定失败。
    struct FailingAdapter;

    impl BleAdapter for FailingAdapter {
        fn scan(
            &mut self,
            _name: Option<&str>,
            _name_prefix: Option<&str>,
        ) -> Result<Vec<Peripheral>, String> {
            Err(LinkErrorCode::NoAuth.to_text("蓝牙权限被拒绝"))
        }

        fn connect(
            &mut self,
            _peripheral_id: &str,
        ) -> Result<HashMap<String, Vec<String>>, String> {
            Ok(HashMap::new())
        }

        fn disconnect(&mut self, _peripheral_id: &str) -> Result<(), String> {
            Ok(())
        }
    }

    #[test]
    fn discover_propagates_adapter_failure_with_stable_code() {
        // 扫描失败要带着稳定码上抛：宿主命令据此给前端「权限拒绝」而不是空列表。
        let mut session = Session::new(FailingAdapter);
        let response =
            session.handle_text(r#"{"jsonrpc":"2.0","id":6,"method":"discover","params":{}}"#);
        let error = response.error.expect("错误");
        assert_eq!(error.code, -32000);
        assert_eq!(error.message, "[E_NO_AUTH] 蓝牙权限被拒绝");
    }
}

mod ohos;
mod server;

pub use ohos::OhosBleAdapter;
pub use server::Server;
