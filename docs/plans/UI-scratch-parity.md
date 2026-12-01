# Scratch 3 界面复刻清单

> 原则：交互与页面结构**照 Scratch 3（scratch-gui）复刻**；品牌、配色变量、
> 引擎与渲染自研。参考实现取自 git 历史 `vendor/scratch/scratch-gui`
> （tag `pre-d5-host-delete`）的 `gui.css`、`stage.css`、`stage-header.css`、
> `sprite-selector.css`、`sprite-info.css`、`units.css`、`colors.css`。
> 视觉基线是已审核的高保真原型 `docs/prototypes/scratch3/`
> （`source.html` / `screens/`）：实际页面以它为准，不另起一套。
> 官方图标/素材一律从 tag 取，不手画。

## 布局基线（对齐 scratch-gui 与原型）

| 区域       | Scratch 3 / 原型                                                                                 | Tesslo 现状                                                                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 顶部菜单栏 | 3rem 紫色；左 `logo / 文件 / 编辑 / 教程`，中项目名 + 保存状态，右 `设备 / 历史 / 播放 / 作品库` | ✅ 与原型一致（2026-12-01 “教程”入栏、“设备”归右组）。文件：保存 / 导出 .sb3 / 导出 HTML / 作品库；编辑：撤销 / 重做                                                                                                          |
| 主区域     | 左积木区 + 右舞台列（480px）                                                                     | ✅ flex 两列，右列 31rem，舞台 480×360                                                                                                                                                                                        |
| 积木区     | 代码/造型/声音 tab + 分类栏 + 250px 调色板 + 工作区                                              | ✅ 三 tab，tab/绿旗/全屏/加速使用官方图标                                                                                                                                                                                     |
| 分类栏     | 彩色分类圆点 + 中文名竖排，点击跳转分类                                                          | ✅ 与原型一致                                                                                                                                                                                                                 |
| 调色板     | 250px 单列，所有分类堆叠，Scratch 积木形状                                                       | ✅ Rust 布局 → wasm → SVG：顶部凹槽 / 底部凸起 / 帽子圆顶 / C 形头底与左竖梁。C 形随最宽子块拉伸，与原型一致。“重复执行”是**无底栏的开放 C 形**（竖梁到最后一层子块圆角收尾、底部不可接块），repeat / if / until 仍有全宽底栏 |
| 舞台       | 480×360、圆角、绿旗/停止、小舞台切换/加速/全屏                                                   | ✅ 全屏（Esc 退出）；变量监视器叠在舞台上；询问覆盖层；说话气泡覆盖层                                                                                                                                                         |
| 角色面板   | 舞台下方：角色信息 + 角色卡片 + 添加按钮                                                         | ✅ 角色信息（名字/x/y/显示/大小/方向/旋转方式/造型）；头部 `＋ / 造型 / 画`（＋ 直接打开角色库，与原型一致）；右下角浮动 ＋ 2×2（素材库/绘制/上传/随机）                                                                      |
| 角色卡片   | 5 个/行，缩略图 + 名称，选中蓝框                                                                 | ✅ 缩略图取首个造型；右键/长按复制、删除角色                                                                                                                                                                                  |
| 教程       | 教程库弹层 + 工作区左下的步骤卡（Cards）                                                         | ✅ 2026-12-01：`TutorialsLibrary.vue` / `TutorialCards.vue`，移植官方 `cards.jsx` / `card.css` 与官方图标；收录 8 个入门教程，步骤图与文案均为官方 zh_CN；Esc 先关卡、再关库                                                  |

![真机：编辑器布局](assets/ui-scratch-editor-device-2026-12-01.jpg)

## 教程（Tutorials）

- **教程库**：紫色头部（官方 `icon--tutorials.svg` + “教程” + 关闭）、官方缩略图
  卡片网格。收录（按官方 `decks/index.jsx` 顺序）：添加一个角色、添加一个背景、
  使用方向键、变大变小、滑来滑去、让字母旋转、隐藏和出现、角色动画。只收
  Tesslo 已支持功能的教程；需要视频侦测/文字朗读/录音的暂不收。
