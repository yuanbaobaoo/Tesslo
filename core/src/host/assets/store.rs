//! 素材目录的读写：内容寻址、原子落盘、多根查找。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::host::assets::name::{is_valid_name, name_for};

/// 素材操作的错误类型。
#[derive(Debug, thiserror::Error)]
pub enum AssetError {
    /// 素材名不符合 `md5.ext` 约定。
    #[error("素材名不合法：{0}")]
    InvalidName(String),
    /// 扩展名不符合约定。
    #[error("扩展名不合法：{0}")]
    InvalidExtension(String),
    /// 所有根目录都没有该素材。
    #[error("素材不存在：{0}")]
    NotFound(String),
    /// 文件系统错误。
    #[error("素材读写失败：{0}")]
    Io(#[from] io::Error),
}

/// 单个素材目录（平铺的 `md5.ext` 文件）。
#[derive(Debug, Clone)]
pub struct AssetStore {
    /// 目录根。
    root: PathBuf,
}

impl AssetStore {
    /// 以目录根构造素材库；目录不存在时首次写入才创建。
    ///
    /// @param root - 素材目录。
    /// @returns 素材库。
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// 目录根。
    ///
    /// @returns 素材目录路径。
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// 按素材名取路径，并校验名字（防路径逃逸）。
    ///
    /// @param name - 素材名。
    /// @returns 文件路径。
    fn path_for(&self, name: &str) -> Result<PathBuf, AssetError> {
        if !is_valid_name(name) {
            return Err(AssetError::InvalidName(name.to_string()));
        }
        Ok(self.root.join(name))
    }

    /// 读取素材。
    ///
    /// @param name - 素材名。
    /// @returns 素材字节；不存在时为 `NotFound`。
    pub fn read(&self, name: &str) -> Result<Vec<u8>, AssetError> {
        let path = self.path_for(name)?;
        match fs::read(&path) {
            Ok(bytes) => Ok(bytes),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                Err(AssetError::NotFound(name.to_string()))
            }
            Err(error) => Err(AssetError::Io(error)),
        }
    }

    /// 写入素材：按内容计算名字，已存在则直接复用。
    ///
    /// @param bytes - 素材字节。
    /// @param extension - 不含点号的扩展名。
    /// @returns 素材名。
    pub fn write(&self, bytes: &[u8], extension: &str) -> Result<String, AssetError> {
        let name = name_for(bytes, extension)?;
        self.write_named(&name, bytes)?;
        Ok(name)
    }

    /// 按已知素材名写入（用于从项目工作区搬运字节）。
    ///
    /// @param name - 素材名。
    /// @param bytes - 素材字节。
    /// @returns 写入后的绝对路径。
    pub fn write_named(&self, name: &str, bytes: &[u8]) -> Result<PathBuf, AssetError> {
        let path = self.path_for(name)?;
        if path.exists() {
            return Ok(path);
        }
        fs::create_dir_all(&self.root)?;
        // 先写同目录临时文件再 rename：中途崩溃不会留下半截素材。
        let temp = self.root.join(format!(
            ".tmp-{}-{}",
            std::process::id(),
            monotonic_suffix()
        ));
        fs::write(&temp, bytes)?;
        if let Err(error) = fs::rename(&temp, &path) {
            // 并发写入时目标可能已被别人放好；此时删掉临时文件即可。
            let _ = fs::remove_file(&temp);
            if path.exists() {
                return Ok(path);
            }
            return Err(AssetError::Io(error));
        }
        Ok(path)
    }

    /// 判断素材是否存在。
    ///
    /// @param name - 素材名。
    /// @returns 存在时为 true。
    pub fn contains(&self, name: &str) -> Result<bool, AssetError> {
        let path = self.path_for(name)?;
        Ok(path.is_file())
    }

    /// 列出目录内的合法素材名（排序后返回）。
    ///
    /// @returns 素材名列表；目录不存在时为空。
    pub fn list(&self) -> Result<Vec<String>, AssetError> {
        let entries = match fs::read_dir(&self.root) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(AssetError::Io(error)),
        };
        let mut names = Vec::new();
        for entry in entries {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if is_valid_name(&name) {
                names.push(name);
            }
        }
        names.sort();
        Ok(names)
    }
}

