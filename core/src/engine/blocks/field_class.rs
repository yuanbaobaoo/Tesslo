//! 字段分类：按 (opcode, field) 判定字段的外观类别。
//!
//! 判据全部来自上游（master 分支）：
//! - `packages/engine/scratch/scratch-blocks/src/blocks/*.ts` 里各块定义的
//!   字段类型（`field_dropdown` / `field_variable` / `field_variable_getter` /
//!   `field_label_serializable` / `field_note` / `field_input` / `input_value`）；
//! - `packages/engine/scratch/scratch-gui/src/lib/blocks.js` 里菜单影子块
//!   （`jsonForMenuBlock` / `jsonForHatBlockMenu` / `jsonForSensingMenus`）。
//!
//! 分类必须带 opcode：同一个字段名在不同块上的上游类型并不相同，例如
//! `BACKDROP` 在 `event_whenbackdropswitchesto`（帽子块）是 `field_dropdown`，
//! 在 `looks_switchbackdropto` 却是「输入槽 + 菜单影子块」。
//!
//! 外观类别与上游字段类型的对应：
//! - [`FieldClass::Dropdown`]：`field_dropdown` / `field_variable` 落在**普通块**上
//!   → 块主色底 + tertiary 描边 + 白字 + 箭头；
//! - [`FieldClass::Menu`]：字段落在**菜单影子块**上（上游 `input_value` + 影子块）
//!   → secondary 底胶囊 + tertiary 描边 + 白字 + 箭头；
//! - [`FieldClass::Getter`]：`field_variable_getter` / `field_label_serializable`
//!   → 纯文字，无底色、无描边、无箭头；
//! - 其余（`input_value`、`field_input`、`field_note` 等）按字面量 / 文本输入处理。

/// 字段的外观类别。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FieldClass {
    /// 字段型下拉：块主色底 + tertiary 描边 + 白字 + 箭头。
    Dropdown,
    /// 菜单型：secondary 底胶囊 + tertiary 描边 + 白字 + 箭头。
    Menu,
    /// 纯文字 getter：无底色、无描边、无箭头。
    Getter,
}