- **步骤卡**：贴工作区左下（官方初始位置 x=292、贴调色板底部，舞台保持可见）；
  头部 = “教程”按钮 + 步骤圆点 + 收起/关闭；主体 = 官方 zh_CN 步骤图 + 简中
  文案（取自 `scratch-l10n` 的 `zh-cn.json`，未自编）；底部 = 上一张/下一张。
  “教程”按钮按官方 `onShowAll` 打开教程库并关闭步骤卡。官方首步视频离线不可用，
  按官方 `showVideos=false` 回退为缩略图。未实现拖拽。
- 数据：`apps/ui/src/editor/tutorials/decks.ts`；素材：`apps/ui/public/tutorials/`。

![浏览器：教程库](assets/ui-scratch-tutorials-2026-12-01.png)
![真机：教程库](assets/ui-scratch-tutorials-device-2026-12-01.jpg)
![真机：步骤卡](assets/ui-scratch-cards-device-2026-12-01.jpg)

## 作品库（我的作品 / 作品详情，2026-12-01 完成）

按已审核原型复刻了两页（`docs/prototypes/scratch3/source.html` 357–460 行），
样式移植到 `apps/ui/src/library/library.css`（尺寸/间距/圆角/颜色照原型值，
颜色与圆角换用 tokens.css 同值令牌）：

- **我的作品**（`LibraryView.vue`）：`site-nav`（TESSLO / 探索 / 创建 / 关于 /
  登录 / 加入 Tesslo）+ 居中限宽标题与工具行（搜索、最近更新/名称排序、
  导入 .sb3/.tess、蓝色"新建作品"）+ **3 列卡片网格**：封面（保存与自动保存
  都会生成 160×120 舞台缩略图写进 `tesslo.json`，列表经 `project_list` 的
  `thumbnail` 带回；无缩略图时铺中性底色，不自造插画）、标题、
  `YYYY-MM-DD 更新 · N 个角色`（角色数由宿主
  `project_list` 从 `project.json` 的 targets 去舞台计算，字段可选，
  旧数据缺省时只显示日期）；末尾"新建作品 / 从空白项目开始"虚线卡（＋）。
  点卡片进入作品详情页。
- **作品详情**（`ProjectPage.vue`）：左列 4:3 播放框（复用 `Player` + 渲染器，
  左上绿旗、右下 ⛶ 打开整屏播放器，退出后回到详情页）、标题、作者行
  `作者 Tesslo · N 天前`、`说明 / 注释 / 改编` tab（说明 = 操作说明
  （`tesslo.json` 的 `instructions`，缺省显示空态）+ 关于）；右列操作行
  `▼喜欢 N` / `☆收藏 N` / 蓝色"编辑"、统计框（浏览/喜欢/收藏/改编）、
  改编树、评论框。
- **数据只说真话**：收藏 = 现有 favorite（计数 0/1）；喜欢 = 本地开关存
  `tesslo.json`（`liked`）；浏览 = 本地计数（`views`，进详情页 +1，从整屏
  播放器返回会再记一次）；改编 = `project_duplicate` 登记的链接（父作品记
  `remix_count`、副本记 `remix_of`，改编树据此绘制）。宿主新增
  `project_set_liked` / `project_record_view` 命令与
  `DesktopProjectHost.setLiked / recordView / meta` 适配。
- **云端模块按原型渲染但置灰禁用**（`disabled` + `aria-disabled` +
  title "需要云服务"）：顶栏"探索 / 登录 / 加入 Tesslo"、详情页评论列表与
  评论输入（空态"暂无评论"，计数 0）。"关于"打开本弹层（应用简介 +
  宿主名/版本/壳协议 + Powered by Scratch 归属）。不渲染任何假数据。
- **与原型的刻意偏差**：
    1. 卡片封面右上角小爱心（★/☆ 文字字形）＝收藏切换，原型没有但需保留
       现有收藏能力；
    2. 工具行"只看收藏"小切换（保留现有过滤能力）；
    3. 卡片右键/长按菜单（沿用编辑器角色卡菜单样式：复制作品 = 改编链接，
       删除作品两步确认），原型卡片无菜单；
    4. 详情页右列第三个按钮是"编辑"（进编辑器），原型位置是"改编"按钮——
       本地改编走卡片"复制作品"，编辑才是本地高频动作；
    5. 原型的"雪地小猫/机器人散步"等插画卡不出现：无缩略图作品只铺
       `#f2f5fa` 中性底色。

