<script setup lang="ts">
import {onMounted, ref, shallowRef} from 'vue';

import {buildSb3} from '@tesslo/formats';
import {
    desktopProjects,
    hostInfo,
    isTauriHost,
    type DesktopProjectMeta,
    type DesktopProjectSnapshot,
    type HostInfo,
    type LinkDevice,
    type DesktopProjectSummary
} from '@tesslo/platform-adapter';

import EditorView from './editor/EditorView.vue';
import {fingerprintProject, readTess, sb3ToTess} from '@tesslo/formats';

import LibraryView from './library/LibraryView.vue';
import ProjectPage from './library/ProjectPage.vue';
import PlayerView from './player/PlayerView.vue';
import {AssetCache, mimeOf} from './stage/assets.ts';

/** 当前打开的作品。 */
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

const embedded = (window as unknown as {__TESSLO_EMBED__?: EmbedPayload}).__TESSLO_EMBED__ ?? null;
// Tauri 壳里用项目库；浏览器里只跑内置示例
const host = isTauriHost() ? desktopProjects : null;
// 是否处于整屏播放器
const playing = ref(false);
// 自动保存定时器
let autosaveTimer: number | null = null;
// 设备面板
const devicesOpen = ref(false);
const devices = shallowRef<readonly LinkDevice[]>([]);
const deviceStatus = ref('');
const deviceConnectStatus = ref('');
// 历史版本
const historyOpen = ref(false);
const historyItems = shallowRef<readonly DesktopProjectSnapshot[]>([]);
// 关于弹层
const aboutOpen = ref(false);
const aboutInfo = ref<HostInfo | null>(null);
// 当前视图
const view = ref<'library' | 'project' | 'editor'>('editor');
// 详情页正在看的作品
const projectId = ref('');
// 作品库列表
const projects = ref<readonly DesktopProjectSummary[]>([]);
// 列表加载中
const loading = ref(false);
// 列表错误
const failure = ref('');
// 编辑器里的宿主错误（保存/读取）
const hostError = ref('');
// 保存提示
const savedLabel = ref('');
// 最近一次导出路径
const exportPath = ref('');
// 当前作品；null 表示还没打开
const current = shallowRef<OpenProject | null>(null);
// 切换作品时强制重建编辑器（释放播放器与音频上下文）
const editorKey = ref(0);
// 编辑器实例引用：自动保存时取舞台缩略图（与手动保存同一生成路径）
const editorView = ref<InstanceType<typeof EditorView> | null>(null);

/** 读取内置示例的 project.json。 */
const demoProject = async (): Promise<Record<string, unknown>> => {
    const response = await fetch(new URL('demo/project.json', document.baseURI));
    if (!response.ok) {
        throw new Error(`读取示例作品失败：${response.status}`);
    }
    return (await response.json()) as Record<string, unknown>;
};

/** 读取内置示例的素材字节。 */
const demoAsset = async (md5ext: string): Promise<ArrayBuffer> => {
    const response = await fetch(new URL(`demo/${md5ext}`, document.baseURI));
    if (!response.ok) {
        throw new Error(`读取示例素材失败：${response.status}`);
    }
    return await response.arrayBuffer();
};

/**
 * 从工程 JSON 里收集素材名（造型 + 声音）。
 *
 * @param project - `project.json`。
 * @returns 去重后的素材名。
 */
const assetNames = (project: Record<string, unknown>): string[] => {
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
};

/** 刷新作品库。 */
const refresh = async (): Promise<void> => {
    if (host === null) {
        return;
    }
    loading.value = true;
    failure.value = '';
    try {
        projects.value = await host.list();
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
        loading.value = false;
    }
};

