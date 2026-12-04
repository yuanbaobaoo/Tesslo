<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted} from 'vue';

import {useI18n} from '@/i18n';
import type {MessageKey} from '@/i18n';
import {desktopProjects, getPreference, removePreference, setPreference} from '@/platform';

import {createDevicePanelController, type DeviceScanPhase} from './device-panel-model.ts';

// 当前语言与翻译函数。
const {t} = useI18n();

const emit = defineEmits<{
    close: [];
}>();

// 扫描阶段 → 主状态文案键（ready 态带设备数，单独拼参数）。
const SCAN_STATUS_KEYS: Readonly<Record<DeviceScanPhase, MessageKey>> = {
    scanning: 'dialog.device.scanning',
    empty: 'dialog.device.empty',
    denied: 'dialog.device.denied',
    unsupported: 'dialog.device.unsupported',
    failed: 'dialog.device.failed',
    ready: 'dialog.device.found'
};

// 面板控制器：宿主命令与偏好读写在此接入，状态机本身不依赖宿主。
const controller = createDevicePanelController(
    {
        discover: async () => await desktopProjects.discoverLinkDevices(),
        connect: async peripheralId => await desktopProjects.connectLinkDevice(peripheralId)
    },
    {get: getPreference, set: setPreference, remove: removePreference}
);

// 面板状态（扫描阶段 / 设备列表 / 连接阶段）。
const state = controller.state;
// 扫描进行中：重扫按钮禁用，防重复提交。
const scanning = computed(() => state.scanPhase === 'scanning');
// 连接进行中：连接按钮禁用，防重复提交。
const connecting = computed(() => state.connectPhase.kind === 'connecting');
// 主状态文案：按扫描阶段取 i18n 文案（连接结果另有提示行）。
const statusText = computed(() =>
    state.scanPhase === 'ready'
        ? t(SCAN_STATUS_KEYS.ready, {count: state.devices.length})
        : t(SCAN_STATUS_KEYS[state.scanPhase])
);
// 补充提示：给出可操作的下一步（授权 / 重试 / 连接结果）。
const hintText = computed(() => {
    if (state.scanPhase === 'denied') {
        return t('dialog.device.deniedHint');
    }
    if (state.scanPhase === 'unsupported') {
        return t('dialog.device.unsupportedHint');
    }
    if (state.scanPhase === 'failed') {
        return t('dialog.device.failedHint');
    }
    if (state.scanPhase === 'empty') {
        return t('dialog.device.emptyHint');
    }
    if (state.connectPhase.kind === 'connected') {
        return t('dialog.device.connectedServices', {count: state.connectPhase.serviceCount});
    }
    if (state.connectPhase.kind === 'failed') {
        return t('dialog.device.connectFailed');
    }
    return '';
});

onMounted(() => {
    // 打开即扫描一次；权限被拒并已记住时不自动扫描，避免反复弹系统授权框。
    void controller.open();
    window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown);
    // 面板卸载即关闭：作废在途扫描，迟到结果不写回状态。
    controller.close();
});

/**
 * Esc 关闭面板（与其它弹层同一口径）。
 *
 * @param event - 键盘事件。
 */
function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
        emit('close');
    }
}

/**
 * 重新扫描设备（用户显式重试）。
 */
function rescan(): void {
    void controller.rescan();
}

/**
 * 连接指定外设。
 *
 * @param peripheralId - 外设 ID。
 */
function connect(peripheralId: string): void {
    void controller.connect(peripheralId);
}

/**
 * 连接按钮文案：按该外设的连接阶段取 i18n 文案。
 *
 * @param peripheralId - 外设 ID。
 * @returns 按钮文案。
 */
function connectLabel(peripheralId: string): string {
    if (
        state.connectPhase.kind === 'connected' &&
        state.connectPhase.peripheralId === peripheralId
    ) {
        return t('dialog.device.connected');
    }
    if (
        state.connectPhase.kind === 'connecting' &&
        state.connectPhase.peripheralId === peripheralId
    ) {
        return t('dialog.device.connecting');
    }
    return t('dialog.device.connect');
}

/**
 * 信号强度文案（缺省显示占位符）。
 *
 * @param rssi - 信号强度；宿主未提供时为 undefined。
 * @returns 强度文本。
 */
function rssiText(rssi: number | undefined): string {
    return `${rssi ?? '—'} dBm`;
}
</script>

<template>
    <Teleport to="body">
        <div
            class="dialog-overlay"
            role="dialog"
            aria-modal="true"
            :aria-label="t('dialog.device.title')"
            @click.self="emit('close')"
        >
            <div class="dialog dialog--sm" data-testid="device-panel">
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
                    <p class="device-panel__status" data-testid="device-status">
                        {{ statusText }}
                    </p>
                    <p v-if="hintText" class="device-panel__hint" data-testid="device-hint">
                        {{ hintText }}
                    </p>
                    <ul
                        v-if="state.devices.length > 0"
                        class="device-panel__list"
                        data-testid="device-list"
                    >
                        <li v-for="device in state.devices" :key="device.peripheralId">
                            <span class="device-panel__item">
                                <span class="device-panel__name">{{ device.name }}</span>
                                <span class="device-panel__rssi">{{ rssiText(device.rssi) }}</span>
                                <button
                                    type="button"
                                    class="btn btn--secondary"
                                    :disabled="connecting"
                                    :data-testid="`device-connect-${device.peripheralId}`"
                                    @click="connect(device.peripheralId)"
                                >
                                    {{ connectLabel(device.peripheralId) }}
                                </button>
                            </span>
                        </li>
                    </ul>
                    <div class="device-panel__actions">
                        <button
                            type="button"
                            class="btn btn--secondary"
                            data-testid="device-rescan"
                            :disabled="scanning"
                            @click="rescan"
                        >
                            {{ t('dialog.device.rescan') }}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    </Teleport>
</template>

<style scoped>
.device-panel__status {
    margin: 0 0 var(--t-space-sm);
    color: var(--t-text-primary);
    font-weight: 700;
}

.device-panel__hint {
    margin: 0 0 var(--t-space);
    color: var(--t-text-secondary);
}

.device-panel__list {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-sm);
    margin: 0 0 var(--t-space);
    padding: 0;
    list-style: none;
}

.device-panel__item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--t-space);
}

.device-panel__name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.device-panel__rssi {
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

.device-panel__actions {
    display: flex;
    justify-content: flex-end;
}
</style>
