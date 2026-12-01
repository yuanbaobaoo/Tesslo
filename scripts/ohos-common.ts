import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {type SpawnSyncOptions, type SpawnSyncReturns, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

import JSON5 from 'json5';

// 仓库与产物路径约定（rawfile、dist 均为构建生成物，不入库）
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// OHOS Native SDK 解析结果：root 为 sdk 根，nativeRoot 已按新旧布局收敛
export interface OhosNativeSdk {
    root: string;
    nativeRoot: string;
}

// resolveToolchain 的返回：CLT 根、关键工具路径与注入好的 hvigor 构建环境
export interface Toolchain {
    root: string;
    // hvigor 调用形态：command + 前置参数。unix 是 [bin/hvigorw]；win32 优先
    // [node, hvigor/bin/hvigorw.js]（CLT 垫片 hvigorw.bat 的规范直调形态），
    // 布局缺失时回退 [bin/hvigorw.bat]（spawn 层自动经 cmd 启动）
    hvigorCommand: string[];
    hdc: string;
    javaHome: string | null;
    env: NodeJS.ProcessEnv;
}

// createPrompts 的返回：TTY/管道两用的行问答接口
export interface Prompts {
    line(prompt: string): Promise<string>;
    password(prompt: string): Promise<string>;
    close(): void;
}

// hvigor 打包模式：hap 产出可单装的 HAP，app 产出上架用 App 包
export type PackageMode = 'hap' | 'app';

// buildPackage 入参
export interface PackageOptions {
    build?: boolean;
    signed?: boolean;
    mode?: PackageMode;
    product?: string;
    // 仅 product=dev 的签名构建：强制重新生成调试签名（devecocli --force）
    resign?: boolean;
    // 签名确实需要生成时先引导登录华为账号（仅 dev:ohos 传入 true，其它入口不开启）
    allowLogin?: boolean;
}

// 打包产物与所用工具链
export interface PackageResult {
    artifact: string;
    toolchain: Toolchain;
}

// 加载仓库根目录的 .env 文件（可选）。已存在的环境变量优先，不会被覆盖。
// 加载顺序：真实环境变量 > .env（用户显式声明） > .env.toolchain（env.mjs 生成）。
// 支持的变量见 .env.example：
//   DEVECO_CLI_CLT_PATH / OHOS_SDK_ROOT / DOTNET_ROOT / JAVA_HOME
//   OHOS_NET_RUNTIME_PACK / TESSLO_TOOLS_BASE_URL
function loadDotEnv(fileName: string): void {
    const envPath = path.join(repoRoot, fileName);
    if (!fs.existsSync(envPath)) return;
    for (const line of fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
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
        if (!(key in process.env)) process.env[key] = value;
    }
}
loadDotEnv('.env');
loadDotEnv('.env.toolchain');

// HAP 工程根（hvigor 工作目录）
export const appRoot = path.join(repoRoot, 'apps/desktop/gen/ohos');
export const hapRoot = appRoot;
// 离线编辑器源码与 webpack 产物
export const webRoot = path.join(repoRoot, 'apps/ui/dist');
export const webDist = webRoot;
// HAP 内置资源目录（构建时生成，不入库）
export const rawfileRoot = path.join(appRoot, 'entry/src/main/resources/rawfile');
// 已入库的离线媒体库源目录（硬链接进 rawfile）
export const mediaFetched = path.join(repoRoot, 'packages/assets/library');
// 设备上应用包名与入口 Ability（hdc 启动/卸载用）
export const bundleName = 'com.tesslo.desktop';
// 调试身份（dev product）的包名：独立于正式版，可同机共存。须与
// build-profile.template.json5 里 dev product 的 bundleName 一致（ensureDevProduct 校验）
export const devBundleName = 'com.tesslo.desktop';
export const abilityName = 'EntryAbility';

// Windows 下 npm 系入口是 .cmd，spawnSync 需要显式带后缀
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

/**
 * 统一的 spawn 目标：win32 下 .cmd/.bat 批处理只能经 cmd.exe 启动（Node 对 CVE-2024-27980 的修复禁用了直启，否则抛
 * EINVAL），此时合成单条命令行并开 shell；其余平台与普通可执行文件原样返回。批处理路径只用于参数固定的调用 （脚本名等）；带空格/括号的参数（如 --os-version）一律走
 * node 直调 入口，不经此分支。
 *
 * @param command - 可执行文件或批处理路径
 * @param args - 参数列表
 * @param platform - 平台标识（便于单测注入）
 * @returns SpawnSync 的 command/args/shell 三元组
 */
export function prepareSpawn(
    command: string,
    args: string[],
    platform: NodeJS.Platform = process.platform
): {command: string; args: string[]; shell: boolean} {
    if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(command)) {
        return {command, args, shell: false};
    }
    // cmd 元字符（空格、括号、& 等）需要引号包裹；本仓调用参数受控，无未受信输入
    const quote = (value: string): string => (/[\s&()^"%]/.test(value) ? `"${value}"` : value);
    return {
        command: [quote(command), ...args.map(quote)].join(' '),
        args: [],
        shell: true
    };
}

/**
 * 在目录下按候选顺序探测可执行文件（win32 需要 .exe/.bat 形态，unix 用原始名）。
 *
 * @param dir - 探测目录
 * @param names - 文件名候选（按优先级）
 * @returns 第一个存在的完整路径；都不存在返回 null
 */
export function firstExecutable(dir: string, names: string[]): string | null {
    for (const name of names) {
        const full = path.join(dir, name);
        if (fs.existsSync(full)) return full;
    }
    return null;
}

/**
 * 同步执行命令并继承输出；非零退出码直接抛错中止构建。win32 下的批处理 （.cmd/.bat）经 prepareSpawn 自动转为 cmd.exe 启动。
 *
 * @param command - 可执行文件
 * @param args - 参数列表
 * @param options - SpawnSync 透传选项
 * @returns SpawnSync 结果（status/stderr 等）
 */
export function run(
    command: string,
    args: string[],
    options: SpawnSyncOptions = {}
): SpawnSyncReturns<string | Buffer> {
    const target = prepareSpawn(command, args);
    const {shell} = target;
    const result = spawnSync(target.command, target.args, {stdio: 'inherit', shell, ...options});
    if (result.status !== 0) {
        throw new Error(`${command} ${args.join(' ')} failed with exit code ${result.status}`);
    }
    return result;
}

/**
 * 同步执行并捕获 stdout；失败返回空串（用于探测类命令）。
 *
 * @param command - 可执行文件
 * @param args - 参数列表
 * @returns 去除首尾空白后的 stdout；非零退出码返回空串
 */
export function capture(command: string, args: string[]): string {
    const target = prepareSpawn(command, args);
    const result = spawnSync(target.command, target.args, {encoding: 'utf-8', shell: target.shell});
    return result.status === 0 ? result.stdout.trim() : '';
}

/**
 * 在仓库根目录执行 pnpm 脚本。
 *
 * @param args - 脚本名与参数
 * @param options - SpawnSync 透传选项
 * @returns SpawnSync 结果
 */
export function runPnpm(
    args: string[],
    options: SpawnSyncOptions = {}
): SpawnSyncReturns<string | Buffer> {
    return run(pnpm, args, {cwd: repoRoot, ...options});
}

/**
 * 提取错误信息文本：catch 的 error 是 unknown，各入口脚本的统一出口格式。
 *
 * @param error - Catch 捕获的对象
 * @returns Error.message 或字符串化结果
 */
export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

// PATH 上的可执行文件定位：unix 用 command -v，win32 用系统内置 where（可能
// 多处命中，取第一行）；where 对无扩展名目标需按 PATHEXT 形态分别探测
function whichOnPath(name: string): string {
    if (process.platform === 'win32') {
        const hits = [name, `${name}.bat`, `${name}.cmd`, `${name}.exe`]
            .map(candidate => capture('where', [candidate]))
            .filter(output => output.length > 0);
        return hits[0]?.split(/\r?\n/)[0] ?? '';
    }
    return capture('sh', ['-c', `command -v ${name}`]);
}

// CLT 位置解析（与 env.mjs 同一套链，不做任何机器路径猜测）：
// 1. DEVECO_CLI_CLT_PATH（devecocli 标准变量；真实环境变量或 .env 显式声明）
// 2. PATH 反推：hvigorw 位于 <clt>/bin，hdc 位于 <clt>/sdk/default/openharmony/toolchains
// 3. .toolchain/command-line-tools（env.mjs 自愈安装的约定落点）
function commandLineToolCandidates(): string[] {
    const candidates: string[] = [];
    if (process.env.DEVECO_CLI_CLT_PATH) {
        candidates.push(process.env.DEVECO_CLI_CLT_PATH);
    }
    const hvigorw = whichOnPath('hvigorw');
    if (hvigorw) candidates.push(path.resolve(path.dirname(hvigorw), '..'));
    const hdc = whichOnPath('hdc');
    if (hdc) candidates.push(path.resolve(path.dirname(hdc), '../../../..'));
    candidates.push(path.join(repoRoot, '.toolchain/command-line-tools'));
    return candidates;
}

// Native SDK 锚点（新旧 SDK 布局两种位置）
function hasNativeSdkAnchor(root: string): boolean {
    return (
        fs.existsSync(path.join(root, 'openharmony/native/oh-uni-package.json')) ||
        fs.existsSync(path.join(root, 'native/oh-uni-package.json'))
    );
}

/**
 * 解析 OHOS Native SDK 根（openharmony 交叉工具链），供 build:link:csharp 使用。 候选链：OHOS_SDK_ROOT 显式声明 → CLT
 * 根推导（<clt>/sdk/default）。 与 CLT 同理不做机器路径猜测。
 *
 * @returns SDK 根与 native 子目录；找不到返回 null，由调用方给出设置指引
 */
export function resolveOhosNativeSdk(): OhosNativeSdk | null {
    const candidates: string[] = [];
    if (process.env.OHOS_SDK_ROOT) candidates.push(process.env.OHOS_SDK_ROOT);
    for (const clt of commandLineToolCandidates()) {
        candidates.push(path.join(clt, 'sdk/default'));
    }
    const root = candidates.find(hasNativeSdkAnchor);
    if (!root) return null;
    return {
        root,
        // SDK 新旧布局兼容：native 可能在 openharmony/ 下或直接在根下
        nativeRoot: fs.existsSync(path.join(root, 'openharmony/native'))
            ? path.join(root, 'openharmony/native')
            : path.join(root, 'native')
    };
}

/**
 * 定位 OHOS 命令行工具链与 JDK，返回 hvigor/hdc 调用形态和注入好的构建环境变量。 可执行文件按候选链探测（win32 带 .exe/.bat 形态），不依赖单机布局。
 *
 * @returns 工具链路径与构建环境；找不到时抛错并给出设置指引
 */
export function resolveToolchain(): Toolchain {
    // CLT 根锚点：bin/hvigorw（bash 垫片，两种平台的发行包都带）
    const root = commandLineToolCandidates().find(candidate =>
        fs.existsSync(path.join(candidate, 'bin/hvigorw'))
    );
    if (!root) {
        throw new Error(
            'OHOS command-line-tools not found. Set DEVECO_CLI_CLT_PATH ' +
                '(in .env or environment), run `pnpm env:install clt`, or put hvigorw on PATH.'
        );
    }
    const hdc = firstExecutable(path.join(root, 'sdk/default/openharmony/toolchains'), [
        'hdc',
        'hdc.exe'
    ]);
    if (!hdc)
        throw new Error(
            `hdc not found under ${path.join(root, 'sdk/default/openharmony/toolchains')}`
        );
    // hvigor 启动形态：unix 用 bin/hvigorw 垫片（现行为）；win32 优先 node 直调
    // hvigor/bin/hvigorw.js（hvigorw.bat 的规范形态，参数不经 shell），垫片布局
    // 缺失时回退 bin/hvigorw.bat（spawn 层自动经 cmd 启动）
    const hvigorJs = path.join(root, 'hvigor/bin/hvigorw.js');
    const hvigorCommand =
        process.platform === 'win32'
            ? fs.existsSync(hvigorJs)
                ? [process.execPath, hvigorJs]
                : [path.join(root, 'bin/hvigorw.bat')]
            : [path.join(root, 'bin/hvigorw')];
    const javaCandidates = [
        process.env.JAVA_HOME,
        process.env.HOME && path.join(process.env.HOME, '.sdkman/candidates/java/21.0.11-tem'),
        process.env.HOME && path.join(process.env.HOME, '.sdkman/candidates/java/current')
    ].filter((candidate): candidate is string => Boolean(candidate));
    const javaHome =
        javaCandidates.find(candidate =>
            firstExecutable(path.join(candidate, 'bin'), ['java', 'java.exe'])
        ) ?? null;
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        DEVECO_SDK_HOME: path.join(root, 'sdk'),
        PATH: [
            javaHome && path.join(javaHome, 'bin'),
            path.join(root, 'bin'),
            path.join(root, 'sdk/default/openharmony/toolchains'),
            process.env.PATH
        ]
            .filter((entry): entry is string => Boolean(entry))
            .join(path.delimiter)
    };
    if (javaHome) env.JAVA_HOME = javaHome;
    return {root, hvigorCommand, hdc, javaHome, env};
}

/**
 * 解析 hdc list targets 输出，过滤表头与 empty 占位，返回设备序列号列表。
 *
 * @param hdc - Hdc 可执行文件路径
 * @returns 设备序列号列表
 */
export function listDevices(hdc: string): string[] {
    const output = capture(hdc, ['list', 'targets']);
    return output
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line.length > 0 && !line.startsWith('[') && !/^empty$/i.test(line));
}

