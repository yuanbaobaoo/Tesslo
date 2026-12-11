# 视觉回归截图（mock 宿主 + CDP）

把 dev:ui 的 189 个关键界面截成固定文件名的 PNG，供每期与
`docs/plans/assets/master-parity/` 的真机基线逐屏对照。脚本无第三方依赖，
Node 24 直接运行（内置 `fetch` / `WebSocket`）。

## 前置

1. Node ≥ 24、pnpm 12。
2. 先起前端开发服务器：

    ```sh
    pnpm dev:ui
    # http://localhost:5173/
    ```

3. 本机 Chrome / Chromium。脚本按常见 macOS 路径自动查找；也可显式指定：

    ```sh
    export REA_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    # 或
    export CHROME_PATH="/Applications/Chromium.app/Contents/MacOS/Chromium"
    ```

    `--chrome <路径>` 优先级最高。

## 命令

```sh
# 跑全部 189 个状态，输出到 /tmp/visual-shots
node tests/visual/capture.mjs

# 自建无头 Chrome 建议显式指定端口（避免与其它任务抢 9333）
node tests/visual/capture.mjs --port 9472 --out /tmp/cap-merge-shots

# 自定义地址/输出/视口
node tests/visual/capture.mjs \
    --url http://localhost:5173/ \
    --out /tmp/visual-shots \
    --viewport 1560x907

# 只跑一个状态（序号 / slug / 标题片段）
node tests/visual/capture.mjs --only 9
node tests/visual/capture.mjs --only palette-high-contrast
node tests/visual/capture.mjs --only 角色菜单

# 按分组跑批（适合并行任务只跑自己关心的区段）
node tests/visual/capture.mjs --group paint --port 9472
node tests/visual/capture.mjs --group l10n-editor --port 9472
```

分组：`library`（1–3）、`editor`（4–24）、`workspace`（25–45）、
`extensions`（46–58）、`paint`（59–67）、`sound`（68–75）、
`monitors`（76–89）、`fields`（90–99）、`shell-new`（100–107）、
`paint-new`（108–112）、`uifix`（113–123）、`l10n-shell`（124–131）、
`l10n-editor`（132–143）、`browser`（144–150）、`git`（151–155）、
`host`（156–159）、`codeview`（160–163）、`touch`（164–167）、
`paint`（168–171，与旧画板 59–67 共用组名）、`device`（172–175）、
`permission`（176–178）、`workspace`（179–181 拖拽吸附/拆开/帽子吸附）、
`layout`（182–189 工作区布局：列宽拖拽 / 列折叠 / 导航「布局」下拉 / 分隔条命中区）。
分组从依赖编辑器的状态起跑时
会自动先静默打开示例作品（等价于 `--only` 的前置）。

脚本会优先复用 `--port` 指定端口（默认 `127.0.0.1:9333`）上已运行的 Chrome；
没有时自己拉起 `--headless=new --remote-debugging-port=<端口>
--user-data-dir=<临时目录>`。冷编译到挂载约 88–120s，首屏等待阈值 180s。
结束时只关闭自己启动的 Chrome 和临时 profile，并在浏览器里只关闭自己创建的
page target，不影响用户已有窗口。

## 输出

```
<out>/
├── 01-library-empty.png
├── 02-library-cards.png
├── ...
├── 15-narrow-1000x700.png
├── ...（16-24 数据对话框；25-45 工作区手感；46-58 扩展库/音乐；
│    59-67 造型画板；68-75 声音；76-89 监视器/角色/素材库/舞台；
│    90-99 字段/拖拽/注释；100-171 壳层/画板新增/UI-FIX/中英/PM 补验/N 系列；
│    172-175 设备面板；176-178 麦克风权限失败态；179-181 拖拽吸附/拆开/帽子吸附；
│    182-189 工作区布局：列宽拖拽/列折叠/布局下拉/分隔条命中区）
└── manifest.json
```

`manifest.json` 记录：url、默认视口、起止时间、Chrome 来源（复用/自启）、每个
状态的步骤、耗时、状态（`captured` / `na` / `error`）以及每张图的
`file / width / height / bytes`。运行时的 console / 页面异常也会收进
`console` 字段（最多保留原始文本，便于排查截图是不是错误页）。

## 状态清单

