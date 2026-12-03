//! 音乐扩展的编辑器出口：预览命令、下拉菜单与采样键清单。
//!
//! 输出统一是 UTF-8 JSON，写在 [`MUSIC_JSON`]，宿主用
//! `tesslo_music_ptr` / `tesslo_music_len` 读取（下次调用前有效）。

use super::*;

use crate::engine::primitives::{MusicCommand, MusicCommandKind};

thread_local! {
    /// 最近一次音乐 ABI 输出（预览命令 / 菜单 / 采样键清单的 JSON）。
    static MUSIC_JSON: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// 菜单 kind：鼓（18 项）。
const MENU_KIND_DRUM: u32 = 0;
/// 菜单 kind：乐器（21 项）。
const MENU_KIND_INSTRUMENT: u32 = 1;

/// 生成一条编辑器预览命令（JSON 写入 `tesslo_music_ptr/len`）。
///
/// 命令形状与帧 music 段元素一致；无命令（扩展未启用、目标不存在、kind
/// 非法）输出 JSON `null`。kind：0 用当前乐器奏音符 / 1 击鼓 / 2 用指定
/// 乐器奏预览音符；语义见 `Runtime::music_preview_command`。
///
/// @param ptr - 目标 ID 文本起始。
/// @param len - 目标 ID 字节数。
/// @param value - 音符号（kind 0）或鼓 / 乐器 1 基序号（kind 1 / 2）。
/// @returns 0 成功；1 文本非法；3 尚未加载项目。
///
/// # Safety
/// `ptr` 必须指向至少 `len` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_music_preview(
    ptr: *const u8,
    len: usize,
    kind: u32,
    value: f64,
) -> i32 {
    let target_id = match read_text(ptr, len) {
        Ok(text) => text,
        Err(code) => return code,
    };
    STATE.with(|state| {
        let state = state.borrow_mut();
        let Some(runtime) = state.runtime.as_ref() else {
            drop(state);
            set_error("尚未加载项目".to_string());
            return 3;
        };
        let json = match runtime.music_preview_command(&target_id, kind, value) {
            Some(command) => preview_json(&command),
            None => "null".to_string(),
        };
        MUSIC_JSON.with(|slot| *slot.borrow_mut() = json.into_bytes());
        0
    })
}

/// 生成音乐扩展下拉菜单选项（JSON 写入 `tesslo_music_ptr/len`）。
///
/// 选项形如 `[{"value":"1","label":"(1) 小军鼓"}, …]`；value 是积木菜单的
/// 1 基序号字符串，label 是当前语言的显示文案（与积木槽位显示共用单一
/// 事实源 `blocks/labels.rs`）。
///
/// @param kind - 0 鼓 18 项 / 1 乐器 21 项。
/// @param locale_ptr - 语言标识（`zh-cn` / `en`）起始；空指针/空串按
///   zh-cn 处理（向后兼容）。
/// @param locale_len - 语言标识字节数。
/// @returns 0 成功；1 文本非法；-1 kind 非法。
///
/// # Safety
/// `locale_ptr`（非空时）必须指向至少 `locale_len` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_music_menu(
    kind: u32,
    locale_ptr: *const u8,
    locale_len: usize,
) -> i32 {
    let field = match kind {
        MENU_KIND_DRUM => "DRUM",
        MENU_KIND_INSTRUMENT => "INSTRUMENT",
        _ => {
            set_error(format!("未知的音乐菜单类型 {kind}"));
            return -1;
        }
    };
    let locale = match unsafe { read_locale(locale_ptr, locale_len) } {
        Ok(locale) => locale,
        Err(code) => return code,
    };
    let count = if kind == MENU_KIND_DRUM {
        crate::engine::music::DRUMS.len()
    } else {
        crate::engine::music::INSTRUMENTS.len()
    };
    let options: Vec<serde_json::Value> = (1..=count)
        .map(|number| {
            let text = number.to_string();
            serde_json::json!({
                "value": text,
                "label": crate::engine::blocks::field_label(field, &text, locale),
            })
        })
        .collect();
    MUSIC_JSON.with(|slot| {
        *slot.borrow_mut() = serde_json::to_vec(&options).unwrap_or_default();
    });
    0
}

