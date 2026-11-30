// TypeScript → 积木 JSON：代码视图的反向解析（C2 的解析器切片）。
//
// 只认 `emitTs` 生成的写法：`rt.xxx(...)` 调用、`await rt.wait(...)`、
// `for / while / if` 三种结构与 `toNumber(...)` 包装。用 TypeScript 的
// 语法树解析（不执行、不做类型检查），解析失败时给出位置。

import ts from 'typescript';

import type {Sb3Block, Sb3Blocks} from './emit-ts.ts';

/** 解析失败。 */
export class ParseError extends Error {
    /** 出错位置（行列）。 */
    readonly line: number;

    /**
     * @param message - 说明。
     * @param line - 行号（1 基）。
     */
    constructor(message: string, line: number) {
        super(`${message}（第 ${line} 行）`);
        this.name = 'ParseError';
        this.line = line;
    }
}

/** 一个函数对应的脚本。 */
export interface ParsedScript {
    /** 函数名。 */
    readonly functionName: string;
    /** 帽子块 ID。 */
    readonly hatId: string;
    /** 积木表。 */
    readonly blocks: Sb3Blocks;
}

/** 表达式模型（中间表示）。 */
type Expr =
    | {kind: 'num'; value: number}
    | {kind: 'str'; value: string}
    | {kind: 'bool'; value: boolean}
    | {kind: 'var'; name: string}
    | {kind: 'call'; path: string[]; args: Expr[]}
    | {kind: 'binary'; op: string; left: Expr; right: Expr}
    | {kind: 'unary'; op: string; operand: Expr}
    | {kind: 'reporter'; id: string};

/**
 * 解析由 `emitTs` 生成的 TypeScript。
 *
 * @param source - 源码。
 * @param fileName - 文件名（错误信息用）。
 * @returns 每个函数一个脚本。
 * @throws ParseError 遇到不认识的写法。
 */
export const parseTs = (source: string, fileName = 'emit.ts'): ParsedScript[] => {
    const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const builder = new BlockBuilder(file);
    const scripts: ParsedScript[] = [];
    for (const statement of file.statements) {
        if (!ts.isFunctionDeclaration(statement) || statement.name === undefined || statement.body === undefined) {
            continue;
        }
        scripts.push(parseFunction(builder, statement, file));
    }
    return scripts;
};

/**
 * 解析一个脚本函数。
 *
 * @param builder - 文件级构建器（ID 全局唯一，便于合并）。
 * @param fn - 函数声明。
 * @param file - 源文件（取行号）。
 * @returns 脚本。
 */
const parseFunction = (builder: BlockBuilder, fn: ts.FunctionDeclaration, file: ts.SourceFile): ParsedScript => {
    const functionName = fn.name?.text ?? '';
    // 函数名里的广播名被 slug 过；原始名字保留在 JSDoc 里。
    const comment = fn.getFullText(file);
    if (functionName.startsWith('procedure_')) {
        const definitionId = builder.createProcedureDefinition(functionName, fn, comment);
        const body = fn.body;
        if (body !== undefined) {
            builder.currentParams = procedureParamNames(fn);
            const first = builder.buildChain(body.statements, definitionId);
            builder.currentParams = [];
            const definition = builder.blocks[definitionId];
            if (first !== null && definition !== undefined) {
                definition.next = first;
            }
        }
        return {functionName, hatId: definitionId, blocks: builder.blocks};
    }
    builder.currentParams = [];
    const rawBroadcast = /当接收到广播「(.*?)」/.exec(comment)?.[1];
    const hatId = builder.createHat(functionName, fn, rawBroadcast);
    const body = fn.body;
    if (body !== undefined) {
        const first = builder.buildChain(body.statements, hatId);
        const hat = builder.blocks[hatId];
        if (first !== null && hat !== undefined) {
            hat.next = first;
        }
    }
    return {functionName, hatId, blocks: builder.blocks};
};

/**
 * 取自定义积木函数的参数名（跳过 `rt`）。
 *
 * @param fn - 函数声明。
 * @returns 参数名。
 */
const procedureParamNames = (fn: ts.FunctionDeclaration): string[] =>
    fn.parameters
        .map(parameter => (ts.isIdentifier(parameter.name) ? parameter.name.text : ''))
        .filter(name => name !== '' && name !== 'rt');

/** 积木表的构建器：负责 ID 生成、链接与嵌套。 */
class BlockBuilder {
    public readonly blocks: Record<string, Sb3Block> = {};
    public currentParams: string[] = [];
    private counter = 0;
    private readonly file: ts.SourceFile;
    private readonly procedures = new Map<string, {proccode: string; argNames: string[]; warp: boolean}>();

    public constructor(file: ts.SourceFile) {
        this.file = file;
    }

