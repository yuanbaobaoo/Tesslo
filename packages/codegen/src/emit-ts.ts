// 积木 JSON → 可读 TypeScript（代码视图的第一版：核心积木的子集）。
//
// 设计取舍：
// - 生成物是"读得懂的执行顺序"，语义仍在核心；因此调用的是运行时契约
//   （`TessloRuntime`），而不是把数值语义抄一遍。
// - 每条语句上方保留源块 ID 与中文提示，供代码视图做行内注释与运行高亮。
// - 未支持的积木不会静默丢弃：生成一行 `// TODO` 注释，双视图后续补齐。

import {FILE_BANNER} from './header.ts';

/** sb3 积木（与 `packages/formats` 的压缩表示一致）。 */
export interface Sb3Block {
    /** opcode。 */
    opcode: string;
    /** 下一块。 */
    next?: string | null;
    /** 父块。 */
    parent?: string | null;
    /** 输入：名字 → 压缩数组。 */
    inputs?: Record<string, unknown[]>;
    /** 字段：名字 → [值, id]。 */
    fields?: Record<string, [string, string | null]>;
    /** 是否顶层。 */
    topLevel?: boolean;
    /** 是否影子块。 */
    shadow?: boolean;
    /** mutation。 */
    mutation?: Record<string, unknown>;
}

/** 积木表。 */
export type Sb3Blocks = Readonly<Record<string, Sb3Block>>;

/** sb3 目标（只用到代码生成需要的字段）。 */
export interface Sb3Target {
    /** 名称。 */
    readonly name: string;
    /** 是否舞台。 */
    readonly isStage?: boolean;
    /** 造型（生成"造型名"常量用）。 */
    readonly costumes?: ReadonlyArray<{name?: string}>;
    /** 积木。 */
    readonly blocks?: Sb3Blocks;
}

/** sb3 项目。 */
export interface Sb3Project {
    /** 目标。 */
    readonly targets: readonly Sb3Target[];
}

/** 一个生成文件。 */
export interface EmittedFile {
    /** 文件名（不含目录）。 */
    readonly name: string;
    /** 内容。 */
    readonly text: string;
}

/** 一行的缩进单位。 */
const INDENT = '    ';

/**
 * 把项目里的全部目标生成 TypeScript 文件。
 *
 * @param project - sb3 项目。
 * @returns 每个目标一个文件。
 */
export const emitTs = (project: Sb3Project): EmittedFile[] =>
    project.targets.map(target => {
        const body: string[] = [];
        emitTarget(target, body);
        const slug = slugify(target.name);
        return {
            name: `${slug}.ts`,
            text: `${FILE_BANNER}import {toNumber, type TessloRuntime, type Value} from './runtime';\n\n${body.join('\n')}\n`
        };
    });

/**
 * 生成一个目标的全部脚本函数。
 *
 * @param target - 目标。
 * @param out - 输出行。
 */
const emitTarget = (target: Sb3Target, out: string[]): void => {
    const blocks: Sb3Blocks = target.blocks ?? {};
    const scripts = Object.entries(blocks).filter(([, block]) => block.topLevel === true && block.shadow !== true);
    if (scripts.length === 0) {
        out.push(`// ${target.name}：没有脚本`);
        return;
    }
    // 自定义积木定义先输出：调用方按名字引用，读起来也更像正常代码。
    const definitions = scripts.filter(([, hat]) => hat.opcode === 'procedures_definition');
    const scriptsOnly = scripts.filter(([, hat]) => hat.opcode !== 'procedures_definition');
    for (const [id, definition] of definitions) {
        emitProcedureDefinition(blocks, id, definition, out);
    }
    let index = 0;
    for (const [id, hat] of scriptsOnly) {
        const name = functionName(hat, index);
        index += 1;
        out.push(`/** ${target.name}：${hatComment(blocks, hat)} */`);
        out.push(`export async function ${name}(rt: TessloRuntime): Promise<void> {`);
        const body: string[] = [];
        emitChain(blocks, hat.next ?? null, 1, body);
        if (body.length === 0) {
            out.push(`${INDENT}// 空的脚本`);
        } else {
            out.push(...body);
        }
        out.push('}');
        out.push('');
        void id;
    }
};

