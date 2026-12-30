use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{hash_map::DefaultHasher, HashMap};
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Component, Path, PathBuf};
#[cfg(any(target_os = "windows", target_os = "macos"))]
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

struct OwnWriteTracker {
    known: Arc<Mutex<HashMap<String, u64>>>,
    watcher_own: Arc<Mutex<HashMap<String, u64>>>,
}

fn hash_str(s: &str) -> u64 {
    let mut h = DefaultHasher::new();
    s.hash(&mut h);
    h.finish()
}

type FileStamp = (u128, u64);

fn file_stamp(path: &Path) -> Option<FileStamp> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Some((mtime, meta.len()))
}

fn scan_storage_hashes_cached(
    base: &Path,
    cache: &mut HashMap<String, (FileStamp, u64)>,
) -> (HashMap<String, u64>, Option<u64>) {
    let mut boards = HashMap::new();
    let mut live_keys = std::collections::HashSet::new();
    if let Ok(entries) = fs::read_dir(base) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file()
                && path
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("canvas"))
            {
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    let key = stem.to_string();
                    live_keys.insert(key.clone());
                    if let Some(stamp) = file_stamp(&path) {
                        if let Some(&(cached_stamp, cached_hash)) = cache.get(&key) {
                            if cached_stamp == stamp {
                                boards.insert(key, cached_hash);
                                continue;
                            }
                        }
                        if let Ok(content) = fs::read_to_string(&path) {
                            let h = hash_str(&content);
                            cache.insert(key.clone(), (stamp, h));
                            boards.insert(key, h);
                        }
                    }
                }
            }
        }
    }
    let settings_path = base.join("settings.json");
    let settings_key = "__settings__".to_string();
    let settings_hash = if let Some(stamp) = file_stamp(&settings_path) {
        live_keys.insert(settings_key.clone());
        if let Some(&(cached_stamp, cached_hash)) = cache.get(&settings_key) {
            if cached_stamp == stamp {
                Some(cached_hash)
            } else if let Ok(s) = fs::read_to_string(&settings_path) {
                let h = hash_str(&s);
                cache.insert(settings_key, (stamp, h));
                Some(h)
            } else {
                None
            }
        } else if let Ok(s) = fs::read_to_string(&settings_path) {
            let h = hash_str(&s);
            cache.insert(settings_key, (stamp, h));
            Some(h)
        } else {
            None
        }
    } else {
        None
    };
    cache.retain(|k, _| live_keys.contains(k));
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_path: Option<String>,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAppInfo {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageStats {
    pub board_count: usize,
    pub asset_count: usize,
    pub asset_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupResult {
    pub removed_count: usize,
    pub freed_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardBackupMeta {
    pub file_name: String,
    pub timestamp_ms: u64,
    pub size_bytes: u64,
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

fn is_windows_reserved_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    let upper = stem.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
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
    let truncated: String = cleaned.trim().trim_matches('.').trim().chars().take(80).collect();
    let trimmed = truncated.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "Untitled".to_string()
    } else if is_windows_reserved_name(trimmed) {
        let stem = trimmed.split('.').next().unwrap_or(trimmed);
        format!("{stem}_board{}", &trimmed[stem.len()..])
    } else {
        trimmed.to_string()
    }
}

fn board_file_path(base: &Path, board_id: &str) -> Result<PathBuf, String> {
    // IDs are existing file stems. Re-truncating a generated suffix can target another board.
    if board_id.trim().is_empty() || matches!(board_id, "." | "..")
        || board_id.contains(['/', '\\', ':', '\0']) || is_windows_reserved_name(board_id)
    {
        return Err("Invalid board id".to_string());
    }
    Ok(base.join(format!("{board_id}.canvas")))
}

fn atomic_write_bytes(dest: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = dest
        .parent()
        .ok_or_else(|| "Invalid destination path".to_string())?;
    let tmp_path = parent.join(format!(".{}.tmp", uuid::Uuid::new_v4()));
    if let Err(e) = fs::write(&tmp_path, bytes) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to write temp file: {e}"));
    }
    let mut last_err = None;
    for attempt in 0..5u64 {
        match fs::rename(&tmp_path, dest) {
            Ok(()) => return Ok(()),
            Err(e) => {
                let retryable = e.kind() == std::io::ErrorKind::PermissionDenied
                    || matches!(e.raw_os_error(), Some(5 | 32 | 33));
                last_err = Some(e);
                if retryable && attempt < 4 {
                    std::thread::sleep(Duration::from_millis(15 * (attempt + 1)));
                    continue;
                }
                break;
            }
        }
    }
    let _ = fs::remove_file(&tmp_path);
    Err(format!(
        "Failed to commit file save: {}",
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "unknown error".to_string())
    ))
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
    let mut boards = read_board_list(base)?;
    if boards.is_empty() {
        boards.push(create_board_in(base, "Untitled Board")?);
    }
    Ok(boards)
}

fn read_board_list(base: &Path) -> Result<Vec<BoardMeta>, String> {
    let mut boards = Vec::new();
    let entries = fs::read_dir(base).map_err(|e| format!("Failed to read Slate folder: {e}"))?;

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file()
            && path
                .extension()
                .and_then(|e| e.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("canvas"))
                .unwrap_or(false)
        {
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

    boards.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| a.name.cmp(&b.name)));
    Ok(boards)
}

fn create_board_in(base: &Path, requested_name: &str) -> Result<BoardMeta, String> {
    ensure_storage_dirs(base)?;
    create_unique_board(base, &sanitize_board_name(requested_name), empty_board_json().as_bytes())
}

fn create_unique_board(base: &Path, name: &str, bytes: &[u8]) -> Result<BoardMeta, String> {
    use std::io::Write;
    let mut candidate = name.to_owned();
    let mut idx = 2u32;
    let path = loop {
        let path = board_file_path(base, &candidate)?;
        match fs::File::create_new(&path) {
            Ok(mut file) => {
                file.write_all(bytes).map_err(|e| format!("Failed to write board: {e}"))?;
                break path;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                candidate = format!("{name} {idx}");
                idx += 1;
            }
            Err(e) => return Err(format!("Failed to create board: {e}")),
        }
    };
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

static LAST_BACKUP_MS: OnceLock<Mutex<HashMap<PathBuf, u128>>> = OnceLock::new();

fn last_backup_cache() -> &'static Mutex<HashMap<PathBuf, u128>> {
    LAST_BACKUP_MS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn write_rolling_backup(base: &Path, board_id: &str, existing_path: &Path, min_interval_ms: u128) {
    if !existing_path.is_file() {
        return;
    }
    let backups_dir = base.join(".backups");
    let prefix = format!("{board_id}_");
    let now_ms = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    // Fast path: skip fs::read_dir(".backups") if we already wrote a backup within min_interval_ms.
    let cache_key = existing_path.to_path_buf();
    if min_interval_ms > 0 {
        if let Ok(map) = last_backup_cache().lock() {
            if let Some(&prev_ms) = map.get(&cache_key) {
                if now_ms.saturating_sub(prev_ms) < min_interval_ms {
                    return;
                }
            }
        }
    }
    if fs::create_dir_all(&backups_dir).is_err() {
        return;
    }

    let mut existing_backups: Vec<(u128, PathBuf)> = Vec::new();
    if let Ok(entries) = fs::read_dir(&backups_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if let Some(rest) = name.strip_prefix(&prefix).and_then(|r| r.strip_suffix(".canvas")) {
                    if let Ok(ts) = rest.parse::<u128>() {
                        existing_backups.push((ts, p));
                    }
                }
            }
        }
    }
    existing_backups.sort_by_key(|(ts, _)| *ts);
    if let Some((latest_ts, _)) = existing_backups.last() {
        if now_ms.saturating_sub(*latest_ts) < min_interval_ms {
            if let Ok(mut map) = last_backup_cache().lock() {
                map.insert(cache_key, *latest_ts);
            }
            return;
        }
    }
    let backup_path = backups_dir.join(format!("{prefix}{now_ms}.canvas"));
    if fs::copy(existing_path, &backup_path).is_ok() {
        if let Ok(mut map) = last_backup_cache().lock() {
            map.insert(cache_key, now_ms);
        }
        existing_backups.push((now_ms, backup_path));
        existing_backups.sort_by_key(|(ts, _)| *ts);
        while existing_backups.len() > 3 {
            let (_, old_p) = existing_backups.remove(0);
            let _ = fs::remove_file(old_p);
        }
    }
}

fn save_board_pretty_in(base: &Path, board_id: &str, pretty: &str) -> Result<(), String> {
    ensure_storage_dirs(base)?;
    let path = board_file_path(base, board_id)?;
    if !path.is_file() {
        return Err(format!("Board '{board_id}' no longer exists"));
    }
    write_rolling_backup(base, board_id, &path, 60_000);
    atomic_write_bytes(&path, pretty.as_bytes())
}

fn parse_backup_timestamp(board_id: &str, file_name: &str) -> Option<u64> {
    if file_name.contains('/') || file_name.contains('\\') || file_name.contains("..") {
        return None;
    }
    let prefix = format!("{board_id}_");
    let rest = file_name.strip_prefix(&prefix)?;
    if rest.len() <= 7 || !rest[rest.len() - 7..].eq_ignore_ascii_case(".canvas") {
        return None;
    }
    let digits = &rest[..rest.len() - 7];
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse::<u64>().ok()
}

fn list_board_backups_in(base: &Path, board_id: &str) -> Result<Vec<BoardBackupMeta>, String> {
    let _ = board_file_path(base, board_id)?;
    let backups_dir = base.join(".backups");
    if !backups_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut list = Vec::new();
    let entries =
        fs::read_dir(&backups_dir).map_err(|e| format!("Failed to read .backups dir: {e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if let Some(ts) = parse_backup_timestamp(board_id, name) {
            let size_bytes = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            list.push(BoardBackupMeta {
                file_name: name.to_string(),
                timestamp_ms: ts,
                size_bytes,
            });
        }
    }
    list.sort_by_key(|a| std::cmp::Reverse(a.timestamp_ms));
    Ok(list)
}

fn restore_board_backup_in(base: &Path, board_id: &str, file_name: &str) -> Result<String, String> {
    let dest_path = board_file_path(base, board_id)?;
    if parse_backup_timestamp(board_id, file_name).is_none() {
        return Err("Invalid backup file name".to_string());
    }
    let backup_path = base.join(".backups").join(file_name);
    if !backup_path.is_file() {
        return Err(format!("Backup '{file_name}' not found"));
    }
    let raw = fs::read_to_string(&backup_path)
        .map_err(|e| format!("Failed to read backup file: {e}"))?;
    serde_json::from_str::<serde::de::IgnoredAny>(&raw)
        .map_err(|e| format!("Backup file is corrupted JSON: {e}"))?;
    if dest_path.is_file() {
        write_rolling_backup(base, board_id, &dest_path, 0);
    }
    atomic_write_bytes(&dest_path, raw.as_bytes())?;
    Ok(raw)
}