![真机：我的作品网格](assets/ui-library-projects-device-2026-12-01.jpg)
![真机：自动保存后的封面缩略图](assets/ui-library-projects-thumb-device-2026-12-01.jpg)
![真机：作品详情（绿旗运行、喜欢/收藏已点亮）](assets/ui-library-project-device-2026-12-01.jpg)
![真机：卡片右键菜单](assets/ui-library-card-menu-device-2026-12-01.jpg)
![真机：关于弹层](assets/ui-library-about-device-2026-12-01.jpg)

## 造型编辑器（内嵌画板，2026-12-01 完成）

造型页从"棋盘预览 + 打开画板弹窗"升级为**内嵌画板**，布局照原型
`scratch3/source.html` 造型页（列表 + 竖直工具条 + 浅蓝灰画布区 + 棋盘格
画布 + 画布下方"颜色 ● 粗细 ———"）。实现拆在
`apps/ui/src/editor/paint/`（`PaintEditor.vue` + `paint-engine.ts` 状态机），
弹窗实现与样式已删除。

- **工具条**：官方 scratch-paint 图标（tag `pre-d5-host-delete`），顺序照原型：
  选择、画笔、直线、矩形、椭圆、文字、橡皮、填充。与原型对齐的**刻意偏差**
  只有一处：原型没画橡皮，Scratch 位图模式有且旧实现已有，放在画笔之后；
  另按 Scratch 位图模式补了吸管（官方 eye-dropper 图标）。撤销/重做（官方
  图标）加"清空"放在画布区右上角（Scratch 的位置），原型未画。
- **画笔/橡皮/填充/矩形/椭圆**：行为与旧弹窗一致，Rust `tesslo_paint` 执行、
  实时回显；直线补了拖拽预览（拖动时覆盖层画线、松手 Rust 落笔）；矩形/
  椭圆同样改为拖拽预览、松手落笔。
- **文本**：点击画布出现输入框，回车/失焦提交。Rust 侧没有字体栅格化能力，
  提交时用 Canvas 2D `fillText`（Helvetica/系统无衬线，18px，当前颜色）画到
  位图后经 `paintLoad` 写回（注释已说明分工）。
- **吸管**：点击读取像素（新增 wasm `tesslo_paint_pixel`）设为当前颜色，自动
  切回上一个工具。
- **选择**：拖出虚线选区；选区内拖动整体平移（Rust 新增 `move_region`：
  复制像素 → 清除原位 → 覆盖贴到新位置，增量执行、拖拽开始只记一次撤销
  快照）；`Delete`/`Backspace` 清除选区（`erase_region`）；点击外部或 `Esc`
  取消。不做复制/粘贴/缩放（与旧弹窗同级的后续项）。
- **撤销/重做**：撤销走 Rust 快照（上限 12 步），重做在 TS 侧维护（撤销前
  压像素快照，新笔触作废）；画布聚焦时 `Ctrl/Cmd+Z`（+Shift）归画板，
  不与积木撤销互相抢。
- **保存链路**：笔迹落定约 0.9s 后自动应用到当前造型——编辑已有 PNG 造型时
  覆盖同一素材并刷新 `AssetCache`；SVG 造型进画板先 `rasterizeSvg` 栅格化，
  保存为**新 PNG 造型**并自动选中；应用走 `commit` → 现有自动保存。
- **入口**：列表 ＋ 打开造型/背景库；角色面板头部"画"与浮动 ＋ 菜单"绘制"
  改为切到造型 tab 并激活画笔（"绘制"仍先新建空白角色）。

![真机：造型 tab 内嵌画板（SVG 造型栅格化回填）](assets/ui-paint-costume-tab-2026-12-01.jpg)
![真机：画笔拖线自动保存为新造型，舞台同步显示](assets/ui-paint-brush-save-stage-2026-12-01.jpg)

## 声音编辑器（2026-12-01 完成）

声音 tab 从"试听页"改为与原型一致的 Scratch 3 声音编辑器，核心变化是
**快/慢/响/轻/淡入/淡出/反向/机器人从试听参数改为破坏性编辑**（官方
行为：改写采样并重编码 WAV，可撤销；播放只是预览）。

