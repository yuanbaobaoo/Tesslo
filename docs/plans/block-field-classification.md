# 字段分类：按 (opcode, field) 判定外观类别

本文件记录阶段 3A-批次 1c 的字段分类口径：**字段的外观类别按 (opcode, field)
判定**，不再按字段名白名单；下拉箭头复用上游 zelos 的 SVG 资源；下拉打开态
补高亮；命名色归一化成 `#rrggbb`。

实现落点：

- `core/src/engine/blocks/field_class.rs`：分类表与判定函数（新增）；
- `core/src/engine/blocks/layout.rs`：按分类给槽位定类别与宽度；
- `core/src/engine/blocks/field_options.rs`：删掉字段名白名单（只留静态选项）；
- `core/src/engine/primitives/color.rs`：命名色 → `#rrggbb`（新增）；
- `apps/ui/src/editor/block-slot.ts` / `block-shape.ts` / `block-color.ts`：外观与箭头；
- `apps/ui/src/editor/BlockCanvas.vue` / `BlockPreview.vue` / `EditorView.vue`：渲染与打开态。

## 1. 为什么必须带 opcode

上游同一个字段名在不同块上的字段类型并不相同，只有 (opcode, field) 才能
定出唯一外观：

| 字段       | 块                                       | 上游类型                                 | 外观          |
| ---------- | ---------------------------------------- | ---------------------------------------- | ------------- |
| `BACKDROP` | `event_whenbackdropswitchesto`（帽子块） | `field_dropdown`                         | 字段型下拉    |
| `BACKDROP` | `looks_switchbackdropto`                 | `input_value` + `looks_backdrops` 影子块 | 菜单型        |
| `VARIABLE` | `data_variable`                          | `field_variable_getter`                  | 纯文字 getter |
| `VARIABLE` | `data_setvariableto`                     | `field_variable`                         | 字段型下拉    |

因此本仓按字段名维护的 28 项白名单（`DROPDOWN_FIELDS`）整体删除，改由
`field_class.rs` 的分类表逐条登记；表外字段一律按字面量处理。

## 2. 判据来源

全部取自上游（master 分支）：

- `packages/engine/scratch/scratch-blocks/src/blocks/*.ts`：各块 `args0` 里的
  字段类型（`field_dropdown` / `field_variable` / `field_variable_getter` /
  `field_label_serializable` / `field_note` / `field_input` / `input_value`）；
- `packages/engine/scratch/scratch-gui/src/lib/blocks.js`：菜单影子块
  （`jsonForMenuBlock` / `jsonForHatBlockMenu` / `jsonForSensingMenus`）；
- `packages/engine/scratch/scratch-blocks/src/blocks/*.ts` 里 `Blockly.Blocks.*`
  为空壳的块（菜单影子块）由 scratch-gui 补 `init`。

上游判据「承载该字段的块本身是不是影子块」在本仓要换算：上游菜单是**独立
的影子积木**，本仓菜单是**输入槽里的影子子块**（`layout.rs` 里子块
`shadow || opcode.ends_with("_menu")` → 菜单型），字段则在 `block.fields` 里。
所以本仓的判定是：字段落在影子子块上 → 菜单型；落在普通块的 `fields` 上 →
按分类表取下拉 / getter / 字面量。

## 3. 外观类别（inputKind 取值，6 种）

| inputKind  | 含义                                                                       | 底色                      | 描边              | 文字     | 箭头 |
| ---------- | -------------------------------------------------------------------------- | ------------------------- | ----------------- | -------- | ---- |
| `literal`  | 数字 / 文本字面量输入                                                      | 白（`--t-block-slot-bg`） | tertiary          | 深灰     | 无   |
| `colour`   | 颜色槽（inputType 9）                                                      | 槽值归一化后的 `#rrggbb`  | **白**（`#fff`）  | 无       | 无   |
| `menu`     | 菜单型（上游菜单影子块）                                                   | 分类 secondary            | **父块** tertiary | 白       | 白 ▾ |
| `dropdown` | 字段型下拉（上游 `field_dropdown` / `field_variable` 落在普通块上）        | 块主色                    | tertiary          | 白       | 白 ▾ |
| `getter`   | 纯文字 getter（上游 `field_variable_getter` / `field_label_serializable`） | 无                        | 无                | 块文字色 | 无   |
| `reporter` | 槽里接的报告器子块                                                         | 块主色                    | tertiary          | 块文字色 | 无   |

