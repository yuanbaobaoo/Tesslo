// 桌面（Tauri）平台的壳服务出口：组件不直接 import Tauri API（adapter 是唯一出口），
// 一律经本模块。当前只做启动握手，素材与项目服务在 D1/D2 迁入。
import {invoke} from '@tauri-apps/api/core';

import {parsePlatformErrorCode, platformError} from './errors.ts';

/**
 * 分块导出的单块字节数（与 Rust `EXPORT_CHUNK_BYTES` 同值）。 3 的倍数保证相邻块的 base64 拼接无填充错位；块大小让内存占用与导出物大小解耦。
 */
export const EXPORT_CHUNK_BYTES = 3 * 1024 * 1024;

// 宿主握手结果（与 Tauri 壳 apps/src 的 `host_info` 命令同形）
export interface HostInfo {
    readonly name: string;
    readonly version: string;
    readonly protocol: number;
}

/**
 * 判断当前是否运行在 Tauri 壳里。
 *
 * @returns Tauri 注入了内部桥时为 true。
 */
export function isTauriHost(): boolean {
    return (globalThis as {__TAURI_INTERNALS__?: unknown}).__TAURI_INTERNALS__ !== undefined;
}

/**
 * 读取宿主信息。
 *
 * @returns 宿主名称、版本与壳协议版本。
 */
export async function hostInfo(): Promise<HostInfo> {
    return await invoke<HostInfo>('host_info');
}

/**
 * 项目摘要（与 Rust `ProjectSummary` 同形）。
 */
export interface DesktopProjectSummary {
    readonly id: string;
    readonly name: string;
    readonly updatedAt: string;
    /**
     * 存储位置：sandbox = 库内沙箱；external = 用户自定义外部目录。
     */
    readonly location: 'sandbox' | 'external';
    readonly missing: boolean;
    readonly favorite: boolean;
    readonly thumbnail?: string | null;
    /**
     * 角色数（targets 去舞台；工程缺失时缺省，列表页"N 个角色"用）。
     */
    readonly spriteCount?: number | null;
}

/**
 * 新建项目选项。
 */
export interface CreateProjectOptions {
    /**
     * 自定义外部目录（绝对路径）；缺省 = 库内沙箱。目录必须存在且为空， 非空时宿主返回 `E_DIR_NOT_EMPTY`。
     */
    readonly customDir?: string;
}

/**
 * 删除选项：是否同时删除/清空作品目录。
 */
export interface DeleteProjectOptions {
    /**
     * True（缺省）= 沙箱删整个目录 / 外部清空内容保留文件夹； false = 只删登记。
     */
    readonly deleteDir: boolean;
}

/**
 * 项目元数据（`tesslo.json`）。
 */
export interface DesktopProjectMeta {
    readonly formatVersion: number;
    readonly projectId: string;
    readonly name: string;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly thumbnail?: string | null;
    readonly author?: string;
    /**
     * 操作说明（详情页"说明"tab；旧项目缺省）。
     */
    readonly instructions?: string | null;
    /**
     * 是否点赞（本地状态）。
     */
    readonly liked?: boolean;
    /**
     * 本地浏览计数。
     */
    readonly views?: number;
    /**
     * 母项目 ID（由复制而来；原创作品缺省）。
     */
    readonly remixOf?: string | null;
    /**
     * 由本作品复制（改编）出的作品数。
     */
    readonly remixCount?: number;
}

/**
 * 读到的工程内容（不含素材字节）。
 */
export interface DesktopProjectBundle {
    readonly meta: DesktopProjectMeta;
    readonly project: Record<string, unknown>;
}

/**
 * 作品的 Git 识别结果（只读；宿主不执行 git 命令、不改 `.git`）。
 */
export interface DesktopGitInfo {
    /**
     * 作品目录里检测到 `.git`（目录或文件形态）时为 true。
     */
    readonly isRepo: boolean;
    /**
     * 当前分支名；detached HEAD 或 HEAD 不可读时缺省。
     */
    readonly branch?: string | null;
    /**
     * Detached HEAD 的短 SHA（前 7 位）；ref 形态时缺省。
     */
    readonly head?: string | null;
    /**
     * `.git` 是文本文件（worktree / submodule）时为 true。
     */
    readonly worktree: boolean;
    /**
     * `.git` 文件指向的 gitdir 路径（仅 worktree 形态且解析成功时）。
     */
    readonly gitdir?: string | null;
    /**
     * 是否由用户显式标记「由 Git 管理」（作品目录自身无 `.git`，仓库在上级目录）。
     */
    readonly managed: boolean;
}

