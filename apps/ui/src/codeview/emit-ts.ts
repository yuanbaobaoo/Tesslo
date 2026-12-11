// 规范打印器：同一棵积木树只产生一份 TypeScript 文本。
//
// 规范性口径（N3-C0 §2.2 / §7「逐字节等价」）：
// - 固定 4 空格缩进、固定槽位顺序、固定调用路径（见 dialect.ts）；
// - 数字：整数不带小数点（`1.0` → `1`）、`-0` → `0`、非有限值打印
//   `Infinity` / `-Infinity` / `NaN`；无法解析的数字槽按引擎口径落 0；
// - 字符串：与 JSON 一致的转义（JSON.stringify）；
// - 本地与全局同名变量 / 列表：显示键带 `#ID` 后缀（见 script-graph.ts）；
// - 每条语句上方有块 ID 锚点注释 `// @b:<编码后的 ID>`（官方 ID 可能含
//   `| @ + /`，用 encodeURIComponent 编码），锚点行内跟随行内提示；
// - 未支持的积木不静默丢弃：语句位打 `// TODO 未支持的积木：<opcode>`，
//   表达式位打 `/* TODO 未支持的积木：<opcode> */ 0`。
// - 顶层但没接事件帽子的独立积木堆也发射（每堆包一个不被调用的 async 函数）：
//   运行时不执行这类堆，但代码视图必须显示，否则工作区摆着积木、代码面板却说
//   「没有积木脚本」。
//
// 生成物从不执行；Rust VM 是唯一执行器。

import {FILE_BANNER, RUNTIME_MODULE_TEXT} from './header.ts';
import {
    isHatEntry,
    isSpecialEntry,
    dialectOf,
    STOP_ALL,
    STOP_OTHER_SCRIPTS,
    STOP_OTHER_SCRIPTS_STAGE,
    STOP_THIS_SCRIPT,
    SUBSTACK2_INPUT,
    SUBSTACK_INPUT,
    type DialectSlot
} from './dialect.ts';
import {
    buildScriptGraph,
    fieldOf,
    inputBlockId,
    inputOf,
    procedureFunctionName,
    procedureOf,
    sanitizeIdentifier,
    slugify,
    type Sb3Block,
    type ScriptGraph,
    type Sb3Input
} from './script-graph.ts';

/**
 * 一个缩进层级。
 */
const INDENT = '    ';

/**
 * 运行时模块文件名（角色文件按相对路径 import 它）。
 */
const RUNTIME_MODULE_FILE_NAME = 'tesslo-runtime.ts';

/**
 * 运行时模块导出的值：import 行按这个顺序取用到的名字。
 */
const RUNTIME_VALUE_EXPORTS: readonly string[] = ['rt', 'toNumber', 'toBoolean', 'toString'];

/**
 * 运行时模块导出的类型：import 行按这个顺序取用到的名字（类型用 `type` 修饰）。
 */
const RUNTIME_TYPE_EXPORTS: readonly string[] = ['Value', 'TessloRuntime'];

/**
 * 行内提示占位符（块没有提示时锚点行只有 ID）。
 */
const TODO_PREFIX = 'TODO 未支持的积木：';

/**
 * 行内提示：块 ID → 布局结果里的本地化积木文案。
 */
export type EmitHints = Readonly<Record<string, string>>;

/**
 * 发射一个目标所需的输入。
 */
export interface EmitTargetInput {
    /**
     * 目标显示名。
     */
    readonly name: string;
    /**
     * 是否舞台。
     */
    readonly isStage?: boolean;
    /**
     * 积木表。
     */
    readonly blocks?: Readonly<Record<string, unknown>>;
    /**
     * 本目标变量（`id → [名, 值]`）。
     */
    readonly variables?: Readonly<Record<string, unknown>>;
    /**
     * 本目标列表（`id → [名, 项]`）。
     */
    readonly lists?: Readonly<Record<string, unknown>>;
    /**
     * 舞台 JSON（取全局变量 / 列表；舞台自身传 null）。
     */
    readonly stage?: {
        readonly variables?: Readonly<Record<string, unknown>>;
        readonly lists?: Readonly<Record<string, unknown>>;
    } | null;
    /**
     * 行内提示（`session.layoutBlocks` 的块文案）；缺省只打锚点。
     */
    readonly hints?: EmitHints;
}

/**
 * 一个发射结果文件。
 */
export interface EmittedCode {
    /**
     * 文件名（`<slug>.ts`）。
     */
    readonly fileName: string;
    /**
     * 全部文本（含固定头）。
     */
    readonly text: string;
}

