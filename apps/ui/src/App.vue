<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, shallowRef, watch} from 'vue';

import {
    assetsToDataUriMap,
    buildExportedHtml,
    buildSb3,
    fingerprintProject,
    PLAYER_PLACEHOLDER_DATA,
    readTess,
    sanitizeExportFileName,
    sb3ToTess,
    writeTess
} from '@/engine';
import {
    desktopProjects,
    exportBytesWithSaveDialog,
    hostInfo,
    isCancelledError,
    isTauriHost,
    parsePlatformErrorCode,
    type DesktopGitInfo,
    type DesktopProjectFileStat,
    type DesktopProjectHost,
    type DesktopProjectMeta,
    type DesktopProjectSummary,
    type ExportDelivery,
    type HostInfo,
    type RegisterExistingResult
} from '@/platform';
import {syncLocaleFromStorage, useI18n} from '@/i18n';

import AboutDialog from './components/AboutDialog.vue';
import AlertDialog from './components/AlertDialog.vue';
import AlertBar from './components/AlertBar.vue';
import EmbeddedPlayer from './components/EmbeddedPlayer.vue';
import LoadingScreen from './components/LoadingScreen.vue';
import ToastHost from './components/ToastHost.vue';
import EditorView from './editor/EditorView.vue';
import MergeResolverDialog from './git/MergeResolverDialog.vue';
import {evaluateSaveGate, type ProjectLoadState, type SavePhase} from './editor/save-gate.ts';
import LibraryView from './library/LibraryView.vue';
import {presentError} from './library/error-text';
import {
    exportDeliveryMessage,
    exportExtension,
    type ExportBusyStage,
    type ExportFormatId
} from './library/export-dialog-model';
import ExportDialog from './library/ExportDialog.vue';
import {containsConflictMarkers, hasExternalChange} from './library/git-status';
import {findDuplicate, type ExistingProjectIdentity} from './library/import-dedup.ts';
import {sanitizeProjectName} from './library/project-name';
import {AssetCache} from './stage/assets.ts';

// 当前语言与翻译函数（文案键见 i18n/messages/zh-cn.ts）。
const {t} = useI18n();

// 保存按钮在「已保存/保存失败」后停留的时长；随后回弹到「保存项目」。
const SAVE_PHASE_RESET_MS = 1800;
// 播放器模板相对地址（pnpm build:ui 产出的 dist/player.html，随应用分发）。
const PLAYER_TEMPLATE_URL = 'player.html';
// 播放器模板的 wasm 注入标记：dev 服务器返回的源码模板没有它，视为不可导出。
const PLAYER_TEMPLATE_WASM_MARKER = '__TESSLO_WASM_B64__';
// HTML 导出物的字节编码器。
const HTML_ENCODER = new TextEncoder();

/**
 * 当前打开的作品。
 */
interface OpenProject {
    readonly id: string;
    readonly name: string;
    readonly projectJson: string;
    readonly meta: DesktopProjectMeta;
    readonly assets: AssetCache;
    readonly canSave: boolean;
}

// 独立 HTML 播放器注入的数据
interface EmbedPayload {
    readonly name: string;
    readonly projectJson: string;
    readonly assets: Readonly<Record<string, string>>;
}

/**
 * 导出装配的输入：格式、作品元数据、工程对象、素材表与封面。
 */
interface ExportAssembleInput {
    readonly format: ExportFormatId;
    readonly meta: DesktopProjectMeta;
    readonly project: Record<string, unknown>;
    readonly assets: ReadonlyMap<string, Uint8Array>;
    readonly thumbnail: string | null;
}

const embedded = (window as unknown as {__TESSLO_EMBED__?: EmbedPayload}).__TESSLO_EMBED__ ?? null;
// Tauri 壳里用项目库；浏览器里只跑内置示例
const host = isTauriHost() ? desktopProjects : null;
// 关于弹层
const aboutOpen = ref(false);
const aboutInfo = ref<HostInfo | null>(null);
// 当前视图：有宿主时默认作品库（刷新回作品库），浏览器示例直接进编辑器
const view = ref<'library' | 'editor'>(host === null ? 'editor' : 'library');
// 作品库列表
const projects = ref<readonly DesktopProjectSummary[]>([]);
// 列表加载中
const loading = ref(false);
// 列表错误
const failure = ref('');
// 导入命中的已有作品；非 null 时弹“已经存在”提示
const duplicateImport = ref<{readonly name: string} | null>(null);
// 当前作品；null 表示还没打开
const current = shallowRef<OpenProject | null>(null);
// 切换作品时强制重建编辑器（释放播放器与音频上下文）
const editorKey = ref(0);
// 编辑器实例引用：保存前取舞台缩略图
const editorView = ref<InstanceType<typeof EditorView> | null>(null);
// 保存按钮状态：idle / saving / saved / failed
const savePhase = ref<SavePhase>('idle');
// 当前作品的加载状态，save-gate 的第一道条件
const loadState = ref<ProjectLoadState>('loading');
// 加载画面标题：打开作品「载入作品」、新建「新建作品」（open 时按语言赋值）
const loadTitle = ref(t('app.loadOpen'));
// 编辑器舞台是否就绪，save-gate 的第二道条件
const editorReady = ref(false);
// 保存门控拒绝时的阻塞提示弹层（不可重试，需用户确认）
const saveGateAlert = ref<{readonly title: string; readonly message: string} | null>(null);
// 保存失败的顶部告警条文案；空串 = 不显示
const saveFailedMessage = ref('');
// 编辑器导出对话框是否打开
const editorExportOpen = ref(false);
// 导出阶段（事件驱动：prepare 组装 / pick-location 等保存框 / writing 落盘；null = 空闲）
const exportStage = ref<ExportBusyStage | null>(null);
// 导出失败弹层（错误码文案表）
const exportAlert = ref<{readonly title: string; readonly message: string} | null>(null);
// 页面级 Toast 实例（导出成功等轻提示）
const toastHost = ref<InstanceType<typeof ToastHost> | null>(null);
// 作品库每个作品的 Git 识别结果（键为项目 ID；读取失败静默为 null）
const gitInfos = ref<Readonly<Record<string, DesktopGitInfo | null>>>({});
// 当前作品的 Git 识别结果（打开时读取；null = 非仓库或宿主未提供）
const currentGit = ref<DesktopGitInfo | null>(null);
// 当前作品的磁盘指纹基线（打开前 / 保存成功后刷新；null = 未建立基线）
const fileBaseline = ref<DesktopProjectFileStat | null>(null);
// 外部改动提示弹层是否打开
const externalChangeOpen = ref(false);
// 最近一次成功落盘的工程文本（判定编辑器是否有未保存修改）
const lastSavedJson = ref('');
// 冲突标记打不开作品时：处于合并中的作品 ID（空串 = 不提供裁决入口）
const conflictMergeId = ref('');
// 应用层裁决对话框是否打开（作品因冲突标记打不开时的入口）
const conflictResolverOpen = ref(false);
// 打开失败弹层（如冲突标记；作品库留在原视图，不进入编辑器）
const openAlert = ref<{readonly title: string; readonly message: string} | null>(null);
// 播放器模板缓存（整个会话只需要读一次）
let playerTemplateCache: string | null = null;
// 保存态回弹定时器
let savePhaseTimer: number | null = null;
// 正在进行的保存；并发触发（按钮/返回/导出）复用同一 Promise
let saveInFlight: Promise<boolean> | null = null;

