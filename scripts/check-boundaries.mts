// 包边界守卫：替代原先由 eslint-plugin-boundaries 承担的两类检查。
//
// 为什么需要独立脚本：oxlint 不实现 eslint-plugin-boundaries（它的 JS 插件层
// 不暴露模块解析器），也没有实现 no-restricted-imports。而"域包之间不许互相
// 依赖""组件不许直连 Tauri"这两条是架构约束，不能只靠约定。
//
// 检查三类：
// 1. package.json 依赖方向：packages/ 下的域包不得依赖其它 @tesslo 包；
// 2. Tauri 入口唯一：@tauri-apps/* 只允许 packages/platform-adapter 声明；
// 3. 源码跨包引用：相对 import 不得跳出本包根目录；非 platform-adapter 不得
//    直接 import @tauri-apps。
//
// 未声明的依赖由 pnpm 的 isolated 链接器在编译期拦住，本脚本只管"声明了但方向不对"和"用相对路径绕过依赖
// 声明"两种漏网情况。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

/**
 * 仓库根目录（本脚本位于 scripts/ 下）。
 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/**
 * 参与边界检查的顶层目录。
 */
const WORKSPACE_DIRS = ['packages', 'apps'];
// 只约束运行时绑定 @tauri-apps/api；@tauri-apps/cli 是构建工具，任何包都可有。
/**
 * Tauri 运行时绑定的依赖前缀。
 */
const TAURI_RUNTIME_PREFIX = '@tauri-apps/api';
/**
 * 唯一允许声明与使用运行时绑定的包（仓库相对路径）。
 */
const TAURI_OWNER = 'packages/platform-adapter';
/**
 * 产品源码目录名；测试目录可以引用仓库级共享夹具，不在越界检查范围内。
 */
const SOURCE_DIR = 'src';
/**
 * 域包之间允许的内部依赖（当前为零：域包彼此独立）。
 */
const DOMAIN_PACKAGE_PREFIXES = ['@tesslo/'];
/**
 * 遍历源码时跳过的目录名。
 */
const SKIP_DIRS = new Set([
    'node_modules',
    'dist',
    'build',
    'target',
    'gen',
    'public',
    'oh_modules'
]);
/**
 * 视为源码的后缀（.vue 只看 script 里的 import，整体扫描足够）。
 */
const SOURCE_EXTENSIONS = new Set(['.ts', '.mts', '.tsx', '.js', '.mjs', '.vue']);
/**
 * 从三种 import 写法里取模块说明符。
 */
const IMPORT_PATTERN = /(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;

/**
 * 一条边界违规。
 */
interface Violation {
    /**
     * 相对于仓库根的文件或包路径。
     */
    readonly file: string;
    /**
     * 人读的违规原因。
     */
    readonly reason: string;
}

/**
 * 列出目录下的包目录（含 package.json 的直属子目录）。
 *
 * @param rootDir - 仓库根。
 * @returns 包目录的绝对路径。
 */
function listPackageDirs(rootDir: string): string[] {
    const dirs: string[] = [];
    for (const workspaceDir of WORKSPACE_DIRS) {
        const abs = path.join(rootDir, workspaceDir);
        if (!fs.existsSync(abs)) {
            continue;
        }
        for (const entry of fs.readdirSync(abs, {withFileTypes: true})) {
            if (!entry.isDirectory()) {
                continue;
            }
            const pkgDir = path.join(abs, entry.name);
            if (fs.existsSync(path.join(pkgDir, 'package.json'))) {
                dirs.push(pkgDir);
            }
        }
    }
    return dirs;
}

/**
 * 读取 package.json，读不到视为空对象。
 *
 * @param pkgDir - 包目录绝对路径。
 * @returns 解析后的包描述。
 */
function readManifest(pkgDir: string): Record<string, unknown> {
    const file = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(file)) {
        return {};
    }
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
}

/**
 * 取包声明里出现过的全部依赖名（dependencies + devDependencies）。
 *
 * @param manifest - 包描述。
 * @returns 依赖名集合。
 */
