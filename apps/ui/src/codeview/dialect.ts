// opcode → TypeScript 显示方言的单一事实源。
//
// 口径（N3-C0 报告 §1.3–1.5 / §2.2–2.3）：
// - 源级 IR 是 sb3 积木树（Target.blocks），本表只描述「一块积木怎么打印」；
// - 生成的 TS 只做展示、从不执行；Rust VM 仍是唯一执行器；
// - 比较运算走 rt.equals / rt.greaterThan / rt.lessThan（引擎 compare 语义，
//   数值优先、字符串大小写不敏感），禁止生成 === / toNumber 比较；
// - 列表下标一律包 rt.listIndex(...)（接受 1 基数字与 all/last/random/any 哨兵）；
// - 下拉字段输出 sb3 原始存储值（如 `_mouse_`、`don't rotate`），不输出界面标签；
// - 覆盖率口径：运行时 165 个唯一 opcode（调色板 152 + 引擎内部 13），见
//   RUNTIME_OPCODES；不在表里的输出 `// TODO 未支持的积木：<opcode>`。
//
// 来源标注：`source` 指向 Rust 编译器 / 原语读取参数键的位置，
// 键名以 `core/src/engine/compiler/part2.rs` 与 `primitives/mod.rs` 为准。

/**
 * 槽位取值口径。
 */
export type SlotCast =
    /**
     * 数值槽：toNumber(...)；缺失默认 0。
     */
    | 'number'
    /**
     * 文本槽：toString(...)；缺失默认 ""。
     */
    | 'text'
    /**
     * 布尔槽：toBoolean(...)；缺失默认 false。
     */
    | 'bool'
    /**
     * 原样 Value（变量存值、比较两端、列表元素），不做显式转换。
     */
    | 'value'
    /**
     * 变量 / 列表字段：按「名→ID」表解析成显示键（同名加 #ID 后缀）。
     */
    | 'key'
    /**
     * 列表下标：rt.listIndex(...)。
     */
    | 'index';

/**
 * 一个实参槽位：从输入或字段取值，按固定顺序打印。
 */
export interface DialectSlot {
    /**
     * 输入 / 字段键名（Rust 编译器实际读取的键）。
     */
    readonly key: string;
    /**
     * 取值来源：输入槽或下拉字段。
     */
    readonly from: 'input' | 'field';
    /**
     * 转换口径。
     */
    readonly cast: SlotCast;
}

/**
 * 调用类积木的方言条目：语句与报告器共用同一种打印（`rt.xxx(...)`）。
 */
export interface CallEntry {
    /**
     * 是否需要 await（跨拍积木）。
     */
    readonly isAwait: boolean;
    /**
     * 调用路径（相对 rt 的成员链，如 `['pen', 'down']`）。
     */
    readonly path: readonly string[];
    /**
     * 实参槽位（顺序固定）。
     */
    readonly slots: readonly DialectSlot[];
    /**
     * 按字段值分叉出多个方法（如 移到最前/最后）；键 = 字段值。
     */
    readonly branch?: {
        /**
         * 分叉依据的字段键。
         */
        readonly field: string;
        /**
         * 字段值 → 路径；未命中时回退默认 path。
         */
        readonly paths: Readonly<Record<string, readonly string[]>>;
    };
    /**
     * 引擎侧依据（文件:行）。
     */
    readonly source: string;
}

/**
 * 帽子（事件头）的方言条目：打印成 `rt.whenXxx(实参, async () => {...})` 注册。
 */
export interface HatEntry {
    /**
     * 注册方法名（rt 的成员）。
     */
    readonly method: string;
    /**
     * 回调之前的实参槽位。
     */
    readonly slots: readonly DialectSlot[];
    /**
     * 引擎侧依据（文件:行）。
     */
    readonly source: string;
}

/**
 * 特殊语句形式的方言条目：由 emit-ts.ts 的固定写法分支处理。
 */
export interface SpecialEntry {
    /**
     * 特殊形式名（emit-ts 内的分支键）。
     */
    readonly form:
        | 'if'
        | 'ifElse'
        | 'repeat'
        | 'forever'
        | 'while'
        | 'repeatUntil'
        | 'waitFor'
        | 'wait'
        | 'forEach'
        | 'stop'
        | 'deleteThisClone'
        | 'allAtOnce'
        | 'procedureCall'
        | 'procedureDefinition'
        | 'argumentReporter';
    /**
     * 引擎侧依据（文件:行）。
     */
    readonly source: string;
}

/**
 * 单个 opcode 的方言条目。
 */
export type DialectEntry = CallEntry | HatEntry | SpecialEntry;

/**
 * 条目是否为帽子。
 *
 * @param entry - 方言条目。
 * @returns 帽子条目为真。
 */
export function isHatEntry(entry: DialectEntry): entry is HatEntry {
    return 'method' in entry;
}

/**
 * 条目是否为特殊语句形式。
 *
 * @param entry - 方言条目。
 * @returns 特殊形式条目为真。
 */
export function isSpecialEntry(entry: DialectEntry): entry is SpecialEntry {
    return 'form' in entry;
}

/**
 * 快捷构造：单个输入槽。
 *
 * @param key - 输入键。
 * @param cast - 转换口径；缺省数值槽。
 * @returns 槽位。
 */
function input(key: string, cast: SlotCast = 'number'): DialectSlot {
    return {key, from: 'input', cast};
}

/**
 * 快捷构造：单个字段槽。
 *
 * @param key - 字段键。
 * @param cast - 转换口径；缺省原始值。
 * @returns 槽位。
 */
function field(key: string, cast: SlotCast = 'value'): DialectSlot {
    return {key, from: 'field', cast};
}

