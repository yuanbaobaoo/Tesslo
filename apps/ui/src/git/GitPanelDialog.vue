<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, reactive, watch} from 'vue';

import {useI18n} from '@/i18n';
import {presentError} from '@/library/error-text';
import {
    desktopProjects,
    parsePlatformErrorCode,
    type DesktopGitBranch,
    type DesktopGitCommandResult,
    type DesktopGitConflictStages,
    type DesktopGitLogEntry,
    type DesktopGitProjectDiff,
    type DesktopGitStatus
} from '@/platform';

import {copyText} from './clipboard';
import MergeResolverDialog from './MergeResolverDialog.vue';
import {compareProjectShapes} from './project-summary';
import {onGitRefresh} from './refresh-bus';

// 版本面板里的写操作种类（与按钮一一对应）
type GitAction = 'commit' | 'checkout' | 'pull' | 'push' | 'merge';

// 一次写操作的结果：code -1 表示宿主拒绝了调用（如 Git 缺失 / 超时）
interface GitActionResult {
    readonly kind: GitAction;
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
}

// 面板错误展示：标题 + 文案 + 可折叠技术详情 + 是否提供「重试」
interface PanelAlert {
    readonly title: string;
    readonly text: string;
    readonly detail: string;
    readonly retry: boolean;
}

// 当前界面语言与翻译函数
const {t} = useI18n();

// 面板集中状态：四块内容 + 输入 + busy + 最近一次操作结果 + 路径复制反馈
const state = reactive({
    available: true,
    version: '',
    loading: false,
    alert: null as PanelAlert | null,
    status: null as DesktopGitStatus | null,
    log: [] as DesktopGitLogEntry[],
    branches: [] as DesktopGitBranch[],
    diff: null as DesktopGitProjectDiff | null,
    location: '',
    selectedBranch: '',
    message: '',
    busy: '' as '' | GitAction,
    result: null as GitActionResult | null,
    copyState: '' as '' | 'ok' | 'fail',
    // 合并中状态与冲突数（横幅 / 分叉提示用）
    merging: false,
    conflicts: 0,
    // 拉取失败后的合并引导；空串 = 不显示
    mergeHint: '',
    // 裁决对话框是否打开
    resolverOpen: false
});

// 加载序号：关闭 / 重开时丢弃上一次请求的迟到结果
let loadToken = 0;
// 复制反馈的复位定时器
let copyTimer: ReturnType<typeof setTimeout> | null = null;
// Git 刷新信号（作品文件夹弹窗改标记后经本面板转给父组件）的退订函数
let offGitRefresh: (() => void) | null = null;

const props = defineProps<{
    open: boolean;
    projectId: string;
    /**
     * 页面级轻提示（复用 App 的 ToastHost）；缺省时只靠面板结果区。
     */
    notify?: (message: string) => void;
    /**
     * 写操作前的保存钩子：编辑器有未保存修改时先保存并等待完成； 缺省（浏览器示例）视为已保存。
     */
    ensureSaved?: () => Promise<boolean>;
}>();

const emit = defineEmits<{
    close: [];
    refresh: [];
    /**
     * 请求父组件从磁盘重新加载作品（切换 / 拉取 / 合并 / 裁决 / 放弃后）。
     */
    reload: [];
}>();

