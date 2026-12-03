//! 由 `mod.rs` 拆分出来。

use super::relink_legacy::LegacyCandidate;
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

    /// 列出项目（注册表顺序；缺失态按位置分流判定）。
    ///
    /// @returns 摘要列表。
    pub fn list(&self) -> Result<Vec<ProjectSummary>, ProjectError> {
        let registry = self.load_registry()?;
        let mut summaries = Vec::with_capacity(registry.projects.len());
        for record in registry.projects {
            let dir = self.workspace_dir(&record);
            let project_path = dir.join(PROJECT_FILE);
            let missing = self.is_missing(&record, &dir);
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
                location: record.location,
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
    /// @param name - 项目名；`None` 时用默认名「我的作品」。
    /// @param project - 纯净 `project.json`。
    /// @param options - 位置选项；`custom_dir` 指向的目录必须存在且为空。
    /// @returns 新项目摘要。
    pub fn create(
        &self,
        name: Option<&str>,
        project: Value,
        options: CreateOptions,
    ) -> Result<ProjectSummary, ProjectError> {
        let name = match name {
            Some(raw) => validate_name(raw)?,
            None => DEFAULT_PROJECT_NAME.to_string(),
        };
        let id = next_id();
        let now = now_iso();
        // 外部目录必须是已存在的空目录（master 同款约束）；沙箱沿用库根 <id>/。
        let (dir, location) = match options.custom_dir {
            None => (self.project_dir(&id)?, ProjectLocation::Sandbox),
            Some(custom_dir) => {
                let is_empty = fs::read_dir(custom_dir)?.next().is_none();
                if !is_empty {
                    return Err(ProjectError::Coded {
                        code: ProjectErrorCode::DirNotEmpty,
                        message: format!("自定义目录必须是空目录：{}", custom_dir.display()),
                    });
                }
                (custom_dir.to_path_buf(), ProjectLocation::External)
            }
        };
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
            location,
            dir: options.custom_dir.map(|dir| dir.display().to_string()),
            created_at: now.clone(),
            saved_once: false,
            git_managed: false,
        });
        self.save_registry(&registry)?;
        Ok(ProjectSummary {
            id,
            name: meta.name,
            updated_at: now,
            location,
            missing: false,
            favorite: false,
            thumbnail: None,
            sprite_count: Some(count_sprites(&project)),
        })
    }

    /// 读取项目。
    ///
    /// `project.json` 含行首 Git 冲突标记时返回 `E_CONFLICT_MARKERS`，
    /// 不进入编辑器、不覆盖任何文件。
    ///
    /// @param id - 项目 ID。
    /// @returns 元数据与工程 JSON。
    pub fn read(&self, id: &str) -> Result<ProjectBundle, ProjectError> {
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record);
        let meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        let project_path = dir.join(PROJECT_FILE);
        let text = fs::read_to_string(&project_path)?;
        let project = parse_project_json(&text)?;
        Ok(ProjectBundle { meta, project })
    }

    /// 识别作品的 Git 状态（只读；不执行 git、不改 `.git`）。
    ///
    /// 作品目录自身有 `.git` 时按目录识别；没有且注册表 `git_managed=true`
    /// 时，按「由 Git 管理」在授权范围内向上查找仓库根。标记过期（向上找
    /// 不到仓库）时返回 `None`，界面按非仓库处理，用户可关闭标记。
    ///
    /// @param id - 项目 ID。
    /// @returns 识别结果（向上识别时 `managed: true`）；缺失或非仓库时为 `None`。
    pub fn git_info(&self, id: &str) -> Result<Option<crate::host::git::GitInfo>, ProjectError> {
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record);
        if !dir.is_dir() {
            return Ok(None);
        }
        if let Some(info) = crate::host::git::read_git_info(&dir) {
            return Ok(Some(info));
        }
        if !record.git_managed {
            return Ok(None);
        }
        Ok(crate::host::git::read_git_info_upwards(&dir))
    }

    /// 标记 / 取消「由 Git 管理」（只改注册表，不写作品目录、不碰 `.git`）。
    ///
    /// 重复设置同一状态是幂等的：注册表状态不变，仍返回最新摘要。
    ///
    /// @param id - 项目 ID。
    /// @param enabled - 是否标记为「由 Git 管理」。
    /// @returns 更新后的作品摘要。
    pub fn set_git_managed(&self, id: &str, enabled: bool) -> Result<ProjectSummary, ProjectError> {
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record);
        let mut record = record;
        record.git_managed = enabled;
        let favorite = record.favorite;
        let location = record.location;
        let name = record.name.clone();
        let updated_at = record.updated_at.clone();
        self.update_record(record)?;
        Ok(ProjectSummary {
            id: id.to_string(),
            name,
            updated_at,
            location,
            missing: self.is_missing_record(id, &dir),
            favorite,
            thumbnail: read_json::<ProjectMeta>(&dir.join(META_FILE))
                .ok()
                .and_then(|meta| meta.thumbnail),
            sprite_count: read_json::<Value>(&dir.join(PROJECT_FILE))
                .ok()
                .map(|project| count_sprites(&project)),
        })
    }

    /// 读取「由 Git 管理」标记对应的仓库根路径（界面只读展示用）。
    ///
    /// @param id - 项目 ID。
    /// @returns 仓库根绝对路径；未标记、作品目录缺失或向上找不到时为 `None`。
    pub fn git_managed_root(&self, id: &str) -> Result<Option<String>, ProjectError> {
        let record = self.required_record(id)?;
        if !record.git_managed {
            return Ok(None);
        }
        let dir = self.workspace_dir(&record);
        if !dir.is_dir() {
            return Ok(None);
        }
        Ok(crate::host::git::find_repo_root_upwards(&dir)
            .map(|repo| repo.root.display().to_string()))
    }

    /// 读取「由 Git 管理」标记状态：标记本身 + 当前可达的仓库根。
    ///
    /// 标记过期（目录被移动 / 上级仓库被删）时返回 `(true, None)`，界面据
    /// 此提示「没有找到 .git」并允许用户取消标记。
    ///
    /// @param id - 项目 ID。
    /// @returns `(是否标记, 仓库根或 None)`。
    pub fn git_mark_state(&self, id: &str) -> Result<(bool, Option<String>), ProjectError> {
        let record = self.required_record(id)?;
        if !record.git_managed {
            return Ok((false, None));
        }
        Ok((true, self.git_managed_root(id)?))
    }

    /// 取作品的工作区目录与「由 Git 管理」标记（Git 命令层准入用）。
    ///
    /// @param id - 项目 ID。
    /// @returns `(工作区目录, git_managed)`。
    pub fn git_workdir(&self, id: &str) -> Result<(PathBuf, bool), ProjectError> {
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record);
        Ok((dir, record.git_managed))
    }

    /// 读取 `project.json` / `tesslo.json` 的磁盘指纹（外部改动检测的基线）。
    ///
    /// @param id - 项目 ID。
    /// @returns 两个文件的 mtime 与大小；缺失的文件对应字段为空。
    pub fn file_stat(&self, id: &str) -> Result<ProjectFileStat, ProjectError> {
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record);
        Ok(ProjectFileStat {
            project: read_file_stamp(&dir.join(PROJECT_FILE)),
            meta: read_file_stamp(&dir.join(META_FILE)),
        })
    }

    /// 保存工程（原子写；不再写快照，历史归 Git）。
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
        let mut record = self.required_record(id)?;
        let dir = self.workspace_dir(&record);
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        let now = now_iso();
        meta.updated_at = now.clone();
        if thumbnail.is_some() {
            meta.thumbnail = thumbnail;
        }
        write_json_atomic(&dir.join(PROJECT_FILE), &project)?;
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        record.updated_at = now.clone();
        record.saved_once = true;
        let favorite = record.favorite;
        let location = record.location;
        self.update_record(record)?;
        Ok(ProjectSummary {
            id: meta.project_id,
            name: meta.name,
            updated_at: now,
            location,
            missing: false,
            favorite,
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
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record);
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        meta.name = name.clone();
        meta.updated_at = now_iso();
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        let mut record = record;
        record.name = name.clone();
        record.updated_at = meta.updated_at.clone();
        let favorite = record.favorite;
        let location = record.location;
        self.update_record(record)?;
        Ok(ProjectSummary {
            id: id.to_string(),
            name,
            updated_at: meta.updated_at,
            location,
            missing: false,
            favorite,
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
    /// 副本固定落库内沙箱（master 同款：外部目录作品复制后进作品库）。
    ///
    /// @param id - 源项目 ID。
    /// @param new_name - 新项目名。
    /// @returns 新项目摘要。
    pub fn duplicate(&self, id: &str, new_name: &str) -> Result<ProjectSummary, ProjectError> {
        let bundle = self.read(id)?;
        let summary = self.create(
            Some(new_name),
            bundle.project.clone(),
            CreateOptions::default(),
        )?;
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
        let source_dir = self.workspace_dir(&self.required_record(id)?);
        let mut source_meta: ProjectMeta = read_json(&source_dir.join(META_FILE))?;
        source_meta.remix_count += 1;
        write_json_atomic(
            &source_dir.join(META_FILE),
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
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record);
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
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record);
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        meta.views = meta.views.saturating_add(1);
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        Ok(meta)
    }

    /// 重新关联外部目录（身份不变：id 与 createdAt 保留）。
    ///
    /// 目录里认领 `project.json` 工作区；缺 `tesslo.json` 时按注册表缓存补写，
    /// `createdAt` 取记录缓存（缺失时回退 relink 时刻）。目录里只有旧 `.tess`
    /// 单文件时，用零依赖 STORE 解包把 `project.json` / `tesslo.json` / 素材
    /// 写入该目录（原 `.tess` 保留；已存在且内容不同的同名文件拒绝覆盖）。
    /// 加固：目录已被另一个作品登记 → `E_DIR_IN_USE`；目录 `tesslo.json`
    /// 的 `projectId` 与记录不一致（且目录未被登记）→ `E_PROJECT_MISMATCH`
    /// （应改走「打开已有目录」）。
    ///
    /// @param id - 项目 ID。
    /// @param dir - 新目录（绝对路径）。
    /// @returns 更新后的摘要。
    pub fn relink(&self, id: &str, dir: &Path) -> Result<ProjectSummary, ProjectError> {
        let record = self.required_record(id)?;
        // 占用判定放在任何写盘动作之前：绝不向别的作品目录写文件。
        if let Some(occupant) = self.find_by_dir(dir)?
            && occupant.id != record.id
        {
            return Err(ProjectError::Coded {
                code: ProjectErrorCode::DirInUse,
                message: format!("这个文件夹已被作品「{}」使用", occupant.name),
            });
        }
        let project_path = dir.join(PROJECT_FILE);
        // 目录不存在 / 不是目录：按 missing 处理，不走容器扫描（read_dir 会报 IO）。
        if !dir.is_dir() {
            return Err(relink_missing_workspace_error(dir));
        }
        if !project_path.is_file() {
            // 旧版单文件作品：恰好一个 .tess 时解包成工作区；多个要求用户收敛。
            match super::relink_legacy::find_candidate(dir)? {
                LegacyCandidate::None => return Err(relink_missing_workspace_error(dir)),
                LegacyCandidate::Multiple(names) => {
                    return Err(super::relink_legacy::multiple_tess_error(&names));
                }
                LegacyCandidate::Single(path) => {
                    let container = super::relink_legacy::read_container(&path)?;
                    if container
                        .meta_project_id
                        .as_deref()
                        .is_some_and(|project_id| project_id != record.id)
                    {
                        return Err(super::relink_legacy::legacy_identity_mismatch_error());
                    }
                    super::relink_legacy::install(
                        dir,
                        &container,
                        &super::relink_legacy::meta_from_record(&record),
                    )?;
                }
            }
        }
        // 目录自带 tesslo.json 时校验身份：projectId 不一致说明目录不是这个
        // 作品的目录（克隆 / 另存混用），引导改走「打开已有目录」。
        if dir.join(META_FILE).is_file() {
            let dir_meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
            if dir_meta.project_id != record.id {
                return Err(ProjectError::Coded {
                    code: ProjectErrorCode::ProjectMismatch,
                    message: "所选文件夹属于另一个作品，请改用「打开文件夹」把它加入作品库"
                        .to_string(),
                });
            }
        } else {
            // 认领的目录只有 project.json 时，按注册表缓存补写 tesslo.json，
            // 保住 id / createdAt 这两个身份字段（与旧容器解包同一口径）。
            let meta = super::relink_legacy::meta_from_record(&record);
            write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        }
        let mut record = record;
        record.location = ProjectLocation::External;
        record.dir = Some(dir.display().to_string());
        record.saved_once = true;
        record.updated_at = now_iso();
        let favorite = record.favorite;
        let name = record.name.clone();
        let updated_at = record.updated_at.clone();
        let location = record.location;
        self.update_record(record)?;
        Ok(ProjectSummary {
            id: id.to_string(),
            name,
            updated_at,
            location,
            missing: false,
            favorite,
            thumbnail: read_json::<ProjectMeta>(&dir.join(META_FILE))
                .ok()
                .and_then(|meta| meta.thumbnail),
            sprite_count: read_json::<Value>(&project_path)
                .ok()
                .map(|project| count_sprites(&project)),
        })
    }

    /// 删除项目（按位置与模式分流）。
    ///
    /// 沙箱：`RemoveContents` 删除整个目录，`KeepDir` 只删登记（目录保留，
    /// 成为孤儿目录）。外部：`RemoveContents` 清空目录内容但保留文件夹本身，
    /// 无权限清空时返回 `E_NO_AUTH` 且不删登记；`KeepDir` 只删登记。
    ///
    /// @param id - 项目 ID。
    /// @param mode - 删除模式。
    pub fn delete(&self, id: &str, mode: DeleteMode) -> Result<(), ProjectError> {
        let record = self.required_record(id)?;
        if mode == DeleteMode::RemoveContents {
            let dir = self.workspace_dir(&record);
            match record.location {
                ProjectLocation::Sandbox => {
                    if !dir.is_dir() {
                        return Err(ProjectError::NotFound(id.to_string()));
                    }
                    fs::remove_dir_all(&dir)?;
                }
                ProjectLocation::External => self.clear_dir_contents(&dir)?,
            }
        }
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
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record);
        let mut record = record;
        record.favorite = favorite;
        let (location, updated_at, name) = (
            record.location,
            record.updated_at.clone(),
            record.name.clone(),
        );
        self.update_record(record)?;
        // 摘要里的封面来自 tesslo.json，不能硬编码 None（与 list 同一约定）。
        let thumbnail = read_json::<ProjectMeta>(&dir.join(META_FILE))
            .ok()
            .and_then(|meta| meta.thumbnail);
        Ok(ProjectSummary {
            id: id.to_string(),
            name,
            updated_at,
            location,
            missing: self.is_missing_record(id, &dir),
            favorite,
            thumbnail,
            sprite_count: read_json::<Value>(&dir.join(PROJECT_FILE))
                .ok()
                .map(|project| count_sprites(&project)),
        })
    }

    /// 列出一个项目的素材名。
    ///
    /// @param id - 项目 ID。
    /// @returns 素材名列表。
    pub fn list_assets(&self, id: &str) -> Result<Vec<String>, ProjectError> {
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record).join(ASSETS_DIR);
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
        let record = self.required_record(id)?;
        let path = self.workspace_dir(&record).join(ASSETS_DIR).join(name);
        Ok(fs::read(path)?)
    }

    /// 写入素材。
    ///
    /// 已存在且非 0 字节的素材跳过（与 master 的「只写缺失」一致，保存时
    /// 大量未变化素材不再重复落盘）；0 字节素材直接忽略（没有可存内容，
    /// 否则每次保存都会把它当成缺失重写）。`duplicate` 的副本素材目录为空，
    /// 仍会逐条写入，不受该策略影响。
    ///
    /// @param id - 项目 ID。
    /// @param name - 素材名。
    /// @param bytes - 字节。
    pub fn write_asset(&self, id: &str, name: &str, bytes: &[u8]) -> Result<(), ProjectError> {
        if !is_valid_name(name) {
            return Err(ProjectError::InvalidAsset(name.to_string()));
        }
        let record = self.required_record(id)?;
        let dir = self.workspace_dir(&record).join(ASSETS_DIR);
        // 0 字节素材忽略：写入后仍会被当成缺失项，反复保存。
        if bytes.is_empty() {
            return Ok(());
        }
        // 「只写缺失」：已存在且非 0 字节的素材跳过。
        if let Ok(meta) = fs::metadata(dir.join(name))
            && meta.is_file()
            && meta.len() > 0
        {
            return Ok(());
        }
        fs::create_dir_all(&dir)?;
        write_bytes_atomic(&dir.join(name), bytes)?;
        Ok(())
    }

    /// 沙箱项目目录路径（校验 ID，防逃逸；外部项目不走此路径）。
    ///
    /// @param id - 项目 ID。
    /// @returns 目录路径。
    pub fn project_dir(&self, id: &str) -> Result<PathBuf, ProjectError> {
        if !is_safe_component(id) {
            return Err(ProjectError::InvalidId(id.to_string()));
        }
        Ok(self.root.join(id))
    }

    /// 解析作品的工作区目录（沙箱 = `<库根>/<id>`；外部 = 注册表登记路径）。
    ///
    /// Git 命令的工作目录用它，保证外部目录作品也在自己的目录里执行。
    ///
    /// @param id - 项目 ID。
    /// @returns 工作区目录。
    pub fn workdir(&self, id: &str) -> Result<PathBuf, ProjectError> {
        let record = self.required_record(id)?;
        Ok(self.workspace_dir(&record))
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

    /// 解析记录的工作区目录：沙箱 = `<库根>/<id>`；外部 = 登记路径。
    ///
    /// @param record - 注册表记录。
    /// @returns 工作区目录。
    pub(crate) fn workspace_dir(&self, record: &Record) -> PathBuf {
        match record.location {
            ProjectLocation::Sandbox => self.root.join(&record.id),
            // 登记路径为空（损坏记录）时返回空路径，后续 IO 自然失败，
            // missing 判定为 true，不 panic。
            ProjectLocation::External => PathBuf::from(record.dir.clone().unwrap_or_default()),
        }
    }

    /// 取注册表记录；未登记时报 NotFound（读取 / 删除的 404 语义）。
    ///
    /// @param id - 项目 ID。
    /// @returns 注册表记录。
    fn required_record(&self, id: &str) -> Result<Record, ProjectError> {
        if !is_safe_component(id) {
            return Err(ProjectError::InvalidId(id.to_string()));
        }
        self.load_registry()?
            .projects
            .into_iter()
            .find(|record| record.id == id)
            .ok_or_else(|| ProjectError::NotFound(id.to_string()))
    }

    /// 缺失态判定（按位置分流）。
    ///
    /// 沙箱沿用现状：`project.json` 不存在（半删状态）。外部：目录不存在，
    /// 或已保存过但工作区不可读（master 的 `isMissing` 语义）。
    ///
    /// @param record - 注册表记录。
    /// @param dir - 工作区目录。
    /// @returns 缺失时 true。
    pub(crate) fn is_missing(&self, record: &Record, dir: &Path) -> bool {
        match record.location {
            ProjectLocation::Sandbox => !dir.join(PROJECT_FILE).is_file(),
            ProjectLocation::External => {
                !dir.is_dir() || (record.saved_once && !dir.join(PROJECT_FILE).is_file())
            }
        }
    }

    /// 无记录上下文的缺失态（收藏刷新用；与 `is_missing` 同语义）。
    ///
    /// @param id - 项目 ID。
    /// @param dir - 工作区目录。
    /// @returns 缺失时 true。
    fn is_missing_record(&self, id: &str, dir: &Path) -> bool {
        match self.required_record(id) {
            Ok(record) => self.is_missing(&record, dir),
            Err(_) => true,
        }
    }

    /// 把更新后的记录按 id 写回注册表。
    ///
    /// @param record - 更新后的记录。
    fn update_record(&self, record: Record) -> Result<(), ProjectError> {
        let mut registry = self.load_registry()?;
        let Some(slot) = registry
            .projects
            .iter_mut()
            .find(|slot| slot.id == record.id)
        else {
            return Err(ProjectError::NotFound(record.id));
        };
        *slot = record;
        self.save_registry(&registry)
    }

    /// 清空目录内容但保留目录本身（外部作品删除时用）。
    ///
    /// 任何条目删除失败（权限不足 / 被占用）都返回 `E_NO_AUTH`，
    /// 调用方据此不删登记。
    ///
    /// @param dir - 外部目录。
    fn clear_dir_contents(&self, dir: &Path) -> Result<(), ProjectError> {
        if !dir.is_dir() {
            // 目录已经没了：等价于已清空，删除照常完成。
            return Ok(());
        }
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            let result = if entry.file_type()?.is_dir() {
                fs::remove_dir_all(&path)
            } else {
                fs::remove_file(&path)
            };
            if let Err(error) = result {
                return Err(ProjectError::Coded {
                    code: ProjectErrorCode::NoAuth,
                    message: format!("清空作品目录失败（{}）：{error}", dir.display()),
                });
            }
        }
        Ok(())
    }
}

/// 目录里没有可认领工作区时的错误：有旧 `.tess` 给可操作指引，否则报缺失。
///
/// @param dir - 用户选择的目录。
/// @returns 稳定错误码的 Coded 错误。
pub(crate) fn relink_missing_workspace_error(dir: &Path) -> ProjectError {
    let has_legacy_tess = fs::read_dir(dir)
        .map(|mut entries| {
            entries.any(|entry| {
                entry.ok().is_some_and(|entry| {
                    entry
                        .file_name()
                        .to_string_lossy()
                        .to_ascii_lowercase()
                        .ends_with(LEGACY_TESS_EXT)
                })
            })
        })
        .unwrap_or(false);
    if has_legacy_tess {
        ProjectError::Coded {
            code: ProjectErrorCode::Unsupported,
            message: "这是旧版 .tess 单文件作品：请在作品库中选中这条记录并使用「重新关联」把内容解包到该文件夹"
                .to_string(),
        }
    } else {
        ProjectError::Coded {
            code: ProjectErrorCode::DirMissing,
            message: format!("所选目录里没有可认领的作品：{}", dir.display()),
        }
    }
}
