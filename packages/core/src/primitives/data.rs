//! 数据与运算原语：对应 `scratch3_data.js` 与 `scratch3_operators.js`。

use crate::model::target::Target;
use crate::primitives::{Args, Flags};
use crate::value::cast::ListIndex;
use crate::value::{Value, compare, to_list_index};

/// 变量 ID：编译器把 `VARIABLE` 字段的 ID 放进这个实参。
const VARIABLE_ID: &str = "VARIABLE_ID";

/// 列表 ID：编译器把 `LIST` 字段的 ID 放进这个实参。
const LIST_ID: &str = "LIST_ID";

/// 设为（`setVariableTo`）。
///
/// 与官方一致：值原样写入，不做数值转换。
///
/// @param args - `VARIABLE_ID` / `VALUE`。
/// @param target - 当前目标。
/// @returns 0。
pub fn set_variable_to(args: &Args, target: &mut Target) -> Value {
    let id = args.get(VARIABLE_ID).to_string_value();
    target.set_variable(&id, args.get("VALUE"));
    Value::Num(0.0)
}

/// 增加（`changeVariableBy`）：数值相加后写回。
///
/// @param args - `VARIABLE_ID` / `VALUE`。
/// @param target - 当前目标。
/// @returns 0。
pub fn change_variable_by(args: &Args, target: &mut Target) -> Value {
    let id = args.get(VARIABLE_ID).to_string_value();
    let current = target.lookup_variable(&id).unwrap_or(Value::Num(0.0));
    let next = current.to_number() + args.get("VALUE").to_number();
    target.set_variable(&id, Value::Num(next));
    Value::Num(0.0)
}

/// 变量报告器（`data_variable`）。
///
/// @param args - `VARIABLE_ID`。
/// @param target - 当前目标。
/// @returns 变量值；不存在时为 0。
pub fn variable_value(args: &Args, target: &Target) -> Value {
    let id = args.get(VARIABLE_ID).to_string_value();
    target.get_variable(&id).cloned().unwrap_or(Value::Num(0.0))
}

// ==================== 列表 ====================

/// 列表 ID。
fn list_id(args: &Args) -> String {
    args.get(LIST_ID).to_string_value()
}

/// 对本地或全局列表执行可变操作（本地优先，与官方查找顺序一致）。
///
/// @param target - 当前目标。
/// @param id - 列表 ID。
/// @param action - 拿到元素数组后的操作。
fn with_list_mut(target: &mut Target, id: &str, action: impl FnOnce(&mut Vec<Value>)) {
    if let Some(list) = target.lists.get_mut(id) {
        action(&mut list.value);
        return;
    }
    let mut globals = target.globals.borrow_mut();
    if let Some(list) = globals.get_list_mut(id) {
        action(&mut list.value);
    }
}

/// 读列表快照（本地优先，再全局）。
///
/// @param target - 当前目标。
/// @param id - 列表 ID。
/// @returns 元素数组；不存在为 `None`。
fn list_values(target: &Target, id: &str) -> Option<Vec<Value>> {
    if let Some(list) = target.lists.get(id) {
        return Some(list.value.clone());
    }
    target
        .globals
        .borrow()
        .get_list(id)
        .map(|list| list.value.clone())
}

/// 列表加入（`data_addtolist`）。
///
/// @param args - `LIST_ID` / `ITEM`。
/// @param target - 当前目标。
/// @returns 0。
pub fn list_add(args: &Args, target: &mut Target) -> Value {
    let item = args.get("ITEM");
    let id = list_id(args);
    with_list_mut(target, &id, |values| values.push(item));
    Value::Num(0.0)
}

/// 删除第 N 项（`data_deleteoflist`）：`all` 清空，越界忽略。
///
/// @param args - `LIST_ID` / `INDEX`。
/// @param target - 当前目标。
/// @returns 0。
pub fn list_delete(args: &Args, target: &mut Target) -> Value {
    let index = args.get("INDEX");
    let id = list_id(args);
    with_list_mut(target, &id, |values| {
        match to_list_index(&index, values.len(), true) {
            ListIndex::All => values.clear(),
            ListIndex::Valid(position) => {
                values.remove(position - 1);
            }
            ListIndex::Invalid => {}
        }
    });
    Value::Num(0.0)
}

