// Git 项目下的历史策略（Git 阶段 A）。
//
// 作品默认是普通目录；识别为 Git 项目（或用户手动标记）后，Tesslo 不再写
// 快照、不提供历史页——历史交给 Git。

import type {GitProject} from './git-project.ts';

/** 作品模式。 */
export type ProjectMode = 'plain' | 'git';

/** 判定输入。 */
export interface ProjectModeInput {
    /** `.git` 识别结果。 */
    readonly git: GitProject;
    /** 用户手动标记"由 Git 管理"。 */
    readonly manualGit?: boolean;
}

/**
 * 判定作品模式。
 *
 * @param input - 识别结果与手动标记。
 * @returns 模式。
 */
export const projectMode = (input: ProjectModeInput): ProjectMode =>
    input.git.kind === 'git' || input.manualGit === true ? 'git' : 'plain';

/**
 * 是否写快照：Git 项目不写。
 *
 * @param mode - 作品模式。
 * @returns 是否写。
 */
export const shouldWriteSnapshots = (mode: ProjectMode): boolean => mode === 'plain';

/**
 * 是否提供历史版本页：Git 项目不提供。
 *
 * @param mode - 作品模式。
 * @returns 是否提供。
 */
export const shouldShowHistory = (mode: ProjectMode): boolean => mode === 'plain';