    /**
     * 新建帽子块。
     *
     * @param functionName - 函数名。
     * @param node - 函数声明（报错定位用）。
     * @param rawBroadcast - 广播原名（来自 JSDoc）。
     * @returns 帽子块 ID。
     */
    public createHat(functionName: string, node: ts.Node, rawBroadcast?: string): string {
        const base = functionName.replace(/_[0-9]+$/, '');
        const comment = node.getFullText(this.file);
        const id = this.nextId();
        if (base === 'greenFlag') {
            this.blocks[id] = this.block('event_whenflagclicked', {}, {}, true);
            return id;
        }
        if (base === 'whenCloneStarts') {
            this.blocks[id] = this.block('control_start_as_clone', {}, {}, true);
            return id;
        }
        if (base === 'whenTimer') {
            const threshold = /当计时器大于「(.*?)」/.exec(comment)?.[1] ?? '0';
            const menuId = this.nextId();
            this.blocks[menuId] = this.block(
                'event_whengreaterthanmenu',
                {},
                {WHENGREATERTHANMENU: ['TIMER', null]}
            );
            const menu = this.blocks[menuId];
            if (menu !== undefined) {
                menu.shadow = true;
            }
            this.blocks[id] = this.block(
                'event_whengreaterthan',
                {WHENGREATERTHANMENU: [1, menuId], VALUE: [1, [4, threshold]]},
                {},
                true
            );
            return id;
        }
        if (base.startsWith('whenBroadcast_')) {
            const name = rawBroadcast ?? base.slice('whenBroadcast_'.length);
            this.blocks[id] = this.block(
                'event_whenbroadcastreceived',
                {},
                {BROADCAST_OPTION: [name, name]},
                true
            );
            return id;
        }
        throw this.error(`不认识的脚本函数：${functionName}`, node);
    }

    /**
     * 构建语句链。
     *
     * @param statements - 语句数组。
     * @param parent - 父块 ID（帽子或控制块）。
     * @returns 链首块 ID；空链为 `null`。
     */
    public buildChain(statements: readonly ts.Statement[], parent: string): string | null {
        const ids: string[] = [];
        for (const statement of statements) {
            const id = this.buildStatement(statement);
            if (id !== null) {
                ids.push(id);
            }
        }
        for (let index = 0; index + 1 < ids.length; index += 1) {
            const current = this.blocks[ids[index] as string];
            if (current !== undefined) {
                current.next = ids[index + 1] ?? null;
            }
        }
        const first = ids[0] ?? null;
        if (first !== null) {
            const firstBlock = this.blocks[first];
            if (firstBlock !== undefined) {
                firstBlock.parent = parent;
            }
        }
        return first;
    }

    /**
     * 建自定义积木定义（含原型 mutation）。
     *
     * @param functionName - 函数名（`procedure_*`）。
     * @param fn - 函数声明。
     * @param comment - 函数前的注释（含 proccode 与 warp）。
     * @returns 定义块 ID。
     */
    public createProcedureDefinition(functionName: string, fn: ts.FunctionDeclaration, comment: string): string {
        const proccode = /自定义积木：(.*?)(?:（warp）)?\s*\*\//.exec(comment)?.[1]?.trim() ?? functionName;
        const warp = comment.includes('（warp）');
        const argNames = procedureParamNames(fn);
        const definitionId = this.nextId();
        const prototypeId = this.nextId();
        const mutation = {
            tagName: 'mutation',
            children: [],
            proccode,
            argumentids: JSON.stringify(argNames),
            argumentnames: JSON.stringify(argNames),
            argumentdefaults: JSON.stringify(argNames.map(() => '')),
            warp: String(warp)
        };
        this.blocks[definitionId] = this.block(
            'procedures_definition',
            {custom_block: [1, prototypeId]},
            {},
            true
        );
        this.blocks[prototypeId] = this.block('procedures_prototype', {}, {});
        const prototype = this.blocks[prototypeId];
        if (prototype !== undefined) {
            prototype.shadow = true;
            prototype.mutation = mutation;
        }
        const definition = this.blocks[definitionId];
        if (definition !== undefined) {
            definition.mutation = mutation;
        }
        this.procedures.set(functionName, {proccode, argNames, warp});
        void fn;
        return definitionId;
    }

    /**
     * 建一个块。
     *
     * @param opcode - opcode。
     * @param inputs - 输入。
     * @param fields - 字段。
     * @param topLevel - 是否顶层。
     * @returns 块 ID。
     */
    public block(
        opcode: string,
        inputs: Record<string, unknown[]>,
        fields: Record<string, [string, string | null]>,
        topLevel = false
    ): Sb3Block {
        return {opcode, next: null, parent: null, inputs, fields, topLevel};
    }

    /**
     * 生成下一个 ID 并占位。
     *
     * @returns 块 ID。
     */
    public nextId(): string {
        const id = `b${this.counter}`;
        this.counter += 1;
        this.blocks[id] = this.block('', {}, {});
        return id;
    }

