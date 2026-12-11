// 代码视图发射器定点测试：代表 opcode 的发射结果 + 规范性边界 +
// 行映射。覆盖率与语料严格编译分别在 coverage / corpus-tsc 两个测试里。

import test from 'node:test';
import assert from 'node:assert/strict';

import {emitRuntimeModule, emitTargetFile} from '../apps/ui/src/codeview/emit-ts.ts';
import {buildLineMap, decodeAnchorId, glowLines} from '../apps/ui/src/codeview/line-map.ts';
import {
    blockInput,
    bodyOf,
    buildBlock,
    flagReporterScript,
    flagScript,
    hatProject,
    numberInput,
    procedureProject,
    textInput
} from './support/codeview-blocks.ts';

/**
 * 发射一个语句 opcode 的单脚本文件正文。
 *
 * @param opcode - Opcode。
 * @param overrides - 覆盖项。
 * @returns 正文。
 */
function emitStatementBody(
    opcode: string,
    overrides?: {
        readonly inputs?: Record<string, unknown>;
        readonly fields?: Record<string, unknown>;
    }
): string {
    return bodyOf(
        emitTargetFile({
            name: 'Sprite',
            blocks: flagScript(opcode, overrides ?? {})
        }).text
    );
}

test('固定头：声明在独立运行时模块里，角色文件只剩横幅 + import + 正文', () => {
    const text = emitTargetFile({name: 'Sprite', blocks: flagScript('motion_movesteps')}).text;
    // 角色文件不再内联声明。
    assert.doesNotMatch(text, /interface TessloRuntime/);
    assert.doesNotMatch(text, /type Value =/);
    // 形态：横幅两行 → 一行 import → 空行 → 正文。
    const lines = text.split('\n');
    assert.match(lines[0] ?? '', /^\/\/ 本文件由 Tesslo/);
    assert.match(lines[1] ?? '', /^\/\/ 运行语义在引擎核心/);
    assert.match(lines[2] ?? '', /^import \{ rt \} from '\.\/tesslo-runtime';$/);
    assert.equal(lines[3] ?? '', '');
});

test('固定头：import 只列正文真正用到的名字', () => {
    // 只用 rt：没有转换函数、没有类型。
    const plain = emitTargetFile({
        name: 'Sprite',
        blocks: flagScript('motion_movesteps', {inputs: {STEPS: numberInput('10')}})
    }).text;
    assert.match(plain, /^import \{ rt \} from '\.\/tesslo-runtime';$/m);
    // 数值槽引用报告器 → toNumber；过程定义 → 两个类型。
    const withReporter: Record<string, unknown> = flagScript('motion_movesteps', {
        inputs: {STEPS: blockInput('rpt')}
    });
    withReporter['rpt'] = buildBlock('motion_xposition', {parent: 'stmt'});
    const converted = emitTargetFile({name: 'Sprite', blocks: withReporter}).text;
    assert.match(converted, /^import \{ rt, toNumber \} from '\.\/tesslo-runtime';$/m);
    // 文本槽引用报告器 → toString。
    const textSlot: Record<string, unknown> = flagScript('looks_say', {
        inputs: {MESSAGE: blockInput('rpt')}
    });
    textSlot['rpt'] = buildBlock('motion_xposition', {parent: 'stmt'});
    assert.match(
        emitTargetFile({name: 'Sprite', blocks: textSlot}).text,
        /^import \{ rt, toString \} from '\.\/tesslo-runtime';$/m
    );
    // 条件位引用报告器 → toBoolean。
    const condition: Record<string, unknown> = flagScript('control_if', {
        inputs: {CONDITION: blockInput('rpt')}
    });
    condition['rpt'] = buildBlock('motion_xposition', {parent: 'stmt'});
    assert.match(
        emitTargetFile({name: 'Sprite', blocks: condition}).text,
        /^import \{ rt, toBoolean \} from '\.\/tesslo-runtime';$/m
    );
    // 过程定义用到两个类型名。
    assert.match(
        emitTargetFile({name: 'Sprite', blocks: procedureProject({proccode: '我的积木 %s'})}).text,
        /^import \{ rt, type Value, type TessloRuntime \} from '\.\/tesslo-runtime';$/m
    );
});

