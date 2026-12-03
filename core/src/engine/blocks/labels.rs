//! 下拉字段显示文案：工程 JSON 保存官方原始值，界面显示当前语言文案。
//!
//! zh-cn 取官方 zh-cn；英文取 master `en.json`（KEY/EFFECT/STYLE 等）与
//! music 扩展的鼓 / 乐器 `DRUM_INFO` / `INSTRUMENT_INFO` 默认名。原始值
//! 本身就是英文的字段（如 `left arrow` / `left-right`）在英文分支直接
//! 透传，无需逐条登记。

use super::locale::Locale;

/// 下拉字段的显示文案：工程 JSON 保存官方原始值，界面显示当前语言文案。
///
/// 未收录的值（角色/造型/声音名等用户数据）原样返回。
pub(crate) fn field_label<'a>(field: &str, value: &'a str, locale: Locale) -> &'a str {
    match locale {
        Locale::ZhCn => field_label_zh(field, value),
        Locale::En => field_label_en(field, value),
    }
}

/// zh-cn 分支（与官方 zh-cn 一致，历史口径不动）。
fn field_label_zh<'a>(field: &str, value: &'a str) -> &'a str {
    match (field, value) {
        ("KEY_OPTION", "space") => "空格",
        ("KEY_OPTION", "left arrow") => "←",
        ("KEY_OPTION", "right arrow") => "→",
        ("KEY_OPTION", "down arrow") => "↓",
        ("KEY_OPTION", "up arrow") => "↑",
        ("KEY_OPTION", "any") => "任意",
        ("EFFECT", "color") => "颜色",
        ("EFFECT", "fisheye") => "鱼眼",
        ("EFFECT", "whirl") => "漩涡",
        ("EFFECT", "pixelate") => "像素化",
        ("EFFECT", "mosaic") => "马赛克",
        ("EFFECT", "brightness") => "亮度",
        ("EFFECT", "ghost") => "虚像",
        ("EFFECT", "pitch") => "音调",
        ("EFFECT", "pan") => "左右平衡",
        ("STYLE", "left-right") => "左右翻转",
        ("STYLE", "don't rotate") => "不可旋转",
        ("STYLE", "all around") => "任意旋转",
        ("FRONT_BACK", "front") => "前面",
        ("FRONT_BACK", "back") => "后面",
        ("FORWARD_BACKWARD", "forward") => "前移",
        ("FORWARD_BACKWARD", "backward") => "后移",
        ("NUMBER_NAME", "number") => "编号",
        ("NUMBER_NAME", "name") => "名称",
        ("STOP_OPTION", "all") => "全部脚本",
        ("STOP_OPTION", "this script") => "这个脚本",
        ("STOP_OPTION", "other scripts in sprite") => "该角色的其他脚本",
        ("STOP_OPTION", "other scripts in stage") => "该角色的其他脚本",
        ("CURRENTMENU", "YEAR") | ("CURRENTMENU", "year") => "年",
        ("CURRENTMENU", "MONTH") | ("CURRENTMENU", "month") => "月",
        ("CURRENTMENU", "DATE") | ("CURRENTMENU", "date") => "日",
        ("CURRENTMENU", "DAYOFWEEK") | ("CURRENTMENU", "dayofweek") => "星期",
        ("CURRENTMENU", "HOUR") | ("CURRENTMENU", "hour") => "时",
        ("CURRENTMENU", "MINUTE") | ("CURRENTMENU", "minute") => "分",
        ("CURRENTMENU", "SECOND") | ("CURRENTMENU", "second") => "秒",
        ("DRAG_MODE", "draggable") => "可拖动",
        ("DRAG_MODE", "not draggable") => "不可拖动",
        ("WHENGREATERTHANMENU", "TIMER") | ("WHENGREATERTHANMENU", "timer") => "计时器",
        ("WHENGREATERTHANMENU", "LOUDNESS") | ("WHENGREATERTHANMENU", "loudness") => "响度",
        ("OPERATOR", "abs") => "绝对值",
        ("OPERATOR", "floor") => "向下取整",
        ("OPERATOR", "ceiling") => "向上取整",
        ("OPERATOR", "sqrt") => "平方根",
        ("OPERATOR", "sin") => "sin",
        ("OPERATOR", "cos") => "cos",
        ("OPERATOR", "tan") => "tan",
        ("OPERATOR", "asin") => "asin",
        ("OPERATOR", "acos") => "acos",
        ("OPERATOR", "atan") => "atan",
        ("OPERATOR", "ln") => "ln",
        ("OPERATOR", "log") => "log",
        ("OPERATOR", "e ^") => "e ^",
        ("OPERATOR", "10 ^") => "10 ^",
        ("PROPERTY", "x position") => "x 坐标",
        ("PROPERTY", "y position") => "y 坐标",
        ("PROPERTY", "direction") => "方向",
        ("PROPERTY", "costume #") => "造型编号",
        ("PROPERTY", "costume name") => "造型名称",
        ("PROPERTY", "size") => "大小",
        ("PROPERTY", "volume") => "音量",
        ("PROPERTY", "background #") => "背景编号",
        ("PROPERTY", "background name") => "背景名称",
        // 官方现值（scratch-blocks sensing_of 菜单写 backdrop #），旧工程兼容值见上。
        ("PROPERTY", "backdrop #") => "背景编号",
        ("PROPERTY", "backdrop name") => "背景名称",
        ("TO", "_random_") => "随机位置",
        ("TOWARDS", "_random_") => "随机方向",
        ("TO", "_mouse_") | ("TOWARDS", "_mouse_") => "鼠标指针",
        ("TOUCHINGOBJECTMENU", "_mouse_") | ("DISTANCETOMENU", "_mouse_") => "鼠标指针",
        ("TOUCHINGOBJECTMENU", "_edge_") => "舞台边缘",
        ("CLONE_OPTION", "_myself_") => "自己",
        ("OBJECT", "_stage_") => "舞台",
        ("COSTUME", "next costume") => "下一个造型",
        ("BACKDROP", "next backdrop") => "下一个背景",
        ("BACKDROP", "random backdrop") => "随机背景",
        // 音乐扩展菜单：值是 1 基序号字符串，文案取自官方 zh-cn。
        ("DRUM", "1") => "(1) 小军鼓",
        ("DRUM", "2") => "(2) 低音鼓",
        ("DRUM", "3") => "(3) 敲鼓边",
        ("DRUM", "4") => "(4) 碎音钹",
        ("DRUM", "5") => "(5) 开击踩镲",
        ("DRUM", "6") => "(6) 闭击踩镲",
        ("DRUM", "7") => "(7) 铃鼓",
        ("DRUM", "8") => "(8) 手掌",
        ("DRUM", "9") => "(9) 音棒",
        ("DRUM", "10") => "(10) 木鱼",
        ("DRUM", "11") => "(11) 牛铃",
        ("DRUM", "12") => "(12) 三角铁",
        ("DRUM", "13") => "(13) 邦戈鼓",
        ("DRUM", "14") => "(14) 康加鼓",
        ("DRUM", "15") => "(15) 卡巴萨",
        ("DRUM", "16") => "(16) 刮瓜",
        ("DRUM", "17") => "(17) 颤音器",
        ("DRUM", "18") => "(18) 锯加鼓",
        ("INSTRUMENT", "1") => "(1) 钢琴",
        ("INSTRUMENT", "2") => "(2) 电钢琴",
        ("INSTRUMENT", "3") => "(3) 风琴",
        ("INSTRUMENT", "4") => "(4) 吉他",
        ("INSTRUMENT", "5") => "(5) 电吉他",
        ("INSTRUMENT", "6") => "(6) 贝斯",
        ("INSTRUMENT", "7") => "(7) 拨弦",
        ("INSTRUMENT", "8") => "(8) 大提琴",
        ("INSTRUMENT", "9") => "(9) 长号",
        ("INSTRUMENT", "10") => "(10) 单簧管",
        ("INSTRUMENT", "11") => "(11) 萨克斯管",
        ("INSTRUMENT", "12") => "(12) 长笛",
        ("INSTRUMENT", "13") => "(13) 木长笛",
        ("INSTRUMENT", "14") => "(14) 巴松管",
        ("INSTRUMENT", "15") => "(15) 唱诗班",
        ("INSTRUMENT", "16") => "(16) 颤音琴",
        ("INSTRUMENT", "17") => "(17) 八音盒",
        ("INSTRUMENT", "18") => "(18) 钢鼓",
        ("INSTRUMENT", "19") => "(19) 马林巴琴",
        ("INSTRUMENT", "20") => "(20) 合成主音",
        ("INSTRUMENT", "21") => "(21) 合成柔音",
        // 画笔颜色参数（官方扩展翻译 pen.colorMenu.*）。
        ("COLOR_PARAM", "color") => "颜色",
        ("COLOR_PARAM", "saturation") => "饱和度",
        ("COLOR_PARAM", "brightness") => "亮度",
        ("COLOR_PARAM", "transparency") => "透明度",
        _ => value,
    }
}

