//! 素材命名：`<32 位小写 md5>.<扩展名>`。
//!
//! 扩展名只允许小写字母与数字，长度 1..=8：Scratch 的素材类型是
//! `svg` / `png` / `jpg` / `jpeg` / `gif` / `wav` / `mp3` / `json` 等短
//! 后缀；放宽到任意字符串会把路径注入带进素材目录。

use md5::{Digest, Md5};

/// 素材名的固定长度前缀（32 位小写十六进制）。
const MD5_HEX_LEN: usize = 32;

/// 素材名的最大长度（md5 + `.` + 8 位扩展名）。
const MAX_NAME_LEN: usize = MD5_HEX_LEN + 1 + 8;

/// 计算字节的 md5 十六进制串（小写）。
///
/// @param bytes - 素材字节。
/// @returns 32 位小写十六进制串。
pub fn md5_hex(bytes: &[u8]) -> String {
    let digest = Md5::digest(bytes);
    let mut out = String::with_capacity(MD5_HEX_LEN);
    for byte in digest {
        out.push(char::from_digit(u32::from(byte >> 4), 16).unwrap_or('0'));
        out.push(char::from_digit(u32::from(byte & 0x0f), 16).unwrap_or('0'));
    }
    out
}

/// 判断扩展名是否合法。
///
/// @param extension - 不含点号的扩展名。
/// @returns 1..=8 位小写字母或数字时为 true。
fn is_valid_extension(extension: &str) -> bool {
    !extension.is_empty()
        && extension.len() <= 8
        && extension
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
}

/// 判断素材名是否合法。
///
/// @param name - 素材名（如 `cd21514d0531fdffb22204e0ec5ed84a.svg`）。
/// @returns 形如 `<32 位小写 md5>.<1..8 位小写扩展名>` 时为 true。
pub fn is_valid_name(name: &str) -> bool {
    if name.len() > MAX_NAME_LEN {
        return false;
    }
    let Some((stem, extension)) = name.rsplit_once('.') else {
        return false;
    };
    stem.len() == MD5_HEX_LEN
        && stem
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        && is_valid_extension(extension)
}

/// 按内容与扩展名生成素材名。
///
/// @param bytes - 素材字节。
/// @param extension - 不含点号的扩展名。
/// @returns 素材名；扩展名非法时为错误。
pub fn name_for(bytes: &[u8], extension: &str) -> Result<String, super::AssetError> {
    let extension = extension.trim_start_matches('.').to_ascii_lowercase();
    if !is_valid_extension(&extension) {
        return Err(super::AssetError::InvalidExtension(extension));
    }
    Ok(format!("{}.{}", md5_hex(bytes), extension))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn md5_matches_known_vector() {
        assert_eq!(md5_hex(b""), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(md5_hex(b"abc"), "900150983cd24fb0d6963f7d28e17f72");
    }

    #[test]
    fn name_for_normalizes_extension() {
        let name = name_for(b"abc", ".PNG").expect("合法扩展名");
        assert_eq!(name, "900150983cd24fb0d6963f7d28e17f72.png");
        assert!(is_valid_name(&name));
    }

    #[test]
    fn name_for_rejects_bad_extension() {
        assert!(name_for(b"abc", "").is_err());
        assert!(name_for(b"abc", "p n g").is_err());
        assert!(name_for(b"abc", "abcdefghi").is_err());
    }

    #[test]
    fn valid_names_are_strict() {
        assert!(is_valid_name("cd21514d0531fdffb22204e0ec5ed84a.svg"));
        assert!(is_valid_name("00000000000000000000000000000000.wav"));
        assert!(!is_valid_name("CD21514D0531FDFFB22204E0EC5ED84A.svg"));
        assert!(!is_valid_name("cd21514d0531fdffb22204e0ec5ed84a"));
        assert!(!is_valid_name("cd21514d0531fdffb22204e0ec5ed84a.SVG"));
        assert!(!is_valid_name("../cd21514d0531fdffb22204e0ec5ed84a.svg"));
        assert!(!is_valid_name("cd21514d0531fdffb22204e0ec5ed84a.sv/g"));
    }
}