/**
 * 发射过程中的共享上下文。
 */
interface EmitContext {
    /**
     * 代码视图。
     */
    readonly graph: ScriptGraph;
    /**
     * 行内提示。
     */
    readonly hints: EmitHints;
    /**
     * Proccode → 函数名。
     */
    readonly procedureNames: Map<string, string>;
    /**
     * 当前过程体内的参数名（argument_reporter 查这里）。
     */
    readonly paramNames: readonly string[];
    /**
     * 正文实际引用到的运行时模块导出名（决定 import 行的内容）。
     */
    readonly used: Set<string>;
    /**
     * 是否处在 `rt` 形参遮蔽作用域（过程体 / 独立堆体内）：那里的 `rt` 是形参，不是导入的值。
     */
    readonly rtShadowed: boolean;
}

/**
 * 发射一个目标的 TypeScript 文件。
 *
 * @param input - 目标输入。
 * @returns 文件名与文本。
 */
export function emitTargetFile(input: EmitTargetInput): EmittedCode {
    const graph = buildScriptGraph(
        {
            name: input.name,
            isStage: input.isStage,
            blocks: input.blocks,
            variables: input.variables,
            lists: input.lists
        },
        input.stage ?? null
    );
    const procedureNames = new Map<string, string>();
    for (const id of graph.procedureIds) {
        const signature = procedureOf(graph.blocks, id);
        if (signature !== null) {
            procedureNames.set(signature.proccode, procedureFunctionName(signature.proccode));
        }
    }
    const context: EmitContext = {
        graph,
        hints: input.hints ?? {},
        procedureNames,
        paramNames: [],
        used: new Set<string>(),
        rtShadowed: false
    };
    const body: string[] = [];
    emitProcedures(context, body);
    emitHats(context, body);
    emitLooseStacks(context, body);
    if (body.length === 0) {
        body.push(`// ${input.name}：没有积木脚本。`);
    }
    const importLine = buildRuntimeImport(context.used);
    const text = `${FILE_BANNER}\n${importLine}\n\n${body.join('\n')}\n`;
    return {fileName: codeFileNameOf(input.name, input.isStage === true), text};
}

/**
 * 发射一个工程（每个目标一个文件）。
 *
 * @param targets - 目标数组（project.json 的 targets）。
 * @param hintsByTarget - 目标名 → 行内提示；缺省没有提示。
 * @returns 文件列表。
 */
export function emitProjectFiles(
    targets: readonly EmitTargetInput[],
    hintsByTarget?: Readonly<Record<string, EmitHints>>
): EmittedCode[] {
    return [
        emitRuntimeModule(),
        ...targets.map(target => ({
            ...emitTargetFile({
                ...target,
                hints: hintsByTarget?.[target.name]
            })
        }))
    ];
}

/**
 * 发射运行时契约模块（`tesslo-runtime.ts`）。
 *
 * 角色文件不再内联这份声明：声明只有一处，角色文件 import 用到的名字即可。
 *
 * @returns 文件名与文本。
 */
export function emitRuntimeModule(): EmittedCode {
    return {fileName: RUNTIME_MODULE_FILE_NAME, text: RUNTIME_MODULE_TEXT};
}

/**
 * 生成运行时 import 行：只列正文真正引用到的名字。
 *
 * 漏名字会 tsc 报「找不到名字」，多名字会变成无用导入，所以判定必须与正文一致；判定在发射时打标记完成，锚点注释里的本地化提示不参与。
 *
 * @param used - 正文引用到的导出名。
 * @returns Import 行文本；正文没引用任何运行时名字时用 `export {}` 兜底，保证文件仍是模块。
 */
function buildRuntimeImport(used: ReadonlySet<string>): string {
    const parts: string[] = RUNTIME_VALUE_EXPORTS.filter(name => used.has(name));
    for (const name of RUNTIME_TYPE_EXPORTS) {
        if (used.has(name)) {
            parts.push(`type ${name}`);
        }
    }
    if (parts.length === 0) {
        // 正文没引用运行时也要保证文件是模块：多文件同编译时脚本作用域会撞名。
        return 'export {};';
    }
    return `import { ${parts.join(', ')} } from './tesslo-runtime';`;
}

/**
 * 记下正文引用到了运行时实例 `rt`。
 *
 * 过程体 / 独立堆体内的 `rt` 是形参（不是导入的值），那里不需要导入。
 *
 * @param context - 上下文。
 */
function markRuntimeInstance(context: EmitContext): void {
    if (!context.rtShadowed) {
        context.used.add('rt');
    }
}