// 当前分支名（detached 时为空串）
const currentBranch = computed(() => state.status?.branch ?? '');
// 分支展示文案：detached HEAD 用固定说明
const branchLabel = computed(() =>
    currentBranch.value === '' ? t('git.panel.detached') : currentBranch.value
);
// 领先提交数
const ahead = computed(() => state.status?.ahead ?? 0);
// 落后提交数
const behind = computed(() => state.status?.behind ?? 0);
// 两边都有新提交：拉取只能走合并
const diverged = computed(() => ahead.value > 0 && behind.value > 0);
// ahead / behind 展示文本：两段之间用 · 分隔
const trackingText = computed(() => {
    const parts: string[] = [];
    if (ahead.value > 0) {
        parts.push(t('git.panel.ahead', {n: ahead.value}));
    }
    if (behind.value > 0) {
        parts.push(t('git.panel.behind', {n: behind.value}));
    }
    return parts.join(' · ');
});
// 变更文件列表
const entries = computed(() => state.status?.entries ?? []);
// 切换按钮是否可用：目标分支与当前分支不同且没有正在执行的操作
const canSwitch = computed(
    () =>
        state.selectedBranch !== '' &&
        state.selectedBranch !== currentBranch.value &&
        state.busy === ''
);
// 路径复制按钮文案（复制成功短暂显示「已复制」）
const copyLabel = computed(() =>
    state.copyState === 'ok' ? t('git.panel.copied') : t('git.panel.copyPath')
);
// 最近一次操作的结果标题：成功 / 失败（退出码）
const resultTitle = computed(() => {
    const result = state.result;
    if (result === null) {
        return '';
    }
    return result.code === 0
        ? t('git.panel.resultOk')
        : t('git.panel.resultFailed', {code: result.code});
});
// 孩子可读摘要：HEAD 与工作区规模对比；解析失败时回退文件级差异
const summaryText = computed(() => {
    const diff = state.diff;
    if (diff === null) {
        return '';
    }
    if (diff.head === null && diff.work === null) {
        return t('git.panel.summaryNoVersion');
    }
    const comparison = compareProjectShapes(diff.head, diff.work);
    if (comparison.parseFailed || comparison.before === null || comparison.after === null) {
        return t('git.panel.summaryUnavailable');
    }
    if (!comparison.changed) {
        return t('git.panel.summaryNoChange');
    }
    return [
        formatMetric(t('git.panel.summaryRoles'), comparison.before.roles, comparison.after.roles),
        formatMetric(
            t('git.panel.summaryBlocks'),
            comparison.before.blocks,
            comparison.after.blocks
        ),
        formatMetric(
            t('git.panel.summaryCostumes'),
            comparison.before.costumes,
            comparison.after.costumes
        ),
        formatMetric(
            t('git.panel.summarySounds'),
            comparison.before.sounds,
            comparison.after.sounds
        )
    ].join(' · ');
});

onMounted(() => {
    window.addEventListener('keydown', onKeydown);
    // 借用本面板已接好的 refresh 链路上报识别结果变化（作品文件夹弹窗改标记时）。
    offGitRefresh = onGitRefresh(() => emit('refresh'));
    if (props.open) {
        void loadPanel();
    }
});

onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown);
    if (copyTimer !== null) {
        clearTimeout(copyTimer);
    }
    offGitRefresh?.();
    offGitRefresh = null;
});

/**
 * 打开时读取面板数据；关闭期间到达的结果直接丢弃。
 */
watch(
    () => props.open,
    open => {
        if (open) {
            void loadPanel();
        }
    }
);

/**
 * 读可用性与四块数据；可用性不可用时只显示置灰说明。
 */
async function loadPanel(): Promise<void> {
    const token = ++loadToken;
    state.loading = true;
    state.alert = null;
    state.result = null;
    // 打开面板即落盘：面板读的是磁盘内容，不能比编辑器落后。
    if (!(await runEnsureSaved())) {
        if (token === loadToken) {
            state.alert = {
                title: '',
                text: t('git.merge.saveFirstFailed'),
                detail: '',
                retry: false
            };
            state.loading = false;
        }
        return;
    }
    try {
        const availability = await desktopProjects.gitAvailable();
        if (token !== loadToken) {
            return;
        }
        state.available = availability.available;
        state.version = availability.version;
        if (!availability.available) {
            return;
        }
        await loadDetails();
    } catch (cause) {
        if (token === loadToken) {
            state.alert = presentGitError(cause);
        }
    } finally {
        if (token === loadToken) {
            state.loading = false;
        }
    }
}

/**
 * 读取状态 / 历史 / 分支 / 工程差异 / 作品路径（并行）。
 */
async function loadDetails(): Promise<void> {
    const id = props.projectId;
    const [status, log, branches, diff, location, stages] = await Promise.all([
        desktopProjects.gitStatus(id),
        desktopProjects.gitLog(id),
        desktopProjects.gitBranches(id),
        desktopProjects.gitDiffProject(id),
        desktopProjects.location(id),
        desktopProjects.gitConflictStages(id)
    ]);
    state.status = status;
    state.log = log;
    state.branches = branches;
    state.diff = diff;
    state.location = location.path;
    state.merging = stages.merging;
    state.conflicts = stages.conflicts.length;
    const known = branches.some(branch => branch.name === state.selectedBranch);
    if (!known) {
        state.selectedBranch = status.branch ?? branches.find(branch => branch.current)?.name ?? '';
    }
}