test('固定头：import 里的每个名字都在正文里用到，没有无用导入', () => {
    const reporter: Record<string, unknown> = flagScript('motion_movesteps', {
        inputs: {STEPS: blockInput('rpt')}
    });
    reporter['rpt'] = buildBlock('motion_xposition', {parent: 'stmt'});
    const samples = [
        emitTargetFile({name: 'Sprite', blocks: flagScript('motion_movesteps')}).text,
        emitTargetFile({name: 'Sprite', blocks: reporter}).text,
        emitTargetFile({name: 'Sprite', blocks: procedureProject({proccode: '我的积木 %s'})}).text
    ];
    for (const text of samples) {
        const lines = text.split('\n');
        const importLine = lines[2] ?? '';
        const matched = /^import \{ (.+) \} from '\.\/tesslo-runtime';$/.exec(importLine);
        assert.ok(matched !== null, `import 行形态不对：${importLine}`);
        const body = lines.slice(4).join('\n');
        for (const item of (matched?.[1] ?? '').split(', ')) {
            const name = item.replace(/^type /, '');
            assert.ok(new RegExp(`\\b${name}\\b`).test(body), `无用导入：${name}`);
        }
    }
});

test('固定头：正文没引用运行时时用 export {} 兜底，文件仍是模块', () => {
    const text = emitTargetFile({name: '空角色', blocks: {}}).text;
    assert.match(text, /^export \{\};$/m);
    assert.doesNotMatch(text, /from '\.\/tesslo-runtime'/);
});