/**
 * 目标 → 代码文件名（`<slug>.ts`）；舞台固定 `Stage.ts`，与角色重名不冲突。
 *
 * @param name - 目标名。
 * @param isStage - 是否舞台。
 * @returns 文件名。
 */
export function codeFileNameOf(name: string, isStage: boolean): string {
    if (isStage) {
        return 'Stage.ts';
    }
    const slug = slugify(name);
    return `${slug === 'Stage' ? 'Stage_sprite' : slug}.ts`;
}

/**
 * 发射自定义积木定义（先于事件脚本：调用方按名字引用）。
 *
 * @param context - 上下文。
 * @param out - 输出行。
 */
function emitProcedures(context: EmitContext, out: string[]): void {
    if (context.graph.procedureIds.length === 0) {
        return;
    }
    out.push('// 自定义积木');
    for (const id of context.graph.procedureIds) {
        emitProcedureDefinition(context, id, out);
    }
    out.push('');
}

/**
 * 发射一个过程定义。
 *
 * @param context - 上下文。
 * @param id - 定义块 ID。
 * @param out - 输出行。
 */
function emitProcedureDefinition(context: EmitContext, id: string, out: string[]): void {
    const definition = context.graph.blocks[id];
    if (definition === undefined) {
        return;
    }
    const signature = procedureOf(context.graph.blocks, id);
    if (signature === null) {
        // 缺 mutation 的残缺定义：按未知积木兜底，不静默丢弃。
        pushAnchor(context, id, out, 0);
        out.push(`${INDENT}// ${TODO_PREFIX}procedures_definition`);
        return;
    }
    // 参数名清洗并去重：中文参数名按仓库约定转英文标识符，撞名加序号。
    const used = new Set<string>();
    const params = signature.argumentNames.map(name => {
        let candidate = sanitizeIdentifier(name);
        let suffix = 2;
        while (used.has(candidate)) {
            candidate = `${sanitizeIdentifier(name)}${suffix}`;
            suffix += 1;
        }
        used.add(candidate);
        return candidate;
    });
    const headerParams = params.map(name => `${name}: Value`).join(', ');
    const signatureText =
        params.length === 0 ? 'rt: TessloRuntime' : `rt: TessloRuntime, ${headerParams}`;
    const fnName = context.procedureNames.get(signature.proccode) ?? 'proc_unknown';
    context.used.add('TessloRuntime');
    if (params.length > 0) {
        context.used.add('Value');
    }
    pushAnchor(context, id, out, 0);
    out.push(`async function ${fnName}(${signatureText}): Promise<void> {`);
    // 过程体内的 `rt` 是形参（不是导入的值），体内不再需要导入 `rt`。
    const inner: EmitContext = {...context, paramNames: params, rtShadowed: true};
    emitChain(inner, definition.next ?? null, 1, out);
    out.push('}');
    out.push('');
}

/**
 * 发射全部帽子脚本（注册语句形式）。
 *
 * @param context - 上下文。
 * @param out - 输出行。
 */
function emitHats(context: EmitContext, out: string[]): void {
    if (context.graph.hatIds.length === 0) {
        return;
    }
    out.push('// 事件脚本');
    for (const id of context.graph.hatIds) {
        const hat = context.graph.blocks[id];
        if (hat === undefined) {
            continue;
        }
        const entry = dialectOf(hat.opcode ?? '');
        pushAnchor(context, id, out, 0);
        if (entry === undefined || !isHatEntry(entry)) {
            out.push(`${INDENT}// ${TODO_PREFIX}${hat.opcode ?? ''}`);
            continue;
        }
        const args = entry.slots
            .map(slot => renderSlot(slot, hat, context))
            .concat('async () => {');
        markRuntimeInstance(context);
        out.push(`rt.${entry.method}(${args.join(', ')}`);
        emitChain(context, hat.next ?? null, 1, out);
        out.push('});');
        out.push('');
    }
}

/**
 * 发射独立积木堆（顶层但没接事件帽子的积木堆）。
 *
 * 运行时不执行这类堆（引擎只展开帽子脚本），但代码视图必须把它们显示出来，否则工作区明明摆着积木、代码面板却说「没有积木脚本」；每堆单独包一个不被调用的 async 函数，模块顶层不能出现
 * await / return，包起来后生成物才能单独过 `tsc --strict`。
 *
 * @param context - 上下文。
 * @param out - 输出行。
 */
