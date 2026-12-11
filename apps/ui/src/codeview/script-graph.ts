// sb3 积木树 → 代码视图的薄视图（源级 IR 口径，见 N3-C0 报告 §1.3）。
//
// `compiler::Instr` 是执行 IR，禁止从它生成代码；本模块只把
// `Target.blocks` 这棵积木树整理成发射器要用的形状：帽子脚本列表、
// 过程定义、变量/列表的「名→ID」表、广播名表。解析规则与引擎
// `core/src/engine/blocks/parse.rs` 与 `model/project/build.rs` 保持一致。

/**
 * Project.json 里一个积木的原始 JSON 形状（只取发射器关心的字段）。
 */
export interface Sb3Block {
    /**
     * Opcode。
     */
    readonly opcode?: string;
    /**
     * 下一块 ID。
     */
    readonly next?: string | null;
    /**
     * 父块 ID。
     */
    readonly parent?: string | null;
    /**
     * 输入：名字 → 压缩数组。
     */
    readonly inputs?: Readonly<Record<string, unknown>>;
    /**
     * 字段：名字 → [值, id?]。
     */
    readonly fields?: Readonly<Record<string, unknown>>;
    /**
     * 是否影子块。
     */
    readonly shadow?: boolean;
    /**
     * 是否顶层。
     */
    readonly topLevel?: boolean;
    /**
     * 自定义积木 mutation。
     */
    readonly mutation?: Readonly<Record<string, unknown>>;
}

/**
 * 一个目标的积木表。
 */
export type Sb3Blocks = Readonly<Record<string, Sb3Block>>;

/**
 * 解析后的输入：字面量（含类型码）。
 */
export interface InputLiteral {
    /**
     * 判别用类型。
     */
    readonly kind: 'literal';
    /**
     * 字面量文本（sb3 原始存储文本）。
     */
    readonly text: string;
    /**
     * Sb3 类型码：4-8 数字、9 颜色、10 文本、11 广播名。
     */
    readonly typeCode: number;
}

/**
 * 解析后的输入：积木引用（菜单影子块或报告器）。
 */
export interface InputBlockId {
    /**
     * 判别用类型。
     */
    readonly kind: 'block';
    /**
     * 被引用积木的 ID。
     */
    readonly id: string;
}

/**
 * 解析后的输入：变量引用（`[12, 名字, ID]`）。
 */
export interface InputVariable {
    /**
     * 判别用类型。
     */
    readonly kind: 'variable';
    /**
     * 变量名（显示用）。
     */
    readonly name: string;
    /**
     * 变量 ID（引擎按 ID 存取）。
     */
    readonly id: string;
}

/**
 * 解析后的输入：空。
 */
export interface InputEmpty {
    /**
     * 判别用类型。
     */
    readonly kind: 'empty';
}

/**
 * 解析后的输入值。
 */
export type Sb3Input = InputLiteral | InputBlockId | InputVariable | InputEmpty;

/**
 * 解析后的字段：下拉/变量字段文本与可选 ID。
 */
export interface Sb3Field {
    /**
     * 字段存储值（sb3 原始值，不是界面标签）。
     */
    readonly value: string;
    /**
     * 字段 ID（变量 / 列表 / 广播有；普通菜单为 null）。
     */
    readonly id: string | null;
}

/**
 * 一个目标里变量或列表的条目。
 */
export interface NamedEntry {
    /**
     * 用户可见名。
     */
    readonly name: string;
    /**
     * 存储 ID。
     */
    readonly id: string;
    /**
     * 作用域：角色本地或舞台全局。
     */
    readonly scope: 'local' | 'global';
}

/**
 * 「名 → ID」表：发射器把变量/列表打印成稳定显示键； 本地与全局同名时会撞名，键加 `#ID` 后缀消歧（键始终可逆）。
 */
export class NameTable {
    /**
     * ID → 条目。
     */
    private readonly byId: Map<string, NamedEntry>;

    /**
     * 出现过重名的显示名集合（两个不同 ID 同名即视为重名）。
     */
    private readonly ambiguousNames: Set<string>;

    /**
     * 建表。
     *
     * @param entries - 本地与全局条目（本地优先）。
     */
    constructor(entries: readonly NamedEntry[]) {
        this.byId = new Map();
        const nameCounts = new Map<string, number>();
        for (const entry of entries) {
            this.byId.set(entry.id, entry);
            nameCounts.set(entry.name, (nameCounts.get(entry.name) ?? 0) + 1);
        }
        this.ambiguousNames = new Set(
            [...nameCounts.entries()].filter(([, count]) => count > 1).map(([name]) => name)
        );
    }

