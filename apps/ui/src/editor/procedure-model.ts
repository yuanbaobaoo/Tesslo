// 自制积木的签名模型：过程码 ↔ 名称/输入项/文本标签。
// 与官方 sb3 的 mutation 字段保持一致，供调色板、对话框与工作区共用。

import {t} from '../i18n/index.ts';

/**
 * 自定义积木参数类型。
 */
export type ProcedureArgumentType = 'string' | 'boolean';

/**
 * 一个输入项。
 */
export interface ProcedureInputPart {
    readonly kind: 'input';
    /**
     * 参数 ID（官方 argumentids 的成员）。
     */
    readonly id: string;
    /**
     * 参数显示名。
     */
    readonly name: string;
    /**
     * 输入类型。
     */
    readonly type: ProcedureArgumentType;
}

/**
 * 一个文本标签。
 */
export interface ProcedureLabelPart {
    readonly kind: 'label';
    /**
     * 标签文字（直接写进过程码）。
     */
    readonly text: string;
}

/**
 * 对话框里可编辑的片段。
 */
export type ProcedurePart = ProcedureInputPart | ProcedureLabelPart;

/**
 * 对话框草稿。
 */
export interface ProcedureDraft {
    readonly name: string;
    readonly parts: readonly ProcedurePart[];
    readonly warp: boolean;
}

/**
 * 一个已存在的自制积木签名。
 */
export interface ProcedureInfo {
    /**
     * 过程码（含 `%s` / `%b`）。
     */
    readonly proccode: string;
    /**
     * 参数 ID。
     */
    readonly argumentIds: readonly string[];
    /**
     * 参数显示名。
     */
    readonly argumentNames: readonly string[];
    /**
     * 参数类型（由过程码占位符决定）。
     */
    readonly argumentTypes: readonly ProcedureArgumentType[];
    /**
     * 参数默认值。
     */
    readonly argumentDefaults: readonly string[];
    /**
     * 运行时不刷新屏幕。
     */
    readonly warp: boolean;
}

/**
 * 官方 mutation 的 JSON 结构。
 */
export interface ProcedureMutationJson {
    readonly tagName: 'mutation';
    readonly children: readonly unknown[];
    readonly proccode: string;
    readonly argumentids: string;
    readonly argumentnames: string;
    readonly argumentdefaults: string;
    readonly warp: string;
}

// 参数 ID 自增序号：同一会话内避免重复。
let nextArgument = 0;

/**
 * 生成参数 ID。
 *
 * @returns 新的参数 ID。
 */
export function createArgumentId(): string {
    nextArgument += 1;
    return `arg-${Date.now().toString(36)}-${nextArgument}`;
}

/**
 * 参数类型的默认显示名。
 *
 * @param type - 参数类型。
 * @returns 「数字或文本」或「布尔值」。
 */
export function defaultArgumentName(type: ProcedureArgumentType): string {
    return type === 'boolean'
        ? t('editor.procedureDialog.addBoolean')
        : t('editor.procedureDialog.addNumberOrText');
}

/**
 * 参数类型对应的报告器 opcode。
 *
 * @param type - 参数类型。
 * @returns Argument_reporter_* opcode。
 */
export function argumentReporterOpcode(type: ProcedureArgumentType): string {
    return type === 'boolean' ? 'argument_reporter_boolean' : 'argument_reporter_string_number';
}

/**
 * 从过程码提取参数类型（按 `%s` / `%b` 出现的顺序）。
 *
 * @param proccode - 过程码。
 * @returns 参数类型数组。
 */
export function argumentTypesOf(proccode: string): ProcedureArgumentType[] {
    const types: ProcedureArgumentType[] = [];
    let rest = proccode;
    while (rest !== '') {
        const position = rest.indexOf('%');
        if (position < 0) {
            break;
        }
        const tail = rest.slice(position);
        if (tail.startsWith('%s')) {
            types.push('string');
            rest = tail.slice(2);
        } else if (tail.startsWith('%b')) {
            types.push('boolean');
            rest = tail.slice(2);
        } else {
            rest = tail.slice(1);
        }
    }
    return types;
}

/**
 * 过程码里的积木名：第一个占位符之前的字面量。
 *
 * @param proccode - 过程码。
 * @returns 名称；没有名称时回退「积木名称」。
 */
export function procedureName(proccode: string): string {
    const position = proccode.indexOf('%');
    const name = (position < 0 ? proccode : proccode.slice(0, position)).trim();
    return name === '' ? t('editor.procedureDialog.blockName') : name;
}

/**
 * 读取积木 JSON 里的 mutation。
 *
 * @param block - 原始积木对象。
 * @returns 签名；不是自定义积木时为 null。
 */
