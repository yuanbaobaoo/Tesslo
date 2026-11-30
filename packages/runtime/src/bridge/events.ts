// Blockly 编辑事件 → 积木表增量改动。
//
// 对应 scratch-vm `src/engine/blocks.js` 的 `blocklyListen`：
// create / change / move / delete 四类（变量与注释事件由目标层处理，不在这里）。
//
// 入参是一份可变的积木表（产品层传核心镜像或草稿），函数就地改它并保持
// 结构不变量：`next` 链、`inputs` 引用、`parent` 双向一致。

import {blockToXmlNode, xmlNodeToBlocks, type BlockMap, type Sb3Block} from './blocks-xml.ts';
import {parseXml, serializeXml, type XmlNode} from './xml.ts';

/** 新建积木（Blockly 的 create 事件）。 */
export interface CreateEvent {
    /** 事件类型。 */
    readonly type: 'create';
    /** 新积木的 XML（节点或文本；含其子块）。 */
    readonly xml: XmlNode | string;
}

/** 字段 / 输入变化。 */
export interface ChangeEvent {
    /** 事件类型。 */
    readonly type: 'change';
    /** 积木 ID。 */
    readonly blockId: string;
    /** `field` 或 `input`。 */
    readonly element: 'field' | 'input';
    /** 字段名或输入名。 */
    readonly name: string;
    /** 新值。 */
    readonly newValue: unknown;
}

/** 积木移动（重挂到新父积木 / 新输入 / 顶层）。 */
export interface MoveEvent {
    /** 事件类型。 */
    readonly type: 'move';
    /** 积木 ID。 */
    readonly blockId: string;
    /** 旧父积木。 */
    readonly oldParentId?: string | null;
    /** 旧输入名。 */
    readonly oldInputName?: string | null;
    /** 新父积木；缺省表示拖到顶层。 */
    readonly newParentId?: string | null;
    /** 新输入名；缺省表示接到父积木的 `next`。 */
    readonly newInputName?: string | null;
    /** 拖到顶层时的坐标。 */
    readonly newCoordinate?: {x: number; y: number};
}

/** 删除积木（含子树）。 */
export interface DeleteEvent {
    /** 事件类型。 */
    readonly type: 'delete';
    /** 积木 ID。 */
    readonly blockId: string;
}

/** 桥认识的 Blockly 事件子集。 */
export type BlocklyEvent = CreateEvent | ChangeEvent | MoveEvent | DeleteEvent;

/**
 * 判断输入数组里是否挂着某个积木（不含影子）。
 *
 * @param input - 压缩输入数组。
 * @param blockId - 积木 ID。
 * @returns 是否挂着。
 */
const inputHolds = (input: unknown[], blockId: string): boolean =>
    input[1] === blockId || (Array.isArray(input[1]) && input[1][0] === blockId);

/**
 * 把积木从旧父积木上摘下来：`next` 或输入位改回影子 / 删除输入。
 *
 * @param blocks - 积木表。
 * @param blockId - 积木 ID。
 */
const detach = (blocks: BlockMap, blockId: string): void => {
    const block = blocks[blockId];
    if (block === undefined) {
        return;
    }
    const parentId = block.parent;
    if (parentId === null || parentId === undefined) {
        return;
    }
    const parent = blocks[parentId];
    if (parent === undefined) {
        return;
    }
    if (parent.next === blockId) {
        parent.next = null;
        return;
    }
    for (const [name, input] of Object.entries(parent.inputs ?? {})) {
        if (!inputHolds(input, blockId)) {
            continue;
        }
        const shadow = input[2];
        if (Array.isArray(shadow)) {
            // 还原成"只剩影子"的形态。
            parent.inputs = {...parent.inputs, [name]: [1, shadow]};
        } else {
            const inputs = {...parent.inputs};
            delete inputs[name];
            parent.inputs = inputs;
        }
        return;
    }
};

/**
 * 处理 create：把新积木（含子树）并入积木表。
 *
 * @param blocks - 积木表。
 * @param event - create 事件。
 */
const applyCreate = (blocks: BlockMap, event: CreateEvent): void => {
    const node = typeof event.xml === 'string' ? parseXml(event.xml) : event.xml;
    const parsed = xmlNodeToBlocks(node);
    for (const [id, block] of Object.entries(parsed)) {
        blocks[id] = block;
    }
};

