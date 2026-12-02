//! 鸿蒙 BLE 适配器：经 ArkTS 桥的回环端口转发到系统蓝牙。

use super::*;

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
