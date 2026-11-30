// Git 项目识别（Git 阶段 0）。
//
// 作品目录可能本身是仓库根，也可能是大仓库里的一个子目录（例如班级仓库），
// 所以找不到 `.git` 时向上查找；向上查找只能在授权范围内进行，调用方用
// `stopAt` 给出边界。宿主把文件系统探测注入进来，这段逻辑本身不碰磁盘。

/** 文件系统探测（宿主实现）。 */
export interface GitProbe {
    /** 读文本文件；不存在或读不到返回 `null`。 */
    readText(path: string): string | null;
    /** 目录是否存在。 */
    isDirectory(path: string): boolean;
}

/** 识别结果。 */
export type GitProject =
    | {readonly kind: 'none'}
    | {
        /** 仓库根目录。 */
        readonly kind: 'git';
        /** 仓库根。 */
        readonly root: string;
        /** 当前分支；读不到时为 `null`（例如分离 HEAD）。 */
        readonly branch: string | null;
        /** `.git` 是目录（普通仓库）还是文件（工作树 / 子模块）。 */
        readonly pointer: 'directory' | 'file';
    };

/** 识别选项。 */
export interface DetectOptions {
    /** 向上查找的边界目录（含）；越过它就不再找。 */
    readonly stopAt?: string;
}

/**
 * 逐级向上查找 Git 仓库。
 *
 * @param projectDir - 作品目录（绝对路径，POSIX 风格）。
 * @param probe - 文件系统探测。
 * @param options - 查找边界。
 * @returns 识别结果。
 */
export const detectGitProject = (
    projectDir: string,
    probe: GitProbe,
    options: DetectOptions = {}
): GitProject => {
    let dir: string | null = normalize(projectDir);
    while (dir !== null) {
        const gitPath = join(dir, '.git');
        if (probe.isDirectory(gitPath)) {
            return {kind: 'git', root: dir, branch: readBranch(probe, join(gitPath, 'HEAD')), pointer: 'directory'};
        }
        if (probe.readText(gitPath) !== null) {
            // 工作树 / 子模块：`.git` 是一个指向真实仓库的文本文件。
            return {kind: 'git', root: dir, branch: null, pointer: 'file'};
        }
        if (options.stopAt !== undefined && samePath(dir, options.stopAt)) {
            return {kind: 'none'};
        }
        dir = parent(dir);
    }
    return {kind: 'none'};
};

/**
 * 读 `.git/HEAD` 里的分支名。
 *
 * @param probe - 文件系统探测。
 * @param headPath - HEAD 文件路径。
 * @returns 分支名；分离 HEAD 或读不到时为 `null`。
 */
const readBranch = (probe: GitProbe, headPath: string): string | null => {
    const text = probe.readText(headPath);
    if (text === null) {
        return null;
    }
    const match = /^ref:\s*refs\/heads\/(\S+)\s*$/m.exec(text);
    return match?.[1] ?? null;
};

/**
 * 规范化路径：去掉末尾斜杠。
 *
 * @param path - 原始路径。
 * @returns 规范化后的路径。
 */
const normalize = (path: string): string => {
    if (path === '/') {
        return path;
    }
    return path.replace(/\/+$/, '');
};

/**
 * 拼接路径。
 *
 * @param dir - 目录。
 * @param name - 子项。
 * @returns 路径。
 */
const join = (dir: string, name: string): string => (dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`);

/**
 * 取父目录。
 *
 * @param path - 路径。
 * @returns 父目录；已在根时返回 `null`。
 */
const parent = (path: string): string | null => {
    if (path === '/' || path === '') {
        return null;
    }
    const index = path.lastIndexOf('/');
    if (index <= 0) {
        return '/';
    }
    return path.slice(0, index);
};

/**
 * 两个路径是否指向同一目录（按字符串比较，调用方保证同一风格）。
 *
 * @param left - 路径。
 * @param right - 路径。
 * @returns 是否相同。
 */
const samePath = (left: string, right: string): boolean => normalize(left) === normalize(right);
