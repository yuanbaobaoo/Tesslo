// 鸿蒙上架发布入口：签名 HAP + 上架 .app。严格经由 ohos:sign 与 ohos:build：
//   1. pnpm ohos:sign   --app.product <名称>
//   2. pnpm ohos:build  --app.product <名称> --release [--skip-rust] [--skip-ui]
//   3. hvigorw assembleApp --mode project -p product=<名称> -p buildMode=release
// 证书组由 product 决定（build-profile.json5 的 signingConfig 绑定在 product 上）；
// default product 未挂签名组，不用于发布——请改用 pnpm ohos:build（CI 路径）。
//
// 用法：pnpm ohos:release [--app.product <名称>] [--skip-rust] [--skip-ui]
import fs from 'node:fs';
import path from 'node:path';

import {
    errorMessage,
    listHaps,
    ohosProject,
    reportArtifact,
    repoRoot,
    resolveOhosToolchain,
    run
} from './ohos-common.ts';

// 解析后的命令行参数
interface ReleaseArgs {
    /**
     * Hvigor product 名（默认 release；须挂签名组）
     */
    product: string;
    /**
     * 传给 ohos:build：跳过 ohrs
     */
    skipRust: boolean;
    /**
     * 传给 ohos:build：跳过 UI 构建
     */
    skipUi: boolean;
}

/**
 * 递归列出目录树下所有 .app 产物（hvigor 的 .app 是 zip 形态的文件，非目录）。
 *
 * @param root - 起始目录（apps/ohos/build/outputs/<product>）
 * @returns .app 文件绝对路径列表
 */
function findAppBundles(root: string): string[] {
    if (!fs.existsSync(root)) return [];
    const found: string[] = [];
    for (const entry of fs.readdirSync(root, {withFileTypes: true})) {
        const full = path.join(root, entry.name);
        if (entry.name.endsWith('.app')) found.push(full);
        else if (entry.isDirectory()) found.push(...findAppBundles(full));
    }
    return found;
}

/**
 * 解析命令行参数。
 *
 * @returns 归一化后的发布参数
 */
function parseArgs(): ReleaseArgs {
    const args: ReleaseArgs = {product: 'release', skipRust: false, skipUi: false};
    const argv = process.argv.slice(2);
    for (let i = 0; i < argv.length; i += 1) {
        const flag = argv[i];
        if (flag === '--skip-rust') args.skipRust = true;
        else if (flag === '--skip-ui') args.skipUi = true;
        else if (flag === '--app.product') {
            const value = argv[i + 1];
            if (!value || value.startsWith('--')) {
                throw new Error(`--app.product 需要 product 名称，收到：${value ?? '（缺参）'}`);
            }
            args.product = value;
            i += 1;
        } else if (flag.startsWith('--app.product=')) {
            const value = flag.slice('--app.product='.length);
            if (!value) throw new Error('--app.product= 需要 product 名称');
            args.product = value;
        } else {
            throw new Error(
                `未知参数：${flag}（可用：--app.product <名称> --skip-rust --skip-ui）`
            );
        }
    }
    return args;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

try {
    const args = parseArgs();
    if (args.product === 'default') {
        console.error(
            '[ohos] default product 未挂签名组，不用于发布；请改用 pnpm ohos:build（CI 路径，出未签名 HAP）'
        );
        process.exit(1);
    }
    const toolchain = resolveOhosToolchain();

    // 1. 签名校验 / 调试签名生成（ohos:sign）
    run('pnpm', ['ohos:sign', '--app.product', args.product], {
        cwd: repoRoot,
        stdio: 'inherit'
    });

    // 2. 构建（ohos:build，release buildMode）
    run(
        'pnpm',
        [
            'ohos:build',
            '--app.product',
            args.product,
            '--release',
            ...(args.skipRust ? ['--skip-rust'] : []),
            ...(args.skipUi ? ['--skip-ui'] : [])
        ],
        {cwd: repoRoot, stdio: 'inherit'}
    );

    // 3. 上架 .app（project 模式聚合全部模块）
    run(
        path.join(toolchain.cltRoot, 'bin/hvigorw'),
        [
            '--mode',
            'project',
            'assembleApp',
            '--parallel',
            '--incremental',
            '-p',
            `product=${args.product}`,
            '-p',
            'buildMode=release'
        ],
        {cwd: ohosProject, env: toolchain.env}
    );

    // 4. 产物清单：签名 HAP + 签名 .app，只报签名包，缺失即报错
    const signedHaps = listHaps(args.product).filter(hap => hap.endsWith('-signed.hap'));
    if (signedHaps.length === 0) {
        throw new Error(`未找到 ${args.product} product 的签名 HAP`);
    }
    const appDir = path.join(ohosProject, 'build/outputs', args.product);
    const signedApps = findAppBundles(appDir).filter(app => app.endsWith('-signed.app'));
    if (signedApps.length === 0) {
        throw new Error(`未找到签名的 .app 上架包（apps/ohos/build/outputs/${args.product}）`);
    }

    console.log(`\n[ohos] == ${args.product} 产物 ==`);
    for (const hap of signedHaps) await reportArtifact(hap);
    for (const app of signedApps) await reportArtifact(app);
} catch (error) {
    console.error(`[ohos] 发布失败：${errorMessage(error)}`);
    process.exit(1);
}