| #   | slug                       | 界面                                        | 文件                                 |
| --- | -------------------------- | ------------------------------------------- | ------------------------------------ |
| 1   | library-empty              | 作品库空态                                  | `01-library-empty.png`               |
| 2   | library-cards              | 作品库卡片                                  | `02-library-cards.png`               |
| 3   | card-menu                  | 作品卡片更多菜单                            | `03-card-menu.png`                   |
| 4   | editor                     | 编辑器全貌（代码页）                        | `04-editor.png`                      |
| 5   | settings-menu              | 导航条设置菜单                              | `05-settings-menu.png`               |
| 6   | about                      | 导航条关于弹层                              | `06-about.png`                       |
| 7   | export                     | 导出对话框（导航条「导出项目」单按钮）      | `07-export-dialog.png`               |
| 8   | palette                    | 调色板默认（运动分类）                      | `08-palette.png`                     |
| 9   | palette-high-contrast      | 调色板高对比主题                            | `09-palette-high-contrast.png`       |
| 10  | sprite-menu                | 角色区与角色右键菜单                        | `10-sprite-pane-menu.png`            |
| 11  | slot-popover               | 槽位编辑弹层                                | `11-slot-popover.png`                |
| 12  | costume                    | 造型页                                      | `12-costume-page.png`                |
| 13  | sound                      | 声音页                                      | `13-sound-page.png`                  |
| 14  | tutorials                  | 教程库 + 步骤卡（M1-B 已移除入口，记 `na`） | —                                    |
| 15  | narrow                     | 窄窗口 1000×700                             | `15-narrow-1000x700.png`             |
| 16  | alert-dialog               | 保存失败告警条（`setSaveFailure()`，重试）  | `16-alert-dialog.png`                |
| 17  | variable-dialog            | 新建变量对话框（master 13 基线）            | `17-variable-dialog.png`             |
| 18  | list-dialog                | 新建列表对话框                              | `18-list-dialog.png`                 |
| 19  | list-rename                | 重命名列表对话框（胶囊 ▾ → 修改列表名…）    | `19-list-rename.png`                 |
| 20  | delete-confirm             | 删除变量确认弹层（胶囊 ▾ → 删除变量…）      | `20-delete-confirm.png`              |
| 21  | procedure-empty            | 制作新的积木对话框（空）                    | `21-procedure-empty.png`             |
| 22  | procedure-filled           | 制作新的积木（数字+布尔+标签+warp）         | `22-procedure-filled.png`            |
| 23  | procedure-edit             | 编辑已有自制积木对话框                      | `23-procedure-edit.png`              |
| 24  | variables-palette          | 变量分类调色板（复选框+胶囊+列表组）        | `24-variables-palette.png`           |
| 25  | blank-menu-no-undo         | 空白菜单（无可撤销：撤销/重做/整理灰）      | `25-blank-menu-no-undo.png`          |
| 26  | blank-menu-can-undo        | 空白菜单（有可撤销 + 删除 N 积木）          | `26-blank-menu-can-undo.png`         |
| 27  | block-menu                 | 积木右键菜单（复制/添加注释/删除 + 选中框） | `27-block-menu.png`                  |
| 28  | zoom-50                    | Ctrl+滚轮缩放 ≈50%（点阵随缩放）            | `28-zoom-50.png`                     |
| 29  | zoom-100                   | 重置缩放回 100%（重置钮随之禁用）           | `29-zoom-100.png`                    |
| 30  | zoom-200                   | Ctrl+滚轮缩放 ≈200%                         | `30-zoom-200.png`                    |
| 31  | clean-up-before            | 整理积木前（散落脚本）                      | `31-clean-up-before.png`             |
| 32  | clean-up-after             | 整理积木后（单列，Blockly cleanUp）         | `32-clean-up-after.png`              |
| 33  | workspace-comment          | 工作区注释（空白菜单添加，落点击处）        | `33-workspace-comment.png`           |
| 34  | block-comment              | 积木注释（积木菜单添加，挂积木右侧）        | `34-block-comment.png`               |
| 35  | narrow-prep                | 窄屏前置：切 1000×700 并刷新进编辑器        | —                                    |
| 36  | blank-menu-no-undo-narrow  | 空白菜单·窄屏（无可撤销）                   | `36-blank-menu-no-undo-narrow.png`   |
| 37  | blank-menu-can-undo-narrow | 空白菜单·窄屏（有可撤销）                   | `37-blank-menu-can-undo-narrow.png`  |
| 38  | block-menu-narrow          | 积木右键菜单·窄屏                           | `38-block-menu-narrow.png`           |
| 39  | zoom-50-narrow             | 缩放 ≈50%·窄屏                              | `39-zoom-50-narrow.png`              |
| 40  | zoom-100-narrow            | 重置 100%·窄屏                              | `40-zoom-100-narrow.png`             |
| 41  | zoom-200-narrow            | 缩放 ≈200%·窄屏                             | `41-zoom-200-narrow.png`             |
| 42  | clean-up-before-narrow     | 整理积木前·窄屏                             | `42-clean-up-before-narrow.png`      |
| 43  | clean-up-after-narrow      | 整理积木后·窄屏                             | `43-clean-up-after-narrow.png`       |
| 44  | workspace-comment-narrow   | 工作区注释·窄屏                             | `44-workspace-comment-narrow.png`    |
| 45  | block-comment-narrow       | 积木注释·窄屏                               | `45-block-comment-narrow.png`        |
| 46  | ext-library                | 扩展库页（紫顶栏 + 音乐/画笔两卡，15 图）   | `46-ext-library.png`                 |
| 47  | music-added-palette        | 添加音乐后的分类栏与调色板（16 图）         | `47-music-added-palette.png`         |
| 48  | drum-menu                  | 鼓下拉展开（18 项，选择不播放预览）         | `48-drum-menu.png`                   |
| 49  | instrument-menu            | 乐器下拉展开（21 项，选择不播放预览）       | `49-instrument-menu.png`             |
| 50  | note-picker                | 音符钢琴弹层（数值输入+八度+8白5黑键盘）    | `50-note-picker.png`                 |
| 51  | tempo-monitor              | 勾选后的「演奏速度」监视器                  | `51-tempo-monitor.png`               |
| 52  | ext-narrow-prep            | 窄屏前置：切 1000×700 并刷新进编辑器        | —                                    |
| 53  | ext-library-narrow         | 扩展库页·窄屏                               | `53-ext-library-narrow.png`          |
| 54  | music-added-palette-narrow | 添加音乐后的调色板·窄屏                     | `54-music-added-palette-narrow.png`  |
| 55  | drum-menu-narrow           | 鼓下拉展开·窄屏                             | `55-drum-menu-narrow.png`            |
| 56  | instrument-menu-narrow     | 乐器下拉展开·窄屏                           | `56-instrument-menu-narrow.png`      |
| 57  | note-picker-narrow         | 音符钢琴弹层·窄屏                           | `57-note-picker-narrow.png`          |
| 58  | tempo-monitor-narrow       | 勾选「演奏速度」监视器·窄屏                 | `58-tempo-monitor-narrow.png`        |
| 59  | costume-bitmap             | 造型页（默认造型为 SVG，矢量模式）          | `59-costume-bitmap.png`              |
| 60  | paint-color-panel          | 画板颜色面板（HSV 三滑杆+透明/吸管）        | `60-paint-color-panel.png`           |
| 61  | paint-text-font            | 文本工具字体下拉（官方字体清单）            | `61-paint-text-font.png`             |
| 62  | paint-zoom-in              | 画布放大一档（像素化渲染）                  | `62-paint-zoom-in.png`               |
| 63  | paint-zoom-out             | 画布缩小一档                                | `63-paint-zoom-out.png`              |
| 64  | paint-copy-paste           | 选区复制/粘贴（浮动副本，Ctrl+C/V）         | `64-paint-copy-paste.png`            |
| 65  | costume-card-menu          | 造型卡右键菜单（复制/导出/删除）            | `65-costume-card-menu.png`           |
| 66  | costume-add-menu           | 添加造型菜单（绘制/上传/随机/库）           | `66-costume-add-menu.png`            |
| 67  | backdrop-tab               | 背景 tab（舞台目标画板）                    | `67-backdrop-tab.png`                |
| 68  | sound-page-m53a            | 声音页默认（填充波形轮廓）                  | `68-sound-page.png`                  |
| 69  | sound-copy-to-new          | 「新拷贝」后的列表（副本插入并选中）        | `69-sound-copy-to-new.png`           |
| 70  | sound-header-buttons       | 波形选区+复制后的头部按钮可用态             | `70-sound-header-buttons.png`        |
| 71  | sound-card-menu            | 声音卡右键菜单（复制/导出/删除）            | `71-sound-card-menu.png`             |
| 72  | sound-add-menu             | 添加声音菜单（上传/随机/录制/选择一个声音） | `72-sound-add-menu.png`              |
| 73  | sound-record-modal         | 录制弹窗（Chrome 假麦克 ready 态）          | `73-sound-record-modal.png`          |
| 74  | sound-record-review        | 录制完成试听步（波形+播放/重新录制/保存）   | `74-sound-record-review.png`         |
| 75  | sound-record-saved         | 保存后的列表（录制内容成为新声音）          | `75-sound-record-saved.png`          |
| 76  | list-monitor               | 列表监视器（含条目：行号+橙格+长度）        | `76-list-monitor.png`                |
| 77  | list-monitor-empty         | 列表监视器（空表「（空）」）                | `77-list-monitor-empty.png`          |
| 78  | slider-range-dialog        | 改变滑块范围对话框                          | `78-slider-range-dialog.png`         |
| 79  | monitor-menu-slider        | 监视器右键菜单（滑杆项 + 改变滑块范围）     | `79-monitor-menu-slider.png`         |
| 80  | sprite-delete-confirm      | 角色删除确认气泡                            | `80-sprite-delete-confirm.png`       |
| 81  | sprite-context-menu        | 角色卡右键菜单（复制/导出/删除）            | `81-sprite-context-menu.png`         |
| 82  | sprite-library             | 角色库弹层（编辑器「＋」主钮入口）          | `82-sprite-library.png`              |
| 83  | costume-library            | 造型库弹层（画板添加菜单入口）              | `83-costume-library.png`             |
| 84  | backdrop-library           | 背景库弹层（舞台选择器主钮入口）            | `84-backdrop-library.png`            |
| 85  | sound-library              | 声音库弹层（声音页添加菜单入口）            | `85-sound-library.png`               |
| 86  | stage-small                | 小舞台（0.5，头部小舞台钮高亮）             | `86-stage-small.png`                 |
| 87  | stage-fullscreen           | 舞台全屏（头部 overlay + 窗口算尺寸）       | `87-stage-fullscreen.png`            |
| 88  | turbo-badge                | 加速徽标（Shift+点绿旗切换）                | `88-turbo-badge.png`                 |
| 89  | stage-selected-info        | 舞台选中态（信息面板禁用 + 选择器高亮）     | `89-stage-selected-info.png`         |
| 90  | field-number               | 数字槽字段编辑器                            | `90-field-number.png`                |
| 91  | field-angle                | 角度槽拨盘编辑器                            | `91-field-angle.png`                 |
| 92  | field-colour               | 颜色槽取色器                                | `92-field-colour.png`                |
| 93  | field-text                 | 文本槽编辑器                                | `93-field-text.png`                  |
| 94  | field-dropdown             | 下拉菜单槽（分类色面板）                    | `94-field-dropdown.png`              |
| 95  | palette-drag-ghost         | 调色板拖出中的拖影                          | `95-palette-drag-ghost.png`          |
| 96  | comment-full               | 注释完整态                                  | `96-comment-full.png`                |
| 97  | comment-minimized          | 注释折叠态                                  | `97-comment-minimized.png`           |
| 98  | palette-drop-landed        | 调色板拖出落位                              | `98-palette-drop-landed.png`         |
| 99  | reporter-in-slot           | 报告器拖进槽位                              | `99-reporter-in-slot.png`            |
| 100 | new-dialog-storage         | 新建作品（默认位置 / 自定义目录）           | `100-new-dialog-storage.png`         |
| 101 | loading-open               | 加载画面「载入作品」                        | `101-loading-open.png`               |
| 102 | loading-creating           | 加载画面「新建作品」                        | `102-loading-creating.png`           |
| 103 | export-toast               | 导出成功 Toast                              | `103-export-toast.png`               |
| 104 | export-failure             | 导出失败弹层                                | `104-export-failure.png`             |
| 105 | export-html-dev-error      | dev 导出 HTML 的构建版报错                  | `105-export-html-dev-error.png`      |
| 106 | library-missing-card       | 作品库目录缺失卡                            | `106-library-missing-card.png`       |
| 107 | relink-missing-card        | 缺失卡重新关联（pickDir 可用）              | `107-relink-missing-card.png`        |
| 108 | add-popup-costume          | 造型新建弹层展开                            | `108-add-popup-costume.png`          |
| 109 | add-popup-backdrop         | 背景新建弹层展开                            | `109-add-popup-backdrop.png`         |
| 110 | add-popup-sound            | 声音新建弹层展开                            | `110-add-popup-sound.png`            |
| 111 | paint-convert-confirm      | 位图↔矢量转换确认                           | `111-paint-convert-confirm.png`      |
| 112 | paint-white                | 画板白底                                    | `112-paint-white.png`                |
| 113 | ask-bar                    | 问答输入条                                  | `113-ask-bar.png`                    |
| 114 | monitor-menu-names         | 监视器菜单文案（正常/大字/滑杆/隐藏）       | `114-monitor-menu-names.png`         |
| 115 | delete-bubble-costume      | 造型删除气泡（箭头锚点）                    | `115-delete-bubble-costume.png`      |
| 116 | delete-bubble-sound        | 声音删除气泡（无 AlertDialog 残留）         | `116-delete-bubble-sound.png`        |
| 117 | angle-field-width          | 角度槽三字符（-105）仍为角度槽              | `117-angle-field-width.png`          |
| 118 | workspace-grid-panned      | 工作区点阵随平移                            | `118-workspace-grid-panned.png`      |
| 119 | responsive-520             | 响应式 520（隐藏作品名）                    | `119-responsive-520.png`             |
| 120 | responsive-640             | 响应式 640（对话框按钮竖排铺满）            | `120-responsive-640.png`             |
| 121 | responsive-720             | 响应式 720（顶栏收紧）                      | `121-responsive-720.png`             |
| 122 | responsive-1024            | 响应式 1024（无横向溢出）                   | `122-responsive-1024.png`            |
| 123 | player-monitors-question   | 导出播放器监视器 + 问答条                   | `123-player-monitors-question.png`   |
| 124 | library-locale-en          | 作品库英文态                                | `124-library-locale-en.png`          |
| 125 | new-project-dialog-en      | 新建作品对话框英文态                        | `125-new-project-dialog-en.png`      |
| 126 | delete-dialog-en           | 删除作品对话框英文态                        | `126-delete-dialog-en.png`           |
| 127 | export-dialog-en           | 导出对话框英文态                            | `127-export-dialog-en.png`           |
| 128 | about-dialog-en            | 关于弹层英文态                              | `128-about-dialog-en.png`            |
| 129 | save-failed-alert-en       | 保存失败告警条英文态                        | `129-save-failed-alert-en.png`       |
| 130 | loading-screen-en          | 加载画面英文态                              | `130-loading-screen-en.png`          |
| 131 | library-zh-regression      | 作品库中文回归                              | `131-library-zh-regression.png`      |
| 132 | editor-zh-base             | 编辑器中文全貌                              | `132-editor-zh-base.png`             |
| 133 | editor-zh-palette          | 中文调色板（move 10 steps 中文）            | `133-editor-zh-palette.png`          |
| 134 | editor-zh-delete-prompt    | 中文角色删除气泡                            | `134-editor-zh-delete-prompt.png`    |
| 135 | editor-zh-monitor-menu     | 中文监视器菜单                              | `135-editor-zh-monitor-menu.png`     |
| 136 | editor-en-base             | 热切换英文（palette scrollTop ±2px）        | `136-editor-en-base.png`             |
| 137 | editor-en-palette          | 英文调色板                                  | `137-editor-en-palette.png`          |
| 138 | editor-en-delete-prompt    | 英文角色删除气泡                            | `138-editor-en-delete-prompt.png`    |
| 139 | editor-en-monitor-menu     | 英文监视器菜单                              | `139-editor-en-monitor-menu.png`     |
| 140 | editor-en-variable-dialog  | 英文新建变量对话框                          | `140-editor-en-variable-dialog.png`  |
| 141 | editor-en-key-dropdown     | 英文按键下拉（42 项）                       | `141-editor-en-key-dropdown.png`     |
| 142 | editor-en-music-dropdown   | 英文音乐鼓下拉（18 项）                     | `142-editor-en-music-dropdown.png`   |
| 143 | editor-zh-restored         | 切回中文还原态                              | `143-editor-zh-restored.png`         |
| 144 | touch-action-panel         | 触屏底部动作面板（作品库「更多」）          | `144-touch-action-panel.png`         |
| 145 | pm-w13-import-custom-block | PM-W13 导入自定义积木（参数/布尔/循环）显示 | `145-pm-w13-import-custom-block.png` |
| 146 | pm-w13-custom-block-run    | PM-W13 自定义积木执行（score 40）           | `146-pm-w13-custom-block-run.png`    |
| 147 | pm-w14-monitor-stagger     | PM-W14 多监视器按索引错开                   | `147-pm-w14-monitor-stagger.png`     |
| 148 | pm-k05-vector-center       | PM-K05 矢量 rotationCenter 与 bbox 一致     | `148-pm-k05-vector-center.png`       |
| 149 | pm-v09-overlay-audit       | PM-V09 遮罩值逐对话框对照（6 张）           | `149-overlay-*.png`                  |
| 150 | pm-v03-touch-targets       | PM-V03 触屏目标尺寸抽查（2 张）             | `150-pm-v03-touch-targets*.png`      |
| 151 | git-panel-available        | 版本面板（仓库/状态/历史/差异）             | `151-git-panel-available.png`        |
| 152 | git-panel-diverged         | 版本面板分叉（两边都有新提交）              | `152-git-panel-diverged.png`         |
| 153 | git-merge-resolver         | 合并裁决对话框（角色冲突三选一）            | `153-git-merge-resolver.png`         |
| 154 | git-folder-mark            | 非仓库作品文件夹标记区（由 Git 管理）       | `154-git-folder-mark.png`            |
| 155 | git-panel-en               | 版本面板英文态                              | `155-git-panel-en.png`               |
| 156 | library-open-folder        | 作品库「打开文件夹」入口（620 窄屏）        | `156-library-open-folder.png`        |
| 157 | library-import-duplicate   | 导入重复作品弹窗                            | `157-library-import-duplicate.png`   |
| 158 | export-save-dialog-busy    | 导出等待系统保存框（busy 文案）             | `158-export-save-dialog-busy.png`    |
| 159 | export-save-success-path   | 导出成功 Toast 带保存路径                   | `159-export-save-success-path.png`   |
| 160 | codeview-panel-open        | 代码侧栏（横幅 + import + 事件脚本）        | `160-codeview-panel-open.png`        |
| 161 | codeview-hints-off         | 代码侧栏关闭「行内提示」                    | `161-codeview-hints-off.png`         |
| 162 | codeview-narrow-overlay    | 代码侧栏 700px 覆盖显示                     | `162-codeview-narrow-overlay.png`    |
| 163 | codeview-en                | 代码侧栏英文态                              | `163-codeview-en.png`                |
| 164 | touch-keypad-open          | 触屏数字软键盘                              | `164-touch-keypad-open.png`          |
| 165 | touch-angle-keypad         | 角度拨盘 →「123」键盘显示 −90               | `165-touch-angle-keypad.png`         |
| 166 | touch-colour-panel         | 触屏取色器（自绘滑杆 + 常用色块）           | `166-touch-colour-panel.png`         |
| 167 | touch-delete-zone          | 触屏拖积木删除区                            | `167-touch-delete-zone.png`          |
| 168 | paint-gradient-vector      | 矢量矩形水平渐变（四类型 + 双色块）         | `168-paint-gradient-vector.png`      |
| 169 | paint-gradient-bitmap      | 位图油漆桶径向渐变                          | `169-paint-gradient-bitmap.png`      |
| 170 | paint-more-wide            | 画板宽视口六个平铺按钮（无「更多」）        | `170-paint-more-wide.png`            |
| 171 | paint-more-narrow          | 画板窄视口「更多」菜单两项                  | `171-paint-more-narrow.png`          |
| 172 | device-panel               | 设备面板（扫描结果 + 重新扫描）             | `172-device-panel.png`               |
| 173 | device-panel-empty         | 设备面板空态                                | `173-device-panel-empty.png`         |
| 174 | device-panel-denied        | 设备面板权限拒绝态                          | `174-device-panel-denied.png`        |
| 175 | device-panel-connected     | 设备面板已连接态                            | `175-device-panel-connected.png`     |
| 176 | sound-record-denied        | 录制弹窗权限拒绝态（指引 + 重试入口）       | `176-sound-record-denied.png`        |
| 177 | sound-record-error         | 录制弹窗宿主通信异常态（可重试）            | `177-sound-record-error.png`         |
| 178 | sound-record-unsupported   | 录制弹窗环境不支持态                        | `178-sound-record-unsupported.png`   |
| 179 | snap-indicator             | 拖拽吸附中（中间插入 + 下方让位）           | `179-snap-indicator.png`             |
| 180 | split-stack                | 堆叠中段拖出拆开（上方原地保留）            | `180-split-stack.png`                |
| 181 | hat-snap                   | 帽子块吸到散落堆叠顶上                      | `181-hat-snap.png`                   |
| 182 | layout-palette-wide        | 调色板分隔条拖宽（调色板变宽、画布变窄）    | `182-layout-palette-wide.png`        |
| 183 | layout-code-wide           | 代码分隔条左拖（代码面板变宽）              | `183-layout-code-wide.png`           |
| 184 | layout-palette-collapsed   | 调色板列收起（整列隐藏、画布让位）          | `184-layout-palette-collapsed.png`   |
| 185 | layout-palette-restored    | 调色板列展开（恢复原宽）                    | `185-layout-palette-restored.png`    |
| 186 | layout-stage-collapsed     | 舞台列收起（整列隐藏、编辑列变宽）          | `186-layout-stage-collapsed.png`     |
| 187 | layout-stage-restored      | 舞台列展开（恢复原宽）                      | `187-layout-stage-restored.png`      |
| 188 | layout-menu                | 导航栏「布局」下拉（三个列开关）            | `188-layout-menu.png`                |
| 189 | separator-touch-hit        | 触屏分隔条命中区（48px / 共享边界居中）     | `189-separator-touch-hit.png`        |

