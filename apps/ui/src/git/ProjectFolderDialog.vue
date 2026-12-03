<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, reactive, watch} from 'vue';

import {useI18n} from '@/i18n';
import {
    desktopProjects,
    parsePlatformErrorCode,
    type DesktopGitInfo,
    type DesktopGitMarkState
} from '@/platform';

import {copyText} from './clipboard';
import {readGitMarkView} from './mark-model';
import {requestGitRefresh} from './refresh-bus';

// 当前界面语言与翻译函数
const {t} = useI18n();

// 弹窗状态：路径 / 加载 / 错误 / 复制反馈 / 「由 Git 管理」区域
const state = reactive({
    path: '',
    loading: false,
    error: '',
    copyState: '' as '' | 'ok' | 'fail',
    markVisible: false,
    markManaged: false,
    markRepoRoot: '',
    markStale: false,
    markBusy: false,
    markError: ''
});

// 加载序号：关闭 / 重开时丢弃迟到结果
let loadToken = 0;
// 复制反馈的复位定时器
let copyTimer: ReturnType<typeof setTimeout> | null = null;

const props = defineProps<{
    open: boolean;
    projectId: string;
}>();

const emit = defineEmits<{
    close: [];
    /**
     * 请求父组件重新读取 Git 识别结果（标记 / 取消标记成功后）。
     */
    refresh: [];
}>();

// 复制按钮文案（成功短暂显示「已复制」）
const copyLabel = computed(() =>
    state.copyState === 'ok' ? t('git.folder.copied') : t('git.folder.copy')
);

onMounted(() => {
    window.addEventListener('keydown', onKeydown);
    if (props.open) {
        void loadPath();
    }
});

onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown);
    if (copyTimer !== null) {
        clearTimeout(copyTimer);
    }
});

/**
 * 打开时读取作品文件夹路径、Git 识别结果与「由 Git 管理」标记。
 */
watch(
    () => props.open,
    open => {
        if (open) {
            void loadPath();
        }
    }
);

/**
 * 读取作品文件夹路径与 Git 标记状态（非仓库同样可查）。
 */
async function loadPath(): Promise<void> {
    const token = ++loadToken;
    state.loading = true;
    state.error = '';
    state.copyState = '';
    state.markError = '';
    try {
        const [location, info, markState] = await Promise.all([
            desktopProjects.location(props.projectId),
            desktopProjects.gitInfo(props.projectId),
            desktopProjects.gitMarkState(props.projectId)
        ]);
        if (token === loadToken) {
            state.path = location.path;
            applyMarkState(info, markState);
        }
    } catch (cause) {
        if (token === loadToken) {
            state.error = cause instanceof Error ? cause.message : String(cause);
        }
    } finally {
        if (token === loadToken) {
            state.loading = false;
        }
    }
}

/**
 * 把 Git 识别结果与标记状态写入界面。
 *
 * @param info - `project_git_info` 的结果。
 * @param markState - `project_git_mark_state` 的结果。
 */
function applyMarkState(info: DesktopGitInfo | null, markState: DesktopGitMarkState): void {
    const view = readGitMarkView(info, markState);
    state.markVisible = view.visible;
    state.markManaged = view.managed;
    state.markRepoRoot = view.repoRoot;
    state.markStale = view.stale;
}

/**
 * 标记 / 取消「由 Git 管理」，成功后刷新导航条徽标与版本面板入口。
 *
 * @param enabled - True = 标记；false = 取消。
 */
async function setMark(enabled: boolean): Promise<void> {
    if (state.markBusy) {
        return;
    }
    state.markBusy = true;
    state.markError = '';
    try {
        await desktopProjects.gitMark(props.projectId, enabled);
        const [info, markState] = await Promise.all([
            desktopProjects.gitInfo(props.projectId),
            desktopProjects.gitMarkState(props.projectId)
        ]);
        applyMarkState(info, markState);
        // 版本面板转接本信号后由编辑器重新读取识别结果（导航条徽标 / 版本按钮）。
        requestGitRefresh();
        emit('refresh');
    } catch (cause) {
        const code = parsePlatformErrorCode(cause);
        state.markError =
            code === 'E_NOT_REPO'
                ? t('git.mark.notFound')
                : cause instanceof Error
                  ? cause.message
                  : String(cause);
    } finally {
        state.markBusy = false;
    }
}

/**
 * 复制路径；两种复制方式都失败时给出提示。
 */
