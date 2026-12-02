// 鸿蒙链路脚本（ohos:check / build / sign / run / release）的公共层。
//
// 构建引擎是壳工程方案：ohrs 把 Rust 壳交叉编译成 .so，hvigor 壳工程按 product
// 打包签名，不经过 Tauri CLI。本文件只做路径约定、环境拼装与薄封装；ohrs /
// hvigor / ohpm / hdc / devecocli 这些工具链原生能力一律直接调用工具本身。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {type SpawnSyncOptions, type SpawnSyncReturns, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

import JSON5 from 'json5';

// 仓库根、Tauri 应用根与鸿蒙宿主工程
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const appRoot = path.join(repoRoot, 'apps');
export const ohosProject = path.join(repoRoot, 'apps/ohos');
// 正式包名（与 AppScope/app.json5、tauri.conf.json 的 identifier 一致）
const bundleName = 'io.github.yuanbaobaoo.tesslo';
// dev product 的调试包名（与 build-profile 的 dev product 一致，可与正式版同机共存）
export const devBundleName = 'io.github.yuanbaobaoo.tesslo.dev';
// 应用入口 Ability（hdc aa start 用）
export const abilityName = 'EntryAbility';

/**
 * 加载仓库根 .env 到 process.env；真实环境变量优先，已被覆盖的键不再回填。
 */
function loadDotEnv(): void {
    const envPath = path.join(repoRoot, '.env');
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
loadDotEnv();

// 工具链解析结果：CLT 根、NDK 根、hdc 与注入好的构建环境
export interface OhosToolchain {
    /**
     * Command-line-tools 根目录（bin/hvigorw、bin/ohpm 所在）
     */
    cltRoot: string;
    /**
     * OHOS_NDK_HOME：<CLT>/sdk/default/openharmony（ohrs 交叉编译与 hvigor 都从这里找 SDK）
     */
    ndkHome: string;
    /**
     * Hdc 可执行文件（设备安装/调试）
     */
    hdc: string;
    /**
     * 注入 OHOS_NDK_HOME / DEVECO_SDK_HOME / PATH 后的子进程环境
     */
    env: NodeJS.ProcessEnv;
}

/**
 * 解析鸿蒙命令行工具链。CLT 根取自 DEVECO_CLI_CLT_PATH（真实环境变量 > .env）， 不做机器路径猜测；路径无效直接报错——工具链由使用者自行安装。
 *
 * @returns 工具链路径与拼好的子进程环境
 */
export function resolveOhosToolchain(): OhosToolchain {
    const cltRoot = process.env.DEVECO_CLI_CLT_PATH;
    if (!cltRoot || !fs.existsSync(path.join(cltRoot, 'bin/hvigorw'))) {
        throw new Error(
            `DEVECO_CLI_CLT_PATH 未配置或无效（需存在 bin/hvigorw）：${cltRoot ?? '未设置'}；` +
                '请自行安装 HarmonyOS Command Line Tools 并声明该变量（见 docs/build.md）'
        );
    }
    const ndkHome = path.join(cltRoot, 'sdk/default/openharmony');
    if (!fs.existsSync(ndkHome)) {
        throw new Error(`OHOS_NDK_HOME 应指向的目录不存在：${ndkHome}（CLT 安装不完整）`);
    }
    const hdc = path.join(ndkHome, 'toolchains/hdc');
    if (!fs.existsSync(hdc)) throw new Error(`hdc 不存在：${hdc}`);
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        // ohrs 交叉编译的 SDK 根（手工脚本时代的约定变量）
        OHOS_NDK_HOME: ndkHome,
        // hvigor 需要 DEVECO_SDK_HOME 定位 SDK；与 devecocli / DevEco 的约定一致
        DEVECO_SDK_HOME: path.join(cltRoot, 'sdk'),
        // hvigorw / ohpm 从 CLT bin 调用；PATH 前置以便其内部再派生工具
        PATH: `${path.join(cltRoot, 'bin')}:${process.env.PATH ?? ''}`
    };
    return {cltRoot, ndkHome, hdc, env};
}

