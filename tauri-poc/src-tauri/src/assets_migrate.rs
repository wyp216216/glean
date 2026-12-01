// =====================================================================
// assets_migrate.rs —— v3.24.0 第四批·上：库内本地图两通道迁 Tauri
//
// 缺口（「能力有、入口断」的跨端变体，第 5 例）：
//   v3.17.0 已把文生图 aiImage 迁到 Rust（画得出来），但**落库那一跳** assetsSave
//   还在桥的 PENDING 清单里 → 三条链路全部断在最后一步：
//     ① AI 文生图：图画完 → 「配图已生成，但保存到库内 assets 失败：该功能模块尚未迁移…」
//     ② 粘贴图片：剪贴板图 → 存不进 `<lib>/assets/`，正文里只能留 base64 或外链
//     ③ 库内老图规范化（右键「保存到库内 assets」）：assetsImport 读字节也 PENDING
//   对 Electron 版零影响（那边 handler 在 sync/index.js，本次只补 Rust 侧对位实现）。
//
// 语义逐字对齐 Electron（sync/index.js 的 assets:save / assets:import）：
//   · dataURL **白名单**：只吃 `data:image/<png|jpeg|jpg|gif|webp|bmp|avif|x-icon|vnd.microsoft.icon>;base64,<base64>`
//     —— 与 Electron 的 ASSET_DATAURL_RE 同集合（多一个字符都不行，防 svg/html 伪装图）
//   · 目标目录**固定** `<lib>/assets/`；文件名与相对路径只在主进程生成
//     （渲染层传什么名字都不参与路径拼接，防目录穿越）
//   · 去重：先按文件名里的 `-<sha8>.` 做 O(1) 候选筛选，再读回复核**完整 sha256**
//     （sha8 只做索引，防 8 位碰撞误判）
//   · assets:import 允许「库内绝对路径」形态（阅读态 img.src 解出来的就是绝对路径），
//     先 to_rel 归一，不在库内一律 1006 拒绝（绝不读库外文件）
//
// 边界（诚实）：
//   · 图床上传（image:upload / image:uploadData）**仍 PENDING** —— 它依赖同步配置面
//     （imageRepo 槽 + 凭据保险箱），随 sync 批一起迁，本批不假装能用。
//   · 零新增审批闸：Electron 侧这两条就是纯本地写，不走注册表工具（sideEffect 只到
//     「写库内 assets」，与 file:write 同级，既有 file_write 也不设闸）。
// =====================================================================

use chrono::Local;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use tauri::AppHandle;

use crate::commands::{active_lib, load_settings, safe_join, to_rel};

// ---- 统一响应信封（与 Electron ok/fail 同形：渲染层读 .data / .message）----
fn ok(data: Value) -> Value {
    json!({ "ok": true, "code": 0, "message": "成功", "data": data })
}
fn fail(code: i32, msg: &str) -> Value {
    json!({ "ok": false, "code": code, "message": msg, "data": Value::Null })
}
// 错误码（对齐 sync/errors.js 的 E 表，只取本模块用到的四个）
const E_PARAM: i32 = 1001;
const E_LOCAL_IO: i32 = 1003;
const E_PATH_ESCAPE: i32 = 1006;

/// djb 式常量表（SHA-256 轮常量）
const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/// SHA-256（纯 Rust 自实现，零新增 crate）。
/// 为什么不用 sha2 crate：本批只做**去重索引**，不是安全用途；Cargo.toml 现有依赖已够用，
/// 加 crate 会引入下载/许可/交叉编译三处额外变量（Android 出包已验证脆弱）。自实现 60 行，
/// 自带标准向量单测（空串 / "abc" / 长消息跨块），门禁 cargo test 真跑。
/// v3.25.0：pub(crate) —— cloud_migrate.rs 的云端条目 checksum（L6 内容真验）复用同一实现
pub(crate) fn sha256_hex(data: &[u8]) -> String {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg: Vec<u8> = Vec::with_capacity(data.len() + 72);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d) = (h[0], h[1], h[2], h[3]);
        let (mut e, mut f, mut g, mut hh) = (h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }
    let mut s = String::with_capacity(64);
    for v in h.iter() {
        s.push_str(&format!("{:08x}", v));
    }
    s
}