/**
 * 自定义积木定义 → 函数。
 *
 * @param blocks - 积木表。
 * @param id - 定义块 ID。
 * @param definition - 定义块。
 * @param out - 输出行。
 */
const emitProcedureDefinition = (
    blocks: Sb3Blocks,
    id: string,
    definition: Sb3Block,
    out: string[]
): void => {
    const info = procedureOfDefinition(blocks, definition);
    const params = info.argNames.map(sanitizeIdentifier);
    const signature = params.length === 0 ? 'rt: TessloRuntime' : `rt: TessloRuntime, ${params.map(name => `${name}: Value`).join(', ')}`;
    out.push(`/** 自定义积木：${info.proccode}${info.warp ? '（warp）' : ''} */`);
    out.push(`export async function ${procedureFunctionName(info.proccode)}(${signature}): Promise<void> {`);
    const body: string[] = [];
    emitChain(blocks, definition.next ?? null, 1, body, info.argNames.map(sanitizeIdentifier));
    if (body.length === 0) {
        out.push(`${INDENT}// 空的自定义积木`);
    } else {
        out.push(...body);
    }
    out.push('}');
    out.push('');
    void id;
};

/**
 * 读自定义积木定义的原型信息。
 *
 * @param blocks - 积木表。
 * @param definition - 定义块。
 * @returns 原型信息。
 */
const procedureOfDefinition = (
    blocks: Sb3Blocks,
    definition: Sb3Block
): {proccode: string; argIds: string[]; argNames: string[]; warp: boolean} => {
    const prototypeId = definition.inputs?.['custom_block']?.[1];
    const prototype = typeof prototypeId === 'string' ? blocks[prototypeId] : undefined;
    return procedureOfMutation(prototype?.mutation ?? definition.mutation);
};

/**
 * 读 mutation 里的过程信息。
 *
 * @param mutation - mutation 对象。
 * @returns 过程信息。
 */
const procedureOfMutation = (mutation: Readonly<Record<string, unknown>> | undefined): {
    proccode: string;
    argIds: string[];
    argNames: string[];
    warp: boolean;
} => {
    const proccode = typeof mutation?.['proccode'] === 'string' ? mutation['proccode'] : '';
    const parseArray = (value: unknown): string[] => {
        if (typeof value !== 'string') return [];
        try {
            const parsed: unknown = JSON.parse(value);
            return Array.isArray(parsed) ? parsed.map(item => String(item)) : [];
        } catch {
            return [];
        }
    };
    return {
        proccode,
        argIds: parseArray(mutation?.['argumentids']),
        argNames: parseArray(mutation?.['argumentnames']),
        warp: mutation?.['warp'] === 'true'
    };
};

/**
 * proccode → 函数名。
 *
 * @param proccode - 过程签名。
 * @returns 函数名。
 */
const procedureFunctionName = (proccode: string): string => `procedure_${slugify(proccode)}`;

/**
 * 参数名 → 合法标识符。
 *
 * @param name - 原始参数名。
 * @returns 标识符。
 */
const sanitizeIdentifier = (name: string): string => {
    const cleaned = name.replace(/[^A-Za-z0-9_$]/g, '_');
    if (cleaned === '' || /^[0-9]/.test(cleaned)) {
        return `arg_${cleaned}`;
    }
    return cleaned;
};

/**
 * 帽子 → 函数名。
 *
 * @param hat - 帽子块。
 * @param index - 序号（保证同名帽子不冲突）。
 * @returns 函数名。
 */
