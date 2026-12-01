use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{hash_map::DefaultHasher, HashMap};
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, UNIX_EPOCH};
use tauri::Emitter;
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

struct OwnWriteTracker(Arc<Mutex<HashMap<String, u64>>>);

fn hash_str(s: &str) -> u64 {
    let mut h = DefaultHasher::new();
    s.hash(&mut h);
    h.finish()
}

fn scan_storage_hashes(base: &Path) -> (HashMap<String, u64>, Option<u64>) {
    let mut boards = HashMap::new();
    if let Ok(entries) = fs::read_dir(base) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() && path.extension().and_then(|e| e.to_str()) == Some("canvas") {
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    if let Ok(content) = fs::read_to_string(&path) {
                        boards.insert(stem.to_string(), hash_str(&content));
                    }
                }
            }
        }
    }
    let settings_hash = fs::read_to_string(base.join("settings.json"))
        .ok()
        .map(|s| hash_str(&s));
    (boards, settings_hash)
}

#[derive(Debug, Default, PartialEq, Eq)]
struct StorageDiff {
    list_changed: bool,
    changed_boards: Vec<String>,
    settings_changed: bool,
}

fn diff_storage_hashes(
    prev_boards: &HashMap<String, u64>,
    next_boards: &HashMap<String, u64>,
    prev_settings: Option<u64>,
    next_settings: Option<u64>,
    own_writes: &HashMap<String, u64>,
) -> StorageDiff {
    let mut diff = StorageDiff::default();
    if prev_boards.len() != next_boards.len()
        || prev_boards.keys().any(|k| !next_boards.contains_key(k))
    {
        diff.list_changed = true;
    }
    for (id, &h) in next_boards {
        if prev_boards.get(id) != Some(&h) && own_writes.get(id) != Some(&h) {
            diff.changed_boards.push(id.clone());
        }
    }
    if prev_settings != next_settings {
        if let Some(sh) = next_settings {
            if own_writes.get("__settings__") != Some(&sh) {
                diff.settings_changed = true;
            }
        }
    }
    diff
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardMeta {
    pub id: String,
    pub name: String,
    pub path: String,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub board_id: String,
    pub board_name: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAsset {
    pub relative_path: String,
    pub absolute_path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPathInfo {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub extension: String,
    pub is_image: bool,
}

fn default_storage_dir() -> Result<PathBuf, String> {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .map_err(|_| "Could not resolve user home directory".to_string())?;
    let dir = PathBuf::from(home).join("Documents").join("Slate");
    ensure_storage_dirs(&dir)?;
    Ok(dir)
}

fn ensure_storage_dirs(base: &Path) -> Result<(), String> {
    fs::create_dir_all(base).map_err(|e| format!("Failed to create Slate directory: {e}"))?;
    fs::create_dir_all(base.join("assets"))
        .map_err(|e| format!("Failed to create assets directory: {e}"))?;
    Ok(())
}

pub fn sanitize_board_name(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => ' ',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "Untitled".to_string()
    } else {
        trimmed.chars().take(80).collect()
    }
}

fn board_file_path(base: &Path, board_id: &str) -> Result<PathBuf, String> {
    let safe = sanitize_board_name(board_id);
    if safe != board_id.trim() && board_id.contains("..") {
        return Err("Invalid board id".to_string());
    }
    Ok(base.join(format!("{safe}.canvas")))
}

fn empty_board_json() -> String {
    serde_json::to_string_pretty(&serde_json::json!({
        "nodes": [],
        "edges": [],
        "slate": {
            "strokes": [],
            "viewport": { "x": 0, "y": 0, "scale": 1 }
        }
    }))
    .unwrap_or_else(|_| "{\"nodes\":[],\"edges\":[]}".to_string())
}

fn file_updated_at(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn list_boards_in(base: &Path) -> Result<Vec<BoardMeta>, String> {
    ensure_storage_dirs(base)?;
    let mut boards = Vec::new();
    let entries = fs::read_dir(base).map_err(|e| format!("Failed to read Slate folder: {e}"))?;

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() && path.extension().and_then(|e| e.to_str()) == Some("canvas") {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                boards.push(BoardMeta {
                    id: stem.to_string(),
                    name: stem.to_string(),
                    path: path.to_string_lossy().to_string(),
                    updated_at: file_updated_at(&path),
                });
            }
        }
    }

    if boards.is_empty() {
        let starter = create_board_in(base, "Untitled Board")?;
        boards.push(starter);
    }

    boards.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| a.name.cmp(&b.name)));
    Ok(boards)
}

