// 积木树的纯函数操作：把堆叠中段摘成独立脚本（拆开）、插到连接点
// （含中间插入与非空嘴插入）、删掉被拖的一段。
//
// 输入是工程 JSON 里的 blocks 表（sb3 形状），函数原地改这张表；不碰
// commit / DOM，node:test 可直接引用。

import {collectSubtreeIds, type ConnectorRole} from './workspace-model.ts';

/**
 * Sb3 积木表（工程 JSON 的 blocks 对象）。
 */
export type BlockTable = Record<string, Record<string, unknown>>;

/**
 * 只读视角的积木表（显示列表与积木表对照时用）。
 */
export type BlockView = Readonly<Record<string, Record<string, unknown>>>;

/**
 * 一个连接点目标：插到哪个积木的哪个位置。
 */
export interface DropTarget {
    /**
     * 目标积木 ID。
     */
    readonly blockId: string;
    /**
     * 连接语义：`next` 接在目标下家位置、`substack` 放进 C 形嘴、`before` 接到目标之前。
     */
    readonly role: ConnectorRole;
    /**
     * 嘴部输入名（`substack` 时有效：`SUBSTACK` / `SUBSTACK2`）。
     */
    readonly input: string;
}

/**
 * 帽子类 opcode 的判定：帽子块只能独立成脚本，不能被插到别的积木下面。
 */
const HAT_OPCODE_PATTERN = /^(event_when|control_start_as_clone|procedures_definition)/;

/**
 * 语句型输入的三元标记（sb3 的 `[2, 积木 ID]`）。
 */
const STATEMENT_INPUT_TAG = 2;

/**
 * 内联输入的三元标记（sb3 的 `[3, 积木 ID, 影子]`）。
 */
const INLINE_INPUT_TAG = 3;

/**
 * 影子输入的二元标记（sb3 的 `[1, 值]`）：值可以是影子内容，也可以是积木 ID。
 */
const SHADOW_INPUT_TAG = 1;

/**
 * 判断一个积木是不是帽子块。
 *
 * @param block - 积木 JSON；查不到按不是帽子块处理。
 * @returns 帽子块返回 true。
 */
export function isHatBlock(block: Readonly<Record<string, unknown>> | undefined): boolean {
    if (block === undefined) {
        return false;
    }
    return HAT_OPCODE_PATTERN.test(String(block['opcode']));
}

/**
 * 取一个积木的下家 ID。
 *
 * @param blocks - 积木表。
 * @param id - 积木 ID。
 * @returns 下家 ID；没有或指向不存在的积木时为 null。
 */
export function nextOf(blocks: BlockView, id: string): string | null {
    const block: Record<string, unknown> | undefined = blocks[id];
    const next = block?.['next'];
    return typeof next === 'string' && blocks[next] !== undefined ? next : null;
}

/**
 * 一段链的末尾（沿 next 走到头）。
 *
 * @param blocks - 积木表。
 * @param headId - 链头 ID。
 * @returns 链尾 ID。
 */
export function stackTail(blocks: BlockView, headId: string): string {
    let cursor = headId;
    const seen = new Set<string>();
    while (!seen.has(cursor)) {
        seen.add(cursor);
        const next = nextOf(blocks, cursor);
        if (next === null) {
            break;
        }
        cursor = next;
    }
    return cursor;
}

/**
 * 判断某积木是不是另一积木的祖先（沿 parent 链向上找）。
 *
 * @param blocks - 积木表。
 * @param id - 待查积木 ID。
 * @param ancestorId - 祖先积木 ID。
 * @returns 是祖先返回 true。
 */
function isDescendantOf(blocks: BlockTable, id: string, ancestorId: string): boolean {
    const seen = new Set<string>();
    let cursor: string = id;
    for (;;) {
        if (cursor === ancestorId) {
            return true;
        }
        if (seen.has(cursor)) {
            return false;
        }
        seen.add(cursor);
        const block: Record<string, unknown> | undefined = blocks[cursor];
        const parentValue = block?.['parent'];
        if (typeof parentValue !== 'string') {
            return false;
        }
        cursor = parentValue;
    }
}

