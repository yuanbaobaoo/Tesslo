//! 调色板影子块登记表：上游 toolbox 给每个输入槽配的默认影子。
//!
//! 依据：master `packages/engine/scratch/scratch-gui/src/lib/make-toolbox-xml.js`
//! 的 `makeToolboxXML()`——它用 `<value name="…"><shadow type="…"><field
//! name="…">值</field></shadow></value>` 给输入槽配默认影子。官方调色板里
//! 有些块带影子（如 `operator_add` 的两个 `math_number`），有些不带
//! （如 `control_if` 的条件槽是空的六边形）。
//!
//! 空 `<field>` 的取值口径：
//! - `field_number`（数字类影子）：**空串就是空串**。master 用的是
//!   `ScratchFieldNumber extends Blockly.FieldTextInput`
//!   （`scratch-blocks/src/fields/scratch_field_number.ts` +
//!   `registerScratchFieldNumber()`），它的 `doClassValidation_` 是
//!   `return ${newValue}`，空串保持空串、**不**折成 0（上游
//!   `core/field_number.ts` 的 `Number(newValue || 0)` 是 vanilla blockly 的
//!   写法，master 没沿用）。设备实测：正式版调色板里 `operator_add` /
//!   `operator_subtract` 的两个数槽是**空的白色椭圆**，槽内没有「0」；
//!   所以上游 toolbox 里 `<field name="NUM"/>` 为空的那些槽一律登记空串；
//! - `field_input`（文本影子）：空串就是空串。
//!
//! 登记表经 wasm ABI 交给前端：调色板预览要用它给输入槽补上影子块与默认
//! 文本，工作区里的块不受影响。

/// 一个输入槽在 toolbox 里的默认影子。
pub(crate) struct ToolboxShadow {
    /// 宿主积木 opcode。
    pub(crate) opcode: &'static str,
    /// 输入槽名。
    pub(crate) input: &'static str,
    /// 影子块 opcode（toolbox 的 `<shadow type="…">`）。
    pub(crate) shadow: &'static str,
    /// 影子块里的默认文本（字段值）。
    pub(crate) text: &'static str,
}

