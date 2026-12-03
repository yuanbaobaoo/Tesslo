<script setup lang="ts">
import {useI18n} from '@/i18n';
import type {LinkDevice} from '@/platform';

// 设备面板：M1-B 移除编辑器入口，组件与宿主 link_* 命令保留，M6 外设时接回。
const props = defineProps<{
    devices: readonly LinkDevice[];
    status: string;
    connectStatus: string;
    connect: (peripheralId: string) => Promise<void>;
}>();

const emit = defineEmits<{
    close: [];
}>();

// 当前语言与翻译函数。
const {t} = useI18n();
</script>

<template>
    <div
        class="dialog-overlay"
        role="dialog"
        aria-modal="true"
        :aria-label="t('dialog.device.title')"
    >
        <div class="dialog dialog--sm">
            <header class="dialog__header">
                <h2 class="dialog__title">{{ t('dialog.device.title') }}</h2>
                <button
                    type="button"
                    class="dialog__close"
                    :aria-label="t('common.close')"
                    @click="emit('close')"
                >
                    ✕
                </button>
            </header>
            <div class="dialog__body">
                <p class="device-panel__status">
                    {{ props.status }}
                    <span v-if="props.connectStatus"> · {{ props.connectStatus }}</span>
                </p>
                <ul class="device-panel__list">
                    <li v-for="device in props.devices" :key="device.peripheralId">
                        <span class="device-panel__item">
                            <span>{{ device.name }}</span>
                            <span>{{ device.rssi ?? '—' }} dBm</span>
                            <button
                                type="button"
                                class="btn btn--secondary"
                                @click="props.connect(device.peripheralId)"
                            >
                                {{ t('dialog.device.connect') }}
                            </button>
                        </span>
                    </li>
                </ul>
            </div>
        </div>
    </div>
</template>

<style scoped>
.device-panel__status {
    margin: 0 0 var(--t-space);
    color: var(--t-text-secondary);
}

.device-panel__list {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
    margin: 0;
    padding: 0;
    list-style: none;
}

.device-panel__item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--t-space);
}
</style>