N 系列新增状态（151–171）的编号 / 名称 / 组 / 截图文件：

| #   | 名称（slug）             | 组         | 截图文件                           |
| --- | ------------------------ | ---------- | ---------------------------------- |
| 151 | git-panel-available      | git        | `151-git-panel-available.png`      |
| 152 | git-panel-diverged       | git        | `152-git-panel-diverged.png`       |
| 153 | git-merge-resolver       | git        | `153-git-merge-resolver.png`       |
| 154 | git-folder-mark          | git        | `154-git-folder-mark.png`          |
| 155 | git-panel-en             | git        | `155-git-panel-en.png`             |
| 156 | library-open-folder      | host       | `156-library-open-folder.png`      |
| 157 | library-import-duplicate | host       | `157-library-import-duplicate.png` |
| 158 | export-save-dialog-busy  | host       | `158-export-save-dialog-busy.png`  |
| 159 | export-save-success-path | host       | `159-export-save-success-path.png` |
| 160 | codeview-panel-open      | codeview   | `160-codeview-panel-open.png`      |
| 161 | codeview-hints-off       | codeview   | `161-codeview-hints-off.png`       |
| 162 | codeview-narrow-overlay  | codeview   | `162-codeview-narrow-overlay.png`  |
| 163 | codeview-en              | codeview   | `163-codeview-en.png`              |
| 164 | touch-keypad-open        | touch      | `164-touch-keypad-open.png`        |
| 165 | touch-angle-keypad       | touch      | `165-touch-angle-keypad.png`       |
| 166 | touch-colour-panel       | touch      | `166-touch-colour-panel.png`       |
| 167 | touch-delete-zone        | touch      | `167-touch-delete-zone.png`        |
| 168 | paint-gradient-vector    | paint      | `168-paint-gradient-vector.png`    |
| 169 | paint-gradient-bitmap    | paint      | `169-paint-gradient-bitmap.png`    |
| 170 | paint-more-wide          | paint      | `170-paint-more-wide.png`          |
| 171 | paint-more-narrow        | paint      | `171-paint-more-narrow.png`        |
| 172 | device-panel             | device     | `172-device-panel.png`             |
| 173 | device-panel-empty       | device     | `173-device-panel-empty.png`       |
| 174 | device-panel-denied      | device     | `174-device-panel-denied.png`      |
| 175 | device-panel-connected   | device     | `175-device-panel-connected.png`   |
| 176 | sound-record-denied      | permission | `176-sound-record-denied.png`      |
| 177 | sound-record-error       | permission | `177-sound-record-error.png`       |
| 178 | sound-record-unsupported | permission | `178-sound-record-unsupported.png` |
| 179 | snap-indicator           | workspace  | `179-snap-indicator.png`           |
| 180 | split-stack              | workspace  | `180-split-stack.png`              |
| 181 | hat-snap                 | workspace  | `181-hat-snap.png`                 |
| 182 | layout-palette-wide      | layout     | `182-layout-palette-wide.png`      |
| 183 | layout-code-wide         | layout     | `183-layout-code-wide.png`         |
| 184 | layout-palette-collapsed | layout     | `184-layout-palette-collapsed.png` |
| 185 | layout-palette-restored  | layout     | `185-layout-palette-restored.png`  |
| 186 | layout-stage-collapsed   | layout     | `186-layout-stage-collapsed.png`   |
| 187 | layout-stage-restored    | layout     | `187-layout-stage-restored.png`    |
| 188 | layout-menu              | layout     | `188-layout-menu.png`              |
| 189 | separator-touch-hit      | layout     | `189-separator-touch-hit.png`      |

