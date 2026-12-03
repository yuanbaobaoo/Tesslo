<script setup lang="ts">
import {computed} from 'vue';

import {isTauriHost, openExternal} from '@/platform';
import {useI18n} from '@/i18n';
import type {HostInfo} from '@/platform';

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

/**
 * 外链点击：preventDefault 后分流——Tauri 宿主走系统打开器（同 URL 1.5 秒去重），浏览器模式退回新标签页。 打开器失败时降级
 * window.open，避免链接完全失效。
 *
 * @param event - 链接点击事件。
 */
function handleLinkClick(event: MouseEvent): void {
    event.preventDefault();
    if (isTauriHost()) {
        openExternal(GITHUB_URL).catch(() => {
            // 系统打开器不可用（如 Linux 无 xdg-open）：降级浏览器新标签页
            window.open(GITHUB_URL, '_blank', 'noopener,noreferrer');
        });
        return;
    }
    window.open(GITHUB_URL, '_blank', 'noopener,noreferrer');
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
    </div>
</template>
