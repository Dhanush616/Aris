mod engine;
mod hardware;
mod parakeet;
mod polyglot;
mod presets;
mod storage;
mod telemetry;
mod uci;
mod voice;

use std::collections::HashMap;
use tauri::{AppHandle, Manager, State};

use engine::{EngineManager, EngineMetadata, DEFAULT_SLOT_ID};
use hardware::{detect_hardware, HardwareProfile};
use presets::{compute_preset_budgeted, PresetPlan, SafeLimits};
use telemetry::TelemetryManager;
use voice::{ParakeetStatus, VoiceServerManager, WhisperServerStatus, WhisperTranscriptResult};

struct AppState {
    hardware: HardwareProfile,
    engine: EngineManager,
    telemetry: TelemetryManager,
    voice: VoiceServerManager,
}

fn resolve_slot(slot_id: Option<String>) -> String {
    slot_id.unwrap_or_else(|| DEFAULT_SLOT_ID.to_string())
}

#[tauri::command]
fn get_hardware_profile(state: State<'_, AppState>) -> HardwareProfile {
    state.hardware.clone()
}

#[tauri::command]
fn get_safe_limits(state: State<'_, AppState>) -> SafeLimits {
    state.engine.safe_limits()
}

#[tauri::command]
async fn set_safe_resource_cap(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<SafeLimits, String> {
    Ok(state.engine.set_safe_cap(enabled).await)
}

#[tauri::command]
async fn load_engine(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    low_priority: Option<bool>,
    slot_id: Option<String>,
) -> Result<EngineMetadata, String> {
    state
        .engine
        .load_engine(app, resolve_slot(slot_id), path, low_priority.unwrap_or(true))
        .await
}

#[tauri::command]
async fn unload_engine(
    state: State<'_, AppState>,
    slot_id: Option<String>,
) -> Result<(), String> {
    state.engine.unload_engine(slot_id).await
}

#[tauri::command]
async fn get_engine_metadata(
    state: State<'_, AppState>,
    slot_id: Option<String>,
) -> Result<Option<EngineMetadata>, String> {
    Ok(state.engine.get_metadata(&resolve_slot(slot_id)).await)
}

#[tauri::command]
async fn get_preset_plan(
    state: State<'_, AppState>,
    mode: String,
    slot_id: Option<String>,
    cpu_peers: Option<usize>,
    gpu_peers: Option<usize>,
) -> Result<PresetPlan, String> {
    let slot = resolve_slot(slot_id);
    let meta = state
        .engine
        .get_metadata(&slot)
        .await
        .ok_or_else(|| format!("Engine slot '{}' is not loaded", slot))?;
    let default_cpu = if meta.archetype == "gpu_mcts" { 0 } else { 1 };
    let default_gpu = if meta.archetype == "gpu_mcts" { 1 } else { 0 };
    Ok(compute_preset_budgeted(
        &mode,
        &meta.archetype,
        &state.hardware,
        &meta.options,
        cpu_peers.unwrap_or(default_cpu),
        gpu_peers.unwrap_or(default_gpu),
        state.engine.is_safe_cap_enabled(),
    ))
}

#[tauri::command]
async fn apply_preset(
    state: State<'_, AppState>,
    mode: String,
    slot_id: Option<String>,
    cpu_peers: Option<usize>,
    gpu_peers: Option<usize>,
) -> Result<(PresetPlan, HashMap<String, String>), String> {
    let slot = resolve_slot(slot_id);
    let meta = state
        .engine
        .get_metadata(&slot)
        .await
        .ok_or_else(|| format!("Engine slot '{}' is not loaded", slot))?;
    let default_cpu = if meta.archetype == "gpu_mcts" { 0 } else { 1 };
    let default_gpu = if meta.archetype == "gpu_mcts" { 1 } else { 0 };
    let plan = compute_preset_budgeted(
        &mode,
        &meta.archetype,
        &state.hardware,
        &meta.options,
        cpu_peers.unwrap_or(default_cpu),
        gpu_peers.unwrap_or(default_gpu),
        state.engine.is_safe_cap_enabled(),
    );
    let applied = state
        .engine
        .set_engine_options(&slot, plan.options.clone(), Some(plan.low_priority))
        .await?;
    Ok((plan, applied))
}

#[tauri::command]
async fn set_engine_options(
    state: State<'_, AppState>,
    options: HashMap<String, String>,
    low_priority: Option<bool>,
    slot_id: Option<String>,
) -> Result<HashMap<String, String>, String> {
    state
        .engine
        .set_engine_options(&resolve_slot(slot_id), options, low_priority)
        .await
}

#[tauri::command]
async fn engine_new_game(
    state: State<'_, AppState>,
    slot_id: Option<String>,
) -> Result<(), String> {
    state.engine.new_game(slot_id).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn start_analysis(
    state: State<'_, AppState>,
    fen: String,
    root_fen: Option<String>,
    uci_moves: Vec<String>,
    depth: Option<u32>,
    multipv: Option<u32>,
    infinite: Option<bool>,
    movetime_ms: Option<u64>,
    slot_id: Option<String>,
) -> Result<u64, String> {
    state
        .engine
        .start_analysis(
            &resolve_slot(slot_id),
            fen,
            root_fen,
            uci_moves,
            depth,
            multipv,
            infinite.unwrap_or(false),
            movetime_ms,
        )
        .await
}

#[tauri::command]
async fn stop_analysis(
    state: State<'_, AppState>,
    slot_id: Option<String>,
) -> Result<(), String> {
    state.engine.stop_analysis(slot_id).await
}

#[tauri::command]
async fn set_telemetry_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    state.telemetry.set_enabled(app, enabled).await;
    Ok(state.telemetry.is_enabled())
}

#[tauri::command]
fn get_telemetry_enabled(state: State<'_, AppState>) -> bool {
    state.telemetry.is_enabled()
}

#[tauri::command]
fn read_db_file(path: String) -> Result<String, String> {
    storage::read_text_file(&path)
}

#[tauri::command]
fn write_db_file(path: String, content: String) -> Result<(), String> {
    storage::write_text_file(&path, &content)
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    storage::path_exists(&path)
}

#[tauri::command]
fn probe_polyglot_book(path: String, fen: String) -> Result<Vec<polyglot::PolyglotMove>, String> {
    polyglot::probe_book(&path, &fen)
}

#[tauri::command]
async fn start_whisper_server(
    state: State<'_, AppState>,
    binary_path: String,
    model_path: String,
    threads: Option<u32>,
) -> Result<WhisperServerStatus, String> {
    state.voice.start(binary_path, model_path, threads).await
}

#[tauri::command]
async fn stop_whisper_server(state: State<'_, AppState>) -> Result<(), String> {
    state.voice.stop().await
}

#[tauri::command]
async fn get_whisper_server_status(state: State<'_, AppState>) -> Result<WhisperServerStatus, String> {
    Ok(state.voice.status().await)
}

#[tauri::command]
async fn transcribe_whisper_server(
    state: State<'_, AppState>,
    samples: Vec<f32>,
    prompt: Option<String>,
) -> Result<WhisperTranscriptResult, String> {
    state
        .voice
        .transcribe(samples, prompt.unwrap_or_default())
        .await
}

#[tauri::command]
fn get_parakeet_status(app: AppHandle, state: State<'_, AppState>) -> ParakeetStatus {
    state.voice.parakeet_status(&app)
}

#[tauri::command]
async fn init_parakeet(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ParakeetStatus, String> {
    state.voice.init_parakeet(app).await
}

#[tauri::command]
async fn transcribe_parakeet(
    state: State<'_, AppState>,
    pcm_b64: String,
    hotwords: Option<Vec<String>>,
) -> Result<WhisperTranscriptResult, String> {
    state
        .voice
        .transcribe_parakeet(pcm_b64, hotwords.unwrap_or_default())
        .await
}

#[tauri::command]
fn unload_parakeet(state: State<'_, AppState>) {
    state.voice.unload_parakeet();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let hw = detect_hardware();
    let voice = VoiceServerManager::new(hw.physical_cores);
    let engine = EngineManager::new(hw.clone());
    let telemetry = TelemetryManager::new(engine.active_pids_handle());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            hardware: hw,
            engine,
            telemetry,
            voice,
        })
        .invoke_handler(tauri::generate_handler![
            get_hardware_profile,
            get_safe_limits,
            set_safe_resource_cap,
            load_engine,
            unload_engine,
            get_engine_metadata,
            get_preset_plan,
            apply_preset,
            set_engine_options,
            engine_new_game,
            start_analysis,
            stop_analysis,
            set_telemetry_enabled,
            get_telemetry_enabled,
            read_db_file,
            write_db_file,
            file_exists,
            probe_polyglot_book,
            start_whisper_server,
            stop_whisper_server,
            get_whisper_server_status,
            transcribe_whisper_server,
            get_parakeet_status,
            init_parakeet,
            transcribe_parakeet,
            unload_parakeet,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Aris Tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                let state = app_handle.state::<AppState>();
                tauri::async_runtime::block_on(async {
                    let _ = state.engine.unload_all().await;
                    let _ = state.voice.stop().await;
                });
            }
        });
}