/// 生成全部音乐采样键清单（JSON 写入 `tesslo_music_ptr/len`）。
///
/// 键相对 `music/` 资源根（如 `drums/1-snare`），宿主预加载用；顺序为先鼓
/// 后乐器，与 core 乐理表一致。
///
/// @returns 0 成功。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_music_samples() -> i32 {
    let mut keys: Vec<String> = Vec::with_capacity(
        crate::engine::music::DRUMS.len() + crate::engine::music::INSTRUMENTS.len(),
    );
    for drum in &crate::engine::music::DRUMS {
        // 鼓每件只有一个采样，键就是 `drums/<file_name>`。
        keys.push(format!("drums/{}", drum.file_name));
    }
    for instrument in &crate::engine::music::INSTRUMENTS {
        for sample in instrument.samples {
            keys.push(format!("instruments/{}/{}", instrument.dir, sample));
        }
    }
    MUSIC_JSON.with(|slot| {
        *slot.borrow_mut() = serde_json::to_vec(&keys).unwrap_or_default();
    });
    0
}

/// 最近一次音乐 ABI 输出的地址。
///
/// @returns 指针；无输出为空指针。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_music_ptr() -> *const u8 {
    MUSIC_JSON.with(|slot| {
        let buffer = slot.borrow();
        if buffer.is_empty() {
            std::ptr::null()
        } else {
            buffer.as_ptr()
        }
    })
}

/// 最近一次音乐 ABI 输出的字节数。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_music_len() -> usize {
    MUSIC_JSON.with(|slot| slot.borrow().len())
}

/// 把一条预览命令编码成与帧 music 段元素同形的 JSON 文本。
///
/// 鼓与帧解码器一致：不输出 `playbackRate` / `releaseMs` 两个字段。
fn preview_json(command: &MusicCommand) -> String {
    let mut object = serde_json::json!({
        "kind": match command.kind {
            MusicCommandKind::Drum => "drum",
            MusicCommandKind::Note => "note",
        },
        "targetId": command.target_id,
        "sample": command.sample,
        "volume": command.volume,
        "durationMs": command.duration_ms,
    });
    if command.kind == MusicCommandKind::Note {
        object["playbackRate"] = serde_json::json!(command.playback_rate);
        object["releaseMs"] = serde_json::json!(command.release_ms);
    }
    object.to_string()
}

#[cfg(test)]
mod music_tests {
    use super::*;

    /// 启用音乐扩展的最小工程：角色 volume 60（增益 0.6）、缺省乐器钢琴。
    const MUSIC_PROJECT: &str = r#"{
      "targets": [
        {"isStage": true, "name": "Stage", "id": "stage", "tempo": 60,
         "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
        {"isStage": false, "name": "Sprite1", "id": "sprite1",
         "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
         "volume": 60, "currentCostume": 0, "layerOrder": 1, "blocks": {}}
      ],
      "extensions": ["music"]
    }"#;

    /// 未启用音乐扩展的同形工程。
    const PLAIN_PROJECT: &str = r#"{
      "targets": [
        {"isStage": true, "name": "Stage", "id": "stage",
         "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
        {"isStage": false, "name": "Sprite1", "id": "sprite1",
         "volume": 60, "currentCostume": 0, "layerOrder": 1, "blocks": {}}
      ],
      "extensions": []
    }"#;

    /// 预览 kind：当前乐器奏音符 / 击鼓 / 指定乐器奏预览音符。
    const KIND_NOTE: u32 = 0;
    const KIND_DRUM: u32 = 1;
    const KIND_INSTRUMENT: u32 = 2;

