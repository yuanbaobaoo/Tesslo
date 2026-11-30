// sb3 积木 JSON ↔ Blockly 工程 XML。
//
// 对应 scratch-vm `src/engine/blocks.js` 的 `blockToXML` / `domToBlock`：
// - 顶层积木带 x/y，脚本链用 `<next>`；
// - 输入用 `<value>`，C 形分支用 `<statement>`；被积木覆盖的输入同时带
//   `<shadow>`（影子块），影子块按 sb3 的"原始值数组"压缩；
// - 字段带 `id` / `variabletype`（变量、广播、菜单）。

import {parseXml, serializeXml, type XmlNode} from './xml.ts';

/** sb3 积木（只声明桥用到的字段）。 */
export interface Sb3Block {
    /** opcode（Blockly 里叫 type）。 */
    opcode: string;
    /** 下一个积木。 */
    next?: string | null;
    /** 父积木。 */
    parent?: string | null;
    /** 输入：名字 → 压缩数组。 */
    inputs?: Record<string, unknown[]>;
    /** 字段：名字 → [值, id]。 */
    fields?: Record<string, [string, string | null]>;
    /** 是否影子块。 */
    shadow?: boolean;
    /** 是否顶层。 */
    topLevel?: boolean;
    /** 画布坐标。 */
    x?: number;
    /** 画布坐标。 */
    y?: number;
    /** 自定义积木签名。 */
    mutation?: Record<string, unknown>;
}

/** 积木表：id → 积木。 */
export type BlockMap = Record<string, Sb3Block>;

/** 影子块类型：sb3 原始值类型号 ↔ Blockly 块类型。 */
const NUMBER_SHADOWS: ReadonlyArray<[number, string]> = [
    [4, 'math_number'],
    [5, 'math_positive_number'],
    [6, 'math_whole_number'],
    [7, 'math_integer'],
    [8, 'math_angle']
];

/** 数字影子块的字段名。 */
const NUMBER_FIELD = 'NUM';

/** 影子块 Blockly 类型 → sb3 类型号。 */
const SHADOW_TYPES: ReadonlyMap<string, number> = new Map([
    ...NUMBER_SHADOWS.map(([id, type]): [string, number] => [type, id]),
    ['colour_picker', 9],
    ['text', 10],
    ['event_broadcast_menu', 11]
]);

/** 数字影子块类型号 → Blockly 类型。 */
const NUMBER_TYPE_BY_ID: ReadonlyMap<number, string> = new Map(NUMBER_SHADOWS);

/** 影子块字段名（按 Blockly 类型）。 */
const SHADOW_FIELD: ReadonlyMap<string, string> = new Map([
    ['math_number', 'NUM'],
    ['math_positive_number', 'NUM'],
    ['math_whole_number', 'NUM'],
    ['math_integer', 'NUM'],
    ['math_angle', 'NUM'],
    ['colour_picker', 'COLOUR'],
    ['text', 'TEXT'],
    ['event_broadcast_menu', 'BROADCAST_OPTION']
]);

/**
 * 生成一个本地唯一的积木 ID（影子块被压缩后 ID 会丢，只为解析期占位）。
 *
 * @param used - 已用 ID 集合。
 * @returns 新 ID。
 */
const freshId = (used: Set<string>): string => {
    for (let index = 0; ; index += 1) {
        const candidate = `shadow-${index}`;
        if (!used.has(candidate)) {
            used.add(candidate);
            return candidate;
        }
    }
};

/**
 * 字段 → `<field>` 节点。
 *
 * @param name - 字段名。
 * @param field - `[值, id]`。
 * @returns 节点。
 */
const fieldNode = (name: string, field: [string, string | null]): XmlNode => {
    const value = field[0] ?? '';
    const id = field[1];
    const attrs: Record<string, string> = {name};
    if (id !== null && id !== undefined && id !== '') {
        attrs['id'] = id;
        attrs['variabletype'] = '';
    }
    return {name: 'field', attrs, children: [], text: value};
};