状态 1 先清空 mock 内存库并点顶栏品牌刷新；状态 2 重载页面，让应用重新创建
示例作品。删改界面导致某状态不可达时，脚本会把该状态记为 `na` 并继续跑后面的
状态，不再产出该图（当前状态 14 因教程入口移除记为 `na`，组件仍保留在仓库）。
状态 11 会先静默添加「移动 10 步」再点数值槽，不再依赖示例作品的初始脚本。

M3-A 工作区状态（25–45）按顺序依赖前面的铺垫（积木、注释、缩放级别都留在页面
里），需要整批跑；单独 `--only` 跑 27/31/33 等依赖积木的状态会因工作区为空记
`na`。35 会把视口切成 1000×700 并刷新，跑完 45 后视口保持窄屏（如需回默认视口
请重新整批跑或手动恢复）。缩放 ±50%/200% 用一次 Ctrl+滚轮 ±190px 实现（缩放
级别按 Blockly `scaleSpeed=1.2` 指数折算，±190px ≈ 1.2^±3.8 ≈ ×2）。

M2-C4 扩展状态（46–58）：46 打开扩展库页，47-51 依次依赖（加入音乐 →
下拉/钢琴/监视器），52 重切窄屏并刷新，53-58 在窄屏里重建同样的状态，
同样需要整批跑；单独 `--only` 跑 48-51/55-58 会因音乐扩展未加入记 `na`。