/**
 * 「由 Git 管理」标记状态（界面展示仓库根与取消入口）。
 */
export interface DesktopGitMarkState {
    /**
     * 注册表里的标记；标记过期时仍为 true，用户可取消。
     */
    readonly managed: boolean;
    /**
     * 向上查找到的仓库根；未标记或标记过期时为 null。
     */
    readonly root: string | null;
}

/**
 * 单个文件的磁盘指纹（mtime + 大小；文件缺失时两者为 null）。
 */
export interface DesktopFileStamp {
    /**
     * 修改时间（Unix 毫秒）。
     */
    readonly mtimeMs: number | null;
    /**
     * 文件字节数。
     */
    readonly size: number | null;
}

/**
 * 作品文件的磁盘指纹：外部改动检测的比对基线。
 */
export interface DesktopProjectFileStat {
    readonly project: DesktopFileStamp;
    readonly meta: DesktopFileStamp;
}

/**
 * 作品文件夹位置（第一层指引：非仓库也能查，用于提示去哪里 `git init`）。
 */
export interface DesktopProjectLocation {
    /**
     * 作品目录绝对路径。
     */
    readonly path: string;
}

/**
 * 「打开已有目录」的登记结果（与宿主 `RegisterExistingOutcome` 同形）。
 */
export interface RegisterExistingResult {
    /**
     * 登记结果：registered = 新登记；existing = 本机已有同 projectId 的作品； missing = 该作品的工作区缺失（调用方转重新关联）。
     */
    readonly outcome: 'registered' | 'existing' | 'missing';
    /**
     * 登记 / 已有作品的摘要（registered 与 existing 时有值）。
     */
    readonly summary?: DesktopProjectSummary | null;
    /**
     * 已有作品登记的就是所选目录（true = 直接打开，false = 提示已在库中）。
     */
    readonly sameDir?: boolean;
    /**
     * 待重新关联的作品 ID（missing 时有值）。
     */
    readonly id?: string | null;
}

/**
 * Git 可用性探活结果（`git --version`）。
 */
export interface DesktopGitAvailability {
    /**
     * 系统中能找到并执行 Git 时为 true。
     */
    readonly available: boolean;
    /**
     * Git 版本号；不可用时为空串。
     */
    readonly version: string;
}

/**
 * 工作区状态的一条变更记录。
 */
export interface DesktopGitStatusEntry {
    /**
     * 两位状态码（` M` / `??` / `R ` 等，与 git porcelain 一致）。
     */
    readonly xy: string;
    /**
     * 变更后的路径（相对仓库根）。
     */
    readonly path: string;
    /**
     * 重命名 / 复制时的原路径；其它状态缺省。
     */
    readonly origPath?: string | null;
}

/**
 * 工作区状态（分支、领先 / 落后与变更文件）。
 */
export interface DesktopGitStatus {
    /**
     * 当前分支名；detached HEAD 时缺省。
     */
    readonly branch?: string | null;
    /**
     * 相对 upstream 待推送的提交数。
     */
    readonly ahead: number;
    /**
     * 相对 upstream 待拉取的提交数。
     */
    readonly behind: number;
    readonly entries: readonly DesktopGitStatusEntry[];
}

/**
 * 一条提交记录。
 */
export interface DesktopGitLogEntry {
    readonly hash: string;
    readonly shortHash: string;
    /**
     * 提交日期（`YYYY-MM-DD`）。
     */
    readonly date: string;
    readonly author: string;
    /**
     * 提交标题（单行）。
     */
    readonly subject: string;
}

/**
 * 单个文件的增删行数（`git diff --numstat`）。
 */
export interface DesktopGitDiffStat {
    /**
     * 新增行数；二进制文件为 null。
     */
    readonly additions: number | null;
    /**
     * 删除行数；二进制文件为 null。
     */
    readonly deletions: number | null;
    readonly path: string;
}

/**
 * `project.json` 的版本库版本、工作区版本与原始差异。
 */
export interface DesktopGitProjectDiff {
    /**
     * `HEAD:project.json` 的文本；尚无提交时为 null。
     */
    readonly head: string | null;
    /**
     * 工作区 `project.json` 的文本；读取失败时为 null。
     */
    readonly work: string | null;
    /**
     * `git diff -- project.json` 的原始输出（超过 200KB 截断）。
     */
    readonly diff: string;
    /**
     * 原始差异是否因超限被截断。
     */
    readonly truncated: boolean;
}

