//! 由 `mod.rs` 拆分出来。

use super::*;

impl ProjectStore {
    /// 打开（必要时创建）项目库。
    ///
    /// @param root - 库根目录。
    /// @returns 项目库。
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// 库根目录。
    ///
    /// @returns 目录路径。
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// 列出项目（注册表顺序；工程文件缺失时 `missing` 为 true）。
    ///
    /// @returns 摘要列表。
    pub fn list(&self) -> Result<Vec<ProjectSummary>, ProjectError> {
        let registry = self.load_registry()?;
        let mut summaries = Vec::with_capacity(registry.projects.len());
        for record in registry.projects {
            let dir = self.project_dir(&record.id)?;
            let project_path = dir.join(PROJECT_FILE);
            let missing = !project_path.is_file();
            let meta = read_json::<ProjectMeta>(&dir.join(META_FILE)).ok();
            let thumbnail = meta.as_ref().and_then(|meta| meta.thumbnail.clone());
            // 列表页的"N 个角色"：数 project.json 的 targets，排除舞台。
            // 单个工程读不出来不阻塞整个列表。
            let sprite_count = read_json::<Value>(&project_path)
                .ok()
                .map(|project| count_sprites(&project));
            summaries.push(ProjectSummary {
                id: record.id,
                name: record.name,
                updated_at: record.updated_at,
                location: "sandbox".to_string(),
                missing,
                favorite: record.favorite,
                thumbnail,
                sprite_count,
            });
        }
        Ok(summaries)
    }

    /// 新建项目。
    ///
    /// @param name - 项目名。
    /// @param project - 纯净 `project.json`。
    /// @returns 新项目摘要。
    pub fn create(&self, name: &str, project: Value) -> Result<ProjectSummary, ProjectError> {
        let name = validate_name(name)?;
        let id = next_id();
        let now = now_iso();
        let dir = self.project_dir(&id)?;
        fs::create_dir_all(dir.join(ASSETS_DIR))?;
        let meta = ProjectMeta {
            format_version: FORMAT_VERSION,
            project_id: id.clone(),
            name: name.clone(),
            created_at: now.clone(),
            updated_at: now.clone(),
            thumbnail: None,
            author: None,
            instructions: None,
            liked: false,
            views: 0,
            remix_of: None,
            remix_count: 0,
        };
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        write_json_atomic(&dir.join(PROJECT_FILE), &project)?;
        let mut registry = self.load_registry()?;
        registry.projects.push(Record {
            id: id.clone(),
            name,
            updated_at: now.clone(),
            favorite: false,
        });
        self.save_registry(&registry)?;
        Ok(ProjectSummary {
            id,
            name: meta.name,
            updated_at: now,
            location: "sandbox".to_string(),
            missing: false,
            favorite: false,
            thumbnail: None,
            sprite_count: Some(count_sprites(&project)),
        })
    }

    /// 读取项目。
    ///
    /// @param id - 项目 ID。
    /// @returns 元数据与工程 JSON。
    pub fn read(&self, id: &str) -> Result<ProjectBundle, ProjectError> {
        let dir = self.project_dir(id)?;
        let meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        let project: Value = read_json(&dir.join(PROJECT_FILE))?;
        Ok(ProjectBundle { meta, project })
    }

