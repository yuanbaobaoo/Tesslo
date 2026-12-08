//! 显示语言与语言相关名称表：分类名、监视器名。
//!
//! 文案来源：英文取 master `scratch-blocks/msg/json/en.json` 的 `CATEGORY_*`
//! 与 `scratch-gui/src/lib/opcode-labels.js`（监视器硬编码标签）；zh-cn 取
//! 官方 zh-cn 对应词（与本仓积木文案同一口径）。

use std::collections::HashMap;

use super::labels::field_label;
use super::spec::{Shape, spec_of};

/// 显示语言。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Locale {
    /// 简体中文（官方 zh-cn，缺省，向后兼容口径）。
    ZhCn,
    /// 英文（官方 en）。
    En,
}

impl Locale {
    /// wasm ABI 的字符串标识（`tesslo_*` 出口的 locale 参数）。
    pub fn as_str(self) -> &'static str {
        match self {
            Locale::ZhCn => "zh-cn",
            Locale::En => "en",
        }
    }

    /// 解析 ABI 传入的语言标识；空/未知值回退 zh-cn，保持向后兼容。
    pub fn parse(text: &str) -> Locale {
        match text.trim() {
            "en" | "en-us" | "en-US" => Locale::En,
            _ => Locale::ZhCn,
        }
    }
}

/// 调色板分类名。
#[derive(Clone, Copy, Debug)]
pub struct CategoryName {
    /// 稳定 ID（界面接线用，与 ABI 输出一致）。
    pub id: &'static str,
    /// zh-cn 名。
    pub zh: &'static str,
    /// en 名。
    pub en: &'static str,
}

/// 分类清单：核心类别 + 列表 + 自制积木 + 画笔/音乐扩展。
///
/// en 取 master `en.json` 的 `CATEGORY_*`、scratch-gui 列表分类与扩展
/// `categoryName` 默认值；zh-cn 取官方 zh-cn 同位词。
pub const CATEGORY_NAMES: [CategoryName; 12] = [
    CategoryName {
        id: "motion",
        zh: "运动",
        en: "Motion",
    },
    CategoryName {
        id: "looks",
        zh: "外观",
        en: "Looks",
    },
    CategoryName {
        id: "sound",
        zh: "声音",
        en: "Sound",
    },
    CategoryName {
        id: "events",
        zh: "事件",
        en: "Events",
    },
    CategoryName {
        id: "control",
        zh: "控制",
        en: "Control",
    },
    CategoryName {
        id: "sensing",
        zh: "侦测",
        en: "Sensing",
    },
    CategoryName {
        id: "operators",
        zh: "运算",
        en: "Operators",
    },
    CategoryName {
        id: "variables",
        zh: "变量",
        en: "Variables",
    },
    CategoryName {
        id: "lists",
        zh: "列表",
        en: "Lists",
    },
    CategoryName {
        id: "my-blocks",
        zh: "自制积木",
        en: "My Blocks",
    },
    CategoryName {
        id: "pen",
        zh: "画笔",
        en: "Pen",
    },
    CategoryName {
        id: "music",
        zh: "音乐",
        en: "Music",
    },
];

/// 按语言取分类名清单（顺序即 [`CATEGORY_NAMES`]）。
///
/// @param locale - 显示语言。
/// @returns `(id, 显示名)` 列表。
pub fn categories(locale: Locale) -> Vec<(&'static str, &'static str)> {
    CATEGORY_NAMES
        .iter()
        .map(|category| (category.id, category.pick(locale)))
        .collect()
}

impl CategoryName {
    /// 当前语言的显示名。
    fn pick(&self, locale: Locale) -> &'static str {
        match locale {
            Locale::ZhCn => self.zh,
            Locale::En => self.en,
        }
    }
}

/// 按语言二选一的辅助：监视器名表的行内写法。
fn pick(locale: Locale, zh: &'static str, en: &'static str) -> String {
    match locale {
        Locale::ZhCn => zh.to_string(),
        Locale::En => en.to_string(),
    }
}