const functionName = (hat: Sb3Block, index: number): string => {
    const suffix = index === 0 ? '' : `_${index}`;
    switch (hat.opcode) {
    case 'event_whenflagclicked':
        return `greenFlag${suffix}`;
    case 'control_start_as_clone':
        return `whenCloneStarts${suffix}`;
    case 'event_whenbroadcastreceived': {
        const name = hat.fields?.['BROADCAST_OPTION']?.[0] ?? '';
        return `whenBroadcast_${slugify(name)}${suffix}`;
    }
    case 'event_whengreaterthan':
        return `whenTimer${suffix}`;
    case 'event_whenkeypressed': {
        const key = hat.fields?.['KEY_OPTION']?.[0] ?? '';
        return `whenKey_${slugify(key)}${suffix}`;
    }
    case 'event_whenthisspriteclicked':
        return `whenClicked${suffix}`;
    case 'event_whenstageclicked':
        return `whenStageClicked${suffix}`;
    default:
        return `script_${slugify(hat.opcode)}${suffix}`;
    }
};

/**
 * 帽子 → 中文说明。
 *
 * @param hat - 帽子块。
 * @returns 说明文本。
 */
const hatComment = (blocks: Sb3Blocks, hat: Sb3Block): string => {
    switch (hat.opcode) {
    case 'event_whenflagclicked':
        return '当绿旗被点击';
    case 'control_start_as_clone':
        return '当作为克隆体启动时';
    case 'event_whenbroadcastreceived':
        return `当接收到广播「${hat.fields?.['BROADCAST_OPTION']?.[0] ?? ''}」`;
    case 'event_whengreaterthan':
        // 阈值写进注释，回环时才能还原成帽子的 VALUE 输入。
        return `当计时器大于「${exprOfInput(blocks, hat.inputs?.['VALUE'], blocks, [])}」`;
    case 'event_whenkeypressed':
        return `当按下「${hat.fields?.['KEY_OPTION']?.[0] ?? ''}」`;
    case 'event_whenthisspriteclicked':
        return '当角色被点击';
    case 'event_whenstageclicked':
        return '当舞台被点击';
    default:
        return hat.opcode;
    }
};

/**
 * 展开一条语句链。
 *
 * @param blocks - 积木表。
 * @param first - 链首块 ID。
 * @param indent - 缩进层级。
 * @param out - 输出行。
 */
const emitChain = (
    blocks: Sb3Blocks,
    first: string | null,
    indent: number,
    out: string[],
    params: readonly string[] = []
): void => {
    let current = first;
    let guard = 0;
    while (current !== null && guard < 1000) {
        guard += 1;
        const block = blocks[current];
        if (block === undefined) {
            return;
        }
        emitStatement(blocks, current, block, indent, out, params);
        current = block.next ?? null;
    }
};

/**
 * 单条语句 → 代码行。
 *
 * @param blocks - 积木表。
 * @param id - 块 ID。
 * @param block - 积木。
 * @param indent - 缩进层级。
 * @param out - 输出行。
 */