function emitLooseStacks(context: EmitContext, out: string[]): void {
    if (context.graph.looseIds.length === 0) {
        return;
    }
    out.push('// 独立积木堆（没有事件帽子，不会自动运行）');
    let index = 0;
    for (const id of context.graph.looseIds) {
        const block = context.graph.blocks[id];
        if (block === undefined) {
            continue;
        }
        index += 1;
        context.used.add('TessloRuntime');
        out.push(`async function looseStack${index}(rt: TessloRuntime): Promise<void> {`);
        // 堆体内的 `rt` 是形参（不是导入的值），体内不再需要导入 `rt`。
        emitChain({...context, rtShadowed: true}, id, 1, out);
        out.push('}');
        out.push('');
    }
}

/**
 * 顺序发射一条语句链。
 *
 * @param context - 上下文。
 * @param first - 链首块 ID；null 结束。
 * @param indent - 缩进层级。
 * @param out - 输出行。
 */
function emitChain(
    context: EmitContext,
    first: string | null,
    indent: number,
    out: string[]
): void {
    let cursor = first;
    // 循环上限只是防御坏数据（next 成环）；正常脚本远小于它。
    for (let guard = 0; cursor !== null && guard < 10000; guard += 1) {
        const block = context.graph.blocks[cursor];
        if (block === undefined) {
            return;
        }
        emitStatement(context, cursor, block, indent, out);
        cursor = block.next ?? null;
    }
}

/**
 * 发射单条语句：锚点注释 + 语句行。
 *
 * @param context - 上下文。
 * @param id - 块 ID。
 * @param block - 积木。
 * @param indent - 缩进层级。
 * @param out - 输出行。
 */
function emitStatement(
    context: EmitContext,
    id: string,
    block: Sb3Block,
    indent: number,
    out: string[]
): void {
    const pad = INDENT.repeat(indent);
    const opcode = block.opcode ?? '';
    const entry = dialectOf(opcode);
    pushAnchor(context, id, out, indent);
    if (entry === undefined) {
        out.push(`${pad}// ${TODO_PREFIX}${opcode}`);
        return;
    }
    if (isHatEntry(entry)) {
        // 链中间的帽子不是合法脚本形态：按未知语句兜底。
        out.push(`${pad}// ${TODO_PREFIX}${opcode}`);
        return;
    }
    if (isSpecialEntry(entry)) {
        emitSpecial(context, id, block, entry.form, indent, out);
        return;
    }
    const call = renderCall(context, block, entry);
    out.push(`${pad}${entry.isAwait ? 'await ' : ''}${call};`);
}

/**
 * 发射特殊语句形式（控制流 / 过程定义 / 停止等固定写法）。
 *
 * @param context - 上下文。
 * @param id - 块 ID。
 * @param block - 积木。
 * @param form - 特殊形式名。
 * @param indent - 缩进层级。
 * @param out - 输出行。
 */