/**
 * 作品库目录选择器 prop 的三态：非 Tauri 环境 = null（不可用）； 宿主提供了 pickDir 能力 = 打开系统目录选择器的函数。
 */
const pickDirProp = computed<(() => Promise<string>) | null>(() => {
    const shell = host;
    if (shell === null) {
        return null;
    }
    return () => shell.pickDir(t('library.dirPickerPrompt'));
});

/**
 * 作品库「打开已有目录」登记 prop：与目录选择器同一可用性口径。
 */
const registerExistingProp = computed<((dir: string) => Promise<RegisterExistingResult>) | null>(
    () => {
        const shell = host;
        if (shell === null) {
            return null;
        }
        return dir => shell.registerExisting(dir);
    }
);

/**
 * 统一错误文案：Error 取 message，其它值转字符串。
 *
 * @param cause - 捕获到的异常。
 * @returns 可直接展示的文案。
 */
function errorMessage(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause);
}

/**
 * 读取单个作品的 Git 识别结果；宿主失败或未提供命令时返回 null（静默降级）。
 *
 * @param id - 项目 ID。
 * @returns Git 识别结果；非仓库 / 读取失败时为 null。
 */
async function readGitInfo(id: string): Promise<DesktopGitInfo | null> {
    if (host === null) {
        return null;
    }
    try {
        return await host.gitInfo(id);
    } catch {
        // 无 Git 能力或目录不可读：按「不是仓库」处理，不提示用户
        return null;
    }
}

/**
 * 重新读取当前作品的 Git 识别结果（版本面板切换分支 / 提交后刷新徽标）。
 */
async function refreshCurrentGit(): Promise<void> {
    const project = current.value;
    if (project === null) {
        return;
    }
    currentGit.value = await readGitInfo(project.id);
}

/**
 * 读取单个作品的磁盘指纹；宿主失败或未提供命令时返回 null（外部改动检测关闭）。
 *
 * @param id - 项目 ID。
 * @returns 磁盘指纹；读取失败时为 null。
 */
async function readFileStat(id: string): Promise<DesktopProjectFileStat | null> {
    if (host === null) {
        return null;
    }
    try {
        return await host.fileStat(id);
    } catch {
        // 老宿主没有该命令：静默关闭外部改动检测
        return null;
    }
}

/**
 * 批量读取作品库的 Git 识别结果（单个失败按 null 处理，不阻塞列表）。
 *
 * @param items - 作品摘要列表。
 * @returns 以项目 ID 为键的识别结果表。
 */
async function loadGitInfos(
    items: readonly DesktopProjectSummary[]
): Promise<Record<string, DesktopGitInfo | null>> {
    const entries = await Promise.all(
        items.map(async item => [item.id, await readGitInfo(item.id)] as const)
    );
    return Object.fromEntries(entries);
}

/**
 * 读取内置示例的 project.json。
 */
async function demoProject(): Promise<Record<string, unknown>> {
    const response = await fetch(new URL('demo/project.json', document.baseURI));
    if (!response.ok) {
        throw new Error(t('app.readDemoFailed', {status: response.status}));
    }
    return (await response.json()) as Record<string, unknown>;
}

/**
 * 读取内置示例的素材字节。
 *
 * @param md5ext - 素材名。
 */
async function demoAsset(md5ext: string): Promise<ArrayBuffer> {
    const response = await fetch(new URL(`demo/${md5ext}`, document.baseURI));
    if (!response.ok) {
        throw new Error(t('app.readDemoAssetFailed', {status: response.status}));
    }
    return await response.arrayBuffer();
}

/**
 * 从工程 JSON 里收集素材名（造型 + 声音）。
 *
 * @param project - `project.json`。
 * @returns 去重后的素材名。
 */
