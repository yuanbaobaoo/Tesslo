// 测试用假 Tauri 宿主：把宿主 command 实现成内存版，供浏览器态（dev:ui +
// CDP）截图与视觉回归注入。
//
// 仅测试与截图用，不代表真机行为：项目库只存在页面内存里，刷新/关闭标签页
// 即丢；导出只返回假路径；素材写入不落盘；BLE 返回固定假设备。
//
// 用法：
//   import {
//       MOCK_TAURI_HOST_SOURCE,
//       installMockTauriHost
//   } from '../support/mock-tauri-host.mjs';
//   await installMockTauriHost(page); // page 需实现 send(method, params)
//   await page.send('Page.navigate', {url: 'http://localhost:5173/'});
//
// 页面里还会挂 `window.__TESSLO_MOCK__`，供脚本清空/检查内存库：
//   __TESSLO_MOCK__.clear() / reset() / count() / projectIds() / commands
//   __TESSLO_MOCK__.calls()  // 命令调用记录（下载 / 导入 / 导出断言用）
// 截图/冒烟测试钩子（作品库 M6-A 语义）：
//   __TESSLO_MOCK__.setMissing(id, on)   // 把某作品置为 missing（卡片置灰 + 重新关联文案）
//   __TESSLO_MOCK__.setPickDir(path)     // 指定目录选择器（pick_dir 命令）返回的目录
//   __TESSLO_MOCK__.setPickDirCancelled()// 让下一次 pick_dir 返回 E_CANCELLED（用户取消）
// 分块导出（M7-2b）：
//   __TESSLO_MOCK__.setExportFailure('begin'|'chunk'|'commit')  // 下一次该阶段抛错（一次有效）
//   __TESSLO_MOCK__.exportSessions()     // 进行中的导出会话（句柄 / 累计字节 / 块数）
//   __TESSLO_MOCK__.lastExport()         // 最近一次提交的导出（文件名 / 拼接字节 / 块数）
// 保存失败（M7-Web 告警条冒烟）：
//   __TESSLO_MOCK__.setSaveFailure()     // 下一次 project_save 抛 [E_IO]（一次有效）
// Git 识别与外部改动（N1-A 冒烟）：
//   __TESSLO_MOCK__.setGitInfo({isRepo: true, branch: 'main'})  // 所有作品的 Git 识别结果
//   __TESSLO_MOCK__.setGitInfo(id, info | null)                // 单个作品覆盖
//   __TESSLO_MOCK__.setExternalChange(id?)                     // 把磁盘指纹改成与基线不同
//   __TESSLO_MOCK__.setConflict(id, on = true)                 // project_read 抛 [E_CONFLICT_MARKERS]
//   __TESSLO_MOCK__.setProjectContent(id, project)             // 模拟磁盘上的工程内容（重载断言用）
//   __TESSLO_MOCK__.lastSave()                                 // 最近一次 project_save（{id, project}）
//   __TESSLO_MOCK__.projectJson(id)                            // 内存里的当前工程（断言用）
// 版本面板（N1-B 冒烟）：
//   __TESSLO_MOCK__.setGitAvailable(available, version?)       // git --version 探活结果
//   __TESSLO_MOCK__.setGitStatus(status)                       // 分支 / ahead-behind / 变更文件
//   __TESSLO_MOCK__.setGitLog(entries)                         // 最近提交（数组）
//   __TESSLO_MOCK__.setGitBranches(branches)                   // 本地分支
//   __TESSLO_MOCK__.setGitDiffStat(entries)                    // numstat
//   __TESSLO_MOCK__.setGitDiffProject(payload)                 // HEAD / 工作区 project.json 文本
//   __TESSLO_MOCK__.setGitCommitResult(result | null)          // 强制 commit 返回（一次有效）
//   __TESSLO_MOCK__.setGitActionResult(command, result | null) // 强制 pull / push / checkout 返回
//   __TESSLO_MOCK__.setGitThrow(command, message | null)       // 让下一次写命令直接抛错（一次有效）
//   __TESSLO_MOCK__.setGitDelay(ms)                            // 写命令人为延迟（观察 busy 态）
//   __TESSLO_MOCK__.lastGitAction()                            // 最近一次写操作（command + message/branch）
// 积木级合并（N1-C 冒烟）：
//   __TESSLO_MOCK__.setMergeStages(stages | null)              // 冲突三阶段 / 合并中状态
//   __TESSLO_MOCK__.setMergeResult(result | null)              // 强制 project_git_merge 返回（一次有效）
//   __TESSLO_MOCK__.setMergeResolveResult(result | null)       // 强制裁决返回；可带 project 直接改写内存工程
//   __TESSLO_MOCK__.setMergeAbortResult(result | null)         // 强制放弃合并返回（一次有效）
// 系统对话框与目录入口（HOST-PICK 冒烟）：
//   __TESSLO_MOCK__.setSaveFilePath(path)      // 指定保存框（save_file 命令）返回的目标路径
//   __TESSLO_MOCK__.setSaveFileCancelled()     // 让下一次 save_file 返回 E_CANCELLED（用户取消）
//   __TESSLO_MOCK__.setSaveFileUnsupported()   // 让下一次 save_file 返回 E_UNSUPPORTED（模拟鸿蒙壳，触发导出回退）
//   __TESSLO_MOCK__.setSaveFileDelay(ms)       // 保存框人为延迟（观察「等待保存框」busy 文案）
//   __TESSLO_MOCK__.setRegisterExisting(result)// 指定 project_register_existing 的返回或错误（一次有效错误用 {error}；null 恢复默认登记）
//   __TESSLO_MOCK__.lastExternalUrl()          // 最近一次 open_external 打开的链接
//   __TESSLO_MOCK__.setOpenExternalUnsupported()// 让下一次 open_external 返回 E_UNSUPPORTED（外链降级冒烟）
//   __TESSLO_MOCK__.lastExport()               // 含 targetPath（系统保存框选定的落盘位置）
// 宿主偏好（PREFS 冒烟）：
//   __TESSLO_MOCK__.setPrefs(prefs | null)     // 预置宿主 prefs.json（null 清空）
//   __TESSLO_MOCK__.prefs()                    // 当前宿主偏好映射（prefs_write 后的全量）
//   __TESSLO_MOCK__.lastPrefsWrite()           // 最近一次 prefs_write 收到的全量映射
// 蓝牙设备（设备面板冒烟）：
//   __TESSLO_MOCK__.setLinkDevices(devices)    // 扫描结果（数组，null 恢复默认假设备）
//   __TESSLO_MOCK__.setLinkError(code | null)  // 让 link_discover / link_connect 抛 [CODE]（null 恢复）
// 设备权限（麦克风授权冒烟）：
//   __TESSLO_MOCK__.setPermissionOutcome(result | null) // 强制 device_permission_request 的返回（一次有效）
//   __TESSLO_MOCK__.setPermissionError(code | null)     // 让下一次 device_permission_request 抛 [CODE]（一次有效）

/**
 * Mock 覆盖的宿主 command（与 apps/ui/src/platform/desktop.ts 的调用一一对应）。
 */
