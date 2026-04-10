use base64::Engine;
use chrono::Utc;
use regex::Regex;
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Arc,
    thread,
    time::{Duration as StdDuration, Instant},
};
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::time::{sleep, Duration};
use tracing::{error, info};
use uuid::Uuid;

#[derive(Clone)]
struct AppState {
    db_path: PathBuf,
    config_path: PathBuf,
    assets_dir: PathBuf,
    ocr_worker_path: PathBuf,
}

#[derive(Debug, thiserror::Error)]
enum AppError {
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("DB error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Request error: {0}")]
    Request(#[from] reqwest::Error),
    #[error("{0}")]
    Message(String),
}

impl From<AppError> for String {
    fn from(value: AppError) -> Self {
        value.to_string()
    }
}

#[derive(Serialize, Deserialize, Clone)]
struct LlmConfig {
    provider: String,
    base_url: String,
    api_key: String,
    model: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct OcrConfig {
    python_path: String,
    model_dir: Option<String>,
    lang: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct UiConfig {
    theme: String,
    keep_source_image_default: bool,
}

#[derive(Serialize, Deserialize, Clone)]
struct AppConfig {
    llm: LlmConfig,
    ocr: OcrConfig,
    app: UiConfig,
}

impl Default for AppConfig {
    fn default() -> Self {
        let default_api_key = std::env::var("DEEPSEEK_API_KEY")
            .or_else(|_| std::env::var("OPENAI_API_KEY"))
            .unwrap_or_default();
        let default_python_path = detect_local_python_exe().unwrap_or_else(|| "python".to_string());
        Self {
            llm: LlmConfig {
                provider: "deepseek".to_string(),
                base_url: "https://api.deepseek.com/v1".to_string(),
                api_key: default_api_key,
                model: "deepseek-chat".to_string(),
            },
            ocr: OcrConfig {
                python_path: default_python_path,
                model_dir: None,
                lang: "en".to_string(),
            },
            app: UiConfig {
                theme: "dark".to_string(),
                keep_source_image_default: true,
            },
        }
    }
}

fn detect_local_python_exe() -> Option<String> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")?;
    let python_root = PathBuf::from(local_app_data).join("Programs").join("Python");
    let entries = fs::read_dir(python_root).ok()?;

    let mut candidates = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path().join("python.exe"))
        .filter(|path| path.exists())
        .collect::<Vec<_>>();