    /**
     * 单条语句 → 块。
     *
     * @param statement - 语句。
     * @returns 块 ID；`await rt.yield()` 之类不产生块，返回 `null`。
     */
    private buildStatement(statement: ts.Statement): string | null {
        if (ts.isExpressionStatement(statement)) {
            return this.buildExpressionStatement(statement.expression);
        }
        if (ts.isForStatement(statement)) {
            return this.buildRepeat(statement);
        }
        if (ts.isWhileStatement(statement)) {
            return this.buildWhile(statement);
        }
        if (ts.isIfStatement(statement)) {
            return this.buildIf(statement);
        }
        if (ts.isDoStatement(statement)) {
            return this.buildRepeatUntil(statement);
        }
        throw this.error('不支持的语句', statement);
    }

    /**
     * 表达式语句（含 await 调用）→ 块。
     *
     * @param expression - 表达式。
     * @returns 块 ID 或 `null`。
     */
    private buildExpressionStatement(expression: ts.Expression): string | null {
        const call = unwrapAwait(expression);
        const path = call === null ? null : callPath(call.expression);
        if (call === null || path === null) {
            throw this.error('不支持的表达式语句', expression);
        }
        // 自定义积木调用的第一个实参是 `rt`，不参与表达式解析。
        const isProcedure = path.length === 1 && path[0]?.startsWith('procedure_');
        const argNodes = isProcedure ? call.arguments.slice(1) : call.arguments;
        const args = argNodes.map(argument => this.parseExpr(argument));
        const id = this.nextId();
        if (path.length === 1 && path[0]?.startsWith('procedure_')) {
            const procedure = this.procedures.get(path[0]);
            if (procedure === undefined) {
                throw this.error(`未找到自定义积木：${path[0]}`, call);
            }
            const inputs: Record<string, unknown[]> = {};
            for (const name of procedure.argNames) {
                const value = args.shift();
                if (value !== undefined) {
                    inputs[name] = this.inputOf(value);
                }
            }
            this.blocks[id] = this.block('procedures_call', inputs, {});
            const block = this.blocks[id];
            if (block !== undefined) {
                block.mutation = {
                    tagName: 'mutation',
                    children: [],
                    proccode: procedure.proccode,
                    argumentids: JSON.stringify(procedure.argNames),
                    argumentnames: JSON.stringify(procedure.argNames),
                    argumentdefaults: JSON.stringify(procedure.argNames.map(() => '')),
                    warp: String(procedure.warp)
                };
            }
            return id;
        }
        const key = path.join('.');
        switch (key) {
        case 'rt.yield':
            delete this.blocks[id];
            return null;
        case 'rt.moveSteps':
            return this.set(id, 'motion_movesteps', {STEPS: this.inputOf(args[0])}, {});
        case 'rt.turnRight':
            return this.set(id, 'motion_turnright', {DEGREES: this.inputOf(args[0])}, {});
        case 'rt.turnLeft':
            return this.set(id, 'motion_turnleft', {DEGREES: this.inputOf(args[0])}, {});
        case 'rt.goToXY':
            return this.set(id, 'motion_gotoxy', {X: this.inputOf(args[0]), Y: this.inputOf(args[1])}, {});
        case 'rt.changeX':
            return this.set(id, 'motion_changexby', {DX: this.inputOf(args[0])}, {});
        case 'rt.setX':
            return this.set(id, 'motion_setx', {X: this.inputOf(args[0])}, {});
        case 'rt.changeY':
            return this.set(id, 'motion_changeyby', {DY: this.inputOf(args[0])}, {});
        case 'rt.setY':
            return this.set(id, 'motion_sety', {Y: this.inputOf(args[0])}, {});
        case 'rt.pointInDirection':
            return this.set(id, 'motion_pointindirection', {DIRECTION: this.inputOf(args[0])}, {});
        case 'rt.say':
            return this.set(id, 'looks_say', {MESSAGE: this.inputOf(args[0])}, {});
        case 'rt.think':
            return this.set(id, 'looks_think', {MESSAGE: this.inputOf(args[0])}, {});
        case 'rt.switchCostume':
            return this.set(id, 'looks_switchcostumeto', {COSTUME: this.inputOf(args[0])}, {});
        case 'rt.nextCostume':
            return this.set(id, 'looks_nextcostume', {}, {});
        case 'rt.show':
            return this.set(id, 'looks_show', {}, {});
        case 'rt.hide':
            return this.set(id, 'looks_hide', {}, {});
        case 'rt.setSize':
            return this.set(id, 'looks_setsizeto', {SIZE: this.inputOf(args[0])}, {});
        case 'rt.changeSize':
            return this.set(id, 'looks_changesizeby', {CHANGE: this.inputOf(args[0])}, {});
        case 'rt.clearEffects':
            return this.set(id, 'looks_cleargraphiceffects', {}, {});
        case 'rt.setEffect':
            return this.set(
                id,
                'looks_seteffectto',
                {VALUE: this.inputOf(args[1])},
                {EFFECT: [this.stringArg(args[0]), null]}
            );
        case 'rt.changeEffect':
            return this.set(
                id,
                'looks_changeeffectby',
                {CHANGE: this.inputOf(args[1])},
                {EFFECT: [this.stringArg(args[0]), null]}
            );
        case 'rt.setRotationStyle':
            return this.set(id, 'motion_setrotationstyle', {}, {STYLE: [this.stringArg(args[0]), null]});
        case 'rt.goToFront':
            return this.set(id, 'looks_gotofrontback', {}, {FRONT_BACK: ['front', null]});
        case 'rt.goToBack':
            return this.set(id, 'looks_gotofrontback', {}, {FRONT_BACK: ['back', null]});
        case 'rt.moveForward':
            return this.set(
                id,
                'looks_goforwardbackwardlayers',
                {NUM: this.inputOf(args[0])},
                {FORWARD_BACKWARD: ['forward', null]}
            );
        case 'rt.moveBackward':
            return this.set(
                id,
                'looks_goforwardbackwardlayers',
                {NUM: this.inputOf(args[0])},
                {FORWARD_BACKWARD: ['backward', null]}
            );
        case 'rt.switchBackdrop':
            return this.set(id, 'looks_switchbackdropto', {BACKDROP: this.inputOf(args[0])}, {});
        case 'rt.nextBackdrop':
            return this.set(id, 'looks_nextbackdrop', {}, {});
        case 'rt.glideToXY':
            return this.set(
                id,
                'motion_glidesecstoxy',
                {SECS: this.inputOf(args[0]), X: this.inputOf(args[1]), Y: this.inputOf(args[2])},
                {}
            );
        case 'rt.pen.setColorParam':
            return this.set(
                id,
                'pen_setPenColorParamTo',
                {VALUE: this.inputOf(args[1])},
                {COLOR_PARAM: [this.stringArg(args[0]), null]}
            );
        case 'rt.pen.changeColorParam':
            return this.set(
                id,
                'pen_changePenColorParamBy',
                {VALUE: this.inputOf(args[1])},
                {COLOR_PARAM: [this.stringArg(args[0]), null]}
            );
        case 'rt.variables.set':
            return this.set(
                id,
                'data_setvariableto',
                {VALUE: this.inputOf(args[1])},
                {VARIABLE: [this.stringArg(args[0]), this.stringArg(args[0])]}
            );
        case 'rt.variables.change':
            return this.set(
                id,
                'data_changevariableby',
                {VALUE: this.inputOf(args[1])},
                {VARIABLE: [this.stringArg(args[0]), this.stringArg(args[0])]}
            );
        case 'rt.lists.add':
            return this.set(
                id,
                'data_addtolist',
                {ITEM: this.inputOf(args[1])},
                {LIST: [this.stringArg(args[0]), this.stringArg(args[0])]}
            );
        case 'rt.lists.remove':
            return this.set(
                id,
                'data_deleteoflist',
                {INDEX: this.inputOf(args[1])},
                {LIST: [this.stringArg(args[0]), this.stringArg(args[0])]}
            );
        case 'rt.lists.removeAll':
            return this.set(id, 'data_deletealloflist', {}, {LIST: [this.stringArg(args[0]), this.stringArg(args[0])]});
        case 'rt.lists.insert':
            return this.set(
                id,
                'data_insertatlist',
                {INDEX: this.inputOf(args[1]), ITEM: this.inputOf(args[2])},
                {LIST: [this.stringArg(args[0]), this.stringArg(args[0])]}
            );
        case 'rt.lists.replace':
            return this.set(
                id,
                'data_replaceitemoflist',
                {INDEX: this.inputOf(args[1]), ITEM: this.inputOf(args[2])},
                {LIST: [this.stringArg(args[0]), this.stringArg(args[0])]}
            );
        case 'rt.wait':
            return this.set(id, 'control_wait', {DURATION: this.inputOf(args[0])}, {});
        case 'rt.broadcastAndWait':
            return this.set(
                id,
                'event_broadcastandwait',
                {BROADCAST_INPUT: [1, [11, this.stringArg(args[0]), this.stringArg(args[0])]]},
                {}
            );
        case 'rt.createClone':
            return this.set(id, 'control_create_clone_of', {CLONE_OPTION: [1, [10, this.stringArg(args[0])]]}, {});
        case 'rt.deleteThisClone':
            return this.set(id, 'control_delete_this_clone', {}, {});
        case 'rt.stop':
            return this.set(id, 'control_stop', {}, {STOP_OPTION: [this.stringArg(args[0]), null]});
        case 'rt.broadcast':
            return this.set(
                id,
                'event_broadcast',
                {BROADCAST_INPUT: [1, [11, this.stringArg(args[0]), this.stringArg(args[0])]]},
                {}
            );
        case 'rt.ask':
            return this.set(id, 'sensing_askandwait', {QUESTION: this.inputOf(args[0])}, {});
        case 'rt.pen.down':
            return this.set(id, 'pen_penDown', {}, {});
        case 'rt.pen.up':
            return this.set(id, 'pen_penUp', {}, {});
        case 'rt.pen.clear':
            return this.set(id, 'pen_clear', {}, {});
        case 'rt.pen.setSize':
            return this.set(id, 'pen_setPenSizeTo', {SIZE: this.inputOf(args[0])}, {});
        case 'rt.pen.changeSize':
            return this.set(id, 'pen_changePenSizeBy', {SIZE: this.inputOf(args[0])}, {});
        default:
            throw this.error(`不支持的调用：${key}`, call);
        }
    }

