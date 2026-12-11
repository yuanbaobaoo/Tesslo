// 吸附候选的纯函数推导：从显示列表推出所有可吸附的连接点，取半径内最近的一个。
//
// 候选覆盖三类位置（与 Scratch 3 口径一致）：
//   1. 任意语句积木的底部（追加 / 中间插入）；
//   2. 任意 C 形块的嘴（空嘴 / 插到嘴的最上面）；
//   3. 任意顶层脚本头块的顶部（被拖段放到它上面）。
//
// 显示列表里已有 `next-connector` / `substack-connector` 两种元素，但它们只在
// 「链尾」「空嘴」时才生成，堆叠中段与非空嘴没有候选点；这里改从积木本体
// （含内腔几何）自己推，候选点覆盖所有位置。
//
// 命中参照点走 Blockly 的连接点口径（不是指针位置）：被拖段的 previous 连接点
// （头块左上角）比 next / 嘴候选，被拖段的 next 连接点（尾块左下角）比顶部候选。
//
// 本模块不碰 DOM，node:test 可直接引用。

import type {BlockElement} from '@/engine';

import type {ConnectorRole} from './workspace-model.ts';

/**
 * 有底部 next 连接点的形状（与 Rust 的 `Shape::has_next_connection()` 对齐： stack / c / hat / bowler-hat
 * 有；stack-end / c-end / c-head 没有）。
 */
const NEXT_CONNECTION_SHAPES: ReadonlySet<string> = new Set(['stack', 'c', 'hat', 'bowler-hat']);

/**
 * 帽子形状（hat / bowler-hat）：帽子块必须是脚本头，上面不能接东西。
 */
const HAT_SHAPES: ReadonlySet<string> = new Set(['hat', 'bowler-hat']);

/**
 * 允许的全部落点语义（帽子块只允许 before）。
 */
const ALL_ROLES: ReadonlySet<ConnectorRole> = new Set(['next', 'substack', 'before']);

/**
 * 帽子块允许的落点语义：帽子只能接到别的顶层脚本头上（Scratch 的帽子带一串）。
 */
export const HAT_ROLES: ReadonlySet<ConnectorRole> = new Set(['before']);

/**
 * 判断形状是不是帽子（hat / bowler-hat）。
 *
 * @param shape - 显示列表里的形状名。
 * @returns 帽子形状返回 true。
 */
export function isHatShape(shape: string): boolean {
    return HAT_SHAPES.has(shape);
}

/**
 * 一个吸附候选点。
 */
export interface SnapCandidate {
    /**
     * 目标积木 ID。
     */
    readonly blockId: string;
    /**
     * 连接语义：`next` 接到目标下家位置、`substack` 放进 C 形嘴、`before` 接到目标之前。
     */
    readonly role: ConnectorRole;
    /**
     * 嘴部输入名（`substack` 时有效：`SUBSTACK` / `SUBSTACK2`）。
     */
    readonly input: string;
    /**
     * 连接点 X（工作区坐标）。
     */
    readonly x: number;
    /**
     * 连接点 Y（工作区坐标）。
     */
    readonly y: number;
}

/**
 * 一个可嵌入的报告器槽位。
 */
export interface SlotCandidate {
    /**
     * 宿主积木 ID。
     */
    readonly blockId: string;
    /**
     * 输入名。
     */
    readonly input: string;
    /**
     * 槽位字面量类型（影子默认值用）。
     */
    readonly inputType: number;
    /**
     * 槽位左缘 X（工作区坐标）。
     */
    readonly x: number;
    /**
     * 槽位顶缘 Y（工作区坐标）。
     */
    readonly y: number;
}

/**
 * 槽位是否接受报告器嵌入：只进数值/文本字面量槽（颜色槽 9 与菜单槽不收）。
 *
 * @param element - 槽位元素。
 * @returns 可嵌入返回 true。
 */
export function isEmbeddableSlot(element: BlockElement): boolean {
    return element.kind === 'slot' && element.inputKind === 'literal' && element.inputType !== 9;
}

/**
 * 从显示列表推导全部吸附候选点。
 *
 * 排除集合里的积木（被拖的那一段）不产生候选，避免自己吸自己。
 *
 * @param elements - 显示列表。
 * @param exclude - 要排除的积木 ID 集合。
 * @param roles - 允许的落点语义；缺省三种都允许（帽子块只允许 before）。
 * @returns 候选点列表。
 */