fn list_trashed_boards_in(base: &Path) -> Result<Vec<BoardMeta>, String> {
    let trash_dir = base.join(".trash");
    if !trash_dir.is_dir() {
        return Ok(Vec::new());
    }
    read_board_list(&trash_dir)
}

fn empty_trash_in(base: &Path) -> Result<CleanupResult, String> {
    let trash_dir = base.join(".trash");
    if !trash_dir.is_dir() {
        return Ok(CleanupResult {
            removed_count: 0,
            freed_bytes: 0,
        });
    }
    let mut removed_count = 0usize;
    let mut freed_bytes = 0u64;
    let entries = fs::read_dir(&trash_dir).map_err(|e| format!("Failed to read .trash dir: {e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file()
            && p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("canvas"))
        {
            let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            fs::remove_file(&p).map_err(|e| format!("Failed to delete trashed board: {e}"))?;
            removed_count += 1;
            freed_bytes += size;
        }
    }
    Ok(CleanupResult {
        removed_count,
        freed_bytes,
    })
}

#[cfg(test)]
fn save_board_in(base: &Path, board_id: &str, json_content: &str) -> Result<(), String> {
    let parsed: Value =
        serde_json::from_str(json_content).map_err(|e| format!("Invalid canvas JSON: {e}"))?;
    let pretty =
        serde_json::to_string_pretty(&parsed).map_err(|e| format!("Failed to format JSON: {e}"))?;
    save_board_pretty_in(base, board_id, &pretty)
}

fn rename_board_in(base: &Path, old_id: &str, new_name: &str) -> Result<BoardMeta, String> {
    let old_path = board_file_path(base, old_id)?;
    if !old_path.exists() {
        return Err(format!("Board '{old_id}' does not exist"));
    }
    let safe_new = sanitize_board_name(new_name);
    let new_path = base.join(format!("{safe_new}.canvas"));
    if new_path != old_path {
        if new_path.exists() {
            let target_name = new_path.file_name().unwrap_or_default();
            let mut entries = fs::read_dir(base).map_err(|e| format!("Failed to list boards: {e}"))?;
            let target_has_own_entry = entries.try_fold(false, |found, entry| {
                entry.map(|entry| found || entry.file_name() == target_name)
            }).map_err(|e| format!("Failed to read board name: {e}"))?;
            if !old_id.eq_ignore_ascii_case(&safe_new) || target_has_own_entry {
                return Err(format!("A board named '{safe_new}' already exists"));
            }
            let tmp_path = base.join(format!(".rename-{}.canvas.tmp", uuid::Uuid::new_v4()));
            fs::rename(&old_path, &tmp_path)
                .map_err(|e| format!("Failed to rename board: {e}"))?;
            if let Err(e) = fs::rename(&tmp_path, &new_path) {
                let _ = fs::rename(&tmp_path, &old_path);
                return Err(format!("Failed to rename board: {e}"));
            }
        } else {
            fs::rename(&old_path, &new_path)
                .map_err(|e| format!("Failed to rename board: {e}"))?;
        }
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
        let trash_dir = base.join(".trash");
        fs::create_dir_all(&trash_dir).map_err(|e| format!("Failed to create .trash dir: {e}"))?;
        let trash_path = board_file_path(&trash_dir, board_id)?;
        fs::rename(&path, &trash_path).map_err(|e| format!("Failed to move board to trash: {e}"))?;
    }
    Ok(())
}

fn restore_trashed_board_in(base: &Path, board_id: &str) -> Result<BoardMeta, String> {
    let trash_path = board_file_path(&base.join(".trash"), board_id)?;
    if !trash_path.is_file() {
        return Err(format!("Trashed board '{board_id}' not found"));
    }
    let mut candidate = board_id.to_owned();
    let mut idx = 2u32;
    while base.join(format!("{candidate}.canvas")).exists() {
        candidate = format!("{board_id} {idx}");
        idx += 1;
    }
    let dest = base.join(format!("{candidate}.canvas"));
    fs::rename(&trash_path, &dest).map_err(|e| format!("Failed to restore board: {e}"))?;
    Ok(BoardMeta {
        id: candidate.clone(),
        name: candidate,
        path: dest.to_string_lossy().to_string(),
        updated_at: file_updated_at(&dest),
    })
}

fn duplicate_board_in(base: &Path, board_id: &str) -> Result<BoardMeta, String> {
    let src = board_file_path(base, board_id)?;
    if !src.is_file() {
        return Err(format!("Board '{board_id}' does not exist"));
    }
    let bytes = fs::read(src).map_err(|e| format!("Failed to read board: {e}"))?;
    create_unique_board(base, &format!("{board_id} Copy"), &bytes)
}

fn load_settings_in(base: &Path) -> Result<String, String> {
    ensure_storage_dirs(base)?;
    let path = base.join("settings.json");
    if !path.exists() {
        return Ok("{}".to_string());
    }
    fs::read_to_string(&path).map_err(|e| format!("Failed to read settings.json: {e}"))
}

fn save_settings_pretty_in(base: &Path, pretty: &str) -> Result<(), String> {
    ensure_storage_dirs(base)?;
    let path = base.join("settings.json");
    atomic_write_bytes(&path, pretty.as_bytes())
}

#[cfg(test)]
fn save_settings_in(base: &Path, json_content: &str) -> Result<(), String> {
    let parsed: Value =
        serde_json::from_str(json_content).map_err(|e| format!("Invalid settings JSON: {e}"))?;
    let pretty =
        serde_json::to_string_pretty(&parsed).map_err(|e| format!("Failed to format JSON: {e}"))?;
    save_settings_pretty_in(base, &pretty)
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
                        for key in ["text", "file", "url", "label", "boardTarget", "appPath"] {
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
        source_path: None,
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
        source_path: Some(src.to_string_lossy().to_string()),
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
    let assets_root = fs::canonicalize(base.join("assets"))
        .map_err(|_| "Assets directory unavailable".to_string())?;
    let canonical_abs = fs::canonicalize(&abs)
        .map_err(|e| format!("Failed to resolve asset path: {e}"))?;
    if !canonical_abs.starts_with(&assets_root) {
        return Err("Invalid asset path".to_string());
    }
    Ok(canonical_abs)
}

fn read_image_bytes_in(base: &Path, relative_path: &str) -> Result<Vec<u8>, String> {
    let abs = resolve_asset_path_in(base, relative_path)?;
    fs::read(&abs).map_err(|e| format!("Failed to read image asset: {e}"))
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

pub fn is_app_bundle(path: &Path) -> bool {
    path.is_dir()
        && path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("app"))
}

pub fn inspect_path_impl(path: &str) -> Result<LocalPathInfo, String> {
    let p = validate_local_path(path)?;
    let app_bundle = is_app_bundle(&p);
    let is_dir = p.is_dir() && !app_bundle;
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
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("URL contains invalid control characters".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return Err("Only http:// and https:// URLs are allowed".to_string());
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() {
        return Err("URL must include a host".to_string());
    }
    Ok(trimmed.to_string())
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
async fn list_boards() -> Result<Vec<BoardMeta>, String> {
    tauri::async_runtime::spawn_blocking(|| list_boards_in(&default_storage_dir()?))
        .await
        .map_err(|e| format!("Failed to list boards: {e}"))?
}

#[tauri::command]
fn create_board(
    state: tauri::State<'_, OwnWriteTracker>,
    name: String,
) -> Result<BoardMeta, String> {
    let base = default_storage_dir()?;
    let meta = create_board_in(&base, &name)?;
    if let Ok(raw) = load_board_in(&base, &meta.id) {
        let h = hash_str(&raw);
        if let Ok(mut map) = state.known.lock() {
            map.insert(meta.id.clone(), h);
        }
        if let Ok(mut map) = state.watcher_own.lock() {
            map.insert(meta.id.clone(), h);
        }
    }
    Ok(meta)
}

#[tauri::command]
async fn load_board(
    state: tauri::State<'_, OwnWriteTracker>,
    board_id: String,
) -> Result<String, String> {
    let known = Arc::clone(&state.known);
    tauri::async_runtime::spawn_blocking(move || {
        let base = default_storage_dir()?;
        let raw = load_board_in(&base, &board_id)?;
        if let Ok(mut map) = known.lock() {
            map.insert(board_id, hash_str(&raw));
        }
        Ok(raw)
    })
    .await
    .map_err(|e| format!("Failed to load board: {e}"))?
}

#[tauri::command]
async fn save_board(
    state: tauri::State<'_, OwnWriteTracker>,
    board_id: String,
    json_content: String,
) -> Result<(), String> {
    let known_map = Arc::clone(&state.known);
    let watcher_map = Arc::clone(&state.watcher_own);
    tauri::async_runtime::spawn_blocking(move || {
        let base = default_storage_dir()?;
        // Validate JSON without building a full serde_json::Value DOM tree (frontend already formats with 2-space indent).
        serde_json::from_str::<serde::de::IgnoredAny>(&json_content)
            .map_err(|e| format!("Invalid canvas JSON: {e}"))?;
        let key = board_id.clone();
        let path = board_file_path(&base, &board_id)?;

        // Optimistic lock: refuse to clobber a file another writer changed since we last saw it.
        let on_disk = fs::read_to_string(&path)
            .map_err(|e| format!("Failed to verify board before saving: {e}"))?;
        let known = known_map.lock().ok().and_then(|m| m.get(&key).copied());
        if let Some(known) = known {
            if known != hash_str(&on_disk) {
                return Err("CONFLICT: board changed on disk".to_string());
            }
        }

        let next_hash = hash_str(&json_content);
        let prev_watcher = watcher_map
            .lock()
            .ok()
            .and_then(|mut m| m.insert(key.clone(), next_hash));
        if let Err(e) = save_board_pretty_in(&base, &board_id, &json_content) {
            if let Ok(mut m) = watcher_map.lock() {
                match prev_watcher {
                    Some(h) => {
                        m.insert(key, h);
                    }
                    None => {
                        m.remove(&key);
                    }
                }
            }
            return Err(e);
        }
        if let Ok(mut map) = known_map.lock() {
            map.insert(key, next_hash);
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Failed to save board: {e}"))?
}

#[tauri::command]
fn rename_board(
    state: tauri::State<'_, OwnWriteTracker>,
    old_id: String,
    new_name: String,
) -> Result<BoardMeta, String> {
    let base = default_storage_dir()?;
    let meta = rename_board_in(&base, &old_id, &new_name)?;
    let old_key = old_id;
    let new_key = meta.id.clone();
    let mut resolved_hash: Option<u64> = None;
    if let Ok(mut map) = state.known.lock() {
        if let Some(h) = map.remove(&old_key) {
            resolved_hash = Some(h);
            map.insert(new_key.clone(), h);
        } else if let Ok(raw) = load_board_in(&base, &new_key) {
            let h = hash_str(&raw);
            resolved_hash = Some(h);
            map.insert(new_key.clone(), h);
        }
    }
    if let Ok(mut map) = state.watcher_own.lock() {
        let h = map
            .remove(&old_key)
            .or(resolved_hash)
            .or_else(|| load_board_in(&base, &new_key).ok().map(|raw| hash_str(&raw)));
        if let Some(h) = h {
            map.insert(new_key, h);
        }
    }
    Ok(meta)
}

#[tauri::command]
fn delete_board(
    state: tauri::State<'_, OwnWriteTracker>,
    board_id: String,
) -> Result<(), String> {
    let base = default_storage_dir()?;
    delete_board_in(&base, &board_id)?;
    let key = board_id;
    if let Ok(mut map) = state.known.lock() {
        map.remove(&key);
    }
    if let Ok(mut map) = state.watcher_own.lock() {
        map.remove(&key);
    }
    Ok(())
}

#[tauri::command]
fn load_settings() -> Result<String, String> {
    load_settings_in(&default_storage_dir()?)
}

#[tauri::command]
fn save_settings(
    app: tauri::AppHandle,
    state: tauri::State<'_, OwnWriteTracker>,
    json_content: String,
) -> Result<(), String> {
    let base = default_storage_dir()?;
    let parsed: Value =
        serde_json::from_str(&json_content).map_err(|e| format!("Invalid settings JSON: {e}"))?;
    let pretty =
        serde_json::to_string_pretty(&parsed).map_err(|e| format!("Failed to format JSON: {e}"))?;
    let next_hash = hash_str(&pretty);
    let prev_watcher = state
        .watcher_own
        .lock()
        .ok()
        .and_then(|mut m| m.insert("__settings__".to_string(), next_hash));
    if let Err(e) = save_settings_pretty_in(&base, &pretty) {
        if let Ok(mut m) = state.watcher_own.lock() {
            match prev_watcher {
                Some(h) => {
                    m.insert("__settings__".to_string(), h);
                }
                None => {
                    m.remove("__settings__");
                }
            }
        }
        return Err(e);
    }
    #[cfg(target_os = "macos")]
    sync_macos_menu_accelerators(&app, &parsed);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    Ok(())
}

#[tauri::command]
async fn search_boards(query: String) -> Result<Vec<SearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || search_boards_in(&default_storage_dir()?, &query))
        .await
        .map_err(|e| format!("Failed to search boards: {e}"))?
}

#[tauri::command]
async fn save_image_asset(base64_data: String, ext: String) -> Result<SavedAsset, String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_image_asset_in(&default_storage_dir()?, &base64_data, &ext)
    })
    .await
    .map_err(|e| format!("Failed to save image asset: {e}"))?
}

#[tauri::command]
async fn import_image_file(source_path: String) -> Result<SavedAsset, String> {
    tauri::async_runtime::spawn_blocking(move || {
        import_image_file_in(&default_storage_dir()?, &source_path)
    })
    .await
    .map_err(|e| format!("Failed to import image: {e}"))?
}

#[tauri::command]
fn resolve_asset_path(relative_path: String) -> Result<String, String> {
    Ok(resolve_asset_path_in(&default_storage_dir()?, &relative_path)?
        .to_string_lossy()
        .to_string())
}

#[tauri::command]
async fn read_image_data_url(relative_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        read_image_data_url_in(&default_storage_dir()?, &relative_path)
    })
    .await
    .map_err(|e| format!("Failed to read image: {e}"))?
}

