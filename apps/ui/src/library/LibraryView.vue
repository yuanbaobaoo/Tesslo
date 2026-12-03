<script setup lang="ts">
import {computed, ref} from 'vue';

import {
    isCancelledError,
    parsePlatformErrorCode,
    type DesktopGitInfo,
    type DesktopProjectSummary,
    type ExportDelivery,
    type RegisterExistingResult
} from '@/platform';
import {useI18n} from '@/i18n';

import tessloLogo from '../assets/tesslo-logo.png';

import AlertDialog from '../components/AlertDialog.vue';

import DeleteProjectDialog from './DeleteProjectDialog.vue';
import ExportDialog from './ExportDialog.vue';
import NewProjectDialog from './NewProjectDialog.vue';
import ProjectCard from './ProjectCard.vue';
import ProjectNameDialog from './ProjectNameDialog.vue';
import {presentDirError, presentError} from './error-text';
import {
    exportDeliveryMessage,
    exportExtension,
    type ExportBusyStage,
    type ExportFormatId
} from './export-dialog-model';

// 当前语言与翻译函数（文案键见 i18n/messages/zh-cn.ts）。
const {t} = useI18n();

/**
 * 新建作品选项（透传给父组件的 create，最终落到宿主 `options.customDir`）。
 */
interface CreateOptions {
    readonly customDir?: string;
}

// 作品库只负责呈现与收集意图；宿主命令与视图切换由 App.vue 统一接线。
const props = defineProps<{
    items: readonly DesktopProjectSummary[];
    loading: boolean;
    failure: string;
    version: string;
    create: (name: string, options?: CreateOptions) => Promise<void>;
    rename: (id: string, name: string) => Promise<void>;
    duplicate: (id: string, name: string) => Promise<void>;
    remove: (id: string, deleteFolder: boolean) => Promise<void>;
    favorite: (id: string, favorite: boolean) => Promise<void>;
    /**
     * 按格式导出作品（组装 + 落盘）；失败时 reject（E_CANCELLED 由本层静默）。
     *
     * @returns 宿主导出结果；浏览器锚点下载无宿主路径时为 null。
     */
    exportProject: (id: string, format: ExportFormatId) => Promise<ExportDelivery | null>;
    /**
     * 当前导出阶段（事件驱动 busy 文案；null = 空闲）。
     */
    exportBusyStage?: ExportBusyStage | null;
    /**
     * 成功轻提示（页面级 ToastHost 的 show，由 App.vue 注入）。
     */
    toast: (message: string) => void;
    /**
     * 重新关联外部目录；缺省表示宿主胶水未接入（点击 missing 卡片给提示）。
     */
    relink?: (id: string, dir: string) => Promise<void>;
    /**
     * 打开系统目录选择器；取消时 reject E_CANCELLED。缺省 = 宿主暂不支持。
     */
    pickDir?: (() => Promise<string>) | null;
    /**
     * 「打开已有目录」的登记命令；缺省 = 宿主胶水未接入，null = 不可用。
     */
    registerExisting?: ((dir: string) => Promise<RegisterExistingResult>) | null;
    /**
     * 每个作品的 Git 识别结果（键为项目 ID）；缺省或 null 表示不显示角标。
     */
    gitInfos?: Readonly<Record<string, DesktopGitInfo | null>>;
}>();

const emit = defineEmits<{
    open: [id: string];
    import: [file: File];
    about: [];
    home: [];
}>();

// 宿主暂未提供目录选择器时的统一提示键（不编造能力；relink 需要 pickDir 配合）。
const relinkUnsupported = computed(() => ({
    title: t('library.relinkUnsupportedTitle'),
    message: t('library.relinkUnsupportedMessage')
}));

// 「打开已有目录」在宿主能力缺失时的提示。
const openFolderUnsupported = computed(() => ({
    title: t('library.openFolderUnsupportedTitle'),
    message: t('library.openFolderUnsupportedMessage')
}));

// 导入文件选择器。
const fileInput = ref<HTMLInputElement | null>(null);
// 新建作品对话框。
const newOpen = ref(false);
// 重命名 / 复制对话框的目标。
const nameDialog = ref<{mode: 'rename' | 'duplicate'; item: DesktopProjectSummary} | null>(null);
// 删除确认对话框的目标。
const deleteItem = ref<DesktopProjectSummary | null>(null);
// 导出对话框的目标作品。
const exportItem = ref<DesktopProjectSummary | null>(null);
// 错误提示弹层（错误码文案表；空文案 = 用户取消，不弹）。
const alert = ref<{readonly title: string; readonly message: string} | null>(null);
// 重新关联进行中（防重复点击；成功/失败后复位）。
const relinking = ref(false);
// 「打开已有目录」进行中（防重复点击）。
const openingFolder = ref(false);