function assetNames(project: Record<string, unknown>): string[] {
    const names = new Set<string>();
    const targets = Array.isArray(project['targets']) ? project['targets'] : [];
    for (const target of targets) {
        if (target === null || typeof target !== 'object') {
            continue;
        }
        for (const key of ['costumes', 'sounds'] as const) {
            const items = (target as Record<string, unknown>)[key];
            if (!Array.isArray(items)) {
                continue;
            }
            for (const item of items) {
                if (item !== null && typeof item === 'object') {
                    const md5ext = (item as {md5ext?: unknown}).md5ext;
                    if (typeof md5ext === 'string') {
                        names.add(md5ext);
                    }
                }
            }
        }
    }
    return [...names];
}

/**
 * 刷新作品库。
 */
async function refresh(): Promise<void> {
    if (host === null) {
        return;
    }
    loading.value = true;
    failure.value = '';
    try {
        projects.value = await host.list();
        gitInfos.value = await loadGitInfos(projects.value);
    } catch (cause) {
        failure.value = errorMessage(cause);
    } finally {
        loading.value = false;
    }
}

/**
 * 打开作品：读工程并切到编辑器；加载画面从现在起显示， 直到编辑器舞台就绪（markEditorReady）或失败。
 *
 * @param id - 项目 ID。
 * @param title - 加载画面标题；新建作品传 t('app.loadCreate')。
 */
async function open(id: string, title: string = t('app.loadOpen')): Promise<void> {
    if (host === null) {
        return;
    }
    loadTitle.value = title;
    loadState.value = 'loading';
    editorReady.value = false;
    saveFailedMessage.value = '';
    saveGateAlert.value = null;
    openAlert.value = null;
    // 基线必须在读取前取：读完再取会把「读取期间的磁盘改动」误当成已加载内容。
    const baseline = await readFileStat(id);
    try {
        const bundle = await host.read(id);
        current.value = {
            id,
            name: bundle.meta.name,
            projectJson: JSON.stringify(bundle.project),
            meta: bundle.meta,
            assets: new AssetCache(md5ext => host.asset(id, md5ext)),
            canSave: true
        };
        currentGit.value = await readGitInfo(id);
        fileBaseline.value = baseline;
        lastSavedJson.value = current.value.projectJson;
        setSavePhase('idle');
        // loadState 保持 loading：等编辑器 ready / load-error 再落定，期间显示加载画面
        view.value = 'editor';
        editorKey.value += 1;
    } catch (cause) {
        loadState.value = 'failed';
        // 冲突标记：给专用弹层（可操作提示），作品库留在原视图。
        if (parsePlatformErrorCode(cause) === 'E_CONFLICT_MARKERS') {
            const presented = presentError(cause);
            openAlert.value = {title: presented.title, message: presented.text};
            // 合并中：提示里提供「进入裁决」，不用离开应用去手工改文件。
            conflictMergeId.value = (await readConflictMergeId(id)) ?? '';
        } else {
            failure.value = errorMessage(cause);
        }
    }
}

/**
 * 创建作品工作区（复制内置示例的工程与素材）。
 *
 * @param name - 项目名。
 * @param openAfter - 创建后是否直接打开（首次启动的示例留在列表页）。
 * @param openTitle - 打开时的加载画面标题。
 * @param options - 存储位置选项；customDir 指向已存在的空目录时落外部目录。
 * @returns 新项目摘要。
 */
async function createWorkspace(
    name: string,
    openAfter: boolean,
    openTitle: string = t('app.loadOpen'),
    options?: {readonly customDir?: string}
): Promise<DesktopProjectSummary> {
    if (host === null) {
        throw new Error(t('app.noHost'));
    }
    const project = await demoProject();
    const summary = await host.create(name, project, options);
    for (const md5ext of assetNames(project)) {
        const bytes = await demoAsset(md5ext);
        await host.writeAsset(summary.id, md5ext, bytes);
    }
    await refresh();
    if (openAfter) {
        await open(summary.id, openTitle);
    }
    return summary;
}

/**
 * 作品库「新建」：创建成功后直接进编辑器；失败抛给对话框保留表单。
 *
 * @param name - 已清洗的作品名。
 * @param options - 存储位置选项；customDir 为空时按默认位置创建。
 */
async function createProject(name: string, options?: {readonly customDir?: string}): Promise<void> {
    failure.value = '';
    try {
        await createWorkspace(name, true, t('app.loadCreate'), options);
    } catch (cause) {
        failure.value = errorMessage(cause);
        throw cause instanceof Error ? cause : new Error(errorMessage(cause));
    }
}

/**
 * 导入官方 .sb3：转成 Tesslo 工程并写入项目库。
 *
 * @param file - 用户选择的文件。
 */
