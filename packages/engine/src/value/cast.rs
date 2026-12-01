//! Scratch 弱类型语义（`Cast`）的移植。
//!
//! 保真是硬约束：这些函数与 scratch-vm `src/util/cast.js` 逐条对应，
//! 差分测试逐拍比对。改动这里等于改动"()+() 是不是数值相加"这类语义，
//! 必须先看官方实现再动。

use std::fmt::Write as _;

/// Scratch 的运行时值。
///
/// 与 `project.json` 里的变量、列表元素、积木输入同构；布尔与数字分开，
/// 因为 Scratch 的 `toString(true)` 是 `"true"` 而不是 `"1"`。
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    /// 数值（IEEE754 双精度，与 JS `number` 一致）。
    Num(f64),
    /// 字符串。
    Str(String),
    /// 布尔。
    Bool(bool),
}

impl Value {
    /// 构造字符串值。
    ///
    /// @param text - 任意字符串。
    /// @returns 字符串值。
    pub fn str(text: impl Into<String>) -> Self {
        Value::Str(text.into())
    }

    /// Scratch 转数字：`NaN` 归 0，其余按 JS `Number()` 规则。
    ///
    /// @returns 数值。
    pub fn to_number(&self) -> f64 {
        match self {
            Value::Num(n) => {
                if n.is_nan() {
                    0.0
                } else {
                    *n
                }
            }
            Value::Bool(b) => {
                if *b {
                    1.0
                } else {
                    0.0
                }
            }
            Value::Str(s) => parse_js_number(s),
        }
    }

    /// Scratch 转布尔：字符串 `""` / `"0"` / `"false"` 为假。
    ///
    /// @returns 布尔值。
    pub fn to_boolean(&self) -> bool {
        match self {
            Value::Bool(b) => *b,
            Value::Str(s) => !(s.is_empty() || s == "0" || s.eq_ignore_ascii_case("false")),
            Value::Num(n) => *n != 0.0 && !n.is_nan(),
        }
    }

    /// Scratch 转字符串：与 JS `String(value)` 一致。
    ///
    /// @returns 字符串。
    pub fn to_string_value(&self) -> String {
        match self {
            Value::Num(n) => number_to_string(*n),
            Value::Str(s) => s.clone(),
            Value::Bool(b) => {
                if *b {
                    "true".to_string()
                } else {
                    "false".to_string()
                }
            }
        }
    }

    /// 是否为空 / 纯空白（`Cast.isWhiteSpace`）。
    ///
    /// @returns 空白为 true。
    pub fn is_whitespace(&self) -> bool {
        match self {
            Value::Str(s) => s.trim().is_empty(),
            Value::Num(_) | Value::Bool(_) => false,
        }
    }
}

impl From<f64> for Value {
    fn from(n: f64) -> Self {
        Value::Num(n)
    }
}

impl From<bool> for Value {
    fn from(b: bool) -> Self {
        Value::Bool(b)
    }
}

impl From<&str> for Value {
    fn from(s: &str) -> Self {
        Value::Str(s.to_string())
    }
}

impl From<String> for Value {
    fn from(s: String) -> Self {
        Value::Str(s)
    }
}

/// JS `Number(string)` 的近似实现。
///
/// JS 的规则比 Rust 的 `f64::from_str` 宽：允许首尾空白、`Infinity`、
/// 十六进制；空串是 0，其他不可解析为 `NaN`。Scratch 再把 `NaN` 归 0。
///
/// @param text - 待解析文本。
/// @returns JS 语义的数值（可能为 `NaN`）。
pub fn parse_js_number(text: &str) -> f64 {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return 0.0;
    }
    if let Some(hex) = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        return match u64::from_str_radix(hex, 16) {
            Ok(value) => value as f64,
            Err(_) => f64::NAN,
        };
    }
    match trimmed {
        "Infinity" | "+Infinity" => f64::INFINITY,
        "-Infinity" => f64::NEG_INFINITY,
        _ => trimmed.parse::<f64>().unwrap_or(f64::NAN),
    }
}

/// JS `String(number)` 的移植。
///
/// 与 Rust 的 `Display` 差异集中在两处：整数不带 `.0`，极大极小值用
/// 指数记法。Scratch 里绝大多数数值来自积木运算，这个实现覆盖它们，
/// 端上用差分测试补齐边界。
///
/// @param n - 数值。
/// @returns JS 语义的字符串。
pub fn number_to_string(n: f64) -> String {
    if n.is_nan() {
        return "NaN".to_string();
    }
    if n == 0.0 {
        // JS 的 -0 也打印 "0"。
        return "0".to_string();
    }
    if n.is_infinite() {
        return if n > 0.0 { "Infinity" } else { "-Infinity" }.to_string();
    }
    if n.fract() == 0.0 && n.abs() < 1e21 {
        let mut out = String::new();
        // 整数部分直接取整，避免 Rust 打印 ".0"。
        let _ = write!(out, "{}", n as i128);
        return out;
    }
    let mut out = String::new();
    let _ = write!(out, "{n}");
    out
}

