// 鸿蒙真机运行入口：确保 dev 调试签名 → 构建 dev 包 → hdc 装机启动 → 截图与
// 日志留档（build/verify/，不入库）。多设备时逐台执行。
//
// 用法：pnpm ohos:run [--device <serial>] [--skip-build] [--resign] [--follow]
import fs from 'node:fs';
import path from 'node:path';
import {type ChildProcess, spawn} from 'node:child_process';

import {
    abilityName,
    capture,
    devBundleName,
    errorMessage,
    listDevices,
    listHaps,
    repoRoot,
    resolveOhosToolchain,
    run,
    type OhosToolchain
} from './ohos-common.ts';

// 解析后的命令行参数
interface RunArgs {
    /**
     * 只操作指定序列号的设备；未提供时操作全部已连接设备
     */
    device: string | null;
    /**
     * 跳过签名检查与构建，直接装机（复用已有 dev HAP）
     */
    skipBuild: boolean;
    /**
     * 强制重新生成调试签名
     */
    resign: boolean;
    /**
     * 启动后转发 hilog（按 pid 过滤）直到 Ctrl+C
     */
    follow: boolean;
}

// 启动后等待应用拉起的时长（毫秒）；太短会误判崩溃，太长拖慢循环
const STARTUP_WAIT_MS = 10000;

/**
 * 解析命令行参数。
 *
 * @returns 归一化后的运行参数
 */
function parseArgs(): RunArgs {
    const args: RunArgs = {device: null, skipBuild: false, resign: false, follow: false};
    const argv = process.argv.slice(2);
    for (let i = 0; i < argv.length; i += 1) {
        const flag = argv[i];
        if (flag === '--skip-build') args.skipBuild = true;
        else if (flag === '--resign') args.resign = true;
        else if (flag === '--follow') args.follow = true;
        else if (flag === '--device') {
            const value = argv[i + 1];
            if (!value) throw new Error('--device 需要设备序列号（见 hdc list targets）');
            args.device = value;
            i += 1;
        } else {
            throw new Error(
                `未知参数：${flag}（可用：--device <serial> --skip-build --resign --follow）`
            );
        }
    }
    return args;
}

/**
 * 解析要操作的设备列表：来自 hdc list targets，--device 过滤；没有设备直接报错。
 *
 * @param hdc - Hdc 路径
 * @param filter - --device 的序列号；null 表示不过滤
 * @returns 设备序列号列表
 */
function resolveDevices(hdc: string, filter: string | null): string[] {
    const devices = listDevices(hdc);
    if (devices.length === 0) {
        throw new Error('没有已连接设备；USB 连接真机后用 `hdc list targets` 确认');
    }
    if (filter === null) return devices;
    if (!devices.includes(filter)) {
        throw new Error(`设备 ${filter} 不在线；当前在线：${devices.join('、')}`);
    }
    return [filter];
}

/**
 * 找到最新的 dev 签名 HAP；找不到报错（不静默退回未签名包）。
 *
 * @returns 签名 HAP 绝对路径
 */
function requireDevHap(): string {
    const signed = listHaps('dev').filter(hap => hap.endsWith('-signed.hap'));
    if (signed.length === 0) {
        throw new Error(
            'dev product 没有签名 HAP；先运行 pnpm ohos:build --app.product dev --debug'
        );
    }
    // 多个时取修改时间最新的
    return signed.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}

/**
 * 装机：install -r 失败（版本/签名变化常见）时卸载后重装。
 *
 * @param hdc - Hdc 路径
 * @param serial - 设备序列号
 * @param hap - 签名 HAP 路径
 */
function installHap(hdc: string, serial: string, hap: string): void {
    console.log(`[ohos] (${serial}) 安装 ${path.basename(hap)}`);
    const first = run(hdc, ['-t', serial, 'install', '-r', hap], {stdio: 'inherit'});
    if (first.status === 0) return;
    console.warn(`[ohos] (${serial}) 覆盖安装失败，卸载后重装`);
    run(hdc, ['-t', serial, 'uninstall', devBundleName], {stdio: 'inherit'});
    run(hdc, ['-t', serial, 'install', hap], {stdio: 'inherit'});
}

/**
 * 抓取应用日志：hilog 原生按 pid 过滤（hilog -x -P <pid>），并统计 error/fatal 行数。 hilog 行形如 `MM-DD HH:MM:SS.mmm
 * <pid> <tid> <级别> <tag>: ...`，级别在第 5 列。
 *
 * @param hdc - Hdc 路径
 * @param serial - 设备序列号
 * @param pid - 应用进程号
 * @returns 日志行列表与 error/fatal 行数
 */