test('运行时模块：Value / TessloRuntime / 转换声明齐备，没有死声明', () => {
    const runtime = emitRuntimeModule();
    assert.equal(runtime.fileName, 'tesslo-runtime.ts');
    assert.match(runtime.text, /^\/\/ Tesslo 运行时契约系统模块/m);
    assert.match(runtime.text, /^export type Value = number \| string \| boolean;$/m);
    assert.match(runtime.text, /^export interface TessloRuntime \{$/m);
    assert.match(runtime.text, /^export declare function toNumber\(value: Value\): number;$/m);
    assert.match(runtime.text, /^export declare function toBoolean\(value: Value\): boolean;$/m);
    assert.match(runtime.text, /^export declare function toString\(value: Value\): string;$/m);
    assert.match(runtime.text, /^export declare const rt: TessloRuntime;$/m);
    // 发射器会写这两个成员：缺了 tsc 报 TS2339。
    assert.match(runtime.text, /wait\(seconds: Value\): Promise<void>;/);
    assert.match(runtime.text, /deleteThisClone\(\): void;/);
    // 死声明：发射器从不调用 compare 与自由函数 listIndex。
    assert.doesNotMatch(runtime.text, /function compare/);
    assert.doesNotMatch(runtime.text, /function listIndex/);
});

test('空角色：显示没有积木脚本的注释', () => {
    const text = emitTargetFile({name: '空角色', blocks: {}}).text;
    assert.match(text, /没有积木脚本/);
});

// ==================== 定点快照（运动 / 外观 / 控制 / 运算 / 数据） ====================

test('快照：运动类积木（4 条）', () => {
    assert.equal(
        emitStatementBody('motion_movesteps', {inputs: {STEPS: numberInput('10')}}),
        [
            '// @b:hat',
            'rt.whenFlagClicked(async () => {',
            '    // @b:stmt',
            '    rt.moveSteps(10);',
            '});',
            ''
        ].join('\n')
    );
    assert.match(emitStatementBody('motion_glidesecstoxy'), /await rt\.glideToXY\(0, 0, 0\);/);
    assert.match(emitStatementBody('motion_pointtowards'), /rt\.pointTowards\(""\);/);
    assert.match(emitStatementBody('motion_setrotationstyle'), /rt\.setRotationStyle\("x"\);/);
});

test('快照：外观类积木（4 条）', () => {
    assert.match(
        emitStatementBody('looks_say', {inputs: {MESSAGE: textInput('你好')}}),
        /rt\.say\("你好"\);/
    );
    assert.match(
        emitStatementBody('looks_sayforsecs', {
            inputs: {TEXT: textInput('嗨'), SECS: numberInput('2')}
        }),
        /await rt\.sayForSecs\("嗨", 2\);/
    );
    // 官方 TEXT 键缺失时回退 MESSAGE（compiler/part2.rs:336-348）。
    assert.match(
        emitStatementBody('looks_sayforsecs', {
            inputs: {TEXT: undefined, MESSAGE: textInput('旧工程')}
        }),
        /await rt\.sayForSecs\("旧工程", 0\);/
    );
    assert.match(
        emitStatementBody('looks_gotofrontback', {fields: {FRONT_BACK: ['front', null]}}),
        /rt\.goToFront\(\);/
    );
    assert.match(
        emitStatementBody('looks_gotofrontback', {fields: {FRONT_BACK: ['back', null]}}),
        /rt\.goToBack\(\);/
    );
});

test('快照：控制类积木（5 条）', () => {
    // repeat：计数器 + 循环体 + 每轮让出（完整正文快照）。
    const repeatBody = bodyOf(
        emitTargetFile({
            name: 'Sprite',
            blocks: (() => {
                const blocks = flagScript('control_repeat', {
                    inputs: {TIMES: numberInput('3'), SUBSTACK: blockInput('body')}
                });
                return {
                    ...blocks,
                    body: buildBlock('motion_movesteps', {
                        parent: 'stmt',
                        inputs: {STEPS: numberInput('10')}
                    })
                };
            })()
        }).text
    );
    assert.equal(
        repeatBody,
        [
            '// @b:hat',
            'rt.whenFlagClicked(async () => {',
            '    // @b:stmt',
            '    for (let __i = 0; __i < toNumber(3); __i += 1) {',
            '        // @b:body',
            '        rt.moveSteps(10);',
            '        await rt.yield();',
            '    }',
            '});',
            ''
        ].join('\n')
    );
    // forever：while(true) + 让出。
    assert.match(
        emitStatementBody('control_forever'),
        /while \(true\) \{\n\s*\/\/ （空）\n\s*await rt\.yield\(\);\n\s*\}/
    );
    // if / if_else。
    assert.match(emitStatementBody('control_if'), /if \(false\) \{/);
    assert.match(emitStatementBody('control_if_else'), /\} else \{/);
    // stop 三种语义三种语句。
    assert.match(
        emitStatementBody('control_stop', {fields: {STOP_OPTION: ['all', null]}}),
        /rt\.stopAll\(\);/
    );
    assert.match(
        emitStatementBody('control_stop', {fields: {STOP_OPTION: ['this script', null]}}),
        /\/\/ @b:stmt\n\s*return;/
    );
    assert.match(
        emitStatementBody('control_stop', {
            fields: {STOP_OPTION: ['other scripts in sprite', null]}
        }),
        /rt\.stopOtherScripts\(\);/
    );
});

test('快照：运算类积木（4 条）', () => {
    // 比较：绝不能生成 === / toNumber 比较（cast.rs compare 语义）。
    const equals = emitTargetFile({
        name: 'Sprite',
        blocks: flagReporterScript('operator_equals')
    }).text;
    assert.match(equals, /rt\.equals\(0, 0\)/);
    assert.doesNotMatch(equals, /===/);
    assert.match(
        bodyOf(emitTargetFile({name: 'Sprite', blocks: flagReporterScript('operator_gt')}).text),
        /rt\.greaterThan\(0, 0\)/
    );
    assert.match(
        bodyOf(emitTargetFile({name: 'Sprite', blocks: flagReporterScript('operator_add')}).text),
        /rt\.add\(0, 0\)/
    );
    assert.match(
        bodyOf(
            emitTargetFile({name: 'Sprite', blocks: flagReporterScript('operator_mathop')}).text
        ),
        /rt\.mathOp\("x", 0\)/
    );
});

test('快照：数据类积木（4 条）', () => {
    assert.match(
        emitStatementBody('data_setvariableto', {
            fields: {VARIABLE: ['得分', 'varScore']},
            inputs: {VALUE: numberInput('5')}
        }),
        /rt\.variables\.set\("得分#varScore", 5\);/
    );
    assert.match(
        emitStatementBody('data_changevariableby', {fields: {VARIABLE: ['得分', 'varScore']}}),
        /rt\.variables\.change\("得分#varScore", 0\);/
    );
    assert.match(
        emitStatementBody('data_addtolist', {
            fields: {LIST: ['清单', 'listId']},
            inputs: {ITEM: textInput('元素')}
        }),
        /rt\.lists\.add\("清单#listId", "元素"\);/
    );
    // 列表下标走 rt.listIndex（哨兵语义不丢）。
    assert.match(
        emitStatementBody('data_itemoflist', {
            fields: {LIST: ['清单', 'listId']},
            inputs: {INDEX: textInput('last')}
        }),
        /rt\.lists\.item\("清单#listId", rt\.listIndex\("last"\)\)/
    );
});

test('快照：帽子与侦测（3 条）', () => {
    assert.match(
        bodyOf(
            emitTargetFile({
                name: 'Sprite',
                blocks: hatProject('event_whenkeypressed', {fields: {KEY_OPTION: ['space', null]}})
            })
        ),
        /rt\.whenKeyPressed\("space", async \(\) => \{/
    );
    assert.match(
        bodyOf(
            emitTargetFile({
                name: 'Sprite',
                blocks: hatProject('event_whenbroadcastreceived', {
                    fields: {BROADCAST_OPTION: ['开始', 'bId']}
                })
            })
        ),
        /rt\.whenBroadcastReceived\("开始", async \(\) => \{/
    );
    assert.match(
        bodyOf(
            emitTargetFile({
                name: 'Sprite',
                blocks: (() => {
                    const blocks: Record<string, unknown> = flagScript('sensing_distanceto', {
                        inputs: {DISTANCETOMENU: [1, 'menu']}
                    });
                    blocks['menu'] = {
                        opcode: 'sensing_distancetomenu',
                        next: null,
                        parent: 'stmt',
                        inputs: {},
                        fields: {DISTANCETOMENU: ['_mouse_', null]},
                        shadow: true,
                        topLevel: false
                    };
                    return blocks;
                })()
            })
        ),
        /rt\.distanceTo\("_mouse_"\)/
    );
});

test('快照：自定义积木（定义 + 调用 + 参数报告器）', () => {
    const blocks = procedureProject({
        proccode: '跳跃 %s',
        bodyFirst: 'argUse'
    });
    blocks['argUse'] = buildBlock('argument_reporter_string_number', {
        parent: 'def',
        fields: {VALUE: ['参数', null]}
    });
    const emitted = emitTargetFile({name: 'Sprite', blocks});
    const text = bodyOf(emitted.text);
    assert.match(
        text,
        /async function proc_\w+_\w+\(rt: TessloRuntime, \w+: Value\): Promise<void> \{/
    );
    assert.match(text, /await proc_\w+_\w+\(rt, 1\);/);
    // 类型名来自运行时模块：import 行按正文用到的名字列。
    assert.match(
        emitted.text,
        /^import \{ rt, type Value, type TessloRuntime \} from '\.\/tesslo-runtime';$/m
    );
});

test('边界：自定义积木参数名撞上运行时导出名会被改名', () => {
    // 参数名与运行时模块导出的名字同名时必须改名，否则会遮蔽导入的声明。
    for (const name of ['rt', 'toNumber', 'toBoolean', 'toString', 'Value', 'TessloRuntime']) {
        const base = procedureProject({proccode: '我的积木 %s'});
        const proto = base['proto'];
        const blocks = {
            ...base,
            proto: {
                ...proto,
                mutation: {...(proto?.mutation ?? {}), argumentnames: JSON.stringify([name])}
            }
        };
        const emitted = emitTargetFile({name: 'Sprite', blocks});
        assert.match(
            emitted.text,
            new RegExp(`(rt: TessloRuntime, arg_${name}: Value)`),
            `参数名 ${name} 未改名`
        );
        // 改名后正文仍只用到 rt 与两个类型名。
        assert.match(
            emitted.text,
            /^import \{ rt, type Value, type TessloRuntime \} from '\.\/tesslo-runtime';$/m
        );
    }
});

// ==================== 规范性边界 ====================

test('边界：数字格式（1 / 1.0 / -0 / Infinity / NaN / 垃圾文本）', () => {
    const emit = (text: string): string =>
        bodyOf(
            emitTargetFile({
                name: 'Sprite',
                blocks: flagScript('motion_movesteps', {inputs: {STEPS: numberInput(text)}})
            })
        );
    assert.match(emit('1'), /rt\.moveSteps\(1\);/);
    assert.match(emit('1.0'), /rt\.moveSteps\(1\);/);
    assert.match(emit('-0'), /rt\.moveSteps\(0\);/);
    assert.match(emit('2.5'), /rt\.moveSteps\(2\.5\);/);
    assert.match(emit('1e999'), /rt\.moveSteps\(Infinity\);/);
    assert.match(emit('-1e999'), /rt\.moveSteps\(-Infinity\);/);
    // 引擎用 Rust f64 解析：NaN / inf / infinity 是合法字面量。
    assert.match(emit('NaN'), /rt\.moveSteps\(NaN\);/);
    assert.match(emit('inf'), /rt\.moveSteps\(Infinity\);/);
    assert.match(emit('-Infinity'), /rt\.moveSteps\(-Infinity\);/);
    // 垃圾文本：引擎把数字槽文本 parse 失败落 0（build.rs number_of）。
    assert.match(emit('abc'), /rt\.moveSteps\(0\);/);
    assert.match(emit(''), /rt\.moveSteps\(0\);/);
});

test('边界：字符串转义与 JSON 一致（引号 / 反斜杠 / 换行 / emoji）', () => {
    const text = bodyOf(
        emitTargetFile({
            name: 'Sprite',
            blocks: flagScript('looks_say', {inputs: {MESSAGE: textInput('a"b\\c\nd🎉')}})
        })
    );
    assert.match(text, /rt\.say\("a\\"b\\\\c\\nd🎉"\);/);
});

test("边界：菜单原始值（_mouse_ / don't rotate）不翻译", () => {
    const text = bodyOf(
        emitTargetFile({
            name: 'Sprite',
            blocks: flagScript('motion_setrotationstyle', {fields: {STYLE: ["don't rotate", null]}})
        })
    );
    assert.match(text, /rt\.setRotationStyle\("don't rotate"\);/);
    const goToText = bodyOf(
        emitTargetFile({
            name: 'Sprite',
            blocks: (() => {
                const blocks: Record<string, unknown> = flagScript('motion_goto', {
                    inputs: {TO: [1, 'menu']}
                });
                blocks['menu'] = {
                    opcode: 'motion_goto_menu',
                    next: null,
                    parent: 'stmt',
                    inputs: {},
                    fields: {TO: ['_mouse_', null]},
                    shadow: true,
                    topLevel: false
                };
                return blocks;
            })()
        })
    );
    // 菜单影子块取字段原始值，是字符串字面量，不应再包 toString。
    assert.ok(!goToText.includes('toString'), goToText);
    assert.match(goToText, /rt\.goTo\("_mouse_"\);/);
});

test('边界：同名本地 / 全局变量按 #ID 后缀消歧', () => {
    const text = bodyOf(
        emitTargetFile({
            name: 'Sprite',
            blocks: flagScript('data_setvariableto', {
                fields: {VARIABLE: ['score', 'localId']},
                inputs: {VALUE: numberInput('1')}
            }),
            variables: {localId: ['score', 0]},
            stage: {variables: {globalId: ['score', 0]}}
        })
    );
    assert.match(text, /rt\.variables\.set\("score#localId", 1\);/);
    // 报告器引用同名全局变量时同样带 #ID。
    const globalText = bodyOf(
        emitTargetFile({
            name: 'Sprite',
            blocks: flagReporterScript('data_variable', {
                fields: {VARIABLE: ['score', 'globalId']}
            }),
            variables: {localId: ['score', 0]},
            stage: {variables: {globalId: ['score', 0]}}
        })
    );
    assert.match(globalText, /rt\.variables\.get\("score#globalId"\)/);
});

test('边界：块 ID 特殊字符在锚点里编码、行映射能解回来', () => {
    const weirdId = 'a|b@c/d+e=f g';
    const blocks: Record<string, unknown> = flagScript('motion_movesteps');
    const stmt = {...(blocks['stmt'] as Record<string, unknown>)};
    delete blocks['stmt'];
    blocks[weirdId] = stmt;
    blocks['hat'] = {...(blocks['hat'] as Record<string, unknown>), next: weirdId};
    const result = emitTargetFile({name: 'Sprite', blocks});
    assert.match(result.text, /\/\/ @b:a%7Cb%40c%2Fd%2Be%3Df%20g/);
    const map = buildLineMap(result.text);
    assert.ok(map.blockToLine.has(weirdId));
    assert.equal(decodeAnchorId('a%7Cb%40c%2Fd%2Be%3Df%20g'), weirdId);
});

test('边界：缺失输入默认值（数值 0 / 文本 "" / 布尔 false）', () => {
    assert.match(
        emitStatementBody('motion_movesteps', {inputs: {STEPS: undefined}}),
        /rt\.moveSteps\(0\);/
    );
    assert.match(emitStatementBody('looks_say'), /rt\.say\(""\);/);
    assert.match(emitStatementBody('control_if'), /if \(false\) \{/);
});

test('边界：未支持积木打 TODO 不静默丢弃', () => {
    const text = bodyOf(
        emitTargetFile({
            name: 'Sprite',
            blocks: flagScript('totally_unknown_opcode')
        }).text
    );
    assert.match(text, /\/\/ TODO 未支持的积木：totally_unknown_opcode/);
    // 表达式位：块注释 + 0。
    const reporter = bodyOf(
        emitTargetFile({
            name: 'Sprite',
            blocks: flagReporterScript('unknown_reporter')
        }).text
    );
    assert.match(reporter, /\/\* TODO 未支持的积木：unknown_reporter \*\/ 0/);
});

// ==================== 行映射 ====================

test('行映射：每条语句行归属最近锚点块；每块恰好一行', () => {
    const blocks: Record<string, unknown> = flagScript('control_if_else', {
        inputs: {
            CONDITION: numberInput('1'),
            SUBSTACK: blockInput('yes'),
            SUBSTACK2: blockInput('no')
        }
    });
    blocks['yes'] = buildBlock('looks_show', {parent: 'stmt'});
    blocks['no'] = buildBlock('looks_hide', {parent: 'stmt'});
    const result = emitTargetFile({name: 'Sprite', blocks});
    const map = buildLineMap(result.text);
    for (const id of ['hat', 'stmt', 'yes', 'no']) {
        assert.ok(map.blockToLine.has(id), `缺锚点：${id}`);
    }
    // 语句行映射回自己的块。
    for (const id of ['hat', 'stmt', 'yes', 'no']) {
        const line = map.blockToLine.get(id) ?? -1;
        assert.equal(map.lineToBlock.get(line), id);
    }
    // 每个块 ID 只出现一次。
    const anchorLines = [...map.blockToLine.values()];
    assert.equal(new Set(anchorLines).size, anchorLines.length);
    // 帽子的注册语句行归属帽子块。
    const hatLine = map.blockToLine.get('hat') ?? -1;
    assert.match(result.text.split('\n')[hatLine] ?? '', /rt\.whenFlagClicked/);
});

test('行映射：glowLines 把发光块映射到行', () => {
    const result = emitTargetFile({name: 'Sprite', blocks: flagScript('motion_movesteps')});
    const map = buildLineMap(result.text);
    const lines = glowLines(map, new Set(['stmt']));
    assert.equal(lines.size, 1);
    const line = [...lines][0] ?? -1;
    assert.match(result.text.split('\n')[line] ?? '', /rt\.moveSteps/);
});