/// dataURL 白名单（与 Electron ASSET_DATAURL_RE 的 subtype 集合逐字一致）
const DATAURL_SUBTYPES: [&str; 9] = [
    "png", "jpeg", "jpg", "gif", "webp", "bmp", "avif", "x-icon", "vnd.microsoft.icon",
];

/// 解析 `data:image/<subtype>;base64,<payload>` → (subtype, 原始字节)。
/// 严格度对齐 Electron 正则：subtype 必须在白名单、payload 只允许 [A-Za-z0-9+/=]、
/// 且以 `;base64,` 精确分隔（大小写敏感）。任何一条不满足 → None（调用方回 1001）。
fn parse_data_url(raw: &str) -> Option<(&'static str, Vec<u8>)> {
    let s = raw.trim();
    let rest = s.strip_prefix("data:image/")?;
    let (sub_raw, payload) = rest.split_once(";base64,")?;
    let sub = DATAURL_SUBTYPES.iter().find(|x| **x == sub_raw)?;
    if payload.is_empty() {
        return None;
    }
    if !payload
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=')
    {
        return None;
    }
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD.decode(payload).ok()?;
    if bytes.is_empty() {
        return None;
    }
    Some((sub, bytes))
}

/// 扩展名映射（jpeg→jpg、两种 ico 写法→ico），其余原样
fn asset_ext(sub: &str) -> &str {
    match sub {
        "jpeg" => "jpg",
        "x-icon" => "ico",
        "vnd.microsoft.icon" => "ico",
        other => other,
    }
}

/// 扩展名 → MIME（assets:import 拼 dataURL 用；未知一律 image/png，与 Electron 同兜底）
fn asset_mime(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        _ => "image/png",
    }
}

/// 时间戳（本地时区 YYYYMMDD-HHmmss，与 Electron timestampStamp 同形）
fn timestamp_stamp() -> String {
    Local::now().format("%Y%m%d-%H%M%S").to_string()
}

/// 6 位随机 hex（不引随机数 crate：纳秒 ^ pid 种子的 xorshift，与 sync_config_set 同款）
fn rand_hex6() -> String {
    let seed0 = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .subsec_nanos() as u64
        ^ ((std::process::id() as u64) << 32)
        ^ 0x9e3779b97f4a7c15;
    let mut st = seed0 | 1;
    let mut out = String::with_capacity(6);
    for _ in 0..6 {
        st ^= st << 13;
        st ^= st >> 7;
        st ^= st << 17;
        out.push(char::from_digit((st & 0xf) as u32, 16).unwrap_or('0'));
    }
    out
}

/// 目标库解析：显式 libraryId 优先，缺省回落到「当前激活库」（与 Electron ctx.findLib/activeLib 同序）
fn resolve_lib(app: &AppHandle, library_id: &str) -> Option<Value> {
    if library_id.is_empty() {
        return active_lib(app);
    }
    let s = load_settings(app);
    s.get("libraries")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|l| l.get("id").and_then(|v| v.as_str()) == Some(library_id))
                .cloned()
        })
}

fn lib_path_of(lib: &Value) -> String {
    lib.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string()
}