    /// 保存工程（先给旧版本拍快照，再原子写）。
    ///
    /// @param id - 项目 ID。
    /// @param project - 纯净 `project.json`。
    /// @param thumbnail - 可选封面。
    /// @returns 更新后的摘要。
    pub fn save(
        &self,
        id: &str,
        project: Value,
        thumbnail: Option<String>,
    ) -> Result<ProjectSummary, ProjectError> {
        let dir = self.project_dir(id)?;
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        if dir.join(PROJECT_FILE).is_file() {
            self.snapshot(id)?;
        }
        let now = now_iso();
        meta.updated_at = now.clone();
        if thumbnail.is_some() {
            meta.thumbnail = thumbnail;
        }
        write_json_atomic(&dir.join(PROJECT_FILE), &project)?;
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        let mut registry = self.load_registry()?;
        if let Some(record) = registry.projects.iter_mut().find(|record| record.id == id) {
            record.updated_at = now.clone();
        }
        self.save_registry(&registry)?;
        Ok(ProjectSummary {
            id: meta.project_id,
            name: meta.name,
            updated_at: now,
            location: "sandbox".to_string(),
            missing: false,
            favorite: registry
                .projects
                .iter()
                .find(|record| record.id == id)
                .map(|record| record.favorite)
                .unwrap_or(false),
            thumbnail: meta.thumbnail,
            sprite_count: Some(count_sprites(&project)),
        })
    }

    /// 重命名。
    ///
    /// @param id - 项目 ID。
    /// @param name - 新名字。
    /// @returns 更新后的摘要。
    pub fn rename(&self, id: &str, name: &str) -> Result<ProjectSummary, ProjectError> {
        let name = validate_name(name)?;
        let dir = self.project_dir(id)?;
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        meta.name = name.clone();
        meta.updated_at = now_iso();
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        let mut registry = self.load_registry()?;
        if let Some(record) = registry.projects.iter_mut().find(|record| record.id == id) {
            record.name = name.clone();
            record.updated_at = meta.updated_at.clone();
        }
        self.save_registry(&registry)?;
        Ok(ProjectSummary {
            id: id.to_string(),
            name,
            updated_at: meta.updated_at,
            location: "sandbox".to_string(),
            missing: false,
            favorite: false,
            thumbnail: meta.thumbnail,
            sprite_count: read_json::<Value>(&dir.join(PROJECT_FILE))
                .ok()
                .map(|project| count_sprites(&project)),
        })
    }