    candidates.sort();
    candidates
        .last()
        .map(|path| path.to_string_lossy().to_string())
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum ImportImageInput {
    FilePath { value: String },
    Base64 { value: String, file_name: Option<String> },
}

#[derive(Serialize)]
struct ImportImageResponse {
    image_id: String,
    original_path: String,
    preview_path: String,
}

#[derive(Serialize, Deserialize)]
struct OcrToken {
    text: String,
    confidence: f64,
    bbox: Vec<Vec<f64>>,
}

#[derive(Serialize)]
struct RunOcrResponse {
    image_id: String,
    tokens: Vec<OcrToken>,
    cleaned: Vec<String>,
    warning: Option<String>,
}

#[derive(Deserialize)]
struct SaveVocabularyRequest {
    words: Vec<String>,
    import_date: String,
    image_id: Option<String>,
    image_ids: Option<Vec<String>>,
    keep_context: bool,
}

#[derive(Serialize)]
struct SaveVocabularyResponse {
    inserted: Vec<String>,
    skipped: Vec<String>,
}

#[derive(Deserialize)]
struct ListVocabularyRequest {
    date: Option<String>,
    query: Option<String>,
}

#[derive(Serialize)]
struct VocabularyItem {
    id: i64,
    word: String,
    import_date: String,
    is_learned: bool,
    source_image_preview_path: Option<String>,
}

#[derive(Serialize)]
struct VocabularyGroup {
    date: String,
    words: Vec<VocabularyItem>,
}

#[derive(Serialize)]
struct ListVocabularyResponse {
    groups: Vec<VocabularyGroup>,
}

#[derive(Deserialize)]
struct GenerateLearningRequest {
    words: Vec<String>,
    prompt: String,
    mode: String,
}

#[derive(Serialize)]
struct GenerateLearningResponse {
    request_id: String,
}

#[derive(Clone, Serialize)]
struct LearningChunkEvent {
    request_id: String,
    chunk: String,
}

#[derive(Clone, Serialize)]
struct LearningDoneEvent {
    request_id: String,
    content: String,
}

#[derive(Clone, Serialize)]
struct LearningErrorEvent {
    request_id: String,
    error: String,
}

#[derive(Serialize)]
struct LookupWordResponse {
    word: String,
    meaning: String,
    phonetic: Option<String>,
    source: String,
    cached: bool,
}

#[derive(Deserialize)]
struct OcrWorkerResponse {
    tokens: Vec<OcrToken>,
    warning: Option<String>,
}

#[derive(Deserialize)]
struct OcrBatchWorkerItem {
    image_id: String,
    tokens: Vec<OcrToken>,
    warning: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct OcrBatchWorkerResponse {
    items: Vec<OcrBatchWorkerItem>,
}

#[derive(Serialize)]
struct RunOcrBatchItem {
    image_id: String,
    tokens: Vec<OcrToken>,
    cleaned: Vec<String>,
    warning: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
struct RunOcrBatchResponse {
    items: Vec<RunOcrBatchItem>,
}

fn ensure_dirs_and_state(app: &AppHandle) -> Result<AppState, AppError> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Message(e.to_string()))?;
    let assets_dir = root.join("assets");
    fs::create_dir_all(&assets_dir)?;
    let db_path = root.join("english_learning.sqlite");
    let config_path = root.join("config.json");
    let ocr_worker_path = resolve_ocr_worker_path(app)?;
    Ok(AppState {
        db_path,
        config_path,
        assets_dir,
        ocr_worker_path,
    })
}

fn get_conn(db_path: &Path) -> Result<Connection, AppError> {
    let conn = Connection::open(db_path)?;
    conn.execute_batch(
        r#"
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS source_images (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          image_id TEXT NOT NULL UNIQUE,
          original_path TEXT NOT NULL,
          preview_path TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS user_vocabulary (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          word TEXT NOT NULL,
          word_normalized TEXT NOT NULL,
          import_date TEXT NOT NULL,
          source_image_id INTEGER NULL,
          is_learned INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          FOREIGN KEY(source_image_id) REFERENCES source_images(id) ON DELETE SET NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS ux_vocab_day
          ON user_vocabulary(word_normalized, import_date);
        CREATE TABLE IF NOT EXISTS word_definitions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          word TEXT NOT NULL,
          word_normalized TEXT NOT NULL UNIQUE,
          meaning TEXT NOT NULL,
          phonetic TEXT NULL,
          source TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS generation_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          request_id TEXT NOT NULL UNIQUE,
          words_json TEXT NOT NULL,
          prompt TEXT NOT NULL,
          mode TEXT NOT NULL,
          content TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
    "#,
    )?;
    Ok(conn)
}

fn load_or_init_config(state: &AppState) -> Result<AppConfig, AppError> {
    if !state.config_path.exists() {
        let config = AppConfig::default();
        fs::write(&state.config_path, serde_json::to_string_pretty(&config)?)?;
        return Ok(config);
    }
    let raw = fs::read_to_string(&state.config_path)?;
    let mut parsed = serde_json::from_str::<AppConfig>(&raw).unwrap_or_default();

    if parsed.ocr.python_path.trim().eq_ignore_ascii_case("python") {
        if let Some(detected) = detect_local_python_exe() {
            parsed.ocr.python_path = detected;
            fs::write(&state.config_path, serde_json::to_string_pretty(&parsed)?)?;
        }
    }

    Ok(parsed)
}

fn normalize_word(word: &str) -> String {
    word
        .trim()
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '\'')
        .collect()
}

fn clean_candidate_words(raw: &[OcrToken]) -> Vec<String> {
    let noise = ["battery", "time", "windows", "wifi", "bluetooth", "cpu", "fps", "ctrl", "shift"];
    let pure_symbol = Regex::new(r"^[\d\p{P}\p{S}_]+$").expect("valid regex");
    let valid_word = Regex::new(r"^[a-zA-Z][a-zA-Z\-']{1,32}$").expect("valid regex");

    let mut out = Vec::<String>::new();
    let mut seen = HashSet::<String>::new();
    for token in raw {
        let text = token.text.trim();
        if text.is_empty() {
            continue;
        }
        if pure_symbol.is_match(text) {
            continue;
        }

        for segment in text.split_whitespace() {
            let normalized = normalize_word(segment);
            if normalized.len() < 2 || normalized.len() > 34 {
                continue;
            }
            if noise.contains(&normalized.as_str()) {
                continue;
            }
            if !valid_word.is_match(&normalized) {
                continue;
            }
            if seen.insert(normalized.clone()) {
                out.push(normalized);
            }
        }
    }
    out
}

fn resolve_ocr_worker_path(app: &AppHandle) -> Result<PathBuf, AppError> {
    if let Ok(resource_dir) = app.path().resource_dir() {
        let resource_candidates = [
            resource_dir.join("python").join("ocr_worker.py"),
            resource_dir.join("ocr_worker.py"),
        ];
        for candidate in resource_candidates {
            if candidate.exists() {
                return Ok(candidate);
            }
        }
    }

    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|parent| parent.to_path_buf()))
        .unwrap_or(std::env::current_dir()?);
    let dev_candidate = exe_dir
        .join("..")
        .join("..")
        .join("src-tauri")
        .join("python")
        .join("ocr_worker.py")
        .canonicalize();
    if let Ok(path) = dev_candidate {
        return Ok(path);
    }