    /**
     * 填写块内容。
     *
     * @param id - 块 ID。
     * @param opcode - opcode。
     * @param inputs - 输入。
     * @param fields - 字段。
     * @returns 块 ID。
     */
    private set(
        id: string,
        opcode: string,
        inputs: Record<string, unknown[]>,
        fields: Record<string, [string, string | null]>
    ): string {
        this.blocks[id] = this.block(opcode, inputs, fields);
        return id;
    }

    /**
     * `for (let i = 0; i < N; i += 1)` → 重复执行。
     *
     * @param statement - for 语句。
     * @returns 块 ID。
     */
    private buildRepeat(statement: ts.ForStatement): string {
        const condition = statement.condition;
        if (condition === undefined || !ts.isBinaryExpression(condition)) {
            throw this.error('重复执行的循环条件不认识', statement);
        }
        const times = this.parseExpr(condition.right);
        const id = this.nextId();
        const block = this.block('control_repeat', {TIMES: this.inputOf(times)}, {});
        this.blocks[id] = block;
        const body = statement.statement;
        if (ts.isBlock(body)) {
            const first = this.buildChain(body.statements.filter(item => !isYieldStatement(item)), id);
            if (first !== null) {
                block.inputs = {...block.inputs, SUBSTACK: [2, first]};
            }
        }
        return id;
    }

