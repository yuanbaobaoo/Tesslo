// 合并裁决的视图模型（纯函数）：从 Git 冲突三阶段文本派生角色级卡片、
// 裁决状态与孩子可读摘要。
//
// 判定口径与宿主侧一致：舞台固定配舞台，角色按名字配对；一边删、另一边
// 没改 = 一致删除（不产生卡片），一边删、另一边改 = 冲突。真正的积木级
// 三方合并在宿主（core/src/host/git_merge.rs）完成，本模块只负责展示与
// 决策收集，不产出最终工程。

import {
    compareProjectShapes,
    readProjectShape,
    type ProjectShape,
    type ProjectShapeDiff
} from './project-summary.ts';

/**
 * 孩子对冲突角色的三选一裁决。
 */
export type MergeChoiceKind = 'ours' | 'theirs' | 'both';

/**
 * 冲突三阶段文本（宿主 `project_git_conflict_stages` 的返回，缺失阶段为 null）。
 */
export interface MergeStageTexts {
    readonly base: string | null;
    readonly ours: string | null;
    readonly theirs: string | null;
}

/**
 * 一张冲突角色卡片。
 */
export interface MergeCard {
    /**
     * 角色名（裁决定位键，也是宿主侧的配对键）。
     */
    readonly name: string;
    /**
     * 是否舞台（舞台不能复制，「两份都留」不可用）。
     */
    readonly isStage: boolean;
    /**
     * 我的版本规模；我这边删了角色时为 null。
     */
    readonly ours: ProjectShape | null;
    /**
     * 对方版本规模；对方删了角色时为 null。
     */
    readonly theirs: ProjectShape | null;
    /**
     * 共同祖先规模；没有祖先（双方各自新增）时为 null。
     */
    readonly base: ProjectShape | null;
    /**
     * 我的相对祖先的增减（只算我方改动）。
     */
    readonly oursVsBase: ProjectShapeDiff;
    /**
     * 对方相对祖先的增减（只算对方改动）。
     */
    readonly theirsVsBase: ProjectShapeDiff;
}

/**
 * 模型里的裁决表：角色名 → 裁决。
 */
export type MergeDecisions = Readonly<Record<string, MergeChoiceKind>>;

/**
 * 整个合并对话框的视图模型。
 */
export interface MergeModel {
    /**
     * 冲突角色卡片（按我的角色顺序）。
     */
    readonly cards: readonly MergeCard[];
    /**
     * 自动合并（无需裁决）的角色数。
     */
    readonly mergedRoles: number;
    /**
     * 自动合并结果里的积木总数（非舞台角色）。
     */
    readonly mergedBlocks: number;
    /**
     * 是否所有冲突角色都已裁决。
     */
    readonly complete: boolean;
}

/**
 * 任一阶段可解析的工程（targets 数组非空校验由调用方保证）。
 */
interface StageProject {
    readonly targets: readonly Record<string, unknown>[];
}

/**
 * 稳定序列化：递归按对象键排序，避免键顺序差异被误判成内容不同。
 *
 * @param value - 任意 JSON 值。
 * @returns 稳定文本。
 */
function stableJson(value: unknown): string {
    return JSON.stringify(sortValue(value));
}

/**
 * 递归排序对象键（数组保持顺序）。
 *
 * @param value - 任意 JSON 值。
 * @returns 排序后的副本。
 */
function sortValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(sortValue);
    }
    if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        const sorted: Record<string, unknown> = {};
        for (const key of Object.keys(record).sort()) {
            sorted[key] = sortValue(record[key]);
        }
        return sorted;
    }
    return value;
}

/**
 * 解析一个阶段的工程文本。
 *
 * @param text - 阶段文本；null 表示该阶段缺失。
 * @returns 工程对象；文本非法或缺 targets 数组时为 null。
 */
export function parseStageProject(text: string | null): StageProject | null {
    if (text === null) {
        return null;
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return null;
    }
    if (parsed === null || typeof parsed !== 'object') {
        return null;
    }
    const targets = (parsed as {targets?: unknown}).targets;
    if (!Array.isArray(targets)) {
        return null;
    }
    return {targets: targets as Record<string, unknown>[]};
}

/**
 * 取工程里的舞台（isStage 严格为 true）。
 *
 * @param project - 工程。
 * @returns 舞台 target；没有时为 null。
 */
function stageOf(project: StageProject | null): Record<string, unknown> | null {
    if (project === null) {
        return null;
    }
    return project.targets.find(target => target.isStage === true) ?? null;
}