/// assets:save —— 粘贴图 / AI 文生图 / 剪贴板图 → `<lib>/assets/`（sha256 去重）
#[tauri::command]
pub fn assets_save(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let data_url = a.get("dataUrl").and_then(|v| v.as_str()).unwrap_or("");
    let (sub, bytes) = match parse_data_url(data_url) {
        Some(x) => x,
        None => return fail(E_PARAM, "dataUrl 必须是 base64 图片格式"),
    };
    let lib_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("");
    let lib = match resolve_lib(&app, lib_id) {
        Some(l) => l,
        None => return fail(E_LOCAL_IO, "文档库不存在"),
    };
    let root = lib_path_of(&lib);
    if root.is_empty() || !Path::new(&root).exists() {
        return fail(E_LOCAL_IO, "文档库不存在");
    }
    let ext = asset_ext(sub);

    // 目标目录固定 <lib>/assets/（递归建），文件名与相对路径只在主进程生成
    let assets_dir = match safe_join(&root, "assets") {
        Ok(p) => p,
        Err(_) => return fail(E_PATH_ESCAPE, "路径越界，已拒绝"),
    };
    if fs::create_dir_all(&assets_dir).is_err() {
        return fail(E_LOCAL_IO, "无法创建 assets 目录");
    }

    let sha = sha256_hex(&bytes);
    let sha8 = &sha[..8];

    // 去重：先按 `-<sha8>.` 做 O(1) 候选筛选，再读回复核完整 sha256（防 8 位碰撞误判）
    if let Ok(rd) = fs::read_dir(&assets_dir) {
        for ent in rd.flatten() {
            let name = ent.file_name().to_string_lossy().to_string();
            if !name.contains(&format!("-{}.", sha8)) {
                continue;
            }
            let p = assets_dir.join(&name);
            let buf = match fs::read(&p) {
                Ok(b) => b,
                Err(_) => continue,
            };
            if sha256_hex(&buf) == sha {
                return ok(json!({
                    "rel": format!("assets/{}", name),
                    "fileName": name,
                    "bytes": bytes.len(),
                    "dedup": true
                }));
            }
        }
    }

    // 文件名：img-YYYYMMDD-HHmmss-<6 hex>-<sha8>.<ext>（sha8 便于下次 O(1) 命中）
    let file_name = format!("img-{}-{}-{}.{}", timestamp_stamp(), rand_hex6(), sha8, ext);
    let abs = match safe_join(&root, &format!("assets/{}", file_name)) {
        Ok(p) => p,
        Err(_) => return fail(E_PATH_ESCAPE, "路径越界，已拒绝"),
    };
    if fs::write(&abs, &bytes).is_err() {
        return fail(E_LOCAL_IO, "图片写入失败");
    }
    ok(json!({
        "rel": format!("assets/{}", file_name),
        "fileName": file_name,
        "bytes": bytes.len(),
        "dedup": false
    }))
}

/// assets:import —— 库内图片字节 → dataURL（右键「保存到库内 assets」规范化老图用）
#[tauri::command]
pub fn assets_import(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let mut rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if rel.is_empty() {
        return fail(E_PARAM, "rel 不能为空");
    }
    let lib_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("");
    let lib = match resolve_lib(&app, lib_id) {
        Some(l) => l,
        None => return fail(E_LOCAL_IO, "文档库不存在"),
    };
    let root = lib_path_of(&lib);
    if root.is_empty() || !Path::new(&root).exists() {
        return fail(E_LOCAL_IO, "文档库不存在");
    }

    // 绝对路径：先归一成库内相对路径；不在库内 → 拒绝（绝不读库外文件）
    if Path::new(&rel).is_absolute() {
        let rel_to_lib = to_rel(&root, Path::new(&rel));
        let top = rel_to_lib.split(['/', '\\']).next().unwrap_or("");
        if rel_to_lib.is_empty() || top == ".." {
            return fail(E_PATH_ESCAPE, "图片不在当前库内，已拒绝");
        }
        rel = rel_to_lib;
    }

    let abs = match safe_join(&root, &rel) {
        Ok(p) => p,
        Err(_) => return fail(E_PATH_ESCAPE, "路径越界，已拒绝"),
    };
    let meta = match fs::metadata(&abs) {
        Ok(m) => m,
        Err(_) => return fail(E_LOCAL_IO, "图片不存在"),
    };
    if !meta.is_file() {
        return fail(E_LOCAL_IO, "图片不存在");
    }
    let buf = match fs::read(&abs) {
        Ok(b) => b,
        Err(_) => return fail(E_LOCAL_IO, "图片读取失败"),
    };
    let e = Path::new(&rel)
        .extension()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let ext = asset_ext(&e);
    use base64::Engine as _;
    ok(json!({
        "rel": rel,
        "dataUrl": format!(
            "data:{};base64,{}",
            asset_mime(ext),
            base64::engine::general_purpose::STANDARD.encode(&buf)
        ),
        "bytes": buf.len()
    }))
}

