# 音乐扩展采样素材

音乐扩展（`music`）使用的 mp3 采样，由 `scripts/sync-music-assets.mts`
复制到被 gitignore 的 `apps/ui/public/music/`，随 `build:ui` 重建。

## 来源

原样取自 master 的 scratch-vm 音乐扩展静态资源：

- 源路径：`packages/engine/scratch/scratch-vm/src/extensions/scratch3_music/assets`
- 目录与文件名与源完全一致（`drums/`、`instruments/<dir>/`），未做转码或重命名。
- 乐理表（鼓/乐器的对应关系、release、采样 MIDI 列表）见 `core/src/engine/music/`。

## 文件统计

| 目录 | 数量 | 内容 |
| --- | --- | --- |
| `drums/` | 18 | `1-snare.mp3` … `18-cuica.mp3` |
| `instruments/` | 43 | 21 件乐器（`1-piano` … `21-synth-pad`）的采样 |
| 合计 | 61 | 总计 1,524,021 字节（约 1.45 MiB） |

## 授权说明

素材随 scratch-vm 以 AGPL-3.0 分发（Tesslo 同为 AGPL-3.0-only，上游归属见仓库
`NOTICE`）。**逐个文件的上游采样授权链未逐项核实（未验证）**；如需对外分发，
先补齐归属核查。