`inputKind` 的协议不变（复用显示列表已有的字符串字段，新增 `colour` /
`getter` 两个取值）。

## 4. 分类表

### 4.1 字段型下拉（dropdown）

| opcode                                                  | field                 | 上游字段类型                   | 依据                                          |
| ------------------------------------------------------- | --------------------- | ------------------------------ | --------------------------------------------- |
| `event_whenkeypressed`                                  | `KEY_OPTION`          | `field_dropdown`               | event.ts:231                                  |
| `event_whenbackdropswitchesto`                          | `BACKDROP`            | `field_dropdown`（帽子块菜单） | scratch-gui `blocks.js` `jsonForHatBlockMenu` |
| `event_whengreaterthan`                                 | `WHENGREATERTHANMENU` | `field_dropdown`               | event.ts:146                                  |
| `event_whenbroadcastreceived`                           | `BROADCAST_OPTION`    | `field_variable`               | event.ts:119                                  |
| `event_broadcastreceived`                               | `BROADCAST_OPTION`    | 同上（旧工程别名）             | —                                             |
| `motion_setrotationstyle`                               | `STYLE`               | `field_dropdown`               | motion.ts:321                                 |
| `looks_changeeffectby`                                  | `EFFECT`              | `field_dropdown`               | looks.ts:148                                  |
| `looks_seteffectto`                                     | `EFFECT`              | `field_dropdown`               | looks.ts:179                                  |
| `looks_gotofrontback`                                   | `FRONT_BACK`          | `field_dropdown`               | looks.ts:375                                  |
| `looks_goforwardbackwardlayers`                         | `FORWARD_BACKWARD`    | `field_dropdown`               | looks.ts:397                                  |
| `looks_backdropnumbername`                              | `NUMBER_NAME`         | `field_dropdown`               | looks.ts:423                                  |
| `looks_costumenumbername`                               | `NUMBER_NAME`         | `field_dropdown`               | looks.ts:445                                  |
| `sound_changeeffectby`                                  | `EFFECT`              | `field_dropdown`               | sound.ts:109                                  |
| `sound_seteffectto`                                     | `EFFECT`              | `field_dropdown`               | sound.ts:83                                   |
| `control_stop`                                          | `STOP_OPTION`         | `FieldDropdown` 实例           | control.ts:157                                |
| `control_for_each`                                      | `VARIABLE`            | `field_variable`               | control.ts:321                                |
| `sensing_setdragmode`                                   | `DRAG_MODE`           | `field_dropdown`               | sensing.ts:262                                |
| `sensing_current`                                       | `CURRENTMENU`         | `field_dropdown`               | sensing.ts:344                                |
| `sensing_of`                                            | `PROPERTY`            | `field_dropdown`               | scratch-gui `blocks.js` `jsonForSensingMenus` |
| `operator_mathop`                                       | `OPERATOR`            | `field_dropdown`               | operators.ts:397                              |
| `data_setvariableto`                                    | `VARIABLE`            | `field_variable`               | data.ts:55                                    |
| `data_changevariableby`                                 | `VARIABLE`            | `field_variable`               | data.ts:79                                    |
| `data_showvariable`                                     | `VARIABLE`            | `field_variable`               | data.ts:103                                   |
| `data_hidevariable`                                     | `VARIABLE`            | `field_variable`               | data.ts:125                                   |
| `data_addtolist`                                        | `LIST`                | `field_variable`               | data.ts:222                                   |
| `data_deleteoflist`                                     | `LIST`                | `field_variable`               | data.ts:246                                   |
| `data_deletealloflist`                                  | `LIST`                | `field_variable`               | data.ts:266                                   |
| `data_insertatlist`                                     | `LIST`                | `field_variable`               | data.ts:294                                   |
| `data_replaceitemoflist`                                | `LIST`                | `field_variable`               | data.ts:318                                   |
| `data_itemoflist`                                       | `LIST`                | `field_variable`               | data.ts:346                                   |
| `data_itemnumoflist`                                    | `LIST`                | `field_variable`               | data.ts:372                                   |
| `data_lengthoflist`                                     | `LIST`                | `field_variable`               | data.ts:394                                   |
| `data_listcontainsitem`                                 | `LIST`                | `field_variable`               | data.ts:414                                   |
| `data_showlist`                                         | `LIST`                | `field_variable`               | data.ts:438                                   |
| `data_hidelist`                                         | `LIST`                | `field_variable`               | data.ts:458                                   |
| `pen_setPenColorParamTo`                                | `COLOR_PARAM`         | `field_dropdown`               | scratch3_pen 扩展                             |
| `pen_changePenColorParamBy`                             | `COLOR_PARAM`         | `field_dropdown`               | scratch3_pen 扩展                             |
| `music_playDrumForBeats` / `music_midiPlayDrumForBeats` | `DRUM`                | `field_dropdown`               | scratch3_music 扩展                           |
| `music_setInstrument` / `music_midiSetInstrument`       | `INSTRUMENT`          | `field_dropdown`               | scratch3_music 扩展                           |