/// 清空列表（`data_deletealloflist`）。
///
/// @param args - `LIST_ID`。
/// @param target - 当前目标。
/// @returns 0。
pub fn list_delete_all(args: &Args, target: &mut Target) -> Value {
    let id = list_id(args);
    with_list_mut(target, &id, Vec::clear);
    Value::Num(0.0)
}

/// 插入（`data_insertatlist`）：下标按"长度 + 1"判定。
///
/// @param args - `LIST_ID` / `INDEX` / `ITEM`。
/// @param target - 当前目标。
/// @returns 0。
pub fn list_insert(args: &Args, target: &mut Target) -> Value {
    let index = args.get("INDEX");
    let item = args.get("ITEM");
    let id = list_id(args);
    with_list_mut(target, &id, |values| {
        if let ListIndex::Valid(position) = to_list_index(&index, values.len() + 1, false) {
            values.insert(position - 1, item.clone());
        }
    });
    Value::Num(0.0)
}

/// 替换（`data_replaceitemoflist`）。
///
/// @param args - `LIST_ID` / `INDEX` / `ITEM`。
/// @param target - 当前目标。
/// @returns 0。
pub fn list_replace(args: &Args, target: &mut Target) -> Value {
    let index = args.get("INDEX");
    let item = args.get("ITEM");
    let id = list_id(args);
    with_list_mut(target, &id, |values| {
        if let ListIndex::Valid(position) = to_list_index(&index, values.len(), false) {
            values[position - 1] = item.clone();
        }
    });
    Value::Num(0.0)
}

/// 取第 N 项（`data_itemoflist`）：非法下标给空串。
///
/// @param args - `LIST_ID` / `INDEX`。
/// @param target - 当前目标。
/// @returns 元素值。
pub fn list_item(args: &Args, target: &Target) -> Value {
    let index = args.get("INDEX");
    let id = list_id(args);
    let Some(values) = list_values(target, &id) else {
        return Value::str("");
    };
    match to_list_index(&index, values.len(), false) {
        ListIndex::Valid(position) => values[position - 1].clone(),
        _ => Value::str(""),
    }
}

/// 第 N 项的序号（`data_itemnumoflist`）：找不到给 0。
///
/// @param args - `LIST_ID` / `ITEM`。
/// @param target - 当前目标。
/// @returns 1 基序号或 0。
pub fn list_item_num(args: &Args, target: &Target) -> Value {
    let item = args.get("ITEM");
    let id = list_id(args);
    let Some(values) = list_values(target, &id) else {
        return Value::Num(0.0);
    };
    for (position, candidate) in values.iter().enumerate() {
        if compare(candidate, &item) == 0.0 {
            return Value::Num((position + 1) as f64);
        }
    }
    Value::Num(0.0)
}

/// 列表内容（`data_listcontents`）：全是单字符时无分隔，否则空格分隔。
///
/// @param args - `LIST`。
/// @param target - 当前目标。
/// @returns 字符串。
pub fn list_contents(args: &Args, target: &Target) -> Value {
    let id = list_id(args);
    let list = list_values(target, &id).unwrap_or_default();
    let items: Vec<String> = list.iter().map(|value| value.to_string_value()).collect();
    let all_single_letters = list
        .iter()
        .all(|value| matches!(value, Value::Str(text) if text.chars().count() == 1));
    let joined = if all_single_letters {
        items.concat()
    } else {
        items.join(" ")
    };
    Value::Str(joined)
}

/// 列表长度（`data_lengthoflist`）。
///
/// @param args - `LIST_ID`。
/// @param target - 当前目标。
/// @returns 长度。
pub fn list_length(args: &Args, target: &Target) -> Value {
    let id = list_id(args);
    match list_values(target, &id) {
        Some(values) => Value::Num(values.len() as f64),
        None => Value::Num(0.0),
    }
}

/// 列表包含（`data_listcontainsitem`）。
///
/// @param args - `LIST_ID` / `ITEM`。
/// @param target - 当前目标。
/// @returns 布尔。
pub fn list_contains(args: &Args, target: &Target) -> Value {
    let item = args.get("ITEM");
    let id = list_id(args);
    match list_values(target, &id) {
        Some(values) => Value::Bool(
            values
                .iter()
                .any(|candidate| compare(candidate, &item) == 0.0),
        ),
        None => Value::Bool(false),
    }
}

// ==================== 运算 ====================