/**
 * 取工程里的非舞台角色。
 *
 * @param project - 工程。
 * @returns 角色列表（保持原顺序）。
 */
function spritesOf(project: StageProject | null): Record<string, unknown>[] {
    if (project === null) {
        return [];
    }
    return project.targets.filter(target => target.isStage !== true);
}

/**
 * 取 target 的名字（缺失按空串）。
 *
 * @param target - Target 对象。
 * @returns 名字。
 */
function targetName(target: Record<string, unknown> | null): string {
    const name = target?.['name'];
    return typeof name === 'string' ? name : '';
}

/**
 * 深比较两个 target（稳定序列化口径）；任一侧缺失时只在都缺失时相等。
 *
 * @param left - 左侧 target。
 * @param right - 右侧 target。
 * @returns 内容相同（含都缺失）时为 true。
 */
function sameTarget(
    left: Record<string, unknown> | null,
    right: Record<string, unknown> | null
): boolean {
    if (left === null || right === null) {
        return left === right;
    }
    return stableJson(left) === stableJson(right);
}

/**
 * 把单个 target 包装成可比较的工程文本（复用 `compareProjectShapes`）。
 *
 * @param target - 单个 target；null 表示该侧没有这个角色。
 * @returns 工程文本或 null。
 */
function shapeText(target: Record<string, unknown> | null): string | null {
    return target === null ? null : JSON.stringify({targets: [target]});
}

/**
 * 构造一张冲突卡片。
 *
 * @param name - 角色名。
 * @param isStage - 是否舞台。
 * @param base - 祖先版本。
 * @param ours - 我的版本。
 * @param theirs - 对方版本。
 * @returns 卡片。
 */
function buildCard(
    name: string,
    isStage: boolean,
    base: Record<string, unknown> | null,
    ours: Record<string, unknown> | null,
    theirs: Record<string, unknown> | null
): MergeCard {
    return {
        name,
        isStage,
        ours: readProjectShape(shapeText(ours)),
        theirs: readProjectShape(shapeText(theirs)),
        base: readProjectShape(shapeText(base)),
        oursVsBase: compareProjectShapes(shapeText(base), shapeText(ours)),
        theirsVsBase: compareProjectShapes(shapeText(base), shapeText(theirs))
    };
}

/**
 * 从三阶段文本构造合并对话框视图模型。
 *
 * @param stages - 冲突三阶段文本。
 * @param decisions - 当前裁决表（角色名 → 裁决）。
 * @returns 视图模型；`ours` / `theirs` 都缺失或无法解析时没有卡片。
 */