    /**
     * ID → 显示键；重名时带 `#ID` 后缀，未知 ID 回退为 `名#ID`。
     *
     * @param id - 变量 / 列表 ID。
     * @param fallbackName - 查不到 ID 时的回退名。
     * @returns 显示键。
     */
    keyOf(id: string, fallbackName: string): string {
        const entry = this.byId.get(id);
        const name = entry?.name ?? fallbackName;
        if (name === '') {
            return id;
        }
        if (entry === undefined || this.ambiguousNames.has(name)) {
            return `${name}#${id}`;
        }
        return name;
    }

    /**
     * 是否包含某 ID。
     *
     * @param id - 变量 / 列表 ID。
     * @returns 存在为真。
     */
    has(id: string): boolean {
        return this.byId.has(id);
    }

    /**
     * 按名字给显示键（旧工程字段缺 ID 的兜底）：没有 ID 就无法精确区分 同名条目，诚实返回名字本身。
     *
     * @param name - 变量 / 列表名。
     * @returns 显示键。
     */
    keyByName(name: string): string {
        return name;
    }
}

/**
 * 自定义积木定义信息（procedures_definition + prototype mutation）。
 */
export interface ProcedureSignature {
    /**
     * 定义块 ID。
     */
    readonly definitionId: string;
    /**
     * 原型块 ID（影子）。
     */
    readonly prototypeId: string | null;
    /**
     * 过程码（含 %s / %b 占位）。
     */
    readonly proccode: string;
    /**
     * 参数 ID（与调用方输入键一致）。
     */
    readonly argumentIds: readonly string[];
    /**
     * 参数名（用户命名，打印前再清洗）。
     */
    readonly argumentNames: readonly string[];
    /**
     * 是否「运行时不刷新」。
     */
    readonly warp: boolean;
}

/**
 * 一个角色的代码视图。
 */
export interface ScriptGraph {
    /**
     * 目标显示名。
     */
    readonly targetName: string;
    /**
     * 是否舞台。
     */
    readonly isStage: boolean;
    /**
     * 原始积木表（插入序遍历用 Object.keys）。
     */
    readonly blocks: Sb3Blocks;
    /**
     * 顶层帽子 ID（插入序）。
     */
    readonly hatIds: readonly string[];
    /**
     * 顶层过程定义 ID（插入序）。
     */
    readonly procedureIds: readonly string[];
    /**
     * 顶层独立积木堆 ID（插入序）：没有事件帽子，运行时不自动执行。
     */
    readonly looseIds: readonly string[];
    /**
     * 变量表（本地 + 全局）。
     */
    readonly variables: NameTable;
    /**
     * 列表表（本地 + 全局）。
     */
    readonly lists: NameTable;
    /**
     * 广播名表（出现序去重）。
     */
    readonly broadcastNames: readonly string[];
}

/**
 * Sb3 目标里变量/列表的存储形状：`id → [名, 值/项]`。
 */
type DataMap = Readonly<Record<string, unknown>> | undefined;

/**
 * 解析输入数组：`[1, [4, "10"]]` / `[2, "id"]` / `[3, "id", [10, ""]]` / `[12, "名", "ID"]`；与引擎 build.rs 的
 * read_input 对齐。
 *
 * @param raw - 原始输入值。
 * @returns 解析结果。
 */
export function parseSb3Input(raw: unknown): Sb3Input {
    if (!Array.isArray(raw)) {
        return {kind: 'empty'};
    }
    // 变量输入：[12, 名字, ID]，第二项是字符串但不能当积木 ID。
    if (raw[0] === 12) {
        const id = typeof raw[2] === 'string' ? raw[2] : '';
        if (id === '') {
            return {kind: 'empty'};
        }
        const name = typeof raw[1] === 'string' ? raw[1] : '';
        return {kind: 'variable', name, id};
    }
    const payload = raw[1];
    if (typeof payload === 'string') {
        return {kind: 'block', id: payload};
    }
    if (Array.isArray(payload)) {
        const typeCode = typeof payload[0] === 'number' ? payload[0] : 10;
        const text =
            typeof payload[1] === 'string'
                ? payload[1]
                : typeof payload[1] === 'number'
                  ? String(payload[1])
                  : '';
        return {kind: 'literal', text, typeCode};
    }
    return {kind: 'empty'};
}

/**
 * 解析字段：`[值, id?]` 或直接字符串。
 *
 * @param raw - 原始字段值。
 * @returns 字段。
 */
export function parseSb3Field(raw: unknown): Sb3Field {
    if (Array.isArray(raw)) {
        const value = typeof raw[0] === 'string' ? raw[0] : String(raw[0] ?? '');
        const id = typeof raw[1] === 'string' ? raw[1] : null;
        return {value, id};
    }
    if (typeof raw === 'string') {
        return {value: raw, id: null};
    }
    return {value: '', id: null};
}

