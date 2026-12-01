// Scratch 3 UI 静态原型交互：页面切换、tab、菜单、弹窗与示意动画。
(() => {
    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

    const editor = $('[data-screen="editor"]');
    const navButtons = $$('.proto-bar__nav button');
    const tabs = $$('.tab');
    const panes = $$('.tab-pane');

    /** 切换原型页面。 */
    const showView = view => {
        $$('.screen').forEach(screen => screen.classList.remove('is-active'));
        if (view === 'code' || view === 'costume' || view === 'sound') {
            editor.classList.add('is-active');
            activateTab(view);
        } else if (view === 'sprite-library' || view === 'backdrop-library') {
            editor.classList.add('is-active');
            activateTab('code');
            openModal(view);
        } else if (view === 'fullscreen') {
            $('[data-screen="fullscreen"]').classList.add('is-active');
        } else if (view === 'project') {
            $('[data-screen="project"]').classList.add('is-active');
        } else if (view === 'projects') {
            $('[data-screen="projects"]').classList.add('is-active');
        }
        navButtons.forEach(button => button.classList.toggle('is-active', button.dataset.view === view));
    };

    /** 切换编辑器 tab。 */
    const activateTab = name => {
        tabs.forEach(tab => tab.classList.toggle('is-active', tab.dataset.tab === name));
        panes.forEach(pane => pane.classList.toggle('is-active', pane.dataset.pane === name));
    };

    navButtons.forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
    $$('.js-fullscreen').forEach(button => button.addEventListener('click', () => showView('fullscreen')));
    $$('.js-fullscreen-exit').forEach(button => button.addEventListener('click', () => showView('code')));

    tabs.forEach(tab => tab.addEventListener('click', () => {
        activateTab(tab.dataset.tab);
        navButtons.forEach(button => button.classList.toggle('is-active', button.dataset.view === tab.dataset.tab));
    }));

    // —— 文件菜单 ——
    const fileMenu = $('.js-file-menu');
    const filePopup = $('.js-file-popup');
    const menuBackdrop = $('.js-menu-backdrop');
    const closeFileMenu = () => {
        if (filePopup) filePopup.hidden = true;
        if (menuBackdrop) menuBackdrop.hidden = true;
    };
    fileMenu?.addEventListener('click', event => {
        event.stopPropagation();
        filePopup.hidden = !filePopup.hidden;
        menuBackdrop.hidden = filePopup.hidden;
    });
    menuBackdrop?.addEventListener('click', closeFileMenu);
    filePopup?.addEventListener('click', event => event.stopPropagation());

    // —— 素材库 ——
    const openModal = name => {
        $$('.modal-layer').forEach(layer => { layer.hidden = layer.dataset.modal !== name; });
    };
    const closeModals = () => $$('.modal-layer').forEach(layer => { layer.hidden = true; });
    $$('.js-open-sprite').forEach(button => button.addEventListener('click', () => openModal('sprite-library')));
    $$('.js-close-modal').forEach(button => button.addEventListener('click', closeModals));
    $$('.modal-layer').forEach(layer => layer.addEventListener('click', event => {
        if (event.target === layer) closeModals();
    }));

    // —— 角色选择 ——
    const spriteCards = $$('.js-sprite');
    const stageCat = $('.js-cat');
    const spriteName = $('.js-sprite-name');
    const targetLabel = $('.js-target-label');
    const motionGrid = $('.sprite-motion');
    spriteCards.forEach(card => card.addEventListener('click', () => {
        spriteCards.forEach(item => item.classList.toggle('is-active', item === card));
        const isStage = card.dataset.stage === '1';
        if (spriteName) spriteName.value = isStage ? '舞台' : card.dataset.name;
        if (targetLabel) targetLabel.textContent = isStage ? '舞台' : '角色';
        if (motionGrid) motionGrid.style.display = isStage ? 'none' : 'grid';
        if (stageCat) stageCat.style.opacity = isStage ? '0' : '1';
    }));

    // —— 绿旗 / 停止 ——
    const cat = $('.js-cat');
    const stage = $('#stage');
    $('.js-flag')?.addEventListener('click', () => {
        cat?.classList.add('is-running');
        stage?.classList.add('is-running');
    });
    $('.js-stop')?.addEventListener('click', () => {
        cat?.classList.remove('is-running');
        stage?.classList.remove('is-running');
    });

    // —— 分类跳到调色板分组 ——
    $$('.category').forEach(category => category.addEventListener('click', () => {
        $$('.category').forEach(item => item.classList.toggle('is-active', item === category));
        const group = $(`.palette-group[data-group="${category.dataset.category}"]`);
        group?.scrollIntoView({block: 'start'});
    }));

    // —— 声音波形 ——
    const bars = $('#waveform');
    if (bars) {
        const heights = [18, 34, 48, 28, 56, 70, 42, 26, 64, 78, 52, 36, 22, 46, 68, 82, 58, 38, 24, 44, 62, 74, 50, 32, 20, 40, 60, 72, 48, 30, 16, 42, 66, 80, 54, 34, 20, 46, 64, 76, 52, 36, 22, 40, 58, 70, 46, 28, 16, 38, 60, 74, 50, 32, 18, 42, 62, 78, 54, 36, 22, 44, 66, 80, 56, 38, 24, 46, 64, 76, 52, 34, 20, 42, 60, 72, 48, 30, 16, 38];
        bars.innerHTML = heights.map(height => `<span style="height:${height}%"></span>`).join('');
    }

    // —— 素材库搜索 ——
    $$('.library-search input').forEach(input => input.addEventListener('input', () => {
        const keyword = input.value.trim().toLowerCase();
        const grid = input.closest('.library-modal')?.querySelector('.library-grid');
        $$('.library-card', grid ?? document).forEach(card => {
            card.hidden = keyword !== '' && !card.textContent.toLowerCase().includes(keyword);
        });
    }));

    // —— URL 直达某个原型页面（便于评审/截图） ——
    const initialView = new URLSearchParams(location.search).get('view');
    showView(initialView && [...navButtons].some(button => button.dataset.view === initialView)
        ? initialView
        : 'code');

    // —— 切换页面时同步 URL，便于把某一页发给别人 ——
    navButtons.forEach(button => button.addEventListener('click', () => {
        const url = new URL(location.href);
        url.searchParams.set('view', button.dataset.view);
        history.replaceState(null, '', url);
    }));
})();