### 4.2 菜单型（menu）

| opcode                                       | field                | 上游字段类型                                          | 依据                        |
| -------------------------------------------- | -------------------- | ----------------------------------------------------- | --------------------------- |
| `sensing_of`                                 | `OBJECT`             | `input_value` + `sensing_of_object_menu` 影子块       | scratch-gui `blocks.js`:191 |
| `sensing_keypressed`                         | `KEY_OPTION`         | `input_value` + `sensing_keyoptions` 影子块           | sensing.ts:146 / :164       |
| `looks_switchcostumeto`                      | `COSTUME`            | `input_value` + `looks_costume` 影子块                | looks.ts:322                |
| `looks_switchbackdropto`                     | `BACKDROP`           | `input_value` + `looks_backdrops` 影子块              | looks.ts:352                |
| `motion_goto`                                | `TO`                 | `input_value` + `motion_goto_menu` 影子块             | motion.ts:166               |
| `motion_glideto`                             | `TO`                 | `input_value` + `motion_glideto_menu` 影子块          | motion.ts:219               |
| `motion_pointtowards`                        | `TOWARDS`            | `input_value` + `motion_pointtowards_menu` 影子块     | motion.ts:121               |
| `sensing_touchingobject`                     | `TOUCHINGOBJECTMENU` | `input_value` + `sensing_touchingobjectmenu` 影子块   | sensing.ts:30               |
| `sensing_distanceto`                         | `DISTANCETOMENU`     | `input_value` + `sensing_distancetomenu` 影子块       | sensing.ts:93               |
| `control_create_clone_of`                    | `CLONE_OPTION`       | `input_value` + `control_create_clone_of_menu` 影子块 | control.ts:369              |
| `sound_play` / `sound_playuntildone`         | `SOUND_MENU`         | `input_value` + `sound_sounds_menu` 影子块            | sound.ts:35 / :53           |
| `event_broadcast` / `event_broadcastandwait` | `BROADCAST_INPUT`    | `input_value` + `event_broadcast_menu` 影子块         | event.ts:194 / :212         |

### 4.3 纯文字 getter（getter）

| opcode                            | field      | 上游字段类型               | 依据               |
| --------------------------------- | ---------- | -------------------------- | ------------------ |
| `data_variable`                   | `VARIABLE` | `field_variable_getter`    | data.ts:36         |
| `data_listcontents`               | `LIST`     | `field_variable_getter`    | data.ts:147        |
| `argument_reporter_string_number` | `VALUE`    | `field_label_serializable` | procedures.ts:1276 |
| `argument_reporter_boolean`       | `VALUE`    | `field_label_serializable` | procedures.ts:1258 |

### 4.4 移出下拉白名单的字段

| 字段                | 上游                                                | 本仓落点          |
| ------------------- | --------------------------------------------------- | ----------------- |
| `NOTE`              | `field_note`（`FieldTextInput` 派生，文本输入外观） | 字面量 / 文本输入 |
| `LETTER`            | `input_value`（数值输入槽）                         | 字面量            |
| `VARIABLE` / `LIST` | 逐 opcode 分：getter 与 dropdown 两种               | 见 4.1 / 4.3      |

## 5. 几何口径

上游 zelos（blockly 12.5.1）常量与真机实测的合口径（内在单位，屏幕 = 内在 × 0.675）：