#[tauri::command]
async fn read_image_bytes(relative_path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        read_image_bytes_in(&default_storage_dir()?, &relative_path)
    })
    .await
    .map_err(|e| format!("Failed to read image: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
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
        use std::os::windows::process::CommandExt;
        let raw_str = validated.to_string_lossy().to_string();
        if raw_str.contains('"') || raw_str.chars().any(|c| c.is_control()) {
            return Err("Path contains unsupported characters".to_string());
        }
        let trimmed = raw_str.trim_end_matches(['\\', '/']);
        let is_drive_root = trimmed.len() == 2 && trimmed.as_bytes()[1] == b':';
        if is_drive_root {
            Command::new("explorer.exe")
                .arg(format!("{trimmed}\\"))
                .spawn()
                .map_err(|e| format!("Failed to launch Explorer: {e}"))?;
        } else {
            Command::new("explorer.exe")
                .raw_arg(format!("/select,\"{trimmed}\""))
                .spawn()
                .map_err(|e| format!("Failed to launch Explorer: {e}"))?;
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg("-R")
            .arg(&validated)
            .spawn()
            .map_err(|e| format!("Failed to reveal in Finder: {e}"))?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = validated;
        Err("Reveal in file manager is only supported on Windows and macOS".to_string())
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
        let filter_name = match ext.as_str() {
            "svg" => "SVG Image",
            "md" | "markdown" => "Markdown Document",
            _ => "PNG Image",
        };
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

#[cfg(any(target_os = "windows", test))]
fn is_ignored_shortcut_name(lower: &str) -> bool {
    lower.contains("uninstall")
        || lower.contains("readme")
        || lower.contains("license")
        || lower.contains("website")
        || lower.contains("manual")
        || lower.contains("release notes")
        || lower.starts_with("help ")
        || lower.ends_with(" help")
}

#[cfg(any(target_os = "windows", test))]
fn collect_lnk_recursive(dir: &Path, out: &mut Vec<InstalledAppInfo>, depth: u8) {
    if depth > 4 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_lnk_recursive(&path, out, depth + 1);
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("lnk"))
            .unwrap_or(false)
        {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                let trimmed = stem.trim();
                let lower = trimmed.to_lowercase();
                if !trimmed.is_empty() && !is_ignored_shortcut_name(&lower) {
                    out.push(InstalledAppInfo {
                        name: trimmed.to_string(),
                        path: path.to_string_lossy().to_string(),
                    });
                }
            }
        }
    }
}

#[cfg(any(target_os = "windows", test))]
fn scan_start_menu_apps_in(roots: &[PathBuf]) -> Vec<InstalledAppInfo> {
    let mut raw = Vec::new();
    for root in roots {
        if root.is_dir() {
            collect_lnk_recursive(root, &mut raw, 0);
        }
    }
    let mut seen = std::collections::HashSet::<String>::new();
    let mut deduped = Vec::new();
    for item in raw {
        let key = item.name.to_lowercase();
        if seen.insert(key) {
            deduped.push(item);
        }
    }
    deduped.sort_by_key(|a| a.name.to_lowercase());
    deduped
}

#[cfg(any(target_os = "macos", test))]
fn collect_macos_apps_recursive(dir: &Path, out: &mut Vec<InstalledAppInfo>, depth: u8) {
    if depth > 2 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let is_hidden = path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with('.'));
        if is_hidden {
            continue;
        }
        if is_app_bundle(&path) {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                let trimmed = stem.trim();
                if !trimmed.is_empty() {
                    out.push(InstalledAppInfo {
                        name: trimmed.to_string(),
                        path: path.to_string_lossy().to_string(),
                    });
                }
            }
            continue;
        }
        if path.is_dir() && !path.is_symlink() {
            collect_macos_apps_recursive(&path, out, depth + 1);
        }
    }
}

#[cfg(any(target_os = "macos", test))]
fn scan_macos_apps_in(roots: &[PathBuf]) -> Vec<InstalledAppInfo> {
    let mut raw = Vec::new();
    for root in roots {
        if root.is_dir() {
            collect_macos_apps_recursive(root, &mut raw, 0);
        }
    }
    let mut seen = std::collections::HashSet::<String>::new();
    let mut deduped = Vec::new();
    for item in raw {
        let key = item.name.to_lowercase();
        if seen.insert(key) {
            deduped.push(item);
        }
    }
    deduped.sort_by_key(|a| a.name.to_lowercase());
    deduped
}

// Sync Tauri commands run on the main thread; scanning Start Menu / Applications must stay async.
#[tauri::command(async)]
fn list_installed_apps() -> Vec<InstalledAppInfo> {
    #[cfg(target_os = "windows")]
    {
        let mut roots = Vec::new();
        if let Ok(appdata) = std::env::var("APPDATA") {
            roots.push(
                PathBuf::from(appdata)
                    .join("Microsoft")
                    .join("Windows")
                    .join("Start Menu")
                    .join("Programs"),
            );
        }
        if let Ok(progdata) = std::env::var("ProgramData") {
            roots.push(
                PathBuf::from(progdata)
                    .join("Microsoft")
                    .join("Windows")
                    .join("Start Menu")
                    .join("Programs"),
            );
        }
        scan_start_menu_apps_in(&roots)
    }
    #[cfg(target_os = "macos")]
    {
        let mut roots = vec![
            PathBuf::from("/Applications"),
            PathBuf::from("/System/Applications"),
            PathBuf::from("/System/Applications/Utilities"),
        ];
        if let Ok(home) = std::env::var("HOME") {
            roots.push(PathBuf::from(home).join("Applications"));
        }
        scan_macos_apps_in(&roots)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Vec::new()
    }
}

#[tauri::command]
async fn pick_app_file(app: tauri::AppHandle) -> Result<Option<LocalPathInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        let picked = {
            let mut dialog = app
                .dialog()
                .file()
                .set_title("Select Application")
                .add_filter("Applications", &["app"]);
            if Path::new("/Applications").is_dir() {
                dialog = dialog.set_directory("/Applications");
            }
            dialog.blocking_pick_file()
        };
        #[cfg(not(target_os = "macos"))]
        let picked = app
            .dialog()
            .file()
            .set_title("Select Application or Shortcut")
            .add_filter(
                "Applications & Shortcuts",
                &["exe", "lnk", "bat", "cmd", "url"],
            )
            .blocking_pick_file();
        let Some(FilePath::Path(path)) = picked else {
            return Ok(None);
        };
        inspect_path_impl(&path.to_string_lossy()).map(Some)
    })
    .await
    .map_err(|e| format!("App picker dialog failed: {e}"))?
}

#[cfg(target_os = "windows")]
mod win_icon {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    #[repr(C)]
    struct ShFileInfoW {
        h_icon: *mut c_void,
        i_icon: i32,
        dw_attributes: u32,
        sz_display_name: [u16; 260],
        sz_type_name: [u16; 80],
    }

