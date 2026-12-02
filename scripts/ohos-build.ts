// 鸿蒙构建入口：壳工程方案——ohrs 把 Rust 壳交叉编译成 .so，hvigor 壳工程按
// product 打包签名，不经过 Tauri CLI。Rust 侧 Tauri 配置是编译期
// generate_context!() 内嵌的；dev 身份经 TAURI_CONFIG 合并（tauri-build /
// tauri-codegen 的官方配置合并机制，读取 apps/tauri.dev.conf.json）。
//
// 用法：pnpm ohos:build [--product default|dev|release] [--debug] [--skip-rust] [--skip-ui]
import fs from 'node:fs';
import path from 'node:path';

import {
    appRoot,
    errorMessage,
    listHaps,
    ohosProject,
    repoRoot,
    reportArtifact,
    requireOhrs,
    resolveOhosToolchain,
    run,
    type OhosToolchain
} from './ohos-common.ts';

// 解析后的命令行参数
interface BuildArgs {
    /**
     * Hvigor product：default（未签名）/ dev（调试签名）/ release（上架签名）
     */
    product: string;
    /**
     * Debug 构建模式（ohrs 不加 --release；hvigor buildMode 只由 product 决定）
     */
    debug: boolean;
    /**
     * 跳过 ohrs，复用已部署进壳工程的 .so
     */
    skipRust: boolean;
    /**
     * 跳过 UI 构建，复用已有 apps/ui/dist
     */
    skipUi: boolean;
}

// ohrs 的交叉编译产物落点（相对 apps/；apps 是独立 Cargo workspace，target 在这一层）
const OHRS_DIST = 'target/ohrs-dist';
// Rust 壳产出的动态库名（与壳工程 entry/libs 的引用一致）
const SO_NAME = 'libtesslo_desktop_lib.so';
// dev 身份的 Tauri 配置变体（经 TAURI_CONFIG 合并进 Rust 侧）
const DEV_TAURI_CONFIG = path.join(appRoot, 'tauri.dev.conf.json');

/**
 * 解析命令行参数。
 *
 * @returns 归一化后的构建参数
 */
function parseArgs(): BuildArgs {
    const args: BuildArgs = {product: 'default', debug: false, skipRust: false, skipUi: false};
    const argv = process.argv.slice(2);
    for (let i = 0; i < argv.length; i += 1) {
        const flag = argv[i];
        if (flag === '--debug') args.debug = true;
        else if (flag === '--skip-rust') args.skipRust = true;
        else if (flag === '--skip-ui') args.skipUi = true;
        else if (flag === '--product') {
            const value = argv[i + 1];
            if (value !== 'default' && value !== 'dev' && value !== 'release') {
                throw new Error(
                    `--product 只接受 default | dev | release，收到：${value ?? '（缺参）'}`
                );
            }
            args.product = value;
            i += 1;
        } else {
            throw new Error(
                `未知参数：${flag}（可用：--product <default|dev|release> --debug --skip-rust --skip-ui）`
            );
        }
    }
    return args;
}

/**
 * 用 ohrs 把 Rust 壳交叉编译成 .so 并部署进壳工程。release（默认）带 --release， --debug 时不带；统一打开 custom-protocol（内嵌
 * frontendDist 而非连 devUrl）。 dev product 时经 TAURI_CONFIG 注入 dev 身份配置。只拷 .so，不带入 ohrs 生成的
 * index.d.ts（hvigor 的 strip 任务会把它当对象文件告警）。
 *
 * @param args - 构建参数（debug / product）
 * @param toolchain - 工具链（OHOS_NDK_HOME / PATH）
 */
