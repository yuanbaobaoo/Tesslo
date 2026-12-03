<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';

import AlertDialog from '../components/AlertDialog.vue';
import {presentError, presentPickerError} from './error-text';
import {validateProjectName} from './project-name';

/**
 * 新建项目选项（与 `DesktopProjectHost.create` 的 options 同形）。
 */
interface SubmitOptions {
    readonly customDir?: string;
}

/**
 * 存储位置模式（master new-project-dialog 的 LocationMode）。
 */
type LocationMode = 'default' | 'custom';

// 新建作品对话框：名称 + 存储位置同一表单；失败用 AlertDialog 呈现且表单不关
// （master 形态）。自定义目录走 pickDir prop（宿主目录选择器）；宿主未提供时
// 「自定义目录」按钮禁用并提示。
const props = defineProps<{
    submit: (name: string, options?: SubmitOptions) => Promise<void>;
    /**
     * 打开系统目录选择器；取消时 reject E_CANCELLED（静默）。 缺省表示宿主暂不支持选择目录。
     */
    pickDir?: (() => Promise<string>) | null;
}>();

const emit = defineEmits<{
    close: [];
}>();

// 当前语言与翻译函数。
const {t} = useI18n();

// 作品名称；默认值按语言取本地惯例（zh 沿用 master「我的作品」；en 对齐 Scratch 的 Untitled）。
const name = ref(t('dialog.newProject.defaultName'));
// 存储位置模式；master 默认「默认位置」。
const mode = ref<LocationMode>('default');
// 已选定的外部目录；null = 尚未选择。
const pickedDir = ref<string | null>(null);
// 目录选择器打开中。
const picking = ref(false);
// 创建请求进行中；期间禁用关闭与重复提交。
const busy = ref(false);
// 提示弹层（校验 / 选择目录 / 创建失败统一出口；master 用 AlertDialog）。
const alert = ref<{readonly title: string; readonly message: string} | null>(null);
// 名称输入框，打开时聚焦并全选。
const input = ref<HTMLInputElement | null>(null);

// 目录选择器是否可用（App.vue 未接 pickDir 时禁用「自定义目录」并提示）。
const pickerAvailable = computed(() => props.pickDir !== undefined && props.pickDir !== null);

// 已选目录的展示文本：取末段名称（master folderLabel 语义）。
const dirLabel = computed(() => {
    if (pickedDir.value === null) {
        return '';
    }
    const trimmed = pickedDir.value.replace(/\/+$/u, '');
    const segment = trimmed.substring(trimmed.lastIndexOf('/') + 1);
    try {
        return decodeURIComponent(segment) || pickedDir.value;
    } catch {
        return segment || pickedDir.value;
    }
});

// 目录选择按钮文案：打开中 / 未选 / 已选三种状态。
const pickButtonText = computed(() => {
    if (picking.value) {
        return t('dialog.newProject.pickBusy');
    }
    return pickedDir.value === null
        ? t('dialog.newProject.pickPrompt')
        : t('dialog.newProject.pickAgain');
});

// 已选目录状态行文案：未选占位 / 已选目录名。
const pickedText = computed(() =>
    pickedDir.value === null
        ? t('dialog.newProject.noFolder')
        : t('dialog.newProject.picked', {dir: dirLabel.value})
);

/**
 * 弹出提示弹层。
 *
 * @param title - 标题。
 * @param message - 正文。
 */
function showAlert(title: string, message: string): void {
    alert.value = {title, message};
}

/**
 * 关闭对话框；选择目录或创建期间忽略关闭请求。
 */
function handleClose(): void {
    if (busy.value || picking.value) {
        return;
    }
    emit('close');
}

/**
 * 打开目录选择器并把选定目录填入表单；取消（E_CANCELLED）静默， 其它错误按文案表弹提示（E_UNSUPPORTED 走设备能力专用文案）。
 */
async function handlePickDir(): Promise<void> {
    const picker = props.pickDir;
    if (picker === undefined || picker === null || picking.value) {
        return;
    }
    picking.value = true;
    try {
        pickedDir.value = await picker();
    } catch (cause) {
        const presented = presentPickerError(cause);
        if (presented.text.length > 0) {
            showAlert(presented.title, presented.text);
        }
    } finally {
        picking.value = false;
    }
}

/**
 * 切换存储位置模式；选「自定义目录」时没有目录就立即弹选择器（master 同款）。
 *
 * @param next - 目标模式。
 */