    #[repr(C)]
    struct IconInfo {
        f_icon: i32,
        x_hotspot: u32,
        y_hotspot: u32,
        hbm_mask: *mut c_void,
        hbm_color: *mut c_void,
    }

    #[repr(C)]
    struct Bitmap {
        bm_type: i32,
        bm_width: i32,
        bm_height: i32,
        bm_width_bytes: i32,
        bm_planes: u16,
        bm_bits_pixel: u16,
        bm_bits: *mut c_void,
    }

    #[repr(C)]
    struct BitmapInfoHeader {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels_per_meter: i32,
        bi_y_pels_per_meter: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    const SHGFI_SYSICONINDEX: u32 = 0x00004000;
    const SHGFI_ICON: u32 = 0x00000100;
    const SHGFI_LARGEICON: u32 = 0x00000000;
    const SHIL_EXTRALARGE: i32 = 0x2;
    const SHIL_JUMBO: i32 = 0x4;
    const ILD_TRANSPARENT: u32 = 0x00000001;
    const DIB_RGB_COLORS: u32 = 0;
    const BI_RGB: u32 = 0;

    // IID_IImageList = {46EB5926-582E-4017-9FDF-E8998DAA0950}
    const IID_IIMAGELIST: Guid = Guid {
        data1: 0x46EB5926,
        data2: 0x582E,
        data3: 0x4017,
        data4: [0x9F, 0xDF, 0xE8, 0x99, 0x8D, 0xAA, 0x09, 0x50],
    };

    #[link(name = "shell32")]
    extern "system" {
        fn SHGetFileInfoW(
            psz_path: *const u16,
            dw_file_attributes: u32,
            psfi: *mut ShFileInfoW,
            cb_file_info: u32,
            u_flags: u32,
        ) -> usize;
        fn SHGetImageList(i_image_list: i32, riid: *const Guid, ppv_obj: *mut *mut c_void) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetIconInfo(h_icon: *mut c_void, piconinfo: *mut IconInfo) -> i32;
        fn DestroyIcon(h_icon: *mut c_void) -> i32;
        fn GetDC(hwnd: *mut c_void) -> *mut c_void;
        fn ReleaseDC(hwnd: *mut c_void, hdc: *mut c_void) -> i32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn GetObjectW(h: *mut c_void, c: i32, pv: *mut c_void) -> i32;
        fn GetDIBits(
            hdc: *mut c_void,
            hbm: *mut c_void,
            start: u32,
            c_lines: u32,
            lpv_bits: *mut c_void,
            lpbmi: *mut BitmapInfoHeader,
            usage: u32,
        ) -> i32;
        fn DeleteObject(ho: *mut c_void) -> i32;
    }

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
        fn CoUninitialize();
    }

    unsafe fn hicon_to_rgba(h_icon: *mut c_void) -> Option<(u32, u32, Vec<u8>)> {
        let mut info = std::mem::zeroed::<IconInfo>();
        if GetIconInfo(h_icon, &mut info) == 0 {
            return None;
        }
        let res = (|| {
            if info.hbm_color.is_null() {
                return None;
            }
            let mut bmp = std::mem::zeroed::<Bitmap>();
            if GetObjectW(
                info.hbm_color,
                std::mem::size_of::<Bitmap>() as i32,
                &mut bmp as *mut _ as *mut c_void,
            ) == 0
            {
                return None;
            }
            let w = bmp.bm_width.unsigned_abs();
            let h = bmp.bm_height.unsigned_abs();
            if w == 0 || h == 0 || w > 512 || h > 512 {
                return None;
            }
            let mut bi = BitmapInfoHeader {
                bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                bi_width: w as i32,
                bi_height: -(h as i32), // top-down
                bi_planes: 1,
                bi_bit_count: 32,
                bi_compression: BI_RGB,
                bi_size_image: 0,
                bi_x_pels_per_meter: 0,
                bi_y_pels_per_meter: 0,
                bi_clr_used: 0,
                bi_clr_important: 0,
            };
            let mut buf = vec![0u8; (w * h * 4) as usize];
            let hdc = GetDC(std::ptr::null_mut());
            let ok = GetDIBits(
                hdc,
                info.hbm_color,
                0,
                h,
                buf.as_mut_ptr() as *mut c_void,
                &mut bi,
                DIB_RGB_COLORS,
            );

            let mut mask_buf = vec![0u8; (w * h * 4) as usize];
            let has_mask = !info.hbm_mask.is_null()
                && GetDIBits(
                    hdc,
                    info.hbm_mask,
                    0,
                    h,
                    mask_buf.as_mut_ptr() as *mut c_void,
                    &mut bi,
                    DIB_RGB_COLORS,
                ) != 0;
            ReleaseDC(std::ptr::null_mut(), hdc);
            if ok == 0 {
                return None;
            }

            let any_alpha = buf.as_chunks::<4>().0.iter().any(|px| px[3] != 0);
            for i in (0..buf.len()).step_by(4) {
                let b = buf[i];
                let g = buf[i + 1];
                let r = buf[i + 2];
                let a = if any_alpha {
                    buf[i + 3]
                } else if has_mask && mask_buf[i] == 0 {
                    255
                } else {
                    0
                };
                buf[i] = r;
                buf[i + 1] = g;
                buf[i + 2] = b;
                buf[i + 3] = a;
            }
            Some((w, h, buf))
        })();

        if !info.hbm_color.is_null() {
            DeleteObject(info.hbm_color);
        }
        if !info.hbm_mask.is_null() {
            DeleteObject(info.hbm_mask);
        }
        res
    }

    fn trim_transparent_padding(w: u32, h: u32, rgba: Vec<u8>) -> (u32, u32, Vec<u8>) {
        // SHIL_JUMBO sometimes places a smaller icon in the top-left corner of a 256x256 canvas
        let mut min_x = w;
        let mut min_y = h;
        let mut max_x = 0u32;
        let mut max_y = 0u32;
        for y in 0..h {
            for x in 0..w {
                let idx = ((y * w + x) * 4 + 3) as usize;
                if rgba[idx] > 8 {
                    if x < min_x {
                        min_x = x;
                    }
                    if x > max_x {
                        max_x = x;
                    }
                    if y < min_y {
                        min_y = y;
                    }
                    if y > max_y {
                        max_y = y;
                    }
                }
            }
        }
        if min_x > max_x || min_y > max_y {
            return (w, h, rgba);
        }
        let bw = max_x - min_x + 1;
        let bh = max_y - min_y + 1;
        // Only crop if the non-empty content occupies a small sub-region (e.g., 48x48 inside 256x256)
        if bw * 3 < w * 2 && bh * 3 < h * 2 {
            let side = bw.max(bh);
            let mut out = vec![0u8; (side * side * 4) as usize];
            let ox = (side - bw) / 2;
            let oy = (side - bh) / 2;
            for y in 0..bh {
                for x in 0..bw {
                    let src = (((min_y + y) * w + (min_x + x)) * 4) as usize;
                    let dst = (((oy + y) * side + (ox + x)) * 4) as usize;
                    out[dst..dst + 4].copy_from_slice(&rgba[src..src + 4]);
                }
            }
            return (side, side, out);
        }
        (w, h, rgba)
    }

    pub fn extract_icon_rgba(path: &Path) -> Option<(u32, u32, Vec<u8>)> {
        let wide: Vec<u16> = path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            let co_hr = CoInitializeEx(std::ptr::null_mut(), 0x2);
            let result = (|| {
                let mut sfi = std::mem::zeroed::<ShFileInfoW>();
                let ret = SHGetFileInfoW(
                    wide.as_ptr(),
                    0,
                    &mut sfi,
                    std::mem::size_of::<ShFileInfoW>() as u32,
                    SHGFI_SYSICONINDEX,
                );
                if ret != 0 {
                    for &shil in &[SHIL_JUMBO, SHIL_EXTRALARGE] {
                        let mut list_ptr: *mut c_void = std::ptr::null_mut();
                        if SHGetImageList(shil, &IID_IIMAGELIST, &mut list_ptr) == 0
                            && !list_ptr.is_null()
                        {
                            let vtbl = *(list_ptr as *const *const *const c_void);
                            let get_icon: unsafe extern "system" fn(
                                *mut c_void,
                                i32,
                                u32,
                                *mut *mut c_void,
                            ) -> i32 = std::mem::transmute(*vtbl.add(10));
                            let release: unsafe extern "system" fn(*mut c_void) -> u32 =
                                std::mem::transmute(*vtbl.add(2));
                            let mut h_icon: *mut c_void = std::ptr::null_mut();
                            let hr = get_icon(list_ptr, sfi.i_icon, ILD_TRANSPARENT, &mut h_icon);
                            release(list_ptr);
                            if hr == 0 && !h_icon.is_null() {
                                let rgba = hicon_to_rgba(h_icon);
                                DestroyIcon(h_icon);
                                if let Some((w, h, data)) = rgba {
                                    return Some(trim_transparent_padding(w, h, data));
                                }
                            }
                        }
                    }
                }

                // Fallback: standard SHGetFileInfoW large icon
                let mut sfi2 = std::mem::zeroed::<ShFileInfoW>();
                if SHGetFileInfoW(
                    wide.as_ptr(),
                    0,
                    &mut sfi2,
                    std::mem::size_of::<ShFileInfoW>() as u32,
                    SHGFI_ICON | SHGFI_LARGEICON,
                ) != 0
                    && !sfi2.h_icon.is_null()
                {
                    let rgba = hicon_to_rgba(sfi2.h_icon);
                    DestroyIcon(sfi2.h_icon);
                    if let Some((w, h, data)) = rgba {
                        return Some(trim_transparent_padding(w, h, data));
                    }
                }
                None
            })();
            if co_hr >= 0 {
                CoUninitialize();
            }
            result
        }
    }
}

#[cfg(any(target_os = "macos", test))]
fn resolve_icns_from_plist_json(resources_dir: &Path, plist_json: &Value) -> Option<PathBuf> {
    for key in ["CFBundleIconFile", "CFBundleIconName"] {
        if let Some(raw) = plist_json.get(key).and_then(|v| v.as_str()) {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let direct = resources_dir.join(trimmed);
            if direct.is_file() {
                return Some(direct);
            }
            if !trimmed.to_lowercase().ends_with(".icns") {
                let with_ext = resources_dir.join(format!("{trimmed}.icns"));
                if with_ext.is_file() {
                    return Some(with_ext);
                }
            }
        }
    }
    if let Ok(entries) = fs::read_dir(resources_dir) {
        let mut fallback: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.extension()
                        .and_then(|e| e.to_str())
                        .is_some_and(|e| e.eq_ignore_ascii_case("icns"))
            })
            .collect();
        fallback.sort();
        if let Some(first) = fallback.into_iter().next() {
            return Some(first);
        }
    }
    None
}