M5-W 声音状态（68–75；M5-3a 期的独立截图脚本已合并为这些状态并删除）：
每个状态按 M5-1 画板状态的双视口方式各出 1560×907 与 1000×700 一张。68 是
声音页默认；69-72 依次为 新拷贝 / 选区+复制后的头部 / 声音卡菜单 / 添加菜单；
73-75 为 录制弹窗 → 试听 → 保存入列。脚本用 Chrome 启动参数
`--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` 的原生假麦克，
录制弹窗按 `data-record-phase="ready"` 判定就绪；真实 MediaRecorder + 真机麦克风
采集、系统权限被拒的真实表现 **真机未验证**（浏览器态的失败分支由 176–178 用
mock 宿主命令注入覆盖）。
「新拷贝」「上传/随机/录制」走 复制条目→apply 覆盖内容 的组合链路，新声音
名称沿用父级 duplicate 命名（「原名2」顺延）。「选择一个声音」复用现有声音库
picker（`add-sound` 事件）；分类 chips 不在本期范围。

100–150 为 M7-Web / P5 / UI-FIX / L10N 合并新增状态：

- 100–107 是应用壳层（新建存储位置、加载画面、导出 Toast/失败、缺失卡、
  重新关联；100/107 已按 N 系列「App 接入 pickDir」后的行为调整断言与截图）。
  105 只在 dev 服务器可复现（打包版有内联模板，不报错）。