function emitSpecial(
    context: EmitContext,
    id: string,
    block: Sb3Block,
    form: string,
    indent: number,
    out: string[]
): void {
    const pad = INDENT.repeat(indent);
    const inner = indent + 1;
    switch (form) {
        case 'if': {
            out.push(`${pad}if (${renderCondition(context, block, 'CONDITION')}) {`);
            emitSubstack(context, block, SUBSTACK_INPUT, inner, out);
            out.push(`${pad}}`);
            return;
        }
        case 'ifElse': {
            out.push(`${pad}if (${renderCondition(context, block, 'CONDITION')}) {`);
            emitSubstack(context, block, SUBSTACK_INPUT, inner, out);
            out.push(`${pad}} else {`);
            emitSubstack(context, block, SUBSTACK2_INPUT, inner, out);
            out.push(`${pad}}`);
            return;
        }
        case 'repeat': {
            const times = renderSlot({key: 'TIMES', from: 'input', cast: 'number'}, block, context);
            // 循环上界统一包 toNumber：即使槽位是字面量，正文也用到这个转换函数。
            context.used.add('toNumber');
            out.push(`${pad}for (let __i = 0; __i < toNumber(${times}); __i += 1) {`);
            emitSubstack(context, block, SUBSTACK_INPUT, inner, out);
            markRuntimeInstance(context);
            out.push(`${pad}${INDENT}await rt.yield();`);
            out.push(`${pad}}`);
            return;
        }
        case 'forever': {
            out.push(`${pad}while (true) {`);
            emitSubstack(context, block, SUBSTACK_INPUT, inner, out);
            markRuntimeInstance(context);
            out.push(`${pad}${INDENT}await rt.yield();`);
            out.push(`${pad}}`);
            return;
        }
        case 'while': {
            out.push(`${pad}while (${renderCondition(context, block, 'CONDITION')}) {`);
            emitSubstack(context, block, SUBSTACK_INPUT, inner, out);
            markRuntimeInstance(context);
            out.push(`${pad}${INDENT}await rt.yield();`);
            out.push(`${pad}}`);
            return;
        }
        case 'repeatUntil': {
            out.push(`${pad}do {`);
            emitSubstack(context, block, SUBSTACK_INPUT, inner, out);
            markRuntimeInstance(context);
            out.push(`${pad}${INDENT}await rt.yield();`);
            out.push(`${pad}} while (!${renderCondition(context, block, 'CONDITION')});`);
            return;
        }
        case 'wait': {
            // 等待：首访让出一拍，到点完成（step.rs:580-602）。
            const secs = renderSlot(
                {key: 'DURATION', from: 'input', cast: 'number'},
                block,
                context
            );
            markRuntimeInstance(context);
            out.push(`${pad}await rt.wait(${secs});`);
            return;
        }
        case 'waitFor': {
            out.push(`${pad}while (!${renderCondition(context, block, 'CONDITION')}) {`);
            markRuntimeInstance(context);
            out.push(`${pad}${INDENT}await rt.yield();`);
            out.push(`${pad}}`);
            return;
        }
        case 'forEach': {
            // 引擎语义：从 1 数到 toNumber(VALUE)，每轮把当前值写进变量。
            const key = variableKey(context, fieldOf(block, 'VARIABLE'));
            const limit = renderSlot({key: 'VALUE', from: 'input', cast: 'number'}, block, context);
            // 循环上界统一包 toNumber：即使槽位是字面量，正文也用到这个转换函数。
            context.used.add('toNumber');
            out.push(`${pad}for (let __each = 1; __each <= toNumber(${limit}); __each += 1) {`);
            markRuntimeInstance(context);
            out.push(`${pad}${INDENT}rt.variables.set(${quote(key)}, __each);`);
            emitSubstack(context, block, SUBSTACK_INPUT, inner, out);
            out.push(`${pad}${INDENT}await rt.yield();`);
            out.push(`${pad}}`);
            return;
        }
        case 'stop': {
            // 三种存储值是三种语句（compiler/part2.rs:227-242）。
            const option = fieldOf(block, 'STOP_OPTION').value;
            if (option === STOP_ALL) {
                markRuntimeInstance(context);
                out.push(`${pad}rt.stopAll();`);
            } else if (option === STOP_THIS_SCRIPT) {
                out.push(`${pad}return;`);
            } else if (option === STOP_OTHER_SCRIPTS || option === STOP_OTHER_SCRIPTS_STAGE) {
                markRuntimeInstance(context);
                out.push(`${pad}rt.stopOtherScripts();`);
            } else {
                out.push(`${pad}// ${TODO_PREFIX}control_stop（未知选项：${option}）`);
            }
            return;
        }
        case 'deleteThisClone': {
            // 克隆删除是非局部终止：调用之后当前函数必须立即返回。
            markRuntimeInstance(context);
            out.push(`${pad}rt.deleteThisClone();`);
            out.push(`${pad}return;`);
            return;
        }
        case 'allAtOnce': {
            // Scratch 2 兼容：引擎把循环体原样内联，本块自身不产生代码行。
            emitSubstack(context, block, SUBSTACK_INPUT, indent, out);
            return;
        }
        case 'procedureCall': {
            // 按调用方 mutation 的 argument_ids 顺序取实参（part2.rs:371-390）。
            const mutation = block.mutation;
            const proccode = typeof mutation?.['proccode'] === 'string' ? mutation['proccode'] : '';
            const fnName =
                context.procedureNames.get(proccode) ?? `proc_${slugify(proccode)}_unknown`;
            const argumentIds = Array.isArray(mutation?.['argumentids'])
                ? (mutation['argumentids'] as readonly unknown[]).map(item => String(item))
                : parseIdsJson(mutation?.['argumentids']);
            const args = argumentIds
                .map(argumentId => inputOf(block, argumentId))
                .map(value => renderValue(value, context));
            const callArgs = args.length === 0 ? 'rt' : `rt, ${args.join(', ')}`;
            markRuntimeInstance(context);
            out.push(`${pad}await ${fnName}(${callArgs});`);
            return;
        }
        case 'procedureDefinition': {
            // 顶层定义在 emitProcedures 里发射；链中出现时按未知语句兜底。
            out.push(`${pad}// ${TODO_PREFIX}procedures_definition`);
            return;
        }
        case 'argumentReporter': {
            // 参数报告器脱离过程体没有意义：体内打印参数名，体外打 TODO。
            const rawName = fieldOf(block, 'VALUE').value;
            const name = context.paramNames.includes(sanitizeIdentifier(rawName))
                ? sanitizeIdentifier(rawName)
                : '';
            if (name === '') {
                out.push(`${pad}// ${TODO_PREFIX}${block.opcode ?? ''}（参数 ${rawName}）`);
            } else {
                out.push(`${pad}${name};`);
            }
            return;
        }
        default: {
            out.push(`${pad}// ${TODO_PREFIX}${block.opcode ?? ''}`);
        }
    }
    void id;
}

