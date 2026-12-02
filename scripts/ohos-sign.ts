// 鸿蒙签名入口：只管签名，不构建。
//   dev          —— 调试签名可用性检查，缺失/失效/--resign 时用 devecocli 重新生成
//                   （devecocli 只认 AppScope/app.json5 的原始包名，期间临时换名并还原）。
//   其它 product —— 只校验签名配置齐全（product 存在、挂了签名组、签名组存在、
//                   材料三件存在），绝不生成任何材料；材料申请见 docs/release-signing.md。
//
// 签名组绑定在 hvigor product 上：新增一组证书 = 在 build-profile.json5 加一个
// signingConfig 和一个引用它的 product，选择证书的参数就是 product 名。
//
// 用法：pnpm ohos:sign [--app.product <名称>] [--resign]
import {
    checkProductSigning,
    devBundleName,
    ensureBuildProfile,
    errorMessage,
    healAppBundleName,
    ensureDevSigning,
    resolveOhosToolchain
} from './ohos-common.ts';

// 非调试签名材料缺失时的指引文案
const SIGNING_HINT =
    '材料申请与配置见 docs/release-signing.md；密文密码用 pnpm ohos:sign:encrypt 生成';

/**
 * 解析命令行：--app.product <名称>（build-profile.json5 里任意 product，默认 dev， 同时接受
 * --app.product=<名称>）、--resign 强制重签（仅 dev 调试签名生效）。
 *
 * @returns [product, resign]
 */
function parseArgs(): [string, boolean] {
    let product = 'dev';
    let resign = false;
    const argv = process.argv.slice(2);
    for (let i = 0; i < argv.length; i += 1) {
        const flag = argv[i];
        if (flag === '--app.product') {
            const value = argv[i + 1];
            if (!value || value.startsWith('--')) {
                throw new Error(`--app.product 需要 product 名称，收到：${value ?? '（缺参）'}`);
            }
            product = value;
            i += 1;
        } else if (flag.startsWith('--app.product=')) {
            const value = flag.slice('--app.product='.length);
            if (!value) throw new Error('--app.product= 需要 product 名称');
            product = value;
        } else if (flag === '--resign') {
            resign = true;
        } else {
            throw new Error(`未知参数：${flag}（可用：--app.product <名称> --resign）`);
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
    // 任何签名操作前先修复可能的中断残留（app.json5 停在 dev 包名）
    healAppBundleName();
    if (product === 'dev') {
        ensureDevSigning({toolchain, resign});
        console.log(`[ohos] dev 调试签名可用（包名 ${devBundleName}）`);
    } else {
        if (resign) console.warn('[ohos] --resign 只对 dev 调试签名生效，本次忽略');
        // 非调试 product：只校验，绝不生成任何材料
        const {problems, material} = checkProductSigning(product);
        if (problems.length) {
            for (const problem of problems)
                console.error(`[ohos] ${product} 签名配置问题：${problem}`);
            console.error(`[ohos] ${SIGNING_HINT}`);
            process.exit(1);
        }
        console.log(`[ohos] ${product} 签名配置齐全：`);
        console.log(`  证书: ${material.certpath}`);
        console.log(`  密钥库: ${material.storeFile}`);
        console.log(`  Profile: ${material.profile}`);
    }
} catch (error) {
    console.error(`[ohos] 签名失败：${errorMessage(error)}`);
    process.exit(1);
}
