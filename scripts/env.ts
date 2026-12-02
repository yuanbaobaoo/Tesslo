#!/usr/bin/env node
// 环境体检入口：只做体检、不下载；工具链（HarmonyOS CLT / SDK / JDK）由使用者
// 自行安装。组件来源优先级：真实环境变量 > .env > PATH 推导。
//
// 显式声明（真实环境变量或 .env 里的 key）只校验、绝不修改：路径无效时硬报错
// 并指出是哪一行配置的问题。未声明时按候选链探测（PATH 反推），探测不到如实
// 报缺失，缺什么由使用者自己安装。
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// 组件解析状态：explicit=显式声明 detected=本机探测 derived=CLT/PATH 推导
// missing=未找到 explicit-invalid=声明路径无效
type ResolveState = 'explicit' | 'explicit-invalid' | 'detected' | 'derived' | 'missing';

// 带路径组件（clt/ohos-sdk）的解析结果
interface PathState {
    state: ResolveState;
    root: string | null;
    detail: string;
}

// JDK 前置依赖的解析结果
interface JdkState {
    ok: boolean;
    javaHome: string | null;
    detail: string;
}

// 仓库根
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 解析 .env 文件为 Map，不污染 process.env——显式声明与否必须与本机探测可区分。
 *
 * @param name - 仓库根下的文件名（.env）
 * @returns 键值 Map；文件不存在返回空 Map
 */
function parseEnvFile(name: string): Map<string, string> {
    const file = path.join(repoRoot, name);
    const map = new Map<string, string>();
    if (!fs.existsSync(file)) return map;
    for (const line of fs.readFileSync(file, 'utf-8').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        let value = trimmed.slice(eq + 1).trim();
        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }
        map.set(key, value);
    }
    return map;
}

const userEnv = parseEnvFile('.env');

/**
 * 读取组件的显式配置值：真实环境变量优先于 .env（CI 注入的变量视同显式）。
 *
 * @param key - 环境变量名
 * @returns 显式值；未声明返回 undefined
 */
function explicitValue(key: string): string | undefined {
    if (process.env[key] !== undefined) return process.env[key];
    return userEnv.get(key);
}

/**
 * 查 PATH 上的命令位置；探测失败返回空串。unix 用 command -v，win32 用系统 内置 where（无扩展名目标需按 PATHEXT 形态分别探测，可能多处命中取第一行）。
 *
 * @param name - 命令名
 * @returns 命令绝对路径；不在 PATH 上返回空串
 */
function commandOnPath(name: string): string {
    if (process.platform === 'win32') {
        const hits = [name, `${name}.bat`, `${name}.cmd`, `${name}.exe`]
            .map(candidate => capture('where', [candidate]))
            .filter(output => output.length > 0);
        return hits[0]?.split(/\r?\n/)[0] ?? '';
    }
    const result = spawnSync('sh', ['-c', `command -v ${name}`], {encoding: 'utf-8'});
    return result.status === 0 ? result.stdout.trim() : '';
}

/**
 * PATH 反推 CLT 根：hvigorw 位于 <clt>/bin，hdc 位于 <clt>/sdk/default/openharmony/toolchains（hdc 链也覆盖只装了
 * SDK、没装 CLT 的布局）。
 *
 * @returns 候选根目录列表
 */
function pathDerivedCltCandidates(): string[] {
    const candidates = [];
    const hvigorw = commandOnPath('hvigorw');
    if (hvigorw) candidates.push(path.resolve(path.dirname(hvigorw), '..'));
    const hdc = commandOnPath('hdc');
    if (hdc) candidates.push(path.resolve(path.dirname(hdc), '../../../..'));
    return candidates;
}

// 与 ohos-common.ts 的探测链保持一致，不做机器路径猜测：
// DEVECO_CLI_CLT_PATH 显式声明（devecocli 标准变量）→ PATH 反推
function cltCandidates(): string[] {
    return [explicitValue('DEVECO_CLI_CLT_PATH'), ...pathDerivedCltCandidates()].filter(
        (candidate): candidate is string => Boolean(candidate)
    );
}

/**
 * 解析 CLT 状态。sdkRoot 单独判定：link 构建只需要 Native SDK，hap/app 才需要 hvigorw。
 *
 * @returns 解析状态、根路径与说明
 */
function resolveClt(): PathState {
    const explicit = explicitValue('DEVECO_CLI_CLT_PATH');
    // 显式声明只校验声明路径本身——即使本机其他位置有可用安装，声明无效也必须报错，
    // 否则配置错误会被探测链静默掩盖
    if (explicit) {
        if (!fs.existsSync(path.join(explicit, 'bin/hvigorw'))) {
            return {
                state: 'explicit-invalid',
                root: null,
                detail: `DEVECO_CLI_CLT_PATH=${explicit} 下没有 bin/hvigorw`
            };
        }
        return {state: 'explicit', root: explicit, detail: '显式声明'};
    }
    const found = cltCandidates().find(candidate =>
        fs.existsSync(path.join(candidate, 'bin/hvigorw'))
    );
    if (found) return {state: 'detected', root: found, detail: '本机已安装'};
    return {state: 'missing', root: null, detail: '未找到 command-line-tools（使用者自行安装）'};
}

