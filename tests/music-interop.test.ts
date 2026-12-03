// 音乐扩展 sb3 互通与回归（M2-C5）：官方导出 sb3 的导入 / 真实 wasm 运行 / sb3 往返一致。
// 依赖真实 wasm 产物（见下方 WASM_PATH），挂在根 `test:runtime` 列表；
// 夹具与来源口径见 tests/fixtures/music/README.md。
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import JSZip from 'jszip';

import {
    buildSb3,
    CoreSession,
    FRAME_VERSION,
    sb3ToTess,
    type TessContainer
} from '../apps/ui/src/engine/index.ts';

// 夹具路径（tests/fixtures/music/）
const TEST_DIR: string = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT: string = dirname(TEST_DIR);
const FIXTURE_DIR: string = join(TEST_DIR, 'fixtures', 'music');
const SIMPLE_SB3_PATH: string = join(FIXTURE_DIR, 'music-simple-project.sb3');
const EXTENDED_JSON_PATH: string = join(FIXTURE_DIR, 'music-extended-project.json');
const WASM_PATH: string = join(
    REPO_ROOT,
    'core',
    'target',
    'wasm32-unknown-unknown',
    'release',
    'tesslo_core.wasm'
);

if (!existsSync(WASM_PATH)) {
    throw new Error(
        `缺少 wasm 产物：${WASM_PATH}\n` +
            '请先执行 `pnpm test:runtime`（需要 rustup target wasm32-unknown-unknown）。'
    );
}

// 官方 sb3 里的积木 ID（scratch 随机串，钉死官方样例的结构）
const SIMPLE_DRUM_ID = '4iwavu,bV$k+f!5*T0eP';
const SIMPLE_DRUM_MENU_ID = '2gK*]q4SFA9$LvR35H_j';

// 官方素材成员名（md5.ext）
const SIMPLE_POP_WAV = '83a9787d4cb6f3b7632b4ddfebf74367.wav';
const SIMPLE_MEOW_WAV = '83c36d806dc92327b9e7049a565c6bff.wav';

// 手写扩展工程里的积木 ID（见 music-extended-project.json）
const EXT_NOTE_SHADOW_ID = 'noteShadow';
const EXT_MIDI_DRUM_ID = 'midiDrum';
const EXT_MIDI_SET_INST_ID = 'midiSetInst';
const EXT_INST_MENU_ID = 'instMenu';
const EXT_MONITOR_ID = 'music_getTempo';

// 运行时间线（毫秒，绝对时刻；等待按"首访记起点、到点推进"语义）
// 0 绿旗 → 击打 0.25 拍 @tempo60（250ms）→ 休止 0.5 拍（500ms）→
// 音符 0.5 拍（500ms）→ 设速度 120 → 击打 0.5 拍（250ms）→
// 增速度 -30（tempo 90）→ midi 击打 0.25 拍（≈166.7ms）→ 结束
const T_FLAG = 0;
const T_DRUM1_DONE = 250;
const T_REST_DONE = 750;
const T_NOTE_DONE = 1250;
const T_DRUM2_DONE = 1500;
const T_END = 1700;

// 音量与换算常量（与夹具、乐理表对应）
const SPRITE_VOLUME = 50;
const SPRITE_GAIN = SPRITE_VOLUME / 100;
const STAGE_TEMPO = 60;
const TEMPO_SET = 120;
const TEMPO_AFTER_CHANGE = 90; // 120 + (-30)
const MIDI_DRUM_FALLBACK_SAMPLE = 'drums/3-side-stick'; // midi 34 号越界回退
const PIANO_NOTE60_SAMPLE = 'instruments/1-piano/60';

/**
 * Sb3 project.json 里的积木条目（本测试用到的字段）。
 */
interface BlockJson {
    /**
     * 积木 opcode。
     */
    readonly opcode: string;
    /**
     * 输入表（sb3 原始形态：`[ shadow?, 值或影子 ID ]`）。
     */
    readonly inputs: Record<string, unknown>;
    /**
     * 字段表（菜单/变量字段；官方数字影子形如 `"NOTE": [60]`）。
     */
    readonly fields: Record<string, unknown>;
    /**
     * 是否顶层积木。
     */
    readonly topLevel?: boolean;
    /**
     * 是否影子块。
     */
    readonly shadow?: boolean;
}