| 量                       | 值                     | 依据                                                           |
| ------------------------ | ---------------------- | -------------------------------------------------------------- |
| 字段边框矩形左右内边距   | 8                      | zelos `FIELD_BORDER_RECT_X_PADDING`                            |
| 下拉箭头图片边长         | 12                     | zelos `FIELD_DROPDOWN_SVG_ARROW_SIZE`                          |
| 箭头与文字的间距         | 8                      | zelos `FIELD_DROPDOWN_SVG_ARROW_PADDING`                       |
| 箭头占位合计             | 20                     | 12 + 8                                                         |
| 字段型下拉总宽           | `文字 + 36`            | zelos `textWidth + arrowWidth + xPadding×2`                    |
| 菜单影子块自身左右内边距 | 合计 ≈25（每侧 ≈12.5） | 真机实测（「随机位置」外框 109.16，文字 advance 64 → 字段 84） |
| 菜单胶囊总宽             | `文字 + 45`            | 字段宽（文字 + 20）+ 影子块内边距 25                           |
| 纯文字 getter 宽         | `文字`                 | 无底色无内边距                                                 |

箭头定位：字段型下拉右边距 8（边框矩形内边距），菜单影子块右边距 12.5
（影子块自身内边距）；箭头图片垂直居中（`高度/2 - 6`）。

## 6. 箭头资源

复用上游 zelos 的 SVG，不新画：

- 默认：`apps/ui/public/icons/dropdown-arrow.svg`（与上游
  `FIELD_DROPDOWN_SVG_ARROW_DATAURI` 的 base64 内容同源：12.71×8.79 viewBox、
  白三角 + 0.1 不透明度的 `#231f20` 影）；
- 高对比：`apps/ui/public/icons/high-contrast/dropdown-arrow.svg`（黑色变体，
  与上游 `color-mode/high-contrast/blocks-media/dropdown-arrow.svg` 一致；上游
  master 的做法是对默认图 `filter: invert(1)`，效果等价）。

原先自绘的 `<polygon>`（`slotArrowPoints`，9×5.5 内在的白色三角）已删除。

## 7. 打开态

正式版实测：菜单影子块打开时底色由 secondary 变 tertiary（父块仍 primary）；
字段型下拉打开时边框矩形底色由块主色变 tertiary（quaternary 在默认盘与
tertiary 同值），关闭后恢复。

实现：`EditorView.vue` 把正打开的槽（块 ID + 输入名）经 `openField` 传给
`BlockCanvas.vue`，`block-slot.ts` 的 `slotFillStyle(element, open)` 在打开态
返回 tertiary 令牌（`blockTertiaryFillStyle`）。

与上游的对应：菜单影子块走 `setStyle(style + '_selected')`（master 的
`renderer/constants.ts` 为每个块样式派生 `${key}_selected`，四色都是
`colourQuaternary ?? colourTertiary`），字段型下拉走 master
`scratch_field_dropdown.ts` 的 `showEditor_`（边框矩形填
`colourQuaternary ?? colourTertiary`）。

键盘口径：正式版实测 **Esc 不关闭下拉**（点工作区空白才关），
`FieldDropdown.vue` 按此去掉 Esc 关闭分支。

## 8. 颜色归一化（命名色 → `#rrggbb`）

工程里的颜色值可能是命名色（典型如 `red`）。原先两侧都只认十六进制，
命名色会落到「解析失败」的兜底分支（core 侧静默取黑）。本轮两侧同表归一化：

- 引擎：`core/src/engine/primitives/color.rs`（`parse_color` / `parse_color_rgb`），
  `sensing.rs` 的 `touching_color` / `color_is_touching_color` 与 `pen.rs` 的
  `set_pen_color_to_color` 都改走它；
- 界面：`apps/ui/src/editor/block-color.ts` 的 `namedColourHex` 与
  `field-model.ts` 的 `parseHex`（颜色槽的填充色取值也走它），
  `EditorView.vue` 写回颜色前先归一化。

命名色表（CSS 基础色 16 项 + `orange`，`grey` 是 `gray` 的别名）：

| 名              | hex       | 名        | hex       | 名       | hex       |
| --------------- | --------- | --------- | --------- | -------- | --------- |
| `black`         | `#000000` | `maroon`  | `#800000` | `olive`  | `#808000` |
| `silver`        | `#c0c0c0` | `red`     | `#ff0000` | `yellow` | `#ffff00` |
| `gray` / `grey` | `#808080` | `purple`  | `#800080` | `navy`   | `#000080` |
| `white`         | `#ffffff` | `fuchsia` | `#ff00ff` | `blue`   | `#0000ff` |
| `green`         | `#008000` | `lime`    | `#00ff00` | `teal`   | `#008080` |
|                 |           |           |           | `aqua`   | `#00ffff` |

