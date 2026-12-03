<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, reactive, watch} from 'vue';

import {useI18n} from '@/i18n';
import {presentError} from '@/library/error-text';
import {desktopProjects, parsePlatformErrorCode, type DesktopGitConflictStages} from '@/platform';

import {
    buildMergeModel,
    collectChoices,
    formatShapeDiff,
    isChoiceAllowed,
    type MergeChoiceKind,
    type MergeStageTexts
} from './merge-model';
import type {ProjectShape, ProjectShapeDiff} from './project-summary';

// 裁决按钮的三项（顺序即界面顺序；舞台只渲染前两项）
const CHOICE_KINDS: readonly MergeChoiceKind[] = ['ours', 'theirs', 'both'];

// 裁决 → 文案键
const CHOICE_LABEL_KEYS = {
    ours: 'git.merge.keepOurs',
    theirs: 'git.merge.keepTheirs',
    both: 'git.merge.keepBoth'
} as const;

// 对话框里的集中状态：三阶段、裁决表、忙态、提示与合并说明
const state = reactive({
    loading: false,
    stages: null as DesktopGitConflictStages | null,
    decisions: {} as Record<string, MergeChoiceKind>,
    busy: false,
    alert: null as {readonly title: string; readonly text: string; readonly detail: string} | null,
    message: ''
});

// 当前语言与翻译函数
const {t} = useI18n();

const props = defineProps<{
    open: boolean;
    projectId: string;
    /**
     * 写操作前的保存钩子：编辑器有未保存修改时先保存并等待完成； 缺省（浏览器示例）视为已保存。
     */
    ensureSaved?: () => Promise<boolean>;
    /**
     * 页面级轻提示（复用 App 的 ToastHost）。
     */
    notify?: (message: string) => void;
}>();

const emit = defineEmits<{
    close: [];
    reload: [];
}>();

// 视图模型：三阶段 + 当前裁决；stages 缺失时为空壳
const model = computed(() => {
    const stages = state.stages;
    const texts: MergeStageTexts = {
        base: stages?.base ?? null,
        ours: stages?.ours ?? null,
        theirs: stages?.theirs ?? null
    };
    return buildMergeModel(texts, state.decisions);
});
// 顶部自动合并摘要（角色 / 积木）
const summaryText = computed(() =>
    t('git.merge.summaryMerged', {
        roles: model.value.mergedRoles,
        blocks: model.value.mergedBlocks
    })
);
// 冲突角色数提示（没有冲突时不显示）
const conflictText = computed(() =>
    model.value.cards.length === 0
        ? ''
        : t('git.merge.summaryConflicts', {n: model.value.cards.length})
);
// 完成按钮是否可用：全部裁决且不忙
const canComplete = computed(() => model.value.complete && !state.busy);
// 四项指标的本地化标签（卡片摘要用）
const shapeLabels = computed(() => ({
    roles: t('git.merge.shapeRoles'),
    blocks: t('git.merge.shapeBlocks'),
    costumes: t('git.merge.shapeCostumes'),
    sounds: t('git.merge.shapeSounds')
}));

onMounted(() => {
    window.addEventListener('keydown', onKeydown);
    if (props.open) {
        void loadStages();
    }
});

onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown);
});

/**
 * 打开 / 关闭时读取或清空合并状态。
 */
watch(
    () => props.open,
    open => {
        if (open) {
            void loadStages();
        } else {
            state.stages = null;
            state.decisions = {};
            state.alert = null;
        }
    }
);

/**
 * 读取三阶段文本与冲突清单；不在合并中时给出说明。
 */
async function loadStages(): Promise<void> {
    state.loading = true;
    state.alert = null;
    try {
        const stages = await desktopProjects.gitConflictStages(props.projectId);
        state.stages = stages;
        if (!stages.merging) {
            state.alert = {
                title: '',
                text: t('git.merge.notMerging'),
                detail: ''
            };
        }
    } catch (cause) {
        state.alert = presentMergeError(cause);
    } finally {
        state.loading = false;
    }
}

/**
 * 选择某个冲突角色的裁决。
 *
 * @param name - 角色名。
 * @param kind - 裁决。
 */
function choose(name: string, kind: MergeChoiceKind): void {
    if (state.busy) {
        return;
    }
    state.decisions = {...state.decisions, [name]: kind};
}

/**
 * 卡片上该裁决是否已被选中。
 *
 * @param name - 角色名。
 * @param kind - 裁决。
 * @returns 选中时为 true。
 */