/**
 * 触发 .sb3/.tess 导入。
 */
function pickImport(): void {
    fileInput.value?.click();
}

/**
 * 选择文件后交给父组件导入。
 *
 * @param event - 文件输入 change 事件。
 */
function handleImportFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file !== undefined) {
        emit('import', file);
    }
    input.value = '';
}

/**
 * 新建作品：交给父组件调用宿主命令（含自定义目录选项）。
 *
 * @param name - 已清洗的作品名。
 * @param options - 存储位置选项；customDir 为空时按默认位置创建。
 */
async function handleCreate(name: string, options?: CreateOptions): Promise<void> {
    await props.create(name, options);
}

/**
 * 重新关联作品目录：先选目录，再交给父组件调用宿主 relink。 取消（E_CANCELLED）静默；占用 / 身份不符 / 旧 .tess 走目录场景文案。
 *
 * @param item - 目标作品（missing 卡片）。
 */
async function handleRelink(item: DesktopProjectSummary): Promise<void> {
    if (relinking.value) {
        return;
    }
    if (props.relink === undefined || props.pickDir === undefined || props.pickDir === null) {
        alert.value = relinkUnsupported.value;
        return;
    }
    relinking.value = true;
    try {
        const dir = await props.pickDir();
        await props.relink(item.id, dir);
    } catch (cause) {
        alert.value = presentFolderFailure(cause);
    } finally {
        relinking.value = false;
    }
}

/**
 * 「打开已有目录」：选目录 → 登记 → 按结果分流（直接打开 / 提示已在库中 / 自动转重新关联）。 取消静默；错误按目录场景文案弹窗。
 */
async function handleOpenFolder(): Promise<void> {
    if (openingFolder.value) {
        return;
    }
    if (
        props.registerExisting === undefined ||
        props.registerExisting === null ||
        props.pickDir === undefined ||
        props.pickDir === null
    ) {
        alert.value = openFolderUnsupported.value;
        return;
    }
    openingFolder.value = true;
    try {
        const dir = await props.pickDir();
        const result = await props.registerExisting(dir);
        if (result.outcome === 'missing' && result.id) {
            // 同 projectId 的记录工作区缺失：自动转重新关联后打开。
            if (props.relink === undefined) {
                alert.value = relinkUnsupported.value;
                return;
            }
            await props.relink(result.id, dir);
            emit('open', result.id);
            return;
        }
        if (result.outcome === 'existing' && !result.sameDir) {
            // 本机已有同 ID 作品（登记在别的目录）：提示后直接打开它。
            props.toast(t('library.alreadyOpen'));
        }
        if (result.summary) {
            emit('open', result.summary.id);
        }
    } catch (cause) {
        alert.value = presentFolderFailure(cause);
    } finally {
        openingFolder.value = false;
    }
}

/**
 * 目录场景（打开已有目录 / 重新关联）的错误呈现：取消静默（空文案）。
 *
 * @param cause - 捕获到的异常。
 * @returns 弹层标题与正文；text 为空串表示不弹。
 */
function presentFolderFailure(cause: unknown): {readonly title: string; readonly message: string} {
    const presented = presentDirError(cause);
    return {title: presented.title, message: presented.text};
}

/**
 * 重命名当前对话框里的作品。
 *
 * @param name - 已清洗的新名称。
 */
async function handleRename(name: string): Promise<void> {
    const target = nameDialog.value;
    if (target === null) {
        return;
    }
    await props.rename(target.item.id, name);
}

/**
 * 复制当前对话框里的作品。
 *
 * @param name - 副本名称。
 */
async function handleDuplicate(name: string): Promise<void> {
    const target = nameDialog.value;
    if (target === null) {
        return;
    }
    await props.duplicate(target.item.id, name);
}

/**
 * 删除当前确认框里的作品。
 *
 * @param deleteFolder - 是否同时删除/清空作品目录。
 */
async function handleDelete(deleteFolder: boolean): Promise<void> {
    const target = deleteItem.value;
    if (target === null) {
        return;
    }
    try {
        await props.remove(target.id, deleteFolder);
    } catch (cause) {
        const presented = presentError(cause);
        if (presented.text.length > 0) {
            alert.value = {title: presented.title, message: presented.text};
        }
    }
}

/**
 * 导出对话框确认：交给父组件组装并落盘；成功弹 Toast， 取消静默，其它失败按文案表弹窗。 busy 期间关框不中断导出（结算后照常收尾）。
 *
 * @param format - 选中的导出格式。
 */