function depsOf(manifest: Record<string, unknown>): string[] {
    const names: string[] = [];
    for (const field of ['dependencies', 'devDependencies']) {
        const group = manifest[field];
        if (group !== null && typeof group === 'object') {
            names.push(...Object.keys(group as Record<string, unknown>));
        }
    }
    return names;
}

/**
 * 把绝对路径转成仓库相对路径（统一用 /，便于比对与输出）。
 *
 * @param absPath - 绝对路径。
 * @returns 仓库相对路径。
 */
function toRepoPath(absPath: string): string {
    return path.relative(REPO_ROOT, absPath).split(path.sep).join('/');
}

/**
 * 递归收集目录下的源码文件。
 *
 * @param dir - 起始目录绝对路径。
 * @returns 源码文件绝对路径。
 */
function collectSources(dir: string): string[] {
    const files: string[] = [];
    if (!fs.existsSync(dir)) {
        return files;
    }
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name)) {
                files.push(...collectSources(path.join(dir, entry.name)));
            }
            continue;
        }
        if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
            files.push(path.join(dir, entry.name));
        }
    }
    return files;
}

/**
 * 取出一个源码文件里的全部 import 说明符。
 *
 * @param file - 源码文件绝对路径。
 * @returns 模块说明符。
 */
function importSpecifiers(file: string): string[] {
    const text = fs.readFileSync(file, 'utf8');
    const specifiers: string[] = [];
    for (const match of text.matchAll(IMPORT_PATTERN)) {
        const specifier = match[1];
        if (specifier !== undefined) {
            specifiers.push(specifier);
        }
    }
    return specifiers;
}

/**
 * 检查依赖方向与 Tauri 入口唯一性。
 *
 * @returns 违规列表。
 */
function checkManifests(): Violation[] {
    const violations: Violation[] = [];
    for (const pkgDir of listPackageDirs(REPO_ROOT)) {
        const pkgPath = toRepoPath(pkgDir);
        const isDomain = pkgPath.startsWith('packages/');
        const manifest = readManifest(pkgDir);
        for (const dep of depsOf(manifest)) {
            if (isDomain && DOMAIN_PACKAGE_PREFIXES.some(prefix => dep.startsWith(prefix))) {
                violations.push({
                    file: pkgPath,
                    reason: `域包不得依赖其它域包：${dep}`
                });
            }
            if (dep.startsWith(TAURI_RUNTIME_PREFIX) && pkgPath !== TAURI_OWNER) {
                violations.push({
                    file: pkgPath,
                    reason: `只有 ${TAURI_OWNER} 可以依赖 ${dep}`
                });
            }
        }
    }
    return violations;
}

/**
 * 检查源码是否越出本包根目录，或绕过依赖声明用相对路径访问别的包。
 *
 * @returns 违规列表。
 */
function checkSources(): Violation[] {
    const violations: Violation[] = [];
    for (const pkgDir of listPackageDirs(REPO_ROOT)) {
        const pkgPath = toRepoPath(pkgDir);
        for (const file of collectSources(path.join(pkgDir, SOURCE_DIR))) {
            const filePath = toRepoPath(file);
            for (const specifier of importSpecifiers(file)) {
                if (specifier.startsWith(TAURI_RUNTIME_PREFIX) && pkgPath !== TAURI_OWNER) {
                    violations.push({
                        file: filePath,
                        reason: `只有 ${TAURI_OWNER} 可以 import ${specifier}`
                    });
                }
                if (!specifier.startsWith('.')) {
                    continue;
                }
                const resolved = path.resolve(path.dirname(file), specifier);
                if (!resolved.startsWith(pkgDir + path.sep)) {
                    violations.push({
                        file: filePath,
                        reason: `相对 import 越出包目录：${specifier}`
                    });
                }
            }
        }
    }
    return violations;
}

const VIOLATIONS = [...checkManifests(), ...checkSources()];
if (VIOLATIONS.length > 0) {
    for (const violation of VIOLATIONS) {
        console.error(`${violation.file}: ${violation.reason}`);
    }
    console.error(`\n边界检查失败：${VIOLATIONS.length} 处违规`);
    process.exit(1);
}
console.log(`边界检查通过：${listPackageDirs(REPO_ROOT).length} 个包`);