- 108–112 是画板新建弹层、位图↔矢量转换确认与白底；默认示例造型是 SVG，画板
  以矢量模式打开，61 会先转位图再验证字体下拉。
- 113–123 是 UI-FIX 项；123 直接打开 `player.html` 并注入最小工程数据块（播放器
  监视器 + 问答条），不依赖构建版模板。
- 124–143 是中英切换；136 用设置菜单热切换并断言 `.scratch-palette` scrollTop
  前后差 ≤2px，不重载工程。
- 144 在 520×760 + 触摸模拟下打开作品库「更多」，断言出现底部 `.project-sheet`
  而不是 PC 下拉。
- 145–150 是 PM 矩阵的浏览器态补验：145 导入 `tests/visual/fixtures/custom-blocks.sb3`
  （含数字/布尔参数与重复循环），146 读 score 监视器 40 证明自定义积木体执行；
  147 断言两个监视器按索引 y=5/35 错开；148 从宿主读回原始 SVG 素材计算 bbox 并与
  rotationCenter 比；149 逐个对话框读 `.dialog-overlay` 背景色（普通 0.3 / alert 0.35）；
  150 在触摸模拟下量按钮高度，按 master `--t-touch-target: 2.5rem`（40px）断言：
  作品库「新建/导入/关于」、对话框按钮、绿旗/停止均为 40px，卡片与角色区「＋」、
  舞台选择器更大，全部达标。