function isChosen(name: string, kind: MergeChoiceKind): boolean {
    return state.decisions[name] === kind;
}

/**
 * 卡片可见的裁决按钮（舞台只有前两项）。
 *
 * @param isStage - 是否舞台。
 * @returns 按界面顺序的裁决列表。
 */
function choicesFor(isStage: boolean): readonly MergeChoiceKind[] {
    return isStage ? CHOICE_KINDS.filter(kind => kind !== 'both') : CHOICE_KINDS;
}

/**
 * 卡片是否允许某个裁决（防手滑）。
 *
 * @param isStage - 是否舞台。
 * @param kind - 裁决。
 * @returns 允许时为 true。
 */
function choiceAllowed(isStage: boolean, kind: MergeChoiceKind): boolean {
    return isChoiceAllowed({isStage}, kind);
}

/**
 * 把单侧规模格式化成「角色 2 · 积木 5 …」。
 *
 * @param shape - 单侧规模；null 表示该侧没有这个角色。
 * @returns 展示文本。
 */
function shapeLine(shape: ProjectShape | null): string {
    if (shape === null) {
        return '—';
    }
    const labels = shapeLabels.value;
    return [
        `${labels.roles} ${shape.roles}`,
        `${labels.blocks} ${shape.blocks}`,
        `${labels.costumes} ${shape.costumes}`,
        `${labels.sounds} ${shape.sounds}`
    ].join(' · ');
}

/**
 * 把「相对原来」的规模变化格式化成一行。
 *
 * @param diff - 单侧相对祖先的对比。
 * @returns 展示文本；任一侧缺失时给「没有变化」。
 */
function diffLine(diff: ProjectShapeDiff): string {
    // 任一侧缺失（我或对方删了这个角色）= 没有可比内容。
    if (diff.parseFailed) {
        return '—';
    }
    if (!diff.changed) {
        return t('git.merge.shapeUnchanged');
    }
    const parts = formatShapeDiff(diff, shapeLabels.value, (sign, n) =>
        t('git.merge.shapeDelta', {sign, n})
    );
    return parts.length === 0 ? t('git.merge.shapeUnchanged') : parts.join(' · ');
}

/**
 * 完成合并：提交全部裁决给宿主，成功后通知父组件重载作品。
 */
async function complete(): Promise<void> {
    if (state.busy) {
        return;
    }
    const choices = collectChoices(model.value, state.decisions);
    if (choices === null) {
        state.alert = {title: '', text: t('git.merge.decideAllFirst'), detail: ''};
        return;
    }
    state.busy = true;
    state.alert = null;
    try {
        if (!(await runEnsureSaved())) {
            state.alert = {title: '', text: t('git.merge.saveFirstFailed'), detail: ''};
            return;
        }
        const message =
            state.message.trim() === '' ? t('git.merge.messagePlaceholder') : state.message.trim();
        const result = await desktopProjects.gitMergeResolve(props.projectId, choices, message);
        if (result.manualPaths.length > 0) {
            state.alert = {
                title: t('git.merge.manualTitle'),
                text: t('git.merge.manualText', {paths: result.manualPaths.join('、')}),
                detail: ''
            };
            return;
        }
        props.notify?.(t('git.merge.mergedDone'));
        emit('reload');
        emit('close');
    } catch (cause) {
        state.alert = presentMergeError(cause);
    } finally {
        state.busy = false;
    }
}

/**
 * 放弃合并：`git merge --abort`，成功后通知父组件重载作品。
 */
async function abort(): Promise<void> {
    if (state.busy) {
        return;
    }
    state.busy = true;
    state.alert = null;
    try {
        if (!(await runEnsureSaved())) {
            state.alert = {title: '', text: t('git.merge.saveFirstFailed'), detail: ''};
            return;
        }
        await desktopProjects.gitMergeAbort(props.projectId);
        props.notify?.(t('git.merge.abortedDone'));
        emit('reload');
        emit('close');
    } catch (cause) {
        state.alert = presentMergeError(cause);
    } finally {
        state.busy = false;
    }
}

/**
 * 写操作前的保存钩子；没有提供时视为已保存。
 *
 * @returns 可以继续操作时为 true。
 */
async function runEnsureSaved(): Promise<boolean> {
    if (props.ensureSaved === undefined) {
        return true;
    }
    return await props.ensureSaved();
}

/**
 * 关闭对话框（忙时禁止关闭）。
 */
function close(): void {
    if (state.busy) {
        return;
    }
    emit('close');
}