const emitStatement = (
    blocks: Sb3Blocks,
    id: string,
    block: Sb3Block,
    indent: number,
    out: string[],
    params: readonly string[] = []
): void => {
    const pad = INDENT.repeat(indent);
    const inner = indent + 1;
    const args = (name: string): string => exprOfInput(blocks, block.inputs?.[name], blocks, params);
    const field = (name: string): string => block.fields?.[name]?.[0] ?? '';
    const nested = (name: string, body: string[]): void =>
        emitChain(blocks, inputBlockId(block.inputs?.[name]), inner, body, params);

    out.push(`${pad}// ${id} ${describe(block, field)}`);
    switch (block.opcode) {
    case 'motion_movesteps':
        out.push(`${pad}rt.moveSteps(${args('STEPS')});`);
        return;
    case 'motion_turnright':
        out.push(`${pad}rt.turnRight(${args('DEGREES')});`);
        return;
    case 'motion_turnleft':
        out.push(`${pad}rt.turnLeft(${args('DEGREES')});`);
        return;
    case 'motion_gotoxy':
        out.push(`${pad}rt.goToXY(${args('X')}, ${args('Y')});`);
        return;
    case 'motion_changexby':
        out.push(`${pad}rt.changeX(${args('DX')});`);
        return;
    case 'motion_setx':
        out.push(`${pad}rt.setX(${args('X')});`);
        return;
    case 'motion_changeyby':
        out.push(`${pad}rt.changeY(${args('DY')});`);
        return;
    case 'motion_sety':
        out.push(`${pad}rt.setY(${args('Y')});`);
        return;
    case 'motion_pointindirection':
        out.push(`${pad}rt.pointInDirection(${args('DIRECTION')});`);
        return;
    case 'motion_setrotationstyle':
        out.push(`${pad}rt.setRotationStyle(${quote(field('STYLE'))});`);
        return;
    case 'motion_glidesecstoxy':
        out.push(`${pad}await rt.glideToXY(${args('SECS')}, ${args('X')}, ${args('Y')});`);
        return;
    case 'motion_glideto':
        out.push(`${pad}await rt.glideToXY(${args('SECS')}, 0, 0); // TODO 目标位置`);
        return;
    case 'looks_gotofrontback':
        out.push(`${pad}${field('FRONT_BACK') === 'front' ? 'rt.goToFront()' : 'rt.goToBack()'};`);
        return;
    case 'looks_goforwardbackwardlayers':
        out.push(
            `${pad}${field('FORWARD_BACKWARD') === 'forward' ? 'rt.moveForward' : 'rt.moveBackward'}(${args('NUM')});`
        );
        return;
    case 'looks_say':
        out.push(`${pad}rt.say(${args('MESSAGE')});`);
        return;
    case 'looks_think':
        out.push(`${pad}rt.think(${args('MESSAGE')});`);
        return;
    case 'looks_switchcostumeto':
        out.push(`${pad}rt.switchCostume(${args('COSTUME')});`);
        return;
    case 'looks_nextcostume':
        out.push(`${pad}rt.nextCostume();`);
        return;
    case 'looks_show':
        out.push(`${pad}rt.show();`);
        return;
    case 'looks_hide':
        out.push(`${pad}rt.hide();`);
        return;
    case 'looks_setsizeto':
        out.push(`${pad}rt.setSize(${args('SIZE')});`);
        return;
    case 'looks_changesizeby':
        out.push(`${pad}rt.changeSize(${args('CHANGE')});`);
        return;
    case 'looks_seteffectto':
        out.push(`${pad}rt.setEffect(${quote(field('EFFECT'))}, ${args('VALUE')});`);
        return;
    case 'looks_changeeffectby':
        out.push(`${pad}rt.changeEffect(${quote(field('EFFECT'))}, ${args('CHANGE')});`);
        return;
    case 'looks_cleargraphiceffects':
        out.push(`${pad}rt.clearEffects();`);
        return;
    case 'looks_switchbackdropto':
        out.push(`${pad}rt.switchBackdrop(${args('BACKDROP')});`);
        return;
    case 'looks_nextbackdrop':
        out.push(`${pad}rt.nextBackdrop();`);
        return;
    case 'data_setvariableto':
        out.push(`${pad}rt.variables.set(${quote(field('VARIABLE'))}, ${args('VALUE')});`);
        return;
    case 'data_changevariableby':
        out.push(`${pad}rt.variables.change(${quote(field('VARIABLE'))}, ${args('VALUE')});`);
        return;
    case 'data_addtolist':
        out.push(`${pad}rt.lists.add(${quote(field('LIST'))}, ${args('ITEM')});`);
        return;
    case 'data_deleteoflist':
        out.push(`${pad}rt.lists.remove(${quote(field('LIST'))}, ${args('INDEX')});`);
        return;
    case 'data_deletealloflist':
        out.push(`${pad}rt.lists.removeAll(${quote(field('LIST'))});`);
        return;
    case 'data_insertatlist':
        out.push(`${pad}rt.lists.insert(${quote(field('LIST'))}, ${args('INDEX')}, ${args('ITEM')});`);
        return;
    case 'data_replaceitemoflist':
        out.push(`${pad}rt.lists.replace(${quote(field('LIST'))}, ${args('INDEX')}, ${args('ITEM')});`);
        return;
    case 'control_wait':
        out.push(`${pad}await rt.wait(${args('DURATION')});`);
        return;
    case 'control_repeat': {
        out.push(`${pad}for (let i = 0; i < toNumber(${args('TIMES')}); i += 1) {`);
        const body: string[] = [];
        nested('SUBSTACK', body);
        out.push(...body);
        out.push(`${pad}${INDENT}await rt.yield();`);
        out.push(`${pad}}`);
        return;
    }
    case 'control_forever': {
        out.push(`${pad}while (true) {`);
        const body: string[] = [];
        nested('SUBSTACK', body);
        out.push(...body);
        out.push(`${pad}${INDENT}await rt.yield();`);
        out.push(`${pad}}`);
        return;
    }
    case 'control_wait_until':
        out.push(`${pad}while (!(${args('CONDITION')})) {`);
        out.push(`${pad}${INDENT}await rt.yield();`);
        out.push(`${pad}}`);
        return;
    case 'control_repeat_until': {
        out.push(`${pad}do {`);
        const body: string[] = [];
        nested('SUBSTACK', body);
        out.push(...body);
        out.push(`${pad}${INDENT}await rt.yield();`);
        out.push(`${pad}} while (!(${args('CONDITION')}));`);
        return;
    }
    case 'control_create_clone_of':
        out.push(`${pad}rt.createClone(${args('CLONE_OPTION')});`);
        return;
    case 'control_delete_this_clone':
        out.push(`${pad}rt.deleteThisClone();`);
        return;
    case 'procedures_call': {
        const info = procedureOfMutation(block.mutation);
        const callArgs = info.argIds.map(argId => exprOfInput(blocks, block.inputs?.[argId], blocks, params));
        const suffix = callArgs.length > 0 ? `, ${callArgs.join(', ')}` : '';
        out.push(`${pad}await ${procedureFunctionName(info.proccode)}(rt${suffix});`);
        return;
    }
    case 'control_if': {
        out.push(`${pad}if (${args('CONDITION')}) {`);
        const body: string[] = [];
        nested('SUBSTACK', body);
        out.push(...body);
        out.push(`${pad}}`);
        return;
    }
    case 'control_if_else': {
        out.push(`${pad}if (${args('CONDITION')}) {`);
        const yes: string[] = [];
        nested('SUBSTACK', yes);
        out.push(...yes);
        out.push(`${pad}} else {`);
        const no: string[] = [];
        nested('SUBSTACK2', no);
        out.push(...no);
        out.push(`${pad}}`);
        return;
    }
    case 'control_stop': {
        const option = field('STOP_OPTION');
        out.push(`${pad}rt.stop(${quote(option)});`);
        return;
    }
    case 'event_broadcast':
        out.push(`${pad}rt.broadcast(${args('BROADCAST_INPUT')});`);
        return;
    case 'event_broadcastandwait':
        out.push(`${pad}await rt.broadcastAndWait(${args('BROADCAST_INPUT')});`);
        return;
    case 'sensing_askandwait':
        out.push(`${pad}await rt.ask(${args('QUESTION')});`);
        return;
    case 'pen_penDown':
        out.push(`${pad}rt.pen.down();`);
        return;
    case 'pen_penUp':
        out.push(`${pad}rt.pen.up();`);
        return;
    case 'pen_clear':
        out.push(`${pad}rt.pen.clear();`);
        return;
    case 'pen_setPenSizeTo':
        out.push(`${pad}rt.pen.setSize(${args('SIZE')});`);
        return;
    case 'pen_changePenSizeBy':
        out.push(`${pad}rt.pen.changeSize(${args('SIZE')});`);
        return;
    case 'pen_setPenColorParamTo':
        out.push(`${pad}rt.pen.setColorParam(${quote(field('COLOR_PARAM'))}, ${args('VALUE')});`);
        return;
    case 'pen_changePenColorParamBy':
        out.push(`${pad}rt.pen.changeColorParam(${quote(field('COLOR_PARAM'))}, ${args('VALUE')});`);
        return;
    default:
        out.push(`${pad}// TODO 未支持：${block.opcode}（${id}）`);
    }
};