/**
 * 影子块（原始值数组）→ `<shadow>` 节点。
 *
 * @param primitive - `[类型号, ...]`。
 * @returns 节点；未知类型为 `undefined`。
 */
const shadowNode = (primitive: unknown[]): XmlNode | undefined => {
    const kind = primitive[0];
    if (typeof kind !== 'number') {
        return undefined;
    }
    const type = NUMBER_TYPE_BY_ID.get(kind);
    if (type !== undefined) {
        return {
            name: 'shadow',
            attrs: {type},
            children: [fieldNode(NUMBER_FIELD, [String(primitive[1] ?? ''), null])],
            text: ''
        };
    }
    if (kind === 9) {
        return {
            name: 'shadow',
            attrs: {type: 'colour_picker'},
            children: [fieldNode('COLOUR', [String(primitive[1] ?? '#000000'), null])],
            text: ''
        };
    }
    if (kind === 10) {
        return {
            name: 'shadow',
            attrs: {type: 'text'},
            children: [fieldNode('TEXT', [String(primitive[1] ?? ''), null])],
            text: ''
        };
    }
    if (kind === 11) {
        const id = String(primitive[2] ?? '');
        return {
            name: 'shadow',
            attrs: {type: 'event_broadcast_menu'},
            children: [{name: 'field', attrs: {name: 'BROADCAST_OPTION', id, variabletype: ''}, children: [], text: String(primitive[1] ?? '')}],
            text: ''
        };
    }
    return undefined;
};

/**
 * 变量 / 列表原始值 → 报告器块节点。
 *
 * @param primitive - `[12, 名, id]` 或 `[13, 名, id]`。
 * @returns 节点。
 */
const variableBlockNode = (primitive: unknown[]): XmlNode => {
    const isList = primitive[0] === 13;
    const attrs: Record<string, string> = {name: 'VARIABLE', id: String(primitive[2] ?? '')};
    if (isList) {
        attrs['variabletype'] = 'list';
    }
    return {
        name: 'block',
        attrs: {type: isList ? 'data_list' : 'data_variable'},
        children: [{name: 'field', attrs, children: [], text: String(primitive[1] ?? '')}],
        text: ''
    };
};

/**
 * mutation → `<mutation>` 节点。
 *
 * @param mutation - 含 `tagName` 的对象。
 * @returns 节点。
 */
const mutationNode = (mutation: Record<string, unknown>): XmlNode => {
    const tag = typeof mutation['tagName'] === 'string' ? mutation['tagName'] : 'mutation';
    const attrs: Record<string, string> = {};
    for (const [key, value] of Object.entries(mutation)) {
        if (key === 'tagName' || key === 'children' || value === undefined) {
            continue;
        }
        attrs[key] = typeof value === 'string' ? value : JSON.stringify(value);
    }
    const children = Array.isArray(mutation['children'])
        ? (mutation['children'] as Record<string, unknown>[]).map(child => mutationNode(child))
        : [];
    return {name: tag, attrs, children, text: ''};
};

/**
 * 输入 → `<value>` / `<statement>` 节点。
 *
 * @param name - 输入名。
 * @param input - 压缩数组。
 * @param blocks - 全部积木。
 * @returns 节点；空输入为 `undefined`。
 */
const inputNode = (name: string, input: unknown[], blocks: BlockMap): XmlNode | undefined => {
    const payload = input[1];
    const shadow = input[2];
    const children: XmlNode[] = [];
    if (typeof payload === 'string') {
        const primary = blockToXmlNode(payload, blocks);
        if (primary !== undefined) {
            children.push(primary);
        }
        if (Array.isArray(shadow)) {
            const node = shadowNode(shadow as unknown[]);
            if (node !== undefined) {
                children.push(node);
            }
        }
    } else if (Array.isArray(payload)) {
        const primitive = payload as unknown[];
        if (primitive[0] === 12 || primitive[0] === 13) {
            children.push(variableBlockNode(primitive));
            if (Array.isArray(shadow)) {
                const node = shadowNode(shadow as unknown[]);
                if (node !== undefined) {
                    children.push(node);
                }
            }
        } else {
            const node = shadowNode(primitive);
            if (node !== undefined) {
                children.push(node);
            }
        }
    }
    if (children.length === 0) {
        return undefined;
    }
    const tag = name.startsWith('SUBSTACK') ? 'statement' : 'value';
    return {name: tag, attrs: {name}, children, text: ''};
};