    /**
     * `while (true)` / `while (!(cond))` → 重复执行 / 等待直到。
     *
     * @param statement - while 语句。
     * @returns 块 ID。
     */
    private buildWhile(statement: ts.WhileStatement): string {
        const condition = statement.expression;
        if (condition.kind === ts.SyntaxKind.TrueKeyword) {
            const id = this.nextId();
            const block = this.block('control_forever', {}, {});
            this.blocks[id] = block;
            if (ts.isBlock(statement.statement)) {
                const first = this.buildChain(statement.statement.statements.filter(item => !isYieldStatement(item)), id);
                if (first !== null) {
                    block.inputs = {...block.inputs, SUBSTACK: [2, first]};
                }
            }
            return id;
        }
        const operand = unwrapNot(condition);
        if (operand === null) {
            throw this.error('等待直到的条件不认识', statement);
        }
        const id = this.nextId();
        this.blocks[id] = this.block('control_wait_until', {CONDITION: this.conditionInput(operand)}, {});
        return id;
    }

    /**
     * `do { ... } while (!(cond))` → 重复执行直到。
     *
     * @param statement - do 语句。
     * @returns 块 ID。
     */
    private buildRepeatUntil(statement: ts.DoStatement): string {
        const operand = unwrapNot(statement.expression);
        if (operand === null) {
            throw this.error('重复执行直到的条件不认识', statement);
        }
        const id = this.nextId();
        const block = this.block('control_repeat_until', {CONDITION: this.conditionInput(operand)}, {});
        this.blocks[id] = block;
        if (ts.isBlock(statement.statement)) {
            const first = this.buildChain(
                statement.statement.statements.filter(item => !isYieldStatement(item)),
                id
            );
            if (first !== null) {
                block.inputs = {...block.inputs, SUBSTACK: [2, first]};
            }
        }
        return id;
    }

    /**
     * if / if-else → 积木。
     *
     * @param statement - if 语句。
     * @returns 块 ID。
     */
    private buildIf(statement: ts.IfStatement): string {
        const condition = this.conditionInput(statement.expression);
        const id = this.nextId();
        const block = this.block(statement.elseStatement === undefined ? 'control_if' : 'control_if_else', {CONDITION: condition}, {});
        this.blocks[id] = block;
        if (ts.isBlock(statement.thenStatement)) {
            const first = this.buildChain(statement.thenStatement.statements, id);
            if (first !== null) {
                block.inputs = {...block.inputs, SUBSTACK: [2, first]};
            }
        }
        if (statement.elseStatement !== undefined && ts.isBlock(statement.elseStatement)) {
            const first = this.buildChain(statement.elseStatement.statements, id);
            if (first !== null) {
                block.inputs = {...block.inputs, SUBSTACK2: [2, first]};
            }
        }
        return id;
    }