/**
 * 运行时接受的 165 个唯一 opcode：调色板 152（去 `operators_*` 别名与 `event_broadcastreceived` 旧名）+ 引擎内部
 * 13。覆盖率测试按它遍历。
 */
export const RUNTIME_OPCODES: readonly string[] = [
    // 事件（6 调色板 + 3 内部）
    'event_whenflagclicked',
    'event_whenkeypressed',
    'event_whenthisspriteclicked',
    'event_whenbackdropswitchesto',
    'event_whengreaterthan',
    'event_whenbroadcastreceived',
    'event_whenstageclicked',
    'event_whentouchingobject',
    'event_broadcast',
    'event_broadcastandwait',
    // 运动（18 调色板 + 5 内部 legacy no-op）
    'motion_movesteps',
    'motion_turnright',
    'motion_turnleft',
    'motion_goto',
    'motion_gotoxy',
    'motion_glideto',
    'motion_glidesecstoxy',
    'motion_pointindirection',
    'motion_pointtowards',
    'motion_changexby',
    'motion_setx',
    'motion_changeyby',
    'motion_sety',
    'motion_ifonedgebounce',
    'motion_setrotationstyle',
    'motion_xposition',
    'motion_yposition',
    'motion_direction',
    'motion_align_scene',
    'motion_scroll_right',
    'motion_scroll_up',
    'motion_xscroll',
    'motion_yscroll',
    // 外观（22 调色板 + 1 内部）
    'looks_say',
    'looks_sayforsecs',
    'looks_think',
    'looks_thinkforsecs',
    'looks_switchcostumeto',
    'looks_nextcostume',
    'looks_switchbackdropto',
    'looks_switchbackdroptoandwait',
    'looks_nextbackdrop',
    'looks_changesizeby',
    'looks_setsizeto',
    'looks_changestretchby',
    'looks_setstretchto',
    'looks_changeeffectby',
    'looks_seteffectto',
    'looks_cleargraphiceffects',
    'looks_show',
    'looks_hide',
    'looks_gotofrontback',
    'looks_goforwardbackwardlayers',
    'looks_costumenumbername',
    'looks_backdropnumbername',
    'looks_size',
    'looks_hideallsprites',
    // 声音（9）
    'sound_playuntildone',
    'sound_play',
    'sound_stopallsounds',
    'sound_changeeffectby',
    'sound_seteffectto',
    'sound_cleareffects',
    'sound_changevolumeby',
    'sound_setvolumeto',
    'sound_volume',
    // 控制（17）
    'control_wait',
    'control_repeat',
    'control_forever',
    'control_if',
    'control_if_else',
    'control_wait_until',
    'control_repeat_until',
    'control_stop',
    'control_start_as_clone',
    'control_create_clone_of',
    'control_delete_this_clone',
    'control_while',
    'control_for_each',
    'control_all_at_once',
    'control_incr_counter',
    'control_clear_counter',
    'control_get_counter',
    // 侦测（19 调色板 + 2 内部）
    'sensing_touchingobject',
    'sensing_touchingcolor',
    'sensing_coloristouchingcolor',
    'sensing_distanceto',
    'sensing_askandwait',
    'sensing_answer',
    'sensing_keypressed',
    'sensing_mousedown',
    'sensing_mousex',
    'sensing_mousey',
    'sensing_setdragmode',
    'sensing_loudness',
    'sensing_loud',
    'sensing_timer',
    'sensing_resettimer',
    'sensing_of',
    'sensing_current',
    'sensing_dayssince2000',
    'sensing_online',
    'sensing_userid',
    'sensing_username',
    // 运算（18）
    'operator_add',
    'operator_subtract',
    'operator_multiply',
    'operator_divide',
    'operator_random',
    'operator_gt',
    'operator_lt',
    'operator_equals',
    'operator_and',
    'operator_or',
    'operator_not',
    'operator_join',
    'operator_letter_of',
    'operator_length',
    'operator_contains',
    'operator_mod',
    'operator_round',
    'operator_mathop',
    // 变量 / 列表（17）
    'data_setvariableto',
    'data_changevariableby',
    'data_showvariable',
    'data_hidevariable',
    'data_variable',
    'data_listcontents',
    'data_addtolist',
    'data_deleteoflist',
    'data_deletealloflist',
    'data_insertatlist',
    'data_replaceitemoflist',
    'data_itemoflist',
    'data_itemnumoflist',
    'data_lengthoflist',
    'data_listcontainsitem',
    'data_showlist',
    'data_hidelist',
    // 自定义积木（4）
    'procedures_definition',
    'procedures_call',
    'argument_reporter_string_number',
    'argument_reporter_boolean',
    // 画笔（13）
    'pen_clear',
    'pen_stamp',
    'pen_penDown',
    'pen_penUp',
    'pen_setPenColorToColor',
    'pen_setPenSizeTo',
    'pen_changePenSizeBy',
    'pen_setPenShadeToNumber',
    'pen_changePenShadeBy',
    'pen_setPenHueToNumber',
    'pen_changePenHueBy',
    'pen_changePenColorParamBy',
    'pen_setPenColorParamTo',
    // 音乐（9）
    'music_playDrumForBeats',
    'music_midiPlayDrumForBeats',
    'music_restForBeats',
    'music_playNoteForBeats',
    'music_setInstrument',
    'music_midiSetInstrument',
    'music_setTempo',
    'music_changeTempo',
    'music_getTempo'
];

/**
 * `operators_*` 旧拼写别名 → 正名（引擎 primitives/mod.rs:511-527 同名分派）。
 */
