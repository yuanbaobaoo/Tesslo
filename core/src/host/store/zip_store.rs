//! 零依赖 STORE 型 zip 读取：旧 `.tess` 容器解包的唯一入口。
//!
//! 前端 `writeTess` 一律以 STORE（不压缩）写容器，因此这里只解析 zip 结构
//! 与 CRC32，不实现 inflate；压缩成员、ZIP64 扩展、加密成员一律返回明确的
//! 「不支持」错误，不尝试猜测。
//!
//! 安全边界：成员名逐段校验（拒绝绝对路径、`..`、反斜杠、控制字符与空名），
//! 单成员 / 总量 / 成员数在读数据前限流，恶意容器不会触发超大分配。

use std::fs;
use std::io;
use std::path::Path;

/// EOCD（中央目录结束记录）签名。
const EOCD_SIGNATURE: u32 = 0x0605_4b50;
/// ZIP64 EOCD 定位记录签名。
const ZIP64_LOCATOR_SIGNATURE: u32 = 0x0706_4b50;
/// 中央目录文件头签名。
const CENTRAL_SIGNATURE: u32 = 0x0201_4b50;
/// 本地文件头签名。
const LOCAL_SIGNATURE: u32 = 0x0403_4b50;

/// EOCD 固定长度（不含注释）。
const EOCD_LEN: usize = 22;
/// EOCD 注释最大长度。
const MAX_COMMENT_LEN: usize = u16::MAX as usize;
/// ZIP64 定位记录长度。
const ZIP64_LOCATOR_LEN: usize = 20;
/// 通用标志位：成员加密。
const FLAG_ENCRYPTED: u16 = 0x0001;
/// ZIP64 的 16 位哨兵值。
const ZIP64_SENTINEL_16: u16 = 0xffff;
/// ZIP64 的 32 位哨兵值。
const ZIP64_SENTINEL_32: u32 = 0xffff_ffff;

/// 单个成员解包后的大小上限。
const MAX_MEMBER_BYTES: u64 = 64 * 1024 * 1024;
/// 一次解包的总大小上限。
const MAX_TOTAL_BYTES: u64 = 256 * 1024 * 1024;
/// 成员数上限。
const MAX_MEMBERS: usize = 512;
/// 成员名长度上限。
const MAX_NAME_BYTES: usize = 1024;
/// 容器文件本身的大小上限（成员总量 + 头部开销余量）。
const MAX_ARCHIVE_BYTES: u64 = MAX_TOTAL_BYTES + 16 * 1024 * 1024;

/// zip 内的一个成员（STORE，未压缩）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ZipEntry {
    /// 成员名（zip 内的相对路径）。
    pub name: String,
    /// 成员字节。
    pub data: Vec<u8>,
}