// 整目录复制（web/dist -> rawfile 等生成物场景）
function copyDir(source: string, target: string): void {
    fs.cpSync(source, target, {recursive: true});
}

// 硬链接失败（跨文件系统、Windows 权限、文件系统不支持）时回退为真实复制
function linkOrCopy(source: string, target: string): void {
    fs.mkdirSync(path.dirname(target), {recursive: true});
    try {
        fs.linkSync(source, target);
    } catch {
        // 跨文件系统、Windows 权限或文件系统不支持硬链接时回退为真实复制。
        fs.copyFileSync(source, target);
    }
}

// 把离线素材以硬链接方式铺进 rawfile：不产生第二份数据。
// rawfile 在 hvigor 打包期间只读；不要在 rawfile 内原地修改素材，
// 否则硬链接会同时改到离线素材源文件。
function linkDir(source: string, target: string): void {
    fs.mkdirSync(target, {recursive: true});
    for (const entry of fs.readdirSync(source, {withFileTypes: true})) {
        const from = path.join(source, entry.name);
        const to = path.join(target, entry.name);
        if (entry.isDirectory()) linkDir(from, to);
        else if (entry.isFile()) linkOrCopy(from, to);
        else fs.cpSync(from, to, {recursive: true});
    }
}

// 删除目录树下所有 .map：rawfile 随 HAP 发布，不需要 sourcemap
function removeMaps(dir: string): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) removeMaps(full);
        else if (entry.isFile() && entry.name.endsWith('.map')) fs.rmSync(full);
    }
}