/// 加。
///
/// @param args - `NUM1` / `NUM2`。
/// @returns 和。
pub fn add(args: &Args) -> Value {
    Value::Num(args.get("NUM1").to_number() + args.get("NUM2").to_number())
}

/// 减。
///
/// @param args - `NUM1` / `NUM2`。
/// @returns 差。
pub fn subtract(args: &Args) -> Value {
    Value::Num(args.get("NUM1").to_number() - args.get("NUM2").to_number())
}

/// 乘。
///
/// @param args - `NUM1` / `NUM2`。
/// @returns 积。
pub fn multiply(args: &Args) -> Value {
    Value::Num(args.get("NUM1").to_number() * args.get("NUM2").to_number())
}

/// 除（除以 0 得到 Infinity / NaN，与 JS 一致）。
///
/// @param args - `NUM1` / `NUM2`。
/// @returns 商。
pub fn divide(args: &Args) -> Value {
    Value::Num(args.get("NUM1").to_number() / args.get("NUM2").to_number())
}

/// 小于。
///
/// @param args - `OPERAND1` / `OPERAND2`。
/// @returns 布尔。
pub fn less_than(args: &Args) -> Value {
    Value::Bool(compare(&args.get("OPERAND1"), &args.get("OPERAND2")) < 0.0)
}

/// 大于。
///
/// @param args - `OPERAND1` / `OPERAND2`。
/// @returns 布尔。
pub fn greater_than(args: &Args) -> Value {
    Value::Bool(compare(&args.get("OPERAND1"), &args.get("OPERAND2")) > 0.0)
}

/// 等于。
///
/// @param args - `OPERAND1` / `OPERAND2`。
/// @returns 布尔。
pub fn equals(args: &Args) -> Value {
    Value::Bool(compare(&args.get("OPERAND1"), &args.get("OPERAND2")) == 0.0)
}

/// 与。
///
/// @param args - `OPERAND1` / `OPERAND2`。
/// @returns 布尔。
pub fn and(args: &Args) -> Value {
    Value::Bool(args.get("OPERAND1").to_boolean() && args.get("OPERAND2").to_boolean())
}

/// 或。
///
/// @param args - `OPERAND1` / `OPERAND2`。
/// @returns 布尔。
pub fn or(args: &Args) -> Value {
    Value::Bool(args.get("OPERAND1").to_boolean() || args.get("OPERAND2").to_boolean())
}

/// 不成立。
///
/// @param args - `OPERAND`。
/// @returns 布尔。
pub fn not(args: &Args) -> Value {
    Value::Bool(!args.get("OPERAND").to_boolean())
}

/// 取余（`mod`）：Scratch 用向下取整除法，非零结果与除数同号。
///
/// @param args - `NUM1` / `NUM2`。
/// @returns 余数。
pub fn modulo(args: &Args) -> Value {
    let n = args.get("NUM1").to_number();
    let modulus = args.get("NUM2").to_number();
    let mut result = n % modulus;
    if result / modulus < 0.0 {
        result += modulus;
    }
    Value::Num(result)
}

/// 四舍五入（`round`）：JS `Math.round` 语义（-0.5 归 -0）。
///
/// @param args - `NUM`。
/// @returns 整数。
pub fn round(args: &Args) -> Value {
    let n = args.get("NUM").to_number();
    Value::Num(js_round(n))
}

/// 数学函数（`mathop`）：三角函数按角度制，sin/cos 保留 10 位。
///
/// @param args - `OPERATOR` / `NUM`。
/// @returns 结果。
pub fn mathop(args: &Args) -> Value {
    let operator = args.get("OPERATOR").to_string_value().to_lowercase();
    let n = args.get("NUM").to_number();
    let value = match operator.as_str() {
        "abs" => n.abs(),
        "floor" => n.floor(),
        "ceiling" => n.ceil(),
        "sqrt" => n.sqrt(),
        "sin" => round_to_10((std::f64::consts::PI * n / 180.0).sin()),
        "cos" => round_to_10((std::f64::consts::PI * n / 180.0).cos()),
        "tan" => tan_degrees(n),
        "asin" => n.asin() * 180.0 / std::f64::consts::PI,
        "acos" => n.acos() * 180.0 / std::f64::consts::PI,
        "atan" => n.atan() * 180.0 / std::f64::consts::PI,
        "ln" => n.ln(),
        "log" => n.ln() / std::f64::consts::LN_10,
        "e ^" => n.exp(),
        "10 ^" => 10f64.powf(n),
        _ => 0.0,
    };
    Value::Num(value)
}

