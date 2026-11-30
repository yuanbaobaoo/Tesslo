// 代码视图：生成物可读性 + 能被 TypeScript 严格模式编译。
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {emitTs, RUNTIME_HEADER, type Sb3Project} from '../src/index.ts';
import {CASES, patchedProject} from '../../../tests/support/cases.ts';
import {REPO_ROOT} from '../../../tests/support/paths.ts';

const SAMPLE: Sb3Project = {
    targets: [
        {
            name: 'Sprite1',
            blocks: {
                hat: {
                    opcode: 'event_whenflagclicked', next: 'wait', parent: null,
                    inputs: {}, fields: {}, topLevel: true
                },
                wait: {
                    opcode: 'control_wait', next: 'repeat', parent: 'hat',
                    inputs: {DURATION: [1, [4, '0.5']]}, fields: {}
                },
                repeat: {
                    opcode: 'control_repeat', next: null, parent: 'wait',
                    inputs: {TIMES: [1, [4, '3']], SUBSTACK: [2, 'set']}, fields: {}
                },
                set: {
                    opcode: 'data_setvariableto', next: 'say', parent: 'repeat',
                    inputs: {VALUE: [3, 'add']}, fields: {VARIABLE: ['计数', 'v1']}
                },
                add: {
                    opcode: 'operator_add', next: null, parent: 'set',
                    inputs: {NUM1: [3, [12, '计数', 'v1']], NUM2: [1, [4, '1']]}, fields: {}
                },
                say: {
                    opcode: 'looks_say', next: 'hidden', parent: 'set',
                    inputs: {MESSAGE: [1, [10, '你好']]}, fields: {}
                },
                hidden: {
                    opcode: 'looks_hide', next: 'unknown', parent: 'say',
                    inputs: {}, fields: {}
                },
                unknown: {
                    opcode: 'made_up_block', next: null, parent: 'hidden',
                    inputs: {}, fields: {}
                }
            }
        }
    ]
};

test('emitTs：语句顺序、变量与函数名可读', () => {
    const files = emitTs(SAMPLE);
    assert.equal(files.length, 1);
    const text = files[0]?.text ?? '';
    assert.match(text, /import \{toNumber, type TessloRuntime, type Value\} from '\.\/runtime';/);
    assert.match(text, /export async function greenFlag\(rt: TessloRuntime\): Promise<void> \{/);
    assert.match(text, /当绿旗被点击/);
    assert.match(text, /await rt\.wait\(0\.5\);/);
    assert.match(text, /for \(let i = 0; i < toNumber\(3\); i \+= 1\) \{/, '重复执行应当是 for 循环');
    assert.match(text, /rt\.variables\.set\("计数", \(toNumber\(rt\.variables\.get\("计数"\)\) \+ toNumber\(1\)\)\);/);
    assert.match(text, /rt\.say\("你好"\);/);
    assert.match(text, /rt\.hide\(\);/);
    assert.match(text, /\/\/ TODO 未支持：made_up_block/, '未支持的积木不能静默丢弃');
    assert.match(text, /await rt\.yield\(\);/, '循环体每轮让出');
});

test('emitTs：多角色各生成一个文件', () => {
    const files = emitTs({
        targets: [
            {name: 'Stage', isStage: true, blocks: {}},
            {name: 'Sprite1', blocks: {}},
            {name: '角色 2', blocks: {}}
        ]
    });
    assert.deepEqual(files.map(file => file.name), ['Stage.ts', 'Sprite1.ts', 'item_2.ts']);
    for (const file of files) {
        assert.match(file.text, /没有脚本/);
    }
});

// 用仓库自带的 tsc 严格编译生成物：语法与类型都要过。
const typecheck = (files: Array<{name: string; text: string}>): void => {
    const dir = mkdtempSync(join(tmpdir(), 'tesslo-codegen-'));
    writeFileSync(join(dir, 'runtime.ts'), RUNTIME_HEADER);
    for (const file of files) {
        writeFileSync(join(dir, file.name), file.text);
    }
    execFileSync(
        join(REPO_ROOT, 'node_modules', '.bin', 'tsc'),
        [
            '--noEmit', '--strict', '--target', 'ES2022',
            '--module', 'ESNext', '--moduleResolution', 'Bundler',
            'runtime.ts', ...files.map(file => file.name)
        ],
        {cwd: dir, encoding: 'utf8', stdio: 'pipe'}
    );
};

test('emitTs：生成物通过 tsc --strict', () => {
    typecheck(emitTs(SAMPLE));
});

test('emitTs：全部差分用例的生成物都通过 tsc --strict', async () => {
    const all: Array<{name: string; text: string}> = [];
    for (const [index, testCase] of CASES.entries()) {
        const project = (await patchedProject(testCase)) as unknown as Sb3Project;
        for (const file of emitTs(project)) {
            all.push({name: `case${String(index).padStart(2, '0')}_${file.name}`, text: file.text});
        }
    }
    assert.ok(all.length >= CASES.length, '每个用例至少一个文件');
    typecheck(all);
});