/**
 * 执行一次写操作（提交 / 切换 / 拉取 / 推送）。
 *
 * @param kind - 操作种类。
 */
async function runAction(kind: GitAction): Promise<void> {
    if (state.busy !== '') {
        return;
    }
    if (kind === 'commit' && state.message.trim() === '') {
        state.alert = {
            title: '',
            text: t('git.panel.commitEmpty'),
            detail: '',
            retry: false
        };
        return;
    }
    // 提交 / 切换 / 拉取都会读或改磁盘：先把编辑器里的未保存修改落盘。
    if (kind !== 'push' && !(await runEnsureSaved())) {
        state.alert = {
            title: '',
            text: t('git.merge.saveFirstFailed'),
            detail: '',
            retry: false
        };
        return;
    }
    state.busy = kind;
    state.alert = null;
    state.result = null;
    state.mergeHint = '';
    try {
        const result = await runCommand(kind);
        state.result = {kind, ...result};
        if (result.code === 0) {
            if (kind === 'commit') {
                state.message = '';
            }
            notifySuccess(kind);
            emit('refresh');
            if (kind === 'checkout' || kind === 'pull') {
                // 切换 / 拉取会改写工作区：让编辑器重读磁盘，避免下次保存撞上外部改动。
                emit('reload');
                return;
            }
            await loadDetails();
            return;
        }
        if (kind === 'pull') {
            // 不能快进（两边都有新提交）：引导到合并。
            state.mergeHint = t('git.merge.pullFailedHint');
            await loadDetails();
        }
    } catch (cause) {
        state.alert = presentGitError(cause);
    } finally {
        state.busy = '';
    }
}

/**
 * 按操作种类调用宿主命令。
 *
 * @param kind - 操作种类。
 * @returns Git 原始结果。
 */