export const MOCK_TAURI_HOST_COMMANDS = Object.freeze([
    'host_info',
    'prefs_read',
    'prefs_write',
    'storage_root',
    'project_list',
    'project_create',
    'project_relink',
    'project_read',
    'project_save',
    'project_asset',
    'project_write_asset',
    'project_assets',
    'project_rename',
    'project_duplicate',
    'project_delete',
    'project_set_favorite',
    'project_set_liked',
    'project_record_view',
    'project_meta',
    'project_git_info',
    'project_git_mark',
    'project_git_mark_state',
    'project_file_stat',
    'project_location',
    'project_git_available',
    'project_git_status',
    'project_git_log',
    'project_git_diff_stat',
    'project_git_diff_project',
    'project_git_branches',
    'project_git_add_commit',
    'project_git_checkout',
    'project_git_pull',
    'project_git_push',
    'project_git_merge',
    'project_git_conflict_stages',
    'project_git_merge_resolve',
    'project_git_merge_abort',
    'project_save_download',
    'project_export_begin',
    'project_export_chunk',
    'project_export_commit',
    'project_export_discard',
    'pick_dir',
    'save_file',
    'open_external',
    'project_register_existing',
    'link_discover',
    'link_connect',
    'device_permission_request'
]);

/**
 * 注入到页面的启动函数；`Function.prototype.toString()` 后作为新文档脚本执行。 因此函数体必须自包含，不能引用模块作用域里的任何变量。
 */