function runOhrs(args: BuildArgs, toolchain: OhosToolchain): void {
    const ohrsArgs = [
        'build',
        '--arch',
        'arm64',
        ...(args.debug ? [] : ['--release']),
        '--dist',
        OHRS_DIST,
        '--',
        '--features',
        'custom-protocol'
    ];
    const env: NodeJS.ProcessEnv = {...toolchain.env};
    if (args.product === 'dev') {
        // TAURI_CONFIG 是整键替换式 JSON 合并：identifier/productName/窗口整体覆盖。
        // 它决定 Rust 侧内嵌配置；壳工程打包身份（HAP 包名）由 hvigor product 覆盖。
        env.TAURI_CONFIG = fs.readFileSync(DEV_TAURI_CONFIG, 'utf8');
    }
    run(requireOhrs(), ohrsArgs, {cwd: appRoot, env});
    const built = path.join(appRoot, OHRS_DIST, 'arm64-v8a', SO_NAME);
    if (!fs.existsSync(built)) throw new Error(`ohrs 未产出动态库：${built}`);
    const libsDir = path.join(ohosProject, 'entry/libs/arm64-v8a');
    fs.mkdirSync(libsDir, {recursive: true});
    fs.copyFileSync(built, path.join(libsDir, SO_NAME));
}

/**
 * 在壳工程里装依赖（幂等）并用 hvigor 按 product 打 HAP。三个 product 都走这一步： 签名与包名差异全靠 build-profile 的 product
 * 声明（default 不挂签名组）。 buildMode：release product 用 release（裁剪/符号剥离），其余用 debug。
 *
 * @param args - 构建参数（product）
 * @param toolchain - 工具链（env + CLT bin 路径）
 */
function runHvigorHap(args: BuildArgs, toolchain: OhosToolchain): void {
    const buildMode = args.product === 'release' ? 'release' : 'debug';
    run(path.join(toolchain.cltRoot, 'bin/ohpm'), ['install'], {
        cwd: ohosProject,
        env: toolchain.env
    });
    run(
        path.join(toolchain.cltRoot, 'bin/hvigorw'),
        [
            '--mode',
            'module',
            'assembleHap',
            '--parallel',
            '--incremental',
            '-p',
            `product=${args.product}`,
            '-p',
            `buildMode=${buildMode}`
        ],
        {cwd: ohosProject, env: toolchain.env}
    );
}

/**
 * 打印并校验 HAP 产物：dev / release 只接受签名包（找不到签名包直接报错，不静默 退回未签名包）；default 未挂签名组，签名/未签名产物都如实列出。
 *
 * @param product - Hvigor product 名
 */
async function reportHaps(product: string): Promise<void> {
    const haps = listHaps(product);
    if (product === 'default') {
        if (haps.length === 0) throw new Error('未找到 default product 的 HAP 产物');
        for (const hap of haps) await reportArtifact(hap);
        return;
    }
    const signed = haps.filter(hap => hap.endsWith('-signed.hap'));
    if (signed.length === 0) {
        throw new Error(
            `${product} product 未找到签名 HAP（目录里有：${haps.map(hap => path.basename(hap)).join('、') || '无'}）；` +
                '检查 build-profile 的签名配置（pnpm ohos:sign）'
        );
    }
    for (const hap of signed) await reportArtifact(hap);
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

try {
    const args = parseArgs();
    const toolchain = resolveOhosToolchain();
    if (!args.skipUi) {
        // wasm 同步 + 素材同步 + Vite 构建；Rust 壳在编译期内嵌 apps/ui/dist
        run('pnpm', ['build:ui'], {cwd: repoRoot, stdio: 'inherit'});
    } else {
        console.log('[ohos] --skip-ui：跳过 UI 构建，复用已有 apps/ui/dist');
    }
    if (!args.skipRust) runOhrs(args, toolchain);
    else console.log('[ohos] --skip-rust：跳过 ohrs，复用已部署的 .so');
    runHvigorHap(args, toolchain);
    await reportHaps(args.product);
} catch (error) {
    console.error(`[ohos] 构建失败：${errorMessage(error)}`);
    process.exit(1);
}