/**
 * 一个本地分支。
 */
export interface DesktopGitBranch {
    readonly name: string;
    readonly current: boolean;
}

/**
 * 一条未解决冲突的路径（按阶段组合分类）。
 */
export interface DesktopGitConflictPath {
    /**
     * 冲突类型码：UU（双方改）/ AA（双方增）/ DU（我删他改）/ UD（我改他删）/ AU（我增）/ UA（他增）。
     */
    readonly code: string;
    /**
     * 相对仓库根的路径。
     */
    readonly path: string;
}

/**
 * 合并中状态与 `project.json` 的三个阶段文本。
 */
export interface DesktopGitConflictStages {
    /**
     * 是否处于合并中（`.git/MERGE_HEAD` 存在）。
     */
    readonly merging: boolean;
    readonly conflicts: readonly DesktopGitConflictPath[];
    /**
     * `:1:project.json`（共同祖先）；缺失为 null。
     */
    readonly base: string | null;
    /**
     * `:2:project.json`（我的）；缺失为 null。
     */
    readonly ours: string | null;
    /**
     * `:3:project.json`（对方的）；缺失为 null。
     */
    readonly theirs: string | null;
}

/**
 * `git merge` 的结果。
 */
export interface DesktopGitMergeOutput {
    /**
     * Merge 命令原始结果（非零退出原样回传）。
     */
    readonly result: DesktopGitCommandResult;
    /**
     * 是否留下未解决冲突（`git ls-files -u` 非空）。
     */
    readonly conflicted: boolean;
    /**
     * 实际合并的引用（分支名或 upstream 全名）。
     */
    readonly refName: string;
}

/**
 * 孩子的裁决取值（宿主侧再校验一次）。
 */
export type DesktopMergeChoice = 'ours' | 'theirs' | 'both';

/**
 * 按裁决完成合并的产出。
 */
export interface DesktopGitMergeResolveOutput {
    /**
     * 提交结果（完成合并时给出）；还有其它冲突待手工处理时为 null。
     */
    readonly result: DesktopGitCommandResult | null;
    /**
     * 需要在 Git 工具里手动解决的其它文件（非空时本次不提交）。
     */
    readonly manualPaths: readonly string[];
}

/**
 * 写命令（提交 / 切换 / 拉取 / 推送）的原始结果。
 */
export interface DesktopGitCommandResult {
    /**
     * 进程退出码；非零表示 Git 拒绝了操作（原文在 stderr）。
     */
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
}

/**
 * 发现到的 BLE 外设。
 */
export interface LinkDevice {
    /**
     * 平台外设 ID。
     */
    readonly peripheralId: string;
    /**
     * 广播名。
     */
    readonly name: string;
    /**
     * 信号强度。
     */
    readonly rssi?: number;
}

/**
 * 桌面壳的项目库能力（UI 唯一入口）。
 */
