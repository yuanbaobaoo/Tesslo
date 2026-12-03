// .sprite3 单角色导出单测（engine/formats/sprite3.ts）。
// 覆盖：裁剪后只剩一个 target、monitors 清空、extensions 收敛为该角色用到的
// 扩展、素材只含被引用的、能被 sb3 读取路径（sb3ToTess）解回来、非法输入拒绝。
import test from 'node:test';
import assert from 'node:assert/strict';

import {buildSprite3, sb3ToTess, TessFormatError} from '../apps/ui/src/engine/formats/index.ts';

/**
 * 构造一个三 target 的 sb3 形状工程：舞台 + 两个角色。
 *
 * 「小明」带核心（motion/data）与非核心（music/pen）积木，引用 png 与 wav； 「小红」无积木，与舞台共用同一 svg。
 *
 * @returns 工程 JSON 与全量素材表。
 */
function buildProject(): {project: Record<string, unknown>; assets: Map<string, Uint8Array>} {
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
    const wav = new Uint8Array([82, 73, 70, 70, 5, 6, 7, 8]);
    const svgName = `${'a'.repeat(32)}.svg`;
    const pngName = `${'b'.repeat(32)}.png`;
    const wavName = `${'c'.repeat(32)}.wav`;
    const project = {
        targets: [
            {
                isStage: true,
                name: 'Stage',
                blocks: {},
                costumes: [{name: 'backdrop1', md5ext: svgName}],
                sounds: []
            },
            {
                isStage: false,
                name: '小明',
                blocks: {
                    b1: {opcode: 'motion_move'},
                    b2: {opcode: 'music_playNote'},
                    b3: {opcode: 'pen_clear'},
                    b4: {opcode: 'data_variable'}
                },
                costumes: [{name: '造型1', md5ext: pngName}],
                sounds: [{name: '喵', md5ext: wavName}]
            },
            {
                isStage: false,
                name: '小红',
                blocks: {},
                costumes: [{name: '造型1', md5ext: svgName}],
                sounds: []
            }
        ],
        monitors: [{id: 'monitor-1', mode: 'default'}],
        extensions: ['music', 'pen'],
        meta: {semver: '3.0.0', vm: '0.2.1', agent: 'none'}
    };
    const assets = new Map<string, Uint8Array>([
        [svgName, png],
        [pngName, png],
        [wavName, wav]
    ]);
    return {project, assets};
}

test('裁剪后只剩一个 target，monitors 清空，meta 保留', async () => {
    const {project, assets} = buildProject();
    const bytes = await buildSprite3(project, 1, assets);
    const container = await sb3ToTess(bytes, '回退名', 'sprite-id');
    // sprite3 无静默 tesslo.json 成员 → 按导入处理拿新身份
    assert.equal(container.meta.projectId, 'sprite-id');
    const targets = container.project.targets as Array<{name: string}>;
    assert.equal(targets.length, 1);
    assert.equal(targets[0].name, '小明');
    assert.deepEqual((container.project as {monitors: unknown[]}).monitors, []);
    assert.deepEqual(container.project.meta, project.meta);
});

test('extensions 收敛为该角色积木实际用到的非核心扩展', async () => {
    const {project, assets} = buildProject();
    const bytes = await buildSprite3(project, 1, assets);
    const container = await sb3ToTess(bytes, '回退名', 'sprite-id');
    // motion / data 是核心类不算扩展；按积木出现顺序 music、pen
    assert.deepEqual((container.project as {extensions: string[]}).extensions, ['music', 'pen']);
});

test('素材只含该角色引用的，字节逐字节一致', async () => {
    const {project, assets} = buildProject();
    const bytes = await buildSprite3(project, 1, assets);
    const container = await sb3ToTess(bytes, '回退名', 'sprite-id');
    const pngName = `${'b'.repeat(32)}.png`;
    const wavName = `${'c'.repeat(32)}.wav`;
    const svgName = `${'a'.repeat(32)}.svg`;
    assert.deepEqual([...container.assets.keys()].sort(), [pngName, wavName].sort());
    assert.deepEqual(container.assets.get(pngName), assets.get(pngName));
    assert.deepEqual(container.assets.get(wavName), assets.get(wavName));
    assert.equal(container.assets.get(svgName), undefined);
});

test('按 targetIndex 导出任意 target（无扩展积木的角色 extensions 为空）', async () => {
    const {project, assets} = buildProject();
    const bytes = await buildSprite3(project, 2, assets);
    const container = await sb3ToTess(bytes, '回退名', 'sprite-id');
    const targets = container.project.targets as Array<{name: string}>;
    assert.equal(targets[0].name, '小红');
    assert.deepEqual((container.project as {extensions: string[]}).extensions, []);
    assert.deepEqual([...container.assets.keys()], [`${'a'.repeat(32)}.svg`]);
});

test('targetIndex 越界 / 非整数 / 工程非法时拒绝', async () => {
    const {project, assets} = buildProject();
    await assert.rejects(
        () => buildSprite3(project, 3, assets),
        (cause: unknown) => cause instanceof TessFormatError
    );
    await assert.rejects(
        () => buildSprite3(project, -1, assets),
        (cause: unknown) => cause instanceof TessFormatError
    );
    await assert.rejects(
        () => buildSprite3(project, 1.5, assets),
        (cause: unknown) => cause instanceof TessFormatError
    );
    await assert.rejects(
        () => buildSprite3(null, 0, assets),
        (cause: unknown) => cause instanceof TessFormatError
    );
});

test('引用的素材缺失时拒绝（写出去也是废文件）', async () => {
    const {project} = buildProject();
    await assert.rejects(
        () => buildSprite3(project, 1, new Map()),
        (cause: unknown) =>
            cause instanceof TessFormatError && (cause as Error).message.includes('missing')
    );
});
