// 文案键的类型推导：由 zh-cn 基准表派生键树与点路径联合类型。
// 本模块只有类型，运行时零开销（type stripping 全部擦除）。

import type {ZH_CN_MESSAGES} from './messages/zh-cn.ts';

/**
 * 由 zh-cn 推导的同构类型：键位与嵌套结构完全一致、叶子放宽为 string； 供 en 文案表做 satisfies 深度对齐检查。
 */
export type MessageTree = DeepString<typeof ZH_CN_MESSAGES>;

/**
 * 文案键：zh-cn 基准表的嵌套键展平后的点路径联合（如 'common.ok'）。
 */
export type MessageKey = FlattenMessageTree<MessageTree>;

/**
 * 把对象类型的叶子字符串放宽为 string，保持嵌套结构与键位。
 */
type DeepString<T> = {
    readonly [K in keyof T]: T[K] extends string ? string : DeepString<T[K]>;
};

/**
 * 把嵌套键树展平成 `a.b.c` 点路径联合类型。
 */
type FlattenMessageTree<T> = {
    [K in keyof T & string]: T[K] extends string ? K : `${K}.${FlattenMessageTree<T[K]>}`;
}[keyof T & string];