/**
 * Sb3 project.json 里的目标条目（舞台或角色）。
 */
interface TargetJson {
    /**
     * 目标名。
     */
    readonly name: string;
    /**
     * 是否舞台。
     */
    readonly isStage: boolean;
    /**
     * 音量 0..100。
     */
    readonly volume: number;
    /**
     * 舞台演奏速度（仅舞台有）。
     */
    readonly tempo?: number;
    /**
     * 积木表。
     */
    readonly blocks: Record<string, BlockJson>;
}

/**
 * Sb3 project.json 里的监视器条目（官方监视器 JSON 形态的本测试用字段）。
 */
interface MonitorJson {
    /**
     * 监视器 ID（无字段报告器 = opcode 本身）。
     */
    readonly id: string;
    /**
     * Opcode。
     */
    readonly opcode: string;
    /**
     * 呈现模式（default / large / slider…）。
     */
    readonly mode: string;
    /**
     * 参数表（扩展报告器为空对象）。
     */
    readonly params: Record<string, unknown>;
    /**
     * 所属角色名；舞台/全局为 null。
     */
    readonly spriteName: string | null;
    /**
     * 位置 X / Y。
     */
    readonly x: number;
    /**
     * 位置 Y。
     */
    readonly y: number;
    /**
     * 是否可见。
     */
    readonly visible: boolean;
}

/**
 * Sb3 project.json 顶层（本测试用到的字段）。
 */
interface ProjectJson {
    /**
     * 目标表（[舞台, 角色…]）。
     */
    readonly targets: TargetJson[];
    /**
     * 启用的扩展 ID 列表。
     */
    readonly extensions: string[];
    /**
     * 监视器条目（可缺省）。
     */
    readonly monitors?: MonitorJson[];
}

/**
 * 把读出的 Buffer 切成独立 ArrayBuffer（sb3ToTess 只吃 ArrayBuffer）。
 *
 * @param raw - 文件字节。
 * @returns 独立副本。
 */
function toArrayBuffer(raw: Buffer): ArrayBuffer {
    return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
}

/**
 * 从 project JSON 里取第一个非舞台目标。
 *
 * @param project - 解析后的 project JSON。
 * @returns 角色条目；不存在时断言失败。
 */
function spriteOf(project: ProjectJson): TargetJson {
    const sprite = project.targets.find(target => !target.isStage);
    assert.ok(sprite, '工程里应当有一个角色');
    return sprite;
}

/**
 * 从 project JSON 里取舞台目标。
 *
 * @param project - 解析后的 project JSON。
 * @returns 舞台条目；不存在时断言失败。
 */
function stageOf(project: ProjectJson): TargetJson {
    const stage = project.targets.find(target => target.isStage);
    assert.ok(stage, '工程里应当有舞台');
    return stage;
}

/**
 * 把手写扩展工程现场打包成 sb3 字节（只含 project.json，无素材成员）。
 *
 * @returns Sb3 字节。
 */
async function extendedSb3Bytes(): Promise<ArrayBuffer> {
    const zip = new JSZip();
    zip.file('project.json', readFileSync(EXTENDED_JSON_PATH));
    return zip.generateAsync({type: 'arraybuffer', compression: 'DEFLATE'});
}

/**
 * 读入官方简单夹具 sb3（每处调用独立解析，互不影响）。
 *
 * @returns .tess 容器内容。
 */
async function importSimpleSb3(): Promise<TessContainer> {
    const raw: Buffer = readFileSync(SIMPLE_SB3_PATH);
    return sb3ToTess(toArrayBuffer(raw), 'music-simple', 'music-simple-id');
}

/**
 * 读入手写扩展夹具（JSON → 现场 zip → sb3 导入）。
 *
 * @returns .tess 容器内容。
 */
async function importExtendedProject(): Promise<TessContainer> {
    return sb3ToTess(await extendedSb3Bytes(), 'music-extended', 'music-extended-id');
}

/**
 * 创建一个挂好 wasm 的核心会话。
 *
 * @returns 会话实例。
 */
async function createSession(): Promise<CoreSession> {
    return CoreSession.create(readFileSync(WASM_PATH));
}

