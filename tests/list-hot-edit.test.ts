// 列表运行期热改（LIST-HOT-EDIT）：wasm ABI 直跑。
//
// 验三件事：1 基索引与越界语义、删除/插入后的长度与顺序、运行中改条目
// 被同一线程的 `data_itemoflist` 读到。

import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {CoreSession} from '../apps/ui/src/engine/index.ts';

const repoRoot: string = dirname(dirname(fileURLToPath(import.meta.url)));
const wasmPath: string = join(
    repoRoot,
    'core',
    'target',
    'wasm32-unknown-unknown',
    'release',
    'tesslo_core.wasm'
);
// 一拍长度（毫秒）：运行时默认 33.33ms 的取整不足以在 1 秒内精确落点，
// 这里直接按帧率推进，等待积木按毫秒比较。
const TICK_MS = 16.7;
// 等待积木 1 秒，多推 20 拍保证醒来。
const WAIT_TICKS = 80;

if (!existsSync(wasmPath)) {
    throw new Error(
        `缺少 wasm 产物：${wasmPath}\n` +
            '请先执行 `node scripts/sync-core-wasm.mts`（需要 rustup target wasm32-unknown-unknown）。'
    );
}

/**
 * 造一个带列表与"读列表"脚本的工程。
 *
 * 脚本：绿旗 → 等待 1 秒 → 把「输出」设为列表第 2 项。
 *
 * @param items - 舞台列表 `l1` 的初始内容。
 * @returns Project.json 文本。
 */
function projectWithList(items: readonly (string | number | boolean)[]): string {
    return JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                variables: {out: ['输出', '']},
                lists: {l1: ['清单', [...items]]},
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                visible: true,
                currentCostume: 0,
                volume: 100,
                layerOrder: 1,
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'wait',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    wait: {
                        opcode: 'control_wait',
                        next: 'set',
                        parent: 'hat',
                        inputs: {DURATION: [1, [4, '1']]},
                        fields: {}
                    },
                    set: {
                        opcode: 'data_setvariableto',
                        next: null,
                        parent: 'wait',
                        inputs: {VALUE: [3, 'item', [10, '']]},
                        fields: {VARIABLE: ['输出', 'out']}
                    },
                    item: {
                        opcode: 'data_itemoflist',
                        next: null,
                        parent: 'set',
                        inputs: {INDEX: [1, [4, '2']]},
                        fields: {LIST: ['清单', 'l1']}
                    }
                }
            }
        ]
    });
}

/**
 * 创建并加载一个会话。
 *
 * @param items - 列表初始内容。
 * @returns 已加载作品的会话。
 */
async function sessionWithList(
    items: readonly (string | number | boolean)[]
): Promise<CoreSession> {
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(projectWithList(items));
    return session;
}

/**
 * 推进 n 拍。
 *
 * @param session - 会话。
 * @param ticks - 拍数。
 * @param start - 起始下标（用于让时间连续）。
 */
function tickFor(session: CoreSession, ticks: number, start = 0): void {
    for (let index = start; index < start + ticks; index += 1) {
        session.tick(index * TICK_MS);
    }
}

/**
 * 从帧里读舞台变量。
 *
 * @param session - 会话。
 * @param id - 变量 ID。
 * @returns 变量文本；不存在时为 undefined。
 */
function stageVariable(session: CoreSession, id: string): string | undefined {
    const stage = session.frame().targets.find(target => target.id === 'stage');
    return stage?.variables[id];
}

test('列表 ABI：1 基索引、越界与缺失返回', async () => {
    const session = await sessionWithList(['甲', '乙']);
    assert.equal(session.listLength('l1'), 2);
    assert.equal(session.listItem('l1', 1), '甲', '第 1 项是 1 基的第一个元素');
    assert.equal(session.listItem('l1', 2), '乙');
    assert.equal(session.listItem('l1', 0), null, '0 基非法');
    assert.equal(session.listItem('l1', -1), null, '负索引非法');
    assert.equal(session.listItem('l1', 3), null, '越界返回 null');
    assert.equal(session.listItem('nope', 1), null, '列表不存在返回 null');
    assert.equal(session.listLength('nope'), -2, '列表不存在返回 -2');
    assert.equal(session.setListItem('l1', 0, 'x'), false);
    assert.equal(session.setListItem('l1', 3, 'x'), false);
    assert.equal(session.listLength('l1'), 2, '失败写入不改长度');
});

test('列表 ABI：删除与插入保持长度和顺序', async () => {
    const session = await sessionWithList(['甲', '乙', '丙']);
    assert.equal(session.deleteListItem('l1', 2), true);
    assert.equal(session.listLength('l1'), 2);
    assert.equal(session.listItem('l1', 1), '甲');
    assert.equal(session.listItem('l1', 2), '丙');

    // 长度 + 1 = 追加。
    assert.equal(session.insertListItem('l1', 3, '丁'), true);
    assert.equal(session.listLength('l1'), 3);
    assert.equal(session.listItem('l1', 3), '丁');
    assert.equal(session.insertListItem('l1', 5, '远'), false, '超出长度 + 1 非法');

    assert.equal(session.deleteListItem('l1', 0), false);
    assert.equal(session.listLength('l1'), 3);
});

test('列表 ABI：运行中热改被正在等待的线程读到', async () => {
    const session = await sessionWithList(['甲', '乙']);
    session.greenFlag();
    session.tick(0);
    // 等待积木期间改第 2 项：不重启线程。
    assert.equal(session.setListItem('l1', 2, '42'), true);
    assert.equal(session.listItem('l1', 2), '42');
    tickFor(session, WAIT_TICKS, 1);
    assert.equal(stageVariable(session, 'out'), '42', '脚本应读到热改后的 42');
});

test('列表 ABI：非数字文本按 Scratch 数值语义取用', async () => {
    const session = await sessionWithList(['甲', '乙']);
    session.greenFlag();
    session.tick(0);
    assert.equal(session.setListItem('l1', 2, 'abc'), true);
    assert.equal(session.listItem('l1', 2), 'abc', '文本原样保存');
    tickFor(session, WAIT_TICKS, 1);
    // data_setvariableto 原样写入字符串；数值取用时才转换为 0/NaN。
    assert.equal(stageVariable(session, 'out'), 'abc');
});

test('列表 ABI：未加载项目时返回未加载码', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    assert.equal(session.listLength('l1'), -1);
    assert.equal(session.listItem('l1', 1), null);
    assert.equal(session.setListItem('l1', 1, 'x'), false);
    assert.equal(session.activeThreadCount(), -1);
    assert.equal(session.isRunning(), false);
});

test('列表 ABI：整表快照保留工程 JSON 值类型（停止/保存回写用）', async () => {
    const session = await sessionWithList([1, '甲', true]);
    assert.deepEqual(session.listItems('l1'), [1, '甲', true]);
    // 监视器提交的是文本：覆盖后按字符串写回。
    assert.equal(session.setListItem('l1', 2, '42'), true);
    assert.deepEqual(session.listItems('l1'), [1, '42', true]);
    assert.equal(session.listItems('nope'), null);
    assert.equal(session.listItems(''), null);
});