function handleModeChange(next: LocationMode): void {
    if (busy.value || picking.value) {
        return;
    }
    mode.value = next;
    if (next === 'custom' && pickedDir.value === null) {
        void handlePickDir();
    }
}

/**
 * 提交名称：先做本地校验，创建失败按文案表弹提示并保留表单（空文案 = 取消不提示）。
 */
async function handleSubmit(): Promise<void> {
    if (busy.value) {
        return;
    }
    const result = validateProjectName(name.value);
    if (!result.ok) {
        showAlert(t('projectName.empty'), result.message);
        input.value?.focus();
        return;
    }
    if (mode.value === 'custom' && pickedDir.value === null) {
        showAlert(
            t('dialog.newProject.dirRequiredTitle'),
            t('dialog.newProject.dirRequiredMessage')
        );
        return;
    }
    busy.value = true;
    try {
        await props.submit(
            result.name,
            mode.value === 'custom' && pickedDir.value !== null
                ? {customDir: pickedDir.value}
                : undefined
        );
        emit('close');
    } catch (cause) {
        const presented = presentError(cause);
        if (presented.text.length > 0) {
            showAlert(presented.title, presented.text);
        }
    } finally {
        busy.value = false;
    }
}

/**
 * Esc 关闭；选择目录或创建期间不响应。
 *
 * @param event - 键盘事件。
 */
function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
        handleClose();
    }
}

onMounted(async () => {
    await nextTick();
    input.value?.focus();
    input.value?.select();
    document.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
    document.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
    <div
        class="dialog-overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-project-title"
        @click.self="handleClose"
    >
        <form class="dialog lib-dialog" @submit.prevent="handleSubmit">
            <div class="lib-dialog__body">
                <h2 id="new-project-title" class="lib-dialog__title">
                    {{ t('dialog.newProject.title') }}
                </h2>
                <label class="lib-dialog__field">
                    <span class="lib-dialog__label">{{ t('common.projectName') }}</span>
                    <input
                        ref="input"
                        v-model="name"
                        class="lib-dialog__input"
                        type="text"
                        :placeholder="t('dialog.newProject.namePlaceholder')"
                        :disabled="busy || picking"
                    />
                </label>
                <fieldset class="lib-dialog__field lib-dialog__storage">
                    <legend class="lib-dialog__label">
                        {{ t('dialog.newProject.storageLabel') }}
                    </legend>
                    <div class="lib-dialog__options">
                        <button
                            type="button"
                            class="lib-dialog__option"
                            :aria-pressed="mode === 'default'"
                            :disabled="busy || picking"
                            @click="handleModeChange('default')"
                        >
                            {{ t('dialog.newProject.defaultOption') }}
                        </button>
                        <button
                            type="button"
                            class="lib-dialog__option"
                            :class="{'lib-dialog__option--disabled': !pickerAvailable}"
                            :aria-pressed="mode === 'custom'"
                            :disabled="busy || picking || !pickerAvailable"
                            @click="handleModeChange('custom')"
                        >
                            {{ t('dialog.newProject.customOption') }}
                        </button>
                    </div>
                    <template v-if="mode === 'custom'">
                        <div class="lib-dialog__dir-row">
                            <button
                                type="button"
                                class="btn btn--secondary lib-dialog__dir-button"
                                :disabled="busy || picking"
                                @click="handlePickDir"
                            >
                                {{ pickButtonText }}
                            </button>
                            <span class="lib-dialog__dir-picked" :title="pickedDir ?? undefined">
                                {{ pickedText }}
                            </span>
                        </div>
                        <p class="lib-dialog__hint">
                            {{ t('dialog.newProject.customDirHint') }}
                        </p>
                    </template>
                    <p v-if="!pickerAvailable" class="lib-dialog__hint">
                        {{ t('dialog.newProject.pickerUnsupported') }}
                    </p>
                </fieldset>
            </div>
            <div class="lib-dialog__actions">
                <button
                    type="button"
                    class="btn btn--secondary"
                    :disabled="busy || picking"
                    @click="handleClose"
                >
                    {{ t('common.cancel') }}
                </button>
                <button type="submit" class="btn btn--primary" :disabled="busy || picking">
                    {{ busy ? t('common.creating') : t('common.create') }}
                </button>
            </div>
        </form>
        <AlertDialog
            v-if="alert !== null"
            open
            :title="alert.title"
            :message="alert.message"
            @close="alert = null"
        />
    </div>
</template>
