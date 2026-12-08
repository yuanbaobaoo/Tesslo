//! 颜色解析：命名色与十六进制 / 十进制的统一入口。
//!
//! 官方颜色字段的值是 `#rrggbb`；旧工程或手写工程里可能出现命名色
//! （典型如 `red`）。命名色若不解析就会落到「解析失败 → 黑色」的兜底分支，
//! 与官方行为不符，因此这里给一张命名色表；UI 侧（`field-model.ts` 的
//! `parseHex`）用同一张表，两边口径一致。

/// 命名色 → 0xRRGGBB（CSS 基础色 16 项 + orange，grey 是 gray 的别名）。
pub const NAMED_COLORS: &[(&str, u32)] = &[
    ("black", 0x000000),
    ("silver", 0xC0C0C0),
    ("gray", 0x808080),
    ("grey", 0x808080),
    ("white", 0xFFFFFF),
    ("maroon", 0x800000),
    ("red", 0xFF0000),
    ("purple", 0x800080),
    ("fuchsia", 0xFF00FF),
    ("green", 0x008000),
    ("lime", 0x00FF00),
    ("olive", 0x808000),
    ("yellow", 0xFFFF00),
    ("navy", 0x000080),
    ("blue", 0x0000FF),
    ("teal", 0x008080),
    ("aqua", 0x00FFFF),
    ("orange", 0xFFA500),
];

/// 命名色查表（忽略大小写与首尾空白）。
///
/// @param name - 颜色名。
/// @returns 0xRRGGBB；未收录返回 None。
pub fn named_color(name: &str) -> Option<u32> {
    let lower = name.trim().to_ascii_lowercase();
    NAMED_COLORS
        .iter()
        .find(|(key, _)| *key == lower)
        .map(|(_, value)| *value)
}

/// 解析颜色文本 → 0xRRGGBB。
///
/// 支持命名色（`red`）、`#rgb`、`#rrggbb`、`0xRRGGBB` 与十进制整数。
///
/// @param text - 颜色文本。
/// @returns 0xRRGGBB；无法解析返回 None。
pub fn parse_color(text: &str) -> Option<u32> {
    let trimmed = text.trim();
    if let Some(value) = named_color(trimmed) {
        return Some(value);
    }
    if let Some(hex) = trimmed
        .strip_prefix('#')
        .or_else(|| trimmed.strip_prefix("0x"))
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        return expand_hex(hex);
    }
    if let Ok(value) = trimmed.parse::<f64>()
        && value.is_finite()
        && value >= 0.0
    {
        return Some((value as u32) & 0xFFFFFF);
    }
    None
}

/// 解析颜色文本 → (r, g, b) 三分量（各 0–255）。
///
/// @param text - 颜色文本。
/// @returns 三分量；无法解析返回 None。
pub fn parse_color_rgb(text: &str) -> Option<(f64, f64, f64)> {
    let value = parse_color(text)?;
    Some((
        ((value >> 16) & 0xFF) as f64,
        ((value >> 8) & 0xFF) as f64,
        (value & 0xFF) as f64,
    ))
}

/// 十六进制文本 → 0xRRGGBB：三位简写按 CSS 规则展开成六位。
///
/// @param hex - 不带前缀的十六进制文本。
/// @returns 0xRRGGBB；长度或字符不合法返回 None。
fn expand_hex(hex: &str) -> Option<u32> {
    if hex.len() == 3 {
        let mut digits = String::with_capacity(6);
        for ch in hex.chars() {
            if !ch.is_ascii_hexdigit() {
                return None;
            }
            digits.push(ch);
            digits.push(ch);
        }
        return u32::from_str_radix(&digits, 16)
            .ok()
            .map(|value| value & 0xFFFFFF);
    }
    if hex.len() != 6 || !hex.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return None;
    }
    u32::from_str_radix(hex, 16)
        .ok()
        .map(|value| value & 0xFFFFFF)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn named_colors_normalize_to_hex() {
        assert_eq!(parse_color("red"), Some(0xFF0000));
        assert_eq!(parse_color("RED"), Some(0xFF0000));
        assert_eq!(parse_color(" blue "), Some(0x0000FF));
        assert_eq!(parse_color("grey"), Some(0x808080));
        assert_eq!(parse_color("orange"), Some(0xFFA500));
        assert_eq!(parse_color("chartreuse"), None);
    }

    #[test]
    fn hex_and_decimal_still_parse() {
        assert_eq!(parse_color("#ff0000"), Some(0xFF0000));
        assert_eq!(parse_color("#abc"), Some(0xAABBCC));
        assert_eq!(parse_color("0xFF0000"), Some(0xFF0000));
        assert_eq!(parse_color("16711680"), Some(0xFF0000));
        assert_eq!(parse_color("#12345"), None);
        assert_eq!(parse_color(""), None);
    }

    #[test]
    fn rgb_components_follow_named_color() {
        assert_eq!(parse_color_rgb("red"), Some((255.0, 0.0, 0.0)));
        assert_eq!(parse_color_rgb("#00ff00"), Some((0.0, 255.0, 0.0)));
        assert_eq!(parse_color_rgb("nope"), None);
    }
}
