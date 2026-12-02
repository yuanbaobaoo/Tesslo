// 生成交付用的密钥库与 CSR：bun run signing:keygen [--force]
// 交互式询问：证书名称（文件名、密钥别名与证书 CN——CN 只是本地自签证书的
// 占位主题，AGC 签发时会按账号重新生成，与应用包名无关）、密码（不回显，输两遍）。
// 产物默认写到当前目录 .certs/ 下：<名称>.p12（0600）与 <名称>.csr。
// .certs/ 含私钥，已入 .gitignore。
// 后续：AGC「证书管理」上传 CSR 申请发布证书下载 .cer，「Profile 管理」申请
// 发布 Profile 下载 .p7b；再把材料路径、keyAlias、密码手工填进
// build-profile.json5 的 release signingConfig（见 docs/release-signing.md）。
// 注意：同名重新生成会作废用旧密钥签发的证书，需 --force 并二次确认。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import readline from 'node:readline';

import {encryptPassword} from './signing-encrypt.ts';

/**
 * 应用的正式包名；发布 Profile 必须按它申请。
 */
const BUNDLE_NAME = 'io.github.yuanbaobaoo.tesslo';

/**
 * 取错误的可读文本（catch 到的是 unknown）。
 *
 * @param error - 捕获到的异常。
 * @returns 单行说明。
 */
function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * 定位 JDK 的 keytool：先看 JAVA_HOME，再退回 PATH。
 *
 * @returns Keytool 可执行文件路径；找不到返回 null。
 */
function findKeytool(): string | null {
    const exe = process.platform === 'win32' ? 'keytool.exe' : 'keytool';
    const javaHome = process.env['JAVA_HOME'];
    if (javaHome !== undefined && javaHome !== '') {
        const candidate = path.join(javaHome, 'bin', exe);
        if (fs.existsSync(candidate)) {
            return candidate;
        }
    }
    const onPath = process.env['PATH'] ?? '';
    for (const dir of onPath.split(path.delimiter)) {
        const candidate = path.join(dir, exe);
        if (fs.existsSync(candidate)) {
            return candidate;
        }
    }
    return null;
}

/**
 * 行式/密码式交互提示：密码不回显。
 *
 * @returns 提问接口；用完调用 close。
 */
function createPrompts(): {
    line(prompt: string): Promise<string>;
    password(prompt: string): Promise<string>;
    close(): void;
} {
    // Node 的 readline 没有公开"改写输出"的接口；密码回显靠内部钩子屏蔽。
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    }) as readline.Interface & {
        _writeToOutput: (text: string) => void;
    };
    const write = rl._writeToOutput.bind(rl);
    const buffered: string[] = [];
    const waiters: Array<(answer: string) => void> = [];
    rl.on('line', answer => {
        const waiter = waiters.shift();
        if (waiter) waiter(answer);
        else buffered.push(answer);
    });
    // EOF（Ctrl-D / 管道结束）：未完成的提问以空串收尾，由调用方校验报错
    rl.on('close', () => {
        while (waiters.length) waiters.shift()?.('');
    });
    const nextAnswer = (): Promise<string> => {
        const next = buffered.shift();
        if (next !== undefined) return Promise.resolve(next);
        return new Promise(resolve => waiters.push(resolve));
    };
    return {
        async line(prompt: string): Promise<string> {
            process.stdout.write(prompt);
            return (await nextAnswer()).trim();
        },
        async password(prompt: string): Promise<string> {
            process.stdout.write(prompt);
            rl._writeToOutput = () => {};
            const answer = await nextAnswer();
            rl._writeToOutput = write;
            process.stdout.write('\n');
            return answer;
        },
        close: () => rl.close()
    };
}

const args = new Set(process.argv.slice(2));