附带：`#rgb` 三位简写按 CSS 规则展开成六位（两侧同步，core 原先只认六位）。

## 9. 本轮未做（需设备验证 / 后续批次）

| 项               | 现状                | 说明                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 颜色槽形状与宽度 | 已改（3A-1 子批 d） | 正式版 v1.1.2 模拟器无损 PNG 亚像素实测：纯色内接框 38.95–38.97 × 30.99–31.08 内在、白环外框 40.80–40.98 × 33.1 内在、白环宽 1.16–1.39 设备 px（0.92–1.08 内在）、形状为胶囊（r = 高/2）；仓内 `COLOR_SLOT_WIDTH` 由 24.0 改为 40.0（= 纯色 39 + 白描边 1），高度沿用槽位高 32，槽在承载块内垂直居中（上下留白相等，实测偏差 0.0 px） |
| 颜色槽描边       | 已改（3A-1 子批 d） | 改为白色 `var(--t-ui-white)`（上游 `@blockly/field-colour` 的 `field_colour.ts` `applyColour()`：整块 fill = 颜色、stroke = `#fff`）；白环落在纯色外侧，实测宽 1.16–1.39 设备 px（0.92–1.08 内在），仓内描边线宽 1 内在（SVG 用户单位，= 1.2825 设备 px）                                                                             |
| 字重 / 字体族    | 未改                | 与批次 1 结论一致（500）；本轮不动                                                                                                                                                                                                                                                                                                    |
| `INDEX` 下拉     | 未做                | 上游 `data_listindexall` / `data_listindexrandom` 不在正式版调色板（master `make-toolbox-xml.js` 零命中），其 `INDEX` 是 `field_numberdropdown`，留到 3D 波次                                                                                                                                                                         |
| 深色档           | 未做                | 正式版 `COLOR_MODES` 只有 `默认` / `高对比`                                                                                                                                                                                                                                                                                           |
| 音乐扩展菜单     | 保留本仓模型        | 本仓把 `DRUM` / `INSTRUMENT` 做成影子块（菜单型），上游 scratch3_music 是块内字段（字段型下拉）；本轮只登记字段分类，不改数据模型                                                                                                                                                                                                     |

## 10. 与父会话规格的冲突

1. **颜色槽形状 / 宽度**：第 2 条更正写「颜色槽形状本轮不动，只做 `red` →
   `#rrggbb` 归一化」，第 3 条更正改成「按实测改（38.21 宽、白色描边）」。
   1c 按「本轮不做的」清单只做归一化；3A-1 子批 d 按实测落定：**路径宽 40 内在
   （纯色 39 + 白描边 1）、高 32 内在、胶囊 r = 高/2、块内垂直居中**。
   复核推翻了 1c 记的 38.21×29.63：那一版的「亚像素外框 38.28×30.29」量的
   其实是**色–白边界**，白环在外侧；重新逐行求亚像素边缘（证据见
   `build/ui-1to1/fix-colour/`）得纯色内接框 38.95–38.97 × 30.99–31.08 内在、
   白环外框 40.80–40.98 × 33.1 内在、白环宽 1.16–1.39 设备 px
   （0.92–1.08 内在）。上游机制：正式版这里是**影子块**
   `colour_picker`（master `scratch-gui/src/lib/make-toolbox-xml.js` 的
   `<shadow type="colour_picker"/>`），zelos `FIELD_COLOUR_FULL_BLOCK = true`
   时颜色字段把整块填成纯色并描 `#fff`（`@blockly/field-colour` 的
   `field_colour.ts` `applyColour()`），本仓仍按槽位绘制（数据模型不动）。
2. **菜单胶囊宽度**：上游影子块是独立积木，宽度含自身内边距；本仓菜单是
   输入槽里的影子子块，按槽绘制。两者折算后本仓槽宽取 `文字 + 45`
   （相对原值 +9 内在），与真机实测（「随机位置」外框 109.16）对齐。

## 11. 测试

- `core/src/engine/blocks/tests.rs`：`field_slots_are_classified_by_opcode_and_field`
  （逐条断言 6 类外观）、`colour_slots_use_their_own_kind_and_width`、
  `dropdown_and_menu_slots_use_upstream_widths`；
- `core/src/engine/primitives/color.rs`：命名色 / 十六进制 / 十进制解析的单测。
