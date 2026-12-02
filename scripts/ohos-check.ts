// 鸿蒙链路只读体检：工具链、ohrs、hvigor 配置、调试签名与设备。
// 不构建、不签名、不改任何文件；发现硬性缺失以非零码退出。
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

import {
    capture,
    devSigningProblem,
    deviceUdid,
    errorMessage,
    listDevices,
    readBuildProfile,
    readDebugProfile,
    repoRoot,
    resolveOhosToolchain,
    BUILD_PROFILE_PATH,
    devBundleName
} from './ohos-common.ts';

// 体检过程中累积的问题清单（有则退出码非零）
const problems: string[] = [];
// 无碍但不合预期的观察（不影响退出码）
const warnings: string[] = [];

/**
 * 记录一条硬性问题。
 *
 * @param message - 问题描述
 */
function fail(message: string): void {
    problems.push(message);
}

/**
 * 记录一条警告。
 *
 * @param message - 警告描述
 */
function warn(message: string): void {
    warnings.push(message);
}

/**
 * 检查 ohrs 是否可用：在 PATH 上且 --version 可执行（Rust 壳交叉编译工具）。
 */
function checkOhrs(): void {
    console.log('\n== ohrs ==');
    const ohrs = capture('sh', ['-c', 'command -v ohrs']);
    if (!ohrs) {
        fail('ohrs 不在 PATH 上（安装：cargo install ohrs）');
        return;
    }
    console.log(`  ${ohrs}`);
    const version = capture(ohrs, ['--version']);
    console.log(`  version: ${version || '执行失败'}`);
    if (!version) fail('ohrs --version 执行失败');
}

/**
 * 检查 build-profile 的 product 与签名组：名称、签名组归属与材料文件存在性。
 */
function checkBuildProfile(): void {
    console.log('\n== build-profile（product / 签名组）==');
    if (!fs.existsSync(BUILD_PROFILE_PATH)) {
        fail(
            `本机 ${path.relative(repoRoot, BUILD_PROFILE_PATH)} 不存在（运行 pnpm ohos:sign 从模板复制）`
        );
        return;
    }
    let profile: ReturnType<typeof readBuildProfile>;
    try {
        profile = readBuildProfile();
    } catch (error) {
        fail(`build-profile.json5 解析失败：${errorMessage(error)}`);
        return;
    }
    for (const product of profile.app.products ?? []) {
        console.log(
            `  product ${product.name}  signingConfig=${product.signingConfig ?? '（无）'}${
                product.bundleName ? `  bundleName=${product.bundleName}` : ''
            }`
        );
    }
    for (const config of profile.app.signingConfigs ?? []) {
        const material = config.material ?? {};
        const parts = (['certpath', 'storeFile', 'profile'] as const).map(key => {
            const file = material[key];
            if (!file) return `${key}:缺失`;
            return `${key}:${fs.existsSync(file) ? '存在' : '不存在!'}`;
        });
        console.log(`  signingConfig ${config.name}  ${parts.join('  ')}`);
        if (parts.some(part => part.endsWith('缺失') || part.endsWith('不存在!'))) {
            warn(`签名组 ${config.name} 的材料不齐`);
        }
    }
}

/**
 * 检查 dev 调试 profile：绑定包名、到期时间、已连接设备 UDID 是否在授权列表。
 */
function checkDevProfile(hdc: string, devices: string[]): void {
    console.log(`\n== dev 调试 profile（应绑定 ${devBundleName}）==`);
    const reason = devSigningProblem(hdc);
    if (reason === null) {
        console.log('  状态：可用');
        return;
    }
    // devSigningProblem 只给结论；这里补充细节展示（profile 内容与设备比对）
    let profileFile: string | null = null;
    try {
        const config = readBuildProfile().app.signingConfigs?.find(item => item.name === 'dev');
        profileFile = config?.material?.profile ?? null;
    } catch {
        // build-profile 已在 checkBuildProfile 报过，这里不再重复
    }
    if (profileFile && fs.existsSync(profileFile)) {
        const info = readDebugProfile(profileFile);
        if (info) {
            const notAfter =
                info.notAfter !== null ? new Date(info.notAfter * 1000).toISOString() : '未知';
            console.log(`  绑定包名：${info.bundleName ?? '未知'}`);
            console.log(`  到期时间：${notAfter}`);
            for (const serial of devices) {
                const udid = deviceUdid(hdc, serial);
                const ok = udid !== null && info.deviceIds.includes(udid);
                console.log(`  设备 ${serial}: ${ok ? '已在授权列表' : '未在授权列表'}`);
            }
        }
    }
    fail(`dev 调试签名不可用：${reason}（运行 pnpm ohos:sign 修复）`);
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

// 1. CLT / SDK / JDK：交给现有 env 脚本体检
console.log('== 工具链环境 ==');
spawnSync(process.execPath, ['scripts/env.ts', 'status'], {cwd: repoRoot, stdio: 'inherit'});

// 2. ohrs
checkOhrs();

// 3. OHOS_NDK_HOME / hdc / ohpm / 4. 设备
let hdc: string | null = null;
let devices: string[] = [];
try {
    const toolchain = resolveOhosToolchain();
    hdc = toolchain.hdc;
    console.log('\n== OHOS_NDK_HOME / hdc ==');
    console.log(`  OHOS_NDK_HOME: ${toolchain.ndkHome}`);
    console.log(`  hdc: ${toolchain.hdc}`);
    // ohpm：壳工程依赖安装的硬依赖
    const cltOhpm = path.join(toolchain.cltRoot, 'bin/ohpm');
    const ohpmExists = fs.existsSync(cltOhpm);
    console.log(`  ohpm (CLT): ${cltOhpm}${ohpmExists ? '' : '  缺失!'}`);
    if (!ohpmExists) fail(`CLT 里没有 bin/ohpm：${cltOhpm}`);
} catch (error) {
    fail(errorMessage(error));
}
console.log('\n== 设备 ==');
if (hdc) {
    devices = listDevices(hdc);
    if (devices.length === 0) warn('没有已连接设备（真机调试需要 USB 连接）');
    for (const serial of devices) console.log(`  ${serial}`);
}

// 6. build-profile / 7. dev profile
checkBuildProfile();
if (hdc) checkDevProfile(hdc, devices);
else warn('hdc 不可用，跳过 dev profile 的设备授权检查');

for (const message of warnings) console.log(`\n[ohos] 警告：${message}`);
if (problems.length) {
    for (const message of problems) console.error(`[ohos] 问题：${message}`);
    process.exit(1);
}
console.log('\n[ohos] 体检通过');