/** 打开作品。 */
const open = async (id: string): Promise<void> => {
    if (host === null) {
        return;
    }
    hostError.value = '';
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
        savedLabel.value = '';
        exportPath.value = '';
        view.value = 'editor';
        editorKey.value += 1;
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 新建作品：复制内置示例的工程与素材。
 *
 * @param name - 项目名。
 * @param openAfter - 创建后是否直接打开（首次启动的示例留在列表页）。
 */
const create = async (name: string, openAfter = true): Promise<void> => {
    if (host === null) {
        return;
    }
    failure.value = '';
    try {
        const project = await demoProject();
        const summary = await host.create(name, project);
        for (const md5ext of assetNames(project)) {
            const bytes = await demoAsset(md5ext);
            await host.writeAsset(summary.id, md5ext, bytes);
        }
        await refresh();
        if (openAfter) {
            await open(summary.id);
        }
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 导入官方 .sb3：转成 Tesslo 工程并写入项目库。
 *
 * @param file - 用户选择的文件。
 */
const importSb3 = async (file: File): Promise<void> => {
    if (host === null) {
        return;
    }
    failure.value = '';
    try {
        const fallback = file.name.replace(/\.(?:sb3|tess)$/i, '') || '导入作品';
        const bytes = await file.arrayBuffer();
        const container = file.name.toLowerCase().endsWith('.tess')
            ? await readTess(bytes)
            : await sb3ToTess(bytes, fallback, crypto.randomUUID());
        // 内容指纹去重：已导过同一工程就直接打开，不再新建。
        const fingerprint = fingerprintProject(container.project);
        for (const project of projects.value) {
            try {
                const bundle = await host.read(project.id);
                if (fingerprintProject(bundle.project) === fingerprint) {
                    await open(project.id);
                    return;
                }
            } catch {
                // 单个工程读取失败不影响继续比对。
            }
        }
        const base = (container.meta.name || fallback).trim() || '导入作品';
        const used = new Set(projects.value.map(project => project.name));
        let name = base;
        let suffix = 2;
        while (used.has(name)) {
            name = `${base} (${suffix})`;
            suffix += 1;
        }
        const summary = await host.create(name, container.project as Record<string, unknown>);
        for (const [name, bytes] of container.assets) {
            const copy = bytes.buffer.slice(
                bytes.byteOffset,
                bytes.byteOffset + bytes.byteLength
            ) as ArrayBuffer;
            await host.writeAsset(summary.id, name, copy);
        }
        await refresh();
        await open(summary.id);
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 打开设备面板并通过宿主命令发现外设。 */
const openDevices = async (): Promise<void> => {
    devicesOpen.value = true;
    devices.value = [];
    deviceStatus.value = '发现中…';
    if (host === null) {
        deviceStatus.value = '当前环境没有宿主';
        return;
    }
    deviceConnectStatus.value = '';
    try {
        devices.value = await host.discoverLinkDevices();
        deviceStatus.value = `发现 ${devices.value.length} 个设备`;
    } catch (cause) {
        deviceStatus.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 连接设备。
 *
 * @param peripheralId - 外设 ID。
 */
const connectDevice = async (peripheralId: string): Promise<void> => {
    if (host === null) {
        return;
    }
    deviceConnectStatus.value = '连接中…';
    try {
        const services = await host.connectLinkDevice(peripheralId);
        deviceConnectStatus.value = `已连接：${Object.keys(services).length} 个服务`;
    } catch (cause) {
        deviceConnectStatus.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 关闭设备面板。 */
const closeDevices = (): void => {
    devicesOpen.value = false;
};

/** 格式化快照时间。 */
const formatTime = (iso: string): string => {
    const time = new Date(iso);
    return Number.isNaN(time.getTime())
        ? iso
        : time.toLocaleString('zh-CN', {hour12: false});
};

/** 打开历史版本。 */
const openHistory = async (): Promise<void> => {
    const project = current.value;
    if (host === null || project === null) {
        return;
    }
    hostError.value = '';
    try {
        historyItems.value = await host.snapshots(project.id);
        historyOpen.value = true;
    } catch (cause) {
        hostError.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 恢复一个历史版本。
 *
 * @param snapshot - 快照 ID。
 */
const restoreSnapshot = async (snapshot: string): Promise<void> => {
    const project = current.value;
    if (host === null || project === null) {
        return;
    }
    try {
        const restored = await host.readSnapshot(project.id, snapshot);
        current.value = {...project, projectJson: JSON.stringify(restored)};
        editorKey.value += 1;
        historyOpen.value = false;
        savedLabel.value = '已恢复历史版本';
    } catch (cause) {
        hostError.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 删除作品。 */
const remove = async (id: string): Promise<void> => {
    if (host === null) {
        return;
    }
    failure.value = '';
    try {
        await host.remove(id);
        if (current.value?.id === id) {
            current.value = null;
        }
        await refresh();
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 收藏 / 取消收藏。 */
const favorite = async (id: string, value: boolean): Promise<void> => {
    if (host === null) {
        return;
    }
    failure.value = '';
    try {
        await host.setFavorite(id, value);
        await refresh();
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 把编辑器新增的素材写进项目库（浏览器示例模式没有宿主，直接跳过）。
 *
 * @param md5ext - 素材名。
 * @param bytes - 字节。
 */
const writeAsset = async (md5ext: string, bytes: ArrayBuffer): Promise<void> => {
    const project = current.value;
    if (host === null || project === null || project.id === '') {
        return;
    }
    await host.writeAsset(project.id, md5ext, bytes);
};

/** 保存当前作品（编辑能力接入前保存的是原始工程）。 */
const save = async (thumbnail: string | null = null): Promise<void> => {
    const project = current.value;
    if (host === null || project === null) {
        return;
    }
    hostError.value = '';
    if (autosaveTimer !== null) {
        window.clearTimeout(autosaveTimer);
        autosaveTimer = null;
    }
    try {
        await host.save(
            project.id,
            JSON.parse(project.projectJson) as Record<string, unknown>,
            thumbnail
        );
        savedLabel.value = `已保存 ${new Date().toLocaleTimeString()}`;
    } catch (cause) {
        hostError.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 导出 .sb3 到沙箱（文件对话框接入前先把产物落到项目目录）。 */
const exportSb3 = async (): Promise<void> => {
    const project = current.value;
    if (host === null || project === null) {
        return;
    }
    hostError.value = '';
    try {
        const assets = new Map<string, Uint8Array>();
        for (const [name, bytes] of project.assets.entries()) {
            assets.set(name, new Uint8Array(bytes));
        }
        const bytes = await buildSb3({
            meta: project.meta,
            project: JSON.parse(project.projectJson),
            assets
        });
        exportPath.value = await host.exportSb3(project.id, bytes);
    } catch (cause) {
        hostError.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** ArrayBuffer → base64。 */
const toBase64 = (bytes: ArrayBuffer): string => {
    const view = new Uint8Array(bytes);
    const chunks: string[] = [];
    const size = 0x8000;
    for (let offset = 0; offset < view.length; offset += size) {
        chunks.push(String.fromCharCode(...view.subarray(offset, offset + size)));
    }
    return btoa(chunks.join(''));
};

/**
 * 导出独立 HTML 播放器。
 */
const exportHtml = async (): Promise<void> => {
    const project = current.value;
    if (project === null) {
        return;
    }
    hostError.value = '';
    try {
        const script = document.querySelector<HTMLScriptElement>('script[type="module"][src]');
        if (script === null || script.src === '') {
            throw new Error('导出需要构建版页面（开发服务器不支持）');
        }
        const scriptText = await (await fetch(script.src)).text();
        let css = '';
        for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
            css += await (await fetch(link.href)).text();
        }
        const wasm = await (await fetch(new URL('wasm/tesslo_core.wasm', document.baseURI))).arrayBuffer();
        const assets: Record<string, string> = {};
        for (const [name, bytes] of project.assets.entries()) {
            assets[name] = `data:${mimeOf(name)};base64,${toBase64(bytes)}`;
        }
        const payload = JSON.stringify({name: project.name, projectJson: project.projectJson, assets});
        const closeScript = '</' + 'script>';
        const escape = (text: string): string => text.split('</script').join('<\\/script');
        const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${project.name}</title>
<style>${css}</style>
</head>
<body>
<div id="app"></div>
<script>window.__TESSLO_EMBED__=${escape(payload)};window.__TESSLO_WASM_B64__="${toBase64(wasm)}";${closeScript}
<script type="module">${escape(scriptText)}${closeScript}
</body>
</html>`;
        if (host !== null) {
            exportPath.value = await host.exportHtml(project.id, html);
            savedLabel.value = '已导出 HTML';
        } else {
            const url = URL.createObjectURL(new Blob([html], {type: 'text/html'}));
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = `${project.name}.html`;
            anchor.click();
            URL.revokeObjectURL(url);
            exportPath.value = `${project.name}.html`;
        }
    } catch (cause) {
        hostError.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 编辑器改了工程 JSON：同步到当前作品（保存时写这份）。
 *
 * @param projectJson - 新的工程 JSON。
 */
/** 修改作品名称。 */
const renameProject = async (name: string): Promise<void> => {
    const project = current.value;
    if (project === null || name === '' || name === project.name) {
        return;
    }
    current.value = {...project, name};
    if (host === null) {
        return;
    }
    hostError.value = '';
    try {
        const summary = await host.rename(project.id, name);
        current.value = {...project, name: summary.name};
        await refresh();
    } catch (cause) {
        hostError.value = cause instanceof Error ? cause.message : String(cause);
    }
};

const updateProject = (projectJson: string): void => {
    const project = current.value;
    if (project === null) {
        return;
    }
    current.value = {...project, projectJson};
    if (host === null || !project.canSave) {
        return;
    }
    if (autosaveTimer !== null) {
        window.clearTimeout(autosaveTimer);
    }
    autosaveTimer = window.setTimeout(async () => {
        autosaveTimer = null;
        const active = current.value;
        if (host === null || active === null || active.id !== project.id || !active.canSave) {
            return;
        }
        try {
            // 自动保存与手动保存一样带舞台缩略图，作品卡的封面才跟得上编辑内容
            await host.save(
                active.id,
                JSON.parse(active.projectJson) as Record<string, unknown>,
                editorView.value?.thumbnail() ?? null
            );
            savedLabel.value = `已自动保存 ${new Date().toLocaleTimeString()}`;
        } catch (cause) {
            hostError.value = cause instanceof Error ? cause.message : String(cause);
        }
    }, 1500);
};

/** 回到作品库（我的作品）。 */
const toLibrary = (): void => {
    view.value = 'library';
    void refresh();
};

/**
 * 进入作品详情页。
 *
 * @param id - 项目 ID。
 */
const openProjectDetail = (id: string): void => {
    projectId.value = id;
    view.value = 'project';
};

/**
 * 从详情页整屏播放：载入工程但不切换视图，退出全屏仍回到详情页。
 *
 * @param id - 项目 ID。
 */
const playFromDetail = async (id: string): Promise<void> => {
    if (host === null) {
        return;
    }
    failure.value = '';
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
        playing.value = true;
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/**
 * 复制作品（卡片菜单；宿主会把副本登记为源作品的改编）。
 *
 * @param id - 项目 ID。
 */
const duplicate = async (id: string): Promise<void> => {
    if (host === null) {
        return;
    }
    failure.value = '';
    try {
        const source = projects.value.find(project => project.id === id);
        await host.duplicate(id, `${source?.name ?? '作品'} 副本`);
        await refresh();
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
};

/** 新建作品默认名：按时间生成（触摸端打字不便）。 */
const defaultProjectName = (): string =>
    `未命名作品 ${new Date().toLocaleString('zh-CN', {hour12: false})}`;

/** 工具行 / 顶栏"创建"：直接新建并打开。 */
const createDefault = async (): Promise<void> => {
    await create(defaultProjectName());
};

/** 打开关于弹层（应用名 / 版本 / 宿主信息）。 */
const openAbout = async (): Promise<void> => {
    aboutOpen.value = true;
    aboutInfo.value = null;
    if (host === null) {
        return;
    }
    try {
        aboutInfo.value = await hostInfo();
    } catch {
        // 宿主信息读不到时弹层只显示应用名。
    }
};

onMounted(async () => {
    if (embedded !== null) {
        const assets = new AssetCache(async name => {
            const url = embedded.assets[name];
            if (url === undefined) {
                throw new Error(`导入包缺少素材：${name}`);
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
        playing.value = true;
        return;
    }
    if (host === null) {
        try {
            const project = await demoProject();
            current.value = {
                id: '',
                name: '示例作品',
                projectJson: JSON.stringify(project),
                meta: {
                    formatVersion: 1,
                    projectId: 'demo',
                    name: '示例作品',
                    createdAt: '',
                    updatedAt: ''
                },
                assets: new AssetCache(demoAsset),
                canSave: false
            };
            view.value = 'editor';
            editorKey.value += 1;
        } catch (cause) {
            failure.value = cause instanceof Error ? cause.message : String(cause);
        }
        return;
    }
    view.value = 'library';
    await refresh();
    // 首次启动放一个可直接打开的示例作品（空库才创建，不覆盖用户数据）。
    if (projects.value.length === 0) {
        await create('示例作品', false);
    }
});
</script>

<template>
    <PlayerView
        v-if="playing && current !== null"
        :name="current.name"
        :standalone="embedded !== null"
        :project-json="current.projectJson"
        :assets="current.assets"
        @close="playing = false"
    />
    <LibraryView
        v-if="view === 'library' && host !== null"
        :items="projects"
        :loading="loading"
        :failure="failure"
        @create="createDefault"
        @import="importSb3"
        @detail="openProjectDetail"
        @duplicate="duplicate"
        @remove="remove"
        @favorite="favorite"
        @home="refresh"
        @about="openAbout"
    />
    <ProjectPage
        v-else-if="view === 'project' && host !== null && projectId !== ''"
        :key="projectId"
        :project-id="projectId"
        :host="host"
        :projects="projects"
        @edit="open(projectId)"
        @play="playFromDetail(projectId)"
        @home="toLibrary"
        @about="openAbout"
        @refresh="refresh"
    />
    <EditorView
        v-else-if="current !== null && !playing"
        ref="editorView"
        :key="editorKey"
        :name="current.name"
        :project-json="current.projectJson"
        :assets="current.assets"
        :paused="playing"
        :can-save="current.canSave"
        :saved-label="savedLabel"
        :export-path="exportPath"
        :host-error="hostError"
        :write-asset="writeAsset"
        @save="save"
        @play="playing = true"
        @export-html="exportHtml"
        @history="openHistory"
        @devices="openDevices"
        @export="exportSb3"
        @update="updateProject"
        @rename="renameProject"
        @back="toLibrary"
    />
    <main
        v-else
        class="shell"
    >
        <p class="sidebar__error">
            {{ failure }}
        </p>
    </main>
    <div
        v-if="devicesOpen"
        class="history-modal"
        role="dialog"
        aria-modal="true"
        aria-label="设备"
    >
        <div class="history-modal__panel">
            <header class="history-modal__head">
                <h2>设备</h2>
                <button
                    type="button"
                    class="history-modal__close"
                    aria-label="关闭"
                    @click="closeDevices"
                >
                    ✕
                </button>
            </header>
            <p class="history-modal__hint">
                {{ deviceStatus }}
                <span v-if="deviceConnectStatus"> · {{ deviceConnectStatus }}</span>
            </p>
            <ul class="history-modal__list">
                <li
                    v-for="device in devices"
                    :key="device.peripheralId"
                >
                    <span class="history-modal__item">
                        <span>{{ device.name }}</span>
                        <span>{{ device.rssi ?? '—' }} dBm</span>
                        <button
                            type="button"
                            class="history-modal__restore"
                            @click="connectDevice(device.peripheralId)"
                        >
                            连接
                        </button>
                    </span>
                </li>
            </ul>
        </div>
    </div>
    <div
        v-if="aboutOpen"
        class="history-modal"
        role="dialog"
        aria-modal="true"
        aria-label="关于 Tesslo"
    >
        <div class="history-modal__panel">
            <header class="history-modal__head">
                <h2>关于 Tesslo</h2>
                <button
                    type="button"
                    class="history-modal__close"
                    aria-label="关闭"
                    @click="aboutOpen = false"
                >
                    ✕
                </button>
            </header>
            <p class="history-modal__hint">
                Tesslo 是一个兼容 Scratch 3 的积木编辑器（HarmonyOS 版）。
            </p>
            <p
                v-if="aboutInfo !== null"
                class="history-modal__hint"
            >
                宿主：{{ aboutInfo.name }} · 版本 {{ aboutInfo.version }} · 壳协议
                {{ aboutInfo.protocol }}
            </p>
            <p class="history-modal__hint">
                Powered by Scratch。本应用与 Scratch 项目无隶属关系。
            </p>
        </div>
    </div>
    <div
        v-if="historyOpen"
        class="history-modal"
        role="dialog"
        aria-modal="true"
        aria-label="历史版本"
    >
        <div class="history-modal__panel">
            <header class="history-modal__head">
                <h2>历史版本</h2>
                <button
                    type="button"
                    class="history-modal__close"
                    aria-label="关闭"
                    @click="historyOpen = false"
                >
                    ✕
                </button>
            </header>
            <p
                v-if="historyItems.length === 0"
                class="history-modal__hint"
            >
                还没有历史版本（每次保存会留一份快照）。
            </p>
            <ul class="history-modal__list">
                <li
                    v-for="item in historyItems"
                    :key="item.id"
                >
                    <button
                        type="button"
                        class="history-modal__item"
                        @click="restoreSnapshot(item.id)"
                    >
                        <span>{{ formatTime(item.updatedAt) }}</span>
                        <span class="history-modal__restore">恢复</span>
                    </button>
                </li>
            </ul>
        </div>
    </div>
</template>