async function importSb3(file: File): Promise<void> {
    if (host === null) {
        return;
    }
    failure.value = '';
    duplicateImport.value = null;
    try {
        // 与 master 一致：导入名取文件名去后缀并清洗；空则「未命名作品」。
        // .tess 保持容器内名称，.sb3 由该回退名派生（有静默 tesslo.json 时恢复元数据）。
        const fallback =
            sanitizeProjectName(file.name.replace(/\.(?:sb3|tess)$/i, '')) || t('app.untitled');
        const bytes = await file.arrayBuffer();
        const container = file.name.toLowerCase().endsWith('.tess')
            ? await readTess(bytes)
            : await sb3ToTess(bytes, fallback, crypto.randomUUID());
        // 导入去重（PM-L12，master 口径）：带真实 projectId 的文件按 ID 权威查重，
        // 官方 sb3（导入时新生成 UUID）退回内容指纹；命中只提示，不再 project_create。
        const fingerprint = fingerprintProject(container.project);
        const existing: ExistingProjectIdentity[] = [];
        for (const project of projects.value) {
            try {
                const bundle = await host.read(project.id);
                existing.push({
                    id: project.id,
                    name: project.name,
                    projectId: bundle.meta.projectId,
                    fingerprint: fingerprintProject(bundle.project)
                });
            } catch {
                // 单个工程读取失败不影响继续比对。
            }
        }
        const duplicate = findDuplicate({
            incoming: {projectId: container.meta.projectId, fingerprint},
            existing
        });
        if (duplicate !== null) {
            duplicateImport.value = {name: duplicate.name};
            return;
        }
        const base = (container.meta.name || fallback).trim() || t('app.untitled');
        const used = new Set(projects.value.map(project => project.name));
        let name = base;
        let suffix = 2;
        while (used.has(name)) {
            name = `${base} (${suffix})`;
            suffix += 1;
        }
        const summary = await host.create(name, container.project as Record<string, unknown>);
        for (const [assetName, assetBytes] of container.assets) {
            const copy = assetBytes.buffer.slice(
                assetBytes.byteOffset,
                assetBytes.byteOffset + assetBytes.byteLength
            ) as ArrayBuffer;
            await host.writeAsset(summary.id, assetName, copy);
        }
        await refresh();
        await open(summary.id);
    } catch (cause) {
        failure.value = errorMessage(cause);
    }
}

/**
 * 删除作品（作品库确认框；deleteFolder 透传给宿主的目录分流）。
 *
 * @param id - 项目 ID。
 * @param deleteFolder - 是否同时删除/清空作品目录。
 */
async function removeProject(id: string, deleteFolder: boolean): Promise<void> {
    if (host === null) {
        throw new Error(t('app.noHost'));
    }
    failure.value = '';
    try {
        await host.remove(id, {deleteDir: deleteFolder});
        if (current.value?.id === id) {
            current.value = null;
        }
        await refresh();
    } catch (cause) {
        failure.value = errorMessage(cause);
        throw cause instanceof Error ? cause : new Error(errorMessage(cause));
    }
}

/**
 * 重新关联外部目录：宿主 relink 后刷新列表；失败抛给 LibraryView 的文案弹层。
 *
 * @param id - 项目 ID。
 * @param dir - 新目录（绝对路径）。
 */
async function relinkProject(id: string, dir: string): Promise<void> {
    if (host === null) {
        throw new Error(t('app.noHost'));
    }
    failure.value = '';
    try {
        await host.relink(id, dir);
        await refresh();
    } catch (cause) {
        failure.value = errorMessage(cause);
        throw cause instanceof Error ? cause : new Error(errorMessage(cause));
    }
}

/**
 * 收藏 / 取消收藏。
 *
 * @param id - 项目 ID。
 * @param value - 目标收藏态。
 */
async function favoriteProject(id: string, value: boolean): Promise<void> {
    if (host === null) {
        return;
    }
    failure.value = '';
    try {
        await host.setFavorite(id, value);
        await refresh();
    } catch (cause) {
        failure.value = errorMessage(cause);
    }
}

/**
 * 把编辑器新增的素材写进项目库（浏览器示例模式没有宿主，直接跳过）。
 *
 * @param md5ext - 素材名。
 * @param bytes - 字节。
 */
async function writeAsset(md5ext: string, bytes: ArrayBuffer): Promise<void> {
    const project = current.value;
    if (host === null || project === null || project.id === '') {
        return;
    }
    await host.writeAsset(project.id, md5ext, bytes);
}

/**
 * 把编辑器导出的文件交给宿主落盘（仅 Tauri 宿主；浏览器模式传 undefined，编辑器退回锚点下载）。
 *
 * @param fileName - 目标文件名。
 * @param bytes - 文件字节。
 * @param mimeType - MIME 类型。
 */
async function saveDownload(fileName: string, bytes: ArrayBuffer, mimeType: string): Promise<void> {
    if (host === null) {
        return;
    }
    await host.saveDownload(fileName, bytes, mimeType);
}

/**
 * 设置保存按钮状态；成功/失败态在 1800ms 后回弹到「保存项目」。
 *
 * @param phase - 目标状态。
 */
function setSavePhase(phase: SavePhase): void {
    savePhase.value = phase;
    if (savePhaseTimer !== null) {
        window.clearTimeout(savePhaseTimer);
        savePhaseTimer = null;
    }
    if (phase === 'saved' || phase === 'failed') {
        savePhaseTimer = window.setTimeout(() => {
            savePhaseTimer = null;
            savePhase.value = 'idle';
        }, SAVE_PHASE_RESET_MS);
    }
}

/**
 * 执行一次写回：先过 save-gate，再写工程与保存前缩略图。 门控拒绝走阻塞弹层，宿主失败走可重试告警条。
 *
 * @returns 是否写回成功；门控拒绝与宿主失败都返回 false。
 */
