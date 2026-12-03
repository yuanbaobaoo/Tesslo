// 播放器内联 SVG 资源声明：`?inline` 查询让 Vite 强制返回 dataURI，
// 导出的单文件 HTML 不再引用外部图标文件（零网络）。
declare module '*.svg?inline' {
    /**
     * SVG 的 dataURI 文本。
     */
    const source: string;
    export default source;
}