fn create_board_in(base: &Path, requested_name: &str) -> Result<BoardMeta, String> {
    ensure_storage_dirs(base)?;
    let base_name = sanitize_board_name(requested_name);
    let mut candidate = base_name.clone();
    let mut idx = 2u32;
    while base.join(format!("{candidate}.canvas")).exists() {
        candidate = format!("{base_name} {idx}");
        idx += 1;
    }
    let path = base.join(format!("{candidate}.canvas"));
    fs::write(&path, empty_board_json()).map_err(|e| format!("Failed to create board: {e}"))?;
    Ok(BoardMeta {
        id: candidate.clone(),
        name: candidate,
        path: path.to_string_lossy().to_string(),
        updated_at: file_updated_at(&path),
    })
}

fn load_board_in(base: &Path, board_id: &str) -> Result<String, String> {
    let path = board_file_path(base, board_id)?;
    fs::read_to_string(&path).map_err(|e| format!("Failed to load board '{board_id}': {e}"))
}

fn save_board_in(base: &Path, board_id: &str, json_content: &str) -> Result<(), String> {
    ensure_storage_dirs(base)?;
    let parsed: Value =
        serde_json::from_str(json_content).map_err(|e| format!("Invalid canvas JSON: {e}"))?;
    let pretty =
        serde_json::to_string_pretty(&parsed).map_err(|e| format!("Failed to format JSON: {e}"))?;
    let path = board_file_path(base, board_id)?;
    let tmp_path = base.join(format!(".{}.canvas.tmp", sanitize_board_name(board_id)));
    fs::write(&tmp_path, pretty).map_err(|e| format!("Failed to write temp board: {e}"))?;
    fs::rename(&tmp_path, &path).map_err(|e| format!("Failed to commit board save: {e}"))?;
    Ok(())
}

fn rename_board_in(base: &Path, old_id: &str, new_name: &str) -> Result<BoardMeta, String> {
    let old_path = board_file_path(base, old_id)?;
    if !old_path.exists() {
        return Err(format!("Board '{old_id}' does not exist"));
    }
    let safe_new = sanitize_board_name(new_name);
    let new_path = base.join(format!("{safe_new}.canvas"));
    if new_path != old_path && new_path.exists() {
        return Err(format!("A board named '{safe_new}' already exists"));
    }
    if new_path != old_path {
        fs::rename(&old_path, &new_path).map_err(|e| format!("Failed to rename board: {e}"))?;
    }
    Ok(BoardMeta {
        id: safe_new.clone(),
        name: safe_new,
        path: new_path.to_string_lossy().to_string(),
        updated_at: file_updated_at(&new_path),
    })
}

fn delete_board_in(base: &Path, board_id: &str) -> Result<(), String> {
    let path = board_file_path(base, board_id)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("Failed to delete board: {e}"))?;
    }
    Ok(())
}

fn load_settings_in(base: &Path) -> Result<String, String> {
    ensure_storage_dirs(base)?;
    let path = base.join("settings.json");
    if !path.exists() {
        return Ok("{}".to_string());
    }
    fs::read_to_string(&path).map_err(|e| format!("Failed to read settings.json: {e}"))
}

fn save_settings_in(base: &Path, json_content: &str) -> Result<(), String> {
    ensure_storage_dirs(base)?;
    let parsed: Value =
        serde_json::from_str(json_content).map_err(|e| format!("Invalid settings JSON: {e}"))?;
    let pretty =
        serde_json::to_string_pretty(&parsed).map_err(|e| format!("Failed to format JSON: {e}"))?;
    let path = base.join("settings.json");
    let tmp = base.join(".settings.json.tmp");
    fs::write(&tmp, pretty).map_err(|e| format!("Failed to write temp settings: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Failed to commit settings save: {e}"))?;
    Ok(())
}

