use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const MAX_DOWNLOAD_BYTES: usize = 150 * 1024 * 1024; // 150 MB safety cap

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSaveResult {
    pub saved: bool,
    pub cancelled: bool,
    pub path: Option<String>,
    pub bytes: usize,
}

pub fn sanitize_download_filename(raw: &str) -> String {
    let base = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();

    let mut cleaned = String::with_capacity(base.len());
    for ch in base.chars() {
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }

    let cleaned = cleaned.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        "buyo-file".to_string()
    } else {
        cleaned.to_string()
    }
}

fn extract_clean_extension(filename: &str) -> Option<String> {
    let ext = Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())?
        .trim()
        .to_ascii_lowercase();
    if ext.is_empty() || ext.len() > 16 || !ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    Some(ext)
}

pub fn is_safe_preview_extension(filename: &str) -> bool {
    let Some(ext) = extract_clean_extension(filename) else {
        return false;
    };
    matches!(
        ext.as_str(),
        "pdf"
            | "xlsx"
            | "xls"
            | "csv"
            | "docx"
            | "doc"
            | "pptx"
            | "ppt"
            | "txt"
            | "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "gif"
            | "bmp"
    )
}

pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(input.len() / 4 * 3);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    let mut seen_padding = false;

    for byte in input.bytes() {
        if byte.is_ascii_whitespace() {
            continue;
        }
        if byte == b'=' {
            seen_padding = true;
            continue;
        }
        if seen_padding {
            return Err("Dữ liệu tệp mã hóa Base64 không hợp lệ.".to_string());
        }
        let val: u32 = match byte {
            b'A'..=b'Z' => (byte - b'A') as u32,
            b'a'..=b'z' => (byte - b'a' + 26) as u32,
            b'0'..=b'9' => (byte - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            _ => return Err("Dữ liệu tệp chứa ký tự Base64 không hợp lệ.".to_string()),
        };

        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
            if out.len() > MAX_DOWNLOAD_BYTES {
                return Err("Kích thước tệp vượt quá giới hạn cho phép (150 MB).".to_string());
            }
        }
    }

    Ok(out)
}

fn write_bytes_atomically(target_path: &Path, bytes: &[u8]) -> Result<(), String> {
    let file_name = target_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("buyo-file");
    let temp_path = target_path.with_file_name(format!(".{file_name}.buyo.tmp"));

    if fs::write(&temp_path, bytes).is_ok() {
        if target_path.exists() {
            let _ = fs::remove_file(target_path);
        }
        if fs::rename(&temp_path, target_path).is_ok() {
            return Ok(());
        }
        let _ = fs::remove_file(&temp_path);
    }

    fs::write(target_path, bytes).map_err(|e| format!("Không thể lưu tệp xuống máy: {e}"))
}

