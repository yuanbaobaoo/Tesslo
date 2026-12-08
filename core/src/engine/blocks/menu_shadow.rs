//! 菜单影子块判定：上游菜单影子块的 opcode 集合（单一来源）。
//!
//! 上游 scratch-blocks / scratch-gui 的「菜单型下拉」不是宿主块上的字段，
//! 而是宿主块 input_value 槽里接的**影子块**：该影子块自带菜单项字段，
//! 渲染成 secondary 底胶囊 + tertiary 描边 + 白字 + 白 ▾。
//!
//! 不能用工程 JSON 的 shadow 标记判菜单：任何影子块都带这个标记，
//! 包括编辑器自制的 argument_reporter_*（自制积木的参数报告器）、
//! procedures_prototype（礼帽块里的原型槽）以及数字 / 文本 / 颜色影子块。
//! 它们都不是菜单，必须按各自的类别渲染。
//!
//! 依据：上游 scratch-gui/src/lib/blocks.js 的 jsonForMenuBlock /
//! jsonForHatBlockMenu / jsonForSensingMenus，以及 scratch-blocks
//! blocks/*.ts 里登记的菜单影子块（每条对应的宿主字段见
//! field_class.rs 中 FieldClass::Menu 的注释）。

/// 上游菜单影子块的 opcode 集合。
///
/// 只收**上游确实存在的菜单影子块**；自制积木的参数报告器、原型块与
/// 数字 / 文本 / 颜色影子块不在其中。
const MENU_SHADOW_OPCODES: &[&str] = &[
    // scratch-gui/src/lib/blocks.js jsonForMenuBlock
    "looks_costume",
    "looks_backdrops",
    "sound_sounds_menu",
    "control_create_clone_of_menu",
    "event_broadcast_menu",
    // scratch-gui/src/lib/blocks.js jsonForSensingMenus
    "sensing_of_object_menu",
    // scratch-blocks/src/blocks/motion.ts
    "motion_goto_menu",
    "motion_glideto_menu",
    "motion_pointtowards_menu",
    // scratch-blocks/src/blocks/sensing.ts
    "sensing_touchingobjectmenu",
    "sensing_distancetomenu",
    "sensing_keyoptions",
    // scratch-blocks/src/blocks/event.ts
    "event_whengreaterthanmenu",
    // scratch3_music 扩展的菜单影子块
    "music_menu_DRUM",
    "music_menu_INSTRUMENT",
];

/// 判断某个 opcode 是否是上游的菜单影子块。
///
/// @param opcode - 积木 opcode。
/// @returns 是菜单影子块返回 true。
pub(crate) fn is_menu_shadow(opcode: &str) -> bool {
    MENU_SHADOW_OPCODES.contains(&opcode)
}