/**
 * 读积木的一个字段。
 *
 * @param block - 积木。
 * @param key - 字段键。
 * @returns 字段；缺失返回空字段。
 */
export function fieldOf(block: Sb3Block, key: string): Sb3Field {
    const raw = block.fields?.[key];
    return raw === undefined ? {value: '', id: null} : parseSb3Field(raw);
}

/**
 * 读积木的一个输入。
 *
 * @param block - 积木。
 * @param key - 输入键。
 * @returns 输入；缺失返回空。
 */
export function inputOf(block: Sb3Block, key: string): Sb3Input {
    const raw = block.inputs?.[key];
    return raw === undefined ? {kind: 'empty'} : parseSb3Input(raw);
}

/**
 * 读积木输入引用的子积木 ID；不是积木引用时为 null。
 *
 * @param block - 积木。
 * @param key - 输入键。
 * @returns 子积木 ID 或 null。
 */
export function inputBlockId(block: Sb3Block, key: string): string | null {
    const value = inputOf(block, key);
    return value.kind === 'block' ? value.id : null;
}

/**
 * 读自定义积木定义的原型签名。
 *
 * @param blocks - 积木表。
 * @param definitionId - 定义块 ID。
 * @returns 签名；缺原型 / mutation 时为 null。
 */
export function procedureOf(blocks: Sb3Blocks, definitionId: string): ProcedureSignature | null {
    const definition = blocks[definitionId];
    if (definition === undefined) {
        return null;
    }
    const prototypeId = inputBlockId(definition, 'custom_block');
    const prototype = prototypeId === null ? undefined : blocks[prototypeId];
    const mutation = prototype?.mutation ?? definition.mutation;
    if (mutation === undefined) {
        return null;
    }
    const proccode = typeof mutation['proccode'] === 'string' ? mutation['proccode'] : '';
    if (proccode === '') {
        return null;
    }
    return {
        definitionId,
        prototypeId: prototypeId ?? null,
        proccode,
        argumentIds: parseStringArray(mutation['argumentids']),
        argumentNames: parseStringArray(mutation['argumentnames']),
        warp: mutation['warp'] === true || mutation['warp'] === 'true'
    };
}

/**
 * Mutation 里的字符串化 JSON 数组 → string[]；也接受直接数组。
 *
 * @param raw - 原始值。
 * @returns 字符串数组。
 */