    /// 复制项目。
    ///
    /// 副本 `remix_of` 指向源项目，源项目 `remix_count` 加一：详情页的
    /// "改编"统计与改编树由这条链接驱动（作品详情页约定）。
    ///
    /// @param id - 源项目 ID。
    /// @param new_name - 新项目名。
    /// @returns 新项目摘要。
    pub fn duplicate(&self, id: &str, new_name: &str) -> Result<ProjectSummary, ProjectError> {
        let bundle = self.read(id)?;
        let summary = self.create(new_name, bundle.project.clone())?;
        let new_dir = self.project_dir(&summary.id)?;
        for name in self.list_assets(id)? {
            let bytes = self.read_asset(id, &name)?;
            self.write_asset(&summary.id, &name, &bytes)?;
        }
        // 保留源项目的封面、作者与说明；改编链接只在副本上登记。
        let mut meta = bundle.meta;
        meta.project_id = summary.id.clone();
        meta.name = summary.name.clone();
        meta.created_at = now_iso();
        meta.updated_at = meta.created_at.clone();
        meta.liked = false;
        meta.views = 0;
        meta.remix_count = 0;
        meta.remix_of = Some(id.to_string());
        write_json_atomic(&new_dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        // 源项目的改编计数 +1（不动 updated_at：这是元数据变化，不是内容更新）。
        let mut source_meta: ProjectMeta = read_json(&self.project_dir(id)?.join(META_FILE))?;
        source_meta.remix_count += 1;
        write_json_atomic(
            &self.project_dir(id)?.join(META_FILE),
            &serde_json::to_value(&source_meta)?,
        )?;
        Ok(summary)
    }

    /// 点赞 / 取消点赞（详情页操作行；状态存 `tesslo.json`）。
    ///
    /// @param id - 项目 ID。
    /// @param liked - 是否点赞。
    /// @returns 更新后的元数据。
    pub fn set_liked(&self, id: &str, liked: bool) -> Result<ProjectMeta, ProjectError> {
        let dir = self.project_dir(id)?;
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        meta.liked = liked;
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        Ok(meta)
    }

    /// 记一次浏览（每次进详情页调用；计数存 `tesslo.json`）。
    ///
    /// @param id - 项目 ID。
    /// @returns 更新后的元数据（含新的浏览计数）。
    pub fn record_view(&self, id: &str) -> Result<ProjectMeta, ProjectError> {
        let dir = self.project_dir(id)?;
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        meta.views = meta.views.saturating_add(1);
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        Ok(meta)
    }

    /// 删除项目（连同快照与素材）。
    ///
    /// @param id - 项目 ID。
    pub fn delete(&self, id: &str) -> Result<(), ProjectError> {
        let dir = self.project_dir(id)?;
        if !dir.is_dir() {
            return Err(ProjectError::NotFound(id.to_string()));
        }
        fs::remove_dir_all(&dir)?;
        let mut registry = self.load_registry()?;
        registry.projects.retain(|record| record.id != id);
        self.save_registry(&registry)?;
        Ok(())
    }

    /// 收藏 / 取消收藏。
    ///
    /// @param id - 项目 ID。
    /// @param favorite - 是否收藏。
    /// @returns 更新后的摘要。
    pub fn set_favorite(&self, id: &str, favorite: bool) -> Result<ProjectSummary, ProjectError> {
        let dir = self.project_dir(id)?;
        if !dir.is_dir() {
            return Err(ProjectError::NotFound(id.to_string()));
        }
        let mut registry = self.load_registry()?;
        let Some(record) = registry.projects.iter_mut().find(|record| record.id == id) else {
            return Err(ProjectError::NotFound(id.to_string()));
        };
        record.favorite = favorite;
        // 摘要里的封面来自 tesslo.json，不能硬编码 None（与 list 同一约定）。
        let thumbnail = read_json::<ProjectMeta>(&dir.join(META_FILE))
            .ok()
            .and_then(|meta| meta.thumbnail);
        let summary = ProjectSummary {
            id: record.id.clone(),
            name: record.name.clone(),
            updated_at: record.updated_at.clone(),
            location: "sandbox".to_string(),
            missing: !dir.join(PROJECT_FILE).is_file(),
            favorite,
            thumbnail,
            sprite_count: read_json::<Value>(&dir.join(PROJECT_FILE))
                .ok()
                .map(|project| count_sprites(&project)),
        };
        self.save_registry(&registry)?;
        Ok(summary)
    }

    /// 列出一个项目的素材名。
    ///
    /// @param id - 项目 ID。
    /// @returns 素材名列表。
    pub fn list_assets(&self, id: &str) -> Result<Vec<String>, ProjectError> {
        let dir = self.project_dir(id)?.join(ASSETS_DIR);
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(ProjectError::Io(error)),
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

    /// 读取素材。
    ///
    /// @param id - 项目 ID。
    /// @param name - 素材名。
    /// @returns 字节。
    pub fn read_asset(&self, id: &str, name: &str) -> Result<Vec<u8>, ProjectError> {
        if !is_valid_name(name) {
            return Err(ProjectError::InvalidAsset(name.to_string()));
        }
        let path = self.project_dir(id)?.join(ASSETS_DIR).join(name);
        Ok(fs::read(path)?)
    }

    /// 写入素材。
    ///
    /// @param id - 项目 ID。
    /// @param name - 素材名。
    /// @param bytes - 字节。
    pub fn write_asset(&self, id: &str, name: &str, bytes: &[u8]) -> Result<(), ProjectError> {
        if !is_valid_name(name) {
            return Err(ProjectError::InvalidAsset(name.to_string()));
        }
        let dir = self.project_dir(id)?.join(ASSETS_DIR);
        fs::create_dir_all(&dir)?;
        write_bytes_atomic(&dir.join(name), bytes)?;
        Ok(())
    }

    /// 拍一份快照（保存前调用；保留最近 `SNAPSHOT_KEEP` 份）。
    ///
    /// @param id - 项目 ID。
    pub fn snapshot(&self, id: &str) -> Result<(), ProjectError> {
        let dir = self.project_dir(id)?;
        let source = dir.join(PROJECT_FILE);
        if !source.is_file() {
            return Ok(());
        }
        let snapshots = dir.join(SNAPSHOTS_DIR);
        fs::create_dir_all(&snapshots)?;
        let snapshot_id = next_snapshot_id();
        let target = snapshots.join(&snapshot_id);
        fs::create_dir_all(&target)?;
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        meta.updated_at = now_iso();
        write_json_atomic(&target.join(META_FILE), &serde_json::to_value(&meta)?)?;
        fs::copy(&source, target.join(PROJECT_FILE))?;
        let mut ids: Vec<String> = fs::read_dir(&snapshots)?
            .filter_map(Result::ok)
            .filter(|entry| entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false))
            .filter_map(|entry| entry.file_name().to_str().map(str::to_owned))
            .collect();
        ids.sort();
        while ids.len() > SNAPSHOT_KEEP {
            let oldest = ids.remove(0);
            let _ = fs::remove_dir_all(snapshots.join(oldest));
        }
        Ok(())
    }

    /// 列出快照（新的在前）。
    ///
    /// @param id - 项目 ID。
    /// @returns 快照列表。
    pub fn list_snapshots(&self, id: &str) -> Result<Vec<ProjectSnapshot>, ProjectError> {
        let dir = self.project_dir(id)?.join(SNAPSHOTS_DIR);
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(ProjectError::Io(error)),
        };
        let mut snapshots = Vec::new();
        for entry in entries {
            let entry = entry?;
            if !entry.file_type()?.is_dir() {
                continue;
            }
            let Some(snapshot_id) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let meta: ProjectMeta = match read_json(&entry.path().join(META_FILE)) {
                Ok(meta) => meta,
                Err(_) => continue,
            };
            snapshots.push(ProjectSnapshot {
                id: snapshot_id,
                updated_at: meta.updated_at,
            });
        }
        snapshots.sort_by(|left, right| right.id.cmp(&left.id));
        Ok(snapshots)
    }

