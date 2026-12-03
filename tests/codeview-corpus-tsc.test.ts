// 代码视图语料测试：全部语料 .sb3 的全部角色发射结果过 `tsc --strict`，0 错误。
//
// - .sb3 加载复用格式层现成代码（与 compat-roundtrip.test.ts 同路）；
// - `typescript` 是仓库已有 devDependency，只在测试里用，不进产物；
// - corrupt_* / origin.sb3 是负向固定件（zip 无根级 project.json），
//   与 compat-roundtrip 的口径一致地跳过。

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import ts from 'typescript';

import {sb3ToTess} from '../apps/ui/src/engine/formats/index.ts';
import {emitTargetFile, type EmitTargetInput} from '../apps/ui/src/codeview/emit-ts.ts';

// 语料目录（官方固定件 24 个）。
const CORPUS_DIR = join(import.meta.dirname, 'corpus');
// 负向样本：zip 里没有根级 project.json，格式层直接拒绝（corrupt_png 的
// 损坏在素材字节，project.json 可解析，照常参与发射）。
const CORRUPT_SAMPLES: ReadonlySet<string> = new Set([
    'corrupt_svg.sb3',
    'missing_svg.sb3',
    'origin.sb3'
]);

// 输出目录：每次运行全新，避免旧文件混进编译。
const OUT_DIR = join(tmpdir(), `tesslo-codeview-tsc-${process.pid.toString(36)}`);
rmSync(OUT_DIR, {recursive: true, force: true});

/**
 * Sb3 目标的宽松形状（发射器只关心这些字段）。
 */
interface LooseTarget {
    readonly name?: string;
    readonly isStage?: boolean;
    readonly blocks?: Record<string, unknown>;
    readonly variables?: Record<string, unknown>;
    readonly lists?: Record<string, unknown>;
}

test('全部语料角色的发射结果过 tsc --strict（0 错误）', async () => {
    const sb3Files = readdirSync(CORPUS_DIR)
        .filter((name: string): boolean => name.endsWith('.sb3'))
        .sort();
    assert.ok(sb3Files.length >= 20, `语料不足：${sb3Files.length}`);

    const filePaths: string[] = [];
    const emittedFiles: string[] = [];
    let projectCount = 0;
    let targetCount = 0;
    for (const fileName of sb3Files) {
        if (CORRUPT_SAMPLES.has(fileName)) {
            continue;
        }
        const raw: Buffer = readFileSync(join(CORPUS_DIR, fileName));
        const bytes: ArrayBuffer = raw.buffer.slice(
            raw.byteOffset,
            raw.byteOffset + raw.byteLength
        );
        const container = await sb3ToTess(bytes, fileName, 'codeview-tsc');
        const project = container.project as {targets?: unknown} | null;
        const targets = (Array.isArray(project?.targets) ? project?.targets : []) as LooseTarget[];
        const stage = targets.find(target => target.isStage === true) ?? null;
        projectCount += 1;
        const projectDir = join(OUT_DIR, fileName.replace(/\.sb3$/, ''));
        mkdirSync(projectDir, {recursive: true});
        for (const target of targets) {
            targetCount += 1;
            const input: EmitTargetInput = {
                name: String(target.name ?? 'target'),
                isStage: target.isStage === true,
                blocks: target.blocks ?? {},
                variables: target.variables ?? {},
                lists: target.lists ?? {},
                stage:
                    stage === null
                        ? null
                        : {
                              variables: stage.variables ?? {},
                              lists: stage.lists ?? {}
                          }
            };
            const emitted = emitTargetFile(input);
            const filePath = join(projectDir, emitted.fileName);
            const {writeFileSync} = await import('node:fs');
            writeFileSync(filePath, emitted.text);
            filePaths.push(filePath);
            emittedFiles.push(`${fileName}/${emitted.fileName}`);
        }
    }
    assert.ok(projectCount >= 20, `可解析语料不足：${projectCount}`);
    assert.ok(targetCount > 0, '语料里没有任何角色');

    // 一次性编译全部发射文件（每个文件都是独立模块，互不冲突）。
    const program = ts.createProgram({
        rootNames: filePaths,
        options: {
            strict: true,
            noEmit: true,
            target: ts.ScriptTarget.ES2022,
            lib: ['lib.es2022.d.ts'],
            skipLibCheck: true,
            noUncheckedIndexedAccess: true
        }
    });
    const diagnostics = ts
        .getPreEmitDiagnostics(program)
        .filter(diagnostic => (diagnostic.file?.fileName ?? '').startsWith(OUT_DIR));
    const messages = diagnostics.map(
        diagnostic =>
            `${diagnostic.file?.fileName.replace(`${OUT_DIR}/`, '')}: ${ts.flattenDiagnosticMessageText(
                diagnostic.messageText,
                '\n'
            )}`
    );
    assert.equal(
        diagnostics.length,
        0,
        `tsc --strict 有 ${diagnostics.length} 个错误：\n${messages.slice(0, 20).join('\n')}`
    );
    console.log(
        `[codeview] 语料 ${projectCount} 个项目 / ${targetCount} 个角色 / ${emittedFiles.length} 个文件全部通过 tsc --strict`
    );
    // 结束清理（失败时留下现场便于排查）。
    rmSync(OUT_DIR, {recursive: true, force: true});
});
