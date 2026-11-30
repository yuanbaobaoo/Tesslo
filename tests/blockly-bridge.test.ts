// Blockly 桥 vs 官方实现：用 scratch-vm 的 `blocks.toXML()` 当格式基准。
//
// 归一化后比较结构：官方对 C 形分支也输出 `<value>`，我们对 Blockly 输出
// `<statement>`；影子块的 id 是随机生成的，比对时忽略。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

import {sb3ToTess} from '../packages/formats/src/index.ts';
import {blocksToXml, type BlockMap} from '../packages/runtime/src/index.ts';
import {parseXml, type XmlNode} from '../packages/runtime/src/bridge/xml.ts';

const require2 = createRequire(import.meta.url);
const repoRoot: string = dirname(dirname(fileURLToPath(import.meta.url)));
const corpusDir: string = join(repoRoot, 'tests', 'corpus');

const engineDir: string = join(repoRoot, 'vendor', 'scratch');
const vmFile: string = join(engineDir, 'scratch-vm', 'dist', 'node', 'scratch-vm.js');
let VirtualMachine: new () => OfficialVm;
try {
    VirtualMachine = require2(vmFile);
} catch (cause) {
    throw new Error(
        `缺少引擎 node 构建产物：${vmFile}\n请先执行 \`pnpm build:compat-deps\`。原始错误：${String(cause)}`
    );
}

interface OfficialTarget {
    getName(): string;
    comments: Record<string, unknown>;
    blocks: {toXML(comments: Record<string, unknown>): string};
}

interface OfficialRuntime {
    targets: OfficialTarget[];
}

interface OfficialVm {
    runtime: OfficialRuntime;
    attachAudioEngine(engine: unknown): void;
    loadProject(input: Uint8Array | string): Promise<void>;
}

// 与桥单测同一份脚本，覆盖帽子 / 循环 / 变量 / 报告器 / 动作。
const SAMPLE: BlockMap = {
    hat: {
        opcode: 'event_whenflagclicked', next: 'repeat', parent: null,
        inputs: {}, fields: {}, shadow: false, topLevel: true, x: 0, y: 0
    },
    repeat: {
        opcode: 'control_repeat', next: null, parent: 'hat',
        inputs: {TIMES: [1, [4, '3']], SUBSTACK: [2, 'set']}, fields: {}
    },
    set: {
        opcode: 'data_setvariableto', next: 'move', parent: 'repeat',
        inputs: {VALUE: [3, 'add', [10, '']]}, fields: {VARIABLE: ['计数', 'v1']}
    },
    add: {
        opcode: 'operator_add', next: null, parent: 'set',
        inputs: {NUM1: [1, [4, '1']], NUM2: [1, [4, '2']]}, fields: {}
    },
    move: {
        opcode: 'motion_movesteps', next: null, parent: 'set',
        inputs: {STEPS: [1, [4, '10']]}, fields: {}
    }
};

// 结构归一：tag 归并、影子 id 归零、属性转普通对象。
interface NormalizedNode {
    kind: string;
    name: string | null;
    type: string | null;
    text: string;
    attrs: Record<string, string>;
    children: NormalizedNode[];
}

const normalize = (node: XmlNode): NormalizedNode => {
    const kind = node.name === 'value' || node.name === 'statement' ? 'input' : node.name;
    const attrs: Record<string, string> = {};
    for (const [key, value] of Object.entries(node.attrs)) {
        if (key === 'name' || key === 'type') continue;
        // 影子块的 id 是官方随机生成的，比对时忽略。
        if (key === 'id' && node.name === 'shadow') continue;
        attrs[key] = value;
    }
    return {
        kind,
        name: node.attrs['name'] ?? null,
        type: node.attrs['type'] ?? null,
        text: node.text,
        attrs,
        children: node.children.map(child => normalize(child))
    };
};

// 取项目里某个角色的官方 XML。
const officialXml = async (project: Record<string, unknown>, targetName: string): Promise<string> => {
    const vm = new VirtualMachine();
    vm.attachAudioEngine(new Proxy({}, {
        get: (_target: object, property: string | symbol): unknown =>
            property === 'then' ? undefined : async (): Promise<null> => null
    }));
    await vm.loadProject(JSON.stringify(project));
    const target = vm.runtime.targets.find(item => item.getName() === targetName);
    assert.ok(target, `官方 vm 里找不到 ${targetName}`);
    return target.blocks.toXML(target.comments);
};

test('格式对齐：同一份脚本，桥的 XML 与官方 toXML 结构一致', async () => {
    const raw: Buffer = readFileSync(join(corpusDir, 'default.sb3'));
    const bytes: ArrayBuffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
    const staged = await sb3ToTess(bytes, 'default.sb3', 'bridge');
    const project = JSON.parse(JSON.stringify(staged.project)) as {
        targets: Array<Record<string, unknown>>;
    };
    const sprite = project.targets.find(target => target['isStage'] !== true);
    assert.ok(sprite, 'default.sb3 应当有角色');
    sprite['variables'] = {v1: ['计数', 3]};
    sprite['blocks'] = SAMPLE;

    const official = parseXml(`<xml>${await officialXml(project, 'Sprite1')}</xml>`);
    const ours = parseXml(`<xml>${blocksToXml(SAMPLE)}</xml>`);
    assert.deepEqual(normalize(ours), normalize(official));
});