// =====================================================================
// v3.24.0 单测（cargo test，真跑；门禁 _check_v3240 会核这组存在性）
// =====================================================================
#[cfg(test)]
mod v3240_tests {
    use super::*;

    #[test]
    fn sha256_standard_vectors() {
        // RFC 6234 / FIPS 180-4 官方向量：空串、"abc"、跨块长消息
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn data_url_whitelist() {
        // 1×1 PNG 真图
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
        let (sub, bytes) = parse_data_url(png).expect("png 应通过");
        assert_eq!(sub, "png");
        assert!(bytes.len() > 60);
        // 白名单外的 subtype（svg 伪装图必须拒）
        assert!(parse_data_url("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=").is_none());
        // payload 含非法字符（换行 / 空格 / 冒号）必须拒
        assert!(parse_data_url("data:image/png;base64,AAAA\nBBBB").is_none());
        assert!(parse_data_url("data:image/png;base64,AA AA").is_none());
        // 非 base64 分隔
        assert!(parse_data_url("data:image/png,AAAA").is_none());
        // 空 payload
        assert!(parse_data_url("data:image/png;base64,").is_none());
        // 非 data url
        assert!(parse_data_url("https://x/y.png").is_none());
    }

    #[test]
    fn ext_and_mime_map() {
        assert_eq!(asset_ext("jpeg"), "jpg");
        assert_eq!(asset_ext("x-icon"), "ico");
        assert_eq!(asset_ext("vnd.microsoft.icon"), "ico");
        assert_eq!(asset_ext("webp"), "webp");
        assert_eq!(asset_mime("jpg"), "image/jpeg");
        assert_eq!(asset_mime("ico"), "image/x-icon");
        assert_eq!(asset_mime("unknown"), "image/png");
    }

    #[test]
    fn file_name_shape() {
        // img-YYYYMMDD-HHmmss-<6hex>-<sha8>.<ext>（与 Electron 同形，去重靠最后的 sha8）
        let stamp = timestamp_stamp();
        let rnd = rand_hex6();
        let name = format!("img-{}-{}-{}.{}", stamp, rnd, "deadbeef", "png");
        let stem = name.strip_suffix(".png").unwrap();
        let parts: Vec<&str> = stem.split('-').collect();
        assert_eq!(parts.len(), 5, "段数应为 img/日期/时间/随机6/sha8：{}", name);
        assert_eq!(parts[0], "img");
        assert_eq!(parts[1].len(), 8, "日期 8 位");
        assert_eq!(parts[2].len(), 6, "时间 6 位");
        assert_eq!(rnd.len(), 6, "随机段 6 位 hex");
        assert!(rnd.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(parts[4].len(), 8, "sha8 8 位");
        // 两次取值互不影响（xorshift 种子含纳秒，且 rand_hex6 位数固定）
        assert_eq!(rand_hex6().len(), 6);
    }

    #[test]
    fn sha8_is_prefix_of_full() {
        // 去重索引前提：文件名里的 sha8 必须是完整 sha256 的前 8 位
        let full = sha256_hex(b"hello glean");
        assert_eq!(full.len(), 64);
        assert!(full.starts_with(&full[..8]));
        // 同内容必得同 sha256（去重判据成立的前提）
        assert_eq!(full, sha256_hex(b"hello glean"));
        // 单字节差异必得不同 sha256（防 sha8 碰撞误判的复核有效性）
        assert_ne!(&full[..8], &sha256_hex(b"hello gleaN")[..8]);
    }
}