function fetchHilog(hdc: string, serial: string, pid: string): {lines: string[]; bad: number} {
    const dump = capture(hdc, ['-t', serial, 'shell', 'hilog', '-x', '-P', pid]);
    const lines = dump.split(/\r?\n/).filter(line => line.length > 0);
    const bad = lines.filter(line => {
        const level = line.trim().split(/\s+/)[4];
        return level === 'E' || level === 'F';
    }).length;
    return {lines, bad};
}

/**
 * 转发 hilog（hilog -P 按 pid 过滤）到本进程 stdout，直到 Ctrl+C。过滤由设备侧 hilog 完成，本端只透传。
 *
 * @param toolchain - 工具链（hdc 路径）
 * @param serial - 设备序列号
 * @param pid - 应用进程号
 * @returns 子进程句柄（调用方持有引用，防止被 GC 提前断流）
 */
function followHilog(toolchain: OhosToolchain, serial: string, pid: string): ChildProcess {
    const child = spawn(toolchain.hdc, ['-t', serial, 'shell', 'hilog', '-P', pid], {
        stdio: ['ignore', 'pipe', 'inherit']
    });
    child.stdout?.on('data', chunk => process.stdout.write(chunk));
    return child;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

try {
    const args = parseArgs();
    const toolchain = resolveOhosToolchain();
    const devices = resolveDevices(toolchain.hdc, args.device);

    if (!args.skipBuild) {
        // 先签名后构建：dev 调试签名由 ohos:sign 保证（缺失/失效时 devecocli 生成），
        // 再经 ohos:build 出 dev 包；dev product 挂了签名组，材料缺失时 hvigor 会直接失败
        run('pnpm', ['ohos:sign', '--app.product', 'dev', ...(args.resign ? ['--resign'] : [])], {
            cwd: repoRoot,
            stdio: 'inherit'
        });
        run('pnpm', ['ohos:build', '--app.product', 'dev', '--debug'], {
            cwd: repoRoot,
            stdio: 'inherit'
        });
    }
    const hap = requireDevHap();

    const verifyDir = path.join(repoRoot, 'build/verify');
    fs.mkdirSync(verifyDir, {recursive: true});

    for (const serial of devices) {
        console.log(`\n[ohos] == 设备 ${serial} ==`);
        run(toolchain.hdc, ['-t', serial, 'shell', 'aa', 'force-stop', devBundleName], {
            stdio: 'inherit'
        });
        installHap(toolchain.hdc, serial, hap);
        run(
            toolchain.hdc,
            ['-t', serial, 'shell', 'aa', 'start', '-b', devBundleName, '-a', abilityName],
            {stdio: 'inherit'}
        );
        // 等待应用完成首帧渲染后再判定存活
        await new Promise(resolve => setTimeout(resolve, STARTUP_WAIT_MS));
        const pid = capture(toolchain.hdc, ['-t', serial, 'shell', 'pidof', devBundleName]);
        if (!pid)
            throw new Error(`(${serial}) 启动 10s 后未找到进程 ${devBundleName}，应用可能崩溃`);
        console.log(`[ohos] (${serial}) 进程存活 pid=${pid}`);

        const remoteShot = `/data/local/tmp/tesslo-verify-${serial}.jpeg`;
        const localShot = path.join(verifyDir, `${serial}-tesslo.jpeg`);
        run(toolchain.hdc, ['-t', serial, 'shell', 'snapshot_display', '-f', remoteShot], {
            stdio: 'inherit'
        });
        run(toolchain.hdc, ['-t', serial, 'file', 'recv', remoteShot, localShot], {
            stdio: 'inherit'
        });
        console.log(`[ohos] (${serial}) 截图：${path.relative(repoRoot, localShot)}`);

        const {lines, bad} = fetchHilog(toolchain.hdc, serial, pid);
        const hilogFile = path.join(verifyDir, `${serial}-hilog.txt`);
        fs.writeFileSync(hilogFile, `${lines.join('\n')}\n`);
        console.log(
            `[ohos] (${serial}) hilog（按 pid 过滤）共 ${lines.length} 行，其中 error/fatal ${bad} 行：` +
                `${path.relative(repoRoot, hilogFile)}`
        );
        if (args.follow) followHilog(toolchain, serial, pid);
    }

    if (args.follow) {
        console.log('\n[ohos] --follow：转发 hilog 中，Ctrl+C 退出');
        // 保持进程存活直到用户中断；子进程随主进程退出
        await new Promise(() => {});
    }
    console.log('\n[ohos] 运行验证完成');
} catch (error) {
    console.error(`[ohos] 运行失败：${errorMessage(error)}`);
    process.exit(1);
}