async function runCommand(kind: GitAction): Promise<DesktopGitCommandResult> {
    const id = props.projectId;
    if (kind === 'commit') {
        return await desktopProjects.gitAddCommit(id, state.message.trim());
    }
    if (kind === 'checkout') {
        return await desktopProjects.gitCheckout(id, state.selectedBranch);
    }
    if (kind === 'pull') {
        return await desktopProjects.gitPull(id);
    }
    return await desktopProjects.gitPush(id);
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
 * 合并远端改动：先保存，再执行 merge。
 *
 * 留下冲突时打开裁决对话框；干净合并直接提示并让编辑器重载。
 */
async function startMerge(): Promise<void> {
    if (state.busy !== '') {
        return;
    }
    if (!(await runEnsureSaved())) {
        state.alert = {
            title: '',
            text: t('git.merge.saveFirstFailed'),
            detail: '',
            retry: false
        };
        return;
    }
    state.busy = 'merge';
    state.alert = null;
    state.result = null;
    state.mergeHint = '';
    try {
        const merged = await desktopProjects.gitMerge(props.projectId, null);
        if (merged.conflicted) {
            // 冲突留在工作区：进入裁决，由孩子按角色三选一。
            state.merging = true;
            await loadDetails();
            state.resolverOpen = true;
            return;
        }
        props.notify?.(t('git.merge.mergedDone'));
        emit('refresh');
        emit('reload');
    } catch (cause) {
        state.alert = presentGitError(cause);
    } finally {
        state.busy = '';
    }
}

/**
 * 放弃当前合并：`git merge --abort` 后让编辑器重载。
 */
async function abortMerge(): Promise<void> {
    if (state.busy !== '') {
        return;
    }
    if (!(await runEnsureSaved())) {
        state.alert = {
            title: '',
            text: t('git.merge.saveFirstFailed'),
            detail: '',
            retry: false
        };
        return;
    }
    state.busy = 'merge';
    state.alert = null;
    try {
        await desktopProjects.gitMergeAbort(props.projectId);
        props.notify?.(t('git.merge.abortedDone'));
        emit('refresh');
        emit('reload');
    } catch (cause) {
        state.alert = presentGitError(cause);
    } finally {
        state.busy = '';
    }
}

/**
 * 关闭裁决对话框（裁决对话框自身负责完成后重载）。
 */
function closeResolver(): void {
    state.resolverOpen = false;
    void loadDetails();
}

/**
 * 写操作成功后的页面级轻提示（复用 App 的 ToastHost）。
 *
 * @param kind - 操作种类。
 */
function notifySuccess(kind: GitAction): void {
    const message = {
        commit: t('git.panel.commitDone'),
        checkout: t('git.panel.switchDone'),
        pull: t('git.panel.pullDone'),
        push: t('git.panel.pushDone'),
        merge: t('git.merge.mergedDone')
    }[kind];
    props.notify?.(message);
}

/**
 * 复制作品文件夹路径；两种复制方式都失败时给出提示。
 */
async function copyFolderPath(): Promise<void> {
    const ok = await copyText(state.location);
    state.copyState = ok ? 'ok' : 'fail';
    if (copyTimer !== null) {
        clearTimeout(copyTimer);
    }
    copyTimer = setTimeout(() => {
        state.copyState = '';
        copyTimer = null;
    }, 2000);
}

/**
 * 关闭面板：忙时禁止关闭（与异步操作 UX 规范一致）。
 */
function close(): void {
    if (state.busy !== '') {
        return;
    }
    emit('refresh');
    emit('close');
}

/**
 * Esc 关闭面板（仅打开且不忙时响应）。
 *
 * @param event - 键盘事件。
 */
function onKeydown(event: KeyboardEvent): void {
    if (props.open && event.key === 'Escape') {
        close();
    }
}

/**
 * 把一个指标格式化成「标签：值（+n）」。
 *
 * @param label - 指标名（已本地化）。
 * @param before - 版本库版本的数量。
 * @param after - 工作区版本的数量。
 * @returns 展示文本。
 */
function formatMetric(label: string, before: number, after: number): string {
    const delta = after - before;
    const value =
        delta === 0
            ? String(after)
            : `${after}${t('git.panel.summaryDelta', {
                  sign: delta > 0 ? '+' : '−',
                  n: Math.abs(delta)
              })}`;
    return t('git.panel.summaryMetric', {label, value});
}

/**
 * 把异常转成面板提示：已登记错误码用本地化标题/文案，未登记码保留原文。
 *
 * @param cause - 捕获到的异常（宿主拒绝值是字符串）。
 * @returns 提示信息（技术详情放原始错误文本）。
 */
function presentGitError(cause: unknown): PanelAlert {
    const raw = describeError(cause);
    if (parsePlatformErrorCode(cause) === null) {
        return {title: '', text: raw, detail: '', retry: false};
    }
    const presented = presentError(cause);
    return {
        title: presented.title,
        text: presented.text,
        detail: raw,
        retry: presented.action === 'retry'
    };
}

/**
 * 把任意异常转成可展示的原文。
 *
 * @param cause - 捕获到的异常（宿主拒绝值是字符串）。
 * @returns 错误文本。
 */
function describeError(cause: unknown): string {
    if (cause instanceof Error) {
        return cause.message;
    }
    return String(cause);
}
</script>

<template>
    <Teleport to="body">
        <div
            v-if="props.open"
            class="dialog-overlay"
            role="dialog"
            aria-modal="true"
            :aria-label="t('git.panel.title')"
            @click.self="close"
        >
            <div class="dialog git-panel" data-testid="git-panel">
                <header class="dialog__header">
                    <h2 class="dialog__title">{{ t('git.panel.title') }}</h2>
                    <button
                        type="button"
                        class="dialog__close"
                        :aria-label="t('common.close')"
                        :disabled="state.busy !== ''"
                        @click="close"
                    >
                        ✕
                    </button>
                </header>
                <div class="dialog__body git-panel__body">
                    <p v-if="state.loading" class="git-panel__hint">
                        {{ t('git.panel.loading') }}
                    </p>
                    <p v-else-if="!state.available" class="git-panel__notice">
                        {{ t('git.panel.unavailable') }}
                    </p>
                    <template v-else>
                        <div
                            v-if="state.alert !== null"
                            class="git-panel__alert"
                            data-testid="git-alert"
                            role="alert"
                        >
                            <p v-if="state.alert.title !== ''" class="git-panel__alert-title">
                                {{ state.alert.title }}
                            </p>
                            <p class="git-panel__alert-text">{{ state.alert.text }}</p>
                            <details
                                v-if="
                                    state.alert.detail !== '' &&
                                    state.alert.detail !== state.alert.text
                                "
                            >
                                <summary class="git-panel__details">
                                    {{ t('git.panel.technicalDetails') }}
                                </summary>
                                <pre class="git-panel__raw">{{ state.alert.detail }}</pre>
                            </details>
                            <button
                                v-if="state.alert.retry"
                                type="button"
                                class="btn btn--secondary"
                                data-testid="git-retry"
                                @click="loadPanel"
                            >
                                {{ t('git.panel.retry') }}
                            </button>
                        </div>

                        <div
                            v-if="state.merging"
                            class="git-panel__banner"
                            data-testid="git-merging-banner"
                            role="status"
                        >
                            <p class="git-panel__banner-text">
                                {{ t('git.merge.mergingBanner') }}
                                <span v-if="state.conflicts > 0">
                                    · {{ t('git.merge.summaryConflicts', {n: state.conflicts}) }}
                                </span>
                            </p>
                            <div class="git-panel__row">
                                <button
                                    type="button"
                                    class="btn btn--primary"
                                    data-testid="git-resolve"
                                    :disabled="state.busy !== ''"
                                    @click="state.resolverOpen = true"
                                >
                                    {{ t('git.merge.resolve') }}
                                </button>
                                <button
                                    type="button"
                                    class="btn btn--secondary"
                                    data-testid="git-abort-merge"
                                    :disabled="state.busy !== ''"
                                    @click="abortMerge"
                                >
                                    {{ t('git.merge.abort') }}
                                </button>
                            </div>
                        </div>

                        <section class="git-panel__section">
                            <h3 class="git-panel__heading">
                                {{ t('git.panel.statusTitle') }}
                            </h3>
                            <div class="git-panel__row git-panel__folder">
                                <span class="git-panel__label">
                                    {{ t('git.panel.folderLabel') }}
                                </span>
                                <code class="git-panel__path" data-testid="git-folder-path">
                                    {{ state.location }}
                                </code>
                                <button
                                    type="button"
                                    class="btn btn--secondary"
                                    data-testid="git-copy-path"
                                    :disabled="state.location === ''"
                                    @click="copyFolderPath"
                                >
                                    {{ copyLabel }}
                                </button>
                            </div>
                            <p
                                v-if="state.copyState === 'fail'"
                                class="git-panel__copy-failed"
                                role="alert"
                            >
                                {{ t('git.panel.copyFailed') }}
                            </p>
                            <p class="git-panel__line">
                                <span class="git-panel__label">{{ t('git.panel.branch') }}</span>
                                <strong class="git-panel__branch">{{ branchLabel }}</strong>
                            </p>
                            <p
                                v-if="trackingText !== ''"
                                class="git-panel__line git-panel__line--muted"
                            >
                                {{ trackingText }}
                            </p>
                            <p v-if="entries.length > 0" class="git-panel__subheading">
                                {{ t('git.panel.changes', {n: entries.length}) }}
                            </p>
                            <ul v-if="entries.length > 0" class="git-panel__changes">
                                <li
                                    v-for="entry in entries"
                                    :key="entry.xy + entry.path"
                                    class="git-panel__change"
                                >
                                    <code class="git-panel__xy">{{ entry.xy }}</code>
                                    <span class="git-panel__path">{{ entry.path }}</span>
                                    <span v-if="entry.origPath" class="git-panel__orig">
                                        {{ entry.origPath }}
                                    </span>
                                </li>
                            </ul>
                            <p v-else class="git-panel__line git-panel__line--muted">
                                {{ t('git.panel.clean') }}
                            </p>
                            <div v-if="state.branches.length > 0" class="git-panel__row">
                                <select
                                    v-model="state.selectedBranch"
                                    class="git-panel__select"
                                    data-testid="git-branch-select"
                                    :aria-label="t('git.panel.switchBranch')"
                                    :disabled="state.busy !== ''"
                                >
                                    <option
                                        v-for="branch in state.branches"
                                        :key="branch.name"
                                        :value="branch.name"
                                    >
                                        {{ branch.name }}
                                    </option>
                                </select>
                                <button
                                    type="button"
                                    class="btn btn--secondary"
                                    data-testid="git-switch"
                                    :disabled="!canSwitch"
                                    @click="runAction('checkout')"
                                >
                                    {{ t('git.panel.switch') }}
                                </button>
                            </div>
                            <p
                                v-if="summaryText !== ''"
                                class="git-panel__summary"
                                data-testid="git-summary"
                            >
                                {{ summaryText }}
                            </p>
                            <details v-if="state.diff !== null && state.diff.diff !== ''">
                                <summary class="git-panel__details">
                                    {{ t('git.panel.diffTitle') }}
                                </summary>
                                <pre class="git-panel__raw">{{ state.diff.diff }}</pre>
                            </details>
                        </section>

                        <section class="git-panel__section">
                            <h3 class="git-panel__heading">
                                {{ t('git.panel.historyTitle', {n: state.log.length}) }}
                            </h3>
                            <p v-if="state.log.length === 0" class="git-panel__line--muted">
                                {{ t('git.panel.historyEmpty') }}
                            </p>
                            <ol v-else class="git-panel__history">
                                <li
                                    v-for="item in state.log"
                                    :key="item.hash"
                                    class="git-panel__commit"
                                >
                                    <div class="git-panel__commit-meta">
                                        <code class="git-panel__hash">{{ item.shortHash }}</code>
                                        <span>{{ item.date }}</span>
                                        <span>{{ item.author }}</span>
                                    </div>
                                    <span class="git-panel__subject">{{ item.subject }}</span>
                                </li>
                            </ol>
                        </section>

                        <section class="git-panel__section">
                            <h3 class="git-panel__heading">{{ t('git.panel.commitTitle') }}</h3>
                            <div class="git-panel__row">
                                <input
                                    v-model="state.message"
                                    class="git-panel__input"
                                    data-testid="git-message"
                                    type="text"
                                    :placeholder="t('git.panel.commitPlaceholder')"
                                    :aria-label="t('git.panel.commitPlaceholder')"
                                    :disabled="state.busy !== ''"
                                    @keydown.enter="runAction('commit')"
                                />
                                <button
                                    type="button"
                                    class="btn btn--primary"
                                    data-testid="git-commit"
                                    :disabled="state.busy !== '' || state.message.trim() === ''"
                                    @click="runAction('commit')"
                                >
                                    {{ t('git.panel.commitAll') }}
                                </button>
                            </div>
                        </section>

                        <section class="git-panel__section">
                            <h3 class="git-panel__heading">{{ t('git.panel.remoteTitle') }}</h3>
                            <div class="git-panel__row">
                                <button
                                    type="button"
                                    class="btn btn--secondary"
                                    data-testid="git-pull"
                                    :disabled="state.busy !== ''"
                                    @click="runAction('pull')"
                                >
                                    {{ t('git.panel.pull') }}
                                </button>
                                <button
                                    type="button"
                                    class="btn btn--secondary"
                                    data-testid="git-push"
                                    :disabled="state.busy !== ''"
                                    @click="runAction('push')"
                                >
                                    {{ t('git.panel.push') }}
                                </button>
                                <span v-if="state.busy !== ''" class="git-panel__busy">
                                    {{ t('git.panel.busy') }}
                                </span>
                            </div>
                            <div
                                v-if="diverged || state.mergeHint !== ''"
                                class="git-panel__diverge"
                                data-testid="git-diverged"
                            >
                                <p class="git-panel__diverge-text">
                                    {{
                                        state.mergeHint !== ''
                                            ? state.mergeHint
                                            : t('git.merge.diverged', {ahead, behind})
                                    }}
                                </p>
                                <button
                                    type="button"
                                    class="btn btn--primary"
                                    data-testid="git-merge"
                                    :disabled="state.busy !== '' || state.merging"
                                    @click="startMerge"
                                >
                                    {{ t('git.merge.startMerge') }}
                                </button>
                            </div>
                        </section>
                    </template>
                </div>
                <!-- 结果区固定在面板底部：任何写操作完成后无需滚动即可看到 -->
                <div
                    v-if="state.result !== null"
                    class="git-panel__result"
                    data-testid="git-result"
                >
                    <p
                        :class="[
                            'git-panel__result-title',
                            state.result.code === 0
                                ? 'git-panel__result-title--ok'
                                : 'git-panel__result-title--failed'
                        ]"
                    >
                        {{ resultTitle }}
                    </p>
                    <details v-if="state.result.stdout !== ''">
                        <summary class="git-panel__details">
                            {{ t('git.panel.stdout') }}
                        </summary>
                        <pre class="git-panel__raw">{{ state.result.stdout }}</pre>
                    </details>
                    <details v-if="state.result.stderr !== ''" :open="state.result.code !== 0">
                        <summary class="git-panel__details">
                            {{ t('git.panel.stderr') }}
                        </summary>
                        <pre class="git-panel__raw">{{ state.result.stderr }}</pre>
                    </details>
                </div>
            </div>
        </div>
    </Teleport>
    <MergeResolverDialog
        :open="state.resolverOpen"
        :project-id="props.projectId"
        :ensure-saved="props.ensureSaved"
        :notify="props.notify"
        @close="closeResolver"
        @reload="emit('reload')"
    />
