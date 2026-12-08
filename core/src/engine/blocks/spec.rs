//! 积木显示规格：形状、槽位顺序与类别色。
//!
//! zh-cn 文案取自官方 zh-cn 的 Blockly 消息；英文分片在 `spec_en.rs`，按
//! 语言经 [`spec_of`] 取。下拉字段在工程 JSON 里仍保存官方原始值（如
//! `forward` / `_mouse_`），显示时由 `field_label` 映射成当前语言文案，
//! 保证导出的 sb3 与官方互通。

use super::locale::Locale;
use super::parse::ParsedBlock;
use super::spec_en::en_spec;

/// 积木形状。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Shape {
    /// 帽子块（圆顶）。
    Hat,
    /// 自制积木定义块（圆顶礼帽：两段 r=20 四分圆 + 平直段）。
    BowlerHat,
    /// 普通堆叠块（有 next 连接点）。
    Stack,
    /// 堆叠块但**没有 next 连接点**（上游 `shape_end`）：底部平齐、无凸榫。
    StackEnd,
    /// C 形块（带 SUBSTACK，有全宽底栏 + 底部凸起）。
    C,
    /// 双分支 C 形块（带 SUBSTACK / SUBSTACK2，中间有「否则」栏）。
    CElse,
    /// C 形块但**没有 next 连接点**（上游 `shape_end`）：有全宽底栏，
    /// 底部平齐、无凸榫（如 `control_forever`）。
    CEnd,
    /// 开放 C 形块（只有 SUBSTACK、没有 next）：左竖梁延伸到循环体底部
    /// 圆角收尾，无底栏、无底部凸起。
    ///
    /// **当前无使用者**：上游 `control_forever` 用的是 `shape_end`（有底栏、
    /// 无 next），已改用 [`Shape::CEnd`]。本变体保留，兼容旧工程与可能的
    /// 兼容 opcode，不贸然删除。
    COpen,
    /// 报告器（只作为槽位内文本显示）。
    Reporter,
    /// 布尔报告器（调色板画成六边形）。
    Boolean,
}

impl Shape {
    /// 轮廓形状名（显示列表透给前端选路径；与 `block-shape.ts` 的 `BlockShape` 对应）。
    ///
    /// @returns 形状名。
    pub(crate) fn outline_name(&self) -> &'static str {
        match self {
            Shape::Hat => super::SHAPE_HAT,
            Shape::BowlerHat => super::SHAPE_BOWLER_HAT,
            Shape::Stack => super::SHAPE_STACK,
            Shape::StackEnd => super::SHAPE_STACK_END,
            Shape::C | Shape::CElse => super::SHAPE_C,
            Shape::CEnd => super::SHAPE_C_END,
            // 开放 C 形的头部只有顶行（底边接竖梁），形状与 C 形头一致。
            Shape::COpen => super::SHAPE_C_HEAD,
            Shape::Reporter => super::SHAPE_REPORTER,
            Shape::Boolean => super::SHAPE_BOOLEAN,
        }
    }

    /// 该形状的积木底部有没有 next 连接点（上游 `block.nextConnection` 非空）。
    ///
    /// 上游 zelos 的底行按 `bottomRow.hasNextConnection` 决定要不要画底部
    /// 凸榫（`core/renderers/zelos/info.ts`）：没有 next 连接点的块底部平齐。
    /// 堆叠块、C 形块、帽块都有 next；上游 `shape_end` 扩展（master
    /// `scratch-blocks/src/blocks/vertical_extensions.ts` 的 `SHAPE_END`：
    /// `setInputsInline(true)` + `setPreviousStatement(true, null)`，**不设
    /// next**）的块没有。
    ///
    /// @returns 有 next 连接点返回 true。
    pub(crate) fn has_next_connection(&self) -> bool {
        matches!(
            self,
            Shape::Stack | Shape::C | Shape::CElse | Shape::Hat | Shape::BowlerHat
        )
    }
}

/// 扩展积木左侧的图标种类（对应 master 的 `blockIconURI`）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BlockIcon {
    /// 音乐扩展的白色音符（scratch3_music）。
    Music,
    /// 画笔扩展的白色画笔（scratch3_pen）。
    Pen,
}

impl BlockIcon {
    /// 图标名：显示列表与前端按它映射 `public/icons/<名>-block.svg`。
    pub(crate) fn as_str(&self) -> &'static str {
        match self {
            BlockIcon::Music => "music",
            BlockIcon::Pen => "pen",
        }
    }
}

/// 一个 opcode 的显示规格。
pub(crate) struct Spec {
    /// 文案；`{}` 依次被槽位替换，槽位文本由 `slots` 决定。
    pub(crate) template: String,
    /// 槽位（输入名）顺序。
    pub(crate) slots: Vec<String>,
    /// 形状。
    pub(crate) shape: Shape,
    /// 类别色。
    pub(crate) color: u32,
    /// 左侧图标；官方只有音乐与画笔扩展的积木带图标。
    pub(crate) icon: Option<BlockIcon>,
}