    /// 读取快照的工程 JSON。
    ///
    /// @param id - 项目 ID。
    /// @param snapshot_id - 快照 ID。
    /// @returns 快照里的 `project.json`。
    pub fn read_snapshot(&self, id: &str, snapshot_id: &str) -> Result<Value, ProjectError> {
        if !is_safe_component(snapshot_id) {
            return Err(ProjectError::SnapshotNotFound(snapshot_id.to_string()));
        }
        let path = self
            .project_dir(id)?
            .join(SNAPSHOTS_DIR)
            .join(snapshot_id)
            .join(PROJECT_FILE);
        if !path.is_file() {
            return Err(ProjectError::SnapshotNotFound(snapshot_id.to_string()));
        }
        read_json(&path)
    }

    /// 项目目录路径（校验 ID，防逃逸）。
    ///
    /// @param id - 项目 ID。
    /// @returns 目录路径。
    pub fn project_dir(&self, id: &str) -> Result<PathBuf, ProjectError> {
        if !is_safe_component(id) {
            return Err(ProjectError::InvalidId(id.to_string()));
        }
        Ok(self.root.join(id))
    }

    /// 读注册表；文件缺失时视为空库。
    ///
    /// @returns 注册表。
    pub fn load_registry(&self) -> Result<Registry, ProjectError> {
        let path = self.root.join(REGISTRY_FILE);
        if !path.is_file() {
            return Ok(Registry::default());
        }
        read_json(&path)
    }

    /// 原子写注册表。
    ///
    /// @param registry - 注册表。
    pub fn save_registry(&self, registry: &Registry) -> Result<(), ProjectError> {
        fs::create_dir_all(&self.root)?;
        write_json_atomic(
            &self.root.join(REGISTRY_FILE),
            &serde_json::to_value(registry)?,
        )
    }
}