/**
 * 确保 dist 里有编辑器产物；缺产物或强制 build 时先跑 build:editor + build:web。
 *
 * @param opts.build - True 时强制重建编辑器产物
 */
export function ensureEditorBuild({build = false}: {build?: boolean} = {}): void {
    if (build || !fs.existsSync(path.join(webDist, 'index.html'))) {
        runPnpm(['build:editor']);
        runPnpm(['build:web']);
    } else {
        // 复用已有 web/dist 时明确告警：源码改动不会自动生效（传 --build 强制重建）。
        // 2026-11-18 教训：dev:ohos 默认复用 dist，多次"部署验证"实际跑旧包，
        // 导致回归结论失真（Blocks ref 回归被漏检）。
        console.warn(
            '[ohos] reusing existing web/dist — source changes are NOT included; pass --build to rebuild'
        );
    }
    if (!fs.existsSync(path.join(webDist, 'index.html'))) {
        throw new Error('web editor bundle is missing; run pnpm build:ui');
    }
}

/**
 * 重建 rawfile：dist 全量拷入 + 离线媒体硬链接铺入 + 清 sourcemap。
 */
export function stageWebPayload(): void {
    fs.rmSync(rawfileRoot, {recursive: true, force: true});
    fs.mkdirSync(rawfileRoot, {recursive: true});
    copyDir(webDist, rawfileRoot);
    fs.mkdirSync(path.join(rawfileRoot, 'static'), {recursive: true});
    if (fs.existsSync(mediaFetched)) {
        linkDir(mediaFetched, path.join(rawfileRoot, 'static/fetched'));
    } else {
        console.warn(
            '[ohos] packages/assets/library is missing; the offline library will be empty'
        );
    }
    removeMaps(rawfileRoot);
}