/**
 * Esc 关闭（仅打开且不忙时响应）。
 *
 * @param event - 键盘事件。
 */
function onKeydown(event: KeyboardEvent): void {
    if (props.open && event.key === 'Escape') {
        close();
    }
}

/**
 * 把异常转成弹窗提示：已登记错误码用本地化标题 / 文案，未登记保留原文。
 *
 * @param cause - 捕获到的异常。
 * @returns 提示信息。
 */
function presentMergeError(cause: unknown): {
    readonly title: string;
    readonly text: string;
    readonly detail: string;
} {
    const raw = cause instanceof Error ? cause.message : String(cause);
    if (parsePlatformErrorCode(cause) === null) {
        return {title: '', text: raw, detail: ''};
    }
    const presented = presentError(cause);
    return {title: presented.title, text: presented.text, detail: raw};
}
</script>

<template>
    <Teleport to="body">
        <div
            v-if="props.open"
            class="dialog-overlay"
            role="dialog"
            aria-modal="true"
            :aria-label="t('git.merge.title')"
            @click.self="close"
        >
            <div class="dialog merge-dialog" data-testid="merge-resolver">
                <header class="dialog__header">
                    <h2 class="dialog__title">{{ t('git.merge.title') }}</h2>
                    <button
                        type="button"
                        class="dialog__close"
                        :aria-label="t('common.close')"
                        :disabled="state.busy"
                        @click="close"
                    >
                        ✕
                    </button>
                </header>
                <div class="dialog__body merge-dialog__body">
                    <p v-if="state.loading" class="merge-dialog__hint">
                        {{ t('git.panel.loading') }}
                    </p>
                    <template v-else>
                        <div
                            v-if="state.alert !== null"
                            class="merge-dialog__alert"
                            role="alert"
                            data-testid="merge-alert"
                        >
                            <p v-if="state.alert.title !== ''" class="merge-dialog__alert-title">
                                {{ state.alert.title }}
                            </p>
                            <p class="merge-dialog__alert-text">{{ state.alert.text }}</p>
                            <details
                                v-if="
                                    state.alert.detail !== '' &&
                                    state.alert.detail !== state.alert.text
                                "
                            >
                                <summary class="merge-dialog__details">
                                    {{ t('git.panel.technicalDetails') }}
                                </summary>
                                <pre class="merge-dialog__raw">{{ state.alert.detail }}</pre>
                            </details>
                        </div>

                        <p class="merge-dialog__summary" data-testid="merge-summary">
                            <span class="merge-dialog__summary-label">
                                {{ t('git.merge.summaryTitle') }}
                            </span>
                            {{ summaryText }}
                            <span
                                v-if="conflictText !== ''"
                                class="merge-dialog__summary-conflicts"
                            >
                                · {{ conflictText }}
                            </span>
                        </p>

                        <section
                            v-for="card in model.cards"
                            :key="card.name"
                            class="merge-card"
                            data-testid="merge-card"
                        >
                            <header class="merge-card__header">
                                <span class="merge-card__name">{{ card.name }}</span>
                                <span v-if="card.isStage" class="merge-card__badge">
                                    {{ t('editor.spriteInfo.stage') }}
                                </span>
                            </header>
                            <dl class="merge-card__shapes">
                                <div class="merge-card__shape">
                                    <dt>{{ t('git.merge.cardMine') }}</dt>
                                    <dd>{{ shapeLine(card.ours) }}</dd>
                                </div>
                                <div class="merge-card__shape merge-card__shape--muted">
                                    <dt>{{ t('git.merge.cardTheirs') }}</dt>
                                    <dd>{{ shapeLine(card.theirs) }}</dd>
                                </div>
                                <div class="merge-card__shape merge-card__shape--muted">
                                    <dt>{{ t('git.merge.cardBase') }}</dt>
                                    <dd>{{ shapeLine(card.base) }}</dd>
                                </div>
                            </dl>
                            <p class="merge-card__diff">
                                {{ t('git.merge.cardMine') }}：{{ diffLine(card.oursVsBase) }}
                            </p>
                            <p class="merge-card__diff merge-card__diff--muted">
                                {{ t('git.merge.cardTheirs') }}：{{ diffLine(card.theirsVsBase) }}
                            </p>
                            <div class="merge-card__choices">
                                <button
                                    v-for="kind in choicesFor(card.isStage)"
                                    :key="kind"
                                    type="button"
                                    :class="[
                                        'btn',
                                        'merge-card__choice',
                                        isChosen(card.name, kind)
                                            ? 'btn--primary'
                                            : 'btn--secondary'
                                    ]"
                                    :data-testid="`merge-choice-${kind}-${card.name}`"
                                    :aria-pressed="isChosen(card.name, kind)"
                                    :disabled="state.busy || !choiceAllowed(card.isStage, kind)"
                                    @click="choose(card.name, kind)"
                                >
                                    {{ t(CHOICE_LABEL_KEYS[kind]) }}
                                </button>
                            </div>
                            <p v-if="card.isStage" class="merge-card__note">
                                {{ t('git.merge.stageNoBoth') }}
                            </p>
                        </section>

                        <label class="merge-dialog__message">
                            <span class="merge-dialog__label">{{
                                t('git.merge.messageLabel')
                            }}</span>
                            <input
                                v-model="state.message"
                                class="merge-dialog__input"
                                data-testid="merge-message"
                                type="text"
                                :placeholder="t('git.merge.messagePlaceholder')"
                                :disabled="state.busy"
                            />
                        </label>
                    </template>
                </div>
                <div class="dialog__footer merge-dialog__footer">
                    <button
                        type="button"
                        class="btn btn--secondary"
                        data-testid="merge-abort"
                        :disabled="state.busy || state.stages === null"
                        @click="abort"
                    >
                        {{ t('git.merge.abort') }}
                    </button>
                    <button
                        type="button"
                        class="btn btn--primary"
                        data-testid="merge-complete"
                        :disabled="!canComplete"
                        @click="complete"
                    >
                        {{ t('git.merge.complete') }}
                    </button>
                </div>
            </div>
        </div>
    </Teleport>