/**
 * 校验 ohrs 在 PATH 上（Rust 壳交叉编译工具，ohos-rs 提供）；缺失时报错并指向安装命令，不自动安装。
 *
 * @returns Ohrs 绝对路径
 */
export function requireOhrs(): string {
    const ohrs = capture('sh', ['-c', 'command -v ohrs']);
    if (!ohrs) {
        throw new Error(
            'ohrs 不在 PATH 上；先 `cargo install ohrs` 安装（ohos-rs 的鸿蒙构建工具）'
        );
    }
    return ohrs;
}

/**
 * 同步执行命令并继承输出；非零退出码抛错中止。
 *
 * @param command - 可执行文件
 * @param args - 参数列表
 * @param options - SpawnSync 透传选项（cwd / env 等）
 * @returns SpawnSync 结果
 */
export function run(
    command: string,
    args: string[],
    options: SpawnSyncOptions = {}
): SpawnSyncReturns<string | Buffer> {
    const result = spawnSync(command, args, {stdio: 'inherit', ...options});
    if (result.status !== 0) {
        throw new Error(`${command} ${args.join(' ')} 退出码 ${result.status}`);
    }
    return result;
}

// capture 的缓冲上限：hilog 转储（按 pid 过滤后）可达数百 KB，默认 1MB 余量不足
const CAPTURE_MAX_BUFFER = 64 * 1024 * 1024;

/**
 * 同步执行命令并捕获 stdout；失败返回空串（探测类命令用）。
 *
 * @param command - 可执行文件
 * @param args - 参数列表
 * @returns 去除首尾空白后的 stdout；非零退出码返回空串
 */
export function capture(command: string, args: string[]): string {
    const result = spawnSync(command, args, {encoding: 'utf8', maxBuffer: CAPTURE_MAX_BUFFER});
    return result.status === 0 ? result.stdout.trim() : '';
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

/**
 * 解析 hdc list targets 输出，过滤表头与 empty 占位，返回设备序列号列表。
 *
 * @param hdc - Hdc 可执行文件路径
 * @returns 已连接设备的序列号列表
 */
export function listDevices(hdc: string): string[] {
    const output = capture(hdc, ['list', 'targets']);
    return output
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line.length > 0 && !line.startsWith('[') && !/^empty$/i.test(line));
}

/**
 * 计算文件 SHA-256。
 *
 * @param file - 目标文件
 * @returns Hex 摘要
 */
function sha256File(file: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        fs.createReadStream(file)
            .on('data', chunk => hash.update(chunk))
            .on('end', () => resolve(hash.digest('hex')))
            .on('error', reject);
    });
}

/**
 * 递归计算文件或目录树的字节数（目录形态的产物也可能出现）。
 *
 * @param target - 文件或目录
 * @returns 字节数
 */
function pathSize(target: string): number {
    const stat = fs.statSync(target);
    if (!stat.isDirectory()) return stat.size;
    let total = 0;
    for (const entry of fs.readdirSync(target, {withFileTypes: true})) {
        total += pathSize(path.join(target, entry.name));
    }
    return total;
}

// 人类可读的体积单位阈值（1 MiB 以上用 MB，否则 KB）
const MIB = 1024 * 1024;

/**
 * 把字节数格式化为人类可读文本。
 *
 * @param bytes - 字节数
 * @returns 如 `38.4 MB` / `512 KB`
 */