/**
 * 把头块从上方脱钩：上方那段原地保留，头块及其下家链成为独立的一段。
 *
 * 脱钩点是「谁指着头块」：父积木的 next 链，或 C 形嘴里的语句输入。 头块自己的下家链不动（下家跟着被拖段走），所以只把上方的引用清掉。
 *
 * @param blocks - 积木表（原地改）。
 * @param headId - 要摘下来的头块 ID。
 * @returns 脱钩是否成立（头块不存在或找不到引用时为 false）。
 */
export function splitStackHead(blocks: BlockTable, headId: string): boolean {
    const head: Record<string, unknown> | undefined = blocks[headId];
    if (head === undefined) {
        return false;
    }
    const parentId = typeof head['parent'] === 'string' ? head['parent'] : null;
    if (parentId === null) {
        // 已经是顶层脚本头：无需脱钩。
        head['topLevel'] = true;
        return true;
    }
    const parent: Record<string, unknown> | undefined = blocks[parentId];
    if (parent === undefined) {
        return false;
    }
    if (parent['next'] === headId) {
        // 上方的堆叠到此为止：上面的部分原地保留成一段。
        parent['next'] = null;
    } else {
        // 在 C 形嘴里：把嘴腾空（被拖段带走自己的下家链）。
        const inputs = (parent['inputs'] ?? {}) as Record<string, unknown>;
        let cleared = false;
        for (const [name, value] of Object.entries(inputs)) {
            if (Array.isArray(value) && value[0] === STATEMENT_INPUT_TAG && value[1] === headId) {
                delete inputs[name];
                cleared = true;
            }
        }
        if (!cleared) {
            return false;
        }
        parent['inputs'] = inputs;
    }
    head['topLevel'] = true;
    head['parent'] = null;
    return true;
}

/**
 * 接在目标之后：目标没有下家就追加，有下家就插在中间（被拖段的末尾接到原有下家）。
 */
function insertAfter(blocks: BlockTable, headId: string, containerId: string): boolean {
    const container: Record<string, unknown> | undefined = blocks[containerId];
    const head: Record<string, unknown> | undefined = blocks[headId];
    if (container === undefined || head === undefined) {
        return false;
    }
    const originalNext = nextOf(blocks, containerId);
    container['next'] = headId;
    head['parent'] = containerId;
    head['topLevel'] = false;
    delete head['x'];
    delete head['y'];
    if (originalNext !== null && originalNext !== headId) {
        // 中间插入：原有下家接到被拖段的末尾。
        const tail = stackTail(blocks, headId);
        const tailBlock: Record<string, unknown> | undefined = blocks[tail];
        const nextBlock: Record<string, unknown> | undefined = blocks[originalNext];
        if (tailBlock === undefined || nextBlock === undefined) {
            return false;
        }
        tailBlock['next'] = originalNext;
        nextBlock['parent'] = tail;
    }
    return true;
}

/**
 * 放进 C 形嘴：嘴空就放进去，嘴里有东西就插到嘴的最上面（原有子栈接到被拖段末尾）。
 */
function insertIntoMouth(
    blocks: BlockTable,
    headId: string,
    containerId: string,
    inputName: string
): boolean {
    const container: Record<string, unknown> | undefined = blocks[containerId];
    const head: Record<string, unknown> | undefined = blocks[headId];
    if (container === undefined || head === undefined) {
        return false;
    }
    const name = inputName === '' ? 'SUBSTACK' : inputName;
    const inputs = (container['inputs'] ?? {}) as Record<string, unknown>;
    const original = inputs[name];
    const originalHead =
        Array.isArray(original) &&
        typeof original[1] === 'string' &&
        blocks[original[1]] !== undefined
            ? original[1]
            : null;
    inputs[name] = [STATEMENT_INPUT_TAG, headId];
    container['inputs'] = inputs;
    head['parent'] = containerId;
    head['topLevel'] = false;
    delete head['x'];
    delete head['y'];
    if (originalHead !== null && originalHead !== headId) {
        // 插到嘴的最上面：原有子栈接到被拖段的末尾。
        const tail = stackTail(blocks, headId);
        const tailBlock: Record<string, unknown> | undefined = blocks[tail];
        const substackBlock: Record<string, unknown> | undefined = blocks[originalHead];
        if (tailBlock === undefined || substackBlock === undefined) {
            return false;
        }
        tailBlock['next'] = originalHead;
        substackBlock['parent'] = tail;
    }
    return true;
}