/**
 * 校验 C# Link 两个 .so 已部署到 entry/libs；缺失时提示先跑 build:link:csharp。
 */
export function ensureLink(): void {
    const dir = path.join(hapRoot, 'entry/libs/arm64-v8a');
    for (const name of ['libtesslolink.so', 'ScratchLinkOhos.so']) {
        if (!fs.existsSync(path.join(dir, name))) {
            throw new Error(`${name} is missing; 先构建桌面壳`);
        }
    }
}

/**
 * 自恢复版 ensureLink：.so 被 gitignore，新克隆必然缺失，此时自动补跑 build:link:csharp（其自身会先走 env.mjs ensure --for link
 * 自愈工具链）。
 */
export function ensureLinkOrBuild(): void {
    const dir = path.join(hapRoot, 'entry/libs/arm64-v8a');
    const missing = ['libtesslolink.so', 'ScratchLinkOhos.so'].filter(
        name => !fs.existsSync(path.join(dir, name))
    );
    if (!missing.length) return;
    console.log(`[ohos] ${missing.join('、')} 缺失；自动执行 pnpm build:ohos`);
    runPnpm(['build:link:csharp']);
    ensureLink();
}

/**
 * 保证 build-profile.json5 存在：没有本地配置时从模板复制。
 */
export function ensureProfile(): void {
    const profile = path.join(hapRoot, 'build-profile.json5');
    if (fs.existsSync(profile)) return;
    const template = path.join(hapRoot, 'build-profile.template.json5');
    if (!fs.existsSync(template)) {
        throw new Error('build-profile.template.json5 is missing');
    }
    fs.copyFileSync(template, profile);
}