export const OPERATOR_ALIASES: Readonly<Record<string, string>> = Object.freeze({
    operators_add: 'operator_add',
    operators_subtract: 'operator_subtract',
    operators_multiply: 'operator_multiply',
    operators_divide: 'operator_divide',
    operators_lt: 'operator_lt',
    operators_gt: 'operator_gt',
    operators_equals: 'operator_equals',
    operators_and: 'operator_and',
    operators_or: 'operator_or',
    operators_not: 'operator_not',
    operators_join: 'operator_join',
    operators_letter_of: 'operator_letter_of',
    operators_length: 'operator_length',
    operators_contains: 'operator_contains',
    operators_mod: 'operator_mod',
    operators_round: 'operator_round',
    operators_mathop: 'operator_mathop'
});

// args_of 会把全部输入与字段按名透传给原语（part2.rs:402-417）；
// 下列调用条目的槽位键与 primitves 读取键一致，顺序即打印顺序。
const ARGS_OF_SOURCE = 'compiler/part2.rs:402-417 args_of 透传';

/**
 * 调用类映射表（语句与报告器共用）。
 */
const CALL_TABLE: Readonly<Record<string, CallEntry>> = Object.freeze({
    // ==================== 运动 ====================
    motion_movesteps: {
        isAwait: false,
        path: ['moveSteps'],
        slots: [input('STEPS')],
        source: 'primitives/mod.rs:399'
    },
    motion_turnright: {
        isAwait: false,
        path: ['turnRight'],
        slots: [input('DEGREES')],
        source: 'primitives/mod.rs:400'
    },
    motion_turnleft: {
        isAwait: false,
        path: ['turnLeft'],
        slots: [input('DEGREES')],
        source: 'primitives/mod.rs:401'
    },
    motion_goto: {
        isAwait: false,
        path: ['goTo'],
        slots: [input('TO', 'text')],
        source: 'compiler/part2.rs:283-287'
    },
    motion_gotoxy: {
        isAwait: false,
        path: ['goToXY'],
        slots: [input('X'), input('Y')],
        source: 'primitives/mod.rs:402'
    },
    motion_glideto: {
        isAwait: true,
        path: ['glideTo'],
        slots: [input('SECS'), input('TO', 'text')],
        source: 'compiler/part2.rs:293-298'
    },
    motion_glidesecstoxy: {
        isAwait: true,
        path: ['glideToXY'],
        slots: [input('SECS'), input('X'), input('Y')],
        source: 'compiler/part2.rs:276-282'
    },
    motion_pointindirection: {
        isAwait: false,
        path: ['pointInDirection'],
        slots: [input('DIRECTION')],
        source: 'primitives/mod.rs:408'
    },
    motion_pointtowards: {
        isAwait: false,
        path: ['pointTowards'],
        slots: [input('TOWARDS', 'text')],
        source: 'compiler/part2.rs:288-292'
    },
    motion_changexby: {
        isAwait: false,
        path: ['changeXBy'],
        slots: [input('DX')],
        source: 'primitives/mod.rs:404'
    },
    motion_setx: {
        isAwait: false,
        path: ['setX'],
        slots: [input('X')],
        source: 'primitives/mod.rs:405'
    },
    motion_changeyby: {
        isAwait: false,
        path: ['changeYBy'],
        slots: [input('DY')],
        source: 'primitives/mod.rs:406'
    },
    motion_sety: {
        isAwait: false,
        path: ['setY'],
        slots: [input('Y')],
        source: 'primitives/mod.rs:407'
    },
    motion_ifonedgebounce: {
        isAwait: false,
        path: ['ifOnEdgeBounce'],
        slots: [],
        source: 'primitives/mod.rs:403'
    },
    motion_setrotationstyle: {
        isAwait: false,
        path: ['setRotationStyle'],
        slots: [field('STYLE', 'value')],
        source: 'primitives/mod.rs:409'
    },
    motion_xposition: {isAwait: false, path: ['x'], slots: [], source: 'primitives/mod.rs:415'},
    motion_yposition: {isAwait: false, path: ['y'], slots: [], source: 'primitives/mod.rs:416'},
    motion_direction: {
        isAwait: false,
        path: ['direction'],
        slots: [],
        source: 'primitives/mod.rs:417'
    },
    // 官方 legacy no-op（primitives/mod.rs:410-414 恒返回 0）
    motion_align_scene: {
        isAwait: false,
        path: ['noop'],
        slots: [],
        source: 'primitives/mod.rs:410'
    },
    motion_scroll_right: {
        isAwait: false,
        path: ['noop'],
        slots: [],
        source: 'primitives/mod.rs:411'
    },
    motion_scroll_up: {
        isAwait: false,
        path: ['noop'],
        slots: [],
        source: 'primitives/mod.rs:412'
    },
    motion_xscroll: {
        isAwait: false,
        path: ['noop'],
        slots: [],
        source: 'primitives/mod.rs:413'
    },
    motion_yscroll: {
        isAwait: false,
        path: ['noop'],
        slots: [],
        source: 'primitives/mod.rs:414'
    },
    // ==================== 外观 ====================
    looks_say: {
        isAwait: false,
        path: ['say'],
        slots: [input('MESSAGE', 'text')],
        source: 'primitives/mod.rs:420'
    },
    looks_sayforsecs: {
        // 官方 sb3 输入名 TEXT；编辑器自建作品沿用 MESSAGE（part2.rs:336-348 两种都认）。
        isAwait: true,
        path: ['sayForSecs'],
        slots: [input('TEXT', 'text'), input('SECS')],
        source: 'compiler/part2.rs:336-348'
    },
    looks_think: {
        isAwait: false,
        path: ['think'],
        slots: [input('MESSAGE', 'text')],
        source: 'primitives/mod.rs:421'
    },
    looks_thinkforsecs: {
        isAwait: true,
        path: ['thinkForSecs'],
        slots: [input('TEXT', 'text'), input('SECS')],
        source: 'compiler/part2.rs:336-348'
    },
    looks_switchcostumeto: {
        isAwait: false,
        path: ['switchCostume'],
        slots: [input('COSTUME', 'text')],
        source: 'primitives/mod.rs:422'
    },
    looks_nextcostume: {
        isAwait: false,
        path: ['nextCostume'],
        slots: [],
        source: 'primitives/mod.rs:423'
    },
    looks_switchbackdropto: {
        isAwait: false,
        path: ['switchBackdrop'],
        slots: [input('BACKDROP', 'text')],
        source: 'compiler/part2.rs:353-356'
    },
    looks_switchbackdroptoandwait: {
        isAwait: true,
        path: ['switchBackdropAndWait'],
        slots: [input('BACKDROP', 'text')],
        source: 'compiler/part2.rs:349-352'
    },
    looks_nextbackdrop: {
        isAwait: false,
        path: ['nextBackdrop'],
        slots: [],
        source: 'compiler/part2.rs:357-359'
    },
    looks_changesizeby: {
        isAwait: false,
        path: ['changeSizeBy'],
        slots: [input('CHANGE')],
        source: 'primitives/mod.rs:427'
    },
    looks_setsizeto: {
        isAwait: false,
        path: ['setSize'],
        slots: [input('SIZE')],
        source: 'primitives/mod.rs:426'
    },
    looks_changestretchby: {
        isAwait: false,
        path: ['noop'],
        slots: [],
        source: 'primitives/mod.rs:435'
    },
    looks_setstretchto: {
        isAwait: false,
        path: ['noop'],
        slots: [],
        source: 'primitives/mod.rs:435'
    },
    looks_changeeffectby: {
        isAwait: false,
        path: ['changeEffect'],
        slots: [field('EFFECT', 'value'), input('CHANGE')],
        source: 'primitives/mod.rs:430'
    },
    looks_seteffectto: {
        isAwait: false,
        path: ['setEffect'],
        slots: [field('EFFECT', 'value'), input('VALUE')],
        source: 'primitives/mod.rs:429'
    },
    looks_cleargraphiceffects: {
        isAwait: false,
        path: ['clearGraphicEffects'],
        slots: [],
        source: 'primitives/mod.rs:431'
    },
    looks_show: {isAwait: false, path: ['show'], slots: [], source: 'primitives/mod.rs:424'},
    looks_hide: {isAwait: false, path: ['hide'], slots: [], source: 'primitives/mod.rs:425'},
    looks_gotofrontback: {
        isAwait: false,
        path: ['goToBack'],
        slots: [],
        branch: {field: 'FRONT_BACK', paths: {front: ['goToFront'], back: ['goToBack']}},
        source: 'compiler/part2.rs:256-263'
    },
    looks_goforwardbackwardlayers: {
        isAwait: false,
        path: ['goBackwardLayers'],
        slots: [input('NUM')],
        branch: {
            field: 'FORWARD_BACKWARD',
            paths: {forward: ['goForwardLayers'], backward: ['goBackwardLayers']}
        },
        source: 'compiler/part2.rs:265-275'
    },
    looks_costumenumbername: {
        isAwait: false,
        path: ['costumeNumberName'],
        slots: [field('NUMBER_NAME', 'value')],
        source: 'primitives/mod.rs:428'
    },
    looks_backdropnumbername: {
        isAwait: false,
        path: ['backdropNumberName'],
        slots: [field('NUMBER_NAME', 'value')],
        source: 'primitives/mod.rs:433'
    },
    looks_size: {isAwait: false, path: ['size'], slots: [], source: 'primitives/mod.rs:432'},
    looks_hideallsprites: {
        isAwait: false,
        path: ['noop'],
        slots: [],
        source: 'primitives/mod.rs:435'
    },
    // ==================== 声音 ====================
    sound_play: {
        isAwait: false,
        path: ['startSound'],
        slots: [input('SOUND_MENU', 'text')],
        source: 'compiler/part2.rs:299-304'
    },
    sound_playuntildone: {
        isAwait: true,
        path: ['playSoundUntilDone'],
        slots: [input('SOUND_MENU', 'text')],
        source: 'compiler/part2.rs:305-310'
    },
    sound_stopallsounds: {
        isAwait: false,
        path: ['stopAllSounds'],
        slots: [],
        source: 'compiler/part2.rs:311-313'
    },
    sound_changeeffectby: {
        isAwait: false,
        path: ['changeSoundEffect'],
        slots: [field('EFFECT', 'value'), input('CHANGE')],
        source: ARGS_OF_SOURCE
    },
    sound_seteffectto: {
        isAwait: false,
        path: ['setSoundEffect'],
        slots: [field('EFFECT', 'value'), input('VALUE')],
        source: ARGS_OF_SOURCE
    },
    sound_cleareffects: {
        isAwait: false,
        path: ['clearSoundEffects'],
        slots: [],
        source: ARGS_OF_SOURCE
    },
    sound_changevolumeby: {
        isAwait: false,
        path: ['changeVolumeBy'],
        slots: [input('VOLUME')],
        source: ARGS_OF_SOURCE
    },
    sound_setvolumeto: {
        isAwait: false,
        path: ['setVolumeTo'],
        slots: [input('VOLUME')],
        source: ARGS_OF_SOURCE
    },
    sound_volume: {isAwait: false, path: ['volume'], slots: [], source: ARGS_OF_SOURCE},
    // ==================== 控制（调用类） ====================
    control_create_clone_of: {
        isAwait: false,
        path: ['createCloneOf'],
        slots: [input('CLONE_OPTION', 'text')],
        source: 'compiler/part2.rs:243-249（缺省 _myself_）'
    },
    control_incr_counter: {
        isAwait: false,
        path: ['incrCounter'],
        slots: [],
        source: 'primitives/mod.rs:530'
    },
    control_clear_counter: {
        isAwait: false,
        path: ['clearCounter'],
        slots: [],
        source: 'primitives/mod.rs:534'
    },
    control_get_counter: {
        isAwait: false,
        path: ['counter'],
        slots: [],
        source: 'primitives/mod.rs:529'
    },
    // ==================== 侦测（调用类） ====================
    sensing_touchingobject: {
        isAwait: false,
        path: ['touchingObject'],
        slots: [input('TOUCHINGOBJECTMENU', 'text')],
        source: 'compiler/part2.rs:464-468'
    },
    sensing_touchingcolor: {
        isAwait: false,
        path: ['touchingColor'],
        slots: [input('COLOR', 'text')],
        source: 'primitives/mod.rs:497'
    },
    sensing_coloristouchingcolor: {
        isAwait: false,
        path: ['colorIsTouchingColor'],
        slots: [input('COLOR', 'text'), input('COLOR2', 'text')],
        source: 'primitives/mod.rs:498'
    },
    sensing_distanceto: {
        isAwait: false,
        path: ['distanceTo'],
        slots: [input('DISTANCETOMENU', 'text')],
        source: 'compiler/part2.rs:469-473'
    },
    sensing_askandwait: {
        isAwait: true,
        path: ['ask'],
        slots: [input('QUESTION', 'text')],
        source: 'compiler/part2.rs:250-255'
    },
    sensing_answer: {isAwait: false, path: ['answer'], slots: [], source: 'primitives/mod.rs:501'},
    sensing_keypressed: {
        isAwait: false,
        path: ['keyPressed'],
        slots: [input('KEY_OPTION', 'text')],
        source: 'primitives/mod.rs:505'
    },
    sensing_mousedown: {
        isAwait: false,
        path: ['mouseDown'],
        slots: [],
        source: 'primitives/mod.rs:504'
    },
    sensing_mousex: {isAwait: false, path: ['mouseX'], slots: [], source: 'primitives/mod.rs:502'},
    sensing_mousey: {isAwait: false, path: ['mouseY'], slots: [], source: 'primitives/mod.rs:503'},
    sensing_setdragmode: {
        isAwait: false,
        path: ['setDragMode'],
        slots: [field('DRAG_MODE', 'value')],
        source: 'primitives/mod.rs:486'
    },
    sensing_loudness: {
        isAwait: false,
        path: ['loudness'],
        slots: [],
        source: 'primitives/mod.rs:482'
    },
    sensing_loud: {isAwait: false, path: ['loud'], slots: [], source: 'primitives/mod.rs:483'},
    sensing_timer: {isAwait: false, path: ['timer'], slots: [], source: 'primitives/mod.rs:496'},
    sensing_resettimer: {
        isAwait: false,
        path: ['resetTimer'],
        slots: [],
        source: 'primitives/mod.rs:499'
    },
    sensing_of: {
        // PROPERTY 是下拉字段、OBJECT 是菜单输入（part2.rs:475-486）。
        isAwait: false,
        path: ['of'],
        slots: [input('OBJECT', 'text'), field('PROPERTY', 'value')],
        source: 'compiler/part2.rs:475-486'
    },
    sensing_current: {
        isAwait: false,
        path: ['current'],
        slots: [field('CURRENTMENU', 'value')],
        source: 'primitives/mod.rs:480'
    },
    sensing_dayssince2000: {
        isAwait: false,
        path: ['daysSince2000'],
        slots: [],
        source: 'primitives/mod.rs:481'
    },
    sensing_online: {
        isAwait: false,
        path: ['isOnline'],
        slots: [],
        source: 'primitives/mod.rs:484'
    },
    sensing_userid: {isAwait: false, path: ['userId'], slots: [], source: 'primitives/mod.rs:485'},
    sensing_username: {
        isAwait: false,
        path: ['username'],
        slots: [],
        source: 'primitives/mod.rs:500'
    },
    // ==================== 运算 ====================
    // 比较三兄弟绝不能写成 === / toNumber 比较：引擎走 compare（cast.rs:181）。
    operator_gt: {
        isAwait: false,
        path: ['greaterThan'],
        slots: [input('OPERAND1', 'value'), input('OPERAND2', 'value')],
        source: 'primitives/data/part1.rs:291'
    },
    operator_lt: {
        isAwait: false,
        path: ['lessThan'],
        slots: [input('OPERAND1', 'value'), input('OPERAND2', 'value')],
        source: 'primitives/data/part1.rs:283'
    },
    operator_equals: {
        isAwait: false,
        path: ['equals'],
        slots: [input('OPERAND1', 'value'), input('OPERAND2', 'value')],
        source: 'primitives/data/part1.rs:299'
    },
    operator_add: {
        isAwait: false,
        path: ['add'],
        slots: [input('NUM1'), input('NUM2')],
        source: 'primitives/data/part1.rs:323'
    },
    operator_subtract: {
        isAwait: false,
        path: ['subtract'],
        slots: [input('NUM1'), input('NUM2')],
        source: 'primitives/data/part1.rs:329'
    },
    operator_multiply: {
        isAwait: false,
        path: ['multiply'],
        slots: [input('NUM1'), input('NUM2')],
        source: 'primitives/data/part1.rs:335'
    },
    operator_divide: {
        isAwait: false,
        path: ['divide'],
        slots: [input('NUM1'), input('NUM2')],
        source: 'primitives/data/part1.rs:341'
    },
    operator_random: {
        isAwait: false,
        path: ['random'],
        slots: [input('FROM'), input('TO')],
        source: 'primitives/data/part2.rs:54'
    },
    operator_and: {
        isAwait: false,
        path: ['and'],
        slots: [input('OPERAND1', 'bool'), input('OPERAND2', 'bool')],
        source: 'primitives/data/part1.rs:307'
    },
    operator_or: {
        isAwait: false,
        path: ['or'],
        slots: [input('OPERAND1', 'bool'), input('OPERAND2', 'bool')],
        source: 'primitives/data/part1.rs:313'
    },
    operator_not: {
        isAwait: false,
        path: ['not'],
        slots: [input('OPERAND', 'bool')],
        source: 'primitives/data/part1.rs:327'
    },
    operator_join: {
        isAwait: false,
        path: ['join'],
        slots: [input('STRING1', 'text'), input('STRING2', 'text')],
        source: ARGS_OF_SOURCE
    },
    operator_letter_of: {
        // 原语先读 LETTER 再读 STRING（data/part1.rs letter_of）。
        isAwait: false,
        path: ['letterOf'],
        slots: [input('LETTER'), input('STRING', 'text')],
        source: ARGS_OF_SOURCE
    },
    operator_length: {
        isAwait: false,
        path: ['lengthOf'],
        slots: [input('STRING', 'text')],
        source: ARGS_OF_SOURCE
    },
    operator_contains: {
        isAwait: false,
        path: ['contains'],
        slots: [input('STRING1', 'text'), input('STRING2', 'text')],
        source: ARGS_OF_SOURCE
    },
    operator_mod: {
        isAwait: false,
        path: ['mod'],
        slots: [input('NUM1'), input('NUM2')],
        source: 'primitives/data/part1.rs:349'
    },
    operator_round: {
        isAwait: false,
        path: ['round'],
        slots: [input('NUM')],
        source: 'primitives/data/part1.rs:361'
    },
    operator_mathop: {
        isAwait: false,
        path: ['mathOp'],
        slots: [field('OPERATOR', 'value'), input('NUM')],
        source: 'primitives/data/part1.rs:372'
    },
    // ==================== 变量 / 列表 ====================
    // 变量与列表按 ID 解析（primitives/data/part1.rs:19/43），显示层传
    // 「名→ID 表」解析出的稳定键；同名撞车时键带 #ID 后缀（见 script-graph）。
    data_setvariableto: {
        isAwait: false,
        path: ['variables', 'set'],
        slots: [field('VARIABLE', 'key'), input('VALUE', 'value')],
        source: 'primitives/data/part1.rs:19-24'
    },
    data_changevariableby: {
        isAwait: false,
        path: ['variables', 'change'],
        slots: [field('VARIABLE', 'key'), input('VALUE')],
        source: 'primitives/data/part1.rs:26-36'
    },
    data_variable: {
        isAwait: false,
        path: ['variables', 'get'],
        slots: [field('VARIABLE', 'key')],
        source: 'primitives/data/part1.rs:39-45'
    },
    data_showvariable: {
        isAwait: false,
        path: ['showVariable'],
        slots: [field('VARIABLE', 'key')],
        source: 'primitives/mod.rs:465'
    },
    data_hidevariable: {
        isAwait: false,
        path: ['hideVariable'],
        slots: [field('VARIABLE', 'key')],
        source: 'primitives/mod.rs:465'
    },
    data_showlist: {
        isAwait: false,
        path: ['showList'],
        slots: [field('LIST', 'key')],
        source: 'primitives/mod.rs:466'
    },
    data_hidelist: {
        isAwait: false,
        path: ['hideList'],
        slots: [field('LIST', 'key')],
        source: 'primitives/mod.rs:466'
    },
    data_addtolist: {
        isAwait: false,
        path: ['lists', 'add'],
        slots: [field('LIST', 'key'), input('ITEM', 'value')],
        source: 'primitives/data/part1.rs:76-84'
    },
    data_deleteoflist: {
        isAwait: false,
        path: ['lists', 'delete'],
        slots: [field('LIST', 'key'), input('INDEX', 'index')],
        source: 'primitives/data/part1.rs:86-104'
    },
    data_deletealloflist: {
        isAwait: false,
        path: ['lists', 'deleteAll'],
        slots: [field('LIST', 'key')],
        source: 'primitives/data/part1.rs:106-114'
    },
    data_insertatlist: {
        isAwait: false,
        path: ['lists', 'insert'],
        slots: [field('LIST', 'key'), input('INDEX', 'index'), input('ITEM', 'value')],
        source: 'primitives/data/part1.rs:116-129'
    },
    data_replaceitemoflist: {
        isAwait: false,
        path: ['lists', 'replace'],
        slots: [field('LIST', 'key'), input('INDEX', 'index'), input('ITEM', 'value')],
        source: 'primitives/data/part1.rs:131-143'
    },
    data_itemoflist: {
        isAwait: false,
        path: ['lists', 'item'],
        slots: [field('LIST', 'key'), input('INDEX', 'index')],
        source: 'primitives/data/part1.rs:145-160'
    },
    data_itemnumoflist: {
        isAwait: false,
        path: ['lists', 'itemNumber'],
        slots: [field('LIST', 'key'), input('ITEM', 'value')],
        source: 'primitives/data/part1.rs:162-180'
    },
    data_lengthoflist: {
        isAwait: false,
        path: ['lists', 'length'],
        slots: [field('LIST', 'key')],
        source: 'primitives/data/part1.rs:253-261'
    },
    data_listcontents: {
        isAwait: false,
        path: ['lists', 'contents'],
        slots: [field('LIST', 'key')],
        source: 'primitives/data/part1.rs:182-201'
    },
    data_listcontainsitem: {
        isAwait: false,
        path: ['lists', 'contains'],
        slots: [field('LIST', 'key'), input('ITEM', 'value')],
        source: 'primitives/data/part1.rs:263-278'
    },
    // ==================== 画笔 ====================
    pen_clear: {
        isAwait: false,
        path: ['pen', 'clear'],
        slots: [],
        source: 'primitives/mod.rs:438'
    },
    pen_stamp: {
        isAwait: false,
        path: ['pen', 'stamp'],
        slots: [],
        source: 'primitives/mod.rs:439'
    },
    pen_penDown: {
        isAwait: false,
        path: ['pen', 'down'],
        slots: [],
        source: 'primitives/mod.rs:436'
    },
    pen_penUp: {
        isAwait: false,
        path: ['pen', 'up'],
        slots: [],
        source: 'primitives/mod.rs:437'
    },
    pen_setPenColorToColor: {
        isAwait: false,
        path: ['pen', 'setColor'],
        slots: [input('COLOR', 'text')],
        source: 'primitives/mod.rs:442'
    },
    pen_setPenSizeTo: {
        isAwait: false,
        path: ['pen', 'setSize'],
        slots: [input('SIZE')],
        source: 'primitives/mod.rs:440'
    },
    pen_changePenSizeBy: {
        isAwait: false,
        path: ['pen', 'changeSizeBy'],
        slots: [input('SIZE')],
        source: 'primitives/mod.rs:441'
    },
    pen_setPenShadeToNumber: {
        isAwait: false,
        path: ['pen', 'setShade'],
        slots: [input('SHADE')],
        source: 'primitives/mod.rs:445'
    },
    pen_changePenShadeBy: {
        isAwait: false,
        path: ['pen', 'changeShadeBy'],
        slots: [input('SHADE')],
        source: 'primitives/mod.rs:446'
    },
    pen_setPenHueToNumber: {
        isAwait: false,
        path: ['pen', 'setHue'],
        slots: [input('HUE')],
        source: 'primitives/mod.rs:447'
    },
    pen_changePenHueBy: {
        isAwait: false,
        path: ['pen', 'changeHueBy'],
        slots: [input('HUE')],
        source: 'primitives/mod.rs:448'
    },
    pen_changePenColorParamBy: {
        isAwait: false,
        path: ['pen', 'changeColorParam'],
        slots: [field('COLOR_PARAM', 'value'), input('VALUE')],
        source: 'primitives/mod.rs:444'
    },
    pen_setPenColorParamTo: {
        isAwait: false,
        path: ['pen', 'setColorParam'],
        slots: [field('COLOR_PARAM', 'value'), input('VALUE')],
        source: 'primitives/mod.rs:443'
    },
    // ==================== 音乐 ====================
    music_playDrumForBeats: {
        isAwait: true,
        path: ['music', 'playDrumForBeats'],
        slots: [input('DRUM'), input('BEATS')],
        source: 'compiler/part2.rs:315-322'
    },
    music_midiPlayDrumForBeats: {
        isAwait: true,
        path: ['music', 'playMidiDrumForBeats'],
        slots: [input('DRUM'), input('BEATS')],
        source: 'compiler/part2.rs:315-322'
    },
    music_restForBeats: {
        isAwait: true,
        path: ['music', 'restForBeats'],
        slots: [input('BEATS')],
        source: 'compiler/part2.rs:323-328'
    },
    music_playNoteForBeats: {
        isAwait: true,
        path: ['music', 'playNoteForBeats'],
        slots: [input('NOTE'), input('BEATS')],
        source: 'compiler/part2.rs:329-335'
    },
    music_setInstrument: {
        isAwait: false,
        path: ['music', 'setInstrument'],
        slots: [input('INSTRUMENT')],
        source: 'primitives/mod.rs:451'
    },
    music_midiSetInstrument: {
        isAwait: false,
        path: ['music', 'setMidiInstrument'],
        slots: [input('INSTRUMENT')],
        source: 'primitives/mod.rs:452'
    },
    music_setTempo: {
        isAwait: false,
        path: ['music', 'setTempo'],
        slots: [input('TEMPO')],
        source: 'primitives/mod.rs:453'
    },
    music_changeTempo: {
        isAwait: false,
        path: ['music', 'changeTempo'],
        slots: [input('TEMPO')],
        source: 'primitives/mod.rs:454'
    },
    music_getTempo: {
        isAwait: false,
        path: ['music', 'tempo'],
        slots: [],
        source: 'primitives/mod.rs:455'
    },
    // ==================== 事件（语句类广播） ====================
    event_broadcast: {
        isAwait: false,
        path: ['broadcast'],
        slots: [input('BROADCAST_INPUT', 'text')],
        source: 'compiler/part2.rs:363-366'
    },
    event_broadcastandwait: {
        isAwait: true,
        path: ['broadcastAndWait'],
        slots: [input('BROADCAST_INPUT', 'text')],
        source: 'compiler/part2.rs:367-370'
    },
    // ==================== 声音 / 音乐菜单影子 opcode（旧工程兜底） ====================
    // 影子菜单本体被引擎当作字符串原语求值；显示层直接打印菜单原始值。
    sound_sounds_menu: {
        isAwait: false,
        path: ['menuValue'],
        slots: [input('SOUND_MENU', 'text')],
        source: 'primitives/mod.rs:487'
    },
    sound_beats_menu: {
        isAwait: false,
        path: ['menuValue'],
        slots: [input('BEATS', 'text')],
        source: 'primitives/mod.rs:488'
    },
    sound_effects_menu: {
        isAwait: false,
        path: ['menuValue'],
        slots: [input('EFFECT', 'text')],
        source: 'primitives/mod.rs:489'
    },
    music_menu_DRUM: {
        isAwait: false,
        path: ['menuValue'],
        slots: [input('DRUM', 'text')],
        source: 'primitives/mod.rs:457'
    },
    music_menu_INSTRUMENT: {
        isAwait: false,
        path: ['menuValue'],
        slots: [input('INSTRUMENT', 'text')],
        source: 'primitives/mod.rs:458'
    }
});

