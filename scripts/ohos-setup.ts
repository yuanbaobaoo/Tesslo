// 鸿蒙链路自愈安装：CLT（复用 env 脚本）与 ohrs 存在性检查。
// ohrs 是 Rust 壳交叉编译工具（ohos-rs），缺失时只提示安装命令，不自动安装。
import {errorMessage, repoRoot, requireOhrs, run} from './ohos-common.ts';

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

try {
    // 1. CLT 自愈（现成组件跳过；env:install 会强装，已存在时原地校验）
    run(process.execPath, ['scripts/env.ts', 'install'], {cwd: repoRoot, stdio: 'inherit'});
    // 2. ohrs 检查：Rust 壳交叉编译的硬依赖，缺失即失败并给出安装命令
    console.log(`[ohos] ohrs：${requireOhrs()}`);
    console.log('[ohos] setup 完成');
} catch (error) {
    console.error(`[ohos] setup 失败：${errorMessage(error)}`);
    process.exit(1);
}