/// 读取 STORE 型 zip 的错误。
#[derive(Debug, thiserror::Error)]
pub enum ZipStoreError {
    /// 容器结构不合法（截断 / 签名不符 / 长度越界）。
    #[error("旧版容器结构不合法：{0}")]
    Malformed(&'static str),
    /// 成员名不安全（路径穿越 / 绝对路径 / 反斜杠 / 控制字符 / 空名）。
    #[error("旧版容器里的成员名不安全：{0}")]
    UnsafeMemberName(String),
    /// 使用了 ZIP64 扩展记录（大文件容器）。
    #[error("旧版容器使用了 ZIP64 扩展记录，暂不支持")]
    Zip64Unsupported,
    /// 成员用了非 STORE 压缩。
    #[error("旧版容器的成员 {0} 用了非 STORE 压缩，暂不支持")]
    UnsupportedCompression(u16),
    /// 成员已加密。
    #[error("旧版容器的成员 {0} 已加密，暂不支持")]
    EncryptedMember(String),
    /// CRC32 校验失败（字节损坏）。
    #[error("旧版容器的成员 {0} CRC32 校验失败")]
    CrcMismatch(String),
    /// 超出大小 / 数量上限。
    #[error("旧版容器超出处理上限：{0}")]
    TooLarge(&'static str),
    /// 读文件失败。
    #[error("读取旧版容器失败：{0}")]
    Io(#[from] io::Error),
}

/// 读取本地 `.tess` 文件并解出全部 STORE 成员。
///
/// 先按元数据长度限流再读入内存，避免超大文件直接分配缓冲。
///
/// @param path - 容器文件路径。
/// @returns 成员列表（保持中央目录顺序）。
pub fn read_zip_store_file(path: &Path) -> Result<Vec<ZipEntry>, ZipStoreError> {
    let metadata = fs::metadata(path)?;
    if !metadata.is_file() {
        return Err(ZipStoreError::Io(io::Error::other("不是普通文件")));
    }
    if metadata.len() > MAX_ARCHIVE_BYTES {
        return Err(ZipStoreError::TooLarge("容器文件超过 272 MiB"));
    }
    read_zip_store(&fs::read(path)?)
}

/// 解析 STORE 型 zip 字节（纯函数，便于表驱动测试）。
///
/// 只支持单卷、非 ZIP64、压缩方法 0 的容器；成员数据以中央目录声明的
/// 尺寸为准（兼容 data descriptor）。所有成员通过 CRC32 校验后返回。
///
/// @param bytes - zip 文件字节。
/// @returns 成员列表（保持中央目录顺序）。
pub fn read_zip_store(bytes: &[u8]) -> Result<Vec<ZipEntry>, ZipStoreError> {
    let eocd_offset = find_eocd(bytes)?;
    let (entry_count, directory_offset) = read_eocd(bytes, eocd_offset)?;
    let mut cursor = Cursor::new(bytes, directory_offset);
    let mut central_entries = Vec::with_capacity(entry_count);
    let mut seen_names: Vec<String> = Vec::with_capacity(entry_count);
    let mut total_bytes: u64 = 0;
    for _ in 0..entry_count {
        let entry = read_central_entry(&mut cursor)?;
        if seen_names.iter().any(|name| name == &entry.name) {
            return Err(ZipStoreError::Malformed("成员名重复"));
        }
        total_bytes = total_bytes.saturating_add(entry.size);
        if total_bytes > MAX_TOTAL_BYTES {
            return Err(ZipStoreError::TooLarge("解包总大小超过 256 MiB"));
        }
        seen_names.push(entry.name.clone());
        central_entries.push(entry);
    }
    let mut entries = Vec::with_capacity(central_entries.len());
    for entry in &central_entries {
        let data = read_local_data(bytes, entry)?;
        entries.push(ZipEntry {
            name: entry.name.clone(),
            data,
        });
    }
    Ok(entries)
}

/// 中央目录条目（解析中间态）。
struct CentralEntry {
    name: String,
    crc: u32,
    size: u64,
    local_offset: u64,
}

/// 从文件尾部反向查找 EOCD；注释长度必须与文件末尾对齐，避免命中注释内容。
fn find_eocd(bytes: &[u8]) -> Result<usize, ZipStoreError> {
    if bytes.len() < EOCD_LEN {
        return Err(ZipStoreError::Malformed("文件太短，缺少 EOCD"));
    }
    let lowest = bytes.len().saturating_sub(EOCD_LEN + MAX_COMMENT_LEN);
    let mut offset = bytes.len() - EOCD_LEN;
    loop {
        if read_u32_at(bytes, offset) == Some(EOCD_SIGNATURE)
            && read_u16_at(bytes, offset + 20).is_some_and(|comment_len| {
                offset + EOCD_LEN + usize::from(comment_len) == bytes.len()
            })
        {
            return Ok(offset);
        }
        if offset == lowest {
            break;
        }
        offset -= 1;
    }
    Err(ZipStoreError::Malformed("找不到 EOCD"))
}

/// 解析 EOCD，返回（成员数，中央目录偏移）；ZIP64 / 分卷一律拒绝。
fn read_eocd(bytes: &[u8], offset: usize) -> Result<(usize, usize), ZipStoreError> {
    let mut cursor = Cursor::new(bytes, offset + 4);
    let disk = cursor.u16()?;
    let directory_disk = cursor.u16()?;
    let disk_entries = cursor.u16()?;
    let total_entries = cursor.u16()?;
    let directory_size = cursor.u32()?;
    let directory_offset = cursor.u32()?;
    if has_zip64_locator(bytes, offset) {
        return Err(ZipStoreError::Zip64Unsupported);
    }
    if disk == ZIP64_SENTINEL_16
        || directory_disk == ZIP64_SENTINEL_16
        || disk_entries == ZIP64_SENTINEL_16
        || total_entries == ZIP64_SENTINEL_16
        || directory_size == ZIP64_SENTINEL_32
        || directory_offset == ZIP64_SENTINEL_32
    {
        return Err(ZipStoreError::Zip64Unsupported);
    }
    if disk != 0 || directory_disk != 0 || disk_entries != total_entries {
        return Err(ZipStoreError::Malformed("不支持分卷 zip"));
    }
    let count = usize::from(total_entries);
    if count > MAX_MEMBERS {
        return Err(ZipStoreError::TooLarge("成员数超过 512"));
    }
    let start = usize::try_from(directory_offset)
        .map_err(|_| ZipStoreError::Malformed("中央目录偏移超出范围"))?;
    let end = start
        .checked_add(usize::try_from(directory_size).unwrap_or(usize::MAX))
        .ok_or(ZipStoreError::Malformed("中央目录长度溢出"))?;
    if end > bytes.len() {
        return Err(ZipStoreError::Malformed("中央目录越界"));
    }
    Ok((count, start))
}

/// 判断 EOCD 之前是否紧邻 ZIP64 EOCD 定位记录。
fn has_zip64_locator(bytes: &[u8], eocd_offset: usize) -> bool {
    eocd_offset >= ZIP64_LOCATOR_LEN
        && read_u32_at(bytes, eocd_offset - ZIP64_LOCATOR_LEN) == Some(ZIP64_LOCATOR_SIGNATURE)
}

/// 读取一个中央目录条目并做上限 / 压缩方式 / 名称安全校验。
fn read_central_entry(cursor: &mut Cursor<'_>) -> Result<CentralEntry, ZipStoreError> {
    if cursor.u32()? != CENTRAL_SIGNATURE {
        return Err(ZipStoreError::Malformed("中央目录签名不符"));
    }
    cursor.skip(4)?; // 创建版本 + 解压所需版本
    let flags = cursor.u16()?;
    let method = cursor.u16()?;
    cursor.skip(4)?; // 修改时间 + 修改日期
    let crc = cursor.u32()?;
    let compressed_size = cursor.u32()?;
    let uncompressed_size = cursor.u32()?;
    let name_len = usize::from(cursor.u16()?);
    let extra_len = usize::from(cursor.u16()?);
    let comment_len = usize::from(cursor.u16()?);
    cursor.skip(4)?; // 起始磁盘号 + 内部属性
    cursor.skip(4)?; // 外部属性
    let local_offset = cursor.u32()?;
    let name_bytes = cursor.take(name_len)?;
    cursor.skip(extra_len)?;
    cursor.skip(comment_len)?;
    let name = std::str::from_utf8(name_bytes)
        .map_err(|_| ZipStoreError::Malformed("成员名不是合法 UTF-8"))?
        .to_string();
    validate_member_name(&name)?;
    if flags & FLAG_ENCRYPTED != 0 {
        return Err(ZipStoreError::EncryptedMember(name));
    }
    if method != 0 {
        return Err(ZipStoreError::UnsupportedCompression(method));
    }
    if compressed_size == ZIP64_SENTINEL_32
        || uncompressed_size == ZIP64_SENTINEL_32
        || local_offset == ZIP64_SENTINEL_32
    {
        return Err(ZipStoreError::Zip64Unsupported);
    }
    if compressed_size != uncompressed_size {
        return Err(ZipStoreError::Malformed("STORE 成员的压缩前后大小不一致"));
    }
    let size = u64::from(uncompressed_size);
    if size > MAX_MEMBER_BYTES {
        return Err(ZipStoreError::TooLarge("单个成员超过 64 MiB"));
    }
    Ok(CentralEntry {
        name,
        crc,
        size,
        local_offset: u64::from(local_offset),
    })
}

/// 按中央目录尺寸读取成员数据（data descriptor 时本地头尺寸为 0，以中央目录为准），
/// 并校验 CRC32。
fn read_local_data(bytes: &[u8], entry: &CentralEntry) -> Result<Vec<u8>, ZipStoreError> {
    let offset = usize::try_from(entry.local_offset)
        .map_err(|_| ZipStoreError::Malformed("本地头偏移超出范围"))?;
    let mut cursor = Cursor::new(bytes, offset);
    if cursor.u32()? != LOCAL_SIGNATURE {
        return Err(ZipStoreError::Malformed("本地文件头签名不符"));
    }
    cursor.skip(2)?; // 解压所需版本
    let flags = cursor.u16()?;
    let method = cursor.u16()?;
    cursor.skip(4)?; // 修改时间 + 修改日期
    let _local_crc = cursor.u32()?;
    let _local_compressed_size = cursor.u32()?;
    let _local_uncompressed_size = cursor.u32()?;
    let name_len = usize::from(cursor.u16()?);
    let extra_len = usize::from(cursor.u16()?);
    let name_bytes = cursor.take(name_len)?;
    cursor.skip(extra_len)?;
    if flags & FLAG_ENCRYPTED != 0 {
        return Err(ZipStoreError::EncryptedMember(entry.name.clone()));
    }
    if method != 0 {
        return Err(ZipStoreError::UnsupportedCompression(method));
    }
    if name_bytes != entry.name.as_bytes() {
        return Err(ZipStoreError::Malformed("本地头成员名与中央目录不一致"));
    }
    let size =
        usize::try_from(entry.size).map_err(|_| ZipStoreError::TooLarge("成员超过 64 MiB"))?;
    let data = cursor.take(size)?.to_vec();
    if crc32(&data) != entry.crc {
        return Err(ZipStoreError::CrcMismatch(entry.name.clone()));
    }
    Ok(data)
}

/// 校验成员名：只允许 zip 内相对路径，禁止任何可能逃出目标目录的写法。
fn validate_member_name(name: &str) -> Result<(), ZipStoreError> {
    let unsafe_name = || ZipStoreError::UnsafeMemberName(name.to_string());
    if name.is_empty() {
        return Err(unsafe_name());
    }
    if name.len() > MAX_NAME_BYTES {
        return Err(ZipStoreError::TooLarge("成员名超过 1024 字节"));
    }
    // 反斜杠在 Windows 上等价路径分隔符；冒号可能构成盘符绝对路径。
    if name.starts_with('/') || name.contains('\\') || name.contains(':') {
        return Err(unsafe_name());
    }
    if name.chars().any(char::is_control) {
        return Err(unsafe_name());
    }
    // 逐段校验：空段（含结尾 `/`）、`.` 与 `..` 都不属于文件成员。
    if name
        .split('/')
        .any(|segment| segment.is_empty() || segment == "." || segment == "..")
    {
        return Err(unsafe_name());
    }
    Ok(())
}

/// 计算 CRC32（IEEE 802.3，与 zip 一致）。
fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for byte in bytes {
        let index = ((crc ^ u32::from(*byte)) & 0xff) as usize;
        crc = CRC32_TABLE[index] ^ (crc >> 8);
    }
    crc ^ 0xffff_ffff
}

/// CRC32 查表（编译期生成，约 20 行）。
const CRC32_TABLE: [u32; 256] = build_crc32_table();

/// 生成 CRC32 查找表。
const fn build_crc32_table() -> [u32; 256] {
    let mut table = [0u32; 256];
    let mut index = 0;
    while index < 256 {
        let mut value = index as u32;
        let mut bit = 0;
        while bit < 8 {
            value = if value & 1 == 1 {
                0xedb8_8320 ^ (value >> 1)
            } else {
                value >> 1
            };
            bit += 1;
        }
        table[index] = value;
        index += 1;
    }
    table
}

/// 小端读 u16（越界返回 None，供 EOCD 反向扫描用）。
fn read_u16_at(bytes: &[u8], offset: usize) -> Option<u16> {
    let slice = bytes.get(offset..offset.checked_add(2)?)?;
    Some(u16::from_le_bytes([slice[0], slice[1]]))
}

/// 小端读 u32（越界返回 None）。
fn read_u32_at(bytes: &[u8], offset: usize) -> Option<u32> {
    let slice = bytes.get(offset..offset.checked_add(4)?)?;
    Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

/// 带游标的顺序读取器。
struct Cursor<'a> {
    bytes: &'a [u8],
    position: usize,
}

impl<'a> Cursor<'a> {
    fn new(bytes: &'a [u8], position: usize) -> Self {
        Self { bytes, position }
    }

    fn u16(&mut self) -> Result<u16, ZipStoreError> {
        let slice = self.take(2)?;
        Ok(u16::from_le_bytes([slice[0], slice[1]]))
    }

    fn u32(&mut self) -> Result<u32, ZipStoreError> {
        let slice = self.take(4)?;
        Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
    }

    fn take(&mut self, len: usize) -> Result<&'a [u8], ZipStoreError> {
        let end = self
            .position
            .checked_add(len)
            .ok_or(ZipStoreError::Malformed("读取长度溢出"))?;
        if end > self.bytes.len() {
            return Err(ZipStoreError::Malformed("读取越界"));
        }
        let slice = &self.bytes[self.position..end];
        self.position = end;
        Ok(slice)
    }

    fn skip(&mut self, len: usize) -> Result<(), ZipStoreError> {
        self.take(len).map(|_| ())
    }
}

/// 测试用最小 zip 组装器（只在本 crate 的测试里使用）。
#[cfg(test)]
pub(crate) mod fixtures {
    /// 一个待写入的成员规格。
    pub(crate) struct MemberSpec<'a> {
        /// 成员名。
        pub(crate) name: &'a str,
        /// 成员数据。
        pub(crate) data: &'a [u8],
        /// 压缩方法（0 = STORE，非 0 只用于负面用例）。
        pub(crate) method: u16,
        /// 通用标志位（0x0008 = data descriptor）。
        pub(crate) flags: u16,
        /// 覆盖中央目录与本地的声明尺寸（用于超限用例）。
        pub(crate) declared_size: Option<u32>,
        /// 覆盖 CRC32（用于校验失败用例）。
        pub(crate) crc: Option<u32>,
    }