    /**
     * 表达式 → 输入数组（字面量 / 变量 / 报告器块）。
     *
     * @param expr - 表达式。
     * @returns 压缩输入。
     */
    private inputOf(expr: Expr | undefined): unknown[] {
        if (expr === undefined) {
            return [1, [4, '0']];
        }
        switch (expr.kind) {
        case 'num':
            return [1, [4, formatNumber(expr.value)]];
        case 'str':
            return [1, [10, expr.value]];
        case 'bool':
            return [1, [10, expr.value ? 'true' : 'false']];
        case 'var':
            return [3, [12, expr.name, expr.name], [4, '0']];
        case 'reporter':
            return [3, expr.id];
        case 'binary':
        case 'unary':
        case 'call':
            return [3, this.reporterBlock(expr)];
        }
    }

    /**
     * 条件表达式 → `[2, 块]`。
     *
     * @param node - 表达式节点。
     * @returns 压缩输入。
     */
    private conditionInput(node: ts.Expression): unknown[] {
        const expr = this.parseExpr(node);
        return [2, this.reporterBlock(expr)];
    }

    /**
     * 表达式 → 报告器块。
     *
     * @param expr - 表达式。
     * @returns 块 ID。
     */
    private reporterBlock(expr: Expr): string {
        const id = this.nextId();
        switch (expr.kind) {
        case 'binary': {
            if (expr.op === '**') {
                // 发射器把「10 的 N 次方」写成 (10 ** N)。
                const right = expr.right;
                if (expr.left.kind !== 'num' || expr.left.value !== 10) {
                    throw this.error('只支持 10 的幂', this.file);
                }
                this.blocks[id] = this.block(
                    'operator_mathop',
                    {NUM: this.inputOf(right)},
                    {OPERATOR: ['10 ^', null]}
                );
                return id;
            }
            const opcode = binaryOpcode(expr.op);
            if (opcode === null) {
                throw this.error(`不支持的运算符：${expr.op}`, this.file);
            }
            const left = this.inputOf(expr.left);
            const right = this.inputOf(expr.right);
            const inputs: Record<string, unknown[]> =
                opcode === 'operator_and' || opcode === 'operator_or'
                    ? {OPERAND1: left, OPERAND2: right}
                    : {NUM1: left, NUM2: right};
            this.blocks[id] = this.block(opcode, inputs, {});
            return id;
        }
        case 'unary':
            this.blocks[id] = this.block('operator_not', {OPERAND: this.inputOf(expr.operand)}, {});
            return id;
        case 'call': {
            const key = expr.path.join('.');
            switch (key) {
            case 'rt.x':
                this.blocks[id] = this.block('motion_xposition', {}, {});
                return id;
            case 'rt.y':
                this.blocks[id] = this.block('motion_yposition', {}, {});
                return id;
            case 'rt.direction':
                this.blocks[id] = this.block('motion_direction', {}, {});
                return id;
            case 'rt.timer':
                this.blocks[id] = this.block('sensing_timer', {}, {});
                return id;
            case 'rt.answer':
                this.blocks[id] = this.block('sensing_answer', {}, {});
                return id;
            case 'rt.mouseX':
                this.blocks[id] = this.block('sensing_mousex', {}, {});
                return id;
            case 'rt.mouseY':
                this.blocks[id] = this.block('sensing_mousey', {}, {});
                return id;
            case 'rt.mouseDown':
                this.blocks[id] = this.block('sensing_mousedown', {}, {});
                return id;
            case 'rt.keyPressed':
                this.blocks[id] = this.block(
                    'sensing_keypressed',
                    {KEY_OPTION: [1, [10, this.stringArg(expr.args[0])]]},
                    {}
                );
                return id;
            case 'rt.distanceTo':
                this.blocks[id] = this.block(
                    'sensing_distanceto',
                    {DISTANCETOMENU: [1, [10, this.stringArg(expr.args[0])]]},
                    {}
                );
                return id;
            case 'rt.join':
                this.blocks[id] = this.block('operator_join', {
                    STRING1: this.inputOf(expr.args[0]),
                    STRING2: this.inputOf(expr.args[1])
                }, {});
                return id;
            case 'rt.letterOf':
                this.blocks[id] = this.block('operator_letter_of', {
                    LETTER: this.inputOf(expr.args[0]),
                    STRING: this.inputOf(expr.args[1])
                }, {});
                return id;
            case 'rt.length':
                this.blocks[id] = this.block('operator_length', {STRING: this.inputOf(expr.args[0])}, {});
                return id;
            case 'rt.contains':
                this.blocks[id] = this.block('operator_contains', {
                    STRING1: this.inputOf(expr.args[0]),
                    STRING2: this.inputOf(expr.args[1])
                }, {});
                return id;
            case 'rt.costumeNumber':
                this.blocks[id] = this.block('looks_costumenumbername', {}, {NUMBER_NAME: ['number', null]});
                return id;
            case 'rt.costumeName':
                this.blocks[id] = this.block('looks_costumenumbername', {}, {NUMBER_NAME: ['name', null]});
                return id;
            case 'rt.lists.item':
                this.blocks[id] = this.block(
                    'data_itemoflist',
                    {INDEX: this.inputOf(expr.args[1])},
                    {LIST: [this.stringArg(expr.args[0]), this.stringArg(expr.args[0])]}
                );
                return id;
            case 'rt.lists.length':
                this.blocks[id] = this.block(
                    'data_lengthoflist',
                    {},
                    {LIST: [this.stringArg(expr.args[0]), this.stringArg(expr.args[0])]}
                );
                return id;
            case 'rt.lists.contains':
                this.blocks[id] = this.block(
                    'data_listcontainsitem',
                    {ITEM: this.inputOf(expr.args[1])},
                    {LIST: [this.stringArg(expr.args[0]), this.stringArg(expr.args[0])]}
                );
                return id;
            case 'rt.lists.indexOf':
                this.blocks[id] = this.block(
                    'data_itemnumoflist',
                    {ITEM: this.inputOf(expr.args[1])},
                    {LIST: [this.stringArg(expr.args[0]), this.stringArg(expr.args[0])]}
                );
                return id;
            case 'rt.lists.contents':
                this.blocks[id] = this.block(
                    'data_listcontents',
                    {},
                    {LIST: [this.stringArg(expr.args[0]), this.stringArg(expr.args[0])]}
                );
                return id;
            case 'Math.round':
                this.blocks[id] = this.block('operator_round', {NUM: this.inputOf(expr.args[0])}, {});
                return id;
            default: {
                const mathOp = mathOperator(key);
                if (mathOp !== null) {
                    this.blocks[id] = this.block(
                        'operator_mathop',
                        {NUM: this.inputOf(expr.args[0])},
                        {OPERATOR: [mathOp, null]}
                    );
                    return id;
                }
                throw this.error(`不支持的报告器：${key}`, this.file);
            }
            }
        }
        default:
            throw this.error('条件需要布尔表达式', this.file);
        }
    }