#[cfg(target_os = "macos")]
mod mac_icon {
    use super::{is_app_bundle, resolve_icns_from_plist_json};
    use serde_json::Value;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    fn find_bundle_icns(bundle_path: &Path) -> Option<PathBuf> {
        if !is_app_bundle(bundle_path) {
            return None;
        }
        let resources_dir = bundle_path.join("Contents").join("Resources");
        if !resources_dir.is_dir() {
            return None;
        }
        let plist_path = bundle_path.join("Contents").join("Info.plist");
        let plist_json = if plist_path.is_file() {
            Command::new("/usr/bin/plutil")
                .args(["-convert", "json", "-o", "-"])
                .arg(&plist_path)
                .output()
                .ok()
                .filter(|o| o.status.success())
                .and_then(|o| serde_json::from_slice::<Value>(&o.stdout).ok())
                .unwrap_or(Value::Null)
        } else {
            Value::Null
        };
        resolve_icns_from_plist_json(&resources_dir, &plist_json)
    }

    fn convert_icns_with_sips(icns: &Path, dest: &Path) -> bool {
        let ok = Command::new("/usr/bin/sips")
            .args(["-s", "format", "png", "-z", "256", "256"])
            .arg(icns)
            .arg("--out")
            .arg(dest)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        ok && fs::metadata(dest).map(|m| m.len() > 8).unwrap_or(false)
    }

    fn extract_via_nsworkspace(target: &Path, dest: &Path) -> bool {
        const JXA_SCRIPT: &str = r#"
ObjC.import('AppKit');
function run(argv) {
  var src = argv[0];
  var dst = argv[1];
  var img = $.NSWorkspace.sharedWorkspace.iconForFile(src);
  if (!img) return 'err';
  var rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null, 256, 256, 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0
  );
  if (!rep) return 'err';
  rep.setSize($.NSMakeSize(256, 256));
  $.NSGraphicsContext.saveGraphicsState;
  var ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
  $.NSGraphicsContext.setCurrentContext(ctx);
  img.drawInRectFromRectOperationFraction(
    $.NSMakeRect(0, 0, 256, 256),
    $.NSZeroRect,
    $.NSCompositingOperationCopy,
    1.0
  );
  $.NSGraphicsContext.restoreGraphicsState;
  var pngData = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $());
  if (!pngData) return 'err';
  pngData.writeToFileAtomically(dst, true);
  return 'ok';
}
"#;
        let ok = Command::new("/usr/bin/osascript")
            .args(["-l", "JavaScript", "-e", JXA_SCRIPT])
            .arg(target)
            .arg(dest)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        ok && fs::metadata(dest).map(|m| m.len() > 8).unwrap_or(false)
    }

    pub fn extract_icon_png(target: &Path, dest: &Path) -> bool {
        if let Some(icns) = find_bundle_icns(target) {
            if convert_icns_with_sips(&icns, dest) {
                return true;
            }
        }
        extract_via_nsworkspace(target, dest)
    }
}

#[cfg(target_os = "windows")]
fn write_rgba_png(dest: &Path, w: u32, h: u32, rgba: &[u8]) -> Result<(), String> {
    let file = fs::File::create(dest).map_err(|e| format!("Failed to create icon PNG: {e}"))?;
    let writer = std::io::BufWriter::new(file);
    let mut encoder = png::Encoder::new(writer, w, h);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut png_writer = encoder
        .write_header()
        .map_err(|e| format!("PNG header failed: {e}"))?;
    png_writer
        .write_image_data(rgba)
        .map_err(|e| format!("PNG write failed: {e}"))
}

#[tauri::command(async)]
fn extract_app_icon(path: String) -> Result<Option<SavedAsset>, String> {
    let target = validate_local_path(&path)?;
    let dir = default_storage_dir()?;
    let icons_dir = dir.join("assets").join("icons");
    fs::create_dir_all(&icons_dir).map_err(|e| format!("Failed to create icons dir: {e}"))?;

    let key = hash_str(&target.to_string_lossy().to_lowercase());
    let file_name = format!("app_{key:016x}.png");
    let dest = icons_dir.join(&file_name);
    let rel = format!("assets/icons/{file_name}");

    if dest.is_file() {
        return Ok(Some(SavedAsset {
            relative_path: rel,
            absolute_path: dest.to_string_lossy().to_string(),
            name: file_name,
            source_path: None,
        }));
    }

    #[cfg(target_os = "windows")]
    {
        if let Some((w, h, rgba)) = win_icon::extract_icon_rgba(&target) {
            let tmp = icons_dir.join(format!("{file_name}.{}.tmp.png", uuid::Uuid::new_v4()));
            if let Err(e) = write_rgba_png(&tmp, w, h, &rgba) {
                let _ = fs::remove_file(&tmp);
                return Err(e);
            }
            if let Err(e) = fs::rename(&tmp, &dest) {
                let _ = fs::remove_file(&tmp);
                if !dest.is_file() {
                    return Err(format!("Failed to commit icon PNG: {e}"));
                }
            }
            return Ok(Some(SavedAsset {
                relative_path: rel,
                absolute_path: dest.to_string_lossy().to_string(),
                name: file_name,
                source_path: None,
            }));
        }
    }

    #[cfg(target_os = "macos")]
    {
        // sips/osascript can take seconds; write to a unique temp file and rename so a
        // concurrent call never returns a half-written PNG through the cache check above.
        let tmp = icons_dir.join(format!("{file_name}.{}.tmp.png", uuid::Uuid::new_v4()));
        let extracted = mac_icon::extract_icon_png(&target, &tmp);
        if extracted && fs::rename(&tmp, &dest).is_ok() {
            return Ok(Some(SavedAsset {
                relative_path: rel,
                absolute_path: dest.to_string_lossy().to_string(),
                name: file_name,
                source_path: None,
            }));
        }
        let _ = fs::remove_file(&tmp);
    }

    Ok(None)
}

#[tauri::command]
fn launch_app(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let target = validate_local_path(&path)?;
    app.opener()
        .open_path(target.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| format!("Failed to launch application: {e}"))
}

#[tauri::command]
fn restore_trashed_board(
    state: tauri::State<'_, OwnWriteTracker>,
    board_id: String,
) -> Result<BoardMeta, String> {
    let dir = default_storage_dir()?;
    let meta = restore_trashed_board_in(&dir, &board_id)?;
    if let Ok(raw) = load_board_in(&dir, &meta.id) {
        let h = hash_str(&raw);
        if let Ok(mut map) = state.known.lock() {
            map.insert(meta.id.clone(), h);
        }
        if let Ok(mut map) = state.watcher_own.lock() {
            map.insert(meta.id.clone(), h);
        }
    }
    Ok(meta)
}

#[tauri::command]
async fn list_board_backups(board_id: String) -> Result<Vec<BoardBackupMeta>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = default_storage_dir()?;
        list_board_backups_in(&dir, &board_id)
    })
    .await
    .map_err(|e| format!("Backup list task failed: {e}"))?
}

#[tauri::command]
async fn restore_board_backup(
    state: tauri::State<'_, OwnWriteTracker>,
    board_id: String,
    file_name: String,
) -> Result<String, String> {
    let id_for_io = board_id.clone();
    let raw = tauri::async_runtime::spawn_blocking(move || {
        let dir = default_storage_dir()?;
        restore_board_backup_in(&dir, &id_for_io, &file_name)
    })
    .await
    .map_err(|e| format!("Backup restore task failed: {e}"))??;

    let h = hash_str(&raw);
    if let Ok(mut map) = state.known.lock() {
        map.insert(board_id.clone(), h);
    }
    if let Ok(mut map) = state.watcher_own.lock() {
        map.insert(board_id, h);
    }
    Ok(raw)
}

#[tauri::command]
async fn list_trashed_boards() -> Result<Vec<BoardMeta>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dir = default_storage_dir()?;
        list_trashed_boards_in(&dir)
    })
    .await
    .map_err(|e| format!("Trash list task failed: {e}"))?
}

#[tauri::command]
async fn empty_trash() -> Result<CleanupResult, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dir = default_storage_dir()?;
        empty_trash_in(&dir)
    })
    .await
    .map_err(|e| format!("Empty trash task failed: {e}"))?
}

#[tauri::command]
fn duplicate_board(
    state: tauri::State<'_, OwnWriteTracker>,
    board_id: String,
) -> Result<BoardMeta, String> {
    let dir = default_storage_dir()?;
    let meta = duplicate_board_in(&dir, &board_id)?;
    if let Ok(raw) = load_board_in(&dir, &meta.id) {
        let h = hash_str(&raw);
        if let Ok(mut map) = state.known.lock() {
            map.insert(meta.id.clone(), h);
        }
        if let Ok(mut map) = state.watcher_own.lock() {
            map.insert(meta.id.clone(), h);
        }
    }
    Ok(meta)
}

fn check_paths_exist_sync(paths: Vec<String>) -> Vec<String> {
    paths
        .into_iter()
        .filter(|p| !Path::new(p).exists())
        .collect()
}

#[tauri::command]
async fn check_paths_exist(paths: Vec<String>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || check_paths_exist_sync(paths))
        .await
        .unwrap_or_default()
}

fn collect_files_recursive(dir: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
    // Windows junctions can look like ordinary directories to is_dir().
    let meta = fs::symlink_metadata(dir)?;
    if meta.is_symlink() {
        return Ok(());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Ok(());
        }
    }
    if meta.is_file() {
        out.push(dir.to_owned());
    } else if meta.is_dir() {
        for entry in fs::read_dir(dir)? {
            collect_files_recursive(&entry?.path(), out)?;
        }
    }
    Ok(())
}

fn get_storage_stats_in(base: &Path) -> Result<StorageStats, String> {
    let boards = read_board_list(base)?;
    let mut asset_files = Vec::new();
    collect_files_recursive(&base.join("assets"), &mut asset_files)
        .map_err(|e| format!("Cannot inspect assets: {e}"))?;
    let asset_bytes: u64 = asset_files
        .iter()
        .filter_map(|p| fs::metadata(p).ok().map(|m| m.len()))
        .sum();
    Ok(StorageStats {
        board_count: boards.len(),
        asset_count: asset_files.len(),
        asset_bytes,
    })
}

fn asset_key(base: &Path, value: &str) -> String {
    let normalized = value.replace('\\', "/");
    base.join(normalized)
        .components()
        .collect::<PathBuf>()
        .to_string_lossy()
        .replace('\\', "/")
        .to_lowercase()
}