    let local_candidate = std::env::current_dir()?.join("src-tauri").join("python").join("ocr_worker.py");
    if local_candidate.exists() {
        return Ok(local_candidate);
    }

    Err(AppError::Message(
        "Cannot find OCR worker (ocr_worker.py). Ensure it is bundled as a resource or exists at src-tauri/python/ocr_worker.py".to_string(),
    ))
}

fn apply_no_window_on_windows(cmd: &mut Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

fn execute_ocr_worker(
    python_path: String,
    worker_path: PathBuf,
    image_path: String,
    lang: String,
    model_dir: Option<String>,
    timeout_seconds: u64,
) -> Result<OcrWorkerResponse, AppError> {
    let mut cmd = Command::new(python_path);
    apply_no_window_on_windows(&mut cmd);
    cmd.env("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True");
    cmd.env("PYTHONIOENCODING", "utf-8");
    cmd.env("PYTHONUTF8", "1");
    cmd.arg(worker_path)
        .arg("--image")
        .arg(image_path)
        .arg("--lang")
        .arg(lang)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(model_dir) = model_dir {
        cmd.arg("--model-dir").arg(model_dir);
    }

    let mut child = cmd.spawn()?;
    let timeout = StdDuration::from_secs(timeout_seconds);
    let started = Instant::now();

    loop {
        match child.try_wait()? {
            Some(_) => {
                let output = child.wait_with_output()?;
                if !output.status.success() {
                    let stderr = String::from_utf8_lossy(&output.stderr);
                    return Err(AppError::Message(format!("OCR worker failed: {}", stderr)));
                }
                let stdout = String::from_utf8_lossy(&output.stdout);
                return serde_json::from_str(&stdout).map_err(AppError::from);
            }
            None => {
                if started.elapsed() > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(AppError::Message(format!(
                        "OCR timeout: exceeded {} seconds",
                        timeout_seconds
                    )));
                }
                thread::sleep(StdDuration::from_millis(150));
            }
        }
    }
}