test('导入：官方 sb3——extensions/music、鼓积木与菜单影子字段完整', async () => {
    const container = await importSimpleSb3();
    const project = container.project as ProjectJson;

    assert.deepEqual(project.extensions, ['music'], '扩展表应含 music');
    assert.equal(stageOf(project).tempo, STAGE_TEMPO, '舞台 tempo 应原样保留');

    const sprite = spriteOf(project);
    assert.equal(sprite.volume, 100, '角色音量应原样保留');
    const drum = sprite.blocks[SIMPLE_DRUM_ID];
    assert.ok(drum, '击打鼓积木不应丢失');
    assert.equal(drum.opcode, 'music_playDrumForBeats');
    assert.equal(drum.topLevel, true);
    // 菜单影子引用与数字 BEATS 输入都按 sb3 原形态透传。
    assert.deepEqual(drum.inputs.DRUM, [1, SIMPLE_DRUM_MENU_ID], 'DRUM 应指向菜单影子');
    assert.deepEqual(drum.inputs.BEATS, [1, [4, '0.25']], 'BEATS 数字输入应保留');

    const menu = sprite.blocks[SIMPLE_DRUM_MENU_ID];
    assert.ok(menu, '鼓菜单影子不应丢失');
    assert.equal(menu.opcode, 'music_menu_DRUM');
    assert.equal(menu.shadow, true);
    assert.deepEqual(menu.fields.DRUM, ['1'], '菜单字段值应保留');

    // 5 个素材成员（2 wav + 3 svg）全量读入。
    assert.equal(container.assets.size, 5, '素材成员数量');
    assert.ok(container.assets.has(SIMPLE_POP_WAV), 'pop.wav 应在素材表');
    assert.ok(container.assets.has(SIMPLE_MEOW_WAV), 'Meow.wav 应在素材表');
});

test('导入：手写扩展工程——监视器、隐藏 midi 块、官方数字 NOTE 影子保留', async () => {
    const container = await importExtendedProject();
    const project = container.project as ProjectJson;

    assert.deepEqual(project.extensions, ['music'], '扩展表应含 music');

    // music_getTempo 监视器：形状合法（官方监视器 JSON 形态，无字段报告器 id = opcode）。
    const monitor = project.monitors?.[0];
    assert.ok(monitor, '监视器条目不应丢失');
    assert.equal(monitor.id, EXT_MONITOR_ID);
    assert.equal(monitor.opcode, EXT_MONITOR_ID);
    assert.equal(monitor.mode, 'default');
    assert.deepEqual(monitor.params, {});
    assert.equal(monitor.spriteName, null);
    assert.equal(monitor.visible, true);
    assert.equal(monitor.x, 5);
    assert.equal(monitor.y, 5);

    const sprite = spriteOf(project);
    // 隐藏 midi 变体块：DRUM / INSTRUMENT 都是数字输入（非菜单），不得丢。
    const midiDrum = sprite.blocks[EXT_MIDI_DRUM_ID];
    assert.ok(midiDrum, '隐藏 midi 击打块不应丢失');
    assert.equal(midiDrum.opcode, 'music_midiPlayDrumForBeats');
    assert.deepEqual(midiDrum.inputs.DRUM, [1, [4, '34']], 'midi 鼓号是数字输入');
    const midiSetInst = sprite.blocks[EXT_MIDI_SET_INST_ID];
    assert.ok(midiSetInst, '隐藏 midi 乐器块不应丢失');
    assert.equal(midiSetInst.opcode, 'music_midiSetInstrument');
    assert.equal(midiSetInst.topLevel, true, 'midi 乐器块以顶层独立块存在');
    assert.deepEqual(midiSetInst.inputs.INSTRUMENT, [1, [4, '8']], 'midi 乐器号是数字输入');

    // 官方数字 NOTE 影子：字段值是数字 60，导入侧原样透传（可用性由运行用例验证）。
    const noteShadow = sprite.blocks[EXT_NOTE_SHADOW_ID];
    assert.ok(noteShadow, 'NOTE 影子块不应丢失');
    assert.equal(noteShadow.opcode, 'note');
    assert.equal(noteShadow.shadow, true);
    assert.deepEqual(noteShadow.fields.NOTE, [60], '官方数字影子应按原样保留');

    // 乐器菜单影子。
    const instMenu = sprite.blocks[EXT_INST_MENU_ID];
    assert.ok(instMenu, '乐器菜单影子不应丢失');
    assert.equal(instMenu.opcode, 'music_menu_INSTRUMENT');
    assert.deepEqual(instMenu.fields.INSTRUMENT, ['6'], '乐器菜单字段值应保留');
});