fn collect_referenced_assets(
    base: &Path,
    live_paths: &[String],
) -> Result<std::collections::HashSet<String>, String> {
    let mut refs: std::collections::HashSet<_> =
        live_paths.iter().map(|p| asset_key(base, p)).collect();
    for dir in [base.to_owned(), base.join(".trash"), base.join(".backups")] {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(e) if dir != base && e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("Cannot inspect {}: {e}", dir.display())),
        };
        for entry in entries {
            let path = entry
                .map_err(|e| format!("Cannot inspect {}: {e}", dir.display()))?
                .path();
            if !path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("canvas"))
            {
                continue;
            }
            let meta = fs::metadata(&path)
                .map_err(|e| format!("Cannot inspect {}: {e}", path.display()))?;
            if meta.is_dir() {
                continue;
            }
            let raw = fs::read_to_string(&path)
                .map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
            let board: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
                .map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
            if !board.is_object() || board.get("nodes").is_some_and(|n| !n.is_array()) {
                return Err(format!("Invalid board in {}", path.display()));
            }
            if let Some(nodes) = board["nodes"].as_array() {
                for node in nodes {
                    for key in ["file", "iconFile", "sourcePath", "appPath"] {
                        if let Some(value) = node[key].as_str() {
                            refs.insert(asset_key(base, value));
                        }
                    }
                }
            }
        }
    }
    Ok(refs)
}

fn clean_unused_assets_in(base: &Path, live_paths: &[String]) -> Result<CleanupResult, String> {
    let mut all_assets = Vec::new();
    collect_files_recursive(&base.join("assets"), &mut all_assets)
        .map_err(|e| format!("Cannot inspect assets: {e}"))?;
    let refs = collect_referenced_assets(base, live_paths)?;
    let mut removed_count = 0usize;
    let mut freed_bytes = 0u64;
    for file_path in all_assets {
        if let Ok(rel) = file_path.strip_prefix(base) {
            let norm = asset_key(base, &rel.to_string_lossy());
            if !refs.contains(&norm) {
                let sz = fs::metadata(&file_path).map(|m| m.len()).unwrap_or(0);
                match fs::remove_file(&file_path) {
                    Ok(()) => {
                        removed_count += 1;
                        freed_bytes += sz;
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                    Err(e) => return Err(format!(
                        "Removed {removed_count} assets before cleanup stopped at {}: {e}",
                        rel.display()
                    )),
                }
            }
        }
    }
    Ok(CleanupResult {
        removed_count,
        freed_bytes,
    })
}

#[tauri::command]
async fn get_storage_stats() -> Result<StorageStats, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dir = default_storage_dir()?;
        get_storage_stats_in(&dir)
    })
    .await
    .map_err(|e| format!("Failed to read storage stats: {e}"))?
}

#[tauri::command]
async fn clean_unused_assets(live_paths: Option<Vec<String>>) -> Result<CleanupResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = default_storage_dir()?;
        clean_unused_assets_in(&dir, live_paths.as_deref().unwrap_or_default())
    })
    .await
    .map_err(|e| format!("Failed to clean unused assets: {e}"))?
}

#[cfg(target_os = "windows")]
fn read_windows_cf_hdrop() -> Vec<String> {
    use std::ffi::c_void;
    const CF_HDROP: u32 = 15;

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(hwnd: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn GetClipboardData(u_format: u32) -> *mut c_void;
    }
    #[link(name = "shell32")]
    extern "system" {
        fn DragQueryFileW(hdrop: *mut c_void, i_file: u32, lpsz_file: *mut u16, cch: u32) -> u32;
    }

    let mut out = Vec::new();
    unsafe {
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return out;
        }
        let hdrop = GetClipboardData(CF_HDROP);
        if !hdrop.is_null() {
            let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, std::ptr::null_mut(), 0);
            for i in 0..count.min(64) {
                let len = DragQueryFileW(hdrop, i, std::ptr::null_mut(), 0);
                if len > 0 && len < 4096 {
                    let mut buf = vec![0u16; (len + 1) as usize];
                    let written = DragQueryFileW(hdrop, i, buf.as_mut_ptr(), len + 1);
                    if written > 0 {
                        if let Ok(s) = String::from_utf16(&buf[..written as usize]) {
                            out.push(s);
                        }
                    }
                }
            }
        }
        CloseClipboard();
    }
    out
}

#[cfg(target_os = "macos")]
fn read_macos_clipboard_file_paths() -> Vec<String> {
    const JXA_SCRIPT: &str = r#"
ObjC.import('AppKit');
function run() {
  var pb = $.NSPasteboard.generalPasteboard;
  var fileUrlType = $.NSPasteboardTypeFileURL || $('public.file-url');
  var items = pb.pasteboardItems;
  var out = [];
  if (items) {
    var n = Math.min(items.count, 64);
    for (var i = 0; i < n; i++) {
      var s = items.objectAtIndex(i).stringForType(fileUrlType);
      if (s && s.js) {
        var u = $.NSURL.URLWithString(s);
        if (u) {
          var fp = u.filePathURL;
          var p = fp ? fp.path : u.path;
          if (p && p.js) out.push(p.js);
        }
      }
    }
  }
  return JSON.stringify(out);
}
"#;
    let Ok(output) = Command::new("/usr/bin/osascript")
        .args(["-l", "JavaScript", "-e", JXA_SCRIPT])
        .output()
    else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    let raw = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str::<Vec<String>>(raw.trim()).unwrap_or_default()
}

#[cfg_attr(target_os = "macos", tauri::command(async))]
#[cfg_attr(not(target_os = "macos"), tauri::command)]
fn read_clipboard_file_paths() -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        read_windows_cf_hdrop()
    }
    #[cfg(target_os = "macos")]
    {
        read_macos_clipboard_file_paths()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Vec::new()
    }
}

#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Clone, PartialEq, Eq)]
struct MacMenuAccelerators {
    undo: Option<String>,
    redo: Option<String>,
    select_all: Option<String>,
    open_settings: Option<String>,
}

#[cfg(any(target_os = "macos", test))]
fn combo_to_macos_accelerator(combo: &str) -> Option<String> {
    let trimmed = combo.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parts: Vec<&str> = trimmed
        .split('+')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();
    let (&raw_key, raw_mods) = parts.split_last()?;
    let mut mods = Vec::new();
    for &m in raw_mods {
        match m.to_lowercase().as_str() {
            "ctrl" | "cmd" | "meta" | "cmdorctrl" | "super" => {
                if !mods.contains(&"CmdOrCtrl") {
                    mods.push("CmdOrCtrl");
                }
            }
            "alt" | "option" => {
                if !mods.contains(&"Alt") {
                    mods.push("Alt");
                }
            }
            "shift" => {
                if !mods.contains(&"Shift") {
                    mods.push("Shift");
                }
            }
            _ => return None,
        }
    }
    let key_lower = raw_key.to_lowercase();
    let key = match key_lower.as_str() {
        "space" => "Space".to_string(),
        "enter" | "return" => "Enter".to_string(),
        "backspace" => "Backspace".to_string(),
        "delete" => "Delete".to_string(),
        "escape" | "esc" => "Escape".to_string(),
        "tab" => "Tab".to_string(),
        "arrowup" | "up" => "Up".to_string(),
        "arrowdown" | "down" => "Down".to_string(),
        "arrowleft" | "left" => "Left".to_string(),
        "arrowright" | "right" => "Right".to_string(),
        "=" | "-" | "," | "." | "/" | "\\" | "[" | "]" | ";" | "'" | "`" => key_lower,
        s if s.len() == 1 && s.chars().all(|c| c.is_ascii_alphanumeric()) => s.to_uppercase(),
        s if s.starts_with('f')
            && s.len() >= 2
            && s[1..].parse::<u8>().is_ok_and(|n| (1..=24).contains(&n)) =>
        {
            s.to_uppercase()
        }
        _ => return None,
    };
    if mods.is_empty() {
        Some(key)
    } else {
        Some(format!("{}+{}", mods.join("+"), key))
    }
}

#[cfg(any(target_os = "macos", test))]
fn macos_menu_accelerators_from_settings(settings_json: &Value) -> MacMenuAccelerators {
    let kb = settings_json.get("keybindings").and_then(|v| v.as_object());
    let resolve = |action: &str, default_accel: &str| -> Option<String> {
        match kb.and_then(|m| m.get(action)).and_then(|v| v.as_str()) {
            None => Some(default_accel.to_string()),
            Some(s) if s.trim().is_empty() => None,
            Some(s) => combo_to_macos_accelerator(s),
        }
    };
    let redo = match kb.and_then(|m| m.get("redo")).and_then(|v| v.as_str()) {
        None => Some("CmdOrCtrl+Shift+Z".to_string()),
        Some(s) if s.trim().is_empty() => None,
        Some(s) if s.trim().eq_ignore_ascii_case("ctrl+y") => Some("CmdOrCtrl+Shift+Z".to_string()),
        Some(s) => combo_to_macos_accelerator(s),
    };
    MacMenuAccelerators {
        undo: resolve("undo", "CmdOrCtrl+Z"),
        redo,
        select_all: resolve("selectAll", "CmdOrCtrl+A"),
        open_settings: resolve("openSettings", "CmdOrCtrl+,"),
    }
}

#[cfg(target_os = "macos")]
struct MacMenuHandles {
    undo: tauri::menu::MenuItem<tauri::Wry>,
    redo: tauri::menu::MenuItem<tauri::Wry>,
    select_all: tauri::menu::MenuItem<tauri::Wry>,
    open_settings: tauri::menu::MenuItem<tauri::Wry>,
}

#[cfg(target_os = "macos")]
fn sync_macos_menu_accelerators(app: &tauri::AppHandle, settings_json: &Value) {
    let accels = macos_menu_accelerators_from_settings(settings_json);
    if let Some(handles) = app.try_state::<MacMenuHandles>() {
        let _ = handles.undo.set_accelerator(accels.undo.as_deref());
        let _ = handles.redo.set_accelerator(accels.redo.as_deref());
        let _ = handles
            .select_all
            .set_accelerator(accels.select_all.as_deref());
        let _ = handles
            .open_settings
            .set_accelerator(accels.open_settings.as_deref());
    }
}

#[cfg(target_os = "macos")]
fn install_macos_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};

    let settings_json = default_storage_dir()
        .ok()
        .and_then(|dir| load_settings_in(&dir).ok())
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .unwrap_or(Value::Null);
    let accels = macos_menu_accelerators_from_settings(&settings_json);

    let app_name = app.package_info().name.clone();
    let settings_item = MenuItem::with_id(
        app,
        "app-settings",
        "Settings...",
        true,
        accels.open_settings.as_deref(),
    )?;
    let app_submenu = Submenu::with_items(
        app,
        app_name,
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &settings_item,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;

    let undo_item = MenuItem::with_id(app, "edit-undo", "Undo", true, accels.undo.as_deref())?;
    let redo_item = MenuItem::with_id(app, "edit-redo", "Redo", true, accels.redo.as_deref())?;
    let select_all_item = MenuItem::with_id(
        app,
        "edit-select-all",
        "Select All",
        true,
        accels.select_all.as_deref(),
    )?;
    let edit_submenu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &undo_item,
            &redo_item,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &select_all_item,
        ],
    )?;

    let window_submenu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;

    let menu = Menu::with_items(app, &[&app_submenu, &edit_submenu, &window_submenu])?;
    app.set_menu(menu)?;
    app.manage(MacMenuHandles {
        undo: undo_item,
        redo: redo_item,
        select_all: select_all_item,
        open_settings: settings_item,
    });
    Ok(())
}

