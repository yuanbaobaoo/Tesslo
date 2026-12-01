// 用 SVG 路径给积木补上 Scratch 的凹凸/C 形轮廓。
// 原型专用：宽度从 DOM 实测，颜色从 CSS 计算值取。
(() => {
    const NOTCH_X = 12;
    const NOTCH_W = 20;
    const NOTCH_D = 4;
    const R = 4;
    const NS = 'http://www.w3.org/2000/svg';

    const notchTop = () =>
        `H ${NOTCH_X} C ${NOTCH_X + 2} ${NOTCH_D} ${NOTCH_X + 6} ${NOTCH_D} ${NOTCH_X + 10} ${NOTCH_D} ` +
        `H ${NOTCH_X + NOTCH_W - 10} C ${NOTCH_X + NOTCH_W - 6} ${NOTCH_D} ${NOTCH_X + NOTCH_W - 2} ${NOTCH_D} ${NOTCH_X + NOTCH_W} 0`;

    const notchBottom = h =>
        `H ${NOTCH_X + NOTCH_W} C ${NOTCH_X + NOTCH_W - 2} ${h + NOTCH_D} ${NOTCH_X + NOTCH_W - 6} ${h + NOTCH_D} ${NOTCH_X + NOTCH_W - 10} ${h + NOTCH_D} ` +
        `H ${NOTCH_X + 10} C ${NOTCH_X + 6} ${h + NOTCH_D} ${NOTCH_X + 2} ${h + NOTCH_D} ${NOTCH_X} ${h}`;

    /** 普通语句/帽子积木。 */
    const statementPath = (w, h, hat) => {
        const head = hat
            ? `M ${R} 8 Q ${R} 0 ${R + 8} 0 H ${w - R - 8} Q ${w - R} 0 ${w - R} 8`
            : `M ${R} 0 ${notchTop()}`;
        return `${head} H ${w - R} Q ${w} 0 ${w} ${R} V ${h - R} Q ${w} ${h} ${w - R} ${h} ` +
            `${notchBottom(h)} H ${R} Q 0 ${h} 0 ${h - R} V ${R} Q 0 0 ${R} 0 Z`;
    };

    /** C 形积木外轮廓：顶臂 + 左竖梁 + 底臂。 */
    const cPath = (w, h, head, foot) => {
        const left = 16;
        const midTop = head;
        const midBottom = h - foot;
        return `M ${R} 0 ${notchTop()} H ${w - R} Q ${w} 0 ${w} ${R} V ${midTop} ` +
            `H ${left} V ${midBottom} H ${w - R} Q ${w} ${midBottom} ${w} ${midBottom + R} V ${h - R} Q ${w} ${h} ${w - R} ${h} ` +
            `${notchBottom(h)} H ${R} Q 0 ${h} 0 ${h - R} V ${R} Q 0 0 ${R} 0 Z`;
    };

    const addShape = (el, d, w, h) => {
        el.querySelectorAll(':scope > .s3-shape').forEach(old => old.remove());
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('class', 's3-shape');
        svg.setAttribute('viewBox', `0 0 ${w} ${h + NOTCH_D}`);
        svg.setAttribute('width', String(w));
        svg.setAttribute('height', String(h + NOTCH_D));
        svg.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(NS, 'path');
        path.setAttribute('d', d);
        path.setAttribute('fill', getComputedStyle(el).getPropertyValue('--cat').trim() || getComputedStyle(el).backgroundColor);
        svg.append(path);
        el.prepend(svg);
        el.classList.add('s3-shaped');
    };

    const render = () => {
        document.querySelectorAll('.pblock, .block').forEach(el => {
            if (el.classList.contains('block--c') || el.classList.contains('pblock--c') || el.classList.contains('s3-shaped')) return;
            const w = el.offsetWidth;
            const h = el.offsetHeight;
            if (w === 0 || h === 0) return;
            const hat = el.classList.contains('pblock--hat') || el.classList.contains('block--hat');
            addShape(el, statementPath(w, h, hat), w, h);
        });

        document.querySelectorAll('.pblock--c').forEach(el => {
            if (el.classList.contains('s3-cp')) return;
            const w = el.offsetWidth;
            const h = el.offsetHeight;
            if (w === 0 || h === 0) return;
            addShape(el, cPath(w, h, 32, 10), w, h);
            el.classList.add('s3-cp');
        });

        document.querySelectorAll('.block--c').forEach(el => {
            if (el.classList.contains('s3-c')) return;
            const w = el.offsetWidth;
            const h = el.offsetHeight;
            const head = el.querySelector('.block__head');
            const foot = el.querySelector('.block__foot');
            if (w === 0 || h === 0 || !head || !foot) return;
            const headH = head.offsetHeight;
            const footH = foot.offsetHeight;
            const svg = document.createElementNS(NS, 'svg');
            svg.setAttribute('class', 's3-shape');
            svg.setAttribute('viewBox', `0 0 ${w} ${h + NOTCH_D}`);
            svg.setAttribute('width', String(w));
            svg.setAttribute('height', String(h + NOTCH_D));
            svg.setAttribute('aria-hidden', 'true');
            const path = document.createElementNS(NS, 'path');
            path.setAttribute('d', cPath(w, h, headH, footH));
            path.setAttribute('fill', getComputedStyle(head).backgroundColor);
            svg.append(path);
            el.prepend(svg);
            el.classList.add('s3-c');
        });
    };

    render();
    let timer = 0;
    window.addEventListener('resize', () => {
        clearTimeout(timer);
        timer = window.setTimeout(render, 120);
    });
})();