/**
 * 把一块积木序列化成 XML 节点（含子树）。
 *
 * @param id - 积木 ID。
 * @param blocks - 全部积木。
 * @returns 节点；积木不存在为 `undefined`。
 */
export const blockToXmlNode = (id: string, blocks: BlockMap): XmlNode | undefined => {
    const block = blocks[id];
    if (block === undefined) {
        return undefined;
    }
    const tag = block.shadow === true ? 'shadow' : 'block';
    const attrs: Record<string, string> = {id, type: block.opcode};
    if (block.topLevel === true && block.shadow !== true) {
        attrs['x'] = String(block.x ?? 0);
        attrs['y'] = String(block.y ?? 0);
    }
    const children: XmlNode[] = [];
    if (block.mutation !== undefined) {
        children.push(mutationNode(block.mutation));
    }
    for (const [name, input] of Object.entries(block.inputs ?? {})) {
        const node = inputNode(name, input, blocks);
        if (node !== undefined) {
            children.push(node);
        }
    }
    for (const [name, field] of Object.entries(block.fields ?? {})) {
        children.push(fieldNode(name, field));
    }
    if (typeof block.next === 'string' && block.next !== '') {
        const next = blockToXmlNode(block.next, blocks);
        if (next !== undefined) {
            children.push({name: 'next', attrs: {}, children: [next], text: ''});
        }
    }
    return {name: tag, attrs, children, text: ''};
};

/**
 * 积木表 → Blockly 工程 XML（脚本片段，不含 `<xml>` 根）。
 *
 * @param blocks - 积木表。
 * @returns XML 片段。
 */
export const blocksToXml = (blocks: BlockMap): string => {
    const parts: string[] = [];
    for (const [id, block] of Object.entries(blocks)) {
        if (block.topLevel === true && block.shadow !== true) {
            const node = blockToXmlNode(id, blocks);
            if (node !== undefined) {
                parts.push(serializeXml(node));
            }
        }
    }
    return parts.join('');
};

/**
 * 把一个 XML 块节点读成积木（含子树）。
 *
 * @param node - `<block>` / `<shadow>` 节点。
 * @param blocks - 输出积木表。
 * @param parent - 父积木 ID。
 * @param used - 已用 ID 集合（影子块压缩后丢弃 ID 时避免冲突）。
 * @returns 积木 ID。
 */
const readBlock = (
    node: XmlNode,
    blocks: BlockMap,
    parent: string | null,
    used: Set<string>
): string => {
    const declaredId = node.attrs['id'];
    const id = declaredId !== undefined && declaredId !== '' && !used.has(declaredId)
        ? declaredId
        : freshId(used);
    used.add(id);
    const block: Sb3Block = {
        opcode: node.attrs['type'] ?? '',
        parent
    };
    if (node.name === 'shadow') {
        block.shadow = true;
    }
    if (parent === null && node.name === 'block') {
        block.topLevel = true;
        block.x = Number(node.attrs['x'] ?? '0');
        block.y = Number(node.attrs['y'] ?? '0');
    }
    blocks[id] = block;

    for (const child of node.children) {
        if (child.name === 'mutation') {
            block.mutation = readMutation(child);
            continue;
        }
        if (child.name === 'field') {
            const name = child.attrs['name'] ?? '';
            const fieldId = child.attrs['id'];
            block.fields = block.fields ?? {};
            block.fields[name] = [child.text, fieldId !== undefined && fieldId !== '' ? fieldId : null];
            continue;
        }
        if (child.name === 'value' || child.name === 'statement') {
            const name = child.attrs['name'] ?? '';
            const primary = child.children.find(item => item.name === 'block');
            const shadow = child.children.find(item => item.name === 'shadow');
            const input = readInput(primary, shadow, blocks, id, used);
            if (input !== undefined) {
                block.inputs = block.inputs ?? {};
                block.inputs[name] = input;
            }
            continue;
        }
        if (child.name === 'next') {
            const next = child.children.find(item => item.name === 'block');
            if (next !== undefined) {
                block.next = readBlock(next, blocks, id, used);
            }
        }
    }
    return id;
};