async function performSave(): Promise<boolean> {
    const snapshot = current.value;
    if (host === null || snapshot === null || !snapshot.canSave) {
        return false;
    }
    const gate = evaluateSaveGate({
        loadState: loadState.value,
        editorReady: editorReady.value
    });
    if (!gate.allowed) {
        setSavePhase('failed');
        saveGateAlert.value = {title: gate.title, message: gate.message};
        return false;
    }
    // 门控通过后、落盘前把运行期列表同步进工程（热改在停止/保存后不丢）；
    // 同步会 emit update，因此这里重新取一次 current。
    editorView.value?.syncLists();
    const project = current.value ?? snapshot;
    // 防御：正常序列化不会产生冲突标记；命中时拒绝落盘（不让坏文件覆盖磁盘）。
    if (containsConflictMarkers(project.projectJson)) {
        setSavePhase('failed');
        openAlert.value = {title: t('git.conflict.title'), message: t('git.conflict.text')};
        return false;
    }
    // 保存前检查磁盘：外部改过时先让用户决定（重新加载 / 保留当前编辑）。
    if (await detectExternalChange()) {
        setSavePhase('idle');
        return false;
    }
    setSavePhase('saving');
    try {
        // 缩略图在保存前生成；生成失败（null）沿用旧封面，不阻塞工程写回。
        const thumbnail = editorView.value?.thumbnail() ?? null;
        await host.save(
            project.id,
            JSON.parse(project.projectJson) as Record<string, unknown>,
            thumbnail
        );
        // 保存成功后刷新基线：这次写入就是我们认可的磁盘状态。
        fileBaseline.value = await readFileStat(project.id);
        lastSavedJson.value = project.projectJson;
        saveFailedMessage.value = '';
        setSavePhase('saved');
        return true;
    } catch {
        setSavePhase('failed');
        saveFailedMessage.value = t('app.saveFailed');
        return false;
    }
}

/**
 * 保存当前作品；并发触发时复用正在进行的写回。
 *
 * @returns 是否写回成功。
 */
async function saveCurrent(): Promise<boolean> {
    if (saveInFlight !== null) {
        return await saveInFlight;
    }
    saveInFlight = performSave();
    try {
        return await saveInFlight;
    } finally {
        saveInFlight = null;
    }
}

/**
 * 编辑器「保存项目」按钮与 Ctrl+S 的入口；也是告警条「重试」的入口。
 */
function handleSave(): void {
    void saveCurrent();
}

/**
 * 读取作品是否处于合并中（作品打不开时用它决定是否提供「进入裁决」）。
 *
 * @param id - 项目 ID。
 * @returns 合并中返回该 ID；非合并或读取失败时为 null。
 */
async function readConflictMergeId(id: string): Promise<string | null> {
    if (host === null) {
        return null;
    }
    try {
        const stages = await host.gitConflictStages(id);
        return stages.merging ? id : null;
    } catch {
        // 老宿主没有该命令：静默不给裁决入口
        return null;
    }
}

/**
 * 版本面板写操作前的保存钩子：有未保存修改时先保存并等待完成。
 *
 * @returns 可以继续版本操作时为 true；保存失败（含外部改动拦截）时为 false。
 */
async function ensureSavedForGit(): Promise<boolean> {
    const project = current.value;
    if (project === null || !project.canSave) {
        return true;
    }
    if (project.projectJson === lastSavedJson.value) {
        return true;
    }
    return await saveCurrent();
}

/**
 * 版本操作改动工作区后，从磁盘重新加载作品（走打开流程重读）。
 */
async function reloadCurrentProject(): Promise<void> {
    const project = current.value;
    if (project === null) {
        return;
    }
    await open(project.id);
}

/**
 * 冲突标记弹层选择「进入裁决」：打开应用层合并对话框。
 */
function openConflictResolver(): void {
    openAlert.value = null;
    conflictResolverOpen.value = true;
}

/**
 * 应用层裁决完成后的重载：作品已可正常读取。
 */
async function reloadAfterConflictResolve(): Promise<void> {
    conflictResolverOpen.value = false;
    const id = conflictMergeId.value;
    conflictMergeId.value = '';
    if (id !== '') {
        await open(id);
    }
}

/**
 * 检查磁盘指纹是否偏离基线；有变化时打开外部改动提示。
 *
 * 未建立基线（宿主老版本 / 读取失败）时静默跳过，不做任何提示。
 *
 * @returns 检测到外部改动时为 true（弹层已打开）。
 */
async function detectExternalChange(): Promise<boolean> {
    const project = current.value;
    if (host === null || project === null || fileBaseline.value === null) {
        return false;
    }
    const stat = await readFileStat(project.id);
    if (!hasExternalChange(fileBaseline.value, stat)) {
        return false;
    }
    externalChangeOpen.value = true;
    return true;
}

/**
 * 外部改动弹层选择「保留当前编辑」：接受磁盘现状为基线， 下次保存直接覆盖磁盘内容（不再重复提示）。
 */
async function acceptDiskState(): Promise<void> {
    externalChangeOpen.value = false;
    const project = current.value;
    if (project === null) {
        return;
    }
    fileBaseline.value = await readFileStat(project.id);
}

/**
 * 外部改动弹层选择「重新加载」：走现有打开流程重读磁盘（丢弃未保存编辑）。
 */
async function reloadFromDisk(): Promise<void> {
    const project = current.value;
    externalChangeOpen.value = false;
    if (project === null) {
        return;
    }
    await open(project.id);
}

/**
 * 回到前台时检查一次磁盘变化（仅编辑器内；弹层已打开时不重复检测）。
 */
function onVisibilityChange(): void {
    if (document.visibilityState !== 'visible') {
        return;
    }
    if (
        view.value !== 'editor' ||
        current.value === null ||
        externalChangeOpen.value ||
        savePhase.value === 'saving'
    ) {
        return;
    }
    void detectExternalChange();
}

/**
 * 编辑器舞台就绪：允许写回并收起加载画面。
 */
function markEditorReady(): void {
    editorReady.value = true;
    loadState.value = 'loaded';
}

/**
 * 编辑器加载失败：禁止写回，避免空工程覆盖原作品；加载画面收起，走编辑器内的错误展示。
 */
function markEditorLoadFailed(): void {
    editorReady.value = false;
    loadState.value = 'failed';
}

/**
 * 加载播放器导出模板（dist/player.html，内联 bundle 与 wasm）。 dev 服务器返回的是源码模板（无 wasm 注入），明确报错而不是导出坏文件。
 *
 * @returns 模板全文。
 */
