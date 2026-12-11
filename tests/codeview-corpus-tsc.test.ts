// 代码视图语料测试：全部语料 .sb3 的全部角色发射结果过 `tsc --strict`，0 错误。
//
// - .sb3 加载复用格式层现成代码（与 compat-roundtrip.test.ts 同路）；
// - `typescript` 是仓库已有 devDependency，只在测试里用，不进产物；
// - corrupt_* / origin.sb3 是负向固定件（zip 无根级 project.json），
//   与 compat-roundtrip 的口径一致地跳过；
// - 每个项目目录里额外落一份运行时契约模块（tesslo-runtime.ts）：角色文件按
//   `./tesslo-runtime` 相对路径 import 它，模块自身的诊断也计入 0 错误断言。

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import ts from 'typescript';

import {sb3ToTess} from '../apps/ui/src/engine/formats/index.ts';
import {emitProjectFiles, type EmitTargetInput} from '../apps/ui/src/codeview/emit-ts.ts';
import {RUNTIME_OPCODES} from '../apps/ui/src/codeview/dialect.ts';
import {minimalBlocksFor} from './support/codeview-blocks.ts';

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

// 合成工程目录名（与语料项目同级，独立成组便于定位诊断）。
const SYNTHETIC_DIR = '_synthetic';

/**
 * Tsc 编译选项：语料与合成工程共用同一套严格口径。
 */
const TSC_OPTIONS: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts'],
    skipLibCheck: true,
    noUncheckedIndexedAccess: true
};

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

/**
 * 编译一批文件，返回错误信息列表（只统计输出目录内的诊断）。
 *
 * @param filePaths - 文件路径。
 * @returns 错误信息列表。
 */
function compileErrors(filePaths: readonly string[]): string[] {
    const program = ts.createProgram({rootNames: [...filePaths], options: TSC_OPTIONS});
    return ts
        .getPreEmitDiagnostics(program)
        .filter(diagnostic => (diagnostic.file?.fileName ?? '').startsWith(OUT_DIR))
        .map(
            diagnostic =>
                `${diagnostic.file?.fileName.replace(`${OUT_DIR}/`, '')}: ${ts.flattenDiagnosticMessageText(
                    diagnostic.messageText,
                    '\n'
                )}`
        );
}

/**
 * 落盘「全 opcode 合成工程」：每个 opcode 一个角色。
 *
 * 语料里没有 control_wait / control_delete_this_clone 这类 opcode， 合成工程补上：运行时契约少一个成员，发射器就会写出 tsc 报错的代码。
 *
 * @returns 落盘文件路径。
 */
function writeSyntheticProject(): string[] {
    const projectDir = join(OUT_DIR, SYNTHETIC_DIR);
    mkdirSync(projectDir, {recursive: true});
    const targets: EmitTargetInput[] = RUNTIME_OPCODES.map(opcode => ({
        name: `Opcode_${opcode}`,
        blocks: minimalBlocksFor(opcode) as Record<string, unknown>,
        variables: {vid: ['n', 0]},
        lists: {lid: ['清单', []]},
        stage: {variables: {gid: ['n', 0]}, lists: {glid: ['清单', []]}}
    }));
    const paths: string[] = [];
    for (const file of emitProjectFiles(targets)) {
        const filePath = join(projectDir, file.fileName);
        writeFileSync(filePath, file.text);
        paths.push(filePath);
    }
    return paths;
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
        const inputs: EmitTargetInput[] = targets.map(target => ({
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
        }));
        targetCount += inputs.length;
        // 首个文件是运行时契约模块：角色文件按相对路径 import 它，模块自身的诊断一起算。
        for (const file of emitProjectFiles(inputs)) {
            const filePath = join(projectDir, file.fileName);
            writeFileSync(filePath, file.text);
            filePaths.push(filePath);
            emittedFiles.push(`${fileName}/${file.fileName}`);
        }
    }
    assert.ok(projectCount >= 20, `可解析语料不足：${projectCount}`);
    assert.ok(targetCount > 0, '语料里没有任何角色');

    // 一次性编译全部发射文件与合成工程（每个文件都是独立模块，互不冲突）。
    filePaths.push(...writeSyntheticProject());
    const messages = compileErrors(filePaths);
    assert.equal(
        messages.length,
        0,
        `tsc --strict 有 ${messages.length} 个错误：\n${messages.slice(0, 20).join('\n')}`
    );
    console.log(
        `[codeview] 语料 ${projectCount} 个项目 / ${targetCount} 个角色 / ${emittedFiles.length} 个文件全部通过 tsc --strict`
    );
    // 结束清理（失败时留下现场便于排查）。
    rmSync(OUT_DIR, {recursive: true, force: true});
});

test('全 opcode 合成工程过 tsc --strict（0 错误）', () => {
    // 运行时契约与发射器漂移的守门：契约少一个成员（如 wait / deleteThisClone），
    // 合成工程就会写出 tsc 报 TS2339 的代码。
    const paths = writeSyntheticProject();
    assert.ok(paths.length > RUNTIME_OPCODES.length, `合成工程文件过少：${paths.length}`);
    const messages = compileErrors(paths);
    assert.equal(
        messages.length,
        0,
        `全 opcode 合成工程 tsc --strict 有 ${messages.length} 个错误：\n${messages
            .slice(0, 20)
            .join('\n')}`
    );
    console.log(`[codeview] 全 opcode 合成工程 ${paths.length} 个文件全部通过 tsc --strict`);
    rmSync(OUT_DIR, {recursive: true, force: true});
});
