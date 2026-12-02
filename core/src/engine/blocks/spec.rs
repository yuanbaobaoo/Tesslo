//! 积木显示规格：形状、槽位顺序与类别色。

/// 积木形状。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Shape {
    /// 帽子块（圆顶）。
    Hat,
    /// 普通堆叠块。
    Stack,
    /// C 形块（带 SUBSTACK，有全宽底栏 + 底部凸起）。
    C,
    /// 开放 C 形块（只有 SUBSTACK、没有 next：如 `control_forever`。
    /// 左竖梁延伸到循环体底部圆角收尾，无底栏、无底部凸起）。
    COpen,
    /// 报告器（只作为槽位内文本显示）。
    Reporter,
}

/// 一个 opcode 的显示规格。
pub(crate) struct Spec {
    /// 文案；`{}` 依次被槽位替换，槽位文本由 `slots` 决定。
    pub(crate) template: &'static str,
    /// 槽位（输入名）顺序。
    pub(crate) slots: &'static [&'static str],
    /// 形状。
    pub(crate) shape: Shape,
    /// 类别色。
    pub(crate) color: u32,
}

/// 按 opcode 取规格；未知积木回退成"opcode 文本"堆叠块。
pub(crate) fn spec_of(opcode: &str) -> Spec {
    let (template, slots, shape, color) = match opcode {
        "event_whenflagclicked" => ("当 ⚑ 被点击", &[][..], Shape::Hat, 0xFFBF00FF),
        "event_whenkeypressed" => ("当按下 {} 键", &["KEY_OPTION"][..], Shape::Hat, 0xFFBF00FF),
        "event_whenthisspriteclicked" => ("当角色被点击", &[][..], Shape::Hat, 0xFFBF00FF),
        "event_broadcastreceived" | "event_whenbroadcastreceived" => (
            "当接收到 {}",
            &["BROADCAST_OPTION"][..],
            Shape::Hat,
            0xFFBF00FF,
        ),
        "motion_movesteps" => ("移动 {} 步", &["STEPS"][..], Shape::Stack, 0x4C97FFFF),
        "motion_turnright" => ("右转 {} 度", &["DEGREES"][..], Shape::Stack, 0x4C97FFFF),
        "motion_turnleft" => ("左转 {} 度", &["DEGREES"][..], Shape::Stack, 0x4C97FFFF),
        "motion_gotoxy" => (
            "移到 x: {} y: {}",
            &["X", "Y"][..],
            Shape::Stack,
            0x4C97FFFF,
        ),
        "motion_pointindirection" => ("面向 {} 方向", &["DIRECTION"][..], Shape::Stack, 0x4C97FFFF),
        "motion_ifonedgebounce" => ("碰到边缘就反弹", &[][..], Shape::Stack, 0x4C97FFFF),
        "motion_xposition" => ("x 坐标", &[][..], Shape::Reporter, 0x4C97FFFF),
        "motion_yposition" => ("y 坐标", &[][..], Shape::Reporter, 0x4C97FFFF),
        "looks_say" => ("说 {}", &["MESSAGE"][..], Shape::Stack, 0x9966FFFF),
        "looks_sayforsecs" => (
            "说 {} {} 秒",
            // 官方 sb3 的文本输入名是 TEXT；旧 Tesslo 工程是 MESSAGE，由 slot_input 回退。
            &["TEXT", "SECS"][..],
            Shape::Stack,
            0x9966FFFF,
        ),
        "looks_nextcostume" => ("下一个造型", &[][..], Shape::Stack, 0x9966FFFF),
        "looks_show" => ("显示", &[][..], Shape::Stack, 0x9966FFFF),
        "looks_hide" => ("隐藏", &[][..], Shape::Stack, 0x9966FFFF),
        "sound_playuntildone" => (
            "播放声音 {} 等待播完",
            &["SOUND_MENU"][..],
            Shape::Stack,
            0xCF63CFFF,
        ),
        "sound_play" => ("播放声音 {}", &["SOUND_MENU"][..], Shape::Stack, 0xCF63CFFF),
        "control_wait" => ("等待 {} 秒", &["DURATION"][..], Shape::Stack, 0xFFAB19FF),
        "control_forever" => ("重复执行", &[][..], Shape::COpen, 0xFFAB19FF),
        "control_repeat" => ("重复执行 {} 次", &["TIMES"][..], Shape::C, 0xFFAB19FF),
        "control_repeat_until" => ("重复执行直到 {}", &["CONDITION"][..], Shape::C, 0xFFAB19FF),
        "control_if" => ("如果 {} 那么", &["CONDITION"][..], Shape::C, 0xFFAB19FF),
        "control_if_else" => ("如果 {} 那么", &["CONDITION"][..], Shape::C, 0xFFAB19FF),
        "control_wait_until" => ("等待直到 {}", &["CONDITION"][..], Shape::Stack, 0xFFAB19FF),
        "control_stop" => ("停止 {}", &["STOP_OPTION"][..], Shape::Stack, 0xFFAB19FF),
        "control_while" => ("重复执行直到不成立", &[][..], Shape::C, 0xFFAB19FF),
        "control_for_each" => (
            "对 {} 重复 {} 次",
            &["VARIABLE", "VALUE"][..],
            Shape::C,
            0xFFAB19FF,
        ),
        "control_all_at_once" => ("运行一次", &[][..], Shape::C, 0xFFAB19FF),
        "control_incr_counter" => ("计数器加一", &[][..], Shape::Stack, 0xFFAB19FF),
        "control_clear_counter" => ("清零计数器", &[][..], Shape::Stack, 0xFFAB19FF),
        "control_get_counter" => ("计数器", &[][..], Shape::Reporter, 0xFFAB19FF),
        "data_setvariableto" => (
            "将 {} 设为 {}",
            &["VARIABLE", "VALUE"][..],
            Shape::Stack,
            0xFF8C1AFF,
        ),
        "data_changevariableby" => (
            "将 {} 增加 {}",
            &["VARIABLE", "VALUE"][..],
            Shape::Stack,
            0xFF8C1AFF,
        ),
        "data_showvariable" => ("显示变量 {}", &["VARIABLE"][..], Shape::Stack, 0xFF8C1AFF),
        "data_hidevariable" => ("隐藏变量 {}", &["VARIABLE"][..], Shape::Stack, 0xFF8C1AFF),
        "data_variable" => ("{}", &["VARIABLE"][..], Shape::Reporter, 0xFF8C1AFF),
        "operator_add" => (
            "{} + {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_subtract" => (
            "{} - {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_multiply" => (
            "{} * {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_divide" => (
            "{} / {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_gt" => (
            "{} > {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_lt" => (
            "{} < {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_equals" => (
            "{} = {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_random" => (
            "随机数 {} 到 {}",
            &["FROM", "TO"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_join" => (
            "连接 {} {}",
            &["STRING1", "STRING2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "sensing_timer" => ("计时器", &[][..], Shape::Reporter, 0x5CB1D6FF),
        "sensing_answer" => ("回答", &[][..], Shape::Reporter, 0x5CB1D6FF),
        "sensing_askandwait" => (
            "询问 {} 并等待",
            &["QUESTION"][..],
            Shape::Stack,
            0x5CB1D6FF,
        ),
        "sensing_mousex" => ("鼠标的 x 坐标", &[][..], Shape::Reporter, 0x5CB1D6FF),
        "procedures_call" => ("调用自定义积木", &[][..], Shape::Stack, 0xFF6680FF),
        "pen_clear" => ("全部擦除", &[][..], Shape::Stack, 0x0FBD8CFF),
        "pen_penDown" => ("落笔", &[][..], Shape::Stack, 0x0FBD8CFF),
        "pen_penUp" => ("抬笔", &[][..], Shape::Stack, 0x0FBD8CFF),
        "pen_setPenColorToColor" => (
            "将笔的颜色设为 {}",
            &["COLOR"][..],
            Shape::Stack,
            0x0FBD8CFF,
        ),
        "pen_setPenSizeTo" => ("将笔的粗细设为 {}", &["SIZE"][..], Shape::Stack, 0x0FBD8CFF),
        "pen_changePenSizeBy" => ("将笔的粗细增加 {}", &["SIZE"][..], Shape::Stack, 0x0FBD8CFF),
        "pen_changePenColorParamBy" => (
            "将笔的 {} 增加 {}",
            &["COLOR_PARAM", "VALUE"][..],
            Shape::Stack,
            0x0FBD8CFF,
        ),
        "pen_setPenColorParamTo" => (
            "将笔的 {} 设为 {}",
            &["COLOR_PARAM", "VALUE"][..],
            Shape::Stack,
            0x0FBD8CFF,
        ),
        _ => ("未知积木", &[][..], Shape::Stack, 0x7F8C9BFF),
    };
    Spec {
        template,
        slots,
        shape,
        color,
    }
}