    /**
     * TypeScript 表达式 → 中间表示。
     *
     * @param node - 表达式节点。
     * @returns 表达式。
     */
    private parseExpr(node: ts.Expression): Expr {
        if (ts.isParenthesizedExpression(node)) {
            return this.parseExpr(node.expression);
        }
        if (ts.isIdentifier(node)) {
            if (!this.currentParams.includes(node.text)) {
                throw this.error(`不认识的标识符：${node.text}`, node);
            }
            const id = this.nextId();
            this.blocks[id] = this.block('argument_reporter_string_number', {}, {VALUE: [node.text, null]});
            return {kind: 'reporter', id};
        }
        if (ts.isNumericLiteral(node)) {
            return {kind: 'num', value: Number(node.text)};
        }
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
            return {kind: 'str', value: node.text};
        }
        if (node.kind === ts.SyntaxKind.TrueKeyword) {
            return {kind: 'bool', value: true};
        }
        if (node.kind === ts.SyntaxKind.FalseKeyword) {
            return {kind: 'bool', value: false};
        }
        if (ts.isPrefixUnaryExpression(node)) {
            if (node.operator === ts.SyntaxKind.ExclamationToken) {
                return {kind: 'unary', op: '!', operand: this.parseExpr(node.operand)};
            }
            if (node.operator === ts.SyntaxKind.MinusToken) {
                const value = this.parseExpr(node.operand);
                if (value.kind === 'num') {
                    return {kind: 'num', value: -value.value};
                }
                throw this.error('不支持的一元负号', node);
            }
            throw this.error('不支持的一元运算', node);
        }
        if (ts.isBinaryExpression(node)) {
            const op = node.operatorToken.getText(this.file);
            return {
                kind: 'binary',
                op,
                left: this.parseExpr(node.left),
                right: this.parseExpr(node.right)
            };
        }
        if (ts.isCallExpression(node)) {
            const path = callPath(node.expression);
            if (path === null) {
                throw this.error('不支持的调用', node);
            }
            const args = node.arguments.map(argument => this.parseExpr(argument));
            // `toNumber(...)` 只是类型包装，拆掉。
            if (path.length === 1 && path[0] === 'toNumber') {
                const inner = args[0];
                if (inner === undefined) {
                    throw this.error('toNumber 需要参数', node);
                }
                return inner;
            }
            // `String(x)` 只是显示包装，拆掉。
            if (path.length === 1 && path[0] === 'String') {
                const inner = args[0];
                if (inner === undefined) {
                    throw this.error('String 需要参数', node);
                }
                return inner;
            }
            if (path.join('.') === 'rt.variables.get') {
                return {kind: 'var', name: this.stringArg(args[0])};
            }
            return {kind: 'call', path, args};
        }
        throw this.error('不支持的表达式', node);
    }

    /**
     * 取字符串字面量参数。
     *
     * @param expr - 表达式。
     * @returns 文本。
     */
    private stringArg(expr: Expr | undefined): string {
        if (expr?.kind === 'str') {
            return expr.value;
        }
        throw this.error('这里需要字符串字面量', this.file);
    }

    /**
     * 构造带行号的解析错误。
     *
     * @param message - 说明。
     * @param node - 位置节点。
     * @returns 错误。
     */
    private error(message: string, node: ts.Node | ts.SourceFile): ParseError {
        // `pos` 含前导 trivia，用真实起点才能给出准确行号。
        const start = ts.isSourceFile(node) ? 0 : node.getStart(this.file);
        const position = this.file.getLineAndCharacterOfPosition(start);
        return new ParseError(message, position.line + 1);
    }
}