async function loadPlayerTemplate(): Promise<string> {
    if (playerTemplateCache !== null) {
        return playerTemplateCache;
    }
    const response = await fetch(new URL(PLAYER_TEMPLATE_URL, document.baseURI));
    if (!response.ok) {
        throw new Error(t('app.exportTemplateUnavailable'));
    }
    const template = await response.text();
    if (
        !template.includes(PLAYER_PLACEHOLDER_DATA) ||
        !template.includes(PLAYER_TEMPLATE_WASM_MARKER)
    ) {
        throw new Error(t('app.exportTemplateUnavailable'));
    }
    playerTemplateCache = template;
    return template;
}

/**
 * 按格式组装导出字节：.tess 容器 / .sb3 互通包 / .html 内联播放器。
 *
 * @param input - 格式、元数据、工程对象、素材表与封面。
 * @returns 文件字节。
 */
async function assembleExportBytes(input: ExportAssembleInput): Promise<Uint8Array> {
    if (input.format === 'tess') {
        return new Uint8Array(
            await writeTess({
                meta: input.meta,
                project: input.project,
                assets: input.assets
            })
        );
    }
    if (input.format === 'sb3') {
        return new Uint8Array(
            await buildSb3({
                meta: input.meta,
                project: input.project,
                assets: new Map(input.assets)
            })
        );
    }
    // html：模板 + 数据注入（素材转 dataURI，封面做 favicon）
    const html = await buildExportedHtml(
        await loadPlayerTemplate(),
        {
            meta: {name: input.meta.name, projectId: input.meta.projectId},
            project: input.project,
            assets: assetsToDataUriMap(input.assets)
        },
        input.thumbnail
    );
    return HTML_ENCODER.encode(html);
}

/**
 * 浏览器模式的导出兜底：Blob + 锚点下载（无宿主落盘能力时使用）。
 *
 * @param fileName - 目标文件名。
 * @param bytes - 文件字节。
 * @param mimeType - MIME 类型。
 */
function downloadBytes(fileName: string, bytes: Uint8Array, mimeType: string): void {
    // 拷贝出独立 ArrayBuffer（视图的 buffer 可能大于本段且类型上是 ArrayBufferLike）
    const body = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([body], {type: mimeType}));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(url);
}

/**
 * 交付导出物：宿主模式先弹系统保存框再分块落盘到选定位置（保存框不可用时 宿主侧回退到作品库导出目录），浏览器模式退回锚点下载。
 *
 * @param fileName - 已清洗的目标文件名（含扩展名）。
 * @param bytes - 文件字节。
 * @param mimeType - MIME 类型。
 * @returns 宿主导出结果；浏览器锚点下载无宿主路径时为 null。
 */
async function deliverExport(
    fileName: string,
    bytes: Uint8Array,
    mimeType: string
): Promise<ExportDelivery | null> {
    if (host !== null) {
        return await exportBytesWithSaveDialog(
            fileName,
            bytes,
            t('export.saveDialogPrompt'),
            stage => {
                // busy 文案事件驱动：「请选择位置」只在等待保存框期间出现
                exportStage.value = stage;
            }
        );
    }
    downloadBytes(fileName, bytes, mimeType);
    return null;
}

/**
 * 弹出导出失败弹层；用户取消（E_CANCELLED）静默。 宿主错误按稳定码文案表呈现；前端本地错误（如缺播放器模板） 无稳定码，直接展示原始中文文案。
 *
 * @param cause - 导出过程的异常。
 */
function presentExportFailure(cause: unknown): void {
    if (isCancelledError(cause)) {
        return;
    }
    const presented = presentError(cause);
    const message =
        parsePlatformErrorCode(cause) === null && cause instanceof Error && cause.message !== ''
            ? cause.message
            : presented.text;
    exportAlert.value = {title: presented.title, message};
}

/**
 * 编辑器「导出项目」：对话框确认后先尝试保存，再按格式组装并落盘； 成功弹 Toast，失败弹错误弹层。
 *
 * @param format - 选中的导出格式。
 */
async function runEditorExport(format: ExportFormatId): Promise<void> {
    const project = current.value;
    if (project === null) {
        return;
    }
    // 导出前先尝试保存（保持既有行为：保存失败也继续导出）
    await saveCurrent();
    exportStage.value = 'prepare';
    try {
        const assets = new Map<string, Uint8Array>();
        for (const [name, bytes] of project.assets.entries()) {
            assets.set(name, new Uint8Array(bytes));
        }
        // 封面优先取当前舞台截图，取不到沿用已保存的封面
        const thumbnail = editorView.value?.thumbnail() ?? project.meta.thumbnail ?? null;
        const bytes = await assembleExportBytes({
            format,
            meta: project.meta,
            project: JSON.parse(project.projectJson) as Record<string, unknown>,
            assets,
            thumbnail
        });
        const extension = exportExtension(format);
        const delivery = await deliverExport(
            `${sanitizeExportFileName(project.name)}.${extension}`,
            bytes,
            'application/octet-stream'
        );
        showToast(exportDeliveryMessage(project.name, extension, delivery));
    } catch (cause) {
        presentExportFailure(cause);
    } finally {
        exportStage.value = null;
        editorExportOpen.value = false;
    }
}

/**
 * 读取整个工作区的素材字节（作品库导出用）。
 *
 * @param id - 项目 ID。
 * @returns 素材名 → 字节。
 */
async function readProjectAssets(id: string): Promise<Map<string, Uint8Array>> {
    if (host === null) {
        throw new Error(t('app.noHost'));
    }
    const assets = new Map<string, Uint8Array>();
    for (const assetName of await host.assets(id)) {
        assets.set(assetName, new Uint8Array(await host.asset(id, assetName)));
    }
    return assets;
}