fn search_boards_in(base: &Path, query: &str) -> Result<Vec<SearchHit>, String> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let boards = list_boards_in(base)?;
    let mut hits = Vec::new();

    for board in boards {
        if board.name.to_lowercase().contains(&q) {
            hits.push(SearchHit {
                board_id: board.id.clone(),
                board_name: board.name.clone(),
                snippet: format!("Board: {}", board.name),
            });
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&board.path) {
            if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                let mut matched = false;
                if let Some(nodes) = val.get("nodes").and_then(|n| n.as_array()) {
                    for node in nodes {
                        for key in ["text", "file", "url", "label", "boardTarget"] {
                            if let Some(s) = node.get(key).and_then(|v| v.as_str()) {
                                if s.to_lowercase().contains(&q) {
                                    let snippet: String =
                                        s.replace('\n', " ").chars().take(72).collect();
                                    hits.push(SearchHit {
                                        board_id: board.id.clone(),
                                        board_name: board.name.clone(),
                                        snippet,
                                    });
                                    matched = true;
                                    break;
                                }
                            }
                        }
                        if matched {
                            break;
                        }
                    }
                }
                if !matched {
                    if let Some(edges) = val.get("edges").and_then(|e| e.as_array()) {
                        for edge in edges {
                            if let Some(lbl) = edge.get("label").and_then(|v| v.as_str()) {
                                if lbl.to_lowercase().contains(&q) {
                                    hits.push(SearchHit {
                                        board_id: board.id.clone(),
                                        board_name: board.name.clone(),
                                        snippet: lbl.chars().take(72).collect(),
                                    });
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    Ok(hits)
}

fn clean_image_ext(ext: &str) -> String {
    let lower = ext.trim().trim_start_matches('.').to_lowercase();
    match lower.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" => lower,
        _ => "png".to_string(),
    }
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext.to_lowercase().as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => "image/png",
    }
}

fn save_image_asset_in(base: &Path, base64_data: &str, ext: &str) -> Result<SavedAsset, String> {
    ensure_storage_dirs(base)?;
    let cleaned_b64 = base64_data
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(base64_data);
    let bytes = BASE64
        .decode(cleaned_b64)
        .map_err(|e| format!("Invalid base64 image data: {e}"))?;
    let safe_ext = clean_image_ext(ext);
    let filename = format!("{}.{safe_ext}", Uuid::new_v4());
    let abs = base.join("assets").join(&filename);
    fs::write(&abs, bytes).map_err(|e| format!("Failed to save image asset: {e}"))?;
    Ok(SavedAsset {
        relative_path: format!("assets/{filename}"),
        absolute_path: abs.to_string_lossy().to_string(),
        name: filename,
    })
}

fn import_image_file_in(base: &Path, source_path: &str) -> Result<SavedAsset, String> {
    ensure_storage_dirs(base)?;
    let src = Path::new(source_path);
    if !src.is_file() {
        return Err(format!("Image file not found: {source_path}"));
    }
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("png");
    let safe_ext = clean_image_ext(ext);
    let filename = format!("{}.{safe_ext}", Uuid::new_v4());
    let orig_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&filename)
        .to_string();
    let dest = base.join("assets").join(&filename);
    fs::copy(src, &dest).map_err(|e| format!("Failed to copy image into assets: {e}"))?;
    Ok(SavedAsset {
        relative_path: format!("assets/{filename}"),
        absolute_path: dest.to_string_lossy().to_string(),
        name: orig_name,
    })
}

fn resolve_asset_path_in(base: &Path, relative_path: &str) -> Result<PathBuf, String> {
    let rel = Path::new(relative_path);
    let mut abs = base.to_path_buf();
    for comp in rel.components() {
        match comp {
            Component::Normal(seg) => abs.push(seg),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("Invalid asset path".to_string());
            }
        }
    }
    if !abs.exists() {
        return Err(format!("Asset not found: {relative_path}"));
    }
    Ok(abs)
}

fn read_image_data_url_in(base: &Path, relative_path: &str) -> Result<String, String> {
    let abs = resolve_asset_path_in(base, relative_path)?;
    let bytes = fs::read(&abs).map_err(|e| format!("Failed to read image asset: {e}"))?;
    let ext = abs.extension().and_then(|e| e.to_str()).unwrap_or("png");
    let mime = mime_for_ext(ext);
    Ok(format!("data:{mime};base64,{}", BASE64.encode(bytes)))
}

fn is_image_extension(ext: &str) -> bool {
    matches!(
        ext.to_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg"
    )
}

pub fn validate_local_path(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    if !p.exists() {
        return Err(format!("Path does not exist: {path}"));
    }
    Ok(p)
}

pub fn inspect_path_impl(path: &str) -> Result<LocalPathInfo, String> {
    let p = validate_local_path(path)?;
    let is_dir = p.is_dir();
    let name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(path)
        .to_string();
    let extension = if is_dir {
        String::new()
    } else {
        p.extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase()
    };
    let is_image = !is_dir && is_image_extension(&extension);
    Ok(LocalPathInfo {
        path: p.to_string_lossy().to_string(),
        name,
        is_dir,
        extension,
        is_image,
    })
}

pub fn validate_web_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        Ok(trimmed.to_string())
    } else {
        Err("Only http:// and https:// URLs are allowed".to_string())
    }
}