/**
 * 语句的中文说明（代码视图的行内提示）。
 *
 * @param block - 积木。
 * @param field - 取字段值的函数。
 * @returns 说明文本。
 */
const describe = (block: Sb3Block, field: (name: string) => string): string => {
    switch (block.opcode) {
    case 'motion_movesteps':
        return '移动若干步';
    case 'motion_turnright':
        return '右转';
    case 'motion_turnleft':
        return '左转';
    case 'motion_gotoxy':
        return '移到坐标';
    case 'motion_changexby':
        return 'X 增加';
    case 'motion_setx':
        return '将 X 设为';
    case 'motion_changeyby':
        return 'Y 增加';
    case 'motion_sety':
        return '将 Y 设为';
    case 'motion_pointindirection':
        return '面向方向';
    case 'motion_setrotationstyle':
        return '旋转方式';
    case 'motion_glidesecstoxy':
        return '滑行到坐标';
    case 'motion_glideto':
        return '滑行到目标';
    case 'looks_gotofrontback':
        return field('FRONT_BACK') === 'front' ? '移到最前' : '移到最后';
    case 'looks_goforwardbackwardlayers':
        return '层序移动';
    case 'looks_say':
        return '说';
    case 'looks_think':
        return '思考';
    case 'looks_switchcostumeto':
        return '换成造型';
    case 'looks_nextcostume':
        return '下一个造型';
    case 'looks_show':
        return '显示';
    case 'looks_hide':
        return '隐藏';
    case 'looks_setsizeto':
        return '大小设为';
    case 'looks_changesizeby':
        return '大小增加';
    case 'looks_seteffectto':
        return '设置图形效果';
    case 'looks_changeeffectby':
        return '图形效果增减';
    case 'looks_cleargraphiceffects':
        return '清除图形效果';
    case 'looks_switchbackdropto':
        return '换成背景';
    case 'looks_nextbackdrop':
        return '下一个背景';
    case 'data_setvariableto':
        return `将变量「${field('VARIABLE')}」设为`;
    case 'data_changevariableby':
        return `变量「${field('VARIABLE')}」增加`;
    case 'data_addtolist':
        return `列表「${field('LIST')}」加入`;
    case 'data_deleteoflist':
        return `删除列表「${field('LIST')}」第几项`;
    case 'data_deletealloflist':
        return `清空列表「${field('LIST')}」`;
    case 'data_insertatlist':
        return `列表「${field('LIST')}」插入`;
    case 'data_replaceitemoflist':
        return `列表「${field('LIST')}」替换`;
    case 'control_wait':
        return '等待';
    case 'control_repeat':
        return '重复执行';
    case 'control_forever':
        return '重复执行（一直）';
    case 'control_wait_until':
        return '等待直到';
    case 'control_if':
        return '如果';
    case 'control_if_else':
        return '如果否则';
    case 'control_stop':
        return `停止（${field('STOP_OPTION')}）`;
    case 'event_broadcast':
        return '广播';
    case 'sensing_askandwait':
        return '询问并等待';
    case 'pen_penDown':
        return '落笔';
    case 'pen_penUp':
        return '抬笔';
    case 'pen_clear':
        return '清空画布';
    case 'pen_setPenSizeTo':
        return '画笔粗细设为';
    case 'pen_changePenSizeBy':
        return '画笔粗细增加';
    case 'pen_setPenColorParamTo':
        return `画笔${field('COLOR_PARAM')}设为`;
    case 'pen_changePenColorParamBy':
        return `画笔${field('COLOR_PARAM')}增加`;
    default:
        return block.opcode;
    }
};

