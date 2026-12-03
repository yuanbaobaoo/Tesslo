// 导出播放器入口（单文件 HTML 内运行，零网络）：
// 读内嵌数据块 → 校验形状 → 注册音乐采样解析器 → 挂载 Vue 播放器。
// wasm 不走网络：Player.load 优先读 `window.__TESSLO_WASM_B64__`（构建模板注入），
// 开发态回落到静态文件 `wasm/tesslo_core.wasm`。
import {createApp} from 'vue';

import {PLAYER_DATA_ELEMENT_ID, type EmbeddedProjectData} from '@/engine';
import {installAudioRecovery} from '@/stage/audio-recovery.ts';
import {setMusicSampleResolver} from '@/stage/audio.ts';

import {decodeDataUri} from './data-uri.ts';
import PlayerApp from './PlayerApp.vue';
import '../styles/player-entry.scss';

// 播放器挂载点元素 ID（与 player.html 的骨架一致）
const PLAYER_MOUNT_ID = 'player';
// 音乐采样在数据块 assets 里的键形态：`music/<采样键>.mp3`
const MUSIC_SAMPLE_KEY_PREFIX = 'music/';
const MUSIC_SAMPLE_KEY_SUFFIX = '.mp3';

/**
 * 读取并校验内嵌数据块（缺失 / JSON 非法 / 形状不对都算非法）。
 *
 * @returns 合法数据；否则 null（界面显示双语错误页）。
 */
function readEmbeddedData(): EmbeddedProjectData | null {
    const element = document.getElementById(PLAYER_DATA_ELEMENT_ID);
    if (element === null || element.textContent === null) {
        return null;
    }
    let data: EmbeddedProjectData;
    try {
        data = JSON.parse(element.textContent) as EmbeddedProjectData;
    } catch {
        return null;
    }
    // project.json 非法（PM-P04）：形状不对时按错误页处理，不留空白舞台
    if (
        data === null ||
        typeof data !== 'object' ||
        typeof data.meta?.name !== 'string' ||
        typeof data.meta?.projectId !== 'string' ||
        data.project === null ||
        typeof data.project !== 'object' ||
        data.assets === null ||
        typeof data.assets !== 'object'
    ) {
        return null;
    }
    return data;
}

/**
 * 注册音乐采样解析器：采样字节改由数据块 assets 供给（键 `music/<键>.mp3`）， 导出物里不存在采样文件，走缺省 fetch 会打破零网络。
 *
 * @param data - 内嵌数据。
 */
function registerMusicSamples(data: EmbeddedProjectData): void {
    setMusicSampleResolver(async sample => {
        const uri = data.assets[`${MUSIC_SAMPLE_KEY_PREFIX}${sample}${MUSIC_SAMPLE_KEY_SUFFIX}`];
        return uri === undefined ? null : decodeDataUri(uri);
    });
}

// 自愈包装必须在播放器任何代码创建 AudioContext 之前就位（与编辑器入口同一约定）。
installAudioRecovery();

const data = readEmbeddedData();
if (data !== null) {
    registerMusicSamples(data);
}
createApp(PlayerApp, {data}).mount(`#${PLAYER_MOUNT_ID}`);