/**
 * 接到目标之前：目标本来就是顶层脚本头时，被拖段顶替它成为新的顶层头。
 */
function insertBefore(blocks: BlockTable, headId: string, containerId: string): boolean {
    const container: Record<string, unknown> | undefined = blocks[containerId];
    const head: Record<string, unknown> | undefined = blocks[headId];
    if (container === undefined || head === undefined) {
        return false;
    }
    const parentId = typeof container['parent'] === 'string' ? container['parent'] : null;
    const tail = stackTail(blocks, headId);
    const tailBlock: Record<string, unknown> | undefined = blocks[tail];
    if (tailBlock === undefined) {
        return false;
    }
    if (parentId === null) {
        head['topLevel'] = true;
        head['parent'] = null;
        head['x'] = typeof container['x'] === 'number' ? container['x'] : 40;
        head['y'] = typeof container['y'] === 'number' ? container['y'] : 0;
        delete container['topLevel'];
        delete container['x'];
        delete container['y'];
    } else {
        const parent: Record<string, unknown> | undefined = blocks[parentId];
        if (parent === undefined) {
            return false;
        }
        if (parent['next'] === containerId) {
            parent['next'] = headId;
        } else {
            const inputs = (parent['inputs'] ?? {}) as Record<string, unknown>;
            let spliced = false;
            for (const [name, value] of Object.entries(inputs)) {
                if (
                    Array.isArray(value) &&
                    value[0] === STATEMENT_INPUT_TAG &&
                    value[1] === containerId
                ) {
                    inputs[name] = [STATEMENT_INPUT_TAG, headId];
                    spliced = true;
                }
            }
            if (!spliced) {
                return false;
            }
            parent['inputs'] = inputs;
        }
        head['topLevel'] = false;
        head['parent'] = parentId;
        delete head['x'];
        delete head['y'];
    }
    tailBlock['next'] = containerId;
    container['parent'] = tail;
    return true;
}

/**
 * 把被拖的一段插到目标连接点。
 *
 * @param blocks - 积木表（原地改）。
 * @param headId - 被拖段的头块 ID。
 * @param target - 目标连接点。
 * @returns 插入是否成立（帽子块、自环、成环、目标不存在都不成立）。
 */
export function insertSegment(blocks: BlockTable, headId: string, target: DropTarget): boolean {
    const head: Record<string, unknown> | undefined = blocks[headId];
    const container: Record<string, unknown> | undefined = blocks[target.blockId];
    if (head === undefined || container === undefined) {
        return false;
    }
    if (headId === target.blockId) {
        // 自己接自己：成环。
        return false;
    }
    if (isDescendantOf(blocks, target.blockId, headId)) {
        // 目标在被拖段内部：接上去会成环。
        return false;
    }
    if (target.role === 'before') {
        if (isHatBlock(container)) {
            // 帽子块上面不能接东西。
            return false;
        }
        if (isHatBlock(head)) {
            // 帽子块只能接到顶层脚本头的上面（Scratch：帽子带着一串散落积木）。
            const containerParent =
                typeof container['parent'] === 'string' ? container['parent'] : null;
            if (containerParent !== null) {
                return false;
            }
        }
        return insertBefore(blocks, headId, target.blockId);
    }
    if (isHatBlock(head)) {
        // 帽子块只能独立成脚本，不能接在堆叠下面或放进 C 形嘴。
        return false;
    }
    if (target.role === 'next') {
        return insertAfter(blocks, headId, target.blockId);
    }
    return insertIntoMouth(blocks, headId, target.blockId, target.input);
}

/**
 * 判断「插到这个连接点」是否与原结构等价（插入后不产生任何变化）。
 *
 * 用于识别空操作：拖回原处时不应该在撤销栈里多出一步。
 *
 * @param blocks - 积木表（判定时必须是改动前的原表）。
 * @param headId - 被拖段的头块 ID。
 * @param target - 目标连接点。
 * @returns 与原结构相同时返回 true。
 */