- **布局照原型**（`docs/prototypes/scratch3/source.html` 声音页 + 截图
  `screens/editor-sound.png`）：左列"声音"头 + ＋（打开声音库）、列表条目
  图标/名称/时长 `m:ss`（官方 `computeChunkedRMS` 同款波形时长）、底部
  "N 个声音"；工具条分组 `播放 重放 | 复制 粘贴 | 快 慢 响 轻 | 淡入 淡出
  反向 机器人`，右端撤销/重做沿用画板的官方 undo/redo 图标；名称行左名
  右 `0:00 / 0:00`；蓝色 RMS 柱状波形 + 橙色播放头；底部 `▶ 音量 ———`。
- **编辑模型**：声音解码为 f32 交错采样（`.wav` 走 Rust 解码，`.mp3` 等走
  WebAudio `decodeAudioData`），选区/剪贴板/撤销栈在 TS，DSP 在 Rust：
  `audio-engine` 新增 `encode_wav`（16-bit PCM 单/双声道）与
  `reverse / fade_in / fade_out / louder / softer / faster / slower / robot`
  八个效果（按官方 `audio-effects.js` 与 `effects/{volume,fade,robot}-effect.js`
  移植，faster/slower 用官方 `2^(4/12)` 速率与线性插值重采样，机器人是
  50 Hz 环形调制器 + 高通 + 压缩器节点图的采样域移植），经 `audio-wasm`
  新 ABI `tesslo_sound_effect / tesslo_sound_encode_wav` 暴露。编辑后重编码
  为 WAV，按内容 MD5 生成新 `md5ext` 写盘（官方 `encodeAndAddSoundToVM`
  语义），更新条目 `md5ext / rate / sampleCount`（名称不变）后走现有自动保存。
- **波形交互**：点击设播放头、拖拽选区高亮、`播放` 从播放头/选区起点播且
  播放头随进度移动、`重放` 从头播；`复制`（选区或整段）→ 会话剪贴板，
  `粘贴` 在播放头插入 / 有选区替换，`Delete`/`Backspace` 删除选区，`Esc`
  取消选区；声音 tab 内 `Ctrl/Cmd+Z`（±Shift）与 `Ctrl/Cmd+C/V` 归声音编辑器，
  不与积木撤销互抢；撤销/重做快照栈上限 12（与画板一致）。
- **与官方的刻意偏差**：官方效果后自动播放并保留换算后的选区，这里保留
  换算选区但不自动播放（避免误触发声）；官方无选区粘贴到末尾，这里按原型
  交互粘贴到播放头（缺播放头时仍贴末尾）；机器人压缩器的电平检测为逐样本
  （官方按 256 样本块），边界行为一致。

![浏览器：声音编辑器布局（列表/工具条/波形/音量）](assets/ui-sound-editor-browser-2026-12-01.jpg)
![浏览器：拖拽选区高亮](assets/ui-sound-selection-browser-2026-12-01.jpg)
![真机：反向生效（Meow 前轻后响镜像），撤销按钮可用](assets/ui-sound-reverse-device-2026-12-01.jpg)
![真机：强杀重启后重开，波形仍是反向结果（自动保存持久化）](assets/ui-sound-persist-device-2026-12-01.jpg)

## 未完成（按优先级）

1. **积木拖拽手感**：浏览器 CDP 可拖动整段脚本并吸附/插入；真机 `uitest drag`
   在 ArkWeb 上 pointermove 坐标异常，需真机鼠标/触摸手工复验（画板笔迹
   `uitest uiInput drag` 已验证可用，见造型编辑器一节）。
2. **声音编辑器**：✅ 完成（见"声音编辑器"一节）——快/慢/响/轻/淡入/淡出/
   反向/机器人已是破坏性编辑并持久化；后续可选：静音/回声效果（官方有
   `mute`/`echo`，原型工具条未画）、Shift+Delete 反选删除。
3. **云存储**：探索 / 登录 / 加入 Tesslo / 评论仍是云端能力，页面上按原型
   渲染但置灰禁用（见"作品库"一节）；本地"我的作品 / 作品详情"两页已完成。
4. **克隆体数量覆盖层**：Scratch 默认没有，可选。
5. **无障碍/键盘**：✅ Ctrl/Cmd+Z、Shift+Ctrl/Cmd+Z、Ctrl/Cmd+S、Esc 分层关闭
   （菜单/弹层/步骤卡/教程库，真机验证）；焦点顺序仍需逐页复核。
