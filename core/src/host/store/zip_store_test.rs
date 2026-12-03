//! STORE 型 zip 读取的单元测试：正常成员 / data descriptor / 名称安全 /
//! 压缩方式 / CRC / ZIP64 / 空文件 / 数量与大小上限。

use super::zip_store::fixtures::{MemberSpec, build_zip, store_zip, zip64_eocd_zip};
use super::zip_store::{ZipEntry, ZipStoreError, read_zip_store};

/// 素材成员名（合法 md5ext）。
const ASSET_NAME: &str = "0123456789abcdef0123456789abcdef.png";
/// 单个成员上限（与实现常量一致，测试独立写死以防实现误改）。
const MEMBER_LIMIT: u32 = 64 * 1024 * 1024;
/// 成员数上限（与实现常量一致）。
const MEMBER_COUNT_LIMIT: usize = 512;

#[test]
fn reads_store_members_with_and_without_data_descriptor() {
    for flags in [0u16, 0x0008] {
        let members = [
            MemberSpec {
                name: "tesslo.json",
                data: b"{}",
                method: 0,
                flags,
                declared_size: None,
                crc: None,
            },
            MemberSpec {
                name: "project.json",
                data: b"{\"targets\":[]}",
                method: 0,
                flags,
                declared_size: None,
                crc: None,
            },
            MemberSpec {
                name: ASSET_NAME,
                data: b"png",
                method: 0,
                flags,
                declared_size: None,
                crc: None,
            },
        ];
        let entries = read_zip_store(&build_zip(&members)).expect("STORE 成员应可读");
        assert_eq!(
            entries,
            vec![
                ZipEntry {
                    name: "tesslo.json".to_string(),
                    data: b"{}".to_vec(),
                },
                ZipEntry {
                    name: "project.json".to_string(),
                    data: b"{\"targets\":[]}".to_vec(),
                },
                ZipEntry {
                    name: ASSET_NAME.to_string(),
                    data: b"png".to_vec(),
                },
            ],
            "flags = {flags:#06x}"
        );
    }
}

#[test]
fn rejects_unsafe_member_names() {
    let cases = [
        "../escape.txt",
        "/etc/passwd",
        "a\\b.txt",
        "a\tb.txt",
        "a\u{1}b.txt",
        "",
        "a//b.txt",
        "C:/x.txt",
        "dir/../../x",
        "assets/",
    ];
    for name in cases {
        let bytes = store_zip(&[(name, b"x")]);
        match read_zip_store(&bytes) {
            Err(ZipStoreError::UnsafeMemberName(rejected)) => {
                assert_eq!(rejected, name, "拒绝的错误名应原样回传");
            }
            other => panic!("成员名 {name:?} 应被拒绝：{other:?}"),
        }
    }
}

#[test]
fn rejects_non_store_compression() {
    let members = [MemberSpec {
        name: "project.json",
        data: b"compressed-bytes",
        method: 8,
        flags: 0,
        declared_size: None,
        crc: None,
    }];
    assert!(matches!(
        read_zip_store(&build_zip(&members)),
        Err(ZipStoreError::UnsupportedCompression(8))
    ));
}

#[test]
fn rejects_crc_mismatch() {
    let members = [MemberSpec {
        crc: Some(0xdead_beef),
        ..MemberSpec::store("project.json", b"abc")
    }];
    assert!(matches!(
        read_zip_store(&build_zip(&members)),
        Err(ZipStoreError::CrcMismatch(name)) if name == "project.json"
    ));
}

#[test]
fn rejects_zip64_eocd() {
    assert!(matches!(
        read_zip_store(&zip64_eocd_zip()),
        Err(ZipStoreError::Zip64Unsupported)
    ));
}

#[test]
fn rejects_empty_input() {
    assert!(matches!(
        read_zip_store(b""),
        Err(ZipStoreError::Malformed(_))
    ));
    // 截断到 EOCD 之前也必须是明确错误，而不是 panic。
    let mut bytes = store_zip(&[("project.json", b"{}")]);
    bytes.truncate(bytes.len() - 8);
    assert!(read_zip_store(&bytes).is_err());
}

#[test]
fn rejects_too_many_members() {
    let names: Vec<String> = (0..=MEMBER_COUNT_LIMIT)
        .map(|index| format!("m{index}.bin"))
        .collect();
    let specs: Vec<MemberSpec<'_>> = names
        .iter()
        .map(|name| MemberSpec::store(name, b""))
        .collect();
    assert!(matches!(
        read_zip_store(&build_zip(&specs)),
        Err(ZipStoreError::TooLarge(_))
    ));
}

#[test]
fn rejects_oversized_member_before_allocating() {
    let members = [MemberSpec {
        declared_size: Some(MEMBER_LIMIT + 1),
        ..MemberSpec::store("big.bin", b"")
    }];
    assert!(matches!(
        read_zip_store(&build_zip(&members)),
        Err(ZipStoreError::TooLarge(_))
    ));
}

#[test]
fn rejects_oversized_total() {
    let names: Vec<String> = (0..5).map(|index| format!("part{index}.bin")).collect();
    let specs: Vec<MemberSpec<'_>> = names
        .iter()
        .map(|name| MemberSpec {
            declared_size: Some(MEMBER_LIMIT),
            ..MemberSpec::store(name, b"")
        })
        .collect();
    assert!(matches!(
        read_zip_store(&build_zip(&specs)),
        Err(ZipStoreError::TooLarge(_))
    ));
}

#[test]
fn rejects_duplicate_member_names() {
    let bytes = store_zip(&[("dup.bin", b"1"), ("dup.bin", b"2")]);
    assert!(matches!(
        read_zip_store(&bytes),
        Err(ZipStoreError::Malformed("成员名重复"))
    ));
}