// Native SDK 有效性锚点：oh-uni-package.json（新旧 SDK 布局两种位置）
function hasSdkAnchor(root: string): boolean {
    return (
        fs.existsSync(path.join(root, 'openharmony/native/oh-uni-package.json')) ||
        fs.existsSync(path.join(root, 'native/oh-uni-package.json'))
    );
}

/**
 * 解析 OHOS Native SDK 根（openharmony 交叉工具链）。优先显式 OHOS_SDK_ROOT， 否则由 CLT 根或 PATH 上的 SDK
 * 工具（hvigorw/hdc）反推（sdk/default）。
 *
 * @param cltRoot - CLT 根（可为 null，仅影响推导候选）
 * @returns 解析状态、根路径与说明
 */
function resolveSdk(cltRoot: string | null): PathState {
    const explicit = explicitValue('OHOS_SDK_ROOT');
    // 与 CLT 同理：显式声明只校验声明路径本身
    if (explicit) {
        if (!hasSdkAnchor(explicit)) {
            return {
                state: 'explicit-invalid',
                root: null,
                detail: `OHOS_SDK_ROOT=${explicit} 下没有 native SDK`
            };
        }
        return {state: 'explicit', root: explicit, detail: '显式声明'};
    }
    // 推导候选：CLT 根优先；PATH 上只有 hdc（只装 SDK、没装 CLT）时也能反推出 sdk/default
    const derivedCandidates = [];
    if (cltRoot) derivedCandidates.push(path.join(cltRoot, 'sdk/default'));
    for (const candidate of pathDerivedCltCandidates()) {
        derivedCandidates.push(path.join(candidate, 'sdk/default'));
    }
    const derived = derivedCandidates.find(root => hasSdkAnchor(root));
    if (derived) {
        return {state: 'derived', root: derived, detail: '由 CLT 根 / PATH 反推'};
    }
    return {state: 'missing', root: null, detail: '未找到 Native SDK'};
}

/**
 * JDK 前置依赖：JAVA_HOME → sdkman → PATH。只探测、绝不下载。
 *
 * @returns 是否可用、JAVA_HOME 与说明
 */
function resolveJdk(): JdkState {
    const candidates = [
        explicitValue('JAVA_HOME'),
        process.env.HOME && path.join(process.env.HOME, '.sdkman/candidates/java/current')
    ].filter((candidate): candidate is string => Boolean(candidate));
    let javaHome =
        candidates.find(candidate => fs.existsSync(path.join(candidate, 'bin/java'))) ?? null;
    let javaBin = javaHome && path.join(javaHome, 'bin/java');
    if (!javaBin) {
        const onPath = capture('sh', ['-c', 'command -v java']);
        if (onPath) {
            javaBin = onPath;
            javaHome = path.resolve(path.dirname(onPath), '..');
        }
    }
    if (!javaBin) {
        return {
            ok: false,
            javaHome: null,
            detail: '未找到 java；hvigor 打包/签名需要 JDK（建议 Temurin 17+）：https://adoptium.net/'
        };
    }
    // 不变量：javaBin 存在时 javaHome 必已赋值（候选目录或 PATH 反推），兜底展示 bin 路径
    return {ok: true, javaHome, detail: javaHome ?? javaBin};
}

/**
 * 同步执行命令并捕获 stdout；失败返回空串（探测用）。
 *
 * @param command - 可执行文件
 * @param args - 参数列表
 * @returns 去除首尾空白后的 stdout；非零退出码返回空串
 */
function capture(command: string, args: string[]): string {
    const result = spawnSync(command, args, {encoding: 'utf8'});
    return result.status === 0 ? result.stdout.trim() : '';
}

/**
 * 汇总所有组件的体检表行。
 *
 * @returns 体检表行：组件名、解析状态、说明
 */
function collectStates(): string[][] {
    const clt = resolveClt();
    const sdk = resolveSdk(clt.root);
    const jdk = resolveJdk();
    return [
        ['clt', clt.state, clt.root || clt.detail],
        ['ohos-sdk', sdk.state, sdk.root || sdk.detail],
        ['jdk (前置)', jdk.ok ? 'ok' : 'missing', jdk.detail]
    ];
}

/**
 * Status 子命令：打印体检表。
 */
function cmdStatus(): void {
    console.log('\nTesslo 环境体检（详细规则见 docs/build.md）\n');
    for (const [name, state, detail] of collectStates()) {
        console.log(`  ${name.padEnd(14)} ${state.padEnd(15)} ${detail}`);
    }
    console.log('');
}

// ---------------------------------------------------------------------------
// CLI 解析：只有 status 一个子命令（体检）；本脚本不下载、不安装任何东西
// ---------------------------------------------------------------------------

const first = process.argv.slice(2).find(arg => !arg.startsWith('--'));
if (first !== undefined && first !== 'status') {
    console.error(`[env] 未知子命令：${first}（可用：status）`);
    process.exit(1);
}
cmdStatus();