- 已知产品缺口（本脚本不代修）：122 的 1024 断点规则指向 `.editor-nav__label`，
  但当前编辑器模板没有该元素，设置按钮文字在 1024 以下仍显示。

151–171 是 N 系列新增界面（CAP-N）；每组都先 `ensureLocale` / 清库重载，
结束复位 locale、Git 钩子、触摸参数与视口，状态之间不互相污染：

- 151–155（`git`）：用 `setGitInfo` / `setGitStatus` / `setGitLog` /
  `setGitDiffProject` 驱动版本面板四块；152 断言分叉文案与「合并远端改动」；
  153 在面板打开后写 `setMergeStages`（否则按钮因 merging 禁用）并用
  `setMergeResult` 强制冲突返回，断言角色卡片与三选一按钮；154 非仓库时
  「设置 → 作品文件夹…」的标记区；155 英文态。
- 156–159（`host`）：156 在 620×760 断言作品库「打开文件夹」入口不横向溢出，
  再用 `setPickDir` 走通登记并打开目录作品；157 连续导入同一 `ask.sb3`，
  断言去重弹窗且作品数不增；158 `setSaveFileDelay(5000)` 挂起保存框，断言
  「请在弹出的保存窗口中选择位置…」；159 `setSaveFilePath` 断言成功 Toast
  携带保存路径。
- 160–163（`codeview`）：用 `setProjectContent` 给示例角色写入「绿旗 → 移动
  10 步」脚本（代码侧栏只发射事件脚本，独立堆叠块不会出现在代码里），断言
  文件横幅、`from './tesslo-runtime'` import 行、`// @b:` 锚点、脚本正文，并断言
  角色文件里不再出现 `interface TessloRuntime`（运行时契约已独立成模块）；
  161 关闭「行内提示」；162 在 700px 视口断言 `.code-panel--overlay`；163 英文态。
