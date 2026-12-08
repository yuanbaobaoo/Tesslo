//! FIELD 菜单的静态选项：字段名 → 选项值与顺序。
//!
//! 选项值与顺序取官方（master `scratch-blocks/src/blocks/*` 的下拉定义与
//! `scratch-gui/src/lib/blocks.js` 的动态菜单静态项）；角色/造型/声音名等
//! 动态项由界面层拼接，这里只给官方静态全集。标签不在此表：统一经
//! `field_label` 双语映射（单一事实源，zh-cn/en 都以它为准）。
//!
//! 两处与官方 palette 的偏差（运行期 `to_lowercase` 等价，且与本仓既有
//! 工程/EditorView 口径一致）：EFFECT 用小写值（官方 scratch-blocks 定义
//! 为大写 `COLOR` 等）；WHENGREATERTHANMENU 保持官方序（LOUDNESS 在前）。
//!
//! 本文件只管「选项有哪些、顺序如何」；字段的外观类别（字段型下拉 / 菜单 /
//! 纯文字 getter）在 `field_class.rs` 里按 (opcode, field) 判定。

use super::labels::field_label;
use super::locale::Locale;

/// 键位菜单的特殊键（字母 a–z 与数字 0–9 的标签/值相同，动态拼在后面）。
const KEY_OPTION_SPECIAL: [&str; 6] = [
    "space",
    "up arrow",
    "down arrow",
    "right arrow",
    "left arrow",
    "any",
];

/// FIELD 菜单的静态选项值与顺序；未知字段（含只含动态项的字段）为空。
///
/// @param field - sb3 字段名（如 `KEY_OPTION` / `TOUCHINGOBJECTMENU`）。
pub fn field_options(field: &str) -> Vec<String> {
    let static_values: &[&str] = match field {
        "KEY_OPTION" => &KEY_OPTION_SPECIAL,
        "EFFECT" => &[
            "color",
            "fisheye",
            "whirl",
            "pixelate",
            "mosaic",
            "brightness",
            "ghost",
            "pitch",
            "pan",
        ],
        "STYLE" => &["left-right", "don't rotate", "all around"],
        "FRONT_BACK" => &["front", "back"],
        "FORWARD_BACKWARD" => &["forward", "backward"],
        "STOP_OPTION" => &["all", "this script", "other scripts in sprite"],
        "CURRENTMENU" => &[
            "YEAR",
            "MONTH",
            "DATE",
            "DAYOFWEEK",
            "HOUR",
            "MINUTE",
            "SECOND",
        ],
        "DRAG_MODE" => &["draggable", "not draggable"],
        // 官方菜单序：响度在前、计时器在后。
        "WHENGREATERTHANMENU" => &["LOUDNESS", "TIMER"],
        "OPERATOR" => &[
            "abs", "floor", "ceiling", "sqrt", "sin", "cos", "tan", "asin", "acos", "atan", "ln",
            "log", "e ^", "10 ^",
        ],
        // 官方全集 = 角色属性 7 项 + 舞台特有 backdrop 两项（volume 与角色重合已去重）。
        "PROPERTY" => &[
            "x position",
            "y position",
            "direction",
            "costume #",
            "costume name",
            "size",
            "volume",
            "backdrop #",
            "backdrop name",
        ],
        "NUMBER_NAME" => &["number", "name"],
        // TOUCH_OBJECT_TOUCHING 是任务清单用名，sb3 官方字段是 TOUCHINGOBJECTMENU。
        "TOUCHINGOBJECTMENU" | "TOUCH_OBJECT_TOUCHING" => &["_mouse_", "_edge_"],
        "DISTANCETOMENU" => &["_mouse_"],
        "CLONE_OPTION" => &["_myself_"],
        "OBJECT" => &["_stage_"],
        "TO" | "TOWARDS" => &["_mouse_", "_random_"],
        "COSTUME" => &["next costume"],
        "BACKDROP" => &["next backdrop", "random backdrop"],
        "COLOR_PARAM" => &["color", "saturation", "brightness", "transparency"],
        _ => &[],
    };
    let mut values: Vec<String> = static_values
        .iter()
        .map(|value| (*value).to_string())
        .collect();
    if field == "KEY_OPTION" {
        // 官方键位菜单：特殊键之后是 a–z、0–9（标签与值相同，zh-cn 同样不翻译）。
        for byte in b'a'..=b'z' {
            values.push((byte as char).to_string());
        }
        for digit in 0..=9 {
            values.push(digit.to_string());
        }
    }
    values
}

/// 组装当前语言的字段菜单 JSON（`[{"value","label"},…]`）。
///
/// 标签经 [`field_label`] 双语映射；别名（`TOUCH_OBJECT_TOUCHING`）归一到
/// 官方字段名取标签；未知字段输出 `[]`。
///
/// @param field - sb3 字段名。
/// @param locale - 显示语言。
pub fn field_options_menu(field: &str, locale: Locale) -> String {
    // 别名与官方字段共用同一张标签映射。
    let label_field = if field == "TOUCH_OBJECT_TOUCHING" {
        "TOUCHINGOBJECTMENU"
    } else {
        field
    };
    let options: Vec<serde_json::Value> = field_options(field)
        .iter()
        .map(|value| {
            serde_json::json!({
                "value": value,
                "label": field_label(label_field, value, locale),
            })
        })
        .collect();
    serde_json::to_string(&options).unwrap_or_else(|_| "[]".to_string())
}