export interface DesktopProjectHost {
    storageRoot(): Promise<string>;
    list(): Promise<DesktopProjectSummary[]>;
    /**
     * 新建项目（沙箱或自定义空目录）。
     *
     * @param name - 项目名；null 时用「我的作品」。
     * @param project - 初始 `project.json`。
     * @param options - 位置选项；customDir 指向的目录必须为空。
     */
    create(
        name: string | null,
        project: Record<string, unknown>,
        options?: CreateProjectOptions
    ): Promise<DesktopProjectSummary>;
    read(id: string): Promise<DesktopProjectBundle>;
    save(
        id: string,
        project: Record<string, unknown>,
        thumbnail?: string | null
    ): Promise<DesktopProjectSummary>;
    asset(id: string, md5ext: string): Promise<ArrayBuffer>;
    writeAsset(id: string, md5ext: string, bytes: ArrayBuffer): Promise<void>;
    assets(id: string): Promise<string[]>;
    rename(id: string, name: string): Promise<DesktopProjectSummary>;
    duplicate(id: string, name: string): Promise<DesktopProjectSummary>;
    /**
     * 重新关联外部目录（身份不变：id 与 createdAt 保留）。
     *
     * @param id - 项目 ID。
     * @param dir - 新目录（绝对路径；目录里须有 `project.json`）。
     */
    relink(id: string, dir: string): Promise<DesktopProjectSummary>;
    /**
     * 「打开已有目录」：把目录登记进作品库并返回分流结果。
     *
     * @param dir - 用户选择的目录（绝对路径）。
     */
    registerExisting(dir: string): Promise<RegisterExistingResult>;
    /**
     * 打开系统目录选择器（原生对话框；取消 reject E_CANCELLED）。
     *
     * @param prompt - 选择器的提示语（当前语言）。
     * @returns 选定目录的绝对路径（无尾分隔符）。
     */
    pickDir(prompt: string): Promise<string>;
    /**
     * 打开系统保存对话框（原生对话框；取消 reject E_CANCELLED）。
     *
     * @param defaultName - 默认文件名（不含路径分隔符与控制字符）。
     * @param prompt - 对话框的提示语（当前语言）。
     * @returns 目标文件的绝对路径。
     */
    saveFile(defaultName: string, prompt: string): Promise<string>;
    /**
     * 用系统打开器打开外链（只允许 http/https；同 URL 1.5 秒去重）。
     *
     * @param url - 要打开的链接。
     */
    openExternal(url: string): Promise<void>;
    /**
     * 删除项目（按位置分流：沙箱删目录 / 外部清空内容保留文件夹）。
     *
     * @param id - 项目 ID。
     * @param options - 缺省 deleteDir: true（与既有行为一致）。
     */
    remove(id: string, options?: DeleteProjectOptions): Promise<void>;
    setFavorite(id: string, favorite: boolean): Promise<DesktopProjectSummary>;
    setLiked(id: string, liked: boolean): Promise<DesktopProjectMeta>;
    recordView(id: string): Promise<DesktopProjectMeta>;
    meta(id: string): Promise<DesktopProjectMeta>;
    /**
     * 识别作品的 Git 状态（只读；无仓库或缺权限时返回 null，由 UI 静默降级）。
     *
     * @param id - 项目 ID。
     */
    gitInfo(id: string): Promise<DesktopGitInfo | null>;
    /**
     * 标记 / 取消「由 Git 管理」（只改注册表；标记前宿主校验上级仓库存在）。
     *
     * @param id - 项目 ID。
     * @param enabled - True = 标记；false = 取消。
     * @returns 更新后的作品摘要。
     */
    gitMark(id: string, enabled: boolean): Promise<DesktopProjectSummary>;
    /**
     * 读取「由 Git 管理」标记状态与仓库根（界面只读展示）。
     *
     * @param id - 项目 ID。
     * @returns 标记与仓库根（标记过期时 root 为 null）。
     */
    gitMarkState(id: string): Promise<DesktopGitMarkState>;
    /**
     * 读取作品文件的磁盘指纹（外部改动检测的比对基线）。
     *
     * @param id - 项目 ID。
     */
    fileStat(id: string): Promise<DesktopProjectFileStat>;
    /**
     * 读取作品文件夹路径（非仓库也可用；版本面板与设置菜单的「作品文件夹…」）。
     *
     * @param id - 项目 ID。
     */
    location(id: string): Promise<DesktopProjectLocation>;
    /**
     * 探活系统中的 Git（`git --version`，宿主缓存 30 秒）。
     *
     * 非 Tauri 环境（浏览器 / 鸿蒙壳）直接返回不可用，由 UI 走置灰路径。
     *
     * @returns 可用性与版本号。
     */
    gitAvailable(): Promise<DesktopGitAvailability>;
    /**
     * 读取工作区状态（分支、领先 / 落后、变更文件）。
     *
     * @param id - 项目 ID。
     */
    gitStatus(id: string): Promise<DesktopGitStatus>;
    /**
     * 读取最近 30 条提交。
     *
     * @param id - 项目 ID。
     */
    gitLog(id: string): Promise<DesktopGitLogEntry[]>;
    /**
     * 读取工作区相对 HEAD 的逐文件增删行数。
     *
     * @param id - 项目 ID。
     */
    gitDiffStat(id: string): Promise<DesktopGitDiffStat[]>;
    /**
     * 读取 `HEAD:project.json`、工作区 `project.json` 与原始差异。
     *
     * @param id - 项目 ID。
     */
    gitDiffProject(id: string): Promise<DesktopGitProjectDiff>;
    /**
     * 列出本地分支。
     *
     * @param id - 项目 ID。
     */
    gitBranches(id: string): Promise<DesktopGitBranch[]>;
    /**
     * 暂存全部更改并提交（用户点击时执行；非零退出原样返回）。
     *
     * @param id - 项目 ID。
     * @param message - 提交说明（空串会被宿主拒绝）。
     */
    gitAddCommit(id: string, message: string): Promise<DesktopGitCommandResult>;
    /**
     * 切换分支（分支名由宿主再做白名单校验）。
     *
     * @param id - 项目 ID。
     * @param branch - 目标分支名。
     */
    gitCheckout(id: string, branch: string): Promise<DesktopGitCommandResult>;
    /**
     * 拉取（`git pull --ff-only`）。
     *
     * @param id - 项目 ID。
     */
    gitPull(id: string): Promise<DesktopGitCommandResult>;
    /**
     * 推送当前分支。
     *
     * @param id - 项目 ID。
     */
    gitPush(id: string): Promise<DesktopGitCommandResult>;
    /**
     * 开始一次合并（`git merge --no-edit`；工作区不干净报 E_MERGE_DIRTY）。
     *
     * @param id - 项目 ID。
     * @param refName - 要合并进来的分支名；null = 当前分支的 upstream。
     */
    gitMerge(id: string, refName: string | null): Promise<DesktopGitMergeOutput>;
    /**
     * 读取合并中状态、冲突路径清单与 `project.json` 三个阶段文本。
     *
     * @param id - 项目 ID。
     */
    gitConflictStages(id: string): Promise<DesktopGitConflictStages>;
    /**
     * 按孩子的裁决完成合并（三方合并 → 结构校验 → 落盘 → 提交）。
     *
     * @param id - 项目 ID。
     * @param choices - 角色名 → 裁决（每个冲突角色必须齐）。
     * @param message - 合并提交说明（非空）。
     */
    gitMergeResolve(
        id: string,
        choices: Record<string, DesktopMergeChoice>,
        message: string
    ): Promise<DesktopGitMergeResolveOutput>;
    /**
     * 放弃当前合并（`git merge --abort`）。
     *
     * @param id - 项目 ID。
     */
    gitMergeAbort(id: string): Promise<DesktopGitCommandResult>;
    /**
     * 开始一次分块导出：宿主侧创建 `.part` 临时文件。
     *
     * @returns 导出句柄（后续 chunk / commit / discard 用）。
     */
    beginExport(): Promise<string>;
    /**
     * 追加一块导出字节。
     *
     * @param handle - 导出句柄。
     * @param bytes - 本块字节（解码后不得超过 EXPORT_CHUNK_BYTES）。
     * @returns 累计已写字节数。
     */
    writeExportChunk(handle: string, bytes: Uint8Array): Promise<number>;
    /**
     * 提交导出：宿主侧文件名兜底后原子落盘到库导出目录；弹过系统保存框时 按 targetPath 落到用户选的位置（目标已存在时覆盖）。
     *
     * @param handle - 导出句柄。
     * @param fileName - 建议文件名（含扩展名；宿主会再净化一次；仅默认目录分支用）。
     * @param targetPath - 系统保存框选定的目标文件绝对路径（可选）。
     * @returns 最终落盘路径（默认目录分支同名自动追加 -序号，不覆盖已有文件）。
     */
    commitExport(handle: string, fileName: string, targetPath?: string): Promise<string>;
    /**
     * 丢弃导出会话并删除宿主侧临时文件（取消 / 失败时调用；幂等）。
     *
     * @param handle - 导出句柄。
     */
    discardExport(handle: string): Promise<void>;
    /**
     * 保存下载产物（声音导出 WAV 等；系统保存框是 M6 的事，本步先落导出目录）。
     *
     * @param fileName - 已清洗的合法文件名（含扩展名；宿主侧会再净化一次）。
     * @param bytes - 文件字节。
     * @param mimeType - MIME 类型。
     */
    saveDownload(fileName: string, bytes: ArrayBuffer, mimeType: string): Promise<void>;
    discoverLinkDevices(prefix?: string): Promise<LinkDevice[]>;
    connectLinkDevice(peripheralId: string): Promise<Record<string, string[]>>;
}