/// 监视器显示名：opcode + 监视器字段 → 当前语言文案。
///
/// 表取 master `scratch-gui/src/lib/opcode-labels.js` 的硬编码监视器标签
/// （`params` 只影响 `NUMBER_NAME` / `CURRENTMENU` 两个动态项）；变量与
/// 列表监视器的名字是用户数据，直接取 `params` 同名字段。表外的报告器
/// 积木按官方 `getLabelForOpcode` 用积木规格文案兜底，槽位用 `params`
/// 里同名字段的值（经 `field_label` 映射）填。
///
/// @param opcode - 监视器 opcode。
/// @param params - 监视器字段（sb3 `monitor.params`，字段名大写）。
/// @param locale - 显示语言。
pub fn monitor_label(opcode: &str, params: &HashMap<String, String>, locale: Locale) -> String {
    match opcode {
        "motion_xposition" => pick(locale, "x 坐标", "x position"),
        "motion_yposition" => pick(locale, "y 坐标", "y position"),
        "motion_direction" => pick(locale, "方向", "direction"),
        "looks_size" => pick(locale, "大小", "size"),
        "looks_costumenumbername" => {
            if param_is(params, "NUMBER_NAME", "name") {
                pick(locale, "造型名称", "costume name")
            } else {
                pick(locale, "造型编号", "costume number")
            }
        }
        "looks_backdropnumbername" => {
            if param_is(params, "NUMBER_NAME", "name") {
                pick(locale, "背景名称", "backdrop name")
            } else {
                pick(locale, "背景编号", "backdrop number")
            }
        }
        "sound_volume" => pick(locale, "音量", "volume"),
        "music_getTempo" => pick(locale, "演奏速度", "tempo"),
        "sensing_answer" => pick(locale, "回答", "answer"),
        "sensing_loudness" => pick(locale, "响度", "loudness"),
        "sensing_timer" => pick(locale, "计时器", "timer"),
        "sensing_online" => pick(locale, "online", "online"),
        "sensing_username" => pick(locale, "用户名", "username"),
        "sensing_current" => {
            let menu = params
                .get("CURRENTMENU")
                .map(|value| value.to_lowercase())
                .unwrap_or_default();
            match menu.as_str() {
                "year" => pick(locale, "年", "year"),
                "month" => pick(locale, "月", "month"),
                "date" => pick(locale, "日", "date"),
                "dayofweek" => pick(locale, "星期", "day of week"),
                "hour" => pick(locale, "时", "hour"),
                "minute" => pick(locale, "分", "minute"),
                "second" => pick(locale, "秒", "second"),
                _ => pick(locale, "年", "year"),
            }
        }
        // 变量 / 列表监视器的名字是用户数据，官方 labelFn 直接取参数。
        "data_variable" => params.get("VARIABLE").cloned().unwrap_or_default(),
        "data_listcontents" => params.get("LIST").cloned().unwrap_or_default(),
        _ => reporter_fallback(opcode, params, locale),
    }
}

/// 读一个监视器字段并与期望值比较（不区分大小写，字段值大小写因工程而异）。
fn param_is(params: &HashMap<String, String>, name: &str, expected: &str) -> bool {
    params
        .get(name)
        .is_some_and(|value| value.eq_ignore_ascii_case(expected))
}

/// 表外报告器的兜底：用积木规格模板 + 字段参数拼显示名。
fn reporter_fallback(opcode: &str, params: &HashMap<String, String>, locale: Locale) -> String {
    let spec = spec_of(opcode, locale);
    // 监视器名是单行文案：模板里的行分隔（上游多行报告器的行边界）换成空格。
    let template = spec.template.replace('\n', " ");
    if spec.shape != Shape::Reporter && spec.shape != Shape::Boolean {
        return template;
    }
    let mut text = String::new();
    for (index, part) in template.split("{}").enumerate() {
        text.push_str(part);
        let Some(name) = spec.slots.get(index) else {
            continue;
        };
        let value = params.get(name).cloned().unwrap_or_default();
        text.push_str(field_label(name, &value, locale));
    }
    text
}