export function collectSnapCandidates(
    elements: readonly BlockElement[],
    exclude: ReadonlySet<string>,
    roles: ReadonlySet<ConnectorRole> = ALL_ROLES
): SnapCandidate[] {
    const candidates: SnapCandidate[] = [];
    for (const element of elements) {
        if (element.kind !== 'block' || exclude.has(element.blockId)) {
            continue;
        }
        // 1) 底部：Rust 的 next 连接点就在积木底边（x, y + 总高）。
        if (roles.has('next') && NEXT_CONNECTION_SHAPES.has(element.shape)) {
            candidates.push({
                blockId: element.blockId,
                role: 'next',
                input: '',
                x: element.x,
                y: element.y + element.h
            });
        }
        // 2) 嘴：内腔左上角就是嘴的连接点（Rust 的 x + BEAM_WIDTH / y + ROW_HEIGHT）。
        if (roles.has('substack')) {
            element.cavities.forEach((cavity, index) => {
                candidates.push({
                    blockId: element.blockId,
                    role: 'substack',
                    input: index === 0 ? 'SUBSTACK' : 'SUBSTACK2',
                    x: cavity.x,
                    y: cavity.y
                });
            });
        }
        // 3) 顶层脚本头块的顶部：显示列表里 scriptId 就是所属顶层脚本，头块 id 与之相同；
        //    帽子块上面不能接东西，不给候选。
        if (
            roles.has('before') &&
            element.scriptId !== '' &&
            element.blockId === element.scriptId &&
            !HAT_SHAPES.has(element.shape)
        ) {
            candidates.push({
                blockId: element.blockId,
                role: 'before',
                input: '',
                x: element.x,
                y: element.y
            });
        }
    }
    return candidates;
}

/**
 * 当前命中的候选（用于候选切换的粘滞判定）。
 */
export interface SnapAnchor {
    /**
     * 目标积木 ID。
     */
    readonly blockId: string;
    /**
     * 连接语义。
     */
    readonly role: ConnectorRole;
    /**
     * 嘴部输入名。
     */
    readonly input: string;
}

/**
 * 在半径内取最近的候选点。
 *
 * 参照点按候选语义取（Blockly 的连接点口径）：顶部候选（before）比被拖段的 next 连接点（尾块左下角），其余比 previous 连接点（头块左上角）。
 *
 * 候选切换带粘滞（上游 currentConnectionPreference）：当前命中的候选距离先减去 粘滞量再参与比较，两个候选距离相近时不会每帧来回跳；减完仍须落在半径内。
 *
 * @param candidates - 候选点列表。
 * @param head - 被拖段 previous 连接点（头块左上角，工作区坐标）。
 * @param tail - 被拖段 next 连接点（尾块左下角，工作区坐标）。
 * @param radius - 吸附半径（工作区单位）。
 * @param current - 上一帧命中的候选（缺省没有）。
 * @param preference - 粘滞量（工作区单位）。
 * @returns 命中的候选点；半径内没有为 null。
 */
export function nearestSnapCandidate(
    candidates: readonly SnapCandidate[],
    head: {x: number; y: number},
    tail: {x: number; y: number},
    radius: number,
    current: SnapAnchor | null = null,
    preference = 0
): SnapCandidate | null {
    let best: SnapCandidate | null = null;
    let bestDistance = radius;
    for (const candidate of candidates) {
        const origin = candidate.role === 'before' ? tail : head;
        let distance = Math.hypot(candidate.x - origin.x, candidate.y - origin.y);
        const sticky =
            current !== null &&
            current.blockId === candidate.blockId &&
            current.role === candidate.role &&
            current.input === candidate.input;
        if (sticky) {
            distance -= preference;
        }
        if (distance <= bestDistance) {
            bestDistance = distance;
            best = candidate;
        }
    }
    return best;
}

/**
 * 点到矩形的距离（点在矩形内为 0）。
 */
function distanceToRect(
    x: number,
    y: number,
    left: number,
    top: number,
    width: number,
    height: number
): number {
    const dx = Math.max(left - x, 0, x - (left + width));
    const dy = Math.max(top - y, 0, y - (top + height));
    return Math.hypot(dx, dy);
}

/**
 * 找半径内最近的可嵌入槽位（报告器吸附用）。
 *
 * 排除集合里的积木不参与：被拖报告器自己的空槽位不能成为候选，否则松手会 把它嵌进自己的输入（模型自环）。
 *
 * @param elements - 显示列表。
 * @param exclude - 要排除的宿主积木 ID 集合。
 * @param x - 参照点 X（工作区坐标）。
 * @param y - 参照点 Y（工作区坐标）。
 * @param radius - 槽位吸附半径（工作区单位）。
 * @returns 命中的槽位；半径内没有为 null。
 */
export function nearestEmbeddableSlot(
    elements: readonly BlockElement[],
    exclude: ReadonlySet<string>,
    x: number,
    y: number,
    radius: number
): SlotCandidate | null {
    let best: SlotCandidate | null = null;
    let bestDistance = radius;
    for (const element of elements) {
        if (!isEmbeddableSlot(element) || exclude.has(element.blockId)) {
            continue;
        }
        const distance = distanceToRect(x, y, element.x, element.y, element.w, element.h);
        if (distance <= bestDistance) {
            bestDistance = distance;
            best = {
                blockId: element.blockId,
                input: element.input,
                inputType: element.inputType,
                x: element.x,
                y: element.y
            };
        }
    }
    return best;
}