/**
 * 帽子映射表：打印成 `rt.<method>(实参, async () => {...})` 注册语句。
 */
const HAT_TABLE: Readonly<Record<string, HatEntry>> = Object.freeze({
    event_whenflagclicked: {
        method: 'whenFlagClicked',
        slots: [],
        source: 'compiler/part2.rs:13'
    },
    event_whenkeypressed: {
        method: 'whenKeyPressed',
        slots: [field('KEY_OPTION', 'value')],
        source: 'compiler/part2.rs:24-28'
    },
    event_whenthisspriteclicked: {
        method: 'whenThisSpriteClicked',
        slots: [],
        source: 'compiler/part2.rs:23'
    },
    event_whenstageclicked: {
        method: 'whenStageClicked',
        slots: [],
        source: 'compiler/part2.rs:23'
    },
    event_whenbackdropswitchesto: {
        method: 'whenBackdropSwitchesTo',
        slots: [field('BACKDROP', 'value')],
        source: 'compiler/part2.rs:20-22'
    },
    event_whenbroadcastreceived: {
        method: 'whenBroadcastReceived',
        slots: [field('BROADCAST_OPTION', 'value')],
        source: 'compiler/part2.rs:14-17'
    },
    control_start_as_clone: {
        method: 'whenCloneStarts',
        slots: [],
        source: 'compiler/part2.rs:18'
    },
    event_whengreaterthan: {
        method: 'whenGreaterThan',
        slots: [field('WHENGREATERTHANMENU', 'value'), input('VALUE')],
        source: 'compiler/part2.rs:19/31-41 与 primitives/sensing.rs:146-152'
    },
    event_whentouchingobject: {
        method: 'whenTouchingObject',
        slots: [input('TOUCHINGOBJECTMENU', 'text')],
        source: 'compiler/part2.rs:19/31-41'
    }
});

