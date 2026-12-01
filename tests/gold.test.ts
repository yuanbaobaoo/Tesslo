// 金标准回归：用模块提交的官方快照比对自研核心，不需要官方 VM。
//
// 快照由 `scripts/build-gold.ts` 生成（20 拍）；长尾语义仍由
// `tests/runtime-diff.test.ts` 的实时差分覆盖。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

import {REPO_ROOT} from './support/paths.ts';
import {compareFrame, coreTrace} from './support/trace.ts';

interface GoldCase {
    readonly name: string;
    readonly project: Record<string, unknown>;
    readonly ticks: Array<Record<string, unknown>>;
}

const goldDir = join(REPO_ROOT, 'tests', 'gold');
const files = readdirSync(goldDir)
    .filter(file => file.endsWith('.json'))
    .sort();
assert.ok(files.length > 0, 'tests/gold 里应当有金标准快照（先跑 scripts/build-gold.ts）');

for (const file of files) {
    const gold = JSON.parse(readFileSync(join(goldDir, file), 'utf8')) as GoldCase;
    test(`金标准 ${file}：${gold.name}`, () => {
        const core = coreTrace(gold.project, gold.ticks.length);
        assert.equal(core.length, gold.ticks.length, '拍数应当一致');
        for (let tick = 0; tick < gold.ticks.length; tick += 1) {
            compareFrame(core[tick], gold.ticks[tick], tick, `gold:${file}`);
        }
    });
}