/// `Cast.compare` 的移植：数值优先，否则大小写不敏感比较字符串。
///
/// @param a - 左值。
/// @param b - 右值。
/// @returns 负数表示 a < b，0 表示相等，正数表示 a > b。
pub fn compare(a: &Value, b: &Value) -> f64 {
    let mut n1 = a.to_number();
    let mut n2 = b.to_number();
    if n1 == 0.0 && a.is_whitespace() {
        n1 = f64::NAN;
    } else if n2 == 0.0 && b.is_whitespace() {
        n2 = f64::NAN;
    }
    if n1.is_nan() || n2.is_nan() {
        let s1 = a.to_string_value().to_lowercase();
        let s2 = b.to_string_value().to_lowercase();
        return match s1.cmp(&s2) {
            std::cmp::Ordering::Less => -1.0,
            std::cmp::Ordering::Greater => 1.0,
            std::cmp::Ordering::Equal => 0.0,
        };
    }
    if (n1.is_infinite() && n2.is_infinite()) && (n1 == n2) {
        return 0.0;
    }
    n1 - n2
}

/// 列表下标：1 基；`All` 表示"全部"，`Invalid` 表示越界/不可解析。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ListIndex {
    /// 合法下标（1 基）。
    Valid(usize),
    /// 全部元素。
    All,
    /// 非法（调用方按官方语义忽略）。
    Invalid,
}

/// `Cast.toListIndex` 的移植。
///
/// @param index - 下标值（数字或 `all` / `last` / `random` / `any`）。
/// @param length - 列表长度。
/// @param accept_all - 是否接受 `all`。
/// @returns 下标结果。
pub fn to_list_index(index: &Value, length: usize, accept_all: bool) -> ListIndex {
    if let Value::Str(text) = index {
        match text.as_str() {
            "all" => {
                return if accept_all {
                    ListIndex::All
                } else {
                    ListIndex::Invalid
                };
            }
            "last" => {
                return if length > 0 {
                    ListIndex::Valid(length)
                } else {
                    ListIndex::Invalid
                };
            }
            "random" | "any" => {
                return if length > 0 {
                    // 与官方一致：随机取一个；核心侧用固定种子在后续接。
                    ListIndex::Valid(1 + (js_random() * length as f64).floor() as usize)
                } else {
                    ListIndex::Invalid
                };
            }
            _ => {}
        }
    }
    let floored = index.to_number().floor();
    if floored < 1.0 || floored > length as f64 || !floored.is_finite() {
        return ListIndex::Invalid;
    }
    ListIndex::Valid(floored as usize)
}

/// 0 到 1 之间的随机数。
///
/// TODO(R2)：换成运行时可注入的随机源。R0 固定 0.5，保证差分可复现；
/// `random` / `any` 两种列表下标在随机源接入前不进差分用例。
fn js_random() -> f64 {
    0.5
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nan_is_zero_when_cast_to_number() {
        assert_eq!(Value::Num(f64::NAN).to_number(), 0.0);
    }

    #[test]
    fn empty_string_is_zero() {
        assert_eq!(Value::str("").to_number(), 0.0);
        assert_eq!(Value::str("  ").to_number(), 0.0);
    }

    #[test]
    fn numbers_print_without_trailing_zero() {
        assert_eq!(number_to_string(1.0), "1");
        assert_eq!(number_to_string(-2.5), "-2.5");
        assert_eq!(number_to_string(0.0), "0");
        assert_eq!(number_to_string(-0.0), "0");
    }

    #[test]
    fn boolean_strings_are_true_except_three_cases() {
        assert!(!Value::str("").to_boolean());
        assert!(!Value::str("0").to_boolean());
        assert!(!Value::str("FALSE").to_boolean());
        assert!(Value::str("0.0").to_boolean());
        assert!(Value::str("abc").to_boolean());
    }

    #[test]
    fn list_index_handles_all_last_and_bounds() {
        assert_eq!(
            to_list_index(&Value::Num(1.0), 3, false),
            ListIndex::Valid(1)
        );
        assert_eq!(
            to_list_index(&Value::Num(3.9), 3, false),
            ListIndex::Valid(3)
        );
        assert_eq!(
            to_list_index(&Value::Num(4.0), 3, false),
            ListIndex::Invalid
        );
        assert_eq!(
            to_list_index(&Value::str("last"), 3, false),
            ListIndex::Valid(3)
        );
        assert_eq!(
            to_list_index(&Value::str("last"), 0, false),
            ListIndex::Invalid
        );
        assert_eq!(to_list_index(&Value::str("all"), 3, true), ListIndex::All);
        assert_eq!(
            to_list_index(&Value::str("all"), 3, false),
            ListIndex::Invalid
        );
    }

    #[test]
    fn compare_is_numeric_first_then_case_insensitive() {
        let ten = Value::Num(10.0);
        let nine = Value::Num(9.0);
        assert!(compare(&ten, &nine) > 0.0);
        // 字符串 "10" 与 "9" 都转成数字，按数值比。
        assert!(compare(&Value::str("10"), &Value::str("9")) > 0.0);
        // 不可转数字时按大小写不敏感字符串比。
        assert_eq!(compare(&Value::str("ABC"), &Value::str("abc")), 0.0);
        assert!(compare(&Value::str("a"), &Value::str("b")) < 0.0);
    }
}
