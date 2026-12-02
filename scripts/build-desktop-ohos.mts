// 构建 apps/desktop 的鸿蒙 HAP（Tauri-OHOS 壳）。
//
// 走的链路：
//   1. `ohrs build --arch arm64`：用鸿蒙 NDK 把 Rust 壳编成 `.so`；
//   2. 把 `.so` 放进 `gen/ohos/entry/libs/arm64-v8a/`；
//   3. `hvigorw assembleHap`：ArkTS 壳工程打包并签名。
//
// 为什么不直接 `cargo tauri ohos build`：上游 CLI 在 macOS 上把 ohpm /
// hvigorw 的路径硬编码到 DevEco Studio，本机用的是 command-line-tools；
// 这里只借用它的 `gen/ohos` 工程，构建命令自己发。
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// 仓库根（本脚本在 scripts/ 下）
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 壳工程根
const appRoot = path.join(repoRoot, 'apps/desktop');
// 鸿蒙工程（Tauri OHOS 生成物）
const ohosRoot = path.join(appRoot, 'gen/ohos');

/**
 * 定位鸿蒙 NDK 根（`<sdk>/default/openharmony`）。
 *
 * @returns NDK 根路径。
 */
const resolveNdk = (): string => {
    const explicit = process.env['OHOS_NDK_HOME'];
    if (explicit !== undefined && explicit !== '') {
        return explicit;
    }
    const clt = process.env['DEVECO_CLI_CLT_PATH'];
    if (clt !== undefined && clt !== '') {
        return path.join(clt, 'sdk/default/openharmony');
    }
    throw new Error('需要 OHOS_NDK_HOME 或 DEVECO_CLI_CLT_PATH');
};

/**
 * 定位命令行工具 bin 目录（hvigorw / ohpm 所在）。
 *
 * @param ndk - NDK 根。
 * @returns Bin 目录；找不到时返回 null。
 */
const resolveToolBin = (ndk: string): string | null => {
    const candidates = [path.resolve(ndk, '../../../bin'), path.resolve(ndk, '../../bin')];
    for (const candidate of candidates) {
        if (fs.existsSync(path.join(candidate, 'hvigorw'))) {
            return candidate;
        }
    }
    return null;
};

// 构建环境：ohrs / hvigor 都从这些变量找 SDK 与工具
const ndk = resolveNdk();
const toolBin = resolveToolBin(ndk);
const env = {
    ...process.env,
    OHOS_NDK_HOME: ndk,
    PATH: toolBin === null ? (process.env['PATH'] ?? '') : `${toolBin}:${process.env['PATH'] ?? ''}`
};

execFileSync(
    'ohrs',
    ['build', '--arch', 'arm64', '--release', '--', '--features', 'custom-protocol'],
    {cwd: appRoot, env, stdio: 'inherit'}
);

const library = path.join(appRoot, 'dist/arm64-v8a/libtesslo_desktop_lib.so');
if (!fs.existsSync(library)) {
    throw new Error(`ohrs 未产出动态库：${library}`);
}
const libsDir = path.join(ohosRoot, 'entry/libs/arm64-v8a');
fs.mkdirSync(libsDir, {recursive: true});
fs.copyFileSync(library, path.join(libsDir, 'libtesslo_desktop_lib.so'));

execFileSync(
    'hvigorw',
    ['--mode', 'module', 'assembleHap', '--parallel', '--incremental', '-p', 'buildMode=debug'],
    {cwd: ohosRoot, env, stdio: 'inherit'}
);

// 是否签名由本机 build-profile.json5 的 product 决定：配了 signingConfig 出
// entry-default-signed.hap，没配出 entry-default-unsigned.hap。两种都接受。
const outputDir = path.join(ohosRoot, 'entry/build/default/outputs/default');
const candidates = ['entry-default-signed.hap', 'entry-default-unsigned.hap']
    .map(name => path.join(outputDir, name))
    .filter(file => fs.existsSync(file));
if (candidates.length === 0) {
    throw new Error(`未找到 HAP 产物：${outputDir}`);
}
for (const hap of candidates) {
    console.log(
        `[desktop:ohos] ${path.relative(repoRoot, hap)} (${Math.round(fs.statSync(hap).size / 1024 / 1024)} MB)`
    );
}