export function buildMergeModel(
    stages: MergeStageTexts,
    decisions: MergeDecisions = {}
): MergeModel {
    const base = parseStageProject(stages.base);
    const ours = parseStageProject(stages.ours);
    const theirs = parseStageProject(stages.theirs);
    const baseStage = stageOf(base);
    const oursStage = stageOf(ours);
    const theirsStage = stageOf(theirs);
    const cards: MergeCard[] = [];
    let mergedRoles = 0;
    let mergedBlocks = 0;

    /**
     * 汇总一个自动合并（无需裁决）的角色。
     *
     * @param target - 合并后保留的 target。
     */
    const acceptMerged = (target: Record<string, unknown>): void => {
        if (target.isStage === true) {
            return;
        }
        mergedRoles += 1;
        const blocks = target['blocks'];
        if (blocks !== null && typeof blocks === 'object') {
            mergedBlocks += Object.keys(blocks).length;
        }
    };

    /**
     * 判定一对配对好的 target：自动合并 / 一致删除 / 冲突卡片。
     *
     * @param name - 角色名（裁决定位键）。
     * @param isStage - 是否舞台。
     * @param baseTarget - 祖先版本；null = 祖先没有这个角色。
     * @param oursTarget - 我的版本；null = 我这边删了。
     * @param theirsTarget - 对方版本；null = 对方删了。
     */
    const consider = (
        name: string,
        isStage: boolean,
        baseTarget: Record<string, unknown> | null,
        oursTarget: Record<string, unknown> | null,
        theirsTarget: Record<string, unknown> | null
    ): void => {
        if (oursTarget === null && theirsTarget === null) {
            return;
        }
        if (oursTarget === null || theirsTarget === null) {
            const survivor = oursTarget ?? theirsTarget;
            if (survivor === null) {
                return;
            }
            const untouched = sameTarget(baseTarget, survivor);
            if (baseTarget !== null && untouched) {
                // 一边删、另一边没改：一致删除，不产生条目。
                return;
            }
            if (baseTarget !== null && !untouched) {
                cards.push(buildCard(name, isStage, baseTarget, oursTarget, theirsTarget));
                return;
            }
            // 没有祖先：另一边新增，保留。
            acceptMerged(survivor);
            return;
        }
        if (sameTarget(oursTarget, theirsTarget)) {
            acceptMerged(oursTarget);
            return;
        }
        if (baseTarget !== null && sameTarget(baseTarget, oursTarget)) {
            acceptMerged(theirsTarget);
            return;
        }
        if (baseTarget !== null && sameTarget(baseTarget, theirsTarget)) {
            acceptMerged(oursTarget);
            return;
        }
        cards.push(buildCard(name, isStage, baseTarget, oursTarget, theirsTarget));
    };

    // 舞台固定配对（名字不参与）。
    if (oursStage !== null || theirsStage !== null) {
        const stageName = targetName(oursStage ?? theirsStage) || 'Stage';
        consider(stageName, true, baseStage, oursStage, theirsStage);
    }

    // 角色按名字配对；我的顺序在前，对方独有追加在后。
    const theirsSprites = spritesOf(theirs);
    const baseSprites = spritesOf(base);
    const seen = new Set<string>();
    for (const oursSprite of spritesOf(ours)) {
        const name = targetName(oursSprite);
        seen.add(name);
        const theirsSprite = theirsSprites.find(sprite => targetName(sprite) === name) ?? null;
        const baseSprite = baseSprites.find(sprite => targetName(sprite) === name) ?? null;
        consider(name, false, baseSprite, oursSprite, theirsSprite);
    }
    for (const theirsSprite of theirsSprites) {
        const name = targetName(theirsSprite);
        if (seen.has(name)) {
            continue;
        }
        seen.add(name);
        const baseSprite = baseSprites.find(sprite => targetName(sprite) === name) ?? null;
        consider(name, false, baseSprite, null, theirsSprite);
    }

    const complete = cards.every(card => {
        const kind = decisions[card.name];
        if (kind === undefined) {
            return false;
        }
        return card.isStage ? kind !== 'both' : true;
    });
    return {cards, mergedRoles, mergedBlocks, complete};
}

/**
 * 判定一个裁绝对该卡片是否可用（舞台只允许前两项）。
 *
 * @param card - 冲突卡片。
 * @param kind - 裁决。
 * @returns 可用时为 true。
 */
export function isChoiceAllowed(card: {readonly isStage: boolean}, kind: MergeChoiceKind): boolean {
    return card.isStage ? kind !== 'both' : true;
}

/**
 * 收集裁决表，供宿主 `project_git_merge_resolve` 使用。
 *
 * @param model - 视图模型。
 * @param decisions - 裁决表。
 * @returns 角色名 → 裁决；仍有未裁决角色时返回 null。
 */
export function collectChoices(
    model: MergeModel,
    decisions: MergeDecisions
): Record<string, MergeChoiceKind> | null {
    const choices: Record<string, MergeChoiceKind> = {};
    for (const card of model.cards) {
        const kind = decisions[card.name];
        if (kind === undefined || !isChoiceAllowed(card, kind)) {
            return null;
        }
        choices[card.name] = kind;
    }
    return choices;
}

/**
 * 把一组规模变化格式化成「角色 3（+1） · 积木 12（−2）」的中文摘要部分。
 *
 * 数值与符号按 label 顺序拼接；调用方负责本地化标签与符号文本。
 *
 * @param diff - 两个版本的规模对比。
 * @param labels - 四项指标标签（role / block / costume / sound）。
 * @param formatDelta - 增量格式化回调（符号 + 数字 → 文本）。
 * @returns 指标文本列表。
 */
export function formatShapeDiff(
    diff: ProjectShapeDiff,
    labels: {
        readonly roles: string;
        readonly blocks: string;
        readonly costumes: string;
        readonly sounds: string;
    },
    formatDelta: (sign: string, n: number) => string
): string[] {
    const before = diff.before;
    const after = diff.after;
    if (diff.parseFailed || before === null || after === null) {
        return [];
    }
    const metric = (label: string, from: number, to: number): string => {
        const delta = to - from;
        if (delta === 0) {
            return `${label} ${to}`;
        }
        return `${label} ${to}${formatDelta(delta > 0 ? '+' : '−', Math.abs(delta))}`;
    };
    return [
        metric(labels.roles, before.roles, after.roles),
        metric(labels.blocks, before.blocks, after.blocks),
        metric(labels.costumes, before.costumes, after.costumes),
        metric(labels.sounds, before.sounds, after.sounds)
    ];
}