#[tauri::command]
pub async fn save_downloaded_file(
    app: tauri::AppHandle,
    filename: String,
    content_base64: String,
) -> Result<DesktopSaveResult, String> {
    let safe_name = sanitize_download_filename(&filename);
    let ext = extract_clean_extension(&safe_name);
    let bytes = decode_base64(&content_base64)?;
    let byte_len = bytes.len();

    let app_handle = app.clone();
    let dialog_name = safe_name.clone();
    let selected = tokio::task::spawn_blocking(move || {
        let mut builder = app_handle
            .dialog()
            .file()
            .set_title("Lưu tệp từ Buyo")
            .set_file_name(&dialog_name);

        if let Ok(downloads_dir) = app_handle.path().download_dir() {
            if downloads_dir.exists() {
                builder = builder.set_directory(downloads_dir);
            }
        }

        if let Some(ext_str) = ext.as_deref() {
            let filter_label = format!("Tệp .{}", ext_str.to_ascii_uppercase());
            builder = builder.add_filter(filter_label, &[ext_str]);
        }

        builder.blocking_save_file()
    })
    .await
    .map_err(|e| format!("Không thể mở hộp thoại lưu tệp: {e}"))?;

    let Some(file_path) = selected else {
        return Ok(DesktopSaveResult {
            saved: false,
            cancelled: true,
            path: None,
            bytes: 0,
        });
    };

    let target_path: PathBuf = file_path
        .into_path()
        .map_err(|_| "Đường dẫn lưu tệp không hợp lệ.".to_string())?;

    let saved_path = tokio::task::spawn_blocking(move || -> Result<String, String> {
        write_bytes_atomically(&target_path, &bytes)?;
        Ok(target_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Lỗi tác vụ lưu tệp nền: {e}"))??;

    Ok(DesktopSaveResult {
        saved: true,
        cancelled: false,
        path: Some(saved_path),
        bytes: byte_len,
    })
}

#[tauri::command]
pub async fn open_local_blob_file(
    app: tauri::AppHandle,
    filename: String,
    content_base64: String,
) -> Result<DesktopSaveResult, String> {
    let safe_name = sanitize_download_filename(&filename);
    if !is_safe_preview_extension(&safe_name) {
        return save_downloaded_file(app, safe_name, content_base64).await;
    }

    let bytes = decode_base64(&content_base64)?;
    let byte_len = bytes.len();

    let preview_dir = std::env::temp_dir().join("buyo-preview");
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let target_path = preview_dir.join(format!("{ts}_{safe_name}"));

    let written_path = tokio::task::spawn_blocking(move || -> Result<String, String> {
        fs::create_dir_all(&preview_dir)
            .map_err(|e| format!("Không thể tạo thư mục tạm để mở tệp: {e}"))?;
        write_bytes_atomically(&target_path, &bytes)?;
        Ok(target_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Lỗi chuẩn bị tệp xem trước: {e}"))??;

    app.opener()
        .open_path(&written_path, None::<&str>)
        .map_err(|e| format!("Không thể mở tệp bằng ứng dụng mặc định trên máy: {e}"))?;

    Ok(DesktopSaveResult {
        saved: true,
        cancelled: false,
        path: Some(written_path),
        bytes: byte_len,
    })
}

#[cfg(test)]
mod tests {
    use super::{decode_base64, is_safe_preview_extension, sanitize_download_filename};

    #[test]
    fn sanitizes_filenames_and_blocks_traversal() {
        assert_eq!(
            sanitize_download_filename("../../Windows/System32/evil.xlsx"),
            "evil.xlsx"
        );
        assert_eq!(
            sanitize_download_filename("Buyo: Báo cáo <Q4>?.xlsx"),
            "Buyo_ Báo cáo _Q4__.xlsx"
        );
        assert_eq!(sanitize_download_filename("   ...  "), "buyo-file");
        assert_eq!(
            sanitize_download_filename("Buyo_Backup_2026-12-22.buyobackup"),
            "Buyo_Backup_2026-12-22.buyobackup"
        );
    }

    #[test]
    fn decodes_valid_base64_and_rejects_invalid() {
        assert_eq!(decode_base64("").unwrap(), Vec::<u8>::new());
        assert_eq!(decode_base64("SGVsbG8gQnV5bw==").unwrap(), b"Hello Buyo");
        assert_eq!(decode_base64("SGVs\nbG8g\r\nQnV5bw==").unwrap(), b"Hello Buyo");
        assert!(decode_base64("not@valid!base64").is_err());
    }

    #[test]
    fn preview_extension_allowlist_blocks_executables() {
        assert!(is_safe_preview_extension("PO-12345.pdf"));
        assert!(is_safe_preview_extension("Buyo_LienKet.xlsx"));
        assert!(is_safe_preview_extension("invoice.PNG"));
        assert!(!is_safe_preview_extension("payload.exe"));
        assert!(!is_safe_preview_extension("script.ps1"));
        assert!(!is_safe_preview_extension("invoice.pdf.bat"));
        assert!(!is_safe_preview_extension("no_extension"));
    }
}