// build-profile.json5 中本脚本读写的结构；其余字段经 JSON5 往返原样保留
interface BuildProduct {
    name: string;
    bundleName?: string;
    signingConfig?: string;
    [key: string]: unknown;
}

interface BuildSigningConfig {
    name: string;
    material?: {certpath?: string; profile?: string; storeFile?: string; [key: string]: unknown};
    [key: string]: unknown;
}

interface BuildModuleTarget {
    name: string;
    [key: string]: unknown;
}

interface BuildProfile {
    app: {
        products?: BuildProduct[];
        signingConfigs?: BuildSigningConfig[];
        [key: string]: unknown;
    };
    modules?: Array<{name: string; targets?: BuildModuleTarget[]; [key: string]: unknown}>;
    [key: string]: unknown;
}

// p7b 内嵌 JSON 中与调试签名有效性相关的字段（JSON.parse 结果按此断言）
interface RawDebugProfile {
    'bundle-info'?: {'bundle-name'?: string};
    validity?: {'not-after'?: number};
    'debug-info'?: {'device-ids'?: string[]};
}

// 调试 profile 的有效性信息
interface DebugProfileInfo {
    bundleName: string | null;
    // 失效时间（秒级时间戳），缺失为 null
    notAfter: number | null;
    // 已授权设备的 UDID（统一大写）
    deviceIds: string[];
}

