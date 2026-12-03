import {createApp, h} from 'vue';

import App from './App.vue';
import ErrorBoundary from './components/ErrorBoundary.vue';
import {reportFatalError} from './components/fatal-error.ts';
import {applyStoredColorMode} from './editor/preferences.ts';
import {initLocale} from './i18n/index.ts';
import {installAudioRecovery} from './stage/audio-recovery.ts';
import './styles/app.scss';

// 自愈包装必须在任何应用代码创建 AudioContext 之前就位（跟踪 + 恢复监听才完整）。
installAudioRecovery();
// 挂载前应用已保存的颜色模式，避免首屏先闪默认主题再切高对比。
applyStoredColorMode();
// 挂载前按已保存的语言把 lang 落到页面根节点，避免首屏按浏览器默认语言朗读/样式。
initLocale();
// App 包在崩溃兜底边界里：子树错误在边界内捕获并渲染崩溃页。
const app = createApp({
    render: () => h(ErrorBoundary, () => h(App))
});
// onErrorCaptured 覆盖不到的异步错误（原生回调、游离 Promise 等）统一进同一个崩溃页。
app.config.errorHandler = error => {
    reportFatalError(error);
};
app.mount('#app');