/**
 * 拆掉 `await`，留下调用表达式。
 *
 * @param node - 表达式。
 * @returns 调用表达式或 `null`。
 */
const unwrapAwait = (node: ts.Expression): ts.CallExpression | null => {
    if (ts.isAwaitExpression(node)) {
        return ts.isCallExpression(node.expression) ? node.expression : null;
    }
    return ts.isCallExpression(node) ? node : null;
};

/**
 * 取属性访问链（如 `rt.variables.set`）。
 *
 * @param node - 表达式。
 * @returns 路径或 `null`。
 */
const callPath = (node: ts.Expression): string[] | null => {
    if (ts.isIdentifier(node)) {
        return [node.text];
    }
    if (ts.isPropertyAccessExpression(node)) {
        const left = callPath(node.expression);
        return left === null ? null : [...left, node.name.text];
    }
    return null;
};

/**
 * `!(x)` → x 的语法节点。
 *
 * @param node - 表达式。
 * @returns 内部表达式或 `null`。
 */
const unwrapNot = (node: ts.Expression): ts.Expression | null => {
    if (!ts.isPrefixUnaryExpression(node) || node.operator !== ts.SyntaxKind.ExclamationToken) {
        return null;
    }
    const operand = node.operand;
    return ts.isParenthesizedExpression(operand) ? operand.expression : operand;
};

/**
 * 是否是 `await rt.yield()`（循环里由生成器补的让出，不映射成积木）。
 *
 * @param statement - 语句。
 * @returns 是否。
 */
const isYieldStatement = (statement: ts.Statement): boolean => {
    if (!ts.isExpressionStatement(statement)) {
        return false;
    }
    const call = unwrapAwait(statement.expression);
    const path = call === null ? null : callPath(call.expression);
    return path?.join('.') === 'rt.yield';
};

/**
 * 二元运算符 → opcode。
 *
 * @param op - 运算符。
 * @returns opcode 或 `null`。
 */
const binaryOpcode = (op: string): string | null => {
    switch (op) {
    case '+':
        return 'operator_add';
    case '-':
        return 'operator_subtract';
    case '*':
        return 'operator_multiply';
    case '/':
        return 'operator_divide';
    case '%':
        return 'operator_mod';
    case '>':
        return 'operator_gt';
    case '<':
        return 'operator_lt';
    case '===':
        return 'operator_equals';
    case '&&':
        return 'operator_and';
    case '||':
        return 'operator_or';
    default:
        return null;
    }
};

/**
 * JS `Math.*` → Scratch 数学函数名。
 *
 * @param key - 形如 `Math.sqrt`。
 * @returns 官方操作名或 `null`。
 */
const mathOperator = (key: string): string | null => {
    switch (key) {
    case 'Math.abs':
        return 'abs';
    case 'Math.floor':
        return 'floor';
    case 'Math.ceil':
        return 'ceiling';
    case 'Math.sqrt':
        return 'sqrt';
    case 'Math.sin':
        return 'sin';
    case 'Math.cos':
        return 'cos';
    case 'Math.tan':
        return 'tan';
    case 'Math.asin':
        return 'asin';
    case 'Math.acos':
        return 'acos';
    case 'Math.atan':
        return 'atan';
    case 'Math.log':
        return 'ln';
    case 'Math.log10':
        return 'log';
    case 'Math.exp':
        return 'e ^';
    default:
        return null;
    }
};

/**
 * 数字字面量文本（与发射器一致）。
 *
 * @param value - 数值。
 * @returns 文本。
 */
const formatNumber = (value: number): string => String(value);