/// toolbox 里所有带默认影子的输入槽。
///
/// 按 toolbox 的分类顺序登记；没有影子的输入槽（`control_if` 的条件槽等）
/// 不在表里。
pub(crate) const TOOLBOX_SHADOWS: &[ToolboxShadow] = &[
    // —— 运动（make-toolbox-xml.js 的 motion()）——
    ToolboxShadow {
        opcode: "motion_movesteps",
        input: "STEPS",
        shadow: "math_number",
        text: "10",
    },
    ToolboxShadow {
        opcode: "motion_turnright",
        input: "DEGREES",
        shadow: "math_number",
        text: "15",
    },
    ToolboxShadow {
        opcode: "motion_turnleft",
        input: "DEGREES",
        shadow: "math_number",
        text: "15",
    },
    ToolboxShadow {
        opcode: "motion_goto",
        input: "TO",
        shadow: "motion_goto_menu",
        text: "",
    },
    ToolboxShadow {
        opcode: "motion_gotoxy",
        input: "X",
        shadow: "math_number",
        text: "0",
    },
    ToolboxShadow {
        opcode: "motion_gotoxy",
        input: "Y",
        shadow: "math_number",
        text: "0",
    },
    ToolboxShadow {
        opcode: "motion_glideto",
        input: "SECS",
        shadow: "math_number",
        text: "1",
    },
    ToolboxShadow {
        opcode: "motion_glideto",
        input: "TO",
        shadow: "motion_glideto_menu",
        text: "",
    },
    ToolboxShadow {
        opcode: "motion_glidesecstoxy",
        input: "SECS",
        shadow: "math_number",
        text: "1",
    },
    ToolboxShadow {
        opcode: "motion_glidesecstoxy",
        input: "X",
        shadow: "math_number",
        text: "0",
    },
    ToolboxShadow {
        opcode: "motion_glidesecstoxy",
        input: "Y",
        shadow: "math_number",
        text: "0",
    },
    ToolboxShadow {
        opcode: "motion_pointindirection",
        input: "DIRECTION",
        shadow: "math_angle",
        text: "90",
    },
    ToolboxShadow {
        opcode: "motion_pointtowards",
        input: "TOWARDS",
        shadow: "motion_pointtowards_menu",
        text: "",
    },
    ToolboxShadow {
        opcode: "motion_changexby",
        input: "DX",
        shadow: "math_number",
        text: "10",
    },
    ToolboxShadow {
        opcode: "motion_setx",
        input: "X",
        shadow: "math_number",
        text: "0",
    },
    ToolboxShadow {
        opcode: "motion_changeyby",
        input: "DY",
        shadow: "math_number",
        text: "10",
    },
    ToolboxShadow {
        opcode: "motion_sety",
        input: "Y",
        shadow: "math_number",
        text: "0",
    },
    // —— 外观（make-toolbox-xml.js 的 looks()）——
    ToolboxShadow {
        opcode: "looks_say",
        input: "MESSAGE",
        shadow: "text",
        text: "Hello!",
    },
    ToolboxShadow {
        opcode: "looks_sayforsecs",
        input: "MESSAGE",
        shadow: "text",
        text: "Hello!",
    },
    ToolboxShadow {
        opcode: "looks_sayforsecs",
        input: "SECS",
        shadow: "math_number",
        text: "2",
    },
    ToolboxShadow {
        opcode: "looks_think",
        input: "MESSAGE",
        shadow: "text",
        text: "Hmm...",
    },
    ToolboxShadow {
        opcode: "looks_thinkforsecs",
        input: "MESSAGE",
        shadow: "text",
        text: "Hmm...",
    },
    ToolboxShadow {
        opcode: "looks_thinkforsecs",
        input: "SECS",
        shadow: "math_number",
        text: "2",
    },
    ToolboxShadow {
        opcode: "looks_switchcostumeto",
        input: "COSTUME",
        shadow: "looks_costume",
        text: "",
    },
    ToolboxShadow {
        opcode: "looks_switchbackdropto",
        input: "BACKDROP",
        shadow: "looks_backdrops",
        text: "",
    },
    ToolboxShadow {
        opcode: "looks_switchbackdroptoandwait",
        input: "BACKDROP",
        shadow: "looks_backdrops",
        text: "",
    },
    ToolboxShadow {
        opcode: "looks_changesizeby",
        input: "CHANGE",
        shadow: "math_number",
        text: "10",
    },
    ToolboxShadow {
        opcode: "looks_setsizeto",
        input: "SIZE",
        shadow: "math_number",
        text: "100",
    },
    ToolboxShadow {
        opcode: "looks_changeeffectby",
        input: "CHANGE",
        shadow: "math_number",
        text: "25",
    },
    ToolboxShadow {
        opcode: "looks_seteffectto",
        input: "VALUE",
        shadow: "math_number",
        text: "0",
    },
    ToolboxShadow {
        opcode: "looks_goforwardbackwardlayers",
        input: "NUM",
        shadow: "math_integer",
        text: "1",
    },
    // —— 声音（make-toolbox-xml.js 的 sound()）——
    ToolboxShadow {
        opcode: "sound_play",
        input: "SOUND_MENU",
        shadow: "sound_sounds_menu",
        text: "",
    },
    ToolboxShadow {
        opcode: "sound_playuntildone",
        input: "SOUND_MENU",
        shadow: "sound_sounds_menu",
        text: "",
    },
    ToolboxShadow {
        opcode: "sound_changeeffectby",
        input: "VALUE",
        shadow: "math_number",
        text: "10",
    },
    ToolboxShadow {
        opcode: "sound_seteffectto",
        input: "VALUE",
        shadow: "math_number",
        text: "100",
    },
    ToolboxShadow {
        opcode: "sound_changevolumeby",
        input: "VOLUME",
        shadow: "math_number",
        text: "-10",
    },
    ToolboxShadow {
        opcode: "sound_setvolumeto",
        input: "VOLUME",
        shadow: "math_number",
        text: "100",
    },
    // —— 事件（make-toolbox-xml.js 的 events()）——
    ToolboxShadow {
        opcode: "event_whengreaterthan",
        input: "VALUE",
        shadow: "math_number",
        text: "10",
    },
    ToolboxShadow {
        opcode: "event_broadcast",
        input: "BROADCAST_INPUT",
        shadow: "event_broadcast_menu",
        text: "",
    },
    ToolboxShadow {
        opcode: "event_broadcastandwait",
        input: "BROADCAST_INPUT",
        shadow: "event_broadcast_menu",
        text: "",
    },
    // —— 控制（make-toolbox-xml.js 的 control()）——
    ToolboxShadow {
        opcode: "control_wait",
        input: "DURATION",
        shadow: "math_positive_number",
        text: "1",
    },
    ToolboxShadow {
        opcode: "control_repeat",
        input: "TIMES",
        shadow: "math_whole_number",
        text: "10",
    },
    ToolboxShadow {
        opcode: "control_create_clone_of",
        input: "CLONE_OPTION",
        shadow: "control_create_clone_of_menu",
        text: "",
    },
    // —— 侦测（make-toolbox-xml.js 的 sensing()）——
    ToolboxShadow {
        opcode: "sensing_touchingobject",
        input: "TOUCHINGOBJECTMENU",
        shadow: "sensing_touchingobjectmenu",
        text: "",
    },
    ToolboxShadow {
        opcode: "sensing_touchingcolor",
        input: "COLOR",
        shadow: "colour_picker",
        text: "",
    },
    ToolboxShadow {
        opcode: "sensing_coloristouchingcolor",
        input: "COLOR",
        shadow: "colour_picker",
        text: "",
    },
    ToolboxShadow {
        opcode: "sensing_coloristouchingcolor",
        input: "COLOR2",
        shadow: "colour_picker",
        text: "",
    },
    ToolboxShadow {
        opcode: "sensing_distanceto",
        input: "DISTANCETOMENU",
        shadow: "sensing_distancetomenu",
        text: "",
    },
    ToolboxShadow {
        opcode: "sensing_askandwait",
        input: "QUESTION",
        shadow: "text",
        text: "What's your name?",
    },
    ToolboxShadow {
        opcode: "sensing_keypressed",
        input: "KEY_OPTION",
        shadow: "sensing_keyoptions",
        text: "",
    },
    ToolboxShadow {
        opcode: "sensing_of",
        input: "OBJECT",
        shadow: "sensing_of_object_menu",
        text: "",
    },
    // —— 运算（make-toolbox-xml.js 的 operators()）——
    ToolboxShadow {
        opcode: "operator_add",
        input: "NUM1",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_add",
        input: "NUM2",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_subtract",
        input: "NUM1",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_subtract",
        input: "NUM2",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_multiply",
        input: "NUM1",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_multiply",
        input: "NUM2",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_divide",
        input: "NUM1",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_divide",
        input: "NUM2",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_random",
        input: "FROM",
        shadow: "math_number",
        text: "1",
    },
    ToolboxShadow {
        opcode: "operator_random",
        input: "TO",
        shadow: "math_number",
        text: "10",
    },
    ToolboxShadow {
        opcode: "operator_gt",
        input: "OPERAND1",
        shadow: "text",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_gt",
        input: "OPERAND2",
        shadow: "text",
        text: "50",
    },
    ToolboxShadow {
        opcode: "operator_lt",
        input: "OPERAND1",
        shadow: "text",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_lt",
        input: "OPERAND2",
        shadow: "text",
        text: "50",
    },
    ToolboxShadow {
        opcode: "operator_equals",
        input: "OPERAND1",
        shadow: "text",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_equals",
        input: "OPERAND2",
        shadow: "text",
        text: "50",
    },
    ToolboxShadow {
        opcode: "operator_join",
        input: "STRING1",
        shadow: "text",
        text: "apple ",
    },
    ToolboxShadow {
        opcode: "operator_join",
        input: "STRING2",
        shadow: "text",
        text: "banana",
    },
    ToolboxShadow {
        opcode: "operator_letter_of",
        input: "LETTER",
        shadow: "math_whole_number",
        text: "1",
    },
    ToolboxShadow {
        opcode: "operator_letter_of",
        input: "STRING",
        shadow: "text",
        text: "apple",
    },
    ToolboxShadow {
        opcode: "operator_length",
        input: "STRING",
        shadow: "text",
        text: "apple",
    },
    ToolboxShadow {
        opcode: "operator_contains",
        input: "STRING1",
        shadow: "text",
        text: "apple",
    },
    ToolboxShadow {
        opcode: "operator_contains",
        input: "STRING2",
        shadow: "text",
        text: "a",
    },
    ToolboxShadow {
        opcode: "operator_mod",
        input: "NUM1",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_mod",
        input: "NUM2",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_round",
        input: "NUM",
        shadow: "math_number",
        text: "",
    },
    ToolboxShadow {
        opcode: "operator_mathop",
        input: "NUM",
        shadow: "math_number",
        text: "",
    },
];

