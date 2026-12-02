// 鸿蒙签名入口：只管签名，不构建。
//   dev     —— 调试签名可用性检查，缺失/失效/--resign 时用 devecocli 重新生成
//              （devecocli 只认 AppScope/app.json5 的原始包名，期间临时换名并还原）。
//   release —— 只校验上架签名配置齐全，绝不生成；材料申请见 docs/release-signing.md。
//
// 用法：pnpm ohos:sign [--product dev|release] [--resign]
import {
    checkReleaseSigning,
    devBundleName,
    ensureBuildProfile,
    errorMessage,
    healAppBundleName,
    ensureDevSigning,
    resolveOhosToolchain
} from './ohos-common.ts';

// release 签名材料缺失时的指引文案
const RELEASE_HINT =
    '材料申请与配置见 docs/release-signing.md；密文密码用 pnpm signing:encrypt 生成';

/**
 * 解析命令行：--product dev|release（默认 dev）、--resign 强制重签（仅 dev）。
 *
 * @returns [product, resign]
 */
function parseArgs(): [string, boolean] {
    let product = 'dev';
    let resign = false;
    const argv = process.argv.slice(2);
    for (let i = 0; i < argv.length; i += 1) {
        const flag = argv[i];
        if (flag === '--resign') resign = true;
        else if (flag === '--product') {
            const value = argv[i + 1];
            if (value !== 'dev' && value !== 'release') {
                throw new Error(`--product 只接受 dev | release，收到：${value ?? '（缺参）'}`);
            }
            product = value;
            i += 1;
        } else {
            throw new Error(`未知参数：${flag}（可用：--product <dev|release> --resign）`);
        }
    }
    return [product, resign];
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

try {
    const [product, resign] = parseArgs();
    const toolchain = resolveOhosToolchain();
    // 本机配置缺失时从模板复制；已存在则一律不改写
    ensureBuildProfile();
    // 任何构建前先修复可能的中断残留（app.json5 停在 dev 包名）
    healAppBundleName();
    if (product === 'dev') {
        ensureDevSigning({toolchain, resign});
        console.log(`[ohos] dev 调试签名可用（包名 ${devBundleName}）`);
    } else {
        // release：只校验，绝不触发调试签名、绝不生成任何材料
        const {problems, material} = checkReleaseSigning();
        if (problems.length) {
            for (const problem of problems)
                console.error(`[ohos] release 签名配置问题：${problem}`);
            console.error(`[ohos] ${RELEASE_HINT}`);
            process.exit(1);
        }
        console.log('[ohos] release 签名配置齐全：');
        console.log(`  证书: ${material.certpath}`);
        console.log(`  密钥库: ${material.storeFile}`);
        console.log(`  Profile: ${material.profile}`);
    }
} catch (error) {
    console.error(`[ohos] 签名失败：${errorMessage(error)}`);
    process.exit(1);
}