    /// 加载工程文本到 ABI 状态。
    fn load(project: &str) {
        let bytes = project.as_bytes();
        // SAFETY: 测试字符串在调用期间有效。
        let code = unsafe { crate::abi::project::tesslo_load(bytes.as_ptr(), bytes.len()) };
        assert_eq!(code, 0, "工程应当加载成功");
    }

    /// 预览并解析输出 JSON（目标 sprite1）。
    fn preview(kind: u32, value: f64) -> serde_json::Value {
        let id = b"sprite1";
        // SAFETY: 目标 ID 在调用期间有效。
        let code = unsafe { tesslo_music_preview(id.as_ptr(), id.len(), kind, value) };
        assert_eq!(code, 0);
        read_json()
    }

    /// 读取最近一次音乐 ABI 输出的 JSON。
    fn read_json() -> serde_json::Value {
        let length = tesslo_music_len();
        let pointer = tesslo_music_ptr();
        assert!(!pointer.is_null(), "输出不应为空");
        // SAFETY: 输出仍在 MUSIC_JSON 中。
        let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
        serde_json::from_slice(bytes).expect("输出应当是合法 JSON")
    }

    #[test]
    fn preview_note_uses_current_instrument_and_fixed_duration() {
        load(MUSIC_PROJECT);
        // 中央 C：钢琴采样 60，倍速 1，释放取乐器 releaseTime 0.5s。
        let note = preview(KIND_NOTE, 60.0);
        assert_eq!(note["kind"], "note");
        assert_eq!(note["targetId"], "sprite1");
        assert_eq!(note["sample"], "instruments/1-piano/60");
        assert!((note["playbackRate"].as_f64().unwrap() - 1.0).abs() < 1e-12);
        assert!((note["volume"].as_f64().unwrap() - 0.6).abs() < 1e-12);
        assert!((note["durationMs"].as_f64().unwrap() - 250.0).abs() < 1e-9);
        assert!((note["releaseMs"].as_f64().unwrap() - 500.0).abs() < 1e-9);
        // 音高 80 落在采样 72 上：倍速 2^(8/12)，与帧命令同源。
        let high = preview(KIND_NOTE, 80.0);
        assert_eq!(high["sample"], "instruments/1-piano/72");
        assert!((high["playbackRate"].as_f64().unwrap() - 2f64.powf(8.0 / 12.0)).abs() < 1e-12);
        // 键集合与帧 music 音符元素一致（多键少键都算形状漂移）。
        let expected = [
            "kind",
            "targetId",
            "sample",
            "volume",
            "durationMs",
            "playbackRate",
            "releaseMs",
        ];
        let keys: Vec<&str> = note
            .as_object()
            .expect("命令应当是对象")
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(keys, expected);
    }

    #[test]
    fn preview_drum_wraps_out_of_range_values() {
        load(MUSIC_PROJECT);
        // 1 号小军鼓。
        let first = preview(KIND_DRUM, 1.0);
        assert_eq!(first["kind"], "drum");
        assert_eq!(first["sample"], "drums/1-snare");
        assert!((first["durationMs"].as_f64().unwrap() - 250.0).abs() < 1e-9);
        // 越界环绕：0 → 末项 18 号锯加鼓，19 → 首项 1 号小军鼓。
        assert_eq!(preview(KIND_DRUM, 0.0)["sample"], "drums/18-cuica");
        assert_eq!(preview(KIND_DRUM, 19.0)["sample"], "drums/1-snare");
    }

    #[test]
    fn preview_instrument_plays_preview_note_on_selected_instrument() {
        load(MUSIC_PROJECT);
        // 6 号贝斯（采样 36/48）：预览音 60 落在 48，倍速 2^(12/12)。
        let bass = preview(KIND_INSTRUMENT, 6.0);
        assert_eq!(bass["sample"], "instruments/6-bass/48");
        assert!((bass["playbackRate"].as_f64().unwrap() - 2.0).abs() < 1e-12);
        // 越界环绕：0 → 21 号合成柔音（采样 60）。
        let wrapped = preview(KIND_INSTRUMENT, 0.0);
        assert_eq!(wrapped["sample"], "instruments/21-synth-pad/60");
    }

