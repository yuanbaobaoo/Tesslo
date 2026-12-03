# 音乐扩展 sb3 互通夹具

`tests/music-interop.test.ts`（M2-C5）用的工程固定件，覆盖「官方导出 sb3 导入 /
真实 wasm 运行 / sb3 往返」三条通路。

## 文件

| 文件                          | 形态              | 内容                                                                                                                                                                                           |
| ----------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `music-simple-project.sb3`    | 二进制 sb3（zip） | 官方音乐示例工程（Stage + Sprite1），含 `extensions: ["music"]`、一块 `music_playDrumForBeats` 与 `music_menu_DRUM` 菜单影子、舞台 `tempo: 60`、5 个素材成员（pop / Meow 两段 wav + 三段 svg） |
| `music-extended-project.json` | 手写 project.json | 基于上面 sb3 里的 `project.json` 裁剪补充的最小化工程，用来覆盖官方示例没带到的点（见下）                                                                                                      |

`music-extended-project.json` 相对官方示例**补充**的覆盖点（源 sb3 不含这些）：

- `monitors` 里一条 `music_getTempo` 监视器（官方 `project.json` 的监视器 JSON 形态）；
- 官方数字 NOTE 影子块（`opcode: "note"`、`"NOTE": [60]`——字段值是数字，是
  `core/src/engine/model/project/build.rs` 曾把数字字段读成空串的修复点）；
- `music_menu_INSTRUMENT` 乐器菜单影子；
- `music_setTempo` / `music_changeTempo` 两块 tempo 积木；
- 两个隐藏 midi 变体块：`music_midiPlayDrumForBeats`（数值 DRUM 输入）与
  `music_midiSetInstrument`（数值 INSTRUMENT 输入）；
- Sprite `volume: 50`（验证命令增益 = 音量/100）。

测试用 JSZip 把这份 JSON 现场打包成 sb3 再走 `sb3ToTess`，仓库里不落第二份二进制。

## 来源与授权

- `music-simple-project.sb3` 取自 master（scratch 官方库工程，`project.json`
  meta 显示 2018-10-25 由官方工具链导出），原样复制、未改动任何成员。
- 其中的 wav/svg 素材为 Scratch 官方默认素材，随上游 scratch（AGPL-3.0）分发
  （Tesslo 同为 AGPL-3.0-only，上游归属见仓库 `NOTICE`）。
- **逐个文件的上游授权链未逐项核实（未验证）**；如需对外分发，先补齐归属核查。
- `music-extended-project.json` 为本仓库手写（无第三方素材成员），仅沿用官方
  的 JSON 结构约定。