/// 鼓英文名（master music 扩展 `DRUM_INFO` 默认文案，序号 1 基）。
const DRUMS_EN: [&str; 18] = [
    "(1) Snare Drum",
    "(2) Bass Drum",
    "(3) Side Stick",
    "(4) Crash Cymbal",
    "(5) Open Hi-Hat",
    "(6) Closed Hi-Hat",
    "(7) Tambourine",
    "(8) Hand Clap",
    "(9) Claves",
    "(10) Wood Block",
    "(11) Cowbell",
    "(12) Triangle",
    "(13) Bongo",
    "(14) Conga",
    "(15) Cabasa",
    "(16) Guiro",
    "(17) Vibraslap",
    "(18) Cuica",
];

/// 乐器英文名（master music 扩展 `INSTRUMENT_INFO` 默认文案，序号 1 基）。
const INSTRUMENTS_EN: [&str; 21] = [
    "(1) Piano",
    "(2) Electric Piano",
    "(3) Organ",
    "(4) Guitar",
    "(5) Electric Guitar",
    "(6) Bass",
    "(7) Pizzicato",
    "(8) Cello",
    "(9) Trombone",
    "(10) Clarinet",
    "(11) Saxophone",
    "(12) Flute",
    "(13) Wooden Flute",
    "(14) Bassoon",
    "(15) Choir",
    "(16) Vibraphone",
    "(17) Music Box",
    "(18) Steel Drum",
    "(19) Marimba",
    "(20) Synth Lead",
    "(21) Synth Pad",
];