/**
 * 没有 Tauri 桥时给统一错误，避免 UI 分支散落。
 *
 * @returns 永不停息的 Promise。
 */
const unsupported = (): never => {
    throw platformError('E_UNSUPPORTED', '当前不在 Tauri 壳里');
};

/**
 * 把字节转成 base64（分块展开，避免大数组 spread 爆栈）。
 *
 * @param bytes - 字节（Buffer 或视图；视图按自身 byteOffset/length 取值）。
 * @returns Base64 文本。
 */
const toBase64 = (bytes: ArrayBuffer | Uint8Array): string => {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const chunks: string[] = [];
    const size = 0x8000;
    for (let offset = 0; offset < view.length; offset += size) {
        chunks.push(String.fromCharCode(...view.subarray(offset, offset + size)));
    }
    return btoa(chunks.join(''));
};

/**
 * Tauri 壳的项目库实现。
 */
export const desktopProjects: DesktopProjectHost = {
    storageRoot: async () => {
        if (!isTauriHost()) return unsupported();
        return await invoke<string>('storage_root');
    },
    list: async () => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary[]>('project_list');
    },
    create: async (name, project, options) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_create', {
            name,
            project,
            options: options ?? null
        });
    },
    read: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectBundle>('project_read', {id});
    },
    save: async (id, project, thumbnail) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_save', {
            id,
            project,
            thumbnail: thumbnail ?? null
        });
    },
    asset: async (id, md5ext) => {
        if (!isTauriHost()) return unsupported();
        const raw = await invoke<ArrayBuffer | number[]>('project_asset', {id, md5ext});
        if (raw instanceof ArrayBuffer) {
            return raw;
        }
        return new Uint8Array(raw).buffer;
    },
    writeAsset: async (id, md5ext, bytes) => {
        if (!isTauriHost()) return unsupported();
        await invoke('project_write_asset', {id, md5ext, bytesBase64: toBase64(bytes)});
    },
    assets: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<string[]>('project_assets', {id});
    },
    rename: async (id, name) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_rename', {id, name});
    },
    duplicate: async (id, name) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_duplicate', {id, name});
    },
    relink: async (id, dir) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_relink', {id, dir});
    },
    registerExisting: async dir => {
        if (!isTauriHost()) return unsupported();
        return await invoke<RegisterExistingResult>('project_register_existing', {dir});
    },
    pickDir: async prompt => {
        if (!isTauriHost()) return unsupported();
        return await invoke<string>('pick_dir', {prompt});
    },
    saveFile: async (defaultName, prompt) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<string>('save_file', {defaultName, prompt});
    },
    openExternal: async url => {
        if (!isTauriHost()) return unsupported();
        await invoke('open_external', {url});
    },
    remove: async (id, options) => {
        if (!isTauriHost()) return unsupported();
        // 缺省 true（宿主侧 unwrap_or(true)），与既有「删目录」行为一致。
        await invoke('project_delete', {id, deleteDir: options?.deleteDir ?? null});
    },
    setFavorite: async (id, favorite) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_set_favorite', {id, favorite});
    },
    setLiked: async (id, liked) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectMeta>('project_set_liked', {id, liked});
    },
    recordView: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectMeta>('project_record_view', {id});
    },
    meta: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectMeta>('project_meta', {id});
    },
    gitInfo: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitInfo | null>('project_git_info', {id});
    },
    gitMark: async (id, enabled) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_git_mark', {id, enabled});
    },
    gitMarkState: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitMarkState>('project_git_mark_state', {id});
    },
    fileStat: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectFileStat>('project_file_stat', {id});
    },
    location: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectLocation>('project_location', {id});
    },
    gitAvailable: async () => {
        // 非 Tauri 环境（浏览器 / 鸿蒙壳）没有进程能力：直接按不可用返回，
        // 避免把「壳不支持」当成错误弹给用户。
        if (!isTauriHost()) {
            return {available: false, version: ''};
        }
        return await invoke<DesktopGitAvailability>('project_git_available');
    },
    gitStatus: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitStatus>('project_git_status', {id});
    },
    gitLog: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitLogEntry[]>('project_git_log', {id});
    },
    gitDiffStat: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitDiffStat[]>('project_git_diff_stat', {id});
    },
    gitDiffProject: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitProjectDiff>('project_git_diff_project', {id});
    },
    gitBranches: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitBranch[]>('project_git_branches', {id});
    },
    gitAddCommit: async (id, message) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitCommandResult>('project_git_add_commit', {id, message});
    },
    gitCheckout: async (id, branch) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitCommandResult>('project_git_checkout', {id, branch});
    },
    gitPull: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitCommandResult>('project_git_pull', {id});
    },
    gitPush: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitCommandResult>('project_git_push', {id});
    },
    gitMerge: async (id, refName) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitMergeOutput>('project_git_merge', {id, refName});
    },
    gitConflictStages: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitConflictStages>('project_git_conflict_stages', {id});
    },
    gitMergeResolve: async (id, choices, message) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitMergeResolveOutput>('project_git_merge_resolve', {
            id,
            choices,
            message
        });
    },
    gitMergeAbort: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopGitCommandResult>('project_git_merge_abort', {id});
    },
    beginExport: async () => {
        if (!isTauriHost()) return unsupported();
        return await invoke<string>('project_export_begin');
    },
    writeExportChunk: async (handle, bytes) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<number>('project_export_chunk', {
            handle,
            dataBase64: toBase64(bytes)
        });
    },
    commitExport: async (handle, fileName, targetPath) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<string>('project_export_commit', {
            handle,
            fileName,
            targetPath: targetPath ?? null
        });
    },
    discardExport: async handle => {
        if (!isTauriHost()) return unsupported();
        await invoke('project_export_discard', {handle});
    },
    saveDownload: async (fileName, bytes, mimeType) => {
        if (!isTauriHost()) return unsupported();
        await invoke('project_save_download', {
            fileName,
            bytesBase64: toBase64(bytes),
            mimeType
        });
    },
    discoverLinkDevices: async prefix => {
        if (!isTauriHost()) return unsupported();
        const result = await invoke<{peripherals: LinkDevice[]}>('link_discover', {
            prefix: prefix ?? null
        });
        return result.peripherals;
    },
    connectLinkDevice: async peripheralId => {
        if (!isTauriHost()) return unsupported();
        const result = await invoke<{services: Record<string, string[]>}>('link_connect', {
            peripheralId
        });
        return result.services;
    }
};

