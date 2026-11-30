<script setup lang="ts">
import {onMounted, ref, shallowRef} from 'vue';

import {buildSb3} from '@tesslo/formats';
import {
    desktopProjects,
    isTauriHost,
    type DesktopProjectMeta,
    type DesktopProjectSummary
} from '@tesslo/platform-adapter';

import EditorView from './editor/EditorView.vue';
import {fingerprintProject, sb3ToTess} from '@tesslo/formats';

import LibraryView from './library/LibraryView.vue';
import PlayerView from './player/PlayerView.vue';
import {AssetCache} from './stage/assets.ts';

/** 当前打开的作品。 */
interface OpenProject {
    readonly id: string;
    readonly name: string;
    readonly projectJson: string;
    readonly meta: DesktopProjectMeta;
    readonly assets: AssetCache;
    readonly canSave: boolean;
}

// Tauri 壳里用项目库；浏览器里只跑内置示例
const host = isTauriHost() ? desktopProjects : null;
// 是否处于整屏播放器
const playing = ref(false);
// 当前视图
const view = ref<'library' | 'editor'>('editor');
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
// 作品库根（诊断展示）
const storagePath = ref('');
// 当前作品；null 表示还没打开
const current = shallowRef<OpenProject | null>(null);
// 切换作品时强制重建编辑器（释放播放器与音频上下文）
const editorKey = ref(0);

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
        storagePath.value = await host.storageRoot();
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
        const fallback = file.name.replace(/\.sb3$/i, '') || '导入作品';
        const container = await sb3ToTess(
            await file.arrayBuffer(),
            fallback,
            crypto.randomUUID()
        );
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

/**
 * 从作品库直接播放。
 *
 * @param id - 项目 ID。
 */
const playProject = async (id: string): Promise<void> => {
    await open(id);
    playing.value = true;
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

/**
 * 编辑器改了工程 JSON：同步到当前作品（保存时写这份）。
 *
 * @param projectJson - 新的工程 JSON。
 */
const updateProject = (projectJson: string): void => {
    const project = current.value;
    if (project === null) {
        return;
    }
    current.value = {...project, projectJson};
};

/** 回到作品库。 */
const toLibrary = (): void => {
    view.value = 'library';
    void refresh();
};

/** 从作品库回到当前作品。 */
const backToEditor = (): void => {
    if (current.value !== null) {
        view.value = 'editor';
    }
};

onMounted(async () => {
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
        :project-json="current.projectJson"
        :assets="current.assets"
        @close="playing = false"
    />
    <LibraryView
        v-if="view === 'library' && host !== null"
        :items="projects"
        :loading="loading"
        :failure="failure"
        :can-back="current !== null"
        :storage-path="storagePath"
        @create="create"
        @import="importSb3"
        @play="playProject"
        @open="open"
        @remove="remove"
        @favorite="favorite"
        @back="backToEditor"
    />
    <EditorView
        v-else-if="current !== null"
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
        @export="exportSb3"
        @update="updateProject"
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
</template>
