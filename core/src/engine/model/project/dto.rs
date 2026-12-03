//! 工程文件的 DTO：只负责反序列化形状。

use super::*;

/// `project.json` 顶层。
#[derive(Debug, Deserialize)]
pub(crate) struct ProjectDto {
    pub(crate) targets: Option<Vec<TargetDto>>,
    #[serde(default)]
    pub(crate) extensions: Vec<String>,
}

/// 单个目标。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TargetDto {
    #[serde(default)]
    pub(crate) id: String,
    #[serde(default)]
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) is_stage: bool,
    #[serde(default)]
    pub(crate) x: f64,
    #[serde(default)]
    pub(crate) y: f64,
    #[serde(default = "default_direction")]
    pub(crate) direction: f64,
    #[serde(default = "default_size")]
    pub(crate) size: f64,
    #[serde(default = "default_true")]
    pub(crate) visible: bool,
    #[serde(default)]
    pub(crate) current_costume: usize,
    #[serde(default = "default_volume")]
    pub(crate) volume: f64,
    #[serde(default)]
    pub(crate) layer_order: usize,
    /// 舞台 tempo（bpm）；官方存舞台目标上，缺省 60。
    #[serde(default = "default_tempo")]
    pub(crate) tempo: f64,
    #[serde(default)]
    pub(crate) rotation_style: String,
    #[serde(default)]
    pub(crate) variables: HashMap<String, JsonValue>,
    #[serde(default)]
    pub(crate) lists: HashMap<String, JsonValue>,
    #[serde(default)]
    pub(crate) broadcasts: HashMap<String, String>,
    #[serde(default)]
    pub(crate) blocks: IndexMap<String, BlockDto>,
    #[serde(default)]
    pub(crate) costumes: Vec<CostumeDto>,
    #[serde(default)]
    pub(crate) sounds: Vec<SoundDto>,
}

/// 声音：`md5ext` 可能缺省，用 `assetId` + `dataFormat` 拼。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SoundDto {
    #[serde(default)]
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) asset_id: String,
    #[serde(default)]
    pub(crate) data_format: String,
    #[serde(default)]
    pub(crate) md5ext: String,
    #[serde(default = "default_rate")]
    pub(crate) rate: f64,
    #[serde(default)]
    pub(crate) sample_count: f64,
}

/// 造型：`md5ext` 可能缺省，用 `assetId` + `dataFormat` 拼。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CostumeDto {
    #[serde(default)]
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) asset_id: String,
    #[serde(default)]
    pub(crate) data_format: String,
    #[serde(default)]
    pub(crate) md5ext: String,
    #[serde(default)]
    pub(crate) rotation_center_x: f64,
    #[serde(default)]
    pub(crate) rotation_center_y: f64,
    #[serde(default = "default_resolution")]
    pub(crate) bitmap_resolution: f64,
    #[serde(default)]
    pub(crate) width: f64,
    #[serde(default)]
    pub(crate) height: f64,
}

/// 单个积木。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BlockDto {
    #[serde(default)]
    pub(crate) opcode: String,
    #[serde(default)]
    pub(crate) next: Option<String>,
    #[serde(default)]
    pub(crate) inputs: HashMap<String, JsonValue>,
    #[serde(default)]
    pub(crate) fields: HashMap<String, JsonValue>,
    #[serde(default)]
    pub(crate) top_level: bool,
    #[serde(default)]
    pub(crate) shadow: bool,
    #[serde(default)]
    pub(crate) mutation: Option<MutationDto>,
}

/// 自定义积木签名的 DTO：字段是字符串化的 JSON 数组。
#[derive(Debug, Deserialize)]
pub(crate) struct MutationDto {
    #[serde(default)]
    pub(crate) proccode: String,
    #[serde(default)]
    pub(crate) argumentids: String,
    #[serde(default)]
    pub(crate) argumentnames: String,
    #[serde(default)]
    pub(crate) warp: JsonValue,
}
