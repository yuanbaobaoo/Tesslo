//! 鸿蒙 BLE 适配器：经 ArkTS 桥的回环端口转发到系统蓝牙。

use super::*;

// ---------------------------------------------------------------------------
// OHOS BLE 适配器：通过 ArkTS 桥的 TCP 行式 JSON 通信。
// ---------------------------------------------------------------------------

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;

/// ArkTS BLE 桥端口。
pub const OHOS_BLE_BRIDGE_PORT: u16 = 20113;

/// 桥错误文本里的「权限被拒」标记（ArkTS 侧 `BleTcpBridge.ets` 下发的
/// `bluetooth permission denied`；大小写不敏感）。
const BRIDGE_PERMISSION_DENIED_MARKER: &str = "permission denied";

/// 桥错误文本里的「用户取消」标记（大小写不敏感）。
const BRIDGE_CANCELLED_MARKER: &str = "cancel";

/// 权限被拒时上抛的宿主错误文本（稳定码 + 中文诊断）。
const PERMISSION_DENIED_MESSAGE: &str = "蓝牙权限被拒绝";

/// 桥错误事件的分类：宿主判定桥错误的唯一入口。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BridgeErrorKind {
    /// 权限被拒：上抛稳定码 `E_NO_AUTH`。
    PermissionDenied,
    /// 用户取消：保持既有行为（扫描结束，不提示）。
    Cancelled,
    /// 其它桥错误：保持既有失败行为。
    Other,
}

/// 判定一条桥错误文本属于哪一类。
///
/// 判定收敛在此一处：前端只按宿主给的稳定码分流，不再各自猜桥协议文本。
fn classify_bridge_error(text: &str) -> BridgeErrorKind {
    let lowered = text.to_lowercase();
    if lowered.contains(BRIDGE_PERMISSION_DENIED_MARKER) {
        BridgeErrorKind::PermissionDenied
    } else if lowered.contains(BRIDGE_CANCELLED_MARKER) {
        BridgeErrorKind::Cancelled
    } else {
        BridgeErrorKind::Other
    }
}

/// 通过 127.0.0.1:20113 桥接 ArkTS 蓝牙能力的适配器。
pub struct OhosBleAdapter {
    /// 与桥的连接。
    stream: Option<TcpStream>,
    /// 读缓冲。
    reader: Option<BufReader<TcpStream>>,
    /// 请求序号。
    next_id: u64,
    /// 桥端口（测试用回环端口覆盖）。
    port: u16,
}

impl Default for OhosBleAdapter {
    fn default() -> Self {
        Self {
            stream: None,
            reader: None,
            next_id: 1,
            port: OHOS_BLE_BRIDGE_PORT,
        }
    }
}

impl OhosBleAdapter {
    /// 新建适配器（首次使用时连接桥）。
    pub fn new() -> Self {
        Self::default()
    }

    /// 新建连接到指定端口的适配器（测试用假桥）。
    #[cfg(test)]
    fn with_port(port: u16) -> Self {
        Self {
            port,
            ..Self::default()
        }
    }

    /// 确保持久连接。
    fn ensure(&mut self) -> Result<(), String> {
        if self.stream.is_some() {
            return Ok(());
        }
        let stream = TcpStream::connect(("127.0.0.1", self.port))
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
    fn scan(
        &mut self,
        name: Option<&str>,
        name_prefix: Option<&str>,
    ) -> Result<Vec<Peripheral>, String> {
        if self.send(json!({"op": "scan"})).is_err() {
            return Ok(Vec::new());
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
                Some("error") => {
                    let text = value
                        .get("error")
                        .and_then(Value::as_str)
                        .unwrap_or_default();
                    match classify_bridge_error(text) {
                        // 权限被拒要作为稳定码上抛（前端据此显示拒绝态，而不是空列表）。
                        BridgeErrorKind::PermissionDenied => {
                            return Err(LinkErrorCode::NoAuth.to_text(PERMISSION_DENIED_MESSAGE));
                        }
                        // 用户取消与其它桥错误保持既有行为：结束扫描并返回已发现的外设。
                        BridgeErrorKind::Cancelled | BridgeErrorKind::Other => break,
                    }
                }
                _ => {}
            }
        }
        Ok(found)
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

    #[test]
    fn bridge_error_classification_splits_permission_cancel_and_other() {
        // 桥侧权限拒绝文案（ArkTS `BleTcpBridge.ets`）→ 权限被拒。
        assert_eq!(
            classify_bridge_error("bluetooth permission denied"),
            BridgeErrorKind::PermissionDenied
        );
        // 大小写不敏感。
        assert_eq!(
            classify_bridge_error("Bluetooth Permission Denied"),
            BridgeErrorKind::PermissionDenied
        );
        // 用户取消与其它错误各自归类，不与权限被拒混淆。
        assert_eq!(
            classify_bridge_error("scan cancelled by user"),
            BridgeErrorKind::Cancelled
        );
        assert_eq!(
            classify_bridge_error("Bluetooth is off"),
            BridgeErrorKind::Other
        );
        assert_eq!(classify_bridge_error(""), BridgeErrorKind::Other);
    }

    #[test]
    fn scan_reports_permission_denied_with_stable_code() {
        let port =
            spawn_fake_bridge(&[r#"{"event":"error","error":"bluetooth permission denied"}"#]);
        let mut adapter = OhosBleAdapter::with_port(port);
        let error = adapter.scan(None, None).expect_err("权限被拒");
        assert_eq!(error, "[E_NO_AUTH] 蓝牙权限被拒绝");
    }

    #[test]
    fn scan_collects_devices_until_scan_end() {
        let port = spawn_fake_bridge(&[
            r#"{"event":"scan","deviceId":"d1","name":"BBC micro:bit","rssi":-45}"#,
            r#"{"event":"scanEnd"}"#,
        ]);
        let mut adapter = OhosBleAdapter::with_port(port);
        let devices = adapter.scan(None, None).expect("扫描成功");
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].id, "d1");
        assert_eq!(devices[0].name, "BBC micro:bit");
        assert_eq!(devices[0].rssi, -45);
    }

    #[test]
    fn scan_keeps_other_bridge_errors_as_empty_result() {
        // 非权限类错误保持既有行为：结束扫描并返回空列表（不是失败）。
        let port = spawn_fake_bridge(&[r#"{"event":"error","error":"Bluetooth is off"}"#]);
        let mut adapter = OhosBleAdapter::with_port(port);
        let devices = adapter.scan(None, None).expect("扫描结束");
        assert!(devices.is_empty());
    }

    #[test]
    fn connect_keeps_raw_bridge_error_text() {
        // 连接路径行为不变：桥错误文本原样上抛，不带稳定码前缀。
        let port = spawn_fake_bridge(&[
            r#"{"event":"error","id":1,"error":"bluetooth permission denied"}"#,
        ]);
        let mut adapter = OhosBleAdapter::with_port(port);
        let error = adapter.connect("d1").expect_err("连接失败");
        assert_eq!(error, "bluetooth permission denied");
    }
}