function mockTauriHostBootstrap() {
    // 仅测试与截图用，不代表真机行为。
    const THUMBNAIL =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PzWvWQAAAABJRU5ErkJggg==';
    // 分块导出的单块字节上限（与 Rust EXPORT_CHUNK_BYTES 同值）
    const EXPORT_CHUNK_BYTES = 3 * 1024 * 1024;

    const store = {
        projects: new Map(),
        counter: 0,
        calls: [],
        // 测试钩子状态：强制 missing 的作品 ID 集合与目录选择器的返回值。
        missingIds: new Set(),
        pickDir: null,
        pickDirCancelled: false,
        // 进行中的分块导出会话（句柄 → {chunks, total}）
        exports: new Map(),
        // 导出失败钩子：下一次该阶段的导出命令抛错（'begin' | 'chunk' | 'commit'）
        exportFailure: null,
        // 保存失败钩子：下一次 project_save 抛错（一次有效，告警条冒烟用）
        saveFailure: false,
        // 最近一次提交的导出（{fileName, bytes, chunkCount}），断言用
        lastExport: null,
        // Git 识别：默认结果 + 单个作品覆盖
        gitDefault: null,
        gitInfos: new Map(),
        // 「由 Git 管理」标记失败钩子与仓库根（冒烟用）
        gitMarkNotFound: false,
        gitManagedRoot: '/mock/repo',
        // 最近一次标记操作（{id, enabled}）
        gitLastMark: null,
        // project_read 抛冲突标记的作品 ID
        conflictIds: new Set(),
        // 磁盘指纹的单调时钟（只用于制造差异，不模拟真实时间）
        clock: 0,
        // 最近一次 project_save（{id, project}），冒烟断言用
        lastSave: null,
        // Git 探活：默认可用（版本面板冒烟显式覆盖）
        gitAvailable: true,
        gitVersion: '2.43.0 (mock)',
        // 版本面板四块数据（冒烟脚本用钩子覆盖）
        gitStatus: {
            branch: 'main',
            ahead: 1,
            behind: 0,
            entries: [
                {xy: ' M', path: 'project.json'},
                {xy: '??', path: 'notes.txt'}
            ]
        },
        gitLog: [],
        gitBranches: [{name: 'main', current: true}],
        gitDiffStat: [{additions: 5, deletions: 1, path: 'project.json'}],
        gitDiffProject: {head: null, work: null, diff: '', truncated: false},
        // 写操作的强制结果（一次有效）
        gitCommitResult: null,
        gitActionResults: {},
        // 一次性抛错钩子：{command, message}
        gitThrow: null,
        // 写操作的人为延迟（毫秒；冒烟断言 busy 态用）
        gitDelayMs: 0,
        // 最近一次写操作（{command, message?, branch?, choices?}）
        gitLastAction: null,
        // 合并状态：默认无合并；钩子切换成冲突 / 合并中
        mergeStages: {merging: false, conflicts: [], base: null, ours: null, theirs: null},
        // 合并类命令的强制返回（一次有效）
        mergeResult: null,
        mergeResolveResult: null,
        mergeAbortResult: null,
        // 保存框（save_file）的返回值 / 取消 / 延迟钩子（HOST-PICK 冒烟）
        saveFilePath: null,
        saveFileCancelled: false,
        // 设备不支持保存框钩子（模拟鸿蒙壳；一次有效）
        saveFileUnsupported: false,
        saveFileDelayMs: 0,
        // project_register_existing 的强制结果（null = 默认登记为 external 新作品）
        registerExisting: null,
        // 最近一次 open_external 打开的链接（断言外链接管用）
        lastExternalUrl: null,
        // 设备不支持系统打开器钩子（模拟鸿蒙壳；一次有效）
        openExternalUnsupported: false,
        // 蓝牙扫描结果（null = 默认假设备）与 link_* 的强制错误码
        linkDevices: null,
        linkError: null,
        // 设备权限申请的强制结果与强制错误码（一次有效）
        permissionOutcome: null,
        permissionError: null,
        // 宿主偏好（prefs.json 的内存替身；prefs_write 全量覆盖）
        prefs: {},
        // 最近一次 prefs_write 收到的全量映射（冒烟断言用）
        lastPrefsWrite: null
    };

    /**
     * 当前时间（ISO 文本）。
     */
    function nowIso() {
        return new Date().toISOString();
    }

    /**
     * 深拷贝 JSON，避免调用方后续修改污染内存库。
     *
     * @param {unknown} value - 任意可 JSON 化的值。
     * @returns {unknown} 拷贝。
     */
    function cloneJson(value) {
        return JSON.parse(JSON.stringify(value));
    }

    /**
     * 造一份磁盘指纹（mtime 用单调时钟制造可比较的差异）。
     *
     * @param {Record<string, unknown>} project - 工程 JSON（决定 project.json 大小）。
     * @returns {{project: {mtimeMs: number; size: number}; meta: {mtimeMs: number; size: number}}}
     *   指纹。
     */
    function makeStat(project) {
        return {
            project: {mtimeMs: ++store.clock, size: JSON.stringify(project ?? {}).length},
            meta: {mtimeMs: ++store.clock, size: 1}
        };
    }

    /**
     * 新建项目元数据。
     *
     * @param {string} id - 项目 ID。
     * @param {string} name - 项目名。
     * @returns {Record<string, unknown>} 元数据。
     */
    function metaOf(id, name) {
        return {
            formatVersion: 1,
            projectId: id,
            name,
            createdAt: nowIso(),
            updatedAt: nowIso(),
            thumbnail: THUMBNAIL,
            instructions: '用方向键移动角色。',
            liked: false,
            views: 0,
            remixOf: null,
            remixCount: 0
        };
    }

    /**
     * 项目库列表项。
     *
     * @param {{
     *     meta: Record<string, unknown>;
     *     project: Record<string, unknown>;
     *     location?: string;
     *     dir?: string | null;
     *     forcedMissing?: boolean;
     * }} record
     *   - 内存记录。
     * @returns {Record<string, unknown>} 摘要。
     */
    function summaryOf(record) {
        const targets = Array.isArray(record.project.targets) ? record.project.targets : [];
        return {
            id: record.meta.projectId,
            name: record.meta.name,
            updatedAt: record.meta.updatedAt,
            location: record.location === 'external' ? 'external' : 'sandbox',
            missing: store.missingIds.has(record.meta.projectId),
            favorite: record.meta.favorite === true,
            thumbnail: record.meta.thumbnail ?? null,
            spriteCount: targets.filter(target => target.isStage !== true).length
        };
    }

    /**
     * 取内存项目；缺失时按真实宿主的方式报错。
     *
     * @param {string} id - 项目 ID。
     * @returns {{
     *     meta: Record<string, unknown>;
     *     project: Record<string, unknown>;
     *     assets: Record<string, Uint8Array>;
     * }} 记录。
     */
    function requireProject(id) {
        const record = store.projects.get(id);
        if (record === undefined) {
            throw new Error(`mock: project not found ${id}`);
        }
        return record;
    }

    /**
     * 取进行中的导出会话；句柄不存在按真实宿主报 E_INVALID。
     *
     * @param {string} handle - 导出句柄。
     * @returns {{chunks: Uint8Array[]; total: number}} 会话。
     */
    function requireExportSession(handle) {
        const session = store.exports.get(handle);
        if (session === undefined) {
            throw new Error(`[E_INVALID] 导出会话不存在或已结束：${handle}`);
        }
        return session;
    }

    /**
     * Mock 内的导出文件名净化（同 project_save_download 的口径，回退 tesslo.sb3）。
     *
     * @param {string} name - 建议文件名。
     * @returns {string} 安全文件名。
     */
    function sanitizeMockExportFileName(name) {
        const safe = String(name ?? '')
            .replace(/[\\/:*?"<>|]/g, '_')
            .trim();
        return safe.length > 0 ? safe : 'tesslo.sb3';
    }

    /**
     * 拼接分块字节（提交后留作脚本断言用）。
     *
     * @param {Uint8Array[]} chunks - 顺序分块。
     * @returns {Uint8Array} 拼接结果。
     */
    function concatBytes(chunks) {
        const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
        const out = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
            out.set(chunk, offset);
            offset += chunk.byteLength;
        }
        return out;
    }

    /**
     * 构造一条 mock 提交记录（哈希固定，日期取当前）。
     *
     * @param {string} subject - 提交标题。
     * @returns {{hash: string; shortHash: string; date: string; author: string; subject: string}}
     *   提交。
     */
    function mockCommit(subject) {
        return {
            hash: '0123456789abcdef0123456789abcdef01234567',
            shortHash: '0123456',
            date: new Date().toISOString().slice(0, 10),
            author: 'Mock',
            subject
        };
    }

    /**
     * Git 不可用时按真宿主语义拒绝版本命令。
     */
    function requireGit() {
        if (!store.gitAvailable) {
            throw new Error('[E_GIT_MISSING] mock: git unavailable');
        }
    }

    const handlers = {
        host_info: () => ({name: 'Tesslo-dev-mock', version: '0.1.0', protocol: 3}),
        // 宿主偏好：空映射按「没有偏好文件」返回 null（与真宿主同形）。
        prefs_read: () => (Object.keys(store.prefs).length === 0 ? null : cloneJson(store.prefs)),
        prefs_write: ({prefs}) => {
            const next = prefs === null || typeof prefs !== 'object' ? {} : cloneJson(prefs);
            store.prefs = next;
            store.lastPrefsWrite = cloneJson(next);
            store.calls.push({command: 'prefs_write', prefs: cloneJson(next)});
            return null;
        },
        storage_root: () => '/mock/storage',
        project_list: () => [...store.projects.values()].map(summaryOf),
        project_create: ({name, project, options}) => {
            const id = `p${++store.counter}`;
            const customDir =
                options && typeof options.customDir === 'string' && options.customDir.length > 0
                    ? options.customDir
                    : null;
            const record = {
                meta: metaOf(id, name === undefined || name === null ? '我的作品' : name),
                project: cloneJson(project === undefined ? {} : project),
                assets: {},
                // 自定义目录作品：登记 external + 目录路径（与真宿主注册表同形）。
                location: customDir === null ? 'sandbox' : 'external',
                dir: customDir,
                // 「由 Git 管理」标记（真宿主存注册表）。
                gitManaged: false,
                // 磁盘指纹：外部改动检测的基线（真宿主取文件 mtime/size）。
                stat: makeStat(project === undefined ? {} : project)
            };
            store.projects.set(id, record);
            // 记录新建调用：导入去重冒烟断言「第二次导入不再 project_create」。
            store.calls.push({command: 'project_create', id});
            return summaryOf(record);
        },
        project_relink: ({id, dir}) => {
            const record = requireProject(id);
            // 冒烟注入哨兵目录：按真宿主同码语义报错（错误弹窗截图用）。
            if (dir === '__MISSING_DIR__') {
                throw new Error('[E_DIR_MISSING] 所选目录里没有可认领的作品：__MISSING_DIR__');
            }
            if (dir === '__DIR_IN_USE__') {
                throw new Error('[E_DIR_IN_USE] 这个文件夹已被作品「邻居作品」使用');
            }
            if (dir === '__PROJECT_MISMATCH__') {
                throw new Error(
                    '[E_PROJECT_MISMATCH] 所选文件夹属于另一个作品，请改用「打开文件夹」把它加入作品库'
                );
            }
            if (typeof dir !== 'string' || dir.length === 0) {
                throw new Error('[E_DIR_MISSING] 所选目录里没有可认领的作品');
            }
            record.location = 'external';
            record.dir = dir;
            // 身份不变：meta（projectId/createdAt）不动，只换目录。
            store.missingIds.delete(id);
            return summaryOf(record);
        },
        pick_dir: () => {
            if (store.pickDirCancelled || typeof store.pickDir !== 'string') {
                store.pickDirCancelled = false;
                throw new Error('[E_CANCELLED] picker cancelled');
            }
            store.pickDirCancelled = false;
            return store.pickDir;
        },
        // 保存框：钩子指定路径或取消；默认按建议名返回 mock 导出目录路径。
        // saveFileDelayMs > 0 时挂起指定毫秒（冒烟观察「等待保存框」busy 文案）。
        save_file: async ({defaultName}) => {
            if (store.saveFileDelayMs > 0) {
                await new Promise(resolve => setTimeout(resolve, store.saveFileDelayMs));
            }
            if (store.saveFileUnsupported) {
                store.saveFileUnsupported = false;
                throw new Error('[E_UNSUPPORTED] 当前平台不支持保存对话框');
            }
            if (store.saveFileCancelled) {
                store.saveFileCancelled = false;
                throw new Error('[E_CANCELLED] save dialog cancelled');
            }
            const safe = sanitizeMockExportFileName(defaultName);
            return store.saveFilePath ?? `/mock/exports/${safe}`;
        },
        // 外链接管：记录链接供冒烟断言（不真的打开）。
        open_external: ({url}) => {
            if (store.openExternalUnsupported) {
                store.openExternalUnsupported = false;
                throw new Error('[E_UNSUPPORTED] 当前平台不支持系统外链');
            }
            store.lastExternalUrl = String(url ?? '');
            store.calls.push({command: 'open_external', url: store.lastExternalUrl});
            return null;
        },
        // 打开已有目录：钩子强制结果或错误；默认登记为 external 新作品
        //（作品名取目录末段，冒烟「打开文件夹 → 直接打开」用）。
        project_register_existing: ({dir}) => {
            if (store.registerExisting !== null) {
                const forced = store.registerExisting;
                if (typeof forced.error === 'string') {
                    store.registerExisting = null;
                    throw new Error(forced.error);
                }
                store.registerExisting = null;
                return cloneJson(forced);
            }
            const id = `p${++store.counter}`;
            const name =
                String(dir ?? '')
                    .replace(/\/+$/u, '')
                    .split('/')
                    .pop() || '我的作品';
            const record = {
                meta: metaOf(id, name),
                project: {targets: [], monitors: [], extensions: []},
                assets: {},
                location: 'external',
                dir: String(dir ?? ''),
                gitManaged: false,
                stat: makeStat({})
            };
            store.projects.set(id, record);
            return {outcome: 'registered', summary: summaryOf(record), sameDir: true};
        },
        project_read: ({id}) => {
            const record = requireProject(id);
            // 冲突标记钩子：按真宿主语义报 E_CONFLICT_MARKERS（打开失败）。
            if (store.conflictIds.has(id)) {
                throw new Error('[E_CONFLICT_MARKERS] mock: project.json 含未解决的 Git 冲突标记');
            }
            // 记录读取调用，冒烟断言「重新加载走了打开流程」。
            store.calls.push({command: 'project_read', id});
            return {meta: record.meta, project: record.project};
        },
        project_save: ({id, project, thumbnail}) => {
            const record = requireProject(id);
            record.project = cloneJson(project);
            record.meta.thumbnail = thumbnail ?? record.meta.thumbnail;
            record.meta.updatedAt = nowIso();
            // 保存后磁盘指纹前进：与真宿主落盘后的 mtime/size 同义。
            record.stat = makeStat(record.project);
            store.lastSave = {id, project: cloneJson(project)};
            // 记录保存调用：导出前先保存的冒烟断言「project_save 在导出命令之前」。
            store.calls.push({command: 'project_save', id});
            return summaryOf(record);
        },
        project_asset: ({id, md5ext}) => {
            const record = requireProject(id);
            const bytes = record.assets[md5ext];
            if (bytes === undefined) {
                throw new Error(`mock: asset missing ${md5ext}`);
            }
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        },
        project_write_asset: ({id, md5ext, bytesBase64}) => {
            const record = requireProject(id);
            record.assets[md5ext] = Uint8Array.from(atob(bytesBase64), char => char.charCodeAt(0));
        },
        project_assets: ({id}) => Object.keys(requireProject(id).assets),
        project_rename: ({id, name}) => {
            const record = requireProject(id);
            record.meta.name = name;
            record.meta.updatedAt = nowIso();
            return summaryOf(record);
        },
        project_duplicate: ({id, name}) => {
            const source = requireProject(id);
            source.meta.remixCount = (source.meta.remixCount ?? 0) + 1;
            const newId = `p${++store.counter}`;
            const meta = metaOf(newId, name);
            meta.remixOf = id;
            const record = {
                meta,
                project: cloneJson(source.project),
                assets: {...source.assets},
                gitManaged: false,
                stat: makeStat(source.project)
            };
            store.projects.set(newId, record);
            return summaryOf(record);
        },
        project_delete: ({id, deleteDir}) => {
            const record = requireProject(id);
            // 记录 deleteDir 供冒烟脚本断言（真宿主的目录分流在文件系统，mock 无）。
            store.calls.push({
                command: 'project_delete',
                id,
                location: record.location === 'external' ? 'external' : 'sandbox',
                deleteDir: deleteDir === true
            });
            store.projects.delete(id);
            store.missingIds.delete(id);
        },
        project_set_favorite: ({id, favorite}) => {
            const record = requireProject(id);
            record.meta.favorite = favorite;
            return summaryOf(record);
        },
        project_set_liked: ({id, liked}) => {
            const record = requireProject(id);
            record.meta.liked = liked;
            return record.meta;
        },
        project_record_view: ({id}) => {
            const record = requireProject(id);
            record.meta.views = (record.meta.views ?? 0) + 1;
            return record.meta;
        },
        project_meta: ({id}) => requireProject(id).meta,
        // Git 识别：单个作品覆盖优先，否则用全局默认；null 表示非仓库。
        // 标记为「由 Git 管理」的作品返回 managed: true（模拟上级仓库）。
        project_git_info: ({id}) => {
            const record = requireProject(id);
            const info = store.gitInfos.has(id) ? store.gitInfos.get(id) : store.gitDefault;
            if (record.gitManaged !== true) {
                return info;
            }
            const base =
                info !== null && typeof info === 'object' && info.isRepo === true
                    ? info
                    : {isRepo: true, branch: 'main', worktree: false};
            return {...base, managed: true};
        },
        // 「由 Git 管理」标记：只改内存记录；notFound 钩子模拟上级没有 .git。
        project_git_mark: ({id, enabled}) => {
            const record = requireProject(id);
            if (enabled === true && store.gitMarkNotFound) {
                store.gitMarkNotFound = false;
                throw new Error('[E_NOT_REPO] mock: 没有在上级目录找到 .git');
            }
            record.gitManaged = enabled === true;
            store.gitLastMark = {id, enabled: record.gitManaged};
            return summaryOf(record);
        },
        project_git_mark_state: ({id}) => {
            const record = requireProject(id);
            return {
                managed: record.gitManaged === true,
                root: record.gitManaged === true ? store.gitManagedRoot : null
            };
        },
        // 磁盘指纹：外部改动检测的基线（真宿主读文件 mtime/size）。
        project_file_stat: ({id}) => cloneJson(requireProject(id).stat),
        // 作品文件夹位置：外部目录用登记路径，沙箱用假库根（非仓库也可查）。
        project_location: ({id}) => {
            const record = requireProject(id);
            const dir =
                record.location === 'external' && typeof record.dir === 'string'
                    ? record.dir
                    : `/mock/projects/${id}`;
            return {path: dir};
        },
        // 版本面板：探活 + 四块只读数据（默认值由钩子覆盖）。
        project_git_available: () => ({
            available: store.gitAvailable,
            version: store.gitAvailable ? store.gitVersion : ''
        }),
        project_git_status: ({id}) => {
            requireProject(id);
            requireGit();
            return cloneJson(store.gitStatus);
        },
        project_git_log: ({id}) => {
            requireProject(id);
            requireGit();
            return cloneJson(store.gitLog);
        },
        project_git_diff_stat: ({id}) => {
            requireProject(id);
            requireGit();
            return cloneJson(store.gitDiffStat);
        },
        project_git_diff_project: ({id}) => {
            requireProject(id);
            requireGit();
            return cloneJson(store.gitDiffProject);
        },
        project_git_branches: ({id}) => {
            requireProject(id);
            requireGit();
            return cloneJson(store.gitBranches);
        },
        project_git_add_commit: ({id, message}) => {
            requireProject(id);
            requireGit();
            const text = String(message ?? '').trim();
            store.gitLastAction = {command: 'project_git_add_commit', message: text};
            if (text === '') {
                throw new Error('[E_INVALID] 提交说明不能为空');
            }
            if (store.gitCommitResult !== null) {
                const forced = store.gitCommitResult;
                store.gitCommitResult = null;
                return cloneJson(forced);
            }
            const subject = text;
            store.gitLog = [
                {
                    hash: '0123456789abcdef0123456789abcdef01234567',
                    shortHash: '0123456',
                    date: '2026-12-03',
                    author: 'Mock',
                    subject
                },
                ...store.gitLog
            ];
            return {
                code: 0,
                stdout: `[main 0123456] ${subject}\n 1 file changed, 1 insertion(+)`,
                stderr: ''
            };
        },
        project_git_checkout: ({id, branch}) => {
            requireProject(id);
            requireGit();
            store.gitLastAction = {command: 'project_git_checkout', branch};
            const forced = store.gitActionResults.project_git_checkout;
            if (forced !== undefined) {
                return cloneJson(forced);
            }
            store.gitStatus = {...store.gitStatus, branch};
            store.gitBranches = store.gitBranches.map(item => ({
                name: item.name,
                current: item.name === branch
            }));
            return {code: 0, stdout: `Switched to branch '${branch}'`, stderr: ''};
        },
        project_git_pull: ({id}) => {
            requireProject(id);
            requireGit();
            store.gitLastAction = {command: 'project_git_pull'};
            return cloneJson(
                store.gitActionResults.project_git_pull ?? {
                    code: 0,
                    stdout: 'Already up to date.',
                    stderr: ''
                }
            );
        },
        project_git_push: ({id}) => {
            requireProject(id);
            requireGit();
            store.gitLastAction = {command: 'project_git_push'};
            return cloneJson(
                store.gitActionResults.project_git_push ?? {
                    code: 0,
                    stdout: 'Everything up-to-date',
                    stderr: ''
                }
            );
        },
        project_git_merge: ({id, refName}) => {
            requireProject(id);
            requireGit();
            store.gitLastAction = {command: 'project_git_merge', refName: refName ?? null};
            if (store.mergeResult !== null) {
                const forced = store.mergeResult;
                store.mergeResult = null;
                return cloneJson(forced);
            }
            // 默认干净合并：清空 ahead / behind，追加一条提交。
            store.gitStatus = {...store.gitStatus, ahead: 0, behind: 0};
            store.gitLog = [mockCommit('合并远端改动'), ...store.gitLog];
            return {
                result: {code: 0, stdout: 'Merge made by the ort strategy.', stderr: ''},
                conflicted: false,
                refName: 'origin/main'
            };
        },
        project_git_conflict_stages: ({id}) => {
            requireProject(id);
            requireGit();
            return cloneJson(store.mergeStages);
        },
        project_git_merge_resolve: ({id, choices, message}) => {
            const record = requireProject(id);
            requireGit();
            store.gitLastAction = {
                command: 'project_git_merge_resolve',
                choices: cloneJson(choices ?? {}),
                message
            };
            if (store.mergeResolveResult !== null) {
                const forced = store.mergeResolveResult;
                store.mergeResolveResult = null;
                if (forced.project !== undefined) {
                    record.project = cloneJson(forced.project);
                    record.stat = makeStat(record.project);
                }
                store.mergeStages = {
                    merging: false,
                    conflicts: [],
                    base: null,
                    ours: null,
                    theirs: null
                };
                // 与真宿主一致：成功提交后历史前进、ahead / behind 清零。
                if ((forced.result ?? null) !== null && forced.result.code === 0) {
                    store.gitStatus = {...store.gitStatus, ahead: 0, behind: 0};
                    store.gitLog = [mockCommit(String(message ?? '合并远端改动')), ...store.gitLog];
                }
                return {result: forced.result ?? null, manualPaths: forced.manualPaths ?? []};
            }
            store.mergeStages = {
                merging: false,
                conflicts: [],
                base: null,
                ours: null,
                theirs: null
            };
            store.gitStatus = {...store.gitStatus, ahead: 0, behind: 0};
            store.gitLog = [mockCommit(String(message ?? '合并远端改动')), ...store.gitLog];
            return {
                result: {code: 0, stdout: '[main 0123456] 合并', stderr: ''},
                manualPaths: []
            };
        },
        project_git_merge_abort: ({id}) => {
            requireProject(id);
            requireGit();
            store.gitLastAction = {command: 'project_git_merge_abort'};
            if (store.mergeAbortResult !== null) {
                const forced = store.mergeAbortResult;
                store.mergeAbortResult = null;
                store.mergeStages = {
                    merging: false,
                    conflicts: [],
                    base: null,
                    ours: null,
                    theirs: null
                };
                return cloneJson(forced);
            }
            store.mergeStages = {
                merging: false,
                conflicts: [],
                base: null,
                ours: null,
                theirs: null
            };
            return {code: 0, stdout: '', stderr: ''};
        },
        project_save_download: ({fileName, mimeType}) => {
            // 与真机同样只做净化与返回路径；文件不落盘（内存 mock）。
            const safe =
                String(fileName ?? '')
                    .replace(/[\\/:*?"<>|]/g, '_')
                    .replace(/^\.+/, '')
                    .trim() || 'tesslo.wav';
            store.calls.push({command: 'project_save_download', fileName: safe, mimeType});
            return `/mock/exports/${safe}`;
        },
        // 分块导出：内存实现（不落盘），提交后字节留在 store.lastExport 供断言。
        project_export_begin: () => {
            const handle = `export-${++store.counter}`;
            store.exports.set(handle, {chunks: [], total: 0});
            // 记录导出起点：与 project_save 的下标比较先后。
            store.calls.push({command: 'project_export_begin', handle});
            return handle;
        },
        project_export_chunk: ({handle, dataBase64}) => {
            const session = requireExportSession(handle);
            const decoded = Uint8Array.from(atob(String(dataBase64 ?? '')), ch => ch.charCodeAt(0));
            if (decoded.byteLength > EXPORT_CHUNK_BYTES) {
                throw new Error(
                    `[E_INVALID] 导出分块超过单块上限（${EXPORT_CHUNK_BYTES} 字节）：${decoded.byteLength} 字节`
                );
            }
            session.chunks.push(decoded);
            session.total += decoded.byteLength;
            return session.total;
        },
        project_export_commit: ({handle, fileName, targetPath}) => {
            const session = requireExportSession(handle);
            store.exports.delete(handle);
            const safe = sanitizeMockExportFileName(fileName);
            store.lastExport = {
                fileName: safe,
                bytes: concatBytes(session.chunks),
                chunkCount: session.chunks.length,
                // 系统保存框选定的落盘位置（未弹保存框时为 null）
                targetPath: typeof targetPath === 'string' ? targetPath : null
            };
            // 记录导出提交：冒烟断言导出命令确实发生。
            store.calls.push({command: 'project_export_commit', fileName: safe});
            return typeof targetPath === 'string' ? targetPath : `/mock/exports/${safe}`;
        },
        project_export_discard: ({handle}) => {
            // 幂等：句柄不存在也按成功处理（与真宿主一致）
            store.exports.delete(handle);
        },
        link_discover: () => {
            // 记录扫描次数：设备面板的「不再自动扫描」断言用。
            store.calls.push({command: 'link_discover'});
            if (store.linkError !== null) {
                throw new Error(`[${store.linkError}] mock: 蓝牙能力不可用`);
            }
            return {
                peripherals: store.linkDevices ?? [
                    {peripheralId: 'mock-ble-1', name: 'micro:bit (mock)', rssi: -42}
                ]
            };
        },
        link_connect: () => {
            if (store.linkError !== null) {
                throw new Error(`[${store.linkError}] mock: 蓝牙能力不可用`);
            }
            return {services: {1801: ['2a05', '2a06']}};
        },
        // 设备权限申请（麦克风 / 相机）：默认放行（等价桌面壳：浏览器自己弹框）。
        // 钩子可强制返回或注入稳定错误码（一次有效）。
        device_permission_request: ({scope}) => {
            store.calls.push({command: 'device_permission_request', scope});
            if (store.permissionError !== null) {
                const code = store.permissionError;
                store.permissionError = null;
                throw new Error(`[${code}] mock: 设备权限申请失败`);
            }
            if (store.permissionOutcome !== null) {
                const outcome = store.permissionOutcome;
                store.permissionOutcome = null;
                return cloneJson(outcome);
            }
            return {granted: true, prompted: false};
        }
    };

    const internals = {
        transformCallback: () => 1,
        unregisterCallback: () => {},
        convertFileSrc: path => path,
        invoke: async (command, args) => {
            // 保存失败钩子：一次有效，测试保存失败的告警条呈现与重试。
            if (store.saveFailure && command === 'project_save') {
                store.saveFailure = false;
                throw new Error('[E_IO] mock: forced save failure');
            }
            // 导出失败钩子：命中的阶段抛错（一次有效），测试「失败时 discard 再抛」。
            if (store.exportFailure !== null) {
                const stage = {
                    project_export_begin: 'begin',
                    project_export_chunk: 'chunk',
                    project_export_commit: 'commit'
                }[command];
                if (stage === store.exportFailure) {
                    store.exportFailure = null;
                    throw new Error(`[E_IO] mock: forced export failure at ${stage}`);
                }
            }
            const handler = handlers[command];
            if (handler === undefined) {
                throw new Error(`mock: unknown command ${command}`);
            }
            // 一次性抛错钩子：验证面板的本地化错误提示与重试按钮。
            if (store.gitThrow !== null && store.gitThrow.command === command) {
                const message = store.gitThrow.message;
                store.gitThrow = null;
                throw new Error(message);
            }
            // 版本写命令的人为延迟：让冒烟能观察到按钮 disabled 与 busy 文案。
            if (
                store.gitDelayMs > 0 &&
                String(command).startsWith('project_git_') &&
                command !== 'project_git_available'
            ) {
                await new Promise(resolve => setTimeout(resolve, store.gitDelayMs));
            }
            return await handler(args ?? {});
        }
    };

    const control = {
        commands: Object.keys(handlers).sort(),
        clear() {
            store.projects.clear();
            store.counter = 0;
            store.calls = [];
            store.missingIds.clear();
            store.pickDir = null;
            store.pickDirCancelled = false;
            store.exports.clear();
            store.exportFailure = null;
            store.saveFailure = false;
            store.lastExport = null;
            store.gitDefault = null;
            store.gitInfos.clear();
            store.gitMarkNotFound = false;
            store.gitManagedRoot = '/mock/repo';
            store.gitLastMark = null;
            store.conflictIds.clear();
            store.clock = 0;
            store.lastSave = null;
            store.gitAvailable = true;
            store.gitVersion = '2.43.0 (mock)';
            store.gitStatus = {
                branch: 'main',
                ahead: 1,
                behind: 0,
                entries: [
                    {xy: ' M', path: 'project.json'},
                    {xy: '??', path: 'notes.txt'}
                ]
            };
            store.gitLog = [];
            store.gitBranches = [{name: 'main', current: true}];
            store.gitDiffStat = [{additions: 5, deletions: 1, path: 'project.json'}];
            store.gitDiffProject = {head: null, work: null, diff: '', truncated: false};
            store.gitCommitResult = null;
            store.gitActionResults = {};
            store.gitThrow = null;
            store.gitDelayMs = 0;
            store.gitLastAction = null;
            store.mergeStages = {
                merging: false,
                conflicts: [],
                base: null,
                ours: null,
                theirs: null
            };
            store.mergeResult = null;
            store.mergeResolveResult = null;
            store.mergeAbortResult = null;
            store.saveFilePath = null;
            store.saveFileCancelled = false;
            store.saveFileUnsupported = false;
            store.saveFileDelayMs = 0;
            store.registerExisting = null;
            store.lastExternalUrl = null;
            store.openExternalUnsupported = false;
            store.linkDevices = null;
            store.linkError = null;
            store.permissionOutcome = null;
            store.permissionError = null;
            store.prefs = {};
            store.lastPrefsWrite = null;
        },
        reset() {
            control.clear();
        },
        count() {
            return store.projects.size;
        },
        projectIds() {
            return [...store.projects.keys()];
        },
        /**
         * 最近的下载命令调用记录（fileName/mimeType）。
         */
        calls: () => store.calls,
        /**
         * 把某作品置为/取消 missing（截图「目录缺失，点击重新关联」卡片用）。
         *
         * @param {string} id - 作品 ID。
         * @param {boolean} [on=true] - True 置 missing，false 恢复。. Default is `true`
         */
        setMissing(id, on = true) {
            if (on) {
                store.missingIds.add(id);
            } else {
                store.missingIds.delete(id);
            }
        },
        /**
         * 指定目录选择器（pick_dir 命令）下一次返回的目录。
         *
         * @param {string} path - 目录绝对路径。
         */
        setPickDir(path) {
            store.pickDir = String(path);
            store.pickDirCancelled = false;
        },
        /**
         * 让下一次 pick_dir 返回 E_CANCELLED（用户在系统选择器里取消）。
         */
        setPickDirCancelled() {
            store.pickDirCancelled = true;
        },
        /**
         * 指定保存框（save_file 命令）下一次返回的目标路径。
         *
         * @param {string} path - 目标文件绝对路径。
         */
        setSaveFilePath(path) {
            store.saveFilePath = String(path);
            store.saveFileCancelled = false;
        },
        /**
         * 让下一次 save_file 返回 E_CANCELLED（用户在系统保存框里取消）。
         */
        setSaveFileCancelled() {
            store.saveFileCancelled = true;
        },
        /**
         * 让下一次 save_file 返回 E_UNSUPPORTED（模拟鸿蒙壳；触发导出回退）。
         */
        setSaveFileUnsupported() {
            store.saveFileUnsupported = true;
        },
        /**
         * 给保存框（save_file 命令）加人为延迟（毫秒；0 恢复即时返回）。
         *
         * @param {number} ms - 延迟毫秒数。
         */
        setSaveFileDelay(ms) {
            store.saveFileDelayMs = Math.max(0, Number(ms) || 0);
        },
        /**
         * 强制下一次 project_register_existing 的返回或错误（一次有效）。
         *
         * @param {Record<string, unknown> | null} result - 返回对象（{outcome, summary?, sameDir?,
         *   id?}）、 {error: '[E_DIR_IN_USE] …'} 强制错误，或 null 恢复默认登记行为。
         */
        setRegisterExisting(result) {
            store.registerExisting = result === null ? null : cloneJson(result);
        },
        /**
         * 最近一次 open_external 打开的链接。
         *
         * @returns {string | null} 链接；尚未打开过时为 null。
         */
        lastExternalUrl: () => store.lastExternalUrl,
        /**
         * 预置宿主偏好（模拟上次会话写入的 prefs.json）。
         *
         * @param {Record<string, string> | null} prefs - 偏好映射；null 清空。
         */
        setPrefs(prefs) {
            store.prefs = prefs === null ? {} : cloneJson(prefs);
        },
        /**
         * 当前宿主偏好映射（prefs_write 之后的全量）。
         *
         * @returns {Record<string, string>} 偏好映射。
         */
        prefs: () => cloneJson(store.prefs),
        /**
         * 最近一次 prefs_write 收到的全量映射。
         *
         * @returns {Record<string, string> | null} 映射；尚未写入时为 null。
         */
        lastPrefsWrite: () => cloneJson(store.lastPrefsWrite),
        /**
         * 让下一次 open_external 返回 E_UNSUPPORTED（模拟鸿蒙壳；外链降级冒烟）。
         */
        setOpenExternalUnsupported() {
            store.openExternalUnsupported = true;
        },
        /**
         * 让下一次指定阶段的分块导出命令失败（一次有效；一次只挂一个阶段）。
         *
         * @param {string} stage - 'begin' | 'chunk' | 'commit'。
         */
        setExportFailure(stage) {
            store.exportFailure = stage;
        },
        /**
         * 让下一次 project_save 抛 [E_IO]（一次有效；保存失败告警条冒烟用）。
         */
        setSaveFailure() {
            store.saveFailure = true;
        },
        /**
         * 设置 Git 识别结果：传对象 = 所有作品的默认值（null 清空）； 传 (id, info) = 单个作品覆盖（info 为 null 时删除覆盖）。
         *
         * @param {string | ({isRepo: boolean; branch?: string; head?: string} | null)} idOrInfo -
         *   作品 ID 或识别结果。
         * @param {{isRepo: boolean; branch?: string; head?: string} | null} [info] - 单个作品的识别结果。
         */
        setGitInfo(idOrInfo, info) {
            if (typeof idOrInfo === 'string') {
                if (info === null) {
                    store.gitInfos.delete(idOrInfo);
                } else {
                    store.gitInfos.set(idOrInfo, info);
                }
                return;
            }
            store.gitDefault = idOrInfo;
        },
        /**
         * 让下一次标记「由 Git 管理」失败（模拟上级目录没有 .git；一次有效）。
         *
         * @param {boolean} on - 是否启用失败钩子。
         */
        setGitMarkNotFound(on) {
            store.gitMarkNotFound = on === true;
        },
        /**
         * 设置标记后展示的仓库根路径。
         *
         * @param {string} path - 仓库根路径。
         */
        setGitManagedRoot(path) {
            store.gitManagedRoot = String(path ?? '/mock/repo');
        },
        /**
         * 最近一次「由 Git 管理」标记操作。
         *
         * @returns {{id: string; enabled: boolean} | null} 标记操作；尚未调用时为 null。
         */
        lastGitMark: () => store.gitLastMark,
        /**
         * 设置 Git 探活结果（`git --version`）。
         *
         * @param {boolean} available - 是否可用。
         * @param {string} [version] - 版本号（可选）。
         */
        setGitAvailable(available, version) {
            store.gitAvailable = available === true;
            if (typeof version === 'string') {
                store.gitVersion = version;
            }
        },
        /**
         * 设置工作区状态（分支 / ahead-behind / 变更文件）。
         *
         * @param {{branch?: string | null; ahead: number; behind: number; entries: unknown[]}} status -
         *   状态对象。
         */
        setGitStatus(status) {
            store.gitStatus = cloneJson(status);
        },
        /**
         * 设置最近提交列表。
         *
         * @param {unknown[]} entries - 提交记录数组。
         */
        setGitLog(entries) {
            store.gitLog = cloneJson(entries);
        },
        /**
         * 设置本地分支列表。
         *
         * @param {unknown[]} branches - 分支数组（{name, current}）。
         */
        setGitBranches(branches) {
            store.gitBranches = cloneJson(branches);
        },
        /**
         * 设置 numstat 列表。
         *
         * @param {unknown[]} entries - 逐文件增删行数。
         */
        setGitDiffStat(entries) {
            store.gitDiffStat = cloneJson(entries);
        },
        /**
         * 设置 `project.json` 的 HEAD / 工作区文本与原始差异。
         *
         * @param {{head: string | null; work: string | null; diff: string; truncated: boolean}} payload -
         *   差异载荷。
         */
        setGitDiffProject(payload) {
            store.gitDiffProject = cloneJson(payload);
        },
        /**
         * 强制下一次 commit 的返回（null 恢复真实模拟）。
         *
         * @param {{code: number; stdout: string; stderr: string} | null} result - 强制结果。
         */
        setGitCommitResult(result) {
            store.gitCommitResult = result === null ? null : cloneJson(result);
        },
        /**
         * 强制某写命令（pull / push / checkout）的返回。
         *
         * @param {string} command - 'pull' / 'push' / 'checkout' 或完整命令名。
         * @param {{code: number; stdout: string; stderr: string} | null} result - 强制结果；null 清除。
         */
        setGitActionResult(command, result) {
            const raw = String(command ?? '');
            const key = raw.startsWith('project_git_') ? raw : `project_git_${raw}`;
            if (result === null) {
                delete store.gitActionResults[key];
                return;
            }
            store.gitActionResults[key] = cloneJson(result);
        },
        /**
         * 让下一次指定写命令直接抛错（一次有效；测错误提示与重试）。
         *
         * @param {string} command - 'commit' / 'pull' / 'push' / 'checkout' 或完整命令名。
         * @param {string | null} message - 错误文本；null 清除。
         */
        setGitThrow(command, message) {
            if (message === null) {
                store.gitThrow = null;
                return;
            }
            const raw = String(command ?? '');
            const key = raw.startsWith('project_git_') ? raw : `project_git_${raw}`;
            store.gitThrow = {command: key, message: String(message)};
        },
        /**
         * 给版本写命令加人为延迟（毫秒；0 恢复即时返回）。
         *
         * @param {number} ms - 延迟毫秒数。
         */
        setGitDelay(ms) {
            store.gitDelayMs = Math.max(0, Number(ms) || 0);
        },
        /**
         * 设置合并三阶段 / 合并中状态（null 恢复「没有合并」）。
         *
         * @param {{
         *     merging: boolean;
         *     conflicts: unknown[];
         *     base: string | null;
         *     ours: string | null;
         *     theirs: string | null;
         * } | null} stages
         *   - 三阶段载荷。
         */
        setMergeStages(stages) {
            store.mergeStages =
                stages === null
                    ? {merging: false, conflicts: [], base: null, ours: null, theirs: null}
                    : cloneJson(stages);
        },
        /**
         * 强制下一次 project_git_merge 的返回（null 恢复默认干净合并）。
         *
         * @param {{
         *     result: {code: number; stdout: string; stderr: string};
         *     conflicted: boolean;
         *     refName: string;
         * } | null} result
         *   - 强制结果。
         */
        setMergeResult(result) {
            store.mergeResult = result === null ? null : cloneJson(result);
        },
        /**
         * 强制下一次裁决返回；可带 `project` 直接改写内存工程（模拟宿主落盘）。
         *
         * @param {{
         *     result?: {code: number; stdout: string; stderr: string} | null;
         *     manualPaths?: string[];
         *     project?: Record<string, unknown>;
         * } | null} result
         *   - 强制结果。
         */
        setMergeResolveResult(result) {
            store.mergeResolveResult = result === null ? null : cloneJson(result);
        },
        /**
         * 强制下一次 project_git_merge_abort 的返回（null 恢复默认成功）。
         *
         * @param {{code: number; stdout: string; stderr: string} | null} result - 强制结果。
         */
        setMergeAbortResult(result) {
            store.mergeAbortResult = result === null ? null : cloneJson(result);
        },
        /**
         * 最近一次写操作（command + message / branch / choices）。
         *
         * @returns {{
         *     command: string;
         *     message?: string;
         *     branch?: string;
         *     choices?: Record<string, string>;
         * } | null} 操作记录。
         */
        lastGitAction: () => store.gitLastAction,
        /**
         * 把磁盘指纹改成与基线不同（模拟 Git 操作 / 其它程序改了文件）。
         *
         * @param {string} [id] - 只改这个作品；缺省改全部作品。
         */
        setExternalChange(id) {
            const ids = typeof id === 'string' ? [id] : [...store.projects.keys()];
            for (const key of ids) {
                const record = store.projects.get(key);
                if (record === undefined) {
                    continue;
                }
                record.stat.project = {
                    mtimeMs: ++store.clock,
                    size: (record.stat.project.size ?? 0) + 1
                };
                record.stat.meta = {mtimeMs: ++store.clock, size: (record.stat.meta.size ?? 0) + 1};
            }
        },
        /**
         * 让 project_read 抛 [E_CONFLICT_MARKERS]（on = false 恢复）。
         *
         * @param {string} id - 作品 ID。
         * @param {boolean} [on=true] - True 打开冲突；false 清除。. Default is `true`
         */
        setConflict(id, on = true) {
            if (on) {
                store.conflictIds.add(id);
            } else {
                store.conflictIds.delete(id);
            }
        },
        /**
         * 替换内存里的工程内容（模拟磁盘上被外部改写的 project.json）。
         *
         * @param {string} id - 作品 ID。
         * @param {Record<string, unknown>} project - 新工程 JSON。
         */
        setProjectContent(id, project) {
            requireProject(id).project = cloneJson(project);
        },
        /**
         * 最近一次 project_save（{id, project}）。
         *
         * @returns {{id: string; project: Record<string, unknown>} | null} 保存记录。
         */
        lastSave: () => store.lastSave,
        /**
         * 内存里的当前工程 JSON（断言「重新加载读的是磁盘内容」）。
         *
         * @param {string} id - 作品 ID。
         * @returns {Record<string, unknown>} 工程 JSON。
         */
        projectJson(id) {
            return cloneJson(requireProject(id).project);
        },
        /**
         * 进行中的导出会话快照（提交 / 丢弃后消失）。
         *
         * @returns {{handle: string; total: number; chunks: number}[]} 会话列表。
         */
        exportSessions() {
            return [...store.exports.entries()].map(([handle, session]) => ({
                handle,
                total: session.total,
                chunks: session.chunks.length
            }));
        },
        /**
         * 最近一次提交的导出（{fileName, bytes, chunkCount}）。
         *
         * @returns {{fileName: string; bytes: Uint8Array; chunkCount: number} | null} 导出记录。
         */
        lastExport: () => store.lastExport,
        /**
         * 设置蓝牙扫描结果（null 恢复默认假设备）。
         *
         * @param {{peripheralId: string; name: string; rssi?: number}[] | null} devices -
         *   扫描到的外设列表。
         */
        setLinkDevices(devices) {
            store.linkDevices = Array.isArray(devices) ? cloneJson(devices) : null;
        },
        /**
         * 让 link_discover / link_connect 抛 [CODE] 错误（null 恢复）。
         *
         * @param {string | null} code - 稳定错误码（如 'E_NO_AUTH'）；null 恢复正常。
         */
        setLinkError(code) {
            store.linkError = typeof code === 'string' && code !== '' ? code : null;
        },
        /**
         * 强制下一次 device_permission_request 的返回（一次有效；null 恢复默认放行）。
         *
         * @param {{granted: boolean; prompted: boolean} | null} outcome - 权限结果。
         */
        setPermissionOutcome(outcome) {
            store.permissionOutcome = outcome === null ? null : cloneJson(outcome);
        },
        /**
         * 让下一次 device_permission_request 抛 [CODE] 错误（一次有效；null 恢复）。
         *
         * @param {string | null} code - 稳定错误码（如 'E_NO_AUTH' / 'E_BUSY' / 'E_IO'）。
         */
        setPermissionError(code) {
            store.permissionError = typeof code === 'string' && code !== '' ? code : null;
        }
    };

    Object.defineProperty(window, '__TAURI_INTERNALS__', {
        value: internals,
        configurable: true
    });
    Object.defineProperty(window, '__TESSLO_MOCK__', {
        value: control,
        configurable: true
    });
}

/**
 * 注入到每个新文档的完整源码（IIFE）。
 */
export const MOCK_TAURI_HOST_SOURCE = `(${mockTauriHostBootstrap.toString()})();`;

/**
 * 通过 CDP 注册 mock 宿主的新文档脚本；之后导航/刷新都会先注入。
 *
 * @param {{send: (method: string, params?: Record<string, unknown>) => Promise<unknown>}} page -
 *   CDP page 客户端。
 * @returns {Promise<void>} 注册完成。
 */
export async function installMockTauriHost(page) {
    if (page === null || typeof page.send !== 'function') {
        throw new TypeError('installMockTauriHost 需要带 send(method, params) 的 CDP page');
    }
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
        source: MOCK_TAURI_HOST_SOURCE
    });
}
