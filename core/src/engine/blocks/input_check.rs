//! 输入槽的 check 登记表：上游声明 `check: 'Boolean'` 的槽位。
//!
//! 依据：master `packages/engine/scratch/scratch-blocks/src/blocks/control.ts`
//! 与 `.../blocks/operators.ts` 里各块定义的 `args0` / `args1`——上游一共
//! **10 个**输入槽带这个检查：
//!
//! - `control_if` / `control_if_else` / `control_wait_until` /
//!   `control_repeat_until` / `control_while` 的 `CONDITION`；
//! - `operator_and` / `operator_or` 的 `OPERAND1` 与 `OPERAND2`；
//! - `operator_not` 的 `OPERAND`。
//!
//! `operator_gt` / `operator_lt` / `operator_equals` 的操作数**没有**
//! check，所以它们的空槽画成圆头而不是六边形——这正是「与」和「50 > 50」
//! 宽度机制相反却几乎同宽的原因。
//!
//! 上游 master `scratch-blocks/src/renderer/constants.ts` 覆写了
//! `shapeFor()`：输入槽一律按 check 判定外形（`Boolean` ⇒ 六边形，
//! 其余 ⇒ 圆头），不再看父块的输出形状。登记表经 wasm ABI 交给前端，
//! 前端用它决定空槽画六边形还是圆头。

/// 上游声明 `check: 'Boolean'` 的输入槽（`opcode` × `输入名`）。
///
/// 每一行都对应上游块定义里的一处 `check: 'Boolean'`。
pub(crate) const BOOLEAN_INPUTS: &[(&str, &str)] = &[
    // —— 控制（scratch-blocks/src/blocks/control.ts）——
    ("control_if", "CONDITION"),
    ("control_if_else", "CONDITION"),
    ("control_wait_until", "CONDITION"),
    ("control_repeat_until", "CONDITION"),
    ("control_while", "CONDITION"),
    // —— 运算（scratch-blocks/src/blocks/operators.ts）——
    ("operator_and", "OPERAND1"),
    ("operator_and", "OPERAND2"),
    ("operator_or", "OPERAND1"),
    ("operator_or", "OPERAND2"),
    ("operator_not", "OPERAND"),
];

/// 判断某个输入槽是否声明了 `check: 'Boolean'`。
///
/// @param opcode - 积木 opcode。
/// @param input - 输入名。
/// @returns 声明了 Boolean 检查返回 true。
pub(crate) fn is_boolean_input(opcode: &str, input: &str) -> bool {
    BOOLEAN_INPUTS
        .iter()
        .any(|(block, slot)| *block == opcode && *slot == input)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn table_has_ten_boolean_slots() {
        assert_eq!(BOOLEAN_INPUTS.len(), 10);
    }

    #[test]
    fn every_registered_slot_is_boolean() {
        for (opcode, input) in BOOLEAN_INPUTS {
            assert!(is_boolean_input(opcode, input), "{opcode}/{input} 应当命中");
        }
    }

    #[test]
    fn control_condition_slots_are_boolean() {
        for opcode in [
            "control_if",
            "control_if_else",
            "control_wait_until",
            "control_repeat_until",
            "control_while",
        ] {
            assert!(is_boolean_input(opcode, "CONDITION"), "{opcode}");
        }
    }

    #[test]
    fn operator_boolean_slots_are_registered() {
        assert!(is_boolean_input("operator_and", "OPERAND1"));
        assert!(is_boolean_input("operator_and", "OPERAND2"));
        assert!(is_boolean_input("operator_or", "OPERAND1"));
        assert!(is_boolean_input("operator_or", "OPERAND2"));
        assert!(is_boolean_input("operator_not", "OPERAND"));
    }

    #[test]
    fn comparison_operators_have_no_boolean_check() {
        assert!(!is_boolean_input("operator_gt", "OPERAND1"));
        assert!(!is_boolean_input("operator_gt", "OPERAND2"));
        assert!(!is_boolean_input("operator_lt", "OPERAND1"));
        assert!(!is_boolean_input("operator_equals", "OPERAND1"));
        assert!(!is_boolean_input("operator_equals", "OPERAND2"));
    }

    #[test]
    fn unrelated_slots_are_not_boolean() {
        assert!(!is_boolean_input("motion_movesteps", "STEPS"));
        assert!(!is_boolean_input("control_if", "SUBSTACK"));
    }
}