test('运行：导入工程喂 wasm——鼓/休止/音符按拍推进，tempo 可设定与增减', async () => {
    const container = await importExtendedProject();
    const session = await createSession();
    session.loadProject(JSON.stringify(container.project));
    session.greenFlag();

    // 首拍：击打 1 号小军鼓，0.25 拍 @tempo60 = 250ms；帧尾 tempo 取舞台 tempo。
    session.tick(T_FLAG);
    const first = session.frame();
    assert.equal(first.version, FRAME_VERSION);
    assert.equal(first.tempo, STAGE_TEMPO, '帧尾应带舞台 tempo');
    assert.equal(first.music.length, 1);
    assert.deepEqual(first.music[0], {
        kind: 'drum',
        targetId: 'Sprite1',
        sample: 'drums/1-snare',
        volume: SPRITE_GAIN,
        durationMs: 250
    });

    // 休止段：不产生任何音乐命令，但线程仍在按拍等待。
    session.tick(T_DRUM1_DONE);
    const resting = session.frame();
    assert.deepEqual(resting.music, [], '休止不产命令');
    assert.equal(resting.threads.length, 1, '休止期间线程应继续等待');
    assert.equal(resting.tempo, STAGE_TEMPO);

    // 音符段：官方数字 NOTE 影子读成 60 → 钢琴 60 号采样、变调 1、500ms + 500ms 释放。
    session.tick(T_REST_DONE);
    const noting = session.frame();
    assert.equal(noting.music.length, 1);
    assert.deepEqual(noting.music[0], {
        kind: 'note',
        targetId: 'Sprite1',
        sample: PIANO_NOTE60_SAMPLE,
        playbackRate: 1,
        volume: SPRITE_GAIN,
        durationMs: 500,
        releaseMs: 500
    });

    // 设速度 120 后：同拍击 2 号底鼓，0.5 拍按新 tempo 换算 250ms。
    session.tick(T_NOTE_DONE);
    const afterSet = session.frame();
    assert.equal(afterSet.tempo, TEMPO_SET, 'setTempo 后帧尾 tempo 应更新');
    assert.equal(afterSet.music.length, 1);
    assert.deepEqual(afterSet.music[0], {
        kind: 'drum',
        targetId: 'Sprite1',
        sample: 'drums/2-bass-drum',
        volume: SPRITE_GAIN,
        durationMs: 250
    });

    // 增速度 -30（120→90）后：midi 击打走 MIDI 表，34 号越界回退敲鼓边，
    // 0.25 拍 @90 ≈ 166.67ms。
    session.tick(T_DRUM2_DONE);
    const afterChange = session.frame();
    assert.equal(afterChange.tempo, TEMPO_AFTER_CHANGE, 'changeTempo 后帧尾 tempo 应更新');
    assert.equal(afterChange.music.length, 1);
    const midiDrum = afterChange.music[0];
    assert.equal(midiDrum.kind, 'drum');
    if (midiDrum.kind === 'drum') {
        assert.equal(midiDrum.sample, MIDI_DRUM_FALLBACK_SAMPLE);
        assert.equal(midiDrum.volume, SPRITE_GAIN);
        const expectedMs = (60000 / TEMPO_AFTER_CHANGE) * 0.25;
        assert.ok(
            Math.abs(midiDrum.durationMs - expectedMs) < 1e-6,
            `midi 鼓时长应按 tempo 换算：${midiDrum.durationMs}`
        );
    }

    // 尾拍：脚本结束，音乐段清空。
    session.tick(T_END);
    const done = session.frame();
    assert.deepEqual(done.music, [], '脚本结束后音乐段应清空');
    assert.equal(done.threads.length, 0, '脚本应当结束');
});

