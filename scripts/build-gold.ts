// 生成金标准快照：跑官方引擎，把逐拍状态固化到 `tests/gold/`。
//
// 用法：`node scripts/build-gold.ts`
// 需要官方 VM 的 node 构建产物（`pnpm build:compat-deps`）。
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

import {CASES, patchedProject} from '../tests/support/cases.ts';
import {officialTrace} from '../tests/support/diff-harness.ts';
import {REPO_ROOT} from '../tests/support/paths.ts';

const goldDir = join(REPO_ROOT, 'tests', 'gold');
mkdirSync(goldDir, {recursive: true});

let total = 0;
for (const [index, testCase] of CASES.entries()) {
    const project = await patchedProject(testCase);
    // 只固化前 20 拍：金标准用于没有官方 VM 的回归，长尾交给实时差分。
    const ticks = (await officialTrace(project)).slice(0, 20);
    const payload = JSON.stringify({name: testCase.name, project, ticks});
    const file = join(goldDir, `case-${String(index).padStart(2, '0')}.json`);
    writeFileSync(file, payload);
    total += payload.length;
    console.log(`case-${String(index).padStart(2, '0')} ${testCase.name} ${(payload.length / 1024).toFixed(1)}KB`);
}
console.log(`共 ${CASES.length} 个用例，${(total / 1024).toFixed(1)}KB`);