    impl<'a> MemberSpec<'a> {
        /// 普通 STORE 成员。
        pub(crate) fn store(name: &'a str, data: &'a [u8]) -> Self {
            Self {
                name,
                data,
                method: 0,
                flags: 0,
                declared_size: None,
                crc: None,
            }
        }
    }

    /// 按规格组装 zip（成员数据照写；非 STORE 成员不带压缩数据）。
    pub(crate) fn build_zip(members: &[MemberSpec<'_>]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut central = Vec::new();
        for member in members {
            let local_offset = out.len() as u32;
            let crc = member.crc.unwrap_or_else(|| super::crc32(member.data));
            let size = member.declared_size.unwrap_or(member.data.len() as u32);
            let descriptor = member.flags & 0x0008 != 0;
            push_u32(&mut out, super::LOCAL_SIGNATURE);
            push_u16(&mut out, 20);
            push_u16(&mut out, member.flags);
            push_u16(&mut out, member.method);
            push_u16(&mut out, 0);
            push_u16(&mut out, 0);
            push_u32(&mut out, if descriptor { 0 } else { crc });
            push_u32(&mut out, if descriptor { 0 } else { size });
            push_u32(&mut out, if descriptor { 0 } else { size });
            push_u16(&mut out, member.name.len() as u16);
            push_u16(&mut out, 0);
            out.extend_from_slice(member.name.as_bytes());
            out.extend_from_slice(member.data);
            if descriptor {
                push_u32(&mut out, 0x0807_4b50);
                push_u32(&mut out, crc);
                push_u32(&mut out, size);
                push_u32(&mut out, size);
            }
            push_u32(&mut central, super::CENTRAL_SIGNATURE);
            push_u16(&mut central, 20);
            push_u16(&mut central, 20);
            push_u16(&mut central, member.flags);
            push_u16(&mut central, member.method);
            push_u16(&mut central, 0);
            push_u16(&mut central, 0);
            push_u32(&mut central, crc);
            push_u32(&mut central, size);
            push_u32(&mut central, size);
            push_u16(&mut central, member.name.len() as u16);
            push_u16(&mut central, 0); // extra
            push_u16(&mut central, 0); // comment
            push_u16(&mut central, 0); // 起始磁盘号
            push_u16(&mut central, 0); // 内部属性
            push_u32(&mut central, 0); // 外部属性
            push_u32(&mut central, local_offset);
            central.extend_from_slice(member.name.as_bytes());
        }
        let directory_offset = out.len() as u32;
        out.extend_from_slice(&central);
        push_u32(&mut out, super::EOCD_SIGNATURE);
        push_u16(&mut out, 0);
        push_u16(&mut out, 0);
        push_u16(&mut out, members.len() as u16);
        push_u16(&mut out, members.len() as u16);
        push_u32(&mut out, central.len() as u32);
        push_u32(&mut out, directory_offset);
        push_u16(&mut out, 0);
        out
    }

    /// 全部 STORE 成员的便捷组装。
    pub(crate) fn store_zip(members: &[(&str, &[u8])]) -> Vec<u8> {
        let specs: Vec<MemberSpec<'_>> = members
            .iter()
            .map(|(name, data)| MemberSpec::store(name, data))
            .collect();
        build_zip(&specs)
    }

    /// 在 EOCD 前插入 ZIP64 定位记录并把 EOCD 字段写成哨兵。
    pub(crate) fn zip64_eocd_zip() -> Vec<u8> {
        let mut bytes = store_zip(&[("project.json", b"{}")]);
        let eocd_offset = bytes.len() - super::EOCD_LEN;
        let directory_size = super::read_u32_at(&bytes, eocd_offset + 12).unwrap_or(0);
        let directory_offset = super::read_u32_at(&bytes, eocd_offset + 16).unwrap_or(0);
        bytes.truncate(eocd_offset);
        push_u32(&mut bytes, super::ZIP64_LOCATOR_SIGNATURE);
        push_u32(&mut bytes, 0);
        push_u64(&mut bytes, 0);
        push_u32(&mut bytes, 1);
        push_u32(&mut bytes, super::EOCD_SIGNATURE);
        push_u16(&mut bytes, 0);
        push_u16(&mut bytes, 0);
        push_u16(&mut bytes, 0xffff);
        push_u16(&mut bytes, 0xffff);
        push_u32(&mut bytes, directory_size);
        push_u32(&mut bytes, directory_offset);
        push_u16(&mut bytes, 0);
        bytes
    }

    fn push_u16(out: &mut Vec<u8>, value: u16) {
        out.extend_from_slice(&value.to_le_bytes());
    }

    fn push_u32(out: &mut Vec<u8>, value: u32) {
        out.extend_from_slice(&value.to_le_bytes());
    }

    fn push_u64(out: &mut Vec<u8>, value: u64) {
        out.extend_from_slice(&value.to_le_bytes());
    }
}