// 本机构建配置（gitignored）、其模板与 App 级配置
const buildProfilePath = path.join(hapRoot, 'build-profile.json5');
const buildProfileTemplatePath = path.join(hapRoot, 'build-profile.template.json5');

// 解析 build-profile（本机文件或模板）
function readBuildProfile(file: string): BuildProfile {
    return JSON5.parse<BuildProfile>(fs.readFileSync(file, 'utf8'));
}

/**
 * 把模板里的 dev product 与 entry 的 dev target 补进构建配置（原地修改），并校验 dev product 的包名。已存在的条目保持原样（含 devecocli
 * 回填的 signingConfig）。
 *
 * @param profile - 本机 build-profile 解析结果
 * @param template - Build-profile 模板解析结果
 * @returns 补入的条目说明；已齐全时为空数组
 */
export function mergeDevProduct(profile: BuildProfile, template: BuildProfile): string[] {
    const devProduct = template.app.products?.find(item => item.name === 'dev');
    const devTarget = template.modules
        ?.find(item => item.name === 'entry')
        ?.targets?.find(item => item.name === 'dev');
    if (!devProduct || !devTarget) {
        throw new Error('build-profile.template.json5 缺少 dev product 或 entry 的 dev target');
    }
    const entry = profile.modules?.find(item => item.name === 'entry');
    if (!entry) throw new Error('build-profile.json5: modules 里没有 entry 模块');
    const products = (profile.app.products ??= []);
    const targets = (entry.targets ??= []);
    const added: string[] = [];
    if (!products.some(item => item.name === 'dev')) {
        products.push(devProduct);
        added.push('dev product');
    }
    if (!targets.some(item => item.name === 'dev')) {
        targets.push(devTarget);
        added.push('entry 的 dev target');
    }
    const devName = products.find(item => item.name === 'dev')?.bundleName;
    if (devName !== devBundleName) {
        throw new Error(
            `build-profile.json5 中 dev product 的包名是 ${devName}，应为 ${devBundleName}`
        );
    }
    return added;
}

/**
 * 本机 build-profile.json5 补齐 dev 定义。本机配置被 gitignore，早于模板改动生成的 那份不会自动带上 dev
 * product/target：缺失时从模板补入（JSON5 序列化，与 devecocli 回写同一格式）；已齐全时不改文件。
 */
export function ensureDevProduct(): void {
    ensureProfile();
    const profile = readBuildProfile(buildProfilePath);
    const added = mergeDevProduct(profile, readBuildProfile(buildProfileTemplatePath));
    if (added.length) {
        fs.writeFileSync(buildProfilePath, JSON5.stringify(profile, null, 2));
        console.log(`[ohos] build-profile.json5 已从模板补齐：${added.join('、')}`);
    }
}

/**
 * 读取调试 profile（p7b）内嵌的 JSON：PKCS#7 的 content 是连续的 JSON 字节， 从首个 `{"` 起按引号感知的括号配对截取（与 devecocli
 * 的提取方式一致）。
 *
 * @param file - .p7b 路径
 * @returns 包名、失效时间与已授权设备；无法解析返回 null
 */
export function readDebugProfile(file: string): DebugProfileInfo | null {
    const raw = fs.readFileSync(file, 'latin1');
    const start = raw.indexOf('{"');
    if (start === -1) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < raw.length; i++) {
        const ch = raw[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
        } else if (ch === '"') {
            inString = true;
        } else if (ch === '{') {
            depth++;
        } else if (ch === '}' && --depth === 0) {
            try {
                const json = JSON.parse(raw.slice(start, i + 1)) as RawDebugProfile;
                return {
                    bundleName: json['bundle-info']?.['bundle-name'] ?? null,
                    notAfter: json.validity?.['not-after'] ?? null,
                    deviceIds: (json['debug-info']?.['device-ids'] ?? []).map(id =>
                        id.toUpperCase()
                    )
                };
            } catch {
                return null;
            }
        }
    }
    return null;
}