/// 运动类（官方 `#4C97FF`）。
const MOTION_COLOR: u32 = 0x4C97FFFF;
/// 外观类（官方 `#9966FF`）。
const LOOKS_COLOR: u32 = 0x9966FFFF;
/// 声音类（官方 `#CF63CF`）。
const SOUND_COLOR: u32 = 0xCF63CFFF;
/// 事件类（官方 `#FFBF00`）。
const EVENTS_COLOR: u32 = 0xFFBF00FF;
/// 控制类（官方 `#FFAB19`）。
const CONTROL_COLOR: u32 = 0xFFAB19FF;
/// 侦测类（官方 `#5CB1D6`）。
const SENSING_COLOR: u32 = 0x5CB1D6FF;
/// 运算类（官方 `#59C059`）。
const OPERATORS_COLOR: u32 = 0x59C059FF;
/// 变量类（官方 `#FF8C1A`）。
const VARIABLES_COLOR: u32 = 0xFF8C1AFF;
/// 自制积木类（官方 `#FF6680`）。
const PROCEDURES_COLOR: u32 = 0xFF6680FF;
/// 画笔扩展（官方 `#0FBD8C`）。
const PEN_COLOR: u32 = 0x0FBD8CFF;
/// 音乐扩展（官方同 `#0FBD8C`）。
const MUSIC_COLOR: u32 = 0x0FBD8CFF;

/// 按 opcode 判断积木图标：master 里音乐与画笔扩展的每个积木定义都带
/// `blockIconURI`（含隐藏的 midi 变体），其余积木不带。
pub(crate) fn block_icon(opcode: &str) -> Option<BlockIcon> {
    if opcode.starts_with("music_") {
        return Some(BlockIcon::Music);
    }
    if opcode.starts_with("pen_") {
        return Some(BlockIcon::Pen);
    }
    None
}

/// 全部受支持的 opcode（含旧工程兼容别名）；中英分片一致性测试的遍历源。
///
/// 与 [`spec_of`] 的 match 臂一一对应：新增积木时两边同步加。
#[cfg(test)]
pub(crate) const ALL_OPCODES: &[&str] = &[
    // 事件
    "event_whenflagclicked",
    "event_whenkeypressed",
    "event_whenthisspriteclicked",
    "event_whenbackdropswitchesto",
    "event_whengreaterthan",
    "event_whenbroadcastreceived",
    "event_broadcastreceived",
    // 运动
    "motion_movesteps",
    "motion_turnright",
    "motion_turnleft",
    "motion_goto",
    "motion_gotoxy",
    "motion_glideto",
    "motion_glidesecstoxy",
    "motion_pointindirection",
    "motion_pointtowards",
    "motion_changexby",
    "motion_setx",
    "motion_changeyby",
    "motion_sety",
    "motion_ifonedgebounce",
    "motion_setrotationstyle",
    "motion_xposition",
    "motion_yposition",
    "motion_direction",
    // 外观
    "looks_say",
    "looks_sayforsecs",
    "looks_think",
    "looks_thinkforsecs",
    "looks_switchcostumeto",
    "looks_nextcostume",
    "looks_switchbackdropto",
    "looks_nextbackdrop",
    "looks_changesizeby",
    "looks_setsizeto",
    "looks_changestretchby",
    "looks_setstretchto",
    "looks_changeeffectby",
    "looks_seteffectto",
    "looks_cleargraphiceffects",
    "looks_show",
    "looks_hide",
    "looks_gotofrontback",
    "looks_goforwardbackwardlayers",
    "looks_costumenumbername",
    "looks_backdropnumbername",
    "looks_size",
    // 声音
    "sound_playuntildone",
    "sound_play",
    "sound_stopallsounds",
    "sound_changeeffectby",
    "sound_seteffectto",
    "sound_cleareffects",
    "sound_changevolumeby",
    "sound_setvolumeto",
    "sound_volume",
    // 控制
    "control_wait",
    "control_repeat",
    "control_forever",
    "control_if",
    "control_if_else",
    "control_wait_until",
    "control_repeat_until",
    "control_stop",
    "control_start_as_clone",
    "control_create_clone_of",
    "control_delete_this_clone",
    "control_while",
    "control_for_each",
    "control_all_at_once",
    "control_incr_counter",
    "control_clear_counter",
    "control_get_counter",
    // 侦测
    "sensing_touchingobject",
    "sensing_touchingcolor",
    "sensing_coloristouchingcolor",
    "sensing_distanceto",
    "sensing_askandwait",
    "sensing_answer",
    "sensing_keypressed",
    "sensing_mousedown",
    "sensing_mousex",
    "sensing_mousey",
    "sensing_setdragmode",
    "sensing_loudness",
    "sensing_timer",
    "sensing_resettimer",
    "sensing_of",
    "sensing_current",
    "sensing_dayssince2000",
    "sensing_online",
    "sensing_username",
    // 运算
    "operator_add",
    "operators_add",
    "operator_subtract",
    "operators_subtract",
    "operator_multiply",
    "operators_multiply",
    "operator_divide",
    "operators_divide",
    "operator_random",
    "operator_gt",
    "operators_gt",
    "operator_lt",
    "operators_lt",
    "operator_equals",
    "operators_equals",
    "operator_and",
    "operators_and",
    "operator_or",
    "operators_or",
    "operator_not",
    "operators_not",
    "operator_join",
    "operators_join",
    "operator_letter_of",
    "operators_letter_of",
    "operator_length",
    "operators_length",
    "operator_contains",
    "operators_contains",
    "operator_mod",
    "operators_mod",
    "operator_round",
    "operators_round",
    "operator_mathop",
    "operators_mathop",
    // 变量 / 列表 / 自制积木 / 画笔
    "data_setvariableto",
    "data_changevariableby",
    "data_showvariable",
    "data_hidevariable",
    "data_variable",
    "data_listcontents",
    "data_addtolist",
    "data_deleteoflist",
    "data_deletealloflist",
    "data_insertatlist",
    "data_replaceitemoflist",
    "data_itemoflist",
    "data_itemnumoflist",
    "data_lengthoflist",
    "data_listcontainsitem",
    "data_showlist",
    "data_hidelist",
    "procedures_definition",
    "procedures_call",
    "argument_reporter_string_number",
    "argument_reporter_boolean",
    "pen_clear",
    "pen_stamp",
    "pen_penDown",
    "pen_penUp",
    "pen_setPenColorToColor",
    "pen_setPenSizeTo",
    "pen_changePenSizeBy",
    "pen_setPenShadeToNumber",
    "pen_changePenShadeBy",
    "pen_setPenHueToNumber",
    "pen_changePenHueBy",
    "pen_changePenColorParamBy",
    "pen_setPenColorParamTo",
    // 音乐
    "music_playDrumForBeats",
    "music_midiPlayDrumForBeats",
    "music_restForBeats",
    "music_playNoteForBeats",
    "music_setInstrument",
    "music_midiSetInstrument",
    "music_setTempo",
    "music_changeTempo",
    "music_getTempo",
];

