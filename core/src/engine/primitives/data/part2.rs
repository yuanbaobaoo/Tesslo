//! 由 `mod.rs` 拆分出来。

use super::*;

/// JS `Math.round` 的移植。
pub fn js_round(n: f64) -> f64 {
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
pub fn round_to_10(value: f64) -> f64 {
    if !value.is_finite() {
        return value;
    }
    format!("{value:.10}").parse::<f64>().unwrap_or(value)
}

/// `MathUtil.tan`：90/270 度给 Infinity，其余按角度算并保留 10 位。
pub fn tan_degrees(angle: f64) -> f64 {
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
pub fn is_int_value(value: &Value) -> bool {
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
    fn list_mutations_mark_dirty_and_reads_do_not() {
        let mut target = Target::new("s", "Sprite1", false);
        target.lists.insert(
            "l1".to_string(),
            crate::engine::model::target::ScratchList {
                name: "表".to_string(),
                value: vec![Value::str("a")],
                dirty: false,
            },
        );
        target.globals.borrow_mut().lists.insert(
            "g1".to_string(),
            crate::engine::model::target::ScratchList {
                name: "全局表".to_string(),
                value: vec![],
                dirty: false,
            },
        );
        // 读类积木不置脏。
        let _ = list_item(&args(vec![("LIST_ID", Value::str("l1"))]), &target);
        let _ = list_length(&args(vec![("LIST_ID", Value::str("l1"))]), &target);
        let _ = list_contents(&args(vec![("LIST_ID", Value::str("l1"))]), &target);
        assert!(!target.lists["l1"].dirty, "读列表不应置脏");
        assert!(!target.globals.borrow().lists["g1"].dirty);

        // 改动本地列表置脏。
        list_add(
            &args(vec![
                ("LIST_ID", Value::str("l1")),
                ("ITEM", Value::str("b")),
            ]),
            &mut target,
        );
        assert!(target.lists["l1"].dirty, "改动列表应置脏");

        // 改动全局列表置脏（RefCell 共享表）。
        list_add(
            &args(vec![
                ("LIST_ID", Value::str("g1")),
                ("ITEM", Value::str("x")),
            ]),
            &mut target,
        );
        assert!(target.globals.borrow().lists["g1"].dirty);
    }

    #[test]
    fn change_variable_adds_numerically() {
        let mut target = Target::new("s", "Sprite1", false);
        target.variables.insert(
            "v1".to_string(),
            crate::engine::model::target::Variable {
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
            crate::engine::model::target::Variable {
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
            crate::engine::model::target::ScratchList {
                name: "列表".to_string(),
                value: vec![Value::str("a"), Value::str("b")],
                dirty: false,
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