</template>

<style lang="scss" scoped>
.git-panel {
    width: min(46rem, 94vw);
}

.git-panel__body {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-lg);
}

.git-panel__section {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
    padding-top: var(--t-space-md);
    border-top: 1px solid var(--t-ui-tertiary);

    &:first-child {
        padding-top: 0;
        border-top: 0;
    }
}

.git-panel__heading {
    margin: 0;
    font-size: var(--t-font-size-md);
    font-weight: 700;
}

.git-panel__subheading {
    margin: 0;
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

.git-panel__line {
    display: flex;
    align-items: baseline;
    gap: var(--t-space);
    margin: 0;
}

.git-panel__line--muted,
.git-panel__hint,
.git-panel__notice {
    margin: 0;
    color: var(--t-text-secondary);
}

.git-panel__label {
    color: var(--t-text-secondary);
}

.git-panel__branch {
    font-size: var(--t-font-size-lg);
}

.git-panel__folder {
    padding: var(--t-space-sm);
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
}

.git-panel__changes,
.git-panel__history {
    margin: 0;
    padding: 0;
    list-style: none;
}

.git-panel__changes {
    max-height: 10rem;
    overflow-y: auto;
}

.git-panel__history {
    max-height: 16rem;
    overflow-y: auto;
}

.git-panel__change {
    display: flex;
    align-items: baseline;
    gap: var(--t-space);
    padding: 0.125rem 0;
}

.git-panel__xy,
.git-panel__hash {
    padding: 0 0.25rem;
    border-radius: var(--t-radius);
    background: var(--t-ui-tertiary);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: var(--t-font-size-sm);
    white-space: pre;
}

.git-panel__path {
    overflow-wrap: anywhere;
}

.git-panel__orig {
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

.git-panel__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--t-space);
}