test('运行：官方数字 NOTE 影子读成可用数字（build.rs 修复点回归）', async () => {
    // 官方音符影子块的字段是数字（"NOTE": [64]）。曾因 as_str 把数字读成空串，
    // 音符退化为 0（采样落到 24 号、变调 2^-2）。这里用 64 号钉死：应落在
    // 钢琴 60 号采样（64 ≥ 60）、变调 2^(4/12)。
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                tempo: STAGE_TEMPO,
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                volume: 100,
                currentCostume: 0,
                layerOrder: 1,
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'note',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    note: {
                        opcode: 'music_playNoteForBeats',
                        next: null,
                        parent: 'hat',
                        inputs: {NOTE: [1, 'nshadow'], BEATS: [1, [4, '0.25']]},
                        fields: {}
                    },
                    nshadow: {
                        opcode: 'note',
                        next: null,
                        parent: 'note',
                        inputs: {},
                        fields: {NOTE: [64]},
                        shadow: true
                    }
                }
            }
        ],
        extensions: ['music']
    });
    const session = await createSession();
    session.loadProject(project);
    session.greenFlag();
    session.tick(T_FLAG);

    const music = session.frame().music;
    assert.equal(music.length, 1);
    const command = music[0];
    assert.equal(command.kind, 'note');
    if (command.kind === 'note') {
        assert.equal(command.sample, PIANO_NOTE60_SAMPLE, '64 号应落在 60 号采样');
        const expectedRate = Math.pow(2, 4 / 12);
        assert.ok(
            Math.abs(command.playbackRate - expectedRate) < 1e-12,
            `变调比应按 note−sample 换算：${command.playbackRate}`
        );
        assert.equal(command.durationMs, 250);
    }
});

test('往返：官方 sb3 导入 → buildSb3 → 再导入——project 与素材逐字节一致', async () => {
    const first = await importSimpleSb3();
    const rebuilt = await buildSb3(first);
    const again = await sb3ToTess(rebuilt, 'ignored', 'ignored-id');

    // 比对口径与 compat-roundtrip 一致：project JSON deepEqual（键序不影响），
    // 素材逐字节。已知合法差异：导出侧 sb3 会多一个 tesslo.json 静默成员
    // （官方 Scratch 忽略未知成员），再导入时只恢复 meta，不参与 project 比对。
    assert.deepEqual(again.project, first.project, 'project JSON 应语义等价');
    assert.equal(again.meta.projectId, first.meta.projectId, '静默成员应恢复项目 ID');
    assert.equal(again.assets.size, first.assets.size, '素材数量应不变');
    for (const [memberName, assetBytes] of first.assets) {
        const returned = again.assets.get(memberName);
        assert.ok(returned, `素材不应丢失 ${memberName}`);
        assert.deepEqual(returned, assetBytes, `素材字节应不变 ${memberName}`);
    }
});

test('往返：手写扩展工程——监视器/隐藏 midi 块/数字影子往返不丢', async () => {
    const first = await importExtendedProject();
    const rebuilt = await buildSb3(first);
    const again = await sb3ToTess(rebuilt, 'ignored', 'ignored-id');

    const before = first.project as ProjectJson;
    const after = again.project as ProjectJson;
    assert.deepEqual(after, before, '扩展工程 project JSON 应往返等价');

    // 逐点复核（deepEqual 已覆盖；这里给出失败时可读的差异定位）。
    assert.deepEqual(after.extensions, ['music']);
    assert.deepEqual(after.monitors, before.monitors, '监视器条目应往返保留');
    const spriteBefore = spriteOf(before).blocks;
    const spriteAfter = spriteOf(after).blocks;
    assert.deepEqual(spriteAfter[EXT_MIDI_DRUM_ID], spriteBefore[EXT_MIDI_DRUM_ID], 'midi 击打块');
    assert.deepEqual(
        spriteAfter[EXT_MIDI_SET_INST_ID],
        spriteBefore[EXT_MIDI_SET_INST_ID],
        'midi 乐器块'
    );
    assert.deepEqual(
        spriteAfter[EXT_NOTE_SHADOW_ID].fields,
        spriteBefore[EXT_NOTE_SHADOW_ID].fields,
        '数字 NOTE 影子字段'
    );
});