/**
 * 发射 C 形块的循环体；体末自动补一行空体注释。
 *
 * @param context - 上下文。
 * @param block - 积木。
 * @param key - SUBSTACK / SUBSTACK2。
 * @param indent - 缩进层级。
 * @param out - 输出行。
 */
function emitSubstack(
    context: EmitContext,
    block: Sb3Block,
    key: string,
    indent: number,
    out: string[]
): void {
    const bodyId = inputBlockId(block, key);
    if (bodyId === null) {
        out.push(`${INDENT.repeat(indent)}// （空）`);
        return;
    }
    emitChain(context, bodyId, indent, out);
}

/**
 * 渲染条件位：非字面量包 toBoolean；字面量按布尔 / 数字判定。
 *
 * @param context - 上下文。
 * @param block - 积木。
 * @param key - 条件输入键。
 * @returns 表达式文本。
 */
function renderCondition(context: EmitContext, block: Sb3Block, key: string): string {
    const value = inputOf(block, key);
    if (value.kind === 'empty') {
        return 'false';
    }
    return renderBooleanSlot(context, value);
}

/**
 * 渲染一条调用（语句或报告器共用）。
 *
 * @param context - 上下文。
 * @param block - 积木。
 * @param entry - 调用条目（需为 CallEntry）。
 * @returns 调用文本。
 */
function renderCall(
    context: EmitContext,
    block: Sb3Block,
    entry: NonNullable<ReturnType<typeof dialectOf>>
): string {
    if (isHatEntry(entry) || isSpecialEntry(entry)) {
        markRuntimeInstance(context);
        return `rt.noop(${quote(block.opcode ?? '')})`;
    }
    let path = entry.path;
    if (entry.branch !== undefined) {
        const value = fieldOf(block, entry.branch.field).value;
        path = entry.branch.paths[value] ?? path;
    }
    const args = entry.slots.map(slot => renderSlot(slot, block, context));
    markRuntimeInstance(context);
    // 引擎 no-op 的占位成员按声明要一个 opcode：槽位为空时补上，否则调用与契约对不上。
    if (path.length === 1 && path[0] === 'noop' && args.length === 0) {
        args.push(quote(block.opcode ?? ''));
    }
    return `rt.${path.join('.')}(${args.join(', ')})`;
}

/**
 * 按槽位口径渲染实参。
 *
 * @param slot - 槽位。
 * @param block - 积木。
 * @param context - 上下文。
 * @returns 实参文本。
 */
function renderSlot(slot: DialectSlot, block: Sb3Block, context: EmitContext): string {
    if (slot.from === 'field') {
        if (slot.cast === 'key') {
            return quote(variableKey(context, fieldOf(block, slot.key)));
        }
        // 下拉字段输出 sb3 原始存储值，不做界面标签映射。
        return quote(fieldOf(block, slot.key).value);
    }
    const value = inputOfBlockAware(block, slot.key);
    switch (slot.cast) {
        case 'number':
            return renderNumberSlot(value, context);
        case 'text':
            return renderTextSlot(value, context);
        case 'bool':
            return renderBooleanSlot(context, value);
        case 'index':
            markRuntimeInstance(context);
            return `rt.listIndex(${renderValue(value, context)})`;
        default:
            return renderValue(value, context);
    }
}

/**
 * 读输入；`looks_sayforsecs` / `looks_thinkforsecs` 的 TEXT 缺失时回退 MESSAGE（官方 sb3 用 TEXT，编辑器自建作品沿用
 * MESSAGE； compiler/part2.rs:336-348 两种键都认）。
 *
 * @param block - 积木。
 * @param key - 输入键。
 * @returns 输入值。
 */
function inputOfBlockAware(block: Sb3Block, key: string): Sb3Input {
    const value = inputOf(block, key);
    if (value.kind === 'empty' && key === 'TEXT') {
        return inputOf(block, 'MESSAGE');
    }
    return value;
}