fn file_path_to_string(fp: FilePath) -> Option<String> {
    fp.into_path()
        .ok()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn get_storage_dir() -> Result<String, String> {
    Ok(default_storage_dir()?.to_string_lossy().to_string())
}

#[tauri::command]
fn list_boards() -> Result<Vec<BoardMeta>, String> {
    list_boards_in(&default_storage_dir()?)
}

#[tauri::command]
fn create_board(name: String) -> Result<BoardMeta, String> {
    create_board_in(&default_storage_dir()?, &name)
}

#[tauri::command]
fn load_board(board_id: String) -> Result<String, String> {
    load_board_in(&default_storage_dir()?, &board_id)
}

#[tauri::command]
fn save_board(
    state: tauri::State<'_, OwnWriteTracker>,
    board_id: String,
    json_content: String,
) -> Result<(), String> {
    let base = default_storage_dir()?;
    let parsed: Value =
        serde_json::from_str(&json_content).map_err(|e| format!("Invalid canvas JSON: {e}"))?;
    let pretty =
        serde_json::to_string_pretty(&parsed).map_err(|e| format!("Failed to format JSON: {e}"))?;
    if let Ok(mut map) = state.0.lock() {
        map.insert(sanitize_board_name(&board_id), hash_str(&pretty));
    }
    save_board_in(&base, &board_id, &pretty)
}

#[tauri::command]
fn rename_board(old_id: String, new_name: String) -> Result<BoardMeta, String> {
    rename_board_in(&default_storage_dir()?, &old_id, &new_name)
}

#[tauri::command]
fn delete_board(board_id: String) -> Result<(), String> {
    delete_board_in(&default_storage_dir()?, &board_id)
}

#[tauri::command]
fn load_settings() -> Result<String, String> {
    load_settings_in(&default_storage_dir()?)
}

#[tauri::command]
fn save_settings(
    state: tauri::State<'_, OwnWriteTracker>,
    json_content: String,
) -> Result<(), String> {
    let base = default_storage_dir()?;
    let parsed: Value =
        serde_json::from_str(&json_content).map_err(|e| format!("Invalid settings JSON: {e}"))?;
    let pretty =
        serde_json::to_string_pretty(&parsed).map_err(|e| format!("Failed to format JSON: {e}"))?;
    if let Ok(mut map) = state.0.lock() {
        map.insert("__settings__".to_string(), hash_str(&pretty));
    }
    save_settings_in(&base, &pretty)
}

#[tauri::command]
fn search_boards(query: String) -> Result<Vec<SearchHit>, String> {
    search_boards_in(&default_storage_dir()?, &query)
}

#[tauri::command]
fn save_image_asset(base64_data: String, ext: String) -> Result<SavedAsset, String> {
    save_image_asset_in(&default_storage_dir()?, &base64_data, &ext)
}

#[tauri::command]
fn import_image_file(source_path: String) -> Result<SavedAsset, String> {
    import_image_file_in(&default_storage_dir()?, &source_path)
}

#[tauri::command]
fn resolve_asset_path(relative_path: String) -> Result<String, String> {
    Ok(resolve_asset_path_in(&default_storage_dir()?, &relative_path)?
        .to_string_lossy()
        .to_string())
}

#[tauri::command]
fn read_image_data_url(relative_path: String) -> Result<String, String> {
    read_image_data_url_in(&default_storage_dir()?, &relative_path)
}

#[tauri::command]
fn inspect_local_path(path: String) -> Result<LocalPathInfo, String> {
    inspect_path_impl(&path)
}

#[tauri::command]
async fn pick_local_files(app: tauri::AppHandle) -> Result<Vec<LocalPathInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app
            .dialog()
            .file()
            .set_title("Select File(s) for Slate")
            .blocking_pick_files();
        let Some(files) = picked else {
            return Ok(Vec::new());
        };
        let mut results = Vec::new();
        for fp in files {
            if let Some(p) = file_path_to_string(fp) {
                if let Ok(info) = inspect_path_impl(&p) {
                    results.push(info);
                }
            }
        }
        Ok(results)
    })
    .await
    .map_err(|e| format!("File dialog task failed: {e}"))?
}

