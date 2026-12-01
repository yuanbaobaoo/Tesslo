// 自研核心的轨迹与帧比对：不依赖官方 VM，金标准测试也能用。
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {REPO_ROOT, STEP_MS, TICKS} from './paths.ts';

const traceBin = join(REPO_ROOT, 'packages', 'target', 'debug', 'tesslo-trace');

// 自研侧逐拍轨迹（跑 trace bin）。
export interface ScheduledClick {
    /**
     * 第几拍注入。
     */
    readonly tick: number;
    /**
     * 目标 ID 或名字。
     */
    readonly target: string;
}

export interface ScheduledKey {
    /**
     * 第几拍注入。
     */
    readonly tick: number;
    /**
     * 归一化后的 Scratch 键名。
     */
    readonly key: string;
}

export const coreTrace = (
    project: Record<string, unknown>,
    ticks = TICKS,
    clicks: readonly ScheduledClick[] = [],
    keys: readonly ScheduledKey[] = []
): Array<Record<string, unknown>> => {
    const dir = mkdtempSync(join(tmpdir(), 'tesslo-diff-'));
    const file = join(dir, 'project.json');
    writeFileSync(file, JSON.stringify(project));
    const clickArgs = clicks.flatMap(click => ['--click', `${click.tick}:${click.target}`]);
    const keyArgs = keys.flatMap(entry => ['--key', `${entry.tick}:${entry.key}`]);
    const stdout: string = execFileSync(
        traceBin,
        [
            '--project',
            file,
            '--ticks',
            String(ticks),
            '--step-ms',
            String(STEP_MS),
            ...clickArgs,
            ...keyArgs
        ],
        {encoding: 'utf8'}
    );
    const parsed = JSON.parse(stdout) as {
        ticks: Array<{targets: Array<Record<string, unknown>>}>;
    };
    return parsed.ticks.map(frame => ({targets: frame.targets}));
};

// 比对两个引擎在同名目标上的可观测字段。
export const compareFrame = (
    core: Record<string, unknown>,
    official: Record<string, unknown>,
    tick: number,
    label: string
): void => {
    const coreTargets = core['targets'] as Array<Record<string, unknown>>;
    const officialTargets = official['targets'] as Array<Record<string, unknown>>;
    assert.equal(coreTargets.length, officialTargets.length, `${label} 第 ${tick} 拍目标数不一致`);
    for (let index = 0; index < officialTargets.length; index += 1) {
        const expected = officialTargets[index];
        const actual = coreTargets[index];
        assert.ok(actual, `${label} 第 ${tick} 拍缺少第 ${index} 个目标`);
        assert.equal(
            actual['name'],
            expected['name'],
            `${label} 第 ${tick} 拍第 ${index} 个目标名字不一致`
        );
        assert.equal(
            actual['isClone'],
            expected['isClone'],
            `${label} 第 ${tick} 拍第 ${index} 个目标克隆标记不一致`
        );
        for (const field of ['x', 'y', 'direction', 'size']) {
            const a = actual[field] as number;
            const b = expected[field] as number;
            assert.ok(
                Math.abs(a - b) < 1e-9,
                `${label} 第 ${tick} 拍 ${String(expected['name'])}.${field} 不一致：core=${a} official=${b}`
            );
        }
        assert.equal(actual['visible'], expected['visible'], `${label} 第 ${tick} 拍可见性不一致`);
        assert.equal(
            actual['costume'],
            expected['costume'],
            `${label} 第 ${tick} 拍造型序号不一致：core=${String(actual['costume'])} official=${String(expected['costume'])}`
        );
        assert.deepEqual(
            actual['variables'],
            expected['variables'],
            `${label} 第 ${tick} 拍变量不一致：core=${JSON.stringify(actual['variables'])} official=${JSON.stringify(expected['variables'])}`
        );
        assert.equal(
            actual['rotationStyle'],
            expected['rotationStyle'],
            `${label} 第 ${tick} 拍旋转风格不一致：core=${String(actual['rotationStyle'])} official=${String(expected['rotationStyle'])}`
        );
        assert.equal(
            actual['layer'],
            expected['layer'],
            `${label} 第 ${tick} 拍 ${String(expected['name'])} 层序不一致：core=${String(actual['layer'])} official=${String(expected['layer'])}`
        );
        assert.deepEqual(
            actual['pen'],
            expected['pen'],
            `${label} 第 ${tick} 拍画笔状态不一致：core=${JSON.stringify(actual['pen'])} official=${JSON.stringify(expected['pen'])}`
        );
        assert.deepEqual(
            actual['effects'],
            expected['effects'],
            `${label} 第 ${tick} 拍 ${String(expected['name'])} 图形效果不一致：core=${JSON.stringify(actual['effects'])} official=${JSON.stringify(expected['effects'])}`
        );
        assert.deepEqual(
            actual['lists'],
            expected['lists'],
            `${label} 第 ${tick} 拍列表不一致：core=${JSON.stringify(actual['lists'])} official=${JSON.stringify(expected['lists'])}`
        );
    }
};