/**
 * 输入 → 表达式文本。
 *
 * @param blocks - 积木表。
 * @param input - 压缩输入。
 * @returns 表达式文本。
 */
const exprOfInput = (
    blocks: Sb3Blocks,
    input: unknown[] | undefined,
    all: Sb3Blocks = blocks,
    params: readonly string[] = []
): string => {
    if (input === undefined) {
        return '0';
    }
    const payload = input[1];
    if (typeof payload === 'string') {
        return exprOfBlock(blocks, payload, all, params);
    }
    if (Array.isArray(payload)) {
        return exprOfPrimitive(payload as unknown[]);
    }
    return '0';
};

/**
 * 菜单/报告器块 → 表达式文本。
 *
 * @param blocks - 积木表。
 * @param id - 块 ID。
 * @returns 表达式文本。
 */
const exprOfBlock = (
    blocks: Sb3Blocks,
    id: string,
    all: Sb3Blocks = blocks,
    params: readonly string[] = []
): string => {
    const block = blocks[id];
    if (block === undefined) {
        return '0';
    }
    // 影子块（菜单）取第一个字段当字符串。
    if (block.shadow === true && block.fields !== undefined) {
        const first = Object.values(block.fields)[0];
        return first === undefined ? '0' : quote(first[0]);
    }
    const field = (name: string): string => block.fields?.[name]?.[0] ?? '';
    const input = (name: string): string => exprOfInput(blocks, block.inputs?.[name], all, params);
    const binary = (operator: string): string =>
        `(toNumber(${input('NUM1')}) ${operator} toNumber(${input('NUM2')}))`;
    switch (block.opcode) {
    case 'operator_add':
        return binary('+');
    case 'operator_subtract':
        return binary('-');
    case 'operator_multiply':
        return binary('*');
    case 'operator_divide':
        return binary('/');
    case 'operator_mod':
        return binary('%');
    case 'operator_gt':
        return binary('>');
    case 'operator_lt':
        return binary('<');
    case 'operator_equals':
        return `(toNumber(${input('NUM1')}) === toNumber(${input('NUM2')}))`;
    case 'operator_and':
        return `(${input('OPERAND1')} && ${input('OPERAND2')})`;
    case 'operator_or':
        return `(${input('OPERAND1')} || ${input('OPERAND2')})`;
    case 'operator_not':
        return `!(${input('OPERAND')})`;
    case 'operator_join':
        return `rt.join(${input('STRING1')}, ${input('STRING2')})`;
    case 'operator_letter_of':
        return `rt.letterOf(${input('LETTER')}, ${input('STRING')})`;
    case 'operator_length':
        return `rt.length(${input('STRING')})`;
    case 'operator_contains':
        return `rt.contains(${input('STRING1')}, ${input('STRING2')})`;
    case 'operator_round':
        return `Math.round(toNumber(${input('NUM')}))`;
    case 'operator_mathop':
        if (field('OPERATOR') === '10 ^') {
            return `(10 ** toNumber(${input('NUM')}))`;
        }
        return `Math.${mathFunction(field('OPERATOR'))}(toNumber(${input('NUM')}))`;
    case 'data_variable':
        return `rt.variables.get(${quote(firstField(block))})`;
    case 'data_itemoflist':
        return `rt.lists.item(${quote(firstField(block))}, ${input('INDEX')})`;
    case 'data_lengthoflist':
        return `rt.lists.length(${quote(firstField(block))})`;
    case 'data_listcontainsitem':
        return `rt.lists.contains(${quote(firstField(block))}, ${input('ITEM')})`;
    case 'data_itemnumoflist':
        return `rt.lists.indexOf(${quote(firstField(block))}, ${input('ITEM')})`;
    case 'data_listcontents':
        return `rt.lists.contents(${quote(firstField(block))})`;
    case 'motion_xposition':
        return 'rt.x()';
    case 'motion_yposition':
        return 'rt.y()';
    case 'motion_direction':
        return 'rt.direction()';
    case 'looks_costumenumbername':
        return field('NUMBER_NAME') === 'name' ? 'rt.costumeName()' : 'rt.costumeNumber()';
    case 'sensing_timer':
        return 'rt.timer()';
    case 'sensing_answer':
        return 'rt.answer()';
    case 'sensing_mousex':
        return 'rt.mouseX()';
    case 'sensing_mousey':
        return 'rt.mouseY()';
    case 'sensing_mousedown':
        return 'rt.mouseDown()';
    case 'sensing_distanceto':
        return `rt.distanceTo(${input('DISTANCETOMENU')})`;
    case 'argument_reporter_string_number':
    case 'argument_reporter_boolean': {
        const name = field('VALUE');
        const sanitized = sanitizeIdentifier(name);
        if (!params.includes(sanitized)) {
            return `0 /* TODO 不能定位参数 ${name} */`;
        }
        return sanitized;
    }
    case 'sensing_keypressed':
        return `rt.keyPressed(${input('KEY_OPTION')})`;
    default:
        return `0 /* TODO 未支持：${block.opcode}（${id}） */`;
    }
};