fn execute_ocr_batch_worker(
    python_path: String,
    worker_path: PathBuf,
    batch_json_path: PathBuf,
    lang: String,
    model_dir: Option<String>,
    timeout_seconds: u64,
) -> Result<OcrBatchWorkerResponse, AppError> {
    let mut cmd = Command::new(python_path);
    apply_no_window_on_windows(&mut cmd);
    cmd.env("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True");
    cmd.env("PYTHONIOENCODING", "utf-8");
    cmd.env("PYTHONUTF8", "1");
    cmd.arg(worker_path)
        .arg("--batch-json")
        .arg(batch_json_path)
        .arg("--lang")
        .arg(lang)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(model_dir) = model_dir {
        cmd.arg("--model-dir").arg(model_dir);
    }

    let mut child = cmd.spawn()?;
    let timeout = StdDuration::from_secs(timeout_seconds);
    let started = Instant::now();

    loop {
        match child.try_wait()? {
            Some(_) => {
                let output = child.wait_with_output()?;
                if !output.status.success() {
                    let stderr = String::from_utf8_lossy(&output.stderr);
                    return Err(AppError::Message(format!(
                        "OCR batch worker failed: {}",
                        stderr
                    )));
                }
                let stdout = String::from_utf8_lossy(&output.stdout);
                return serde_json::from_str(&stdout).map_err(AppError::from);
            }
            None => {
                if started.elapsed() > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(AppError::Message(format!(
                        "OCR batch timeout: exceeded {} seconds",
                        timeout_seconds
                    )));
                }
                thread::sleep(StdDuration::from_millis(150));
            }
        }
    }
}