/**
 * 用系统打开器打开外链（组件便捷出口；只允许 http/https，同 URL 1.5 秒去重）。
 *
 * @param url - 要打开的链接。
 */
export async function openExternal(url: string): Promise<void> {
    if (!isTauriHost()) return unsupported();
    await desktopProjects.openExternal(url);
}

/**
 * 分块导出字节到库导出目录（begin → 按 EXPORT_CHUNK_BYTES 分块写 → commit）。
 *
 * 任意一步失败时先尽力 discard（清理宿主侧临时文件），再抛出原始错误。 系统保存框不可用（如鸿蒙壳）时由 `exportBytesWithSaveDialog` 回退到本函数。
 *
 * @param fileName - 建议文件名（含扩展名；宿主侧会再兜底清洗一次）。
 * @param bytes - 完整文件字节。
 * @returns 最终落盘路径。
 */
export async function exportBytes(fileName: string, bytes: Uint8Array): Promise<string> {
    const handle = await desktopProjects.beginExport();
    try {
        for (let offset = 0; offset < bytes.length; offset += EXPORT_CHUNK_BYTES) {
            await desktopProjects.writeExportChunk(
                handle,
                bytes.subarray(offset, offset + EXPORT_CHUNK_BYTES)
            );
        }
        return await desktopProjects.commitExport(handle, fileName);
    } catch (cause) {
        // 尽力清理：丢弃失败不影响原始错误的抛出
        try {
            await desktopProjects.discardExport(handle);
        } catch {
            // 会话已不存在等场景按清理成功处理
        }
        throw cause;
    }
}