/**
 * 特殊语句形式映射表：固定写法由 emit-ts.ts 分支生成。
 */
const SPECIAL_TABLE: Readonly<Record<string, SpecialEntry>> = Object.freeze({
    control_if: {form: 'if', source: 'compiler/part2.rs:112-121'},
    control_if_else: {form: 'ifElse', source: 'compiler/part2.rs:122-138'},
    control_repeat: {form: 'repeat', source: 'compiler/part2.rs:139-153'},
    control_forever: {form: 'forever', source: 'compiler/part2.rs:194-202'},
    control_while: {form: 'while', source: 'compiler/part2.rs:154-167'},
    control_repeat_until: {form: 'repeatUntil', source: 'compiler/part2.rs:203-215'},
    control_wait_until: {form: 'waitFor', source: 'compiler/part2.rs:216-219'},
    control_wait: {form: 'wait', source: 'compiler/part2.rs:220-226'},
    control_for_each: {form: 'forEach', source: 'compiler/part2.rs:168-187'},
    control_stop: {form: 'stop', source: 'compiler/part2.rs:227-242'},
    control_delete_this_clone: {form: 'deleteThisClone', source: 'compiler/part2.rs:360-362'},
    control_all_at_once: {form: 'allAtOnce', source: 'compiler/part2.rs:188-193'},
    procedures_call: {form: 'procedureCall', source: 'compiler/part2.rs:371-390'},
    procedures_definition: {form: 'procedureDefinition', source: 'compiler/part2.rs:56-95'},
    argument_reporter_string_number: {
        form: 'argumentReporter',
        source: 'compiler/part2.rs:454-463'
    },
    argument_reporter_boolean: {form: 'argumentReporter', source: 'compiler/part2.rs:454-463'}
});