#[tauri::command]
fn import_image(input: ImportImageInput, state: State<Arc<AppState>>) -> Result<ImportImageResponse, String> {
    let image_id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let mut original_path = state.assets_dir.join(format!("{}_raw.png", image_id));
    let mut preview_path = state.assets_dir.join(format!("{}_preview.png", image_id));

    match input {
        ImportImageInput::FilePath { value } => {
            let source = PathBuf::from(value);
            if !source.exists() {
                return Err("文件不存在".to_string());
            }
            fs::copy(&source, &original_path).map_err(|e| e.to_string())?;
            fs::copy(&source, &preview_path).map_err(|e| e.to_string())?;
        }
        ImportImageInput::Base64 { value, file_name } => {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(value)
                .map_err(|e| e.to_string())?;
            let ext = file_name
                .as_deref()
                .and_then(|name| Path::new(name).extension())
                .and_then(|s| s.to_str())
                .unwrap_or("png")
                .to_string();
            original_path = state.assets_dir.join(format!("{}_raw.{}", image_id, ext));
            preview_path = state.assets_dir.join(format!("{}_preview.{}", image_id, ext));
            let mut file = fs::File::create(&original_path).map_err(|e| e.to_string())?;
            file.write_all(&bytes).map_err(|e| e.to_string())?;
            fs::copy(&original_path, &preview_path).map_err(|e| e.to_string())?;
        }
    }

    let conn = get_conn(&state.db_path).map_err(String::from)?;
    conn.execute(
        "INSERT OR REPLACE INTO source_images(image_id, original_path, preview_path, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![image_id, original_path.to_string_lossy().to_string(), preview_path.to_string_lossy().to_string(), now],
    )
    .map_err(|e| e.to_string())?;

    Ok(ImportImageResponse {
        image_id,
        original_path: original_path.to_string_lossy().to_string(),
        preview_path: preview_path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn run_ocr(image_id: String, state: State<Arc<AppState>>) -> Result<RunOcrResponse, String> {
    let conn = get_conn(&state.db_path).map_err(String::from)?;
    let (original_path,): (String,) = conn
        .query_row(
            "SELECT original_path FROM source_images WHERE image_id = ?1",
            params![image_id.clone()],
            |row| Ok((row.get(0)?,)),
        )
        .map_err(|e| e.to_string())?;

    let config = load_or_init_config(&state).map_err(String::from)?;
    let worker = state.ocr_worker_path.clone();
    let mut cmd = Command::new(&config.ocr.python_path);
    apply_no_window_on_windows(&mut cmd);
    cmd.env("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True");
    cmd.env("PYTHONIOENCODING", "utf-8");
    cmd.env("PYTHONUTF8", "1");
    cmd.arg(worker)
        .arg("--image")
        .arg(&original_path)
        .arg("--lang")
        .arg(config.ocr.lang);
    if let Some(model_dir) = config.ocr.model_dir {
        cmd.arg("--model-dir").arg(model_dir);
    }

    let output = cmd.output().map_err(|e| format!("OCR worker 启动失败: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("OCR worker 执行失败: {}", stderr));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let worker_result: OcrWorkerResponse = serde_json::from_str(&stdout).map_err(|e| e.to_string())?;
    let cleaned = clean_candidate_words(&worker_result.tokens);

    Ok(RunOcrResponse {
        image_id,
        tokens: worker_result.tokens,
        cleaned,
        warning: worker_result.warning,
    })
}

#[tauri::command]
async fn run_ocr_safe(
    image_id: String,
    timeout_seconds: Option<u64>,
    state: State<'_, Arc<AppState>>,
) -> Result<RunOcrResponse, String> {
    let conn = get_conn(&state.db_path).map_err(String::from)?;
    let (original_path,): (String,) = conn
        .query_row(
            "SELECT original_path FROM source_images WHERE image_id = ?1",
            params![image_id.clone()],
            |row| Ok((row.get(0)?,)),
        )
        .map_err(|e| e.to_string())?;

    let config = load_or_init_config(&state).map_err(String::from)?;
    let worker = state.ocr_worker_path.clone();
    let timeout = timeout_seconds.unwrap_or(25).clamp(5, 120);

    let worker_result = tauri::async_runtime::spawn_blocking(move || {
        execute_ocr_worker(
            config.ocr.python_path,
            worker,
            original_path,
            config.ocr.lang,
            config.ocr.model_dir,
            timeout,
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(String::from)?;

    let cleaned = clean_candidate_words(&worker_result.tokens);
    Ok(RunOcrResponse {
        image_id,
        tokens: worker_result.tokens,
        cleaned,
        warning: worker_result.warning,
    })
}

#[tauri::command]
async fn run_ocr_batch(
    image_ids: Vec<String>,
    timeout_seconds: Option<u64>,
    state: State<'_, Arc<AppState>>,
) -> Result<RunOcrBatchResponse, String> {
    if image_ids.is_empty() {
        return Ok(RunOcrBatchResponse { items: vec![] });
    }

    let conn = get_conn(&state.db_path).map_err(String::from)?;
    let mut batch_items = Vec::<serde_json::Value>::new();
    for image_id in &image_ids {
        if let Ok((original_path,)) = conn.query_row(
            "SELECT original_path FROM source_images WHERE image_id = ?1",
            params![image_id],
            |row| Ok((row.get::<_, String>(0)?,)),
        ) {
            batch_items.push(json!({
                "image_id": image_id,
                "image_path": original_path
            }));
        }
    }

    if batch_items.is_empty() {
        return Ok(RunOcrBatchResponse { items: vec![] });
    }

    let config = load_or_init_config(&state).map_err(String::from)?;
    let worker = state.ocr_worker_path.clone();
    let timeout = timeout_seconds.unwrap_or(60).clamp(10, 300);

    let temp_batch_path = std::env::temp_dir().join(format!("ocr_batch_{}.json", Uuid::new_v4()));
    fs::write(
        &temp_batch_path,
        serde_json::to_string(&batch_items).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;

    let worker_result = tauri::async_runtime::spawn_blocking(move || {
        let exec = execute_ocr_batch_worker(
            config.ocr.python_path,
            worker,
            temp_batch_path.clone(),
            config.ocr.lang,
            config.ocr.model_dir,
            timeout,
        );
        let _ = fs::remove_file(temp_batch_path);
        exec
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(String::from)?;

    let items = worker_result
        .items
        .into_iter()
        .map(|item| {
            let cleaned = clean_candidate_words(&item.tokens);
            RunOcrBatchItem {
                image_id: item.image_id,
                tokens: item.tokens,
                cleaned,
                warning: item.warning,
                error: item.error,
            }
        })
        .collect();

    Ok(RunOcrBatchResponse { items })
}

#[tauri::command]
fn save_vocabulary(payload: SaveVocabularyRequest, state: State<Arc<AppState>>) -> Result<SaveVocabularyResponse, String> {
    let conn = get_conn(&state.db_path).map_err(String::from)?;
    let now = Utc::now().to_rfc3339();
    let _ = &payload.image_ids;

    let source_image_id: Option<i64> = if payload.keep_context {
        if let Some(image_id) = payload.image_id.as_ref() {
            conn.query_row(
                "SELECT id FROM source_images WHERE image_id = ?1",
                params![image_id],
                |row| row.get(0),
            )
            .ok()
        } else {
            None
        }
    } else {
        None
    };

    let mut inserted = Vec::new();
    let mut skipped = Vec::new();
    for word in payload.words {
        let normalized = normalize_word(&word);
        let changed = conn
            .execute(
                "INSERT OR IGNORE INTO user_vocabulary(word, word_normalized, import_date, source_image_id, is_learned, created_at) VALUES (?1, ?2, ?3, ?4, 0, ?5)",
                params![word, normalized, payload.import_date, source_image_id, now],
            )
            .map_err(|e| e.to_string())?;
        if changed == 1 {
            inserted.push(word);
        } else {
            skipped.push(word);
        }
    }
    Ok(SaveVocabularyResponse { inserted, skipped })
}

#[tauri::command]
fn list_vocabulary(payload: ListVocabularyRequest, state: State<Arc<AppState>>) -> Result<ListVocabularyResponse, String> {
    let conn = get_conn(&state.db_path).map_err(String::from)?;
    let mut stmt = conn
        .prepare(
            r#"
            SELECT uv.id, uv.word, uv.import_date, uv.is_learned, si.preview_path
            FROM user_vocabulary uv
            LEFT JOIN source_images si ON si.id = uv.source_image_id
            WHERE (?1 IS NULL OR uv.import_date = ?1)
              AND (?2 IS NULL OR uv.word LIKE '%' || ?2 || '%')
            ORDER BY uv.import_date DESC, uv.id DESC
        "#,
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![payload.date, payload.query], |row| {
            Ok(VocabularyItem {
                id: row.get(0)?,
                word: row.get(1)?,
                import_date: row.get(2)?,
                is_learned: row.get::<_, i64>(3)? == 1,
                source_image_preview_path: row.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut grouped = Vec::<VocabularyGroup>::new();
    for row in rows {
        let item = row.map_err(|e| e.to_string())?;
        if let Some(last) = grouped.last_mut() {
            if last.date == item.import_date {
                last.words.push(item);
                continue;
            }
        }
        grouped.push(VocabularyGroup {
            date: item.import_date.clone(),
            words: vec![item],
        });
    }

    Ok(ListVocabularyResponse { groups: grouped })
}

async fn call_chat_completion(config: &AppConfig, prompt: String) -> Result<String, AppError> {
    if config.llm.api_key.trim().is_empty() {
        return Err(AppError::Message(
            "API Key 为空，请在设置中填写 llm.api_key".to_string(),
        ));
    }

    let client = reqwest::Client::new();
    let endpoint = format!("{}/chat/completions", config.llm.base_url.trim_end_matches('/'));
    let response = client
        .post(endpoint)
        .header(AUTHORIZATION, format!("Bearer {}", config.llm.api_key))
        .header(CONTENT_TYPE, "application/json")
        .json(&json!({
            "model": config.llm.model,
            "stream": false,
            "messages": [
                {"role":"system","content":"你是英语学习助手。输出适合学习者阅读的英文内容。"},
                {"role":"user","content": prompt}
            ]
        }))
        .send()
        .await?;

    let value = response.json::<serde_json::Value>().await?;
    let content = value["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("No content")
        .to_string();
    Ok(content)
}

#[tauri::command]
async fn generate_learning_content(
    payload: GenerateLearningRequest,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<GenerateLearningResponse, String> {
    let request_id = Uuid::new_v4().to_string();
    let state_value = state.inner().clone();
    let app_handle = app.clone();
    let words = payload.words.clone();
    let prompt = payload.prompt.clone();
    let mode = payload.mode.clone();
    let request_id_for_task = request_id.clone();

    tauri::async_runtime::spawn(async move {
        let execute = async {
            let config = load_or_init_config(&state_value)?;
            let combined_prompt = format!(
                "目标词：{}\n模式：{}\n用户要求：{}",
                words.join(", "),
                mode,
                prompt
            );
            let content = call_chat_completion(&config, combined_prompt).await?;
            let mut stream_buffer = String::new();
            for chunk in content.split_whitespace() {
                let chunk_text = format!("{chunk} ");
                stream_buffer.push_str(&chunk_text);
                let _ = app_handle.emit(
                    "learning-chunk",
                    LearningChunkEvent {
                        request_id: request_id_for_task.clone(),
                        chunk: chunk_text,
                    },
                );
                sleep(Duration::from_millis(25)).await;
            }

            let conn = get_conn(&state_value.db_path)?;
            conn.execute(
                "INSERT OR REPLACE INTO generation_history(request_id, words_json, prompt, mode, content, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    request_id_for_task.clone(),
                    serde_json::to_string(&words)?,
                    prompt,
                    mode,
                    content,
                    Utc::now().to_rfc3339()
                ],
            )?;

            let _ = app_handle.emit(
                "learning-done",
                LearningDoneEvent {
                    request_id: request_id_for_task.clone(),
                    content,
                },
            );
            Ok::<(), AppError>(())
        };

        if let Err(err) = execute.await {
            error!("generate learning failed: {err}");
            let _ = app_handle.emit(
                "learning-error",
                LearningErrorEvent {
                    request_id: request_id_for_task,
                    error: err.to_string(),
                },
            );
        }
    });

    Ok(GenerateLearningResponse { request_id })
}

#[tauri::command]
async fn lookup_word(word: String, state: State<'_, Arc<AppState>>) -> Result<LookupWordResponse, String> {
    let conn = get_conn(&state.db_path).map_err(String::from)?;
    let normalized = normalize_word(&word);

    if let Ok(cached) = conn.query_row(
        "SELECT meaning, phonetic, source FROM word_definitions WHERE word_normalized = ?1",
        params![normalized],
        |row| {
            Ok(LookupWordResponse {
                word: word.clone(),
                meaning: row.get(0)?,
                phonetic: row.get(1)?,
                source: row.get(2)?,
                cached: true,
            })
        },
    ) {
        return Ok(cached);
    }

    let config = load_or_init_config(&state).map_err(String::from)?;
    let prompt = format!("请简明解释英文单词 '{}' 的中文释义，控制在 2 句内。", word);
    let meaning = call_chat_completion(&config, prompt).await.map_err(String::from)?;
    let source = config.llm.provider;
    conn.execute(
        "INSERT OR REPLACE INTO word_definitions(word, word_normalized, meaning, phonetic, source, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![word, normalized, meaning, Option::<String>::None, source, Utc::now().to_rfc3339()],
    )
    .map_err(|e| e.to_string())?;

    Ok(LookupWordResponse {
        word,
        meaning,
        phonetic: None,
        source: "llm".to_string(),
        cached: false,
    })
}

#[tauri::command]
fn get_config(state: State<Arc<AppState>>) -> Result<AppConfig, String> {
    load_or_init_config(&state).map_err(String::from)
}

#[tauri::command]
fn update_config(config: AppConfig, state: State<Arc<AppState>>) -> Result<AppConfig, String> {
    fs::write(
        &state.config_path,
        serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(config)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter("info")
        .with_target(false)
        .compact()
        .init();

    tauri::Builder::default()
        .setup(|app| {
            let state = ensure_dirs_and_state(app.handle()).map_err(|e| e.to_string())?;
            let _ = load_or_init_config(&state).map_err(|e| e.to_string())?;
            let _ = get_conn(&state.db_path).map_err(|e| e.to_string())?;
            app.manage(Arc::new(state));
            info!("application initialized");
            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            import_image,
            run_ocr,
            run_ocr_safe,
            run_ocr_batch,
            save_vocabulary,
            list_vocabulary,
            generate_learning_content,
            lookup_word,
            get_config,
            update_config
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{clean_candidate_words, normalize_word, OcrToken};

    #[test]
    fn normalize_word_basic() {
        assert_eq!(normalize_word("  Neon "), "neon");
        assert_eq!(normalize_word("'CyberPunk'"), "cyberpunk");
    }

    #[test]
    fn clean_candidate_words_filters_noise() {
        let tokens = vec![
            OcrToken {
                text: "Battery".to_string(),
                confidence: 1.0,
                bbox: vec![],
            },
            OcrToken {
                text: "Neon".to_string(),
                confidence: 1.0,
                bbox: vec![],
            },
        ];
        let result = clean_candidate_words(&tokens);
        assert_eq!(result, vec!["neon"]);
    }
}