/**
 * 数值槽：字面量按引擎口径格式化；菜单影子块按 toNumber(原始值) 打印； 其余非字面量包 toNumber；缺失为 0。
 *
 * @param value - 输入值。
 * @param context - 上下文。
 * @returns 表达式文本。
 */
function renderNumberSlot(value: Sb3Input, context: EmitContext): string {
    if (value.kind === 'literal') {
        return formatNumber(value);
    }
    if (value.kind === 'empty') {
        return '0';
    }
    if (value.kind === 'block') {
        const shadow = shadowLiteral(context, value.id);
        if (shadow !== null) {
            context.used.add('toNumber');
            return `toNumber(${shadow})`;
        }
    }
    context.used.add('toNumber');
    return `toNumber(${renderReporter(value, context)})`;
}

/**
 * 文本槽：字面量与菜单影子块都是字符串字面量，直接加引号； 其余非字面量包 toString；缺失为 ""。
 *
 * @param value - 输入值。
 * @param context - 上下文。
 * @returns 表达式文本。
 */
function renderTextSlot(value: Sb3Input, context: EmitContext): string {
    if (value.kind === 'literal') {
        return quote(value.text);
    }
    if (value.kind === 'empty') {
        return '""';
    }
    if (value.kind === 'block') {
        const shadow = shadowLiteral(context, value.id);
        if (shadow !== null) {
            return shadow;
        }
    }
    context.used.add('toString');
    return `toString(${renderReporter(value, context)})`;
}

/**
 * 菜单影子块 → 原始存储值的字符串字面量；不是影子块返回 null。
 *
 * @param context - 上下文。
 * @param id - 块 ID。
 * @returns 字面量文本或 null。
 */
function shadowLiteral(context: EmitContext, id: string): string | null {
    const block = context.graph.blocks[id];
    if (block === undefined || block.shadow !== true) {
        return null;
    }
    const fields = block.fields ?? {};
    const first = Object.values(fields)[0];
    if (Array.isArray(first)) {
        return quote(typeof first[0] === 'string' ? first[0] : String(first[0] ?? ''));
    }
    if (typeof first === 'string') {
        return quote(first);
    }
    return null;
}

/**
 * 布尔槽：非字面量包 toBoolean；字面量按布尔 / 数字 / 文本口径；缺失为 false。
 *
 * @param context - 上下文。
 * @param value - 输入值。
 * @returns 表达式文本。
 */
function renderBooleanSlot(context: EmitContext, value: Sb3Input): string {
    if (value.kind === 'empty') {
        return 'false';
    }
    if (value.kind === 'literal') {
        const typeCode = value.typeCode;
        if (typeCode === 9 || typeCode === 10 || typeCode === 11) {
            // 文本 / 颜色 / 广播名字面量进条件位：保留引擎 toBoolean 口径。
            context.used.add('toBoolean');
            return `toBoolean(${quote(value.text)})`;
        }
        const parsed = Number(value.text);
        if (Number.isFinite(parsed) && parsed === 0) {
            return 'false';
        }
        context.used.add('toBoolean');
        return `toBoolean(${formatNumber(value)})`;
    }
    context.used.add('toBoolean');
    return `toBoolean(${renderReporter(value, context)})`;
}

/**
 * 原样 Value 槽：字面量按类型码打印；变量输入取表键；其余渲染报告器。
 *
 * @param value - 输入值。
 * @param context - 上下文。
 * @returns 表达式文本。
 */
function renderValue(value: Sb3Input, context: EmitContext): string {
    if (value.kind === 'empty') {
        return '0';
    }
    if (value.kind === 'literal') {
        // 9 颜色 / 10 文本 / 11 广播名都按字符串字面量打印（build.rs:249-262）。
        return value.typeCode === 9 || value.typeCode === 10 || value.typeCode === 11
            ? quote(value.text)
            : formatNumber(value);
    }
    if (value.kind === 'variable') {
        markRuntimeInstance(context);
        return `rt.variables.get(${quote(context.graph.variables.keyOf(value.id, value.name))})`;
    }
    return renderReporter(value, context);
}

/**
 * 渲染积木引用（菜单影子块或报告器）。
 *
 * @param value - 输入值（必须是 block 引用）。
 * @param context - 上下文。
 * @returns 表达式文本。
 */