export function isSameConnection(blocks: BlockView, headId: string, target: DropTarget): boolean {
    const head: Record<string, unknown> | undefined = blocks[headId];
    const container: Record<string, unknown> | undefined = blocks[target.blockId];
    if (head === undefined || container === undefined) {
        return false;
    }
    if (target.role === 'next') {
        // 头块当前就是目标的下家：接上去等于原样。
        return head['parent'] === target.blockId;
    }
    if (target.role === 'substack') {
        const name = target.input === '' ? 'SUBSTACK' : target.input;
        const inputs = (container['inputs'] ?? {}) as Record<string, unknown>;
        const value = inputs[name];
        return Array.isArray(value) && value[1] === headId;
    }
    // before：头块已经是顶层脚本头，且下一个就是目标（本来就排在目标上面）。
    const parentId = typeof head['parent'] === 'string' ? head['parent'] : null;
    return parentId === null && head['next'] === target.blockId;
}

/**
 * 插入点下方会被挤下去的那部分积木：目标已有下家时是下家那一段，顶部插入时是目标整段脚本。
 *
 * @param blocks - 积木表。
 * @param target - 目标连接点。
 * @returns 会让位的积木 ID 集合（嘴内插入不让位）。
 */
export function shiftedBlockIds(
    blocks: BlockView,
    target: {blockId: string; role: ConnectorRole}
): ReadonlySet<string> {
    if (target.role === 'substack') {
        // C 形块的外形没法在渲染层长高：嘴内插入不让位。
        return new Set<string>();
    }
    const container: Record<string, unknown> | undefined = blocks[target.blockId];
    const next = container?.['next'];
    const rootId = target.role === 'before' ? target.blockId : typeof next === 'string' ? next : '';
    if (rootId === '' || blocks[rootId] === undefined) {
        return new Set<string>();
    }
    return collectSubtreeIds(blocks, rootId, true);
}

/**
 * 把引用某个子块的内联输入回退成影子（子块被删掉时用，否则宿主会指向已删的积木）。
 *
 * @param blocks - 积木表（原地改）。
 * @param childId - 子块 ID。
 * @returns 回退掉的输入数。
 */
export function restoreSlotShadows(blocks: BlockTable, childId: string): number {
    let restored = 0;
    for (const block of Object.values(blocks)) {
        const inputs = (block['inputs'] ?? {}) as Record<string, unknown>;
        let changed = false;
        for (const [input, value] of Object.entries(inputs)) {
            if (!Array.isArray(value) || value[1] !== childId) {
                continue;
            }
            // 标记 1 且没有影子（布尔条件这类 `[1, 积木 ID]`）：直接删掉输入，
            // 否则宿主输入还指着已删的积木（与 detachSlotChild 里「没有影子就删输入」同口径）。
            if (value[0] === SHADOW_INPUT_TAG) {
                delete inputs[input];
                changed = true;
                restored += 1;
                continue;
            }
            if (value[0] !== INLINE_INPUT_TAG) {
                continue;
            }
            const shadow = value[2];
            if (Array.isArray(shadow)) {
                inputs[input] = shadow;
            } else {
                delete inputs[input];
            }
            changed = true;
            restored += 1;
        }
        if (changed) {
            block['inputs'] = inputs;
        }
    }
    return restored;
}

/**
 * 删掉被拖的一段：先把它从上方脱钩（上方那段原地保留），再删掉这一段。
 *
 * @param blocks - 积木表（原地改）。
 * @param headId - 被拖段的头块 ID。
 * @returns 删掉的积木 ID 集合；头块不存在或脱钩失败时为 null。
 */
export function deleteSegment(blocks: BlockTable, headId: string): Set<string> | null {
    if (blocks[headId] === undefined) {
        return null;
    }
    // 先脱钩：脱钩不了（头块在输入槽里）时不删，交给调用方按旧口径处理。
    if (!splitStackHead(blocks, headId)) {
        return null;
    }
    const ids = collectSubtreeIds(blocks, headId, true);
    for (const id of ids) {
        delete blocks[id];
    }
    return ids;
}