function parseStringArray(raw: unknown): readonly string[] {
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

/**
 * 把 sb3 的 variables / lists 对象整理成条目。
 *
 * @param data - `id → [名, 值]` 表。
 * @param scope - 作用域。
 * @returns 条目列表。
 */
function collectEntries(data: DataMap, scope: 'local' | 'global'): NamedEntry[] {
    const entries: NamedEntry[] = [];
    if (data === undefined) {
        return entries;
    }
    for (const [id, raw] of Object.entries(data)) {
        if (!Array.isArray(raw)) {
            continue;
        }
        const name = typeof raw[0] === 'string' ? raw[0] : '';
        entries.push({name, id, scope});
    }
    return entries;
}

/**
 * Proccode → 稳定函数名：`proc_<slug>_<hash>`；slug 保留可读性， hash 保证「jump %s」与「jump %b」这类同 slug 签名不撞名。
 *
 * @param proccode - 过程码。
 * @returns 函数名。
 */
export function procedureFunctionName(proccode: string): string {
    return `proc_${slugify(stripPlaceholders(proccode))}_${fnv1aHex(proccode)}`;
}

/**
 * 去掉 proccode 里的 %s / %b / %n 占位。
 *
 * @param proccode - 过程码。
 * @returns 纯文本。
 */
function stripPlaceholders(proccode: string): string {
    return proccode.replace(/%[snb]/g, ' ');
}

/**
 * FNV-1a 32 位哈希的十六进制（8 位）。
 *
 * @param text - 文本。
 * @returns 哈希。
 */
function fnv1aHex(text: string): string {
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * 文本 → 安全标识符片段（非字母数字折叠成下划线）。
 *
 * @param text - 原始文本。
 * @returns Slug；空文本回退 `item`。
 */
export function slugify(text: string): string {
    const cleaned = text
        .trim()
        .replace(/[^A-Za-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '');
    if (cleaned === '') {
        return 'item';
    }
    return /^[0-9]/.test(cleaned) ? `item_${cleaned}` : cleaned;
}

/**
 * TS 保留字、发射器保留名与运行时模块导出的名字；参数/函数名避开它们。
 *
 * 运行时模块的名字要一起避开：参数名撞上 `rt` / `toNumber` 会遮蔽导入的声明。
 */
const RESERVED_IDENTIFIERS: ReadonlySet<string> = new Set([
    'break',
    'case',
    'catch',
    'class',
    'const',
    'continue',
    'debugger',
    'default',
    'delete',
    'do',
    'else',
    'enum',
    'export',
    'extends',
    'false',
    'finally',
    'for',
    'function',
    'if',
    'import',
    'in',
    'instanceof',
    'new',
    'null',
    'return',
    'super',
    'switch',
    'this',
    'throw',
    'true',
    'try',
    'typeof',
    'var',
    'void',
    'while',
    'with',
    'yield',
    'let',
    'static',
    'await',
    'async',
    'implements',
    'interface',
    'package',
    'private',
    'protected',
    'public',
    'rt',
    'Value',
    'TessloRuntime',
    'toNumber',
    'toBoolean',
    'toString'
]);

/**
 * 参数名 → 合法 TS 标识符；非 ASCII 折叠成下划线，纯下划线 / 保留字 / 数字开头补 `arg_` 前缀（仓库约定：标识符始终英文）。
 *
 * @param name - 原始参数名。
 * @returns 标识符。
 */
export function sanitizeIdentifier(name: string): string {
    const cleaned = name
        .replace(/[^A-Za-z0-9_$]/g, '_')
        .replace(/_{2,}/g, '_')
        .replace(/^_|_$/g, '');
    if (cleaned === '' || /^[0-9]/.test(cleaned) || RESERVED_IDENTIFIERS.has(cleaned)) {
        return `arg_${cleaned === '' ? 'x' : cleaned}`;
    }
    return cleaned;
}

/**
 * 建一个角色的代码视图。
 *
 * @param target - 目标 JSON（name / isStage / blocks / variables / lists）。
 * @param stage - 舞台 JSON（取全局变量与列表）；舞台自身传 null。
 * @returns 代码视图。
 */
export function buildScriptGraph(
    target: {
        readonly name?: string;
        readonly isStage?: boolean;
        readonly blocks?: DataMap;
        readonly variables?: DataMap;
        readonly lists?: DataMap;
    },
    stage: {readonly variables?: DataMap; readonly lists?: DataMap} | null
): ScriptGraph {
    const blocks = (target.blocks ?? {}) as Sb3Blocks;
    const localVariables = collectEntries(target.variables, 'local');
    const globalVariables =
        stage === null || stage === target ? [] : collectEntries(stage.variables, 'global');
    const localLists = collectEntries(target.lists, 'local');
    const globalLists =
        stage === null || stage === target ? [] : collectEntries(stage.lists, 'global');
    const hatIds: string[] = [];
    const procedureIds: string[] = [];
    const looseIds: string[] = [];
    const broadcastNames: string[] = [];
    for (const [id, block] of Object.entries(blocks)) {
        if (block.topLevel !== true || block.shadow === true) {
            continue;
        }
        if (block.opcode === 'procedures_definition') {
            procedureIds.push(id);
            continue;
        }
        if (isHatOpcode(block.opcode ?? '')) {
            hatIds.push(id);
        } else {
            // 其余顶层积木是独立积木堆：没有事件帽子，运行时不自动执行，代码视图仍要显示。
            looseIds.push(id);
        }
        // 广播名表：接收帽子的 BROADCAST_OPTION 与发送块的菜单值。
        if (block.opcode === 'event_whenbroadcastreceived') {
            const name = fieldOf(block, 'BROADCAST_OPTION').value;
            if (name !== '' && !broadcastNames.includes(name)) {
                broadcastNames.push(name);
            }
        }
    }
    return {
        targetName: target.name ?? '',
        isStage: target.isStage === true,
        blocks,
        hatIds,
        procedureIds,
        looseIds,
        variables: new NameTable([...localVariables, ...globalVariables]),
        lists: new NameTable([...localLists, ...globalLists]),
        broadcastNames
    };
}

/**
 * 是否为可启动的帽子 opcode（与 compiler/part2.rs emit_entries 一致）。
 *
 * @param opcode - Opcode。
 * @returns 帽子为真。
 */
export function isHatOpcode(opcode: string): boolean {
    return (
        opcode === 'event_whenflagclicked' ||
        opcode === 'event_whenbroadcastreceived' ||
        opcode === 'control_start_as_clone' ||
        opcode === 'event_whengreaterthan' ||
        opcode === 'event_whentouchingobject' ||
        opcode === 'event_whenbackdropswitchesto' ||
        opcode === 'event_whenthisspriteclicked' ||
        opcode === 'event_whenstageclicked' ||
        opcode === 'event_whenkeypressed'
    );
}