#[tauri::command]
async fn pick_local_folder(app: tauri::AppHandle) -> Result<Option<LocalPathInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app
            .dialog()
            .file()
            .set_title("Select Folder for Slate")
            .blocking_pick_folder();
        let Some(fp) = picked else {
            return Ok(None);
        };
        if let Some(p) = file_path_to_string(fp) {
            return Ok(Some(inspect_path_impl(&p)?));
        }
        Ok(None)
    })
    .await
    .map_err(|e| format!("Folder dialog task failed: {e}"))?
}

#[tauri::command]
async fn pick_image_files(app: tauri::AppHandle) -> Result<Vec<SavedAsset>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app
            .dialog()
            .file()
            .set_title("Select Image(s) for Slate")
            .add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"])
            .blocking_pick_files();
        let Some(files) = picked else {
            return Ok(Vec::new());
        };
        let base = default_storage_dir()?;
        let mut assets = Vec::new();
        for fp in files {
            if let Some(p) = file_path_to_string(fp) {
                assets.push(import_image_file_in(&base, &p)?);
            }
        }
        Ok(assets)
    })
    .await
    .map_err(|e| format!("Image dialog task failed: {e}"))?
}

#[tauri::command]
fn open_local_path(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let validated = validate_local_path(&path)?;
    app.opener()
        .open_path(validated.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| format!("Failed to open path: {e}"))
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    let validated = validate_local_path(&path)?;
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(format!("/select,{}", validated.to_string_lossy()))
            .spawn()
            .map_err(|e| format!("Failed to launch Explorer: {e}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = validated;
        Err("Reveal in Explorer is only supported on Windows".to_string())
    }
}

#[tauri::command]
async fn save_export_file(
    app: tauri::AppHandle,
    default_name: String,
    extension: String,
    data: String,
    is_base64: bool,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ext = extension.trim().trim_start_matches('.').to_lowercase();
        let filter_name = if ext == "svg" { "SVG Image" } else { "PNG Image" };
        let picked = app
            .dialog()
            .file()
            .set_title("Export Slate Board")
            .set_file_name(&default_name)
            .add_filter(filter_name, &[ext.as_str()])
            .blocking_save_file();
        let Some(fp) = picked else {
            return Ok(None);
        };
        let path = fp
            .into_path()
            .map_err(|e| format!("Invalid save path: {e}"))?;
        let bytes = if is_base64 {
            let cleaned = data.split_once(',').map(|(_, b)| b).unwrap_or(&data);
            BASE64
                .decode(cleaned)
                .map_err(|e| format!("Invalid export data: {e}"))?
        } else {
            data.into_bytes()
        };
        fs::write(&path, bytes).map_err(|e| format!("Failed to write export file: {e}"))?;
        Ok(Some(path.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| format!("Export dialog failed: {e}"))?
}

#[tauri::command]
fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let valid = validate_web_url(&url)?;
    app.opener()
        .open_url(valid, None::<&str>)
        .map_err(|e| format!("Failed to open URL: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let tracker = Arc::new(Mutex::new(HashMap::<String, u64>::new()));
    let watcher_tracker = Arc::clone(&tracker);

    tauri::Builder::default()
        .manage(OwnWriteTracker(tracker))
        .setup(move |app| {
            let handle = app.handle().clone();
            let own_writes = Arc::clone(&watcher_tracker);
            std::thread::spawn(move || {
                let Ok(base) = default_storage_dir() else {
                    return;
                };
                let (mut prev_boards, mut prev_settings) = scan_storage_hashes(&base);
                loop {
                    std::thread::sleep(Duration::from_millis(250));
                    let (next_boards, next_settings) = scan_storage_hashes(&base);
                    let own_snapshot = own_writes
                        .lock()
                        .map(|m| m.clone())
                        .unwrap_or_default();
                    let diff = diff_storage_hashes(
                        &prev_boards,
                        &next_boards,
                        prev_settings,
                        next_settings,
                        &own_snapshot,
                    );
                    if diff.list_changed {
                        let _ = handle.emit("slate:boards-changed", ());
                    }
                    for board_id in diff.changed_boards {
                        let _ = handle.emit("slate:board-external-change", board_id);
                    }
                    if diff.settings_changed {
                        let _ = handle.emit("slate:settings-external-change", ());
                    }
                    prev_boards = next_boards;
                    prev_settings = next_settings;
                }
            });
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_storage_dir,
            list_boards,
            create_board,
            load_board,
            save_board,
            rename_board,
            delete_board,
            load_settings,
            save_settings,
            search_boards,
            save_image_asset,
            import_image_file,
            resolve_asset_path,
            read_image_data_url,
            inspect_local_path,
            pick_local_files,
            pick_local_folder,
            pick_image_files,
            save_export_file,
            open_local_path,
            reveal_in_explorer,
            open_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Slate");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("slate_test_{tag}_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_sanitize_board_name() {
        assert_eq!(sanitize_board_name("My Board"), "My Board");
        assert_eq!(sanitize_board_name("a/b\\c:d*e?f"), "a-b-c-d-e-f");
        assert_eq!(sanitize_board_name("   ...  "), "Untitled");
    }

    #[test]
    fn test_board_save_load_search_rename_delete_roundtrip() {
        let dir = temp_test_dir("roundtrip");
        let created = create_board_in(&dir, "Project Alpha").unwrap();
        assert_eq!(created.name, "Project Alpha");

        let payload = serde_json::json!({
            "nodes": [
                { "id": "n1", "type": "text", "x": 10, "y": 20, "width": 200, "height": 120, "text": "Quantum whiteboard note", "hasBackground": false, "fontSize": 18, "fontFamily": "sans", "groupId": "grp_1" },
                { "id": "n2", "type": "diamond", "x": 300, "y": 40, "width": 160, "height": 120, "text": "Decision", "color": "transparent", "strokeColor": "#60a5fa", "strokeWidth": 2, "strokeStyle": "dashed", "opacity": 0.9, "groupId": "grp_1", "locked": true },
                { "id": "n3", "type": "file", "x": 520, "y": 40, "width": 280, "height": 122, "file": "C:\\temp\\spec.pdf", "label": "spec.pdf", "isDir": false, "extension": "pdf" }
            ],
            "edges": [
                { "id": "e1", "fromNode": "n1", "fromSide": "right", "toNode": "n2", "toSide": "left", "lineStyle": "curved", "strokeStyle": "solid", "arrowHead": "end", "label": "flows into", "groupId": "grp_1" }
            ],
            "slate": { "strokes": [], "viewport": { "x": 5, "y": -5, "scale": 1.25 } }
        })
        .to_string();

        save_board_in(&dir, &created.id, &payload).unwrap();
        let loaded = load_board_in(&dir, &created.id).unwrap();
        let parsed: Value = serde_json::from_str(&loaded).unwrap();
        assert_eq!(parsed["nodes"].as_array().unwrap().len(), 3);
        assert_eq!(parsed["nodes"][0]["groupId"], "grp_1");
        assert_eq!(parsed["nodes"][1]["locked"], true);
        assert_eq!(parsed["edges"][0]["fromSide"], "right");
        assert_eq!(parsed["edges"][0]["lineStyle"], "curved");

        let hits = search_boards_in(&dir, "quantum").unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].board_id, "Project Alpha");

        let edge_hits = search_boards_in(&dir, "flows into").unwrap();
        assert_eq!(edge_hits.len(), 1);

        let renamed = rename_board_in(&dir, &created.id, "Project Beta").unwrap();
        assert_eq!(renamed.id, "Project Beta");
        assert!(load_board_in(&dir, "Project Beta").is_ok());

        delete_board_in(&dir, "Project Beta").unwrap();
        assert!(load_board_in(&dir, "Project Beta").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_asset_save_data_url_and_traversal_block() {
        let dir = temp_test_dir("assets");
        let tiny_png_b64 = BASE64.encode(b"\x89PNG\r\n\x1a\nfake");
        let saved = save_image_asset_in(&dir, &tiny_png_b64, "png").unwrap();
        assert!(saved.relative_path.starts_with("assets/"));
        assert!(Path::new(&saved.absolute_path).is_file());

        let resolved = resolve_asset_path_in(&dir, &saved.relative_path).unwrap();
        assert_eq!(resolved.to_string_lossy(), saved.absolute_path);

        let data_url = read_image_data_url_in(&dir, &saved.relative_path).unwrap();
        assert!(data_url.starts_with("data:image/png;base64,"));

        assert!(resolve_asset_path_in(&dir, "../secret.txt").is_err());
        assert!(read_image_data_url_in(&dir, "../secret.txt").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_settings_save_and_load_roundtrip() {
        let dir = temp_test_dir("settings");
        assert_eq!(load_settings_in(&dir).unwrap(), "{}");
        let cfg = serde_json::json!({
            "accentColor": "#38bdf8",
            "gridStyle": "lines",
            "keybindings": { "select": "v", "shapes": "s" }
        })
        .to_string();
        save_settings_in(&dir, &cfg).unwrap();
        let loaded: Value = serde_json::from_str(&load_settings_in(&dir).unwrap()).unwrap();
        assert_eq!(loaded["gridStyle"], "lines");
        assert_eq!(loaded["keybindings"]["shapes"], "s");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_local_path_inspect_and_url_validation() {
        let dir = temp_test_dir("paths");
        let sample = dir.join("doc.txt");
        fs::write(&sample, "hello").unwrap();
        let img = dir.join("pic.png");
        fs::write(&img, b"\x89PNG").unwrap();

        let file_info = inspect_path_impl(&sample.to_string_lossy()).unwrap();
        assert!(!file_info.is_dir);
        assert!(!file_info.is_image);
        assert_eq!(file_info.extension, "txt");

        let img_info = inspect_path_impl(&img.to_string_lossy()).unwrap();
        assert!(img_info.is_image);

        let dir_info = inspect_path_impl(&dir.to_string_lossy()).unwrap();
        assert!(dir_info.is_dir);

        assert!(validate_local_path(&dir.join("missing.txt").to_string_lossy()).is_err());
        assert!(validate_web_url("https://example.com").is_ok());
        assert!(validate_web_url("http://localhost:3000").is_ok());
        assert!(validate_web_url("file:///C:/Windows/win.ini").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_live_sync_hash_diff_suppresses_own_writes() {
        let mut prev = HashMap::new();
        prev.insert("BoardA".to_string(), hash_str("v1"));

        let mut next = HashMap::new();
        next.insert("BoardA".to_string(), hash_str("v2_own"));
        next.insert("BoardB".to_string(), hash_str("v1_external"));

        let mut own = HashMap::new();
        own.insert("BoardA".to_string(), hash_str("v2_own"));

        let diff = diff_storage_hashes(&prev, &next, None, Some(hash_str("s1")), &own);
        assert!(diff.list_changed);
        assert_eq!(diff.changed_boards, vec!["BoardB".to_string()]);
        assert!(diff.settings_changed);
    }
}