</template>

<style lang="scss" scoped>
.merge-dialog {
    width: min(48rem, 94vw);
}

.merge-dialog__body {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-md);
}

.merge-dialog__hint {
    margin: 0;
    color: var(--t-text-secondary);
}

.merge-dialog__summary {
    margin: 0;
    padding: var(--t-space-sm) var(--t-space);
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
    font-weight: 700;
}

.merge-dialog__summary-label {
    color: var(--t-text-secondary);
    font-weight: 400;
}

.merge-dialog__summary-conflicts {
    color: var(--t-red-primary);
}

.merge-card {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
    padding: var(--t-space);
    border: 1px solid var(--t-ui-tertiary);
    border-radius: var(--t-radius-lg);
    background: var(--t-ui-white);
}

.merge-card__header {
    display: flex;
    align-items: center;
    gap: var(--t-space-sm);
}

.merge-card__name {
    font-size: var(--t-font-size-lg);
    font-weight: 700;
}

.merge-card__badge {
    padding: 0 0.375rem;
    border-radius: var(--t-radius);
    background: var(--t-ui-tertiary);
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

.merge-card__shapes {
    display: grid;
    gap: var(--t-space-sm);
    margin: 0;
}

.merge-card__shape {
    display: flex;
    flex-wrap: wrap;
    gap: var(--t-space-sm);
}

.merge-card__shape dt {
    flex: 0 0 4.5rem;
    color: var(--t-text-secondary);
}

.merge-card__shape dd {
    margin: 0;
}

.merge-card__shape--muted dd {
    color: var(--t-text-secondary);
}

.merge-card__diff {
    margin: 0;
    font-size: var(--t-font-size-sm);
}

.merge-card__diff--muted {
    color: var(--t-text-secondary);
}

.merge-card__choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
    gap: var(--t-space-sm);
}

.merge-card__choice {
    min-height: var(--t-touch-target);
}

.merge-card__note {
    margin: 0;
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

.merge-dialog__alert {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
    padding: var(--t-space);
    border: 1px solid var(--t-red-primary);
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
}

.merge-dialog__alert-title {
    margin: 0;
    color: var(--t-red-primary);
    font-weight: 700;
}

.merge-dialog__alert-text {
    margin: 0;
}

.merge-dialog__details {
    cursor: pointer;
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

.merge-dialog__raw {
    max-height: 10rem;
    margin: var(--t-space-sm) 0 0;
    padding: var(--t-space);
    overflow: auto;
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: var(--t-font-size-sm);
    white-space: pre-wrap;
}

.merge-dialog__message {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
}

.merge-dialog__label {
    color: var(--t-text-secondary);
}

.merge-dialog__input {
    min-height: var(--t-touch-target);
    padding: 0 var(--t-space);
    border: 1px solid var(--t-ui-tertiary);
    border-radius: var(--t-radius);
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font: inherit;
}

.merge-dialog__footer {
    flex-wrap: wrap;
}
</style>