/// 第 N 个字符（`letter_of`）：`''` 表示越界。
///
/// @param args - `LETTER` / `STRING`。
/// @returns 单字符。
pub fn letter_of(args: &Args) -> Value {
    let index = args.get("LETTER").to_number() - 1.0;
    let text = args.get("STRING").to_string_value();
    let chars: Vec<char> = text.chars().collect();
    if index < 0.0 || index >= chars.len() as f64 {
        return Value::str("");
    }
    Value::Str(chars[index as usize].to_string())
}

/// 字符串长度（`length`）。
///
/// @param args - `STRING`。
/// @returns 长度。
pub fn length_of(args: &Args) -> Value {
    Value::Num(args.get("STRING").to_string_value().chars().count() as f64)
}

/// 包含（`contains`）：大小写不敏感。
///
/// @param args - `STRING1` / `STRING2`。
/// @returns 布尔。
pub fn contains(args: &Args) -> Value {
    let haystack = args.get("STRING1").to_string_value().to_lowercase();
    let needle = args.get("STRING2").to_string_value().to_lowercase();
    Value::Bool(haystack.contains(&needle))
}

/// JS `Math.round` 的移植。
fn js_round(n: f64) -> f64 {
    if !n.is_finite() || n == 0.0 {
        return n;
    }
    let rounded = (n + 0.5).floor();
    if rounded == 0.0 && n < 0.0 {
        -0.0
    } else {
        rounded
    }
}

/// `parseFloat(x.toFixed(10))`。
fn round_to_10(value: f64) -> f64 {
    if !value.is_finite() {
        return value;
    }
    format!("{value:.10}").parse::<f64>().unwrap_or(value)
}

/// `MathUtil.tan`：90/270 度给 Infinity，其余按角度算并保留 10 位。
fn tan_degrees(angle: f64) -> f64 {
    let wrapped = angle % 360.0;
    match wrapped {
        -270.0 | 90.0 => f64::INFINITY,
        -90.0 | 270.0 => f64::NEG_INFINITY,
        _ => round_to_10((std::f64::consts::PI * wrapped / 180.0).tan()),
    }
}

/// 连接：两个字符串直接拼。
///
/// @param args - `STRING1` / `STRING2`。
/// @returns 字符串。
pub fn join(args: &Args) -> Value {
    let left = args.get("STRING1").to_string_value();
    let right = args.get("STRING2").to_string_value();
    Value::Str(format!("{left}{right}"))
}

/// 随机数（`operator_random`，对应 `scratch3_operators.js` 的 `random`）。
///
/// 与官方一致：两端点相同直接返回；两端都是整数时取整数，
/// 否则在区间内取浮点。
///
/// @param args - `FROM` / `TO`。
/// @param flags - 端上状态（随机源）。
/// @returns 随机数。
pub fn random(args: &Args, flags: &mut Flags) -> Value {
    let from_value = args.get("FROM");
    let to_value = args.get("TO");
    let from = from_value.to_number();
    let to = to_value.to_number();
    let (low, high) = if from <= to { (from, to) } else { (to, from) };
    if low == high {
        return Value::Num(low);
    }
    let sample = flags.next_random();
    if is_int_value(&from_value) && is_int_value(&to_value) {
        Value::Num(low + (sample * ((high + 1.0) - low)).floor())
    } else {
        Value::Num(sample * (high - low) + low)
    }
}