/// 多根素材查找：按顺序尝试（项目自身素材优先于公共库）。
#[derive(Debug, Clone, Default)]
pub struct AssetRoots {
    /// 有序的素材目录。
    stores: Vec<AssetStore>,
}

impl AssetRoots {
    /// 构造多根查找器。
    ///
    /// @param stores - 按优先级排列的素材目录。
    /// @returns 查找器。
    pub fn new(stores: Vec<AssetStore>) -> Self {
        Self { stores }
    }

    /// 已有根目录。
    ///
    /// @returns 素材目录切片。
    pub fn stores(&self) -> &[AssetStore] {
        &self.stores
    }

    /// 依次在各根目录读取素材。
    ///
    /// @param name - 素材名。
    /// @returns 第一个命中的字节；全部未命中时为 `NotFound`。
    pub fn read(&self, name: &str) -> Result<Vec<u8>, AssetError> {
        if !is_valid_name(name) {
            return Err(AssetError::InvalidName(name.to_string()));
        }
        for store in &self.stores {
            match store.read(name) {
                Ok(bytes) => return Ok(bytes),
                Err(AssetError::NotFound(_)) => continue,
                Err(error) => return Err(error),
            }
        }
        Err(AssetError::NotFound(name.to_string()))
    }

    /// 依次检查各根目录是否含该素材。
    ///
    /// @param name - 素材名。
    /// @returns 任一根目录命中时为 true。
    pub fn contains(&self, name: &str) -> Result<bool, AssetError> {
        if !is_valid_name(name) {
            return Err(AssetError::InvalidName(name.to_string()));
        }
        for store in &self.stores {
            if store.contains(name)? {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

/// 进程内单调递增后缀，避免同一纳秒内两次写入撞临时文件名。
///
/// @returns 纳秒时间戳与自增序号的组合串。
fn monotonic_suffix() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let counter = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    format!("{nanos}-{counter}")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 每个测试一个独立临时目录。
    fn temp_store(tag: &str) -> (AssetStore, PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "tesslo-assets-{tag}-{}-{}",
            std::process::id(),
            monotonic_suffix()
        ));
        let store = AssetStore::new(&root);
        (store, root)
    }

    #[test]
    fn write_then_read_roundtrips() {
        let (store, root) = temp_store("roundtrip");
        let name = store.write(b"hello", "png").expect("写入");
        assert_eq!(name, "5d41402abc4b2a76b9719d911017c592.png");
        assert_eq!(store.read(&name).expect("读取"), b"hello");
        assert!(store.contains(&name).expect("判断存在"));
        assert_eq!(store.list().expect("列举"), vec![name]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn write_is_idempotent() {
        let (store, root) = temp_store("idempotent");
        let first = store.write(b"same", "svg").expect("第一次写入");
        let second = store.write(b"same", "svg").expect("第二次写入");
        assert_eq!(first, second);
        assert_eq!(store.list().expect("列举").len(), 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn read_rejects_traversal_names() {
        let (store, root) = temp_store("traversal");
        let error = store.read("../../etc/passwd").expect_err("必须拒绝");
        assert!(matches!(error, AssetError::InvalidName(_)));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn roots_search_in_order() {
        let (project, project_root) = temp_store("roots-project");
        let (library, library_root) = temp_store("roots-library");
        let name = project.write(b"project", "png").expect("项目素材");
        library
            .write_named(&name, b"library")
            .expect("库内同名素材");
        let roots = AssetRoots::new(vec![project.clone(), library.clone()]);
        assert_eq!(roots.read(&name).expect("优先项目"), b"project");
        let roots = AssetRoots::new(vec![library, project]);
        assert_eq!(roots.read(&name).expect("优先库"), b"library");
        let _ = fs::remove_dir_all(project_root);
        let _ = fs::remove_dir_all(library_root);
    }

    #[test]
    fn missing_asset_is_not_found() {
        let (store, root) = temp_store("missing");
        let error = store
            .read("00000000000000000000000000000000.png")
            .expect_err("不存在");
        assert!(matches!(error, AssetError::NotFound(_)));
        assert_eq!(store.list().expect("空目录"), Vec::<String>::new());
        let _ = fs::remove_dir_all(root);
    }
}
