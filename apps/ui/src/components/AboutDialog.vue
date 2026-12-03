<script setup lang="ts">
import {computed, ref, watch} from 'vue';

import {openExternalWithFallback} from '@/platform';
import {useI18n} from '@/i18n';
import type {HostInfo} from '@/platform';
import {copyText} from '../git/clipboard';

import tessloLogo from '../assets/tesslo-logo.png';

// GitHub 仓库链接（关于弹层唯一外链；宿主模式经系统打开器接管）。
const GITHUB_URL = 'https://github.com/yuanbaobaoo/Tesslo';

// 关于弹层由作品库与编辑器导航条共用，入口与宿主信息由父组件提供。
const props = defineProps<{
    open: boolean;
    info: HostInfo | null;
}>();

const emit = defineEmits<{
    close: [];
}>();

// 当前语言与翻译函数。
const {t} = useI18n();

// 版本行文案：宿主信息缺失时组件不渲染该行。
const versionText = computed(() =>
    props.info === null ? '' : t('dialog.about.version', {version: props.info.version})
);
// 宿主行文案：宿主信息缺失时组件不渲染该行。
const hostText = computed(() =>
    props.info === null
        ? ''
        : t('dialog.about.host', {name: props.info.name, protocol: String(props.info.protocol)})
);
// 外链兜底弹层展示的链接；null = 系统打开器或新标签页已接管，不弹层。
const failedUrl = ref<string | null>(null);
// 「复制链接」的结果反馈：idle 未复制 / copied 成功 / failed 失败。
const copyState = ref<'idle' | 'copied' | 'failed'>('idle');
// 兜底弹层里的链接输入框（聚焦即全选，方便手动复制）。
const urlInput = ref<HTMLInputElement | null>(null);

// 复制按钮文案：按最近一次复制结果切换。
const copyButtonText = computed(() => {
    if (copyState.value === 'copied') {
        return t('dialog.about.copyLinkDone');
    }
    if (copyState.value === 'failed') {
        return t('dialog.about.copyLinkFailed');
    }
    return t('dialog.about.copyLink');
});

/**
 * 关于弹层关闭时一并收起外链兜底弹层，避免下次打开时残留。
 */
watch(
    () => props.open,
    open => {
        if (!open) {
            closeOpenFailed();
        }
    }
);

/**
 * 打开外链：宿主打开器 → 浏览器新标签页 → 「复制链接」兜底弹层。
 *
 * @param url - 要打开的链接。
 */
async function openLink(url: string): Promise<void> {
    copyState.value = 'idle';
    const opened = await openExternalWithFallback(url);
    if (opened) {
        return;
    }
    // 宿主没有系统打开器（鸿蒙壳）或新标签页抛错：给出可操作兜底
    failedUrl.value = url;
}

/**
 * 外链点击：preventDefault 后交给打开链路（三态降级见 openLink）。
 *
 * @param event - 链接点击事件。
 */
function handleLinkClick(event: MouseEvent): void {
    event.preventDefault();
    void openLink(GITHUB_URL);
}

/**
 * 复制兜底弹层里的链接；失败时按钮文案提示手动选择文本。
 */
async function handleCopyLink(): Promise<void> {
    const url = failedUrl.value;
    if (url === null) {
        return;
    }
    copyState.value = (await copyText(url)) ? 'copied' : 'failed';
}

/**
 * 关闭外链兜底弹层并复位复制反馈。
 */
function closeOpenFailed(): void {
    failedUrl.value = null;
    copyState.value = 'idle';
}

/**
 * 链接输入框聚焦时全选，方便键盘/触屏手动复制。
 */
function selectUrl(): void {
    urlInput.value?.select();
}
</script>

<template>
    <div
        v-if="props.open"
        class="dialog-overlay"
        role="dialog"
        aria-modal="true"
        :aria-label="t('dialog.about.title')"
    >
        <div class="dialog dialog--sm">
            <header class="dialog__header">
                <h2 class="dialog__title">{{ t('dialog.about.title') }}</h2>
                <button
                    type="button"
                    class="dialog__close"
                    :aria-label="t('common.close')"
                    @click="emit('close')"
                >
                    ✕
                </button>
            </header>
            <div class="dialog__body about-dialog">
                <img class="about-dialog__logo" :src="tessloLogo" alt="Tesslo" />
                <p class="about-dialog__lead">{{ t('dialog.about.lead') }}</p>
                <p v-if="props.info !== null" class="about-dialog__meta">
                    {{ versionText }}
                </p>
                <p class="about-dialog__meta">
                    {{ t('dialog.about.githubLabel')
                    }}<a :href="GITHUB_URL" @click="handleLinkClick">{{ GITHUB_URL }}</a>
                </p>
                <p class="about-dialog__meta">{{ t('dialog.about.licenseLabel') }}AGPL-3.0</p>
                <p v-if="props.info !== null" class="about-dialog__meta about-dialog__host">
                    {{ hostText }}
                </p>
                <p class="about-dialog__footer">
                    {{ t('dialog.about.powered') }}
                </p>
            </div>
        </div>

        <div
            v-if="failedUrl !== null"
            class="dialog dialog--sm about-dialog__open-failed"
            role="dialog"
            aria-modal="true"
            :aria-label="t('dialog.about.openFailedTitle')"
        >
            <header class="dialog__header">
                <h2 class="dialog__title">{{ t('dialog.about.openFailedTitle') }}</h2>
                <button
                    type="button"
                    class="dialog__close"
                    :aria-label="t('common.close')"
                    @click="closeOpenFailed"
                >
                    ✕
                </button>
            </header>
            <div class="dialog__body about-dialog">
                <p class="about-dialog__lead">{{ t('dialog.about.openFailedText') }}</p>
                <input
                    ref="urlInput"
                    class="about-dialog__url"
                    type="text"
                    readonly
                    :value="failedUrl"
                    :aria-label="t('dialog.about.openFailedUrlLabel')"
                    @focus="selectUrl"
                />
            </div>
            <footer class="dialog__footer">
                <button type="button" class="btn btn--secondary" @click="closeOpenFailed">
                    {{ t('common.close') }}
                </button>
                <button type="button" class="btn btn--primary" @click="handleCopyLink">
                    {{ copyButtonText }}
                </button>
            </footer>
        </div>
    </div>
</template>

<style lang="scss" scoped>
/* 外链兜底弹层叠在关于弹层之上（不关闭关于，返回后可继续点链接）。 */
.about-dialog__open-failed {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: var(--t-z-dialog);
    width: min(28rem, calc(100vw - 2rem));
    transform: translate(-50%, -50%);
}

.about-dialog__url {
    width: 100%;
    padding: var(--t-space-sm) var(--t-space);
    border: 1px solid var(--t-ui-tertiary);
    border-radius: var(--t-radius);
    background: var(--t-ui-secondary);
    color: var(--t-text-primary);
    font-family: var(--t-font-family);
    font-size: var(--t-font-size-sm);
}
</style>