/**
 * 作品库导出：读工程与素材，按格式组装并落盘；失败抛给 LibraryView 的文案弹层。
 *
 * @param id - 项目 ID。
 * @param format - 选中的导出格式。
 * @returns 宿主导出结果；浏览器锚点下载无宿主路径时为 null。
 */
async function exportProjectById(
    id: string,
    format: ExportFormatId
): Promise<ExportDelivery | null> {
    if (host === null) {
        throw new Error(t('app.noHost'));
    }
    exportStage.value = 'prepare';
    try {
        const bundle = await host.read(id);
        const assets = await readProjectAssets(id);
        const extension = exportExtension(format);
        const bytes = await assembleExportBytes({
            format,
            meta: bundle.meta,
            project: bundle.project,
            assets,
            thumbnail: bundle.meta.thumbnail ?? null
        });
        return await deliverExport(
            `${sanitizeExportFileName(bundle.meta.name)}.${extension}`,
            bytes,
            'application/octet-stream'
        );
    } finally {
        exportStage.value = null;
    }
}

/**
 * 作品库重命名：失败抛给对话框，表单保留输入。
 *
 * @param id - 项目 ID。
 * @param name - 新名称。
 */
async function renameProjectById(id: string, name: string): Promise<void> {
    if (host === null) {
        throw new Error(t('app.noHost'));
    }
    failure.value = '';
    try {
        await host.rename(id, name);
        await refresh();
    } catch (cause) {
        failure.value = errorMessage(cause);
        throw cause instanceof Error ? cause : new Error(errorMessage(cause));
    }
}

/**
 * 作品库复制：使用对话框里的副本名称。
 *
 * @param id - 源项目 ID。
 * @param name - 副本名称。
 */
async function duplicateProject(id: string, name: string): Promise<void> {
    if (host === null) {
        throw new Error(t('app.noHost'));
    }
    failure.value = '';
    try {
        await host.duplicate(id, name);
        await refresh();
    } catch (cause) {
        failure.value = errorMessage(cause);
        throw cause instanceof Error ? cause : new Error(errorMessage(cause));
    }
}

/**
 * 编辑器改了工程 JSON：同步到当前作品（保存时写这份）。
 *
 * @param projectJson - 新的工程 JSON。
 */
function updateProject(projectJson: string): void {
    const project = current.value;
    if (project === null) {
        return;
    }
    // 手动保存模型：只同步内存工程，写回由「保存项目/返回/导出」触发。
    current.value = {...project, projectJson};
}

/**
 * 回到作品库（我的作品）。
 */
function toLibrary(): void {
    editorReady.value = false;
    loadState.value = 'loading';
    setSavePhase('idle');
    saveFailedMessage.value = '';
    saveGateAlert.value = null;
    editorExportOpen.value = false;
    externalChangeOpen.value = false;
    fileBaseline.value = null;
    currentGit.value = null;
    view.value = 'library';
    void refresh();
}

/**
 * 编辑器徽标返回：先 await 保存（无论成败），再回作品库。
 */
async function backToLibrary(): Promise<void> {
    const saved = await saveCurrent();
    // 外部改动弹窗还开着时留在编辑器，等用户先决定重新加载还是保留编辑，
    // 避免「返回」顺手清掉弹层并丢掉未保存内容。
    if (!saved && externalChangeOpen.value) {
        return;
    }
    toLibrary();
}

/**
 * 打开关于弹层（应用名 / 版本 / 宿主信息）。
 */
async function openAbout(): Promise<void> {
    aboutOpen.value = true;
    if (host === null) {
        return;
    }
    try {
        aboutInfo.value = await hostInfo();
    } catch {
        // 宿主信息读不到时弹层只显示应用名，页脚版本沿用旧值。
    }
}

/**
 * 弹出页面级成功轻提示（ToastHost 的转发）。
 *
 * @param message - 提示文案。
 */
function showToast(message: string): void {
    toastHost.value?.show(message);
}

onMounted(async () => {
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (embedded !== null) {
        const assets = new AssetCache(async name => {
            const url = embedded.assets[name];
            if (url === undefined) {
                throw new Error(t('app.missingAsset', {name}));
            }
            const response = await fetch(url);
            return await response.arrayBuffer();
        });
        current.value = {
            id: 'embedded',
            name: embedded.name,
            projectJson: embedded.projectJson,
            meta: {
                formatVersion: 1,
                projectId: 'embedded',
                name: embedded.name,
                createdAt: '',
                updatedAt: ''
            },
            assets,
            canSave: false
        };
        loadState.value = 'loaded';
        return;
    }
    if (host === null) {
        try {
            const project = await demoProject();
            current.value = {
                id: '',
                name: t('app.demoName'),
                projectJson: JSON.stringify(project),
                meta: {
                    formatVersion: 1,
                    projectId: 'demo',
                    name: t('app.demoName'),
                    createdAt: '',
                    updatedAt: ''
                },
                assets: new AssetCache(demoAsset),
                canSave: false
            };
            loadState.value = 'loaded';
            view.value = 'editor';
            editorKey.value += 1;
        } catch (cause) {
            failure.value = errorMessage(cause);
        }
        return;
    }
    view.value = 'library';
    await refresh();
    try {
        aboutInfo.value = await hostInfo();
    } catch {
        // 页脚版本缺失时只显示应用名。
    }
    // 首次启动放一个可直接打开的示例作品（空库才创建，不覆盖用户数据）。
    if (projects.value.length === 0) {
        try {
            await createWorkspace(t('app.demoName'), false);
        } catch (cause) {
            failure.value = errorMessage(cause);
        }
    }
});

