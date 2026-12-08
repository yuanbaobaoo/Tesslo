//! 英文积木文案表：opcode →（模板分片，槽位顺序）。
//!
//! 文案来源：master `scratch-blocks/msg/json/en.json`（`{}` 依次对应官方
//! ICU 的 `%1/%2…`，槽位名按 scratch-vm 积木定义的实参顺序）与 music/pen
//! 扩展 index.js 的 `formatMessage` 默认文案。个别积木英文显示顺序与
//! zh-cn 不同（官方 ICU 序），如 `data_deleteoflist`（en 是 INDEX 在前），
//! 这里按英文显示序给出槽位，槽名集合与 zh-cn 一致，由单测强制。
//!
//! master 未收录的积木（自制兼容 opcode 与兜底）给忠实英译，见模块内注释。

/// 按 opcode 取英文模板与槽位；表外（未知积木）返回 `None`。
pub(crate) fn en_spec(opcode: &str) -> Option<(&'static str, &'static [&'static str])> {
    match opcode {
        // ==================== 事件 ====================
        // EVENT_WHENFLAGCLICKED "when %1 clicked"：%1 是 24 × 24 的绿旗图片
        // 字段（上游 `field_image`），故模板里写成图片字段标记。
        "event_whenflagclicked" => Some(("when {{green-flag}} clicked", &[])),
        "event_whenkeypressed" => Some(("when {} key pressed", &["KEY_OPTION"])),
        "event_whenthisspriteclicked" => Some(("when this sprite clicked", &[])),
        "event_whenbackdropswitchesto" => Some(("when backdrop switches to {}", &["BACKDROP"])),
        "event_whengreaterthan" => Some(("when {} > {}", &["WHENGREATERTHANMENU", "VALUE"])),
        "event_whenbroadcastreceived" | "event_broadcastreceived" => {
            Some(("when I receive {}", &["BROADCAST_OPTION"]))
        }
        // ==================== 运动 ====================
        "motion_movesteps" => Some(("move {} steps", &["STEPS"])),
        // MOTION_TURNRIGHT "turn %1 %2 degrees"：%1 是 24 × 24 的方向图标
        // （上游 field_image），故模板里写成图片字段标记。
        "motion_turnright" => Some(("turn {{rotate-right}} {} degrees", &["DEGREES"])),
        "motion_turnleft" => Some(("turn {{rotate-left}} {} degrees", &["DEGREES"])),
        "motion_goto" => Some(("go to {}", &["TO"])),
        "motion_gotoxy" => Some(("go to x: {} y: {}", &["X", "Y"])),
        "motion_glideto" => Some(("glide {} secs to {}", &["SECS", "TO"])),
        "motion_glidesecstoxy" => Some(("glide {} secs to x: {} y: {}", &["SECS", "X", "Y"])),
        "motion_pointindirection" => Some(("point in direction {}", &["DIRECTION"])),
        "motion_pointtowards" => Some(("point towards {}", &["TOWARDS"])),
        "motion_changexby" => Some(("change x by {}", &["DX"])),
        "motion_setx" => Some(("set x to {}", &["X"])),
        "motion_changeyby" => Some(("change y by {}", &["DY"])),
        "motion_sety" => Some(("set y to {}", &["Y"])),
        "motion_ifonedgebounce" => Some(("if on edge, bounce", &[])),
        "motion_setrotationstyle" => Some(("set rotation style {}", &["STYLE"])),
        "motion_xposition" => Some(("x position", &[])),
        "motion_yposition" => Some(("y position", &[])),
        "motion_direction" => Some(("direction", &[])),
        // ==================== 外观 ====================
        "looks_say" => Some(("say {}", &["MESSAGE"])),
        // 官方 sb3 文本输入名是 TEXT；槽名集合与 zh-cn 一致（由兼容回退兜住旧工程）。
        "looks_sayforsecs" => Some(("say {} for {} seconds", &["TEXT", "SECS"])),
        "looks_think" => Some(("think {}", &["MESSAGE"])),
        "looks_thinkforsecs" => Some(("think {} for {} seconds", &["MESSAGE", "SECS"])),
        "looks_switchcostumeto" => Some(("switch costume to {}", &["COSTUME"])),
        "looks_nextcostume" => Some(("next costume", &[])),
        "looks_switchbackdropto" => Some(("switch backdrop to {}", &["BACKDROP"])),
        "looks_nextbackdrop" => Some(("next backdrop", &[])),
        "looks_changesizeby" => Some(("change size by {}", &["CHANGE"])),
        "looks_setsizeto" => Some(("set size to {} %", &["SIZE"])),
        "looks_changestretchby" => Some(("change stretch by {}", &["CHANGE"])),
        "looks_setstretchto" => Some(("set stretch to {} %", &["STRETCH"])),
        "looks_changeeffectby" => Some(("change {} effect by {}", &["EFFECT", "CHANGE"])),
        "looks_seteffectto" => Some(("set {} effect to {}", &["EFFECT", "VALUE"])),
        "looks_cleargraphiceffects" => Some(("clear graphic effects", &[])),
        "looks_show" => Some(("show", &[])),
        "looks_hide" => Some(("hide", &[])),
        "looks_gotofrontback" => Some(("go to {} layer", &["FRONT_BACK"])),
        "looks_goforwardbackwardlayers" => Some(("go {} {} layers", &["FORWARD_BACKWARD", "NUM"])),
        "looks_costumenumbername" => Some(("costume {}", &["NUMBER_NAME"])),
        "looks_backdropnumbername" => Some(("backdrop {}", &["NUMBER_NAME"])),
        "looks_size" => Some(("size", &[])),
        // ==================== 声音 ====================
        "sound_playuntildone" => Some(("play sound {} until done", &["SOUND_MENU"])),
        "sound_play" => Some(("start sound {}", &["SOUND_MENU"])),
        "sound_stopallsounds" => Some(("stop all sounds", &[])),
        "sound_changeeffectby" => Some(("change {} effect by {}", &["EFFECT", "CHANGE"])),
        "sound_seteffectto" => Some(("set {} effect to {}", &["EFFECT", "VALUE"])),
        "sound_cleareffects" => Some(("clear sound effects", &[])),
        "sound_changevolumeby" => Some(("change volume by {}", &["VOLUME"])),
        "sound_setvolumeto" => Some(("set volume to {}%", &["VOLUME"])),
        "sound_volume" => Some(("volume", &[])),
        // ==================== 控制 ====================
        "control_wait" => Some(("wait {} seconds", &["DURATION"])),
        "control_repeat" => Some(("repeat {}", &["TIMES"])),
        "control_forever" => Some(("forever", &[])),
        "control_if" | "control_if_else" => Some(("if {} then", &["CONDITION"])),
        "control_wait_until" => Some(("wait until {}", &["CONDITION"])),
        "control_repeat_until" => Some(("repeat until {}", &["CONDITION"])),
        // CONTROL_STOP "stop"：下拉字段单独成槽。
        "control_stop" => Some(("stop {}", &["STOP_OPTION"])),
        "control_start_as_clone" => Some(("when I start as a clone", &[])),
        "control_create_clone_of" => Some(("create clone of {}", &["CLONE_OPTION"])),
        "control_delete_this_clone" => Some(("delete this clone", &[])),
        // 自制兼容：zh-cn 无槽，忠实英译为「重复执行直到条件不成立」。
        "control_while" => Some(("repeat until false", &[])),
        "control_for_each" => Some(("for each {} in {}", &["VARIABLE", "VALUE"])),
        "control_all_at_once" => Some(("all at once", &[])),
        "control_incr_counter" => Some(("increment counter", &[])),
        "control_clear_counter" => Some(("clear counter", &[])),
        "control_get_counter" => Some(("counter", &[])),
        // ==================== 侦测 ====================
        "sensing_touchingobject" => Some(("touching {}?", &["TOUCHINGOBJECTMENU"])),
        "sensing_touchingcolor" => Some(("touching color {}?", &["COLOR"])),
        "sensing_coloristouchingcolor" => Some(("color {} is touching {}?", &["COLOR", "COLOR2"])),
        "sensing_distanceto" => Some(("distance to {}", &["DISTANCETOMENU"])),
        "sensing_askandwait" => Some(("ask {} and wait", &["QUESTION"])),
        "sensing_answer" => Some(("answer", &[])),
        "sensing_keypressed" => Some(("key {} pressed?", &["KEY_OPTION"])),
        "sensing_mousedown" => Some(("mouse down?", &[])),
        "sensing_mousex" => Some(("mouse x", &[])),
        "sensing_mousey" => Some(("mouse y", &[])),
        "sensing_setdragmode" => Some(("set drag mode {}", &["DRAG_MODE"])),
        "sensing_loudness" => Some(("loudness", &[])),
        "sensing_timer" => Some(("timer", &[])),
        "sensing_resettimer" => Some(("reset timer", &[])),
        // SENSING_OF "%1 of %2"：%1=PROPERTY（下拉字段）、%2=OBJECT（值输入）。
        // 上游 `interpolate()` 按消息顺序建输入表：字段攒着等下一个输入，消息末尾
        // 已是输入 ⇒ 不补哑输入。inputList = [值输入(OBJECT + PROPERTY + of)]，
        // 只有一个输入 ⇒ **一行**（`getInputsInline()` 此时返回 false，但上游
        // `createRows_()` 只按「有没有下一个输入」分行，单输入块仍是一行）。
        "sensing_of" => Some(("{} of {}", &["PROPERTY", "OBJECT"])),
        "sensing_current" => Some(("current {}", &["CURRENTMENU"])),
        "sensing_dayssince2000" => Some(("days since 2000", &[])),
        "sensing_online" => Some(("online?", &[])),
        "sensing_username" => Some(("username", &[])),
        // ==================== 运算 ====================
        "operator_add" | "operators_add" => Some(("{} + {}", &["NUM1", "NUM2"])),
        "operator_subtract" | "operators_subtract" => Some(("{} - {}", &["NUM1", "NUM2"])),
        "operator_multiply" | "operators_multiply" => Some(("{} * {}", &["NUM1", "NUM2"])),
        "operator_divide" | "operators_divide" => Some(("{} / {}", &["NUM1", "NUM2"])),
        "operator_random" => Some(("pick random {} to {}", &["FROM", "TO"])),
        "operator_gt" | "operators_gt" => Some(("{} > {}", &["OPERAND1", "OPERAND2"])),
        "operator_lt" | "operators_lt" => Some(("{} < {}", &["OPERAND1", "OPERAND2"])),
        "operator_equals" | "operators_equals" => Some(("{} = {}", &["OPERAND1", "OPERAND2"])),
        "operator_and" | "operators_and" => Some(("{} and {}", &["OPERAND1", "OPERAND2"])),
        "operator_or" | "operators_or" => Some(("{} or {}", &["OPERAND1", "OPERAND2"])),
        "operator_not" | "operators_not" => Some(("not {}", &["OPERAND"])),
        // OPERATORS_JOIN "join %1 %2"：官方英文没有连词。
        "operator_join" | "operators_join" => Some(("join {} {}", &["STRING1", "STRING2"])),
        // OPERATORS_LETTEROF "letter %1 of %2"：%1=LETTER 在前。
        "operator_letter_of" | "operators_letter_of" => {
            Some(("letter {} of {}", &["LETTER", "STRING"]))
        }
        "operator_length" | "operators_length" => Some(("length of {}", &["STRING"])),
        "operator_contains" | "operators_contains" => {
            Some(("{} contains {}?", &["STRING1", "STRING2"]))
        }
        "operator_mod" | "operators_mod" => Some(("{} mod {}", &["NUM1", "NUM2"])),
        "operator_round" | "operators_round" => Some(("round {}", &["NUM"])),
        "operator_mathop" | "operators_mathop" => Some(("{} of {}", &["OPERATOR", "NUM"])),
        // ==================== 变量 / 列表 / 自制积木 / 画笔 ====================
        "data_setvariableto" => Some(("set {} to {}", &["VARIABLE", "VALUE"])),
        "data_changevariableby" => Some(("change {} by {}", &["VARIABLE", "VALUE"])),
        "data_showvariable" => Some(("show variable {}", &["VARIABLE"])),
        "data_hidevariable" => Some(("hide variable {}", &["VARIABLE"])),
        "data_variable" => Some(("{}", &["VARIABLE"])),
        "data_listcontents" => Some(("{}", &["LIST"])),
        "data_addtolist" => Some(("add {} to {}", &["ITEM", "LIST"])),
        // DATA_DELETEOFLIST "delete %1 of %2"：%1=INDEX、%2=LIST，英文是 INDEX 在前。
        "data_deleteoflist" => Some(("delete {} of {}", &["INDEX", "LIST"])),
        "data_deletealloflist" => Some(("delete all of {}", &["LIST"])),
        // DATA_INSERTATLIST "insert %1 at %2 of %3"：英文序 ITEM, INDEX, LIST。
        "data_insertatlist" => Some(("insert {} at {} of {}", &["ITEM", "INDEX", "LIST"])),
        // DATA_REPLACEITEMOFLIST "replace item %1 of %2 with %3"：英文序 INDEX, LIST, ITEM。
        "data_replaceitemoflist" => {
            Some(("replace item {} of {} with {}", &["INDEX", "LIST", "ITEM"]))
        }
        // DATA_ITEMOFLIST "item %1 of %2"：%1=INDEX（值输入）、%2=LIST（变量字段）。
        // 上游 inputList = [值输入(INDEX + item), 哑输入(of + LIST)]，命中
        // `getInputsInline()` 第二条规则 ⇒ **一行**。
        "data_itemoflist" => Some(("item {} of {}", &["INDEX", "LIST"])),
        // DATA_ITEMNUMOFLIST "item # of %1 in %2"：%1=ITEM（值输入）、%2=LIST（变量字段）。
        // 上游 inputList = [值输入(ITEM + item # of), 哑输入(in + LIST)] ⇒ **一行**。
        "data_itemnumoflist" => Some(("item # of {} in {}", &["ITEM", "LIST"])),
        "data_lengthoflist" => Some(("length of {}", &["LIST"])),
        "data_listcontainsitem" => Some(("{} contains {}?", &["LIST", "ITEM"])),
        "data_showlist" => Some(("show list {}", &["LIST"])),
        "data_hidelist" => Some(("hide list {}", &["LIST"])),
        "procedures_definition" => Some(("define {}", &["custom_block"])),
        // 调用积木的文案来自 mutation（用户数据），此为无 mutation 的兜底。
        "procedures_call" => Some(("call custom block", &[])),
        "argument_reporter_string_number" | "argument_reporter_boolean" => Some(("{}", &["VALUE"])),
        // ==================== 画笔（扩展 defaultMessage） ====================
        "pen_clear" => Some(("erase all", &[])),
        "pen_stamp" => Some(("stamp", &[])),
        "pen_penDown" => Some(("pen down", &[])),
        "pen_penUp" => Some(("pen up", &[])),
        "pen_setPenColorToColor" => Some(("set pen color to {}", &["COLOR"])),
        "pen_setPenHueToNumber" => Some(("set pen color to {}", &["HUE"])),
        "pen_setPenSizeTo" => Some(("set pen size to {}", &["SIZE"])),
        "pen_changePenSizeBy" => Some(("change pen size by {}", &["SIZE"])),
        "pen_setPenShadeToNumber" => Some(("set pen shade to {}", &["SHADE"])),
        "pen_changePenShadeBy" => Some(("change pen shade by {}", &["SHADE"])),
        "pen_changePenHueBy" => Some(("change pen color by {}", &["HUE"])),
        "pen_changePenColorParamBy" => Some(("change pen {} by {}", &["COLOR_PARAM", "VALUE"])),
        "pen_setPenColorParamTo" => Some(("set pen {} to {}", &["COLOR_PARAM", "VALUE"])),
        // ==================== 音乐（扩展 defaultMessage） ====================
        "music_playDrumForBeats" | "music_midiPlayDrumForBeats" => {
            Some(("play drum {} for {} beats", &["DRUM", "BEATS"]))
        }
        "music_restForBeats" => Some(("rest for {} beats", &["BEATS"])),
        "music_playNoteForBeats" => Some(("play note {} for {} beats", &["NOTE", "BEATS"])),
        "music_setInstrument" | "music_midiSetInstrument" => {
            Some(("set instrument to {}", &["INSTRUMENT"]))
        }
        "music_setTempo" => Some(("set tempo to {}", &["TEMPO"])),
        "music_changeTempo" => Some(("change tempo by {}", &["TEMPO"])),
        "music_getTempo" => Some(("tempo", &[])),
        _ => None,
    }
}