export function readProcedureInfo(
    block: Record<string, unknown> | undefined
): ProcedureInfo | null {
    const mutation = block?.['mutation'];
    if (mutation === null || typeof mutation !== 'object') {
        return null;
    }
    const record = mutation as Record<string, unknown>;
    const proccode = typeof record['proccode'] === 'string' ? record['proccode'] : '';
    if (proccode === '') {
        return null;
    }
    const argumentIds = readStringArray(record['argumentids']);
    const argumentNames = readStringArray(record['argumentnames']);
    const argumentDefaults = readStringArray(record['argumentdefaults']);
    const argumentTypes = argumentTypesOf(proccode);
    return {
        proccode,
        argumentIds,
        argumentNames,
        argumentTypes,
        argumentDefaults,
        warp: record['warp'] === true || record['warp'] === 'true'
    };
}

/**
 * 生成官方 mutation JSON。
 *
 * @param info - 签名。
 * @returns 可直接写进积木对象的 mutation。
 */
export function procedureMutation(info: ProcedureInfo): ProcedureMutationJson {
    return {
        tagName: 'mutation',
        children: [],
        proccode: info.proccode,
        argumentids: JSON.stringify(info.argumentIds),
        argumentnames: JSON.stringify(info.argumentNames),
        argumentdefaults: JSON.stringify(info.argumentDefaults),
        warp: info.warp ? 'true' : 'false'
    };
}

/**
 * 把已有签名拆成对话框草稿。
 *
 * 过程码按占位符切段：第一段是积木名，后续非空文本段视为文本标签。
 *
 * @param info - 已有签名。
 * @returns 草稿。
 */
export function parseProcedureDraft(info: ProcedureInfo): ProcedureDraft {
    const parts: ProcedurePart[] = [];
    let name = '';
    let rest = info.proccode;
    let inputIndex = 0;
    let firstText = true;
    while (rest !== '') {
        const position = rest.indexOf('%');
        const text = position < 0 ? rest : rest.slice(0, position);
        const trimmed = text.trim();
        if (position < 0) {
            if (firstText) {
                name = trimmed;
            } else if (trimmed !== '') {
                parts.push({kind: 'label', text: trimmed});
            }
            break;
        }
        if (firstText) {
            name = trimmed;
            firstText = false;
        } else if (trimmed !== '') {
            parts.push({kind: 'label', text: trimmed});
        }
        const tail = rest.slice(position);
        const type: ProcedureArgumentType = tail.startsWith('%b') ? 'boolean' : 'string';
        parts.push({
            kind: 'input',
            id: info.argumentIds[inputIndex] ?? createArgumentId(),
            name: info.argumentNames[inputIndex] ?? defaultArgumentName(type),
            type
        });
        inputIndex += 1;
        rest = tail.slice(tail.startsWith('%s') || tail.startsWith('%b') ? 2 : 1);
    }
    return {name: name === '' ? procedureName(info.proccode) : name, parts, warp: info.warp};
}

/**
 * 把草稿编译成官方签名。
 *
 * @param draft - 对话框草稿。
 * @returns 签名；名称为空时为 null。
 */
export function buildProcedureInfo(draft: ProcedureDraft): ProcedureInfo | null {
    const name = draft.name.trim();
    if (name === '') {
        return null;
    }
    const argumentIds: string[] = [];
    const argumentNames: string[] = [];
    const argumentDefaults: string[] = [];
    const argumentTypes: ProcedureArgumentType[] = [];
    let proccode = name;
    for (const part of draft.parts) {
        if (part.kind === 'label') {
            const text = part.text.trim();
            if (text !== '') {
                proccode += ` ${text}`;
            }
            continue;
        }
        proccode += part.type === 'boolean' ? ' %b' : ' %s';
        argumentIds.push(part.id === '' ? createArgumentId() : part.id);
        argumentNames.push(
            part.name.trim() === '' ? defaultArgumentName(part.type) : part.name.trim()
        );
        argumentDefaults.push(part.type === 'boolean' ? 'false' : '');
        argumentTypes.push(part.type);
    }
    return {
        proccode,
        argumentIds,
        argumentNames,
        argumentTypes,
        argumentDefaults,
        warp: draft.warp
    };
}

/**
 * 预置默认签名：名称「积木名称」、无参数。
 *
 * @returns 新建对话框的初始草稿。
 */
export function emptyProcedureDraft(): ProcedureDraft {
    return {name: t('editor.procedureDialog.blockName'), parts: [], warp: false};
}

/**
 * 字符串化 JSON 数组 → string[]；也接受直接数组（旧工程）。
 *
 * @param raw - Mutation 字段。
 * @returns 数组。
 */
function readStringArray(raw: unknown): string[] {
    if (typeof raw === 'string') {
        try {
            const value: unknown = JSON.parse(raw);
            return Array.isArray(value)
                ? value.filter((item): item is string => typeof item === 'string')
                : [];
        } catch {
            return [];
        }
    }
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
}