async function copyPath(): Promise<void> {
    const ok = await copyText(state.path);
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
 * 关闭弹窗。
 */
function close(): void {
    emit('close');
}

/**
 * Esc 关闭弹窗（仅打开时响应）。
 *
 * @param event - 键盘事件。
 */
function onKeydown(event: KeyboardEvent): void {
    if (props.open && event.key === 'Escape') {
        close();
    }
}
</script>

<template>
    <Teleport to="body">
        <div
            v-if="props.open"
            class="dialog-overlay"
            role="dialog"
            aria-modal="true"
            :aria-label="t('git.folder.title')"
            @click.self="close"
        >
            <div class="dialog dialog--sm folder-dialog" data-testid="project-folder-dialog">
                <header class="dialog__header">
                    <h2 class="dialog__title">{{ t('git.folder.title') }}</h2>
                    <button
                        type="button"
                        class="dialog__close"
                        :aria-label="t('common.close')"
                        @click="close"
                    >
                        ✕
                    </button>
                </header>
                <div class="dialog__body folder-dialog__body">
                    <p v-if="state.loading" class="folder-dialog__hint">
                        {{ t('git.panel.loading') }}
                    </p>
                    <template v-else>
                        <p v-if="state.error !== ''" class="folder-dialog__error" role="alert">
                            {{ state.error }}
                        </p>
                        <p class="folder-dialog__label">{{ t('git.folder.pathLabel') }}</p>
                        <code class="folder-dialog__path" data-testid="project-folder-path">
                            {{ state.path }}
                        </code>
                        <div class="folder-dialog__row">
                            <button
                                type="button"
                                class="btn btn--primary"
                                data-testid="project-folder-copy"
                                :disabled="state.path === ''"
                                @click="copyPath"
                            >
                                {{ copyLabel }}
                            </button>
                            <span
                                v-if="state.copyState === 'fail'"
                                class="folder-dialog__error"
                                role="alert"
                            >
                                {{ t('git.folder.copyFailed') }}
                            </span>
                        </div>
                        <p v-if="!state.markManaged" class="folder-dialog__hint">
                            {{ t('git.folder.hint') }}
                        </p>

                        <section
                            v-if="state.markVisible"
                            class="folder-dialog__mark"
                            data-testid="project-git-mark"
                        >
                            <h3 class="folder-dialog__section-title">{{ t('git.mark.title') }}</h3>
                            <template v-if="state.markManaged">
                                <p
                                    class="folder-dialog__hint"
                                    data-testid="project-git-mark-enabled"
                                >
                                    {{ t('git.mark.enabled') }}
                                </p>
                                <template v-if="state.markRepoRoot !== ''">
                                    <p class="folder-dialog__label">{{ t('git.mark.repoRoot') }}</p>
                                    <code
                                        class="folder-dialog__path"
                                        data-testid="project-git-mark-root"
                                    >
                                        {{ state.markRepoRoot }}
                                    </code>
                                </template>
                                <p
                                    v-if="state.markStale"
                                    class="folder-dialog__error"
                                    role="alert"
                                    data-testid="project-git-mark-stale"
                                >
                                    {{ t('git.mark.notFound') }}
                                </p>
                                <div class="folder-dialog__row">
                                    <button
                                        type="button"
                                        class="btn btn--secondary"
                                        data-testid="project-git-mark-disable"
                                        :disabled="state.markBusy"
                                        @click="setMark(false)"
                                    >
                                        {{ t('git.mark.disable') }}
                                    </button>
                                </div>
                            </template>
                            <template v-else>
                                <p class="folder-dialog__hint">{{ t('git.mark.description') }}</p>
                                <div class="folder-dialog__row">
                                    <button
                                        type="button"
                                        class="btn btn--primary"
                                        data-testid="project-git-mark-enable"
                                        :disabled="state.markBusy"
                                        @click="setMark(true)"
                                    >
                                        {{ t('git.mark.enable') }}
                                    </button>
                                    <span v-if="state.markBusy" class="folder-dialog__hint">
                                        {{ t('git.panel.busy') }}
                                    </span>
                                </div>
                            </template>
                            <p
                                v-if="state.markError !== ''"
                                class="folder-dialog__error"
                                role="alert"
                                data-testid="project-git-mark-error"
                            >
                                {{ state.markError }}
                            </p>
                        </section>
                    </template>
                </div>
                <footer class="dialog__footer">
                    <button type="button" class="btn btn--secondary" @click="close">
                        {{ t('common.close') }}
                    </button>
                </footer>
            </div>
        </div>
    </Teleport>
</template>

<style lang="scss" scoped>
.folder-dialog__body {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-md);
}

.folder-dialog__label {
    margin: 0;
    color: var(--t-text-secondary);
}

.folder-dialog__path {
    padding: var(--t-space);
    overflow-wrap: anywhere;
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: var(--t-font-size-sm);
    user-select: all;
}

.folder-dialog__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--t-space);
}

.folder-dialog__hint {
    margin: 0;
    color: var(--t-text-secondary);
    line-height: 1.6;
}

.folder-dialog__error {
    margin: 0;
    color: var(--t-red-primary);
}

.folder-dialog__mark {
    display: flex;
    flex-direction: column;
    gap: var(--t-space);
    padding-top: var(--t-space-md);
    border-top: 1px solid var(--t-ui-pane-border);
}

.folder-dialog__section-title {
    margin: 0;
    font-size: var(--t-font-size-md);
    font-weight: 600;
}
</style>