// 过渡桥：编辑器设置菜单只写偏好存储（saveLocale），不通知 i18n。
// 进入作品库视图时从存储重新同步，保证「编辑器切 English → 返回作品库」壳层立即跟随。
// L10N-EDITOR 接线 i18n 的 setLocale 后仍保留，作为其它写入方的兜底。
watch(view, nextView => {
    if (nextView === 'library') {
        syncLocaleFromStorage();
    }
});

onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
});
</script>

<template>
    <EmbeddedPlayer
        v-if="embedded !== null && current !== null"
        :name="current.name"
        :project-json="current.projectJson"
        :assets="current.assets"
    />
    <template v-else>
        <LibraryView
            v-if="view === 'library' && host !== null"
            :items="projects"
            :loading="loading"
            :failure="failure"
            :version="aboutInfo?.version ?? ''"
            :create="createProject"
            :rename="renameProjectById"
            :duplicate="duplicateProject"
            :remove="removeProject"
            :favorite="favoriteProject"
            :export-project="exportProjectById"
            :export-busy-stage="exportStage"
            :toast="showToast"
            :relink="relinkProject"
            :pick-dir="pickDirProp"
            :register-existing="registerExistingProp"
            :git-infos="gitInfos"
            @open="open"
            @import="importSb3"
            @about="openAbout"
            @home="refresh"
        />
        <div v-else-if="current !== null" class="editor-shell">
            <AlertBar
                v-if="saveFailedMessage !== ''"
                kind="save-failed"
                :message="saveFailedMessage"
                @retry="handleSave"
                @close="saveFailedMessage = ''"
            />
            <EditorView
                ref="editorView"
                :key="editorKey"
                :name="current.name"
                :project-json="current.projectJson"
                :assets="current.assets"
                :can-save="current.canSave"
                :save-phase="savePhase"
                :write-asset="writeAsset"
                :save-download="host === null ? undefined : saveDownload"
                :git="currentGit"
                :project-id="current.id"
                :toast="showToast"
                :ensure-saved="ensureSavedForGit"
                @save="handleSave"
                @export="editorExportOpen = true"
                @update="updateProject"
                @about="openAbout"
                @ready="markEditorReady"
                @load-error="markEditorLoadFailed"
                @refresh-git="refreshCurrentGit"
                @reload="reloadCurrentProject"
                @back="backToLibrary"
            />
        </div>
        <main v-else class="shell">
            <p class="sidebar__error">
                {{ failure }}
            </p>
        </main>
        <ExportDialog
            v-if="editorExportOpen && current !== null"
            :project-name="current.name"
            :busy-stage="exportStage"
            @confirm="runEditorExport($event)"
            @cancel="editorExportOpen = false"
        />
        <LoadingScreen
            :visible="loadState === 'loading' && view === 'editor'"
            :message="loadTitle"
        />
        <div
            v-if="duplicateImport !== null"
            class="dialog-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="duplicate-import-title"
        >
            <div class="dialog lib-dialog">
                <div class="lib-dialog__body">
                    <h2 id="duplicate-import-title" class="lib-dialog__title">
                        {{ t('app.duplicateTitle') }}
                    </h2>
                    <p class="lib-dialog__text">
                        {{ t('app.duplicateText', {name: duplicateImport.name}) }}
                    </p>
                </div>
                <div class="lib-dialog__actions">
                    <button type="button" class="btn btn--primary" @click="duplicateImport = null">
                        {{ t('common.ok') }}
                    </button>
                </div>
            </div>
        </div>
        <AboutDialog :open="aboutOpen" :info="aboutInfo" @close="aboutOpen = false" />
        <AlertDialog
            :open="saveGateAlert !== null"
            :title="saveGateAlert?.title ?? ''"
            :message="saveGateAlert?.message ?? ''"
            @close="saveGateAlert = null"
        />
        <AlertDialog
            v-if="exportAlert !== null"
            open
            :title="exportAlert.title"
            :message="exportAlert.message"
            @close="exportAlert = null"
        />
        <AlertDialog
            :open="externalChangeOpen"
            :title="t('git.externalChanged.title')"
            :message="t('git.externalChanged.text')"
            :cancel-label="t('git.keepMine')"
            :confirm-label="t('git.reload')"
            @close="acceptDiskState"
            @confirm="reloadFromDisk"
        />
        <AlertDialog
            v-if="openAlert !== null"
            open
            :title="openAlert.title"
            :message="openAlert.message"
            :cancel-label="conflictMergeId !== '' ? t('common.cancel') : ''"
            :confirm-label="conflictMergeId !== '' ? t('git.merge.resolve') : ''"
            @close="openAlert = null"
            @confirm="openConflictResolver"
        />
        <MergeResolverDialog
            :open="conflictResolverOpen"
            :project-id="conflictMergeId"
            :notify="showToast"
            @close="conflictResolverOpen = false"
            @reload="reloadAfterConflictResolve"
        />
        <ToastHost ref="toastHost" />
    </template>
</template>

<style lang="scss" scoped>
/* 编辑器外壳：保存失败告警条与编辑器同屏（master alerts 在 gui 顶栏下方
   流式布局）；编辑器根元素固定 100dvh，这里由外壳重新分配高度。 */
.editor-shell {
    display: flex;
    flex-direction: column;
    height: 100dvh;
    /* 工作台是固定一屏的界面：外壳内的任何溢出都不许把整页顶出视口 */
    overflow: hidden;
}

.editor-shell :deep(.scratch-shell) {
    flex: 1;
    min-height: 0;
    height: auto;
}
</style>