/// 按 opcode 与语言取规格；未知积木回退成「opcode 文本」堆叠块
/// （zh-cn「未知积木」/ en「Unknown block」）。
pub(crate) fn spec_of(opcode: &str, locale: Locale) -> Spec {
    let (template, slots, shape, color) = match opcode {
        // ==================== 事件 ====================
        // 上游 EVENT_WHENFLAGCLICKED "当 %1 被点击"：%1 是 24 × 24 的绿旗图片
        // 字段（master `scratch-blocks/src/blocks/event.ts` 的 `args0`：
        // `field_image` green-flag.svg），故模板里写成图片字段标记。
        "event_whenflagclicked" => (
            "当 {{green-flag}} 被点击",
            &[][..],
            Shape::Hat,
            EVENTS_COLOR,
        ),
        "event_whenkeypressed" => (
            "当按下 {} 键",
            &["KEY_OPTION"][..],
            Shape::Hat,
            EVENTS_COLOR,
        ),
        "event_whenthisspriteclicked" => ("当角色被点击", &[][..], Shape::Hat, EVENTS_COLOR),
        "event_whenbackdropswitchesto" => {
            ("当背景换成 {}", &["BACKDROP"][..], Shape::Hat, EVENTS_COLOR)
        }
        "event_whengreaterthan" => (
            "当 {} > {}",
            &["WHENGREATERTHANMENU", "VALUE"][..],
            Shape::Hat,
            EVENTS_COLOR,
        ),
        "event_whenbroadcastreceived" | "event_broadcastreceived" => (
            "当接收到 {}",
            &["BROADCAST_OPTION"][..],
            Shape::Hat,
            EVENTS_COLOR,
        ),
        // ==================== 运动 ====================
        "motion_movesteps" => ("移动 {} 步", &["STEPS"][..], Shape::Stack, MOTION_COLOR),
        // 上游的方向图标是 24 × 24 的 field_image（master
        // scratch-blocks/src/blocks/motion.ts 的 rotate-right.svg / rotate-left.svg），
        // 没有分隔线字段，故模板里写成图片字段标记。
        "motion_turnright" => (
            "右转 {{rotate-right}} {} 度",
            &["DEGREES"][..],
            Shape::Stack,
            MOTION_COLOR,
        ),
        "motion_turnleft" => (
            "左转 {{rotate-left}} {} 度",
            &["DEGREES"][..],
            Shape::Stack,
            MOTION_COLOR,
        ),
        "motion_goto" => ("移到 {}", &["TO"][..], Shape::Stack, MOTION_COLOR),
        "motion_gotoxy" => (
            "移到 x: {} y: {}",
            &["X", "Y"][..],
            Shape::Stack,
            MOTION_COLOR,
        ),
        "motion_glideto" => (
            "在 {} 秒内滑行到 {}",
            &["SECS", "TO"][..],
            Shape::Stack,
            MOTION_COLOR,
        ),
        "motion_glidesecstoxy" => (
            "在 {} 秒内滑行到 x: {} y: {}",
            &["SECS", "X", "Y"][..],
            Shape::Stack,
            MOTION_COLOR,
        ),
        "motion_pointindirection" => (
            "面向 {} 方向",
            &["DIRECTION"][..],
            Shape::Stack,
            MOTION_COLOR,
        ),
        "motion_pointtowards" => ("面向 {}", &["TOWARDS"][..], Shape::Stack, MOTION_COLOR),
        "motion_changexby" => ("将x坐标增加 {}", &["DX"][..], Shape::Stack, MOTION_COLOR),
        "motion_setx" => ("将x坐标设为 {}", &["X"][..], Shape::Stack, MOTION_COLOR),
        "motion_changeyby" => ("将y坐标增加 {}", &["DY"][..], Shape::Stack, MOTION_COLOR),
        "motion_sety" => ("将y坐标设为 {}", &["Y"][..], Shape::Stack, MOTION_COLOR),
        "motion_ifonedgebounce" => ("碰到边缘就反弹", &[][..], Shape::Stack, MOTION_COLOR),
        "motion_setrotationstyle" => (
            "将旋转方式设为 {}",
            &["STYLE"][..],
            Shape::Stack,
            MOTION_COLOR,
        ),
        "motion_xposition" => ("x 坐标", &[][..], Shape::Reporter, MOTION_COLOR),
        "motion_yposition" => ("y 坐标", &[][..], Shape::Reporter, MOTION_COLOR),
        "motion_direction" => ("方向", &[][..], Shape::Reporter, MOTION_COLOR),
        // ==================== 外观 ====================
        "looks_say" => ("说 {}", &["MESSAGE"][..], Shape::Stack, LOOKS_COLOR),
        "looks_sayforsecs" => (
            "说 {} {} 秒",
            // 官方 sb3 的文本输入名是 TEXT；旧 Tesslo 工程是 MESSAGE，由 slot_input 回退。
            &["TEXT", "SECS"][..],
            Shape::Stack,
            LOOKS_COLOR,
        ),
        "looks_think" => ("思考 {}", &["MESSAGE"][..], Shape::Stack, LOOKS_COLOR),
        "looks_thinkforsecs" => (
            "思考 {} {} 秒",
            &["MESSAGE", "SECS"][..],
            Shape::Stack,
            LOOKS_COLOR,
        ),
        "looks_switchcostumeto" => ("换成 {} 造型", &["COSTUME"][..], Shape::Stack, LOOKS_COLOR),
        "looks_nextcostume" => ("下一个造型", &[][..], Shape::Stack, LOOKS_COLOR),
        "looks_switchbackdropto" => ("换成 {} 背景", &["BACKDROP"][..], Shape::Stack, LOOKS_COLOR),
        "looks_nextbackdrop" => ("下一个背景", &[][..], Shape::Stack, LOOKS_COLOR),
        "looks_changesizeby" => ("将大小增加 {}", &["CHANGE"][..], Shape::Stack, LOOKS_COLOR),
        "looks_setsizeto" => ("将大小设为 {}", &["SIZE"][..], Shape::Stack, LOOKS_COLOR),
        "looks_changestretchby" => ("伸缩 {}", &["CHANGE"][..], Shape::Stack, LOOKS_COLOR),
        "looks_setstretchto" => (
            "设置伸缩为 {} %",
            &["STRETCH"][..],
            Shape::Stack,
            LOOKS_COLOR,
        ),
        "looks_changeeffectby" => (
            "将 {} 特效增加 {}",
            &["EFFECT", "CHANGE"][..],
            Shape::Stack,
            LOOKS_COLOR,
        ),
        "looks_seteffectto" => (
            "将 {} 特效设定为 {}",
            &["EFFECT", "VALUE"][..],
            Shape::Stack,
            LOOKS_COLOR,
        ),
        "looks_cleargraphiceffects" => ("清除图形特效", &[][..], Shape::Stack, LOOKS_COLOR),
        "looks_show" => ("显示", &[][..], Shape::Stack, LOOKS_COLOR),
        "looks_hide" => ("隐藏", &[][..], Shape::Stack, LOOKS_COLOR),
        "looks_gotofrontback" => ("移到最 {}", &["FRONT_BACK"][..], Shape::Stack, LOOKS_COLOR),
        "looks_goforwardbackwardlayers" => (
            "{} {} 层",
            &["FORWARD_BACKWARD", "NUM"][..],
            Shape::Stack,
            LOOKS_COLOR,
        ),
        "looks_costumenumbername" => (
            "造型 {}",
            &["NUMBER_NAME"][..],
            Shape::Reporter,
            LOOKS_COLOR,
        ),
        "looks_backdropnumbername" => (
            "背景 {}",
            &["NUMBER_NAME"][..],
            Shape::Reporter,
            LOOKS_COLOR,
        ),
        "looks_size" => ("大小", &[][..], Shape::Reporter, LOOKS_COLOR),
        // ==================== 声音 ====================
        "sound_playuntildone" => (
            "播放声音 {} 等待播完",
            &["SOUND_MENU"][..],
            Shape::Stack,
            SOUND_COLOR,
        ),
        "sound_play" => (
            "播放声音 {}",
            &["SOUND_MENU"][..],
            Shape::Stack,
            SOUND_COLOR,
        ),
        "sound_stopallsounds" => ("停止所有声音", &[][..], Shape::Stack, SOUND_COLOR),
        "sound_changeeffectby" => (
            "将 {} 音效增加 {}",
            &["EFFECT", "CHANGE"][..],
            Shape::Stack,
            SOUND_COLOR,
        ),
        "sound_seteffectto" => (
            "将 {} 音效设为 {}",
            &["EFFECT", "VALUE"][..],
            Shape::Stack,
            SOUND_COLOR,
        ),
        "sound_cleareffects" => ("清除音效", &[][..], Shape::Stack, SOUND_COLOR),
        "sound_changevolumeby" => ("将音量增加 {}", &["VOLUME"][..], Shape::Stack, SOUND_COLOR),
        "sound_setvolumeto" => ("将音量设为 {}%", &["VOLUME"][..], Shape::Stack, SOUND_COLOR),
        "sound_volume" => ("音量", &[][..], Shape::Reporter, SOUND_COLOR),
        // ==================== 控制 ====================
        "control_wait" => ("等待 {} 秒", &["DURATION"][..], Shape::Stack, CONTROL_COLOR),
        "control_repeat" => ("重复执行 {} 次", &["TIMES"][..], Shape::C, CONTROL_COLOR),
        // 上游 master `control.ts` 的 `control_forever` 用 `shape_end` 扩展
        // （有全宽底栏、没有 next 连接点 ⇒ 底部无凸榫），但仍带 `SUBSTACK`
        // statement 输入与尾部 `repeat.svg` 图片字段（底行内右对齐）。
        "control_forever" => ("重复执行", &[][..], Shape::CEnd, CONTROL_COLOR),
        "control_if" => ("如果 {} 那么", &["CONDITION"][..], Shape::C, CONTROL_COLOR),
        "control_if_else" => (
            "如果 {} 那么",
            &["CONDITION"][..],
            Shape::CElse,
            CONTROL_COLOR,
        ),
        "control_wait_until" => ("等待 {}", &["CONDITION"][..], Shape::Stack, CONTROL_COLOR),
        "control_repeat_until" => (
            "重复执行直到 {}",
            &["CONDITION"][..],
            Shape::C,
            CONTROL_COLOR,
        ),
        // 上游 master `control.ts` 的 `control_stop` 默认**没有** next 连接点
        // （`setPreviousStatement(true)`，没有 `setNextStatement`）；只有下拉
        // 选中「other scripts in sprite」时才有。该切换按实例判定，见
        // `spec_of_block`。
        "control_stop" => (
            "停止 {}",
            &["STOP_OPTION"][..],
            Shape::StackEnd,
            CONTROL_COLOR,
        ),
        "control_start_as_clone" => ("当作为克隆体启动时", &[][..], Shape::Hat, CONTROL_COLOR),
        "control_create_clone_of" => (
            "克隆 {}",
            &["CLONE_OPTION"][..],
            Shape::Stack,
            CONTROL_COLOR,
        ),
        // 上游 master `control.ts` 的 `control_delete_this_clone` 用
        // `shape_end` 扩展（只有上一个连接点、没有 next）⇒ 底部无凸榫。
        "control_delete_this_clone" => ("删除此克隆体", &[][..], Shape::StackEnd, CONTROL_COLOR),
        // 旧工程/兼容 opcode，保留原有文案。
        "control_while" => ("重复执行直到不成立", &[][..], Shape::C, CONTROL_COLOR),
        "control_for_each" => (
            "对 {} 重复 {} 次",
            &["VARIABLE", "VALUE"][..],
            Shape::C,
            CONTROL_COLOR,
        ),
        "control_all_at_once" => ("运行一次", &[][..], Shape::C, CONTROL_COLOR),
        "control_incr_counter" => ("计数器加一", &[][..], Shape::Stack, CONTROL_COLOR),
        "control_clear_counter" => ("清零计数器", &[][..], Shape::Stack, CONTROL_COLOR),
        "control_get_counter" => ("计数器", &[][..], Shape::Reporter, CONTROL_COLOR),
        // ==================== 侦测 ====================
        "sensing_touchingobject" => (
            "碰到 {} ?",
            &["TOUCHINGOBJECTMENU"][..],
            Shape::Boolean,
            SENSING_COLOR,
        ),
        "sensing_touchingcolor" => (
            "碰到颜色 {} ?",
            &["COLOR"][..],
            Shape::Boolean,
            SENSING_COLOR,
        ),
        "sensing_coloristouchingcolor" => (
            "颜色 {} 碰到 {} ?",
            &["COLOR", "COLOR2"][..],
            Shape::Boolean,
            SENSING_COLOR,
        ),
        "sensing_distanceto" => (
            "到 {} 的距离",
            &["DISTANCETOMENU"][..],
            Shape::Reporter,
            SENSING_COLOR,
        ),
        "sensing_askandwait" => (
            "询问 {} 并等待",
            &["QUESTION"][..],
            Shape::Stack,
            SENSING_COLOR,
        ),
        "sensing_answer" => ("回答", &[][..], Shape::Reporter, SENSING_COLOR),
        "sensing_keypressed" => (
            "按下 {} 键?",
            &["KEY_OPTION"][..],
            Shape::Boolean,
            SENSING_COLOR,
        ),
        "sensing_mousedown" => ("按下鼠标?", &[][..], Shape::Boolean, SENSING_COLOR),
        "sensing_mousex" => ("鼠标的x坐标", &[][..], Shape::Reporter, SENSING_COLOR),
        "sensing_mousey" => ("鼠标的y坐标", &[][..], Shape::Reporter, SENSING_COLOR),
        "sensing_setdragmode" => (
            "将拖动模式设为 {}",
            &["DRAG_MODE"][..],
            Shape::Stack,
            SENSING_COLOR,
        ),
        "sensing_loudness" => ("响度", &[][..], Shape::Reporter, SENSING_COLOR),
        "sensing_timer" => ("计时器", &[][..], Shape::Reporter, SENSING_COLOR),
        "sensing_resettimer" => ("计时器归零", &[][..], Shape::Stack, SENSING_COLOR),
        // SENSING_OF "%2 的 %1"：上游的消息是「%2 的 %1」，%2 = OBJECT（值输入）、
        // %1 = PROPERTY（下拉字段）。上游 `interpolate()` 按**消息顺序**建输入表：
        // 字段先攒着，撞上下一个输入才挂上去，消息末尾若不是输入再补一个哑输入。
        // 于是 inputList = [值输入(OBJECT), 哑输入(的 + PROPERTY)]，命中
        // `getInputsInline()` 的第二条规则（值输入后跟哑输入 ⇒ 内联）⇒ **一行**。
        "sensing_of" => (
            "{} 的 {}",
            &["OBJECT", "PROPERTY"][..],
            Shape::Reporter,
            SENSING_COLOR,
        ),
        "sensing_current" => (
            "当前时间的 {}",
            &["CURRENTMENU"][..],
            Shape::Reporter,
            SENSING_COLOR,
        ),
        "sensing_dayssince2000" => ("2000年至今的天数", &[][..], Shape::Reporter, SENSING_COLOR),
        "sensing_online" => ("online?", &[][..], Shape::Reporter, SENSING_COLOR),
        "sensing_username" => ("用户名", &[][..], Shape::Reporter, SENSING_COLOR),
        // ==================== 运算 ====================
        "operator_add" | "operators_add" => (
            "{} + {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_subtract" | "operators_subtract" => (
            "{} - {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_multiply" | "operators_multiply" => (
            "{} * {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_divide" | "operators_divide" => (
            "{} / {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_random" => (
            "在 {} 和 {} 之间取随机数",
            &["FROM", "TO"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_gt" | "operators_gt" => (
            "{} > {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Boolean,
            OPERATORS_COLOR,
        ),
        "operator_lt" | "operators_lt" => (
            "{} < {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Boolean,
            OPERATORS_COLOR,
        ),
        "operator_equals" | "operators_equals" => (
            "{} = {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Boolean,
            OPERATORS_COLOR,
        ),
        "operator_and" | "operators_and" => (
            "{} 与 {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Boolean,
            OPERATORS_COLOR,
        ),
        "operator_or" | "operators_or" => (
            "{} 或 {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Boolean,
            OPERATORS_COLOR,
        ),
        "operator_not" | "operators_not" => (
            "{} 不成立",
            &["OPERAND"][..],
            Shape::Boolean,
            OPERATORS_COLOR,
        ),
        "operator_join" | "operators_join" => (
            "连接 {} 和 {}",
            &["STRING1", "STRING2"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_letter_of" | "operators_letter_of" => (
            "{} 的第 {} 个字符",
            &["STRING", "LETTER"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_length" | "operators_length" => (
            "{} 的字符数",
            &["STRING"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_contains" | "operators_contains" => (
            "{} 包含 {} ?",
            &["STRING1", "STRING2"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_mod" | "operators_mod" => (
            "{} 除以 {} 的余数",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_round" | "operators_round" => (
            "四舍五入 {}",
            &["NUM"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        "operator_mathop" | "operators_mathop" => (
            "{} {}",
            &["OPERATOR", "NUM"][..],
            Shape::Reporter,
            OPERATORS_COLOR,
        ),
        // ==================== 变量 / 列表 / 自制积木 / 画笔 ====================
        "data_setvariableto" => (
            "将 {} 设为 {}",
            &["VARIABLE", "VALUE"][..],
            Shape::Stack,
            VARIABLES_COLOR,
        ),
        "data_changevariableby" => (
            "将 {} 增加 {}",
            &["VARIABLE", "VALUE"][..],
            Shape::Stack,
            VARIABLES_COLOR,
        ),
        "data_showvariable" => (
            "显示变量 {}",
            &["VARIABLE"][..],
            Shape::Stack,
            VARIABLES_COLOR,
        ),
        "data_hidevariable" => (
            "隐藏变量 {}",
            &["VARIABLE"][..],
            Shape::Stack,
            VARIABLES_COLOR,
        ),
        "data_variable" => ("{}", &["VARIABLE"][..], Shape::Reporter, VARIABLES_COLOR),
        "data_listcontents" => ("{}", &["LIST"][..], Shape::Reporter, VARIABLES_COLOR),
        "data_addtolist" => (
            "将 {} 加入 {}",
            &["ITEM", "LIST"][..],
            Shape::Stack,
            VARIABLES_COLOR,
        ),
        "data_deleteoflist" => (
            "删除 {} 的第 {} 项",
            &["LIST", "INDEX"][..],
            Shape::Stack,
            VARIABLES_COLOR,
        ),
        "data_deletealloflist" => (
            "删除 {} 的全部项目",
            &["LIST"][..],
            Shape::Stack,
            VARIABLES_COLOR,
        ),
        "data_insertatlist" => (
            "在 {} 的第 {} 项前插入 {}",
            &["LIST", "INDEX", "ITEM"][..],
            Shape::Stack,
            VARIABLES_COLOR,
        ),
        "data_replaceitemoflist" => (
            "将 {} 的第 {} 项替换为 {}",
            &["LIST", "INDEX", "ITEM"][..],
            Shape::Stack,
            VARIABLES_COLOR,
        ),
        // DATA_ITEMOFLIST "%2 的第 %1 项"：%2 = LIST（变量字段）、%1 = INDEX（值输入）。
        // 上游 `interpolate()` 的 inputList = [值输入(INDEX + LIST + 的第), 哑输入(项)]，
        // 命中 `getInputsInline()` 第二条规则 ⇒ **一行**。
        "data_itemoflist" => (
            "{} 的第 {} 项",
            &["LIST", "INDEX"][..],
            Shape::Reporter,
            VARIABLES_COLOR,
        ),
        // DATA_ITEMNUMOFLIST "%2 中第一个 %1 的编号"：%2 = LIST（变量字段）、
        // %1 = ITEM（值输入）。inputList = [值输入(ITEM + LIST + 中第一个), 哑输入(的编号)]，
        // 同样命中 `getInputsInline()` 第二条规则 ⇒ **一行**。
        "data_itemnumoflist" => (
            "{} 中第一个 {} 的编号",
            &["LIST", "ITEM"][..],
            Shape::Reporter,
            VARIABLES_COLOR,
        ),
        "data_lengthoflist" => (
            "{} 的项目数",
            &["LIST"][..],
            Shape::Reporter,
            VARIABLES_COLOR,
        ),
        "data_listcontainsitem" => (
            "{} 包含 {} ?",
            &["LIST", "ITEM"][..],
            Shape::Boolean,
            VARIABLES_COLOR,
        ),
        "data_showlist" => ("显示列表 {}", &["LIST"][..], Shape::Stack, VARIABLES_COLOR),
        "data_hidelist" => ("隐藏列表 {}", &["LIST"][..], Shape::Stack, VARIABLES_COLOR),
        "procedures_definition" => (
            "定义 {}",
            &["custom_block"][..],
            Shape::BowlerHat,
            PROCEDURES_COLOR,
        ),
        "procedures_call" => ("调用自定义积木", &[][..], Shape::Stack, PROCEDURES_COLOR),
        "argument_reporter_string_number" => {
            ("{}", &["VALUE"][..], Shape::Reporter, PROCEDURES_COLOR)
        }
        "argument_reporter_boolean" => ("{}", &["VALUE"][..], Shape::Boolean, PROCEDURES_COLOR),
        "pen_clear" => ("全部擦除", &[][..], Shape::Stack, PEN_COLOR),
        "pen_stamp" => ("图章", &[][..], Shape::Stack, PEN_COLOR),
        "pen_penDown" => ("落笔", &[][..], Shape::Stack, PEN_COLOR),
        "pen_penUp" => ("抬笔", &[][..], Shape::Stack, PEN_COLOR),
        "pen_setPenColorToColor" => ("将笔的颜色设为 {}", &["COLOR"][..], Shape::Stack, PEN_COLOR),
        "pen_setPenSizeTo" => ("将笔的粗细设为 {}", &["SIZE"][..], Shape::Stack, PEN_COLOR),
        "pen_changePenSizeBy" => ("将笔的粗细增加 {}", &["SIZE"][..], Shape::Stack, PEN_COLOR),
        "pen_setPenShadeToNumber" => ("将笔的亮度设为 {}", &["SHADE"][..], Shape::Stack, PEN_COLOR),
        "pen_changePenShadeBy" => ("将笔的亮度增加 {}", &["SHADE"][..], Shape::Stack, PEN_COLOR),
        "pen_setPenHueToNumber" => ("将笔的颜色设为 {}", &["HUE"][..], Shape::Stack, PEN_COLOR),
        "pen_changePenHueBy" => ("将笔的颜色增加 {}", &["HUE"][..], Shape::Stack, PEN_COLOR),
        "pen_changePenColorParamBy" => (
            "将笔的 {} 增加 {}",
            &["COLOR_PARAM", "VALUE"][..],
            Shape::Stack,
            PEN_COLOR,
        ),
        "pen_setPenColorParamTo" => (
            "将笔的 {} 设为 {}",
            &["COLOR_PARAM", "VALUE"][..],
            Shape::Stack,
            PEN_COLOR,
        ),
        // ==================== 音乐 ====================
        // 文案取自 scratch-l10n zh-cn；两个 midi 变体在官方调色板里隐藏，
        // 但导入旧工程要显示，同样给规格。
        "music_playDrumForBeats" | "music_midiPlayDrumForBeats" => (
            "击打 {} {} 拍",
            &["DRUM", "BEATS"][..],
            Shape::Stack,
            MUSIC_COLOR,
        ),
        "music_restForBeats" => ("休止 {} 拍", &["BEATS"][..], Shape::Stack, MUSIC_COLOR),
        "music_playNoteForBeats" => (
            "演奏音符 {} {} 拍",
            &["NOTE", "BEATS"][..],
            Shape::Stack,
            MUSIC_COLOR,
        ),
        "music_setInstrument" | "music_midiSetInstrument" => (
            "将乐器设为 {}",
            &["INSTRUMENT"][..],
            Shape::Stack,
            MUSIC_COLOR,
        ),
        "music_setTempo" => (
            "将演奏速度设定为 {}",
            &["TEMPO"][..],
            Shape::Stack,
            MUSIC_COLOR,
        ),
        "music_changeTempo" => (
            "将演奏速度增加 {}",
            &["TEMPO"][..],
            Shape::Stack,
            MUSIC_COLOR,
        ),
        "music_getTempo" => ("演奏速度", &[][..], Shape::Reporter, MUSIC_COLOR),
        _ => ("未知积木", &[][..], Shape::Stack, 0x7F8C9BFF),
    };
    let mut spec = Spec {
        template: template.to_string(),
        slots: slots.iter().map(|slot| (*slot).to_string()).collect(),
        shape,
        color,
        icon: block_icon(opcode),
    };
    if locale == Locale::En {
        // 英文文案表未覆盖的 opcode（未知积木）统一回退，槽位数与 zh-cn 一致（0）。
        let (template, slots) = en_spec(opcode).unwrap_or(("Unknown block", &[][..]));
        spec.template = template.to_string();
        spec.slots = slots.iter().map(|slot| (*slot).to_string()).collect();
    }
    spec
}

/// C 形块尾部的图片字段（上游 `args2` 的 `field_image`）。
///
/// 上游 master `scratch-blocks/src/blocks/control.ts` 的 `control_forever` /
/// `control_repeat` / `control_repeat_until` / `control_while` 四个块都带
/// `args2`：24 × 24 的 `repeat.svg`（`alt: '*'` + `flip_rtl: true` +
/// `lastDummyAlign2: 'RIGHT'`）。它在自己的 `message2` 里 ⇒ 按上游
/// `interpolate()` 的字段挂载规则落到尾部的哑输入上，而哑输入排在 statement
/// 输入之后 ⇒ 图标落在**底栏内的一条哑输入行**（行顶 = 腔底沿 + 4、行高 24），
/// 右对齐。
///
/// 图标只在底栏内占位 ⇒ 有无尾部图片，C 形块的元素高都一样（顶臂 48 + 内腔 +
/// 底栏 32），底栏厚度也不变。
///
/// @param opcode - 积木 opcode。
/// @returns 图片字段 id；该块没有尾部图片时返回 None。
pub(crate) fn c_block_tail_image(opcode: &str) -> Option<&'static str> {
    match opcode {
        "control_forever" | "control_repeat" | "control_repeat_until" | "control_while" => {
            Some("repeat")
        }
        _ => None,
    }
}

/// 按积木实例取规格：自定义积木的调用/定义需要从 mutation 生成文案与槽位，
/// 其余积木沿用静态规格。
///
/// @param block - 解析后的积木。
/// @param locale - 显示语言（只影响「定义」一词；调用文案是用户数据）。
/// @returns 显示规格。
pub(crate) fn spec_of_block(block: &ParsedBlock, locale: Locale) -> Spec {
    let mut spec = spec_of(&block.opcode, locale);
    if let Some(mutation) = &block.mutation {
        match block.opcode.as_str() {
            "procedures_call" => {
                let (template, slots) =
                    procedure_template(&mutation.proccode, &mutation.argument_ids);
                spec.template = template;
                spec.slots = slots;
            }
            "procedures_definition" => {
                spec.template = match locale {
                    Locale::ZhCn => "定义 {}".to_string(),
                    Locale::En => "define {}".to_string(),
                };
                spec.slots = vec!["custom_block".to_string()];
            }
            _ => {}
        }
    }
    // `control_stop` 的 next 连接点由下拉值决定（上游 master `control.ts` 的
    // `FieldDropdown` validator 回调里 `sourceBlock.setNextStatement(option ===
    // OTHER_SCRIPTS)`），故按实例覆写形状：有 next 时是普通堆叠块，
    // 否则是无凸榫的「结束块」。
    if block.opcode == "control_stop" && stop_option_has_next(block) {
        spec.shape = Shape::Stack;
    }
    spec
}

/// `control_stop` 下拉里「让积木保留 next 连接点」的那一项（上游 master
/// `control.ts` 的 `OTHER_SCRIPTS` 常量）。
const STOP_OPTION_OTHER_SCRIPTS: &str = "other scripts in sprite";

/// `control_stop` 当前有没有 next 连接点。
///
/// 上游 master `scratch-blocks/src/blocks/control.ts` 的 `control_stop` 用
/// `FieldDropdown`，其 validator 回调里 `sourceBlock.setNextStatement(option ===
/// OTHER_SCRIPTS)`，其中 `OTHER_SCRIPTS` = `'other scripts in sprite'`。也就是
/// 说：只有选这一项时积木才有 next 连接点（底部带凸榫）；选「all」或
/// 「this script」时没有。
///
/// 本仓工程 JSON 的 `STOP_OPTION` 存的正是上游原始值（中文显示由
/// `field_label` 映射），故直接比原始值，不硬编码中文文案。
///
/// @param block - 积木。
/// @returns 有 next 连接点返回 true。
fn stop_option_has_next(block: &ParsedBlock) -> bool {
    block
        .fields
        .get("STOP_OPTION")
        .map(|value| value == STOP_OPTION_OTHER_SCRIPTS)
        .unwrap_or(false)
}

/// 把过程码转成显示文案与槽位：`%s` / `%b` 依次换成 `{}`，
/// 槽位名用 argument ids，布局据此读取调用方的实参。
///
/// @param proccode - 过程码。
/// @param argument_ids - 参数 ID 列表。
/// @returns 文案与槽位名。
pub(crate) fn procedure_template(proccode: &str, argument_ids: &[String]) -> (String, Vec<String>) {
    let mut template = String::new();
    let mut slots = Vec::new();
    let mut rest = proccode;
    while let Some(position) = rest.find('%') {
        template.push_str(&rest[..position]);
        let tail = &rest[position..];
        let placeholder = if tail.starts_with("%s") || tail.starts_with("%b") {
            Some(&tail[2..])
        } else {
            None
        };
        match placeholder {
            Some(after) => {
                template.push_str("{}");
                let index = slots.len();
                slots.push(
                    argument_ids
                        .get(index)
                        .cloned()
                        .unwrap_or_else(|| format!("ARGUMENT{index}")),
                );
                rest = after;
            }
            None => {
                template.push('%');
                rest = &tail[1..];
            }
        }
    }
    template.push_str(rest);
    (template, slots)
}
