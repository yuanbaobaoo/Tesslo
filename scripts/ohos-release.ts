// 鸿蒙上架发布入口：release 签名 HAP（ohos:build --product release）+ 上架 .app 包
// （hvigor assembleApp）。发布签名材料齐全是前置条件，绝不触发调试签名。
//
// 用法：pnpm ohos:release [--skip-rust]
import fs from 'node:fs';
import path from 'node:path';

import {
    checkReleaseSigning,
    ensureBuildProfile,
    errorMessage,
    listHaps,
    ohosProject,
    reportArtifact,
    repoRoot,
    resolveOhosToolchain,
    run
} from './ohos-common.ts';

/**
 * 递归列出目录树下所有 .app 产物（hvigor 的 .app 是 zip 形态的文件，非目录）。
 *
 * @param root - 起始目录（apps/ohos/build/outputs）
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

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

try {
    const skipRust = process.argv.slice(2).some(flag => flag === '--skip-rust');
    const toolchain = resolveOhosToolchain();
    ensureBuildProfile();

    // 前置硬校验：配置不齐直接退出，绝不降级到调试签名
    const {problems} = checkReleaseSigning();
    if (problems.length) {
        for (const problem of problems) console.error(`[ohos] release 签名配置问题：${problem}`);
        console.error(
            '[ohos] 材料申请与配置见 docs/release-signing.md；密文密码用 pnpm signing:encrypt 生成'
        );
        process.exit(1);
    }

    // 1. 签名 HAP：复用 ohos:build 的链路（ohrs + hvigor release product）
    run('pnpm', ['ohos:build', '--product', 'release', ...(skipRust ? ['--skip-rust'] : [])], {
        cwd: repoRoot,
        stdio: 'inherit'
    });

    // 2. 上架 .app（project 模式聚合全部模块）
    run(
        path.join(toolchain.cltRoot, 'bin/hvigorw'),
        [
            '--mode',
            'project',
            'assembleApp',
            '--parallel',
            '--incremental',
            '-p',
            'product=release',
            '-p',
            'buildMode=release'
        ],
        {cwd: ohosProject, env: toolchain.env}
    );

    // 3. 产物清单：签名 HAP + 签名 .app，只报签名包，缺失即报错
    const signedHaps = listHaps('release').filter(hap => hap.endsWith('-signed.hap'));
    if (signedHaps.length === 0) throw new Error('未找到 release product 的签名 HAP');
    const signedApps = findAppBundles(path.join(ohosProject, 'build/outputs')).filter(app =>
        app.endsWith('-signed.app')
    );
    if (signedApps.length === 0)
        throw new Error('未找到签名的 .app 上架包（apps/ohos/build/outputs）');

    console.log('\n[ohos] == release 产物 ==');
    for (const hap of signedHaps) await reportArtifact(hap);
    for (const app of signedApps) await reportArtifact(app);
} catch (error) {
    console.error(`[ohos] 发布失败：${errorMessage(error)}`);
    process.exit(1);
}