- 164–167（`touch`）：`?touch=on` + CDP 触摸模拟 + 1000×700；164 数字槽弹出
  软键盘；165 拨盘拖到 −90 再点「123」切键盘并断言显示 −90；166 颜色槽的
  3 条自绘滑杆与 10 个常用色块；167 按住积木本体（避开数值槽）拖动后出现
  右上删除区。每组结束清 `tesslo.touch` 并回无查询串地址。
- 168–171（`paint`）：168 矢量矩形切水平渐变，断言四类型按钮、双色块与
  `fill=url(...)`；169 位图油漆桶选径向渐变后采样画布像素；170 宽视口
  `.paint-layer-order--wide` 六个平铺按钮且无「更多」；171 1200px 下
  「更多」菜单仅「最前/最后」两项。

172–175 是设备面板（设置菜单「设备…」入口）的四个状态；每组都先清
`tesslo.link.permission-denied` 偏好（拒绝态会写它，否则污染下一状态）、清库
重载，再用 `setLinkDevices` / `setLinkError` 驱动宿主蓝牙命令：

- 172：扫描到两条外设，断言「发现 2 个设备」、两条设备名、信号强度、每设备一个
  连接按钮与「重新扫描」按钮，并断言打开面板只触发一次 `link_discover`。
- 173：空列表，断言「没有发现设备」+ 引导重扫的提示，且不渲染设备列表。
- 174：`setLinkError('E_NO_AUTH')` 造权限被拒，断言「没有蓝牙权限」+ 系统设置
  指引；关掉再重开面板，断言不再触发扫描（不反复弹授权框）。
- 175：点连接后断言按钮文案变「已连接」且提示带服务数量。

176–178 是录制弹窗的麦克风权限失败态（P2 真机能力收口，页面侧）；每组都先清
`tesslo.mic.permission-denied` 偏好（拒绝态会写它，否则污染下一状态）、清库重载，
再用 `setPermissionError` 驱动宿主 `device_permission_request`：

- 176：`setPermissionError('E_NO_AUTH')` 造系统权限被拒，断言相位是 `denied`、
  提示含「未获得麦克风权限」与「系统设置」指引、有「重试」按钮、宿主只收到一次
  权限申请；并断言**未授权时不调用 getUserMedia**（否则 Chromium 权限态会被钉死）。
  关掉再开弹窗，断言不再触发权限申请（记住拒绝后不自动申请）。
- 177：`setPermissionError('E_IO')` 造宿主通道故障，断言相位是 `error`、提示说明是
  系统权限服务通信问题、有「重试」按钮，且同样不调用 getUserMedia。
- 178：先进拒绝态，再屏蔽页面的 `getUserMedia` 后点「重试」，断言相位是
  `unsupported`、提示说明环境不支持录音。

## mock 宿主

`tests/support/mock-tauri-host.mjs` 导出：

- `MOCK_TAURI_HOST_SOURCE`：注入到每个新文档的 IIFE 源码，设置
  `window.__TAURI_INTERNALS__`。
- `installMockTauriHost(page)`：调用
  `Page.addScriptToEvaluateOnNewDocument` 注册上面的源码。
- `MOCK_TAURI_HOST_COMMANDS`：覆盖的 50 个 command（与
  `apps/ui/src/platform/desktop.ts` 的调用形状一致）。

内存库每次文档加载都是空的，应用首次启动会自己创建一个“示例作品”，所以状态
可重复。页面里另挂 `window.__TESSLO_MOCK__`（`clear/reset/count/projectIds/calls`），
供脚本清库与断言；缩略图固定为 1×1 PNG dataURI，导出走
`project_export_begin/chunk/commit/discard` 内存会话，`lastExport()` 返回
`{fileName, bytes, chunkCount}`，BLE 命令返回固定假设备。

截图/冒烟钩子：`setMissing(id, on)`、`setPickDir(path)`、`setPickDirCancelled()`、
`setExportFailure('begin'|'chunk'|'commit')`、`setSaveFailure()`（下一次
`project_save` 抛 `[E_IO]`，一次有效）、`exportSessions()`、
`setLinkDevices(devices)`（蓝牙扫描结果）、`setLinkError(code)`（让
`link_discover` / `link_connect` 抛 `[CODE]`）、
`setPermissionOutcome(result)` / `setPermissionError(code)`（控制
`device_permission_request` 的返回或错误，一次有效）。

**限制**：mock 只覆盖界面依赖的宿主命令，不代表真机行为；内存数据不落盘、
导出不产生真实文件、BLE/文件选择等系统能力是假的。截图用于布局/样式对照，
涉及真机专有行为的验收仍需鸿蒙 PC 抽查。

## 与 master 基线对照

1. 跑 `node tests/visual/capture.mjs`。
2. 打开 `docs/plans/assets/master-parity/`（master 真机截图，按 1560 宽小图）。
3. 同名/同界面对照：作品库看 `library-*.jpg`，编辑器看 `editor-*.jpg`，
   顶栏/菜单/角色区看对应 `editor-nav-*`、`editor-palette-*` 等。
4. 差异按 `docs/plans/master-parity.md` 附录 A 的编号记录；每期结束更新完成
   状态与矩阵勾销。

注意事项：

- 两边的设备像素比与字体渲染不同，只看布局、间距、层级与颜色，不逐像素比。
- 截图里出现 `已导出：/mock/...` 是 mock 假路径，属预期。
- 高对比状态只在页面根节点临时设置 `data-theme='high-contrast'`，不影响产物。