/**
 * 全量方言表（含别名展开后的只读视图）。
 */
const FULL_TABLE: Readonly<Record<string, DialectEntry>> = (() => {
    const table: Record<string, DialectEntry> = {};
    for (const [opcode, entry] of Object.entries(CALL_TABLE)) {
        table[opcode] = entry;
    }
    for (const [opcode, entry] of Object.entries(HAT_TABLE)) {
        table[opcode] = entry;
    }
    for (const [opcode, entry] of Object.entries(SPECIAL_TABLE)) {
        table[opcode] = entry;
    }
    return Object.freeze(table);
})();

/**
 * 查一个 opcode 的方言条目；`operators_*` 别名折叠到正名。
 *
 * @param opcode - Sb3 opcode。
 * @returns 条目；不在表里返回 undefined（由调用方打 TODO）。
 */
export function dialectOf(opcode: string): DialectEntry | undefined {
    return FULL_TABLE[OPERATOR_ALIASES[opcode] ?? opcode];
}

/**
 * 控制流的 SUBSTACK 输入键（C 形块体与第二分支）。
 */
export const SUBSTACK_INPUT = 'SUBSTACK';

/**
 * If/else 第二分支的输入键。
 */
export const SUBSTACK2_INPUT = 'SUBSTACK2';

/**
 * 停止选项的三种存储值（compiler/part2.rs:227-242）。
 */
export const STOP_ALL = 'all';
export const STOP_THIS_SCRIPT = 'this script';
export const STOP_OTHER_SCRIPTS = 'other scripts in sprite';
export const STOP_OTHER_SCRIPTS_STAGE = 'other scripts in stage';
