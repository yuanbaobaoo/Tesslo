// 播放端入口（导出的单文件 HTML 内运行，零网络）：
// 解析内嵌项目数据 → ExportedAssetHelper → AppStateHOC 挂载 gui 的 player 出口
// （最小播放器：舞台+监视器，不含编辑器；语言裁剪 zh-cn+en，dist ~9MB）。
import React from 'react';
import {createRoot} from 'react-dom/client';
import {setAppElement} from 'react-modal';
// 必须先于 gui dist 执行（其 runtime 初始化依赖 currentScript，见 shim 头注）
import './player-public-path-shim';
import {Provider} from 'react-redux';
import Player, {createPlayerStore, isPlayerRendererSupported} from '@scratch/scratch-gui/player';
import {ScratchStorage} from 'scratch-storage';
import {ExportedAssetHelper, PLAYER_DATA_ELEMENT_ID,
    type EmbeddedProjectData} from '@tesslo/app/player';
import './player.css';

const appTarget: HTMLElement | null = document.getElementById('app');

/**
 * 解析内嵌项目数据（<script type="application/json" id="tesslo-player-data">）。
 *
 * @returns 数据缺失/非法时返回 null。
 */
const readEmbeddedData = (): EmbeddedProjectData | null => {
    const element: HTMLElement | null = document.getElementById(PLAYER_DATA_ELEMENT_ID);
    if (element === null || element.textContent === null) {
        return null;
    }
    try {
        return JSON.parse(element.textContent) as EmbeddedProjectData;
    } catch {
        return null;
    }
};

// WebGL 不可用时给出明确失败页（否则只挂出舞台控制条，画面空白、看起来像卡死）
const showUnsupported = (target: HTMLElement): void => {
    target.className = 'tesslo-player-unsupported';
    target.textContent = '当前浏览器未启用 WebGL，无法播放作品。\n' +
        'This browser does not support WebGL, so the project cannot play.\n' +
        '请改用 Chrome / Edge 等支持 WebGL 的浏览器，或在 Tesslo 内打开作品。';
};

// 全局对象的可写视图：Worker 允许缺省，供构造 storage 期间临时屏蔽
interface WorkerScope {
    Worker?: typeof Worker;
}

/**
 * 创建播放端 storage：项目与素材全部来自内嵌数据（ExportedAssetHelper），不需要网络 worker。
 * ScratchStorage 构造时会无条件创建 fetch worker，脚本地址是相对路径
 * chunks/fetch-worker.<hash>.js——导出的 HTML 里没有这个文件，经 HTTP 打开会多一次 404
 * 网络请求，打破"全程零网络"。构造期间暂时屏蔽全局 Worker，FetchWorkerTool 会同步
 * 判定为不支持而放弃创建；构造完立即还原。
 *
 * @returns 未创建网络 worker 的 ScratchStorage。
 */
const createPlayerStorage = (): ScratchStorage => {
    const scope: WorkerScope = globalThis;
    const nativeWorker: typeof Worker | undefined = scope.Worker;
    scope.Worker = undefined;
    try {
        return new ScratchStorage();
    } finally {
        scope.Worker = nativeWorker;
    }
};

if (appTarget !== null) {
    setAppElement(appTarget);
    const data: EmbeddedProjectData | null = readEmbeddedData();
    if (!isPlayerRendererSupported()) {
        showUnsupported(appTarget);
    } else if (data === null) {
        appTarget.textContent = '作品数据缺失或损坏';
    } else {
        // 内嵌数据 storage：Project 与素材全走 ExportedAssetHelper
        const scratchStorage = createPlayerStorage();
        scratchStorage.addHelper(new ExportedAssetHelper(scratchStorage, data), 1);
        const store = createPlayerStore({storage: {scratchStorage}}, 'zh-cn');
        createRoot(appTarget).render(
            <Provider store={store}>
                <Player
                    isPlayerOnly
                    isFullScreen
                    fontsLoaded
                    projectId={data.meta.projectId}
                    onSetLanguage={() => {}}
                    onProjectTelemetryEvent={() => {}}
                />
            </Provider>
        );
    }
}