    #[test]
    fn preview_without_extension_returns_null() {
        load(PLAIN_PROJECT);
        let id = b"sprite1";
        // SAFETY: 目标 ID 在调用期间有效。
        let code = unsafe { tesslo_music_preview(id.as_ptr(), id.len(), KIND_DRUM, 1.0) };
        assert_eq!(code, 0, "未启用扩展不是调用错误，输出 null");
        let length = tesslo_music_len();
        let pointer = tesslo_music_ptr();
        // SAFETY: 输出仍在 MUSIC_JSON 中。
        let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
        assert_eq!(bytes, b"null");
    }

    #[test]
    fn preview_rejects_unknown_kind_and_missing_target() {
        load(MUSIC_PROJECT);
        // kind 非法输出 null。
        assert_eq!(preview(9, 1.0), serde_json::Value::Null);
        // 目标不存在同样输出 null。
        let id = b"nobody";
        // SAFETY: 目标 ID 在调用期间有效。
        let code = unsafe { tesslo_music_preview(id.as_ptr(), id.len(), KIND_DRUM, 1.0) };
        assert_eq!(code, 0);
        assert_eq!(read_json(), serde_json::Value::Null);
    }

    #[test]
    fn preview_before_project_fails_with_error() {
        let id = b"sprite1";
        // SAFETY: 目标 ID 在调用期间有效。
        let code = unsafe { tesslo_music_preview(id.as_ptr(), id.len(), KIND_DRUM, 1.0) };
        assert_eq!(code, 3, "尚未加载项目应返回 3");
    }

    #[test]
    fn menu_lists_drums_and_instruments_from_labels() {
        // 鼓 18 项：首尾与 labels.rs 的 zh-cn 文案一致。
        // SAFETY: 测试传常量 locale 字节。
        assert_eq!(
            unsafe { tesslo_music_menu(MENU_KIND_DRUM, std::ptr::null(), 0) },
            0
        );
        let drums = read_json();
        assert_eq!(drums.as_array().expect("菜单应当是数组").len(), 18);
        assert_eq!(drums[0]["value"], "1");
        assert_eq!(drums[0]["label"], "(1) 小军鼓");
        assert_eq!(drums[17]["value"], "18");
        assert_eq!(drums[17]["label"], "(18) 锯加鼓");
        // 乐器 21 项。
        // SAFETY: 测试传常量 locale 字节。
        assert_eq!(
            unsafe { tesslo_music_menu(MENU_KIND_INSTRUMENT, std::ptr::null(), 0) },
            0
        );
        let instruments = read_json();
        assert_eq!(instruments.as_array().expect("菜单应当是数组").len(), 21);
        assert_eq!(instruments[0]["value"], "1");
        assert_eq!(instruments[0]["label"], "(1) 钢琴");
        assert_eq!(instruments[20]["value"], "21");
        assert_eq!(instruments[20]["label"], "(21) 合成柔音");
    }

    #[test]
    fn menu_rejects_unknown_kind() {
        // SAFETY: 空指针走 zh-cn 缺省分支。
        assert_eq!(unsafe { tesslo_music_menu(2, std::ptr::null(), 0) }, -1);
    }

    #[test]
    fn samples_lists_all_sixty_one_keys() {
        assert_eq!(tesslo_music_samples(), 0);
        let length = tesslo_music_len();
        let pointer = tesslo_music_ptr();
        assert!(!pointer.is_null());
        // SAFETY: 输出仍在 MUSIC_JSON 中。
        let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
        let keys: Vec<String> = serde_json::from_slice(bytes).expect("清单应当是合法 JSON");
        assert_eq!(keys.len(), 61, "18 鼓 + 43 乐器采样");
        assert_eq!(keys[0], "drums/1-snare");
        assert!(keys.contains(&"instruments/1-piano/60".to_string()));
    }
}