// 设备 UDID（调试 profile 按 UDID 授权设备）；查询失败返回 null
export function assertProduct(name: string): void {
    // 名字会进入正则，限定安全字符集
    if (!/^[A-Za-z0-9_-]+$/.test(name)) {
        throw new Error(`invalid product name: ${name}（仅允许字母、数字、下划线、连字符）`);
    }
    ensureProfile();
    const text = fs.readFileSync(path.join(hapRoot, 'build-profile.json5'), 'utf8');
    const start = text.indexOf('products: [');
    if (start === -1) throw new Error('build-profile.json5: products 未找到');
    const close = text.indexOf('\n    ],', start);
    const region = close === -1 ? text.slice(start) : text.slice(start, close);
    if (!new RegExp(`name:\\s*'${name}'`).test(region)) {
        throw new Error(
            `product '${name}' 未在 build-profile.json5 的 products 里声明` +
                '（模块 targets 的 applyToProducts 也要包含它）；见 docs/release-signing.md'
        );
    }
}

/**
 * 定位 keytool（生成密钥库/CSR 用），供 signing:keygen。
 *
 * @returns Keytool 路径（win32 带 .exe 形态）；工具链缺失时返回 null
 */
export function findKeytool(): string | null {
    try {
        const {javaHome} = resolveToolchain();
        return (
            (javaHome && firstExecutable(path.join(javaHome, 'bin'), ['keytool', 'keytool.exe'])) ||
            null
        );
    } catch {
        return null;
    }
}

// readline 的 _writeToOutput 是未公开 API（类型声明缺失）：断言到局部接口使用。
// 边界明确且仅用于静默回显，属允许的跨边界断言
type EchoControllable = readline.Interface & {_writeToOutput: (chunk: string) => void};

// 基于 line 事件队列的问答：连续 rl.question() 在非 TTY 输入下会丢弃已缓冲的行
// （answer 后接口 pause，longstanding 行为），事件队列则逐行消费，TTY 与管道
// 喂入都可靠。静默输入用 _writeToOutput 屏蔽回显，回车换行由我们补写。
export function createPrompts(): Prompts {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    }) as EchoControllable;
    const write = rl._writeToOutput.bind(rl);
    const buffered: string[] = [];
    const waiters: Array<(answer: string) => void> = [];
    rl.on('line', answer => {
        const waiter = waiters.shift();
        if (waiter) waiter(answer);
        else buffered.push(answer);
    });
    // EOF（Ctrl-D/管道结束）：未完成的提问以空串收尾，由调用方校验报错
    rl.on('close', () => {
        while (waiters.length) waiters.shift()?.('');
    });
    const nextAnswer = (): Promise<string> => {
        const next = buffered.shift();
        if (next !== undefined) return Promise.resolve(next);
        return new Promise(resolve => waiters.push(resolve));
    };
    return {
        async line(prompt: string): Promise<string> {
            process.stdout.write(prompt);
            return (await nextAnswer()).trim();
        },
        async password(prompt: string): Promise<string> {
            process.stdout.write(prompt);
            rl._writeToOutput = () => {};
            const answer = await nextAnswer();
            rl._writeToOutput = write;
            process.stdout.write('\n');
            return answer;
        },
        close: () => rl.close()
    };
}

/**
 * 在产物目录里找 HAP（目录按 product 与模块 target 命名）；signed=true 时缺签名包 返回 null，绝不回退未签名包。
 *
 * @param opts.signed - True 只认签名包；false 优先未签名包
 * @param opts.product - Product 名（决定产物目录）
 * @returns 产物路径；不存在时返回 null
 */