/// 查某个输入槽在 toolbox 里的默认影子。
///
/// @param opcode - 宿主积木 opcode。
/// @param input - 输入槽名。
/// @returns 登记了影子返回它，否则返回 `None`。
pub(crate) fn toolbox_shadow(opcode: &str, input: &str) -> Option<&'static ToolboxShadow> {
    TOOLBOX_SHADOWS
        .iter()
        .find(|shadow| shadow.opcode == opcode && shadow.input == input)
}

/// 槽位的影子块是不是**角度字段**（`math_angle`）。
///
/// 上游 `math_angle` 用的是 `field_angle`（master
/// `scratch-blocks/src/fields/scratch_field_angle.ts` 的
/// `ScratchFieldAngle extends Blockly.FieldNumber`），**不是** `FieldTextInput`；
/// 上游 `getNegativeSpacing_()` 只给 `FieldTextInput` 特判（两端各 11），
/// 角度字段走字段基表（两端各 12）⇒ 角度影子块比数字 / 文本影子块宽 2 内在。
///
/// @param opcode - 宿主积木 opcode。
/// @param input - 输入槽名。
/// @returns 影子是 `math_angle` 返回 true。
pub(crate) fn is_angle_shadow(opcode: &str, input: &str) -> bool {
    toolbox_shadow(opcode, input).is_some_and(|shadow| shadow.shadow == "math_angle")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn operator_add_has_two_number_shadows() {
        let first = toolbox_shadow("operator_add", "NUM1").expect("影子");
        let second = toolbox_shadow("operator_add", "NUM2").expect("影子");
        assert_eq!(first.shadow, "math_number");
        assert_eq!(second.shadow, "math_number");
        // 上游 toolbox 给的是空的 `<field name="NUM"/>`：空串保持空串，
        // 正式版调色板里这两个槽是空的白色椭圆。
        assert_eq!(first.text, "");
        assert_eq!(second.text, "");
    }

    #[test]
    fn upstream_empty_number_shadows_stay_empty() {
        // 上游 `make-toolbox-xml.js` 里 `<field name="NUM"/>` 为空的运算槽。
        let empty: &[(&str, &str)] = &[
            ("operator_subtract", "NUM1"),
            ("operator_subtract", "NUM2"),
            ("operator_multiply", "NUM1"),
            ("operator_multiply", "NUM2"),
            ("operator_divide", "NUM1"),
            ("operator_divide", "NUM2"),
            ("operator_mod", "NUM1"),
            ("operator_mod", "NUM2"),
            ("operator_round", "NUM"),
            ("operator_mathop", "NUM"),
        ];
        for (opcode, input) in empty {
            let shadow = toolbox_shadow(opcode, input).expect("影子");
            assert_eq!(shadow.shadow, "math_number");
            assert_eq!(shadow.text, "", "{opcode} 的 {input} 影子应是空串");
        }
    }

    #[test]
    fn upstream_number_shadows_keep_their_values() {
        // 上游给了具体数值的槽保持原值，不受「空串」口径影响。
        let values: &[(&str, &str, &str)] = &[
            ("operator_random", "FROM", "1"),
            ("operator_random", "TO", "10"),
            ("motion_movesteps", "STEPS", "10"),
            ("motion_pointindirection", "DIRECTION", "90"),
            ("looks_seteffectto", "VALUE", "0"),
        ];
        for (opcode, input, expected) in values {
            let shadow = toolbox_shadow(opcode, input).expect("影子");
            assert_eq!(shadow.text, *expected, "{opcode} 的 {input} 影子取值不对");
        }
    }

    #[test]
    fn motion_shadows_keep_their_toolbox_values() {
        assert_eq!(
            toolbox_shadow("motion_movesteps", "STEPS")
                .expect("影子")
                .text,
            "10"
        );
        assert_eq!(
            toolbox_shadow("motion_turnright", "DEGREES")
                .expect("影子")
                .text,
            "15"
        );
        assert_eq!(
            toolbox_shadow("motion_pointindirection", "DIRECTION")
                .expect("影子")
                .text,
            "90"
        );
        assert_eq!(toolbox_shadow("motion_setx", "X").expect("影子").text, "0");
    }

    #[test]
    fn comparison_operands_use_text_shadows() {
        let shadow = toolbox_shadow("operator_gt", "OPERAND2").expect("影子");
        assert_eq!(shadow.shadow, "text");
        assert_eq!(shadow.text, "50");
    }

    #[test]
    fn only_pointindirection_uses_the_angle_shadow() {
        assert!(is_angle_shadow("motion_pointindirection", "DIRECTION"));
        assert!(!is_angle_shadow("motion_movesteps", "STEPS"));
        assert!(!is_angle_shadow("motion_pointindirection", "STEPS"));
    }

    #[test]
    fn slots_without_toolbox_shadow_are_absent() {
        assert!(toolbox_shadow("control_if", "CONDITION").is_none());
        assert!(toolbox_shadow("operator_and", "OPERAND1").is_none());
        assert!(toolbox_shadow("motion_movesteps", "UNKNOWN").is_none());
    }

    #[test]
    fn table_has_no_duplicate_slots() {
        let mut keys: Vec<(&str, &str)> = TOOLBOX_SHADOWS
            .iter()
            .map(|shadow| (shadow.opcode, shadow.input))
            .collect();
        keys.sort_unstable();
        let count = keys.len();
        keys.dedup();
        assert_eq!(count, keys.len(), "同一个槽位只能登记一次");
    }
}
