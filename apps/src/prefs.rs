//! 宿主偏好持久化：`<应用数据目录>/prefs.json`。
//!
//! 页面在鸿蒙 WebView 里拿不到 localStorage（ArkWeb 的 `domStorageAccess`
//! 默认关闭且不可配），语言 / 颜色模式 / 触屏档位需要落到宿主侧。这里只
//! 承载低频的小型字符串映射，业务语义（键名、默认值）留在页面偏好层。

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::Value;
use tauri::AppHandle;

use crate::projects::app_data_dir;

/// 偏好文件名。
const PREFS_FILE_NAME: &str = "prefs.json";

/// 偏好对象序列化后的字节上限（与页面侧全量映射总量对应）。
const PREFS_MAX_BYTES: usize = 64 * 1024;

/// 原子写临时文件序号（同毫秒内多次写入也不撞名）。
static PREFS_TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// 读取偏好对象。
///
/// 文件不存在、读取失败或 JSON 损坏时返回 `null` 并记录，不阻塞页面启动。
///
/// @param app - 应用句柄。
/// @returns 偏好对象；没有可读偏好时为 `null`。
#[tauri::command]
pub fn prefs_read(app: AppHandle) -> Result<Option<Value>, String> {
    let path = prefs_path(&app)?;
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            // 读失败按「没有偏好」降级：页面会回退默认主题 / 语言。
            eprintln!("读取偏好文件失败：{}（{error}）", path.display());
            return Ok(None);
        }
    };
    match parse_prefs_text(&text) {
        Some(prefs) => Ok(Some(prefs)),
        None => {
            eprintln!("偏好文件内容损坏，已忽略：{}", path.display());
            Ok(None)
        }
    }
}

/// 写入偏好对象（全量覆盖）。
///
/// 只接受 JSON 对象且值均为字符串；序列化后超过 64 KiB 返回
/// `[E_INVALID]`。落盘用同目录临时文件 + rename，写到一半崩溃不会留下
/// 半截 JSON。
///
/// @param app - 应用句柄。
/// @param prefs - 全量偏好映射。
#[tauri::command]
pub fn prefs_write(app: AppHandle, prefs: Value) -> Result<(), String> {
    let text = serialize_prefs(&prefs)?;
    let path = prefs_path(&app)?;
    write_bytes_atomic(&path, text.as_bytes())
}

/// 偏好文件路径（应用数据目录由 `projects::app_data_dir` 统一解析）。
///
/// @param app - 应用句柄。
/// @returns `prefs.json` 的绝对路径。
fn prefs_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_data_dir(app)?.join(PREFS_FILE_NAME))
}

/// 校验并序列化偏好对象。
///
/// @param prefs - 待写入的 JSON 值。
/// @returns 紧凑 JSON 文本。
fn serialize_prefs(prefs: &Value) -> Result<String, String> {
    let object = prefs
        .as_object()
        .ok_or_else(|| "[E_INVALID] 偏好必须是 JSON 对象".to_string())?;
    for (key, value) in object {
        if !value.is_string() {
            return Err(format!("[E_INVALID] 偏好值必须是字符串：{key}"));
        }
    }
    let text = serde_json::to_string(prefs)
        .map_err(|error| format!("[E_INVALID] 偏好序列化失败：{error}"))?;
    if text.len() > PREFS_MAX_BYTES {
        return Err(format!(
            "[E_INVALID] 偏好内容超过上限（{PREFS_MAX_BYTES} 字节）：{} 字节",
            text.len()
        ));
    }
    Ok(text)
}

/// 解析偏好文本；不是「字符串值对象」的 JSON 视为损坏。
///
/// @param text - 文件内容。
/// @returns 偏好对象；损坏时为 `None`。
fn parse_prefs_text(text: &str) -> Option<Value> {
    let value = serde_json::from_str::<Value>(text).ok()?;
    let object = value.as_object()?;
    if !object.values().all(Value::is_string) {
        return None;
    }
    Some(value)
}

/// 原子写字节：同目录临时文件 + rename。
///
/// 写入或 rename 失败都会清理临时文件；`sync_all` 失败不阻断（掉电一致性
/// 尽力而为，普通崩溃仍只会看到旧文件或完整新文件）。
///
/// @param path - 目标文件。
/// @param bytes - 字节。
fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("[E_IO] 创建偏好目录失败：{error}"))?;
    }
    let temp = temp_path(path);
    let result = write_and_rename(&temp, path, bytes);
    if result.is_err() {
        // 清理失败不覆盖主错误：目标要么是旧内容，要么是完整新内容。
        let _ = std::fs::remove_file(&temp);
    }
    result
}