6. **响应式**：>1200 完整两栏；900–1200 两栏 + 缩小舞台/调色板；<900 纵向堆叠。
   真机窗口（约 1000px 宽）落在中档，舞台默认小尺寸，小/大舞台切换视觉相同。

## 本轮修复的真机问题（2026-12-01）

- **询问并等待提交**（真机复验：问题 → 注入“小明” → 气泡显示“小明”）：
    - 空回答 `tesslo_alloc(0)` 返回空指针被当作失败 → 空串也唤醒线程
      （`packages/runtime/src/wasm/session.ts`）。
    - `looks_sayforsecs` / `looks_thinkforsecs` 官方输入名是 `TEXT`，引擎只读
      `MESSAGE` 导致气泡显示 0 → 编译器优先 `TEXT`、回退 `MESSAGE`。
    - 编辑器气泡覆盖画布缺定位规则被裁掉 → `.scratch-stage .stage-panel__overlay`。
- **兼容性**：编辑器产出侧（调色板 / `packages/blocks` 布局 / 槽位标签）改为官方
  `TEXT`，导出 `.sb3` 在官方 Scratch 里“说 … 秒”不再丢文本；布局与编译器对旧
  工程的 `MESSAGE` 回退。
- **菜单项点不到**：全局 `pointerdown` 先把 `v-if` 弹层卸载 → 菜单内部按下不关，
  菜单项各自显式关闭；顺带修好“再点触发按钮无法关闭”。
- **真机事实**：渲染后端为 **webgl**（模拟器只能 canvas2d）；文本注入
  `uitest uiInput inputText <x> <y> <text>` + `keyEvent 2054`（Enter）；Esc 用
  `keyEvent 2070`。
- **“重复执行”形状**：`control_forever` 改为 `Shape::COpen`，不再产出全宽底栏和
  尾部连接点（Scratch 里 forever 没有 `nextStatement`）；显示列表新增元素种类
  `c-open-foot`（ABI kind 5，已重建 wasm）。此前所有 C 形块都带底栏，右侧那段
  “重复执行”的底栏伸到块右边，看起来像 C 形画错。
- **新建作品模板**：示例 `project.json` 两段脚本改为并排（`hat` 0,0；`hatSound`
  300,0，对齐原型）。此前第二段在 y=200 紧贴第一段，第一段加一块积木就压进
  “重复执行”的嘴里。只影响新建作品与全新播种，设备上已有的作品坐标不变。

![浏览器：重复执行无底栏，两段脚本并排](assets/ui-scratch-forever-2026-12-01.png)
![真机：同上](assets/ui-scratch-forever-device-2026-12-01.jpg)

![真机：询问回答后气泡](assets/ui-scratch-ask-answer-device-2026-12-01.jpg)

## 验证

- 浏览器 1568×1045：无头 Chrome 截图对照原型
- **真机** HAD-W32（3120×2080）：HAP 安装启动，菜单栏/双栏/舞台/角色面板/教程库/
  步骤卡/询问提交均已验证（用户要求以真机为准，不再用模拟器验收）
- **造型编辑器**（2026-12-01）：浏览器 CDP 全流程（画笔/直线/矩形/椭圆/填充/
  吸管/文本“你好”/选区拖移/Delete/撤销两步重做一步/自动保存后舞台显示）+
  真机链路（画笔拖线 → 自动保存为造型 造型32 → 舞台显示，见上节截图）
- **声音编辑器**（2026-12-01）：浏览器 CDP 18 项断言全过（波形渲染/拖选高亮/
  复制→播放头→粘贴时长增加/Delete 删选区/反向波形镜像/机器人·快·慢·响·轻·
  淡入·淡出各点一次波形变化/撤销两步重做一步/播放头与时间随播放移动）；
  Rust 侧 `encode_wav` round-trip 与八效果单测、`tests/runtime-wasm.test.ts`
  "反向→编码→再解码首样本等于原末样本"、`tests/sound-engine.test.ts` 选区/
  剪贴板/撤销栈/md5 单测；真机链路（新建作品 → 声音 tab 反向 → 自动保存
  （`project.json` 条目换新 md5ext WAV、`sampleCount`/`rate` 更新）→ 强杀
  重启 → 重开仍是反向结果，见上节截图；验证作品测完已删，用户原有作品未动）