/**
 * 处理 change：字段值或输入里的原始值。
 *
 * @param blocks - 积木表。
 * @param event - change 事件。
 */
const applyChange = (blocks: BlockMap, event: ChangeEvent): void => {
    const block = blocks[event.blockId];
    if (block === undefined) {
        return;
    }
    if (event.element === 'field') {
        const existing = block.fields?.[event.name];
        if (existing === undefined) {
            return;
        }
        block.fields = {...block.fields, [event.name]: [String(event.newValue), existing[1] ?? null]};
        return;
    }
    // 输入变化：只处理"输入里是原始值（影子）"的情况；主积木由 move 事件负责。
    const input = block.inputs?.[event.name];
    if (input === undefined) {
        return;
    }
    const payload = input[1];
    if (Array.isArray(payload) && !Array.isArray(payload[0])) {
        const next = [...input];
        next[1] = [payload[0], event.newValue];
        block.inputs = {...block.inputs, [event.name]: next};
    }
};

/**
 * 处理 move：先摘下来，再按目标位置挂上去。
 *
 * @param blocks - 积木表。
 * @param event - move 事件。
 */
const applyMove = (blocks: BlockMap, event: MoveEvent): void => {
    const block = blocks[event.blockId];
    if (block === undefined) {
        return;
    }
    detach(blocks, event.blockId);
    const newParentId = event.newParentId ?? null;
    if (newParentId === null) {
        // 拖到顶层：成为脚本起头。
        block.parent = null;
        block.topLevel = true;
        block.x = event.newCoordinate?.x ?? 0;
        block.y = event.newCoordinate?.y ?? 0;
        return;
    }
    const parent = blocks[newParentId];
    if (parent === undefined) {
        return;
    }
    block.parent = newParentId;
    block.topLevel = false;
    const inputName = event.newInputName ?? null;
    if (inputName === null) {
        parent.next = event.blockId;
        return;
    }
    // 挂进输入位：保留原有影子（若有），主积木换成本块。
    const existing = parent.inputs?.[inputName];
    const shadow = Array.isArray(existing?.[2]) ? existing[2] : undefined;
    parent.inputs = {
        ...parent.inputs,
        [inputName]: shadow !== undefined ? [3, event.blockId, shadow] : [2, event.blockId]
    };
};

/**
 * 处理 delete：递归删掉积木与其子树，并清掉父积木上的引用。
 *
 * @param blocks - 积木表。
 * @param event - delete 事件。
 */
const applyDelete = (blocks: BlockMap, event: DeleteEvent): void => {
    if (blocks[event.blockId] === undefined) {
        return;
    }
    detach(blocks, event.blockId);
    const remove = (id: string): void => {
        const block = blocks[id];
        if (block === undefined) {
            return;
        }
        if (typeof block.next === 'string' && block.next !== '') {
            remove(block.next);
        }
        for (const input of Object.values(block.inputs ?? {})) {
            if (typeof input[1] === 'string') {
                remove(input[1]);
            }
        }
        delete blocks[id];
    };
    remove(event.blockId);
};

/**
 * 应用一个 Blockly 事件，就地修改积木表。
 *
 * @param blocks - 积木表（可变）。
 * @param event - 事件。
 */
export const applyBlocklyEvent = (blocks: BlockMap, event: BlocklyEvent): void => {
    switch (event.type) {
    case 'create':
        applyCreate(blocks, event);
        break;
    case 'change':
        applyChange(blocks, event);
        break;
    case 'move':
        applyMove(blocks, event);
        break;
    case 'delete':
        applyDelete(blocks, event);
        break;
    }
};

/**
 * 取某个积木的 XML（调试与回写用）。
 *
 * @param blocks - 积木表。
 * @param blockId - 积木 ID。
 * @returns XML 文本。
 */
export const blockXmlOf = (blocks: BlockMap, blockId: string): string => {
    const block: Sb3Block | undefined = blocks[blockId];
    if (block === undefined) {
        return '';
    }
    const node = blockToXmlNode(blockId, blocks);
    return node === undefined ? '' : serializeXml(node);
};