/// 写临时文件并 rename 到目标（失败清理在 `write_bytes_atomic` 外层）。
fn write_and_rename(temp: &Path, path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = std::fs::File::create(temp)
        .map_err(|error| format!("[E_IO] 创建偏好临时文件失败：{error}"))?;
    file.write_all(bytes)
        .map_err(|error| format!("[E_IO] 写入偏好临时文件失败：{error}"))?;
    let _ = file.sync_all();
    drop(file);
    std::fs::rename(temp, path).map_err(|error| format!("[E_IO] 偏好落盘失败：{error}"))
}

/// 生成同目录临时文件路径（进程号 + 毫秒 + 进程内序号保证唯一）。
fn temp_path(path: &Path) -> PathBuf {
    let seq = PREFS_TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    path.with_extension(format!("tesslo-tmp-{}-{millis}-{seq}", std::process::id()))
}

#[cfg(test)]
mod tests {
    use super::{parse_prefs_text, serialize_prefs, write_bytes_atomic, PREFS_MAX_BYTES};
    use serde_json::json;

    #[test]
    fn accepts_string_map_and_rejects_invalid_shapes() {
        assert_eq!(
            serialize_prefs(&json!({"tesslo.locale": "en"})).unwrap(),
            r#"{"tesslo.locale":"en"}"#
        );
        for invalid in [json!([]), json!("text"), json!(null)] {
            let error = serialize_prefs(&invalid).unwrap_err();
            assert!(error.starts_with("[E_INVALID]"), "{error}");
        }
        // 值不是字符串：拒绝（页面只会写字符串映射）
        let error = serialize_prefs(&json!({"tesslo.touch": true})).unwrap_err();
        assert!(error.starts_with("[E_INVALID]"), "{error}");
        let error = serialize_prefs(&json!({"count": 1})).unwrap_err();
        assert!(error.starts_with("[E_INVALID]"), "{error}");
    }

    #[test]
    fn rejects_oversize_prefs() {
        let big = "好".repeat(PREFS_MAX_BYTES);
        let error = serialize_prefs(&json!({"tesslo.note": big})).unwrap_err();
        assert!(error.starts_with("[E_INVALID]"), "{error}");
        // 恰好等于上限的映射通过（键 + 引号 + 冒号的字节数留出余量）
        let budget = PREFS_MAX_BYTES - r#"{"v":""}"#.len();
        let exact = "a".repeat(budget);
        assert!(serialize_prefs(&json!({"v": exact})).is_ok());
    }

    #[test]
    fn parses_only_string_maps() {
        assert_eq!(
            parse_prefs_text(r#"{"tesslo.locale":"en"}"#),
            Some(json!({"tesslo.locale": "en"}))
        );
        assert_eq!(parse_prefs_text("not json"), None);
        assert_eq!(parse_prefs_text(r#"["a"]"#), None);
        assert_eq!(parse_prefs_text(r#"{"a":1}"#), None);
    }

    #[test]
    fn writes_atomically_and_overwrites_previous_content() {
        let dir =
            std::env::temp_dir().join(format!("tesslo-prefs-test-{}-atomic", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // 测试前置：临时目录必须可建
        std::fs::create_dir_all(&dir).expect("创建测试临时目录失败");
        let path = dir.join("prefs.json");
        write_bytes_atomic(&path, br#"{"tesslo.locale":"en"}"#).expect("首次写入失败");
        assert_eq!(
            parse_prefs_text(&std::fs::read_to_string(&path).expect("读取失败")),
            Some(json!({"tesslo.locale": "en"}))
        );
        // 覆盖写：目标被完整替换，目录里不残留临时文件
        write_bytes_atomic(&path, br#"{"tesslo.locale":"zh-cn"}"#).expect("覆盖写入失败");
        assert_eq!(
            parse_prefs_text(&std::fs::read_to_string(&path).expect("读取失败")),
            Some(json!({"tesslo.locale": "zh-cn"}))
        );
        let entries: Vec<_> = std::fs::read_dir(&dir)
            .expect("列目录失败")
            .filter_map(Result::ok)
            .map(|entry| entry.file_name())
            .collect();
        assert_eq!(entries.len(), 1, "残留文件：{entries:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