/**
 * 原始值 → 字面量。
 *
 * @param primitive - `[类型号, ...]`。
 * @returns 字面量文本。
 */
const exprOfPrimitive = (primitive: unknown[]): string => {
    const kind = primitive[0];
    if (typeof kind !== 'number') {
        return '0';
    }
    if (kind >= 4 && kind <= 8) {
        return formatNumber(Number(primitive[1]));
    }
    if (kind === 9) {
        return quote(String(primitive[1] ?? '#000000'));
    }
    if (kind === 10 || kind === 11) {
        return quote(String(primitive[1] ?? ''));
    }
    if (kind === 12) {
        return `rt.variables.get(${quote(String(primitive[1] ?? ''))})`;
    }
    if (kind === 13) {
        return `rt.lists.contents(${quote(String(primitive[1] ?? ''))})`;
    }
    return '0';
};

/**
 * 数字字面量：整数不带小数点，小数按 JS 表示。
 *
 * @param value - 数值。
 * @returns 文本。
 */
const formatNumber = (value: number): string => {
    if (!Number.isFinite(value)) {
        return value > 0 ? 'Infinity' : Number.isNaN(value) ? 'NaN' : '-Infinity';
    }
    if (Number.isInteger(value)) {
        return String(value);
    }
    return String(value);
};