async function handleExportConfirm(format: ExportFormatId): Promise<void> {
    const target = exportItem.value;
    if (target === null) {
        return;
    }
    try {
        const delivery = await props.exportProject(target.id, format);
        props.toast(exportDeliveryMessage(target.name, exportExtension(format), delivery));
    } catch (cause) {
        if (!isCancelledError(cause)) {
            const presented = presentError(cause);
            alert.value = {title: presented.title, message: presented.text};
        }
    } finally {
        exportItem.value = null;
    }
}

/**
 * 收藏 / 取消收藏。
 *
 * @param id - 作品 ID。
 * @param favorite - 目标收藏态。
 */
function handleFavorite(id: string, favorite: boolean): void {
    void props.favorite(id, favorite);
}

/**
 * 打开重命名 / 复制对话框。
 *
 * @param mode - 对话框类型。
 * @param item - 目标作品。
 */
function openNameDialog(mode: 'rename' | 'duplicate', item: DesktopProjectSummary): void {
    nameDialog.value = {mode, item};
}

/**
 * 关闭重命名 / 复制对话框。
 */
function closeNameDialog(): void {
    nameDialog.value = null;
}

/**
 * 关闭删除确认框。
 */
function closeDeleteDialog(): void {
    deleteItem.value = null;
}
</script>

<template>
    <section class="library">
        <header class="library__header">
            <button
                type="button"
                class="library__brand"
                :aria-label="t('library.ariaRefresh')"
                @click="emit('home')"
            >
                <img class="library__logo" :src="tessloLogo" alt="TESSLO" />
                <span class="library__title">{{ t('library.title') }}</span>
            </button>
            <nav class="library__nav">
                <button type="button" class="library__action" @click="pickImport">
                    {{ t('library.import') }}
                </button>
                <button
                    type="button"
                    class="library__action"
                    :disabled="openingFolder"
                    @click="handleOpenFolder"
                >
                    {{ openingFolder ? t('library.openFolderBusy') : t('library.openFolder') }}
                </button>
                <button type="button" class="library__action" @click="emit('about')">
                    {{ t('library.about') }}
                </button>
                <button
                    type="button"
                    class="library__action library__action--primary"
                    @click="newOpen = true"
                >
                    {{ t('library.new') }}
                </button>
                <input
                    ref="fileInput"
                    type="file"
                    accept=".sb3,.tess,application/zip"
                    class="library__import"
                    @change="handleImportFile"
                />
            </nav>
        </header>

        <main class="library__main">
            <p v-if="props.failure !== ''" class="library__message library__message--error">
                {{ props.failure }}
            </p>
            <p v-if="props.loading" class="library__message">{{ t('library.loading') }}</p>
            <div v-else-if="props.items.length === 0" class="library__empty">
                <p class="library__empty-title">{{ t('library.emptyTitle') }}</p>
                <p class="library__empty-hint">{{ t('library.emptyHint') }}</p>
            </div>
            <ul v-else class="library__grid">
                <ProjectCard
                    v-for="item in props.items"
                    :key="item.id"
                    :item="item"
                    :git="props.gitInfos?.[item.id] ?? null"
                    @open="emit('open', item.id)"
                    @relink="handleRelink(item)"
                    @export="exportItem = item"
                    @favorite="handleFavorite(item.id, $event)"
                    @rename="openNameDialog('rename', item)"
                    @duplicate="openNameDialog('duplicate', item)"
                    @remove="deleteItem = item"
                />
            </ul>
        </main>

        <footer class="library__footer">
            <span>{{ props.version === '' ? 'Tesslo' : `Tesslo ${props.version}` }}</span>
        </footer>

        <NewProjectDialog
            v-if="newOpen"
            :submit="handleCreate"
            :pick-dir="props.pickDir ?? null"
            @close="newOpen = false"
        />
        <ProjectNameDialog
            v-if="nameDialog !== null"
            :mode="nameDialog.mode"
            :initial-name="
                nameDialog.mode === 'duplicate'
                    ? t('library.copySuffix', {name: nameDialog.item.name})
                    : nameDialog.item.name
            "
            :submit="nameDialog.mode === 'rename' ? handleRename : handleDuplicate"
            @close="closeNameDialog"
        />
        <DeleteProjectDialog
            v-if="deleteItem !== null"
            :name="deleteItem.name"
            :location="deleteItem.location"
            :submit="handleDelete"
            @close="closeDeleteDialog"
        />
        <ExportDialog
            v-if="exportItem !== null"
            :project-name="exportItem.name"
            :busy-stage="props.exportBusyStage ?? null"
            @confirm="handleExportConfirm($event)"
            @cancel="exportItem = null"
        />

        <AlertDialog
            v-if="alert !== null"
            open
            :title="alert.title"
            :message="alert.message"
            @close="alert = null"
        />
    </section>
</template>