function formatSize(bytes: number): string {
    return bytes >= MIB ? `${(bytes / MIB).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

/**
 * 打印构建产物：相对路径、体积与 sha256，供 build / release 复用。
 *
 * @param file - 产物文件或目录
 */
export async function reportArtifact(file: string): Promise<void> {
    const size = pathSize(file);
    const digest = fs.statSync(file).isDirectory() ? '' : `  sha256=${await sha256File(file)}`;
    console.log(`[ohos] 产物 ${path.relative(repoRoot, file)}  ${formatSize(size)}${digest}`);
}

/**
 * 列出某个 product/target 的 HAP 产物目录下全部 .hap 文件。
 * 目录约定：apps/ohos/entry/build/<product>/outputs/<target>/，dev product 对应 target `dev`，其余 product 对应
 * `default`。
 *
 * @param product - Hvigor product 名（default / dev / release）
 * @returns 该目录下的 .hap 绝对路径列表；目录不存在返回空数组
 */
export function listHaps(product: string): string[] {
    const target = product === 'dev' ? 'dev' : 'default';
    const dir = path.join(ohosProject, 'entry/build', product, 'outputs', target);
    if (!fs.existsSync(dir)) return [];
    return fs
        .readdirSync(dir)
        .filter(name => name.endsWith('.hap'))
        .map(name => path.join(dir, name));
}

// 本机 hvigor 构建配置（gitignored）与模板；解析只读，脚本不改写它
export const BUILD_PROFILE_PATH = path.join(ohosProject, 'build-profile.json5');
const BUILD_PROFILE_TEMPLATE_PATH = path.join(ohosProject, 'build-profile.template.json5');
// App 级包名声明（devecocli 只认这里的原始包名）
const APP_JSON_PATH = path.join(ohosProject, 'AppScope/app.json5');

// build-profile.json5 中脚本需要读取的结构；其余字段与本脚本无关
interface BuildSigningConfig {
    /**
     * 签名组名称（dev / release），与 product.signingConfig 对应
     */
    name: string;
    /**
     * 三类签名材料文件路径；缺失时由调用方判定并提示
     */
    material?: {
        /**
         * 发布/调试证书（.cer）
         */
        certpath?: string;
        /**
         * 密钥库（.p12）
         */
        storeFile?: string;
        /**
         * Profile 授权文件（.p7b）
         */
        profile?: string;
    };
}

// build-profile.json5 中脚本需要读取的结构：products 与签名组清单
interface BuildProfile {
    app: {
        /**
         * Hvigor product 清单（default / dev / release）
         */
        products?: Array<{name: string; bundleName?: string; signingConfig?: string}>;
        /**
         * 签名组清单
         */
        signingConfigs?: BuildSigningConfig[];
    };
}

/**
 * 只读解析 build-profile.json5（本机文件不存在时解析模板，保证 check 可用）。
 *
 * @returns JSON5 解析结果
 */
export function readBuildProfile(file: string = BUILD_PROFILE_PATH): BuildProfile {
    return JSON5.parse<BuildProfile>(fs.readFileSync(file, 'utf8')) as BuildProfile;
}

/**
 * 保证本机 build-profile.json5 存在：缺失时从模板复制（含 dev/release product 定义 与签名组占位）。已存在时不改写——签名材料由 devecocli /
 * 手工维护。
 */
export function ensureBuildProfile(): void {
    if (fs.existsSync(BUILD_PROFILE_PATH)) return;
    if (!fs.existsSync(BUILD_PROFILE_TEMPLATE_PATH)) {
        throw new Error(`build-profile 模板缺失：${BUILD_PROFILE_TEMPLATE_PATH}`);
    }
    fs.copyFileSync(BUILD_PROFILE_TEMPLATE_PATH, BUILD_PROFILE_PATH);
    console.log('[ohos] 本机 build-profile.json5 不存在，已从模板复制');
}

// p7b 内嵌 JSON 中与调试签名有效性相关的字段（JSON.parse 结果按此断言）
interface RawDebugProfile {
    'bundle-info'?: {'bundle-name'?: string};
    validity?: {'not-after'?: number};
    'debug-info'?: {'device-ids'?: string[]};
}

// 调试 profile 的有效性信息
interface DebugProfileInfo {
    /**
     * Profile 绑定的包名；解析不到为 null
     */
    bundleName: string | null;
    /**
     * 失效时间（秒级时间戳）；解析不到为 null
     */
    notAfter: number | null;
    /**
     * 已授权设备的 UDID（统一大写）
     */
    deviceIds: string[];
}

/**
 * 读取调试 profile（p7b）内嵌的 JSON：PKCS#7 的 content 是连续的 JSON 字节，从首个 `{"` 起按引号感知的括号配对截取（与 devecocli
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
    for (let i = start; i < raw.length; i += 1) {
        const ch = raw[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
        } else if (ch === '"') {
            inString = true;
        } else if (ch === '{') {
            depth += 1;
        } else if (ch === '}' && (depth -= 1) === 0) {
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

/**
 * 查询设备的 UDID（调试 profile 按 UDID 授权设备）；查询失败返回 null。
 *
 * @param hdc - Hdc 可执行文件路径
 * @param serial - 设备序列号
 * @returns 64 位十六进制 UDID（大写）；查询失败为 null
 */
export function deviceUdid(hdc: string, serial: string): string | null {
    const output = capture(hdc, ['-t', serial, 'shell', 'bm', 'get', '--udid']);
    return output.match(/[0-9A-Fa-f]{64}/)?.[0].toUpperCase() ?? null;
}

/**
 * 检查本机 dev 调试签名是否可用。只读本地文件与已连接设备，不访问 AGC。
 *
 * @param hdc - Hdc 路径（查询已连接设备的 UDID）
 * @returns 需要重新生成的原因；可用时返回 null
 */
export function devSigningProblem(hdc: string): string | null {
    let profile: BuildProfile;
    try {
        profile = readBuildProfile();
    } catch {
        return 'build-profile.json5 无法解析';
    }
    const config = profile.app.signingConfigs?.find(item => item.name === 'dev');
    const product = profile.app.products?.find(item => item.name === 'dev');
    if (!config || product?.signingConfig !== 'dev') return 'build-profile 中没有可用的 dev 签名组';
    const {certpath, storeFile, profile: profileFile} = config.material ?? {};
    if (
        !certpath ||
        !storeFile ||
        !profileFile ||
        ![certpath, storeFile, profileFile].every(file => fs.existsSync(file))
    ) {
        return '签名材料文件缺失';
    }
    const info = readDebugProfile(profileFile);
    if (!info) return 'profile 无法解析';
    if (info.bundleName !== devBundleName) {
        return `profile 绑定的包名是 ${info.bundleName ?? '未知'}`;
    }
    if (info.notAfter !== null && info.notAfter * 1000 <= Date.now()) return 'profile 已过期';
    const unregistered = listDevices(hdc).filter(serial => {
        const udid = deviceUdid(hdc, serial);
        return udid !== null && !info.deviceIds.includes(udid);
    });
    if (unregistered.length) return `设备 ${unregistered.join('、')} 未注册在 profile 中`;
    return null;
}

/**
 * 临时把 AppScope/app.json5 的包名换成 name，执行 action 后还原。只服务 devecocli 签名生成：它只认这里的原始包名，不认 product 级
 * bundleName；构建本身靠 product 覆盖，不改源文件。期间接管 SIGINT/SIGTERM，使同步子进程被中断后 finally 仍能 还原；被强杀的残留由
 * healAppBundleName 在下次打包前修复。
 *
 * @param name - 临时生效的包名
 * @param action - 在临时包名下执行的动作
 */
function withAppBundleName(name: string, action: () => void): void {
    const original = fs.readFileSync(APP_JSON_PATH, 'utf8');
    const from = `"bundleName": "${bundleName}"`;
    if (!original.includes(from)) {
        throw new Error(`AppScope/app.json5 中没有 ${from}，无法安全地临时换名`);
    }
    const keepAlive = (): void => {};
    process.on('SIGINT', keepAlive);
    process.on('SIGTERM', keepAlive);
    fs.writeFileSync(APP_JSON_PATH, original.replace(from, `"bundleName": "${name}"`));
    try {
        action();
    } finally {
        fs.writeFileSync(APP_JSON_PATH, original);
        process.off('SIGINT', keepAlive);
        process.off('SIGTERM', keepAlive);
    }
}

/**
 * 修复中断残留：AppScope/app.json5 的包名停在 dev（签名生成被强杀）时改回正式 包名。构建/签名入口每次先调用，保证产物与仓库状态始终是正式包名。
 */
export function healAppBundleName(): void {
    const text = fs.readFileSync(APP_JSON_PATH, 'utf8');
    const stale = `"bundleName": "${devBundleName}"`;
    if (!text.includes(stale)) return;
    fs.writeFileSync(APP_JSON_PATH, text.replace(stale, `"bundleName": "${bundleName}"`));
    console.warn('[ohos] AppScope/app.json5 残留 dev 包名（上次签名生成被中断），已改回正式包名');
}

// ensureDevSigning 的入参
interface DevSigningOptions {
    /**
     * 已解析的工具链（hdc 探测设备、env 供 devecocli 运行）
     */
    toolchain: OhosToolchain;
    /**
     * True 时强制重新生成（devecocli --force）
     */
    resign?: boolean;
}

/**
 * Dev product 的调试签名前置：缺失、失效（包名不符 / 过期 / 有已连接设备未注册） 或 resign 时，用 devecocli 自动签名重新生成，signingConfig
 * 'dev' 由 devecocli 回填到本机 build-profile。签名可用时只读本地文件与设备，不访问 AGC。 devecocli 在生成期间可能提示登录华为账号，因此 stdio
 * 继承、允许交互。
 *
 * @param opts - 工具链与是否强制重签
 */
export function ensureDevSigning(opts: DevSigningOptions): void {
    const {toolchain, resign = false} = opts;
    ensureBuildProfile();
    healAppBundleName();
    const reason = resign ? '--resign' : devSigningProblem(toolchain.hdc);
    if (!reason) return;
    if (listDevices(toolchain.hdc).length === 0) {
        throw new Error(
            `dev 调试签名需要生成（${reason}），但没有已连接的设备：devecocli 生成时要注册设备 UDID`
        );
    }
    console.log(
        `[ohos] dev 调试签名需要生成（${reason}）：devecocli signature generate --product dev`
    );
    withAppBundleName(devBundleName, () => {
        run(
            'devecocli',
            ['signature', 'generate', '--product', 'dev', ...(resign ? ['--force'] : [])],
            {
                env: toolchain.env
            }
        );
    });
    const remaining = devSigningProblem(toolchain.hdc);
    if (remaining) {
        throw new Error(
            `devecocli 执行后 dev 调试签名仍不可用（${remaining}）；可加 --resign 强制重签`
        );
    }
}

// product 签名校验结果：problems 非空表示配置不齐，material 记录解析出的材料路径
interface ProductSigningCheck {
    problems: string[];
    material: {certpath?: string; storeFile?: string; profile?: string};
}

/**
 * 只读校验任意 product 的签名配置：product 存在、挂了签名组、对应签名组存在、 material 三件（certpath / storeFile /
 * profile）文件存在。签名组绑定在 product 上 （新增一组证书 = build-profile.json5 加一个 signingConfig 和一个引用它的 product）。
 * 绝不生成任何材料；缺什么由调用方打印并指向 docs/release-signing.md。
 *
 * @param product - Hvigor product 名（build-profile.json5 products 里声明）
 * @returns 问题清单与材料路径
 */
export function checkProductSigning(product: string): ProductSigningCheck {
    const profile = readBuildProfile(BUILD_PROFILE_PATH);
    const products = profile.app.products ?? [];
    const target = products.find(item => item.name === product);
    const problems: string[] = [];
    if (!target) {
        problems.push(
            `products 里没有 ${product} product（现有：${products.map(item => item.name).join('、') || '无'}）`
        );
        return {problems, material: {}};
    }
    if (!target.signingConfig) {
        problems.push(`${product} product 未挂签名组（signingConfig 缺失）`);
        return {problems, material: {}};
    }
    const config = profile.app.signingConfigs?.find(item => item.name === target.signingConfig);
    if (!config) {
        problems.push(`signingConfigs 里没有签名组 ${target.signingConfig}`);
        return {problems, material: {}};
    }
    const material = config.material ?? {};
    for (const key of ['certpath', 'storeFile', 'profile'] as const) {
        const file = material[key];
        if (!file) problems.push(`签名组 ${target.signingConfig} 缺少 material.${key}`);
        else if (!fs.existsSync(file)) problems.push(`material.${key} 文件不存在：${file}`);
    }
    return {problems, material};
}