/**
 * Scratch 数学函数名 → JS `Math.*`。
 *
 * @param name - 官方操作名。
 * @returns JS 函数名。
 */
const mathFunction = (name: string): string => {
    switch (name) {
    case 'abs':
        return 'abs';
    case 'floor':
        return 'floor';
    case 'ceiling':
        return 'ceil';
    case 'sqrt':
        return 'sqrt';
    case 'sin':
    case 'cos':
    case 'tan':
        return name;
    case 'asin':
        return 'asin';
    case 'acos':
        return 'acos';
    case 'atan':
        return 'atan';
    case 'ln':
        return 'log';
    case 'log':
        return 'log10';
    case 'e ^':
        return 'exp';
    default:
        return 'abs';
    }
};

/**
 * 取块的第一个字段值（变量 / 列表名）。
 *
 * @param block - 积木。
 * @returns 字段值。
 */
const firstField = (block: Sb3Block): string => {
    const first = block.fields === undefined ? undefined : Object.values(block.fields)[0];
    return first?.[0] ?? '';
};

/**
 * 字符串字面量（JSON 转义即可，生成的是 TypeScript）。
 *
 * @param value - 文本。
 * @returns 字面量。
 */
const quote = (value: string): string => JSON.stringify(value);

/**
 * 取输入的块 ID。
 *
 * @param input - 压缩输入。
 * @returns 块 ID；不是块引用时为 `null`。
 */
const inputBlockId = (input: unknown[] | undefined): string | null => {
    const payload = input?.[1];
    return typeof payload === 'string' ? payload : null;
};

/**
 * 文件名安全的 slug。
 *
 * @param text - 原始名称。
 * @returns slug。
 */
const slugify = (text: string): string => {
    const cleaned = text.trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    if (cleaned === '') {
        return 'item';
    }
    // 文件名以数字开头不好看，也不便于 import。
    return /^[0-9]/.test(cleaned) ? `item_${cleaned}` : cleaned;
};
