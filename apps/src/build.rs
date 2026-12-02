// 能力文件跟随 Rust 源码放在 src/capabilities/，用 Tauri 的 Attributes 指定扫描位置，
// 让 apps/ 根只保留清单与 Tauri 配置。
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().capabilities_path_pattern("src/capabilities/**/*"),
    )
    .expect("tauri_build::try_build failed");
}