function renderReporter(value: Sb3Input, context: EmitContext): string {
    if (value.kind !== 'block') {
        // 非积木引用按引擎缺省口径落 0。
        return '0';
    }
    const block = context.graph.blocks[value.id];
    if (block === undefined) {
        return '0';
    }
    // 影子块（菜单）：shadow + 有字段，取第一个字段当原始存储值（part2.rs:445-452）。
    if (block.shadow === true) {
        const fields = block.fields ?? {};
        const first = Object.values(fields)[0];
        if (Array.isArray(first)) {
            return quote(typeof first[0] === 'string' ? first[0] : String(first[0] ?? ''));
        }
        if (typeof first === 'string') {
            return quote(first);
        }
        return '""';
    }
    const opcode = block.opcode ?? '';
    if (opcode === 'data_variable') {
        const field = fieldOf(block, 'VARIABLE');
        markRuntimeInstance(context);
        return `rt.variables.get(${quote(variableKey(context, field))})`;
    }
    if (opcode === 'data_listcontents') {
        const field = fieldOf(block, 'LIST');
        markRuntimeInstance(context);
        return `rt.lists.contents(${quote(variableKey(context, field))})`;
    }
    if (opcode === 'argument_reporter_string_number' || opcode === 'argument_reporter_boolean') {
        const name = sanitizeIdentifier(fieldOf(block, 'VALUE').value);
        if (context.paramNames.includes(name)) {
            return name;
        }
        return `/* ${TODO_PREFIX}argument_reporter（${fieldOf(block, 'VALUE').value}） */ 0`;
    }
    const entry = dialectOf(opcode);
    if (entry === undefined) {
        return `/* ${TODO_PREFIX}${opcode} */ 0`;
    }
    return renderCall(context, block, entry);
}

/**
 * 变量 / 列表字段 → 显示键（字段 ID 优先查表，重名带 #ID 后缀）。
 *
 * @param context - 上下文。
 * @param field - 字段。
 * @returns 显示键。
 */
function variableKey(
    context: EmitContext,
    field: {readonly value: string; readonly id: string | null}
): string {
    if (field.id !== null) {
        return context.graph.variables.keyOf(field.id, field.value);
    }
    // 没有 ID 的字段（旧工程）：按名字找表，找不到原样输出。
    return context.graph.variables.keyByName(field.value);
}

/**
 * 数字字面量 → 规范文本：整数不带 `.0`、`-0` → `0`、非有限用 `Infinity` / `-Infinity` / `NaN`；无法解析按引擎口径落 0。
 *
 * @param literal - 字面量输入。
 * @returns 数字文本。
 */
function formatNumber(literal: {readonly text: string}): string {
    const trimmed = literal.text.trim();
    // 引擎用 Rust f64 解析（build.rs number_of）：NaN / inf / infinity 是合法
    // 数字字面量，只有解析失败才回退 0。这里对齐同一口径。
    const lower = trimmed.toLowerCase();
    if (lower === 'nan' || lower === '+nan' || lower === '-nan') {
        return 'NaN';
    }
    if (lower === 'inf' || lower === 'infinity' || lower === '+inf' || lower === '+infinity') {
        return 'Infinity';
    }
    if (lower === '-inf' || lower === '-infinity') {
        return '-Infinity';
    }
    const parsed = Number(trimmed);
    if (trimmed === '' || Number.isNaN(parsed)) {
        return '0';
    }
    if (!Number.isFinite(parsed)) {
        return parsed > 0 ? 'Infinity' : '-Infinity';
    }
    // String(-0) === '0'，天然满足 -0 → 0；整数天然不带小数点。
    return String(parsed);
}

/**
 * 字符串字面量：与 JSON 一致的转义。
 *
 * @param value - 文本。
 * @returns 字面量。
 */
function quote(value: string): string {
    return JSON.stringify(value);
}

/**
 * 推锚点注释行：`// @b:<编码后的 ID>`，行内跟随行内提示。
 *
 * @param context - 上下文。
 * @param id - 块 ID。
 * @param out - 输出行。
 * @param indent - 缩进层级。
 */
function pushAnchor(context: EmitContext, id: string, out: string[], indent: number): void {
    const pad = INDENT.repeat(indent);
    const hint = context.hints[id]?.replace(/\s+/g, ' ').trim() ?? '';
    const encoded = encodeURIComponent(id);
    out.push(hint === '' ? `${pad}// @b:${encoded}` : `${pad}// @b:${encoded} ${hint}`);
}

/**
 * Mutation 的 argumentids：官方是字符串化 JSON 数组，旧工程可能是直接数组。
 *
 * @param raw - 原始值。
 * @returns 参数 ID 列表。
 */
function parseIdsJson(raw: unknown): readonly string[] {
    if (typeof raw === 'string') {
        try {
            const parsed: unknown = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed.map(item => String(item)) : [];
        } catch {
            return [];
        }
    }
    if (Array.isArray(raw)) {
        return raw.map(item => String(item));
    }
    return [];
}