/// (opcode, field) → 外观类别。
///
/// 每行的依据是上游块定义的文件与行号（master 分支）；上游没有对应定义的
/// 字段不出现在表里，按字面量处理。
const FIELD_CLASSES: &[(&str, &str, FieldClass)] = &[
    // —— 事件（scratch-blocks/src/blocks/event.ts）——
    ("event_whenkeypressed", "KEY_OPTION", FieldClass::Dropdown), // event.ts:231 field_dropdown
    (
        "event_whenbackdropswitchesto",
        "BACKDROP",
        FieldClass::Dropdown,
    ), // scratch-gui blocks.js jsonForHatBlockMenu
    (
        "event_whengreaterthan",
        "WHENGREATERTHANMENU",
        FieldClass::Dropdown,
    ), // event.ts:146 field_dropdown
    (
        "event_whenbroadcastreceived",
        "BROADCAST_OPTION",
        FieldClass::Dropdown,
    ), // event.ts:119 field_variable
    (
        "event_broadcastreceived",
        "BROADCAST_OPTION",
        FieldClass::Dropdown,
    ), // 旧工程别名，同 event_whenbroadcastreceived
    // —— 运动（blocks/motion.ts）——
    ("motion_setrotationstyle", "STYLE", FieldClass::Dropdown), // motion.ts:321 field_dropdown
    // —— 外观（blocks/looks.ts）——
    ("looks_changeeffectby", "EFFECT", FieldClass::Dropdown), // looks.ts:148 field_dropdown
    ("looks_seteffectto", "EFFECT", FieldClass::Dropdown),    // looks.ts:179 field_dropdown
    ("looks_gotofrontback", "FRONT_BACK", FieldClass::Dropdown), // looks.ts:375 field_dropdown
    (
        "looks_goforwardbackwardlayers",
        "FORWARD_BACKWARD",
        FieldClass::Dropdown,
    ), // looks.ts:397 field_dropdown
    (
        "looks_backdropnumbername",
        "NUMBER_NAME",
        FieldClass::Dropdown,
    ), // looks.ts:423 field_dropdown
    (
        "looks_costumenumbername",
        "NUMBER_NAME",
        FieldClass::Dropdown,
    ), // looks.ts:445 field_dropdown
    ("looks_switchcostumeto", "COSTUME", FieldClass::Menu), // looks.ts:322 input_value + looks_costume 影子块
    ("looks_switchbackdropto", "BACKDROP", FieldClass::Menu), // looks.ts:352 input_value + looks_backdrops 影子块
    // —— 声音（blocks/sound.ts）——
    ("sound_changeeffectby", "EFFECT", FieldClass::Dropdown), // sound.ts:109 field_dropdown
    ("sound_seteffectto", "EFFECT", FieldClass::Dropdown),    // sound.ts:83 field_dropdown
    // —— 控制（blocks/control.ts）——
    ("control_stop", "STOP_OPTION", FieldClass::Dropdown), // control.ts:157 FieldDropdown 实例
    ("control_for_each", "VARIABLE", FieldClass::Dropdown), // control.ts:321 field_variable
    // —— 侦测（blocks/sensing.ts、scratch-gui blocks.js）——
    ("sensing_setdragmode", "DRAG_MODE", FieldClass::Dropdown), // sensing.ts:262 field_dropdown
    ("sensing_current", "CURRENTMENU", FieldClass::Dropdown),   // sensing.ts:344 field_dropdown
    ("sensing_of", "PROPERTY", FieldClass::Dropdown), // scratch-gui blocks.js jsonForSensingMenus
    ("sensing_of", "OBJECT", FieldClass::Menu), // scratch-gui blocks.js:191 sensing_of_object_menu 影子块
    ("sensing_keypressed", "KEY_OPTION", FieldClass::Menu), // sensing.ts:146 input_value + sensing_keyoptions 影子块
    // —— 菜单影子块承载的字段（上游 input_value + 影子块）——
    // 本仓正常工程里这些值存在影子块的 fields 上（由输入槽的影子子块判定成
    // 菜单型）；这里登记是为了兼容把值直接写在宿主块 fields 里的旧工程。
    ("motion_goto", "TO", FieldClass::Menu), // motion.ts:166 + motion_goto_menu
    ("motion_glideto", "TO", FieldClass::Menu), // motion.ts:219 + motion_glideto_menu
    ("motion_pointtowards", "TOWARDS", FieldClass::Menu), // motion.ts:121 + motion_pointtowards_menu
    (
        "sensing_touchingobject",
        "TOUCHINGOBJECTMENU",
        FieldClass::Menu,
    ), // sensing.ts:30 + sensing_touchingobjectmenu
    (
        "sensing_touchingobject",
        "TOUCH_OBJECT_TOUCHING",
        FieldClass::Menu,
    ), // 任务清单用名，同上游菜单
    ("sensing_distanceto", "DISTANCETOMENU", FieldClass::Menu), // sensing.ts:93 + sensing_distancetomenu
    ("control_create_clone_of", "CLONE_OPTION", FieldClass::Menu), // control.ts:369 + control_create_clone_of_menu
    ("sound_play", "SOUND_MENU", FieldClass::Menu), // sound.ts:35 + sound_sounds_menu
    ("sound_playuntildone", "SOUND_MENU", FieldClass::Menu), // sound.ts:53 + sound_sounds_menu
    ("event_broadcast", "BROADCAST_INPUT", FieldClass::Menu), // event.ts:194 + event_broadcast_menu
    (
        "event_broadcastandwait",
        "BROADCAST_INPUT",
        FieldClass::Menu,
    ), // event.ts:212 + event_broadcast_menu
    // —— 运算（blocks/operators.ts）——
    ("operator_mathop", "OPERATOR", FieldClass::Dropdown), // operators.ts:397 field_dropdown
    // —— 变量 / 列表（blocks/data.ts）——
    ("data_variable", "VARIABLE", FieldClass::Getter), // data.ts:36 field_variable_getter
    ("data_setvariableto", "VARIABLE", FieldClass::Dropdown), // data.ts:55 field_variable
    ("data_changevariableby", "VARIABLE", FieldClass::Dropdown), // data.ts:79 field_variable
    ("data_showvariable", "VARIABLE", FieldClass::Dropdown), // data.ts:103 field_variable
    ("data_hidevariable", "VARIABLE", FieldClass::Dropdown), // data.ts:125 field_variable
    ("data_listcontents", "LIST", FieldClass::Getter), // data.ts:147 field_variable_getter
    ("data_addtolist", "LIST", FieldClass::Dropdown),  // data.ts:222 field_variable
    ("data_deleteoflist", "LIST", FieldClass::Dropdown), // data.ts:246 field_variable
    ("data_deletealloflist", "LIST", FieldClass::Dropdown), // data.ts:266 field_variable
    ("data_insertatlist", "LIST", FieldClass::Dropdown), // data.ts:294 field_variable
    ("data_replaceitemoflist", "LIST", FieldClass::Dropdown), // data.ts:318 field_variable
    ("data_itemoflist", "LIST", FieldClass::Dropdown), // data.ts:346 field_variable
    ("data_itemnumoflist", "LIST", FieldClass::Dropdown), // data.ts:372 field_variable
    ("data_lengthoflist", "LIST", FieldClass::Dropdown), // data.ts:394 field_variable
    ("data_listcontainsitem", "LIST", FieldClass::Dropdown), // data.ts:414 field_variable
    ("data_showlist", "LIST", FieldClass::Dropdown),   // data.ts:438 field_variable
    ("data_hidelist", "LIST", FieldClass::Dropdown),   // data.ts:458 field_variable
    // —— 自制积木（blocks/procedures.ts）——
    (
        "argument_reporter_string_number",
        "VALUE",
        FieldClass::Getter,
    ), // procedures.ts:1276 field_label_serializable
    ("argument_reporter_boolean", "VALUE", FieldClass::Getter), // procedures.ts:1258 field_label_serializable
    // —— 扩展（scratch3_pen / scratch3_music，非 scratch-blocks 主包）——
    (
        "pen_setPenColorParamTo",
        "COLOR_PARAM",
        FieldClass::Dropdown,
    ), // scratch3_pen 扩展 field_dropdown
    (
        "pen_changePenColorParamBy",
        "COLOR_PARAM",
        FieldClass::Dropdown,
    ), // scratch3_pen 扩展 field_dropdown
    ("music_playDrumForBeats", "DRUM", FieldClass::Dropdown), // scratch3_music 扩展 field_dropdown
    ("music_midiPlayDrumForBeats", "DRUM", FieldClass::Dropdown), // scratch3_music 扩展 field_dropdown
    ("music_setInstrument", "INSTRUMENT", FieldClass::Dropdown), // scratch3_music 扩展 field_dropdown
    (
        "music_midiSetInstrument",
        "INSTRUMENT",
        FieldClass::Dropdown,
    ), // scratch3_music 扩展 field_dropdown
];

/// 取字段的外观类别。
///
/// @param opcode - 积木 opcode。
/// @param field - sb3 字段名。
/// @returns 命中分类表时返回类别；未命中（字面量 / 文本输入等）返回 None。
pub(crate) fn classify_field(opcode: &str, field: &str) -> Option<FieldClass> {
    FIELD_CLASSES
        .iter()
        .find(|(op, name, _)| *op == opcode && *name == field)
        .map(|(_, _, class)| *class)
}