/// 英文分支：官方原始值大多是英文，只有映射值（`_mouse_` 等）与音乐菜单
/// 需要查表，其余透传。
fn field_label_en<'a>(field: &str, value: &'a str) -> &'a str {
    match (field, value) {
        // SOUND_EFFECTS_PAN：官方英文菜单文案不是原值。
        ("EFFECT", "pan") => "pan left/right",
        // 菜单值是大写（sb3 存 TIMER/LOUDNESS），官方英文显示为小写。
        ("WHENGREATERTHANMENU", "TIMER") | ("WHENGREATERTHANMENU", "timer") => "timer",
        ("WHENGREATERTHANMENU", "LOUDNESS") | ("WHENGREATERTHANMENU", "loudness") => "loudness",
        ("CURRENTMENU", "YEAR") | ("CURRENTMENU", "year") => "year",
        ("CURRENTMENU", "MONTH") | ("CURRENTMENU", "month") => "month",
        ("CURRENTMENU", "DATE") | ("CURRENTMENU", "date") => "date",
        ("CURRENTMENU", "DAYOFWEEK") | ("CURRENTMENU", "dayofweek") => "day of week",
        ("CURRENTMENU", "HOUR") | ("CURRENTMENU", "hour") => "hour",
        ("CURRENTMENU", "MINUTE") | ("CURRENTMENU", "minute") => "minute",
        ("CURRENTMENU", "SECOND") | ("CURRENTMENU", "second") => "second",
        ("TO", "_random_") => "random position",
        ("TOWARDS", "_random_") => "random direction",
        ("TO", "_mouse_") | ("TOWARDS", "_mouse_") => "mouse-pointer",
        ("TOUCHINGOBJECTMENU", "_mouse_") | ("DISTANCETOMENU", "_mouse_") => "mouse-pointer",
        ("TOUCHINGOBJECTMENU", "_edge_") => "edge",
        ("CLONE_OPTION", "_myself_") => "myself",
        ("OBJECT", "_stage_") => "Stage",
        _ => lookup_numbered_menu(field, value).unwrap_or(value),
    }
}

/// 音乐扩展菜单：值是 1 基序号字符串，按序号取鼓 / 乐器英文名。
fn lookup_numbered_menu(field: &str, value: &str) -> Option<&'static str> {
    let index: usize = value.parse().ok()?;
    match (field, index.checked_sub(1)) {
        ("DRUM", Some(index)) => DRUMS_EN.get(index).copied(),
        ("INSTRUMENT", Some(index)) => INSTRUMENTS_EN.get(index).copied(),
        _ => None,
    }
}