try {
    if (!process.stdin.isTTY) {
        throw new Error('请在终端交互运行（需要输入名称与密码）');
    }
    const keytool = findKeytool();
    if (!keytool) {
        throw new Error('未找到 JDK keytool（JDK 是构建前置硬依赖，见 docs/build.md）');
    }
    const prompts = createPrompts();

    const certName =
        (await prompts.line(`证书名称（文件名、密钥别名与证书 CN，默认 app-release）：`)) ||
        'app-release';
    if (!/^[A-Za-z0-9._-]+$/.test(certName)) {
        throw new Error('证书名称只能包含字母、数字、点、下划线、连字符');
    }

    const outDir = path.resolve('.certs');
    const p12 = path.join(outDir, `${certName}.p12`);
    const csr = path.join(outDir, `${certName}.csr`);
    if (fs.existsSync(p12)) {
        if (!args.has('--force')) {
            throw new Error(
                `${p12} 已存在。同名重新生成会作废用旧密钥签发的证书；确认请加 --force`
            );
        }
        const yes = (
            await prompts.line(`重新生成将作废用 ${certName} 旧密钥签发的证书，确认请输入 yes：`)
        ).toLowerCase();
        if (yes !== 'yes') throw new Error('已取消，未做任何改动');
    }

    const password = await prompts.password('设置密钥库密码（不回显）：');
    const confirmed = await prompts.password('再输入一次确认（不回显）：');
    prompts.close();
    if (!password) throw new Error('密码为空，已取消');
    if (password !== confirmed) throw new Error('两次输入不一致，已取消');

    fs.mkdirSync(outDir, {recursive: true});
    // 密码经 0600 临时文件传递，不上命令行
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesslo-keygen-'));
    const pwFile = path.join(tmpDir, 'pw');
    try {
        fs.writeFileSync(pwFile, password, {mode: 0o600});
        const gen = spawnSync(
            keytool,
            [
                '-genkeypair',
                '-keystore',
                p12,
                '-storetype',
                'PKCS12',
                '-alias',
                certName,
                '-keyalg',
                'EC',
                '-groupname',
                'secp256r1',
                '-dname',
                `CN=${certName}`,
                '-storepass:file',
                pwFile,
                '-keypass:file',
                pwFile
            ],
            {encoding: 'utf8'}
        );
        if (gen.status !== 0) throw new Error(`keytool -genkeypair 失败：${gen.stderr}`);
        const req = spawnSync(
            keytool,
            [
                '-certreq',
                '-keystore',
                p12,
                '-storetype',
                'PKCS12',
                '-alias',
                certName,
                '-file',
                csr,
                '-storepass:file',
                pwFile
            ],
            {encoding: 'utf8'}
        );
        if (req.status !== 0) throw new Error(`keytool -certreq 失败：${req.stderr}`);
    } finally {
        fs.rmSync(tmpDir, {recursive: true, force: true});
    }
    fs.chmodSync(p12, 0o600);
    if (!fs.existsSync(csr)) throw new Error('CSR 未生成');
    console.log(`[signing:keygen] 密钥库：${p12}（0600）`);
    console.log(`[signing:keygen] CSR：${csr}`);
    // hvigor 只认 DevEco 密文格式的密码（明文报 00303116），顺手给出，免得再跑一次加密工具
    let encrypted: string | null = null;
    try {
        encrypted = encryptPassword(password);
    } catch (error) {
        console.log(`[signing:keygen] 无法生成密码密文（${errorMessage(error)}）`);
    }
    if (encrypted) {
        console.log('[signing:keygen] keyPassword/storePassword 密文（两处填同一串）：');
        console.log(encrypted);
    }
    console.log(`
接下来（发布证书只能由 AGC 签发，devecocli 仅支持调试签名）：
  1. AGC「证书管理」上传 ${csr} 申请【发布证书】，下载 .cer
  2. AGC「Profile 管理」申请【发布】Profile（选该证书 + ${BUNDLE_NAME}），下载 .p7b
  3. 把材料路径、keyAlias（即 ${certName}）与密码手工填进 build-profile.json5
     的 release signingConfig（字段说明见 docs/release-signing.md；
     certpath 必须是单证书文件，证书链需自行拆出叶子证书）
  4. bun run build:desktop:ohos`);
} catch (error) {
    console.error(`[signing:keygen] ${errorMessage(error)}`);
    process.exit(1);
}