/**
 * 输入节点 → sb3 压缩数组。
 *
 * @param primary - 主积木节点。
 * @param shadow - 影子块节点。
 * @param blocks - 输出积木表。
 * @param parent - 父积木 ID。
 * @param used - 已用 ID 集合。
 * @returns 压缩数组；空输入为 `undefined`。
 */
const readInput = (
    primary: XmlNode | undefined,
    shadow: XmlNode | undefined,
    blocks: BlockMap,
    parent: string,
    used: Set<string>
): unknown[] | undefined => {
    const shadowValue = shadow !== undefined ? shadowToPrimitive(shadow) : undefined;
    if (primary !== undefined) {
        const primaryId = readBlock(primary, blocks, parent, used);
        return shadowValue !== undefined ? [3, primaryId, shadowValue] : [2, primaryId];
    }
    if (shadowValue !== undefined) {
        return [1, shadowValue];
    }
    if (shadow !== undefined) {
        // 非原始值影子（自定义影子块）：当普通积木保留。
        const shadowId = readBlock(shadow, blocks, parent, used);
        return [2, shadowId];
    }
    return undefined;
};

/**
 * 影子块节点 → sb3 原始值数组。
 *
 * @param node - `<shadow>` 节点。
 * @returns 原始值数组；不是已知影子类型时 `undefined`。
 */
const shadowToPrimitive = (node: XmlNode): unknown[] | undefined => {
    const type = node.attrs['type'] ?? '';
    const kind = SHADOW_TYPES.get(type);
    if (kind !== undefined) {
        const fieldName = SHADOW_FIELD.get(type) ?? NUMBER_FIELD;
        const field = node.children.find(child => child.name === 'field' && child.attrs['name'] === fieldName);
        const text = field?.text ?? '';
        if (type === 'math_angle' || NUMBER_TYPE_BY_ID.has(kind)) {
            return [kind, text];
        }
        return [kind, text];
    }
    if (type === 'data_variable' || type === 'data_list') {
        const field = node.children.find(child => child.name === 'field');
        const id = field?.attrs['id'] ?? '';
        const name = field?.text ?? '';
        return [type === 'data_list' ? 13 : 12, name, id];
    }
    return undefined;
};

/**
 * mutation 节点 → 对象。
 *
 * @param node - `<mutation>` 节点。
 * @returns 含 `tagName` 的对象。
 */
const readMutation = (node: XmlNode): Record<string, unknown> => {
    const result: Record<string, unknown> = {tagName: node.name};
    for (const [key, value] of Object.entries(node.attrs)) {
        result[key] = value;
    }
    result['children'] = [];
    return result;
};

/**
 * Blockly 工程 XML → 积木表。
 *
 * 接受 `<xml>` 根、单个 `<block>`，或直接是脚本片段。
 *
 * @param source - XML 文本。
 * @returns 积木表。
 */
export const xmlToBlocks = (source: string): BlockMap => xmlNodeToBlocks(parseXml(source));

/**
 * XML 节点（`<xml>` 根或单个 `<block>`）→ 积木表。
 *
 * @param root - 已解析的节点。
 * @returns 积木表。
 */
export const xmlNodeToBlocks = (root: XmlNode): BlockMap => {
    const blocks: BlockMap = {};
    const used = new Set<string>();
    const roots = root.name === 'block' ? [root] : root.children.filter(child => child.name === 'block');
    for (const node of roots) {
        readBlock(node, blocks, null, used);
    }
    return blocks;
};