#[cfg(target_os = "windows")]
fn apply_dark_titlebar(window: &tauri::WebviewWindow) {
    use std::ffi::c_void;
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            dw_attribute: u32,
            pv_attribute: *const c_void,
            cb_attribute: u32,
        ) -> i32;
    }
    if let Ok(hwnd) = window.hwnd() {
        let dark: i32 = 1;
        unsafe {
            // DWMWA_USE_IMMERSIVE_DARK_MODE = 20
            let _ = DwmSetWindowAttribute(
                hwnd.0,
                20,
                &dark as *const i32 as *const c_void,
                std::mem::size_of::<i32>() as u32,
            );
        }
    }
}

#[tauri::command]
fn reveal_main_window(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    apply_dark_titlebar(&window);
    #[cfg(target_os = "macos")]
    let _ = window.set_theme(Some(tauri::Theme::Dark));
    window
        .show()
        .map_err(|e| format!("Failed to show window: {e}"))?;
    let _ = window.set_focus();
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let known_tracker = Arc::new(Mutex::new(HashMap::<String, u64>::new()));
    let watcher_tracker = Arc::new(Mutex::new(HashMap::<String, u64>::new()));
    let watcher_own_for_thread = Arc::clone(&watcher_tracker);

    tauri::Builder::default()
        .manage(OwnWriteTracker {
            known: known_tracker,
            watcher_own: watcher_tracker,
        })
        .on_menu_event(|app, event| {
            let action = match event.id().as_ref() {
                "edit-undo" => Some("undo"),
                "edit-redo" => Some("redo"),
                "edit-select-all" => Some("selectAll"),
                "app-settings" => Some("openSettings"),
                _ => None,
            };
            if let Some(action) = action {
                let _ = app.emit("slate:menu-action", action);
            }
        })
        .setup(move |app| {
            if let Ok(storage_dir) = default_storage_dir() {
                let _ = app.asset_protocol_scope().allow_directory(&storage_dir, true);
            }
            #[cfg(target_os = "macos")]
            install_macos_menu(app)?;
            if let Some(main_win) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                apply_dark_titlebar(&main_win);
                #[cfg(target_os = "macos")]
                let _ = main_win.set_theme(Some(tauri::Theme::Dark));
                let fallback_win = main_win.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(450));
                    if !fallback_win.is_visible().unwrap_or(false) {
                        let _ = fallback_win.show();
                        let _ = fallback_win.set_focus();
                    }
                });
            }
            let handle = app.handle().clone();
            let own_writes = Arc::clone(&watcher_own_for_thread);
            std::thread::spawn(move || {
                let Ok(base) = default_storage_dir() else {
                    return;
                };
                let mut stamp_cache: HashMap<String, (FileStamp, u64)> = HashMap::new();
                let (mut prev_boards, mut prev_settings) =
                    scan_storage_hashes_cached(&base, &mut stamp_cache);
                loop {
                    std::thread::sleep(Duration::from_millis(400));
                    let (next_boards, next_settings) =
                        scan_storage_hashes_cached(&base, &mut stamp_cache);
                    if prev_boards == next_boards && prev_settings == next_settings {
                        continue;
                    }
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
                    if let Ok(mut map) = own_writes.lock() {
                        for (id, &h) in &next_boards {
                            if prev_boards.get(id) != Some(&h) && map.get(id) == Some(&h) {
                                map.remove(id);
                            }
                        }
                        if prev_settings != next_settings {
                            if let Some(sh) = next_settings {
                                if map.get("__settings__") == Some(&sh) {
                                    map.remove("__settings__");
                                }
                            }
                        }
                    }
                    if diff.list_changed {
                        let _ = handle.emit("slate:boards-changed", ());
                    }
                    for board_id in diff.changed_boards {
                        let _ = handle.emit("slate:board-external-change", board_id);
                    }
                    if diff.settings_changed {
                        #[cfg(target_os = "macos")]
                        if let Ok(raw) = load_settings_in(&base) {
                            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                                sync_macos_menu_accelerators(&handle, &parsed);
                            }
                        }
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
            read_image_bytes,
            inspect_local_path,
            pick_local_files,
            pick_local_folder,
            pick_image_files,
            save_export_file,
            open_local_path,
            reveal_in_explorer,
            open_url,
            list_installed_apps,
            pick_app_file,
            extract_app_icon,
            launch_app,
            restore_trashed_board,
            list_board_backups,
            restore_board_backup,
            list_trashed_boards,
            empty_trash,
            duplicate_board,
            check_paths_exist,
            get_storage_stats,
            clean_unused_assets,
            read_clipboard_file_paths,
            reveal_main_window,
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
        assert_eq!(sanitize_board_name("CON.txt"), "CON_board.txt");
    }

    #[test]
    fn generated_board_ids_keep_their_suffix_through_save_and_restore() {
        let dir = temp_test_dir("long_ids");
        let name = "A..B".repeat(20);
        let first = create_board_in(&dir, &name).unwrap();
        let original = load_board_in(&dir, &first.id).unwrap();
        let second = create_board_in(&dir, &name).unwrap();
        let copy = duplicate_board_in(&dir, &first.id).unwrap();
        save_board_in(&dir, &second.id, r#"{"version":2}"#).unwrap();
        delete_board_in(&dir, &second.id).unwrap();
        let restored = restore_trashed_board_in(&dir, &second.id).unwrap();
        assert!(load_board_in(&dir, &restored.id).unwrap().contains("version"));
        assert_eq!(load_board_in(&dir, &first.id).unwrap(), original);
        assert_eq!(load_board_in(&dir, &copy.id).unwrap(), original);
        assert!(board_file_path(&dir, "../escape").is_err());
        let _ = fs::remove_dir_all(&dir);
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
        assert!(save_board_in(&dir, "Project Beta", &payload).is_err());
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
        assert_eq!(resolved, fs::canonicalize(saved.absolute_path).unwrap());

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

    #[test]
    fn test_start_menu_app_scanner_filters_and_dedupes() {
        let dir = temp_test_dir("apps");
        fs::write(dir.join("VS Code.lnk"), b"lnk").unwrap();
        fs::write(dir.join("Uninstall VS Code.lnk"), b"lnk").unwrap();
        let sub = dir.join("Sub");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("vs code.lnk"), b"lnk").unwrap();
        fs::write(sub.join("Obsidian.lnk"), b"lnk").unwrap();

        let apps = scan_start_menu_apps_in(std::slice::from_ref(&dir));
        assert_eq!(apps.len(), 2);
        assert_eq!(apps[0].name, "Obsidian");
        assert!(apps[1].name.eq_ignore_ascii_case("VS Code"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_soft_delete_trash_restore_and_duplicate() {
        let dir = temp_test_dir("trash");
        let b = create_board_in(&dir, "Design Board").unwrap();
        let dup = duplicate_board_in(&dir, &b.id).unwrap();
        assert_eq!(dup.name, "Design Board Copy");

        delete_board_in(&dir, &b.id).unwrap();
        assert!(!dir.join("Design Board.canvas").exists());
        assert!(dir.join(".trash").join("Design Board.canvas").is_file());

        let restored = restore_trashed_board_in(&dir, &b.id).unwrap();
        assert_eq!(restored.id, "Design Board");
        assert!(dir.join("Design Board.canvas").is_file());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_rolling_backups_cap_at_three() {
        let dir = temp_test_dir("backups");
        let b = create_board_in(&dir, "Notes").unwrap();
        let path = board_file_path(&dir, &b.id).unwrap();
        for i in 0..5 {
            fs::write(&path, format!(r#"{{"nodes":[],"edges":[],"v":{i}}}"#)).unwrap();
            write_rolling_backup(&dir, &b.id, &path, 0);
            std::thread::sleep(Duration::from_millis(4));
        }
        let count = fs::read_dir(dir.join(".backups"))
            .unwrap()
            .flatten()
            .count();
        assert_eq!(count, 3);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_read_image_bytes_and_traversal_block() {
        let dir = temp_test_dir("img_bytes");
        ensure_storage_dirs(&dir).unwrap();
        let payload = b"\x89PNG\r\n\x1a\nraw-bytes";
        fs::write(dir.join("assets").join("sample.png"), payload).unwrap();

        let got = read_image_bytes_in(&dir, "assets/sample.png").unwrap();
        assert_eq!(got, payload);
        assert!(read_image_bytes_in(&dir, "../escape.png").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_list_and_restore_board_backups_with_traversal_guard() {
        let dir = temp_test_dir("backup_restore");
        let b = create_board_in(&dir, "Roadmap").unwrap();
        let path = board_file_path(&dir, &b.id).unwrap();

        fs::write(&path, r#"{"nodes":[{"id":"v1"}],"edges":[]}"#).unwrap();
        write_rolling_backup(&dir, &b.id, &path, 0);
        std::thread::sleep(Duration::from_millis(5));
        fs::write(&path, r#"{"nodes":[{"id":"v2"}],"edges":[]}"#).unwrap();
        write_rolling_backup(&dir, &b.id, &path, 0);
        fs::write(&path, r#"{"nodes":[{"id":"v3-live"}],"edges":[]}"#).unwrap();

        let backups = list_board_backups_in(&dir, &b.id).unwrap();
        assert_eq!(backups.len(), 2);
        assert!(backups[0].timestamp_ms > backups[1].timestamp_ms);

        // Path traversal and mismatched board prefix are rejected
        assert!(restore_board_backup_in(&dir, &b.id, "../Roadmap.canvas").is_err());
        assert!(restore_board_backup_in(&dir, &b.id, "Other_12345.canvas").is_err());

        // Restoring older v1 snapshot succeeds and preserves live v3 in backups
        let restored = restore_board_backup_in(&dir, &b.id, &backups[1].file_name).unwrap();
        assert!(restored.contains("v1"));
        assert!(load_board_in(&dir, &b.id).unwrap().contains("v1"));
        assert_eq!(list_board_backups_in(&dir, &b.id).unwrap().len(), 3);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_list_and_empty_trash() {
        let dir = temp_test_dir("empty_trash");
        let a = create_board_in(&dir, "Board A").unwrap();
        let b = create_board_in(&dir, "Board B").unwrap();
        delete_board_in(&dir, &a.id).unwrap();
        delete_board_in(&dir, &b.id).unwrap();

        let trashed = list_trashed_boards_in(&dir).unwrap();
        assert_eq!(trashed.len(), 2);

        let cleared = empty_trash_in(&dir).unwrap();
        assert_eq!(cleared.removed_count, 2);
        assert!(cleared.freed_bytes > 0);
        assert!(list_trashed_boards_in(&dir).unwrap().is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_cleanup_checks_recovery_boards_before_removing_any_assets() {
        let dir = temp_test_dir("recovery_refs");
        ensure_storage_dirs(&dir).unwrap();
        let image = dir.join("assets/old.png");
        fs::write(&image, b"image").unwrap();
        let backups = dir.join(".backups");
        fs::create_dir(&backups).unwrap();
        let backup = backups.join("Version_1.CANVAS");
        fs::write(&backup, "{").unwrap();
        assert!(clean_unused_assets_in(&dir, &[]).is_err());
        assert!(image.exists());
        fs::write(&backup, r#"{"nodes":[{"file":"./assets/old.png"}]}"#).unwrap();
        let pending = dir.join("assets/pending.png");
        fs::write(&pending, b"pending").unwrap();
        let live_paths = [pending.to_string_lossy().into_owned()];
        assert_eq!(clean_unused_assets_in(&dir, &live_paths).unwrap().removed_count, 0);
        assert!(image.exists());
        assert!(pending.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    #[cfg(windows)]
    fn test_cleanup_reports_a_locked_unused_asset() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = temp_test_dir("locked_asset");
        ensure_storage_dirs(&dir).unwrap();
        let asset = dir.join("assets/locked.png");
        fs::write(&asset, b"fixture").unwrap();
        let lock = fs::OpenOptions::new().read(true).share_mode(0).open(&asset).unwrap();
        let error = clean_unused_assets_in(&dir, &[]).unwrap_err();
        assert!(error.contains("locked.png"));
        assert!(asset.exists());
        drop(lock);
        assert_eq!(clean_unused_assets_in(&dir, &[]).unwrap().removed_count, 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_empty_storage_stats_do_not_create_a_board() {
        let dir = temp_test_dir("empty_stats");
        ensure_storage_dirs(&dir).unwrap();
        assert_eq!(get_storage_stats_in(&dir).unwrap().board_count, 0);
        assert!(!dir.join("Untitled Board.canvas").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_unused_asset_cleanup_preserves_active_and_trashed_refs() {
        let dir = temp_test_dir("cleanup");
        ensure_storage_dirs(&dir).unwrap();
        let icons_dir = dir.join("assets").join("icons");
        fs::create_dir_all(&icons_dir).unwrap();

        fs::write(dir.join("assets").join("keep.png"), b"12345").unwrap();
        fs::write(icons_dir.join("trashed_icon.png"), b"123456").unwrap();
        fs::write(dir.join("assets").join("orphan.png"), b"1234567890").unwrap();

        let active_doc = serde_json::json!({
            "nodes": [{ "id": "n1", "type": "image", "x": 0, "y": 0, "width": 100, "height": 100, "file": "assets/keep.png" }],
            "edges": []
        })
        .to_string();
        let active = create_board_in(&dir, "Active").unwrap();
        save_board_in(&dir, &active.id, &active_doc).unwrap();

        let trashed_doc = serde_json::json!({
            "nodes": [{ "id": "a1", "type": "app", "x": 0, "y": 0, "width": 108, "height": 124, "iconFile": "assets/icons/trashed_icon.png" }],
            "edges": []
        })
        .to_string();
        let old = create_board_in(&dir, "OldBoard").unwrap();
        save_board_in(&dir, &old.id, &trashed_doc).unwrap();
        delete_board_in(&dir, "OldBoard").unwrap();

        let stats = get_storage_stats_in(&dir).unwrap();
        assert_eq!(stats.board_count, 1);
        assert_eq!(stats.asset_count, 3);

        let cleaned = clean_unused_assets_in(&dir, &[]).unwrap();
        assert_eq!(cleaned.removed_count, 1);
        assert_eq!(cleaned.freed_bytes, 10);
        assert!(dir.join("assets").join("keep.png").is_file());
        assert!(icons_dir.join("trashed_icon.png").is_file());
        assert!(!dir.join("assets").join("orphan.png").exists());

        let missing = check_paths_exist_sync(vec![
            dir.join("assets").join("keep.png").to_string_lossy().to_string(),
            dir.join("assets").join("orphan.png").to_string_lossy().to_string(),
        ]);
        assert_eq!(missing.len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_macos_app_bundle_inspection_and_scanning() {
        let dir = temp_test_dir("macos_apps");
        let safari = dir.join("Safari.app");
        let nested_helper = safari.join("Contents").join("MacOS").join("Helper.app");
        fs::create_dir_all(&nested_helper).unwrap();
        let sub = dir.join("Utilities");
        let term = sub.join("Terminal.app");
        fs::create_dir_all(&term).unwrap();
        let dup_safari = sub.join("safari.app");
        fs::create_dir_all(&dup_safari).unwrap();
        let hidden = dir.join(".Hidden.app");
        fs::create_dir_all(&hidden).unwrap();

        let info = inspect_path_impl(&safari.to_string_lossy()).unwrap();
        assert!(!info.is_dir);
        assert_eq!(info.extension, "app");
        assert!(!info.is_image);
        assert_eq!(info.name, "Safari.app");

        let apps = scan_macos_apps_in(std::slice::from_ref(&dir));
        assert_eq!(apps.len(), 2);
        assert!(apps[0].name.eq_ignore_ascii_case("Safari"));
        assert_eq!(apps[1].name, "Terminal");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_macos_plist_icns_resolution() {
        let dir = temp_test_dir("macos_icns");
        let res = dir.join("Resources");
        fs::create_dir_all(&res).unwrap();
        fs::write(res.join("AppIcon.icns"), b"icns").unwrap();
        fs::write(res.join("Other.icns"), b"icns").unwrap();

        let plist_no_ext = serde_json::json!({ "CFBundleIconFile": "AppIcon" });
        assert_eq!(
            resolve_icns_from_plist_json(&res, &plist_no_ext).unwrap(),
            res.join("AppIcon.icns")
        );

        let plist_name = serde_json::json!({ "CFBundleIconName": "Other.icns" });
        assert_eq!(
            resolve_icns_from_plist_json(&res, &plist_name).unwrap(),
            res.join("Other.icns")
        );

        let plist_empty = serde_json::json!({});
        assert_eq!(
            resolve_icns_from_plist_json(&res, &plist_empty).unwrap(),
            res.join("AppIcon.icns")
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_macos_menu_accelerators_follow_keybindings() {
        assert_eq!(
            combo_to_macos_accelerator("ctrl+z").as_deref(),
            Some("CmdOrCtrl+Z")
        );
        assert_eq!(
            combo_to_macos_accelerator("ctrl+shift+z").as_deref(),
            Some("CmdOrCtrl+Shift+Z")
        );
        assert_eq!(
            combo_to_macos_accelerator("ctrl+alt+,").as_deref(),
            Some("CmdOrCtrl+Alt+,")
        );
        assert_eq!(combo_to_macos_accelerator(""), None);

        let defaults = macos_menu_accelerators_from_settings(&serde_json::json!({}));
        assert_eq!(defaults.undo.as_deref(), Some("CmdOrCtrl+Z"));
        assert_eq!(defaults.redo.as_deref(), Some("CmdOrCtrl+Shift+Z"));
        assert_eq!(defaults.select_all.as_deref(), Some("CmdOrCtrl+A"));
        assert_eq!(defaults.open_settings.as_deref(), Some("CmdOrCtrl+,"));

        let custom = macos_menu_accelerators_from_settings(&serde_json::json!({
            "keybindings": {
                "undo": "ctrl+u",
                "redo": "",
                "selectAll": "ctrl+shift+a",
                "openSettings": ""
            }
        }));
        assert_eq!(custom.undo.as_deref(), Some("CmdOrCtrl+U"));
        assert_eq!(custom.redo, None);
        assert_eq!(custom.select_all.as_deref(), Some("CmdOrCtrl+Shift+A"));
        assert_eq!(custom.open_settings, None);
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn test_macos_real_system_integration() {
        let apps = list_installed_apps();
        assert!(
            !apps.is_empty(),
            "Expected macOS system apps in /Applications or /System/Applications"
        );
        let dir = temp_test_dir("macos_real_icon");
        let dest = dir.join("icon.png");
        let sample_app = [
            "/System/Applications/Calculator.app",
            "/System/Applications/TextEdit.app",
            "/System/Applications/Utilities/Terminal.app",
        ]
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_dir())
        .or_else(|| apps.first().map(|a| PathBuf::from(&a.path)))
        .expect("Expected at least one macOS .app bundle");
        assert!(
            mac_icon::extract_icon_png(&sample_app, &dest),
            "Failed to extract icon from {}",
            sample_app.display()
        );
        let bytes = fs::read(&dest).unwrap();
        assert!(bytes.starts_with(b"\x89PNG\r\n\x1a\n"));

        // Verify NSPasteboard file URL roundtrip via read_clipboard_file_paths
        let probe = dir.join("clipboard_probe.txt");
        fs::write(&probe, "probe").unwrap();
        let canonical_probe = fs::canonicalize(&probe).unwrap_or(probe.clone());
        let set_script = r#"
ObjC.import('AppKit');
function run(argv) {
  var pb = $.NSPasteboard.generalPasteboard;
  var fileUrlType = $.NSPasteboardTypeFileURL || $('public.file-url');
  pb.clearContents;
  var url = $.NSURL.fileURLWithPath(argv[0]);
  pb.writeObjects($([url]));
  // Force synchronous pasteboard commit before osascript exits
  pb.stringForType(fileUrlType);
  return 'ok';
}
"#;
        let expected = canonical_probe.to_string_lossy().to_string();
        let mut pasted = Vec::new();
        for attempt in 0..3 {
            let status = Command::new("/usr/bin/osascript")
                .args(["-l", "JavaScript", "-e", set_script])
                .arg(&canonical_probe)
                .status()
                .expect("osascript should run on macOS");
            assert!(status.success(), "Failed to populate NSPasteboard in test");
            pasted = read_clipboard_file_paths();
            if pasted.iter().any(|p| p == &expected) {
                break;
            }
            if attempt < 2 {
                std::thread::sleep(Duration::from_millis(200));
            }
        }
        assert!(
            pasted.iter().any(|p| p == &expected),
            "Expected clipboard paths {:?} to contain {}",
            pasted,
            expected
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