/**
 * 一次宿主导出的交付结果。
 */
export interface ExportDelivery {
    /**
     * 实际落盘位置标识：桌面是绝对路径，鸿蒙是系统选择器给的 URI。
     */
    readonly path: string;
    /**
     * 是否回退到作品库导出目录：系统保存框不可用（E_UNSUPPORTED）时为 true。
     */
    readonly fallback: boolean;
}

/**
 * URI 形态的落盘位置（`scheme://…`）：鸿蒙系统文件选择器只给 URI，宿主拿不到路径。
 */
const URI_LOCATOR_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * 落盘位置的展示文本。
 *
 * 桌面宿主返回绝对路径，原样展示；鸿蒙宿主返回的是系统选择器给的 URI （SDK 没有 URI→路径的接口），URI 串对用户没有意义，这里取它的最后一段 （文件名）作为展示文本。非 URI
 * 文本按原样返回。
 *
 * @param location - 宿主返回的落盘位置标识。
 * @returns 面向用户的展示文本。
 */
export function exportTargetLabel(location: string): string {
    const trimmed = location.trim();
    if (!URI_LOCATOR_PATTERN.test(trimmed)) {
        return trimmed;
    }
    const withoutScheme = trimmed.replace(URI_LOCATOR_PATTERN, '');
    const withoutTail = withoutScheme.split(/[?#]/)[0] ?? '';
    const segments = withoutTail.split('/').filter(part => part.length > 0);
    const last = segments[segments.length - 1] ?? '';
    if (last.length === 0) {
        return trimmed;
    }
    try {
        return decodeURIComponent(last);
    } catch {
        // 百分号转义非法时按原样展示，不因展示失败影响导出结果。
        return last;
    }
}

/**
 * 分块导出到系统保存框选定的位置（宿主模式导出的主链路）。
 *
 * 先弹系统保存框（默认文件名沿用现有逻辑）：选定后 begin → 分块写 → commit(targetPath)。宿主不提供保存框（鸿蒙壳返回 `E_UNSUPPORTED`）时回退 到旧链路
 * `exportBytes`（落库根 `exports/`，不覆盖同名文件）；取消 （`E_CANCELLED`）与其它失败原样抛出，由调用方静默或呈现错误。任意一步 失败仍先尽力 discard
 * 再抛原始错误。阶段回调驱动 busy 文案： 「请选择位置」只在等待保存框期间出现。
 *
 * @param fileName - 建议文件名（含扩展名；保存框默认名与宿主兜底都用它）。
 * @param bytes - 完整文件字节。
 * @param prompt - 保存框提示语（当前语言）。
 * @param onStage - 阶段回调：pick-location = 等待保存框；writing = 落盘中。
 * @returns 落盘路径与是否走了回退。
 */
export async function exportBytesWithSaveDialog(
    fileName: string,
    bytes: Uint8Array,
    prompt: string,
    onStage?: (stage: 'pick-location' | 'writing') => void
): Promise<ExportDelivery> {
    if (!isTauriHost()) return unsupported();
    onStage?.('pick-location');
    let targetPath: string;
    try {
        targetPath = await desktopProjects.saveFile(fileName, prompt);
    } catch (cause) {
        // 保存框不可用（鸿蒙壳直接 E_UNSUPPORTED）不回滚整个导出：回到旧的
        // 「落作品库导出目录」链路；取消与真实错误仍向上抛给调用方分流
        if (parsePlatformErrorCode(cause) !== 'E_UNSUPPORTED') {
            throw cause;
        }
        onStage?.('writing');
        return {path: await exportBytes(fileName, bytes), fallback: true};
    }
    onStage?.('writing');
    const handle = await desktopProjects.beginExport();
    try {
        for (let offset = 0; offset < bytes.length; offset += EXPORT_CHUNK_BYTES) {
            await desktopProjects.writeExportChunk(
                handle,
                bytes.subarray(offset, offset + EXPORT_CHUNK_BYTES)
            );
        }
        const path = await desktopProjects.commitExport(handle, fileName, targetPath);
        return {path, fallback: false};
    } catch (cause) {
        // 尽力清理：丢弃失败不影响原始错误的抛出
        try {
            await desktopProjects.discardExport(handle);
        } catch {
            // 会话已不存在等场景按清理成功处理
        }
        throw cause;
    }
}

/**
 * 用系统打开器打开外链；宿主不可用时按环境分流降级。
 *
 * 宿主模式：先调 `openExternal`；`E_UNSUPPORTED`（鸿蒙壳没有系统打开器）直接 返回 false，由调用方展示「复制链接」兜底弹层——WebView 的
 * `window.open` 返回值不可靠，不能用来判断成功。其它错误仍尝试浏览器新标签页。 纯浏览器模式：`window.open(..., 'noopener,noreferrer')`
 * 后按成功处理 （Chromium 带 noopener 时即使成功也返回 null），只有抛异常才返回 false。
 *
 * @param url - 要打开的链接。
 * @returns 是否已交给系统打开器或浏览器新标签页；false = 需要手动复制兜底。
 */
export async function openExternalWithFallback(url: string): Promise<boolean> {
    if (isTauriHost()) {
        try {
            await openExternal(url);
            return true;
        } catch (cause) {
            if (parsePlatformErrorCode(cause) === 'E_UNSUPPORTED') {
                return false;
            }
            // 其它打开器失败（如 Linux 无 xdg-open）：降级新标签页
        }
    }
    try {
        // 不检查返回值：noopener 下 Chromium 成功打开也返回 null
        window.open(url, '_blank', 'noopener,noreferrer');
        return true;
    } catch {
        return false;
    }
}
