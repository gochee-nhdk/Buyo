use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupWriteResult {
    pub success: bool,
    pub path: String,
    pub bytes: usize,
}

fn validate_filename(filename: &str) -> Result<(), String> {
    let trimmed = filename.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
    {
        return Err("Tên file sao lưu không hợp lệ.".to_string());
    }
    if !(trimmed.ends_with(".buyobackup") || trimmed.ends_with(".fmbackup")) {
        return Err("Chỉ hỗ trợ ghi file định dạng .buyobackup hoặc .fmbackup.".to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn pick_backup_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let app_handle = app.clone();
    let selected = tokio::task::spawn_blocking(move || {
        app_handle
            .dialog()
            .file()
            .set_title("Chọn thư mục sao lưu tự động Buyo")
            .blocking_pick_folder()
    })
    .await
    .map_err(|e| format!("Không thể mở hộp thoại chọn thư mục: {e}"))?;

    match selected {
        Some(file_path) => {
            let path_buf = file_path
                .into_path()
                .map_err(|_| "Đường dẫn thư mục không hợp lệ.".to_string())?;
            Ok(Some(path_buf.to_string_lossy().to_string()))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn write_backup_file(
    folder_path: String,
    filename: String,
    content: String,
) -> Result<BackupWriteResult, String> {
    validate_filename(&filename)?;

    let dir = PathBuf::from(folder_path.trim());
    if !dir.exists() || !dir.is_dir() {
        return Err("Thư mục sao lưu không tồn tại hoặc không truy cập được.".to_string());
    }

    let target_path = dir.join(filename.trim());
    let temp_path = dir.join(format!("{}.tmp", filename.trim()));
    let bytes = content.len();

    tokio::task::spawn_blocking(move || -> Result<String, String> {
        fs::write(&temp_path, content.as_bytes())
            .map_err(|e| format!("Không thể ghi file tạm sao lưu: {e}"))?;

        if target_path.exists() {
            let _ = fs::remove_file(&target_path);
        }
        fs::rename(&temp_path, &target_path)
            .map_err(|e| format!("Không thể hoàn tất ghi file sao lưu: {e}"))?;

        Ok(Path::new(&target_path).to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Lỗi tác vụ ghi file nền: {e}"))?
    .map(|path| BackupWriteResult {
        success: true,
        path,
        bytes,
    })
}
