// Blockly XML 的最小解析 / 序列化（无 DOM 依赖）。
//
// 为什么自己写：桥要在 Node 测试、WebView、wasm 宿主之外都能跑，而
// `DOMParser` 只在浏览器里有。Blockly 的工程 XML 是受限子集——元素、
// 属性、文本、无命名空间、无 CDATA——用递归下降足够，且行为可测。

/** XML 节点。 */
export interface XmlNode {
    /** 元素名（`block` / `value` / `field` …）。 */
    readonly name: string;
    /** 属性表。 */
    readonly attrs: Readonly<Record<string, string>>;
    /** 子元素。 */
    readonly children: XmlNode[];
    /** 直接文本内容（`<field>` 用）。 */
    readonly text: string;
}

/** 解析失败。 */
export class XmlError extends Error {
    /**
     * @param message - 错误说明。
     */
    constructor(message: string) {
        super(message);
        this.name = 'XmlError';
    }
}

/** 实体表。 */
const ENTITIES: Readonly<Record<string, string>> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'"
};

/**
 * 解析 XML 文本为节点树。
 *
 * @param source - XML 文本。
 * @returns 根节点。
 * @throws XmlError 结构不合法。
 */
export const parseXml = (source: string): XmlNode => {
    let index = 0;
    const fail = (message: string): never => {
        throw new XmlError(`${message}（位置 ${index}）`);
    };
    const skipWhitespace = (): void => {
        while (index < source.length && /\s/.test(source[index] ?? '')) index += 1;
    };
    const decode = (raw: string): string =>
        raw.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, entity: string) => {
            if (entity.startsWith('#x') || entity.startsWith('#X')) {
                return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
            }
            if (entity.startsWith('#')) {
                return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
            }
            return ENTITIES[entity] ?? whole;
        });

    const skipMisc = (): void => {
        for (;;) {
            skipWhitespace();
            if (source.startsWith('<?', index)) {
                const end = source.indexOf('?>', index);
                if (end < 0) fail('未闭合的处理指令');
                index = end + 2;
                continue;
            }
            if (source.startsWith('<!--', index)) {
                const end = source.indexOf('-->', index);
                if (end < 0) fail('未闭合的注释');
                index = end + 3;
                continue;
            }
            return;
        }
    };

    const readName = (): string => {
        const start = index;
        while (index < source.length && /[A-Za-z0-9_:.-]/.test(source[index] ?? '')) index += 1;
        if (start === index) fail('缺少元素名');
        return source.slice(start, index);
    };

    const readElement = (): XmlNode => {
        if (source[index] !== '<') fail('期望元素开始');
        index += 1;
        const name = readName();
        const attrs: Record<string, string> = {};
        for (;;) {
            const before = index;
            skipWhitespace();
            if (source.startsWith('/>', index)) {
                index += 2;
                return {name, attrs, children: [], text: ''};
            }
            if (source[index] === '>') {
                index += 1;
                break;
            }
            if (before === index) fail('属性之间缺少空白');
            const attrName = readName();
            skipWhitespace();
            if (source[index] !== '=') fail('属性缺少 =');
            index += 1;
            skipWhitespace();
            const quote = source[index];
            if (quote !== '"' && quote !== "'") fail('属性值缺少引号');
            index += 1;
            const start = index;
            while (index < source.length && source[index] !== quote) index += 1;
            if (index >= source.length) fail('属性值未闭合');
            attrs[attrName] = decode(source.slice(start, index));
            index += 1;
        }
        const children: XmlNode[] = [];
        let text = '';
        for (;;) {
            if (index >= source.length) fail(`元素 <${name}> 未闭合`);
            if (source.startsWith('</', index)) {
                index += 2;
                const closing = readName();
                if (closing !== name) fail(`闭合标签 </${closing}> 与 <${name}> 不匹配`);
                skipWhitespace();
                if (source[index] !== '>') fail('闭合标签缺少 >');
                index += 1;
                return {name, attrs, children, text};
            }
            if (source.startsWith('<!--', index)) {
                const end = source.indexOf('-->', index);
                if (end < 0) fail('未闭合的注释');
                index = end + 3;
                continue;
            }
            if (source[index] === '<') {
                children.push(readElement());
                continue;
            }
            const start = index;
            while (index < source.length && source[index] !== '<') index += 1;
            text += decode(source.slice(start, index));
        }
    };

    skipMisc();
    const root = readElement();
    skipMisc();
    return root;
};

/** 转义文本 / 属性值。 */
export const escapeXml = (value: string): string =>
    value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&apos;');

/**
 * 序列化节点树为紧凑 XML（无缩进；属性顺序即对象顺序）。
 *
 * @param node - 根节点。
 * @returns XML 文本。
 */
export const serializeXml = (node: XmlNode): string => {
    const attrs = Object.entries(node.attrs)
        .map(([name, value]) => ` ${name}="${escapeXml(value)}"`)
        .join('');
    if (node.children.length === 0 && node.text === '') {
        return `<${node.name}${attrs}/>`;
    }
    const inner = `${node.children.map(child => serializeXml(child)).join('')}${escapeXml(node.text)}`;
    return `<${node.name}${attrs}>${inner}</${node.name}>`;
};

/**
 * 取指定名字的子元素。
 *
 * @param node - 父节点。
 * @param name - 子元素名。
 * @returns 子元素；不存在为 `undefined`。
 */
export const childOf = (node: XmlNode, name: string): XmlNode | undefined =>
    node.children.find(child => child.name === name);