.git-panel__select,
.git-panel__input {
    flex: 1 1 10rem;
    min-width: 0;
    min-height: var(--t-touch-target);
    padding: 0 var(--t-space);
    border: 1px solid var(--t-ui-tertiary);
    border-radius: var(--t-radius);
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font: inherit;
}

.git-panel__commit {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    padding: var(--t-space-sm) 0;
    border-bottom: 1px solid var(--t-ui-secondary);
}

.git-panel__commit-meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--t-space);
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

.git-panel__subject {
    overflow-wrap: anywhere;
}

.git-panel__summary {
    margin: 0;
    padding: var(--t-space-sm) var(--t-space);
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
    font-weight: 700;
}

.git-panel__details {
    cursor: pointer;
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

.git-panel__raw {
    max-height: 12rem;
    margin: var(--t-space-sm) 0 0;
    padding: var(--t-space);
    overflow: auto;
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: var(--t-font-size-sm);
    white-space: pre-wrap;
}

.git-panel__alert {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
    padding: var(--t-space);
    border: 1px solid var(--t-red-primary);
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
}

.git-panel__alert-title {
    margin: 0;
    color: var(--t-red-primary);
    font-weight: 700;
}

.git-panel__alert-text {
    margin: 0;
}

.git-panel__copy-failed,
.git-panel__result-title--failed {
    margin: 0;
    color: var(--t-red-primary);
}

.git-panel__result {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    gap: var(--t-space-sm);
    max-height: 40%;
    padding: var(--t-space) var(--t-space-lg) var(--t-space-lg);
    overflow-y: auto;
    border-top: 1px solid var(--t-ui-tertiary);
    background: var(--t-ui-secondary);
}

.git-panel__result-title {
    margin: 0;
    font-weight: 700;
}

.git-panel__result-title--ok {
    color: var(--t-motion-tertiary);
}

.git-panel__busy {
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

.git-panel__banner {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
    padding: var(--t-space);
    border: 1px solid var(--t-motion-primary);
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
}

.git-panel__banner-text {
    margin: 0;
    font-weight: 700;
}

.git-panel__diverge {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--t-space);
    padding: var(--t-space-sm) var(--t-space);
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
}

.git-panel__diverge-text {
    flex: 1 1 14rem;
    margin: 0;
}
</style>