/// 官方 `Cast.isInt`：数字按整数值判断，布尔恒真，字符串看有没有小数点。
///
/// @param value - 实参原值。
/// @returns 是否按整数处理。
fn is_int_value(value: &Value) -> bool {
    match value {
        Value::Num(number) => number.is_nan() || number.trunc() == *number,
        Value::Bool(_) => true,
        Value::Str(text) => !text.contains('.'),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(pairs: Vec<(&str, Value)>) -> Args {
        Args::new(
            pairs
                .into_iter()
                .map(|(name, value)| (name.to_string(), value))
                .collect(),
        )
    }

    #[test]
    fn change_variable_adds_numerically() {
        let mut target = Target::new("s", "Sprite1", false);
        target.variables.insert(
            "v1".to_string(),
            crate::model::target::Variable {
                name: "计数".to_string(),
                value: Value::Num(1.0),
            },
        );
        change_variable_by(
            &args(vec![
                ("VARIABLE_ID", Value::str("v1")),
                ("VALUE", Value::Num(2.5)),
            ]),
            &mut target,
        );
        assert_eq!(target.get_variable("v1"), Some(&Value::Num(3.5)));
    }

    #[test]
    fn setting_variable_keeps_string_value() {
        let mut target = Target::new("s", "Sprite1", false);
        target.variables.insert(
            "v1".to_string(),
            crate::model::target::Variable {
                name: "名字".to_string(),
                value: Value::str("旧"),
            },
        );
        set_variable_to(
            &args(vec![
                ("VARIABLE_ID", Value::str("v1")),
                ("VALUE", Value::str("新")),
            ]),
            &mut target,
        );
        assert_eq!(target.get_variable("v1"), Some(&Value::str("新")));
    }

    #[test]
    fn equality_uses_scratch_compare() {
        assert_eq!(
            equals(&args(vec![
                ("OPERAND1", Value::str("ABC")),
                ("OPERAND2", Value::str("abc")),
            ])),
            Value::Bool(true)
        );
    }

    #[test]
    fn modulo_uses_floored_division() {
        // -7 mod 3 = 2（与 JS 的 -1 不同，Scratch 用向下取整除法）
        assert_eq!(
            modulo(&args(vec![
                ("NUM1", Value::Num(-7.0)),
                ("NUM2", Value::Num(3.0)),
            ])),
            Value::Num(2.0)
        );
    }

    #[test]
    fn round_matches_js_half_up() {
        assert_eq!(
            round(&args(vec![("NUM", Value::Num(2.5))])),
            Value::Num(3.0)
        );
        let negative = round(&args(vec![("NUM", Value::Num(-0.5))]));
        if let Value::Num(value) = negative {
            assert_eq!(value, 0.0);
            assert!(value.is_sign_negative(), "-0.5 应当得到 -0");
        } else {
            panic!("round 应当返回数字");
        }
    }

    #[test]
    fn letter_out_of_bounds_is_empty() {
        assert_eq!(
            letter_of(&args(vec![
                ("LETTER", Value::Num(9.0)),
                ("STRING", Value::str("abc")),
            ])),
            Value::str("")
        );
        assert_eq!(
            letter_of(&args(vec![
                ("LETTER", Value::Num(2.0)),
                ("STRING", Value::str("abc")),
            ])),
            Value::str("b")
        );
    }

    #[test]
    fn list_insert_delete_and_item_follow_one_based_index() {
        let mut target = Target::new("s", "Sprite1", false);
        target.lists.insert(
            "l1".to_string(),
            crate::model::target::ScratchList {
                name: "列表".to_string(),
                value: vec![Value::str("a"), Value::str("b")],
            },
        );
        list_insert(
            &args(vec![
                ("LIST_ID", Value::str("l1")),
                ("INDEX", Value::Num(1.0)),
                ("ITEM", Value::str("x")),
            ]),
            &mut target,
        );
        assert_eq!(
            list_item(
                &args(vec![
                    ("LIST_ID", Value::str("l1")),
                    ("INDEX", Value::Num(2.0))
                ]),
                &target
            ),
            Value::str("a")
        );
        list_delete(
            &args(vec![
                ("LIST_ID", Value::str("l1")),
                ("INDEX", Value::str("last")),
            ]),
            &mut target,
        );
        assert_eq!(
            list_length(&args(vec![("LIST_ID", Value::str("l1"))]), &target),
            Value::Num(2.0)
        );
    }

    #[test]
    fn random_stays_in_range_and_rounds_ints() {
        let mut flags = Flags::default();
        for _ in 0..100 {
            let value = random(
                &args(vec![("FROM", Value::Num(1.0)), ("TO", Value::Num(3.0))]),
                &mut flags,
            );
            let number = value.to_number();
            assert!(number.fract() == 0.0);
            assert!((1.0..=3.0).contains(&number));
        }
        let value = random(
            &args(vec![("FROM", Value::Num(0.5)), ("TO", Value::Num(1.5))]),
            &mut flags,
        );
        assert!((0.5..1.5).contains(&value.to_number()));
    }

    #[test]
    fn join_concatenates_strings() {
        assert_eq!(
            join(&args(vec![
                ("STRING1", Value::str("a")),
                ("STRING2", Value::Num(1.0)),
            ])),
            Value::str("a1")
        );
    }
}
