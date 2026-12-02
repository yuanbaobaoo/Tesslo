# Scratch 3 UI 高保真原型（单文件 HTML）

**评审用原型**，不是实际产品代码：不接引擎、不接 Tauri，用于对照 Scratch 3
的页面结构、布局、素材与交互。

## 打开

直接双击 **`index.html`** 即可。所有图片、图标、CSS、JS 都已内嵌为 data URI，
不需要服务器，也不会出现素材路径失效。

也可以起本地服务：

```sh
cd docs/prototypes/scratch3
python3 -m http.server 8123
# http://127.0.0.1:8123/
```

## 素材来源

全部沿用 Scratch 官方素材，不自己画：

| 类型 | 来源 |
| --- | --- |
| 小猫、狗、球、苹果、蝴蝶、恐龙、幽灵、机器人、Abby、鸭子、企鹅、独角兽等 | `scratch-gui` 官方素材库（本仓库 `resources/media`，构建时同步到 `apps/ui/public/library`） |
| 背景 Arctic / Blue Sky / Basketball / Beach Malibu / Bedroom 等 | 同上 |
| 绿旗、停止、全屏、加速、代码/造型/声音 tab 图标 | `scratch-gui` 官方 SVG（从 git 历史恢复） |
| 积木凹凸/帽子/C 形轮廓 | 按 Scratch 的 4px 圆角、20px 凹槽、4px 下凸用 CSS 绘制 |
| 字体/颜色/尺寸 | `scratch-gui` 的 `colors.css` + `units.css` |

## 页面

顶部深色条是**原型导航**（不属于产品 UI）：

| 页面 | URL | 内容 |
| --- | --- | --- |
| 编辑器 · 代码 | `?view=code` | 菜单栏、三个 tab、分类栏、积木调色板、工作区、舞台、角色面板 |
| 编辑器 · 造型 | `?view=costume` | 造型列表 + 竖直画板工具条 + 棋盘格画布 |
| 编辑器 · 声音 | `?view=sound` | 声音列表 + 波形 + 声音编辑工具条 |
| 舞台全屏 | `?view=fullscreen` | 黑底全屏舞台 |
| 角色库 | `?view=sprite-library` | 18 个官方 Scratch 角色，搜索/分类 |
| 背景库 | `?view=backdrop-library` | 6 个官方背景 |
| 作品详情 | `?view=project` | 作品播放、说明、统计、评论 |
| 我的作品 | `?view=projects` | 作品网格 |

编辑器里可点击：文件菜单、代码/造型/声音 tab、舞台/角色卡片、绿旗/停止、
右下角＋。URL 参数方便单独发某一页。

## 开发方式

- `source.html`：可编辑源文件（引用 `assets/`）
- `styles.css`、`app.js`、`shapes.js`：源样式/交互
- `build_standalone.py`：把三者与 `assets/` 打包成自包含 `index.html`

```sh
python3 build_standalone.py   # 修改 source.html 后重新生成 index.html
```

`screens/` 是各页面的无头浏览器截图。

## 评审重点

1. 整体信息架构是否与 Scratch 3 一致（左积木 / 右舞台 + 角色面板）
2. 菜单栏、tab、分类栏、调色板、舞台、角色面板的尺寸与层级
3. 造型/声音页布局（画板工具条、波形区域）
4. 素材库、作品详情、我的作品是否保留/调整
5. 积木已按 Scratch 尺寸补了凹凸/C 形；是否还需要做到 scratch-blocks 的逐像素（含文字基线、输入槽尺寸）
