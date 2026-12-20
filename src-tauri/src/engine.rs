use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{watch, Mutex};

use crate::hardware::HardwareProfile;
use crate::presets::{compute_safe_limits, SafeLimits};
use crate::uci::{detect_engine_archetype, parse_info_line, parse_uci_option, EngineLine, UciOption};

pub const DEFAULT_SLOT_ID: &str = "primary";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineMetadata {
    pub slot_id: String,
    pub path: String,
    pub name: String,
    pub author: String,
    pub archetype: String,
    pub pid: u32,
    pub options: Vec<UciOption>,
    pub applied_options: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisPayload {
    pub slot_id: String,
    pub search_id: u64,
    pub fen: String,
    pub is_thinking: bool,
    pub best_move: Option<String>,
    pub lines: Vec<EngineLine>,
    pub depth: u32,
    pub seldepth: Option<u32>,
    pub nodes: u64,
    pub nps: u64,
    pub hashfull: Option<u32>,
    pub tbhits: Option<u64>,
    pub time_ms: u64,
}

#[cfg(windows)]
struct JobGuard(windows::Win32::Foundation::HANDLE);

#[cfg(windows)]
unsafe impl Send for JobGuard {}
#[cfg(windows)]
unsafe impl Sync for JobGuard {}

#[cfg(windows)]
impl Drop for JobGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.0);
        }
    }
}

#[cfg(windows)]
fn attach_job_object(pid: u32) -> Option<JobGuard> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    unsafe {
        let job = CreateJobObjectW(None, windows::core::PCWSTR::null()).ok()?;
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if ok.is_err() {
            let _ = CloseHandle(job);
            return None;
        }
        if let Ok(proc_handle) = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid) {
            let _ = AssignProcessToJobObject(job, proc_handle);
            let _ = CloseHandle(proc_handle);
        }
        Some(JobGuard(job))
    }
}

#[cfg(windows)]
pub fn apply_process_priority(pid: u32, low_priority: bool) {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, SetPriorityClass, BELOW_NORMAL_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS,
        PROCESS_SET_INFORMATION,
    };

    unsafe {
        if let Ok(handle) = OpenProcess(PROCESS_SET_INFORMATION, false, pid) {
            let class = if low_priority {
                BELOW_NORMAL_PRIORITY_CLASS
            } else {
                NORMAL_PRIORITY_CLASS
            };
            let _ = SetPriorityClass(handle, class);
            let _ = CloseHandle(handle);
        }
    }
}

#[cfg(not(windows))]
pub fn apply_process_priority(_pid: u32, _low_priority: bool) {}

struct SharedSearchState {
    fen: String,
    is_thinking: bool,
    best_move: Option<String>,
    lines: BTreeMap<u32, EngineLine>,
    dirty: bool,
}

struct ActiveEngine {
    child: Child,
    stdin: ChildStdin,
    pid: u32,
    path: String,
    name: String,
    author: String,
    archetype: String,
    options: Vec<UciOption>,
    applied_options: HashMap<String, String>,
    uciok_rx: watch::Receiver<bool>,
    ready_rx: watch::Receiver<u64>,
    discovered_meta: Arc<Mutex<(String, String, Vec<UciOption>)>>,
    search_state: Arc<Mutex<SharedSearchState>>,
    reader_task: tokio::task::JoinHandle<()>,
    stderr_task: tokio::task::JoinHandle<()>,
    flusher_task: tokio::task::JoinHandle<()>,
    #[cfg(windows)]
    _job_guard: Option<JobGuard>,
}

struct EngineSlot {
    slot_id: String,
    active: Mutex<Option<ActiveEngine>>,
    search_id: Arc<AtomicU64>,
    request_seq: Arc<AtomicU64>,
    accepting_info: Arc<AtomicBool>,
}

impl EngineSlot {
    fn new(slot_id: String) -> Self {
        Self {
            slot_id,
            active: Mutex::new(None),
            search_id: Arc::new(AtomicU64::new(0)),
            request_seq: Arc::new(AtomicU64::new(0)),
            accepting_info: Arc::new(AtomicBool::new(false)),
        }
    }
}

pub struct EngineManager {
    hardware: HardwareProfile,
    safe_cap: AtomicBool,
    slots: Mutex<HashMap<String, Arc<EngineSlot>>>,
    active_pids: Arc<StdMutex<HashMap<String, u32>>>,
}

impl EngineManager {
    pub fn new(hardware: HardwareProfile) -> Self {
        Self {
            hardware,
            // Hard safety cap enabled by default so engines can NEVER freeze the PC
            safe_cap: AtomicBool::new(true),
            slots: Mutex::new(HashMap::new()),
            active_pids: Arc::new(StdMutex::new(HashMap::new())),
        }
    }

    pub fn is_safe_cap_enabled(&self) -> bool {
        self.safe_cap.load(Ordering::SeqCst)
    }

    pub fn safe_limits(&self) -> SafeLimits {
        compute_safe_limits(&self.hardware, self.is_safe_cap_enabled())
    }

    pub async fn set_safe_cap(&self, enabled: bool) -> SafeLimits {
        self.safe_cap.store(enabled, Ordering::SeqCst);
        let limits = self.safe_limits();

        // Immediately enforce priority & clamp live engines if turning Safe Cap ON
        let slots = self.all_slots().await;
        let slot_count = slots.len().max(1) as i64;
        for slot in slots {
            let pid = {
                let guard = slot.active.lock().await;
                guard.as_ref().map(|e| e.pid).unwrap_or(0)
            };
            if pid > 0 && enabled {
                apply_process_priority(pid, true);
            }
            if enabled {
                let clamp_map = {
                    let guard = slot.active.lock().await;
                    if let Some(eng) = guard.as_ref() {
                        let mut m = HashMap::new();
                        let t_cap = if eng.archetype == "gpu_mcts" {
                            (2 / slot_count).max(1)
                        } else {
                            (limits.max_total_threads / slot_count).max(1)
                        };
                        let h_cap = ((limits.max_total_hash_mb / slot_count).max(64) / 64) * 64;
                        if let Some(cur_t) = eng.applied_options.get("Threads").and_then(|v| v.parse::<i64>().ok()) {
                            if cur_t > t_cap {
                                m.insert("Threads".to_string(), t_cap.to_string());
                            }
                        }
                        if let Some(cur_h) = eng.applied_options.get("Hash").and_then(|v| v.parse::<i64>().ok()) {
                            if cur_h > h_cap {
                                m.insert("Hash".to_string(), h_cap.to_string());
                            }
                        }
                        m
                    } else {
                        HashMap::new()
                    }
                };
                if !clamp_map.is_empty() {
                    let _ = self.set_engine_options(&slot.slot_id, clamp_map, Some(true)).await;
                }
            }
        }
        limits
    }

    pub fn active_pids_handle(&self) -> Arc<StdMutex<HashMap<String, u32>>> {
        Arc::clone(&self.active_pids)
    }

    async fn get_or_create_slot(&self, slot_id: &str) -> Arc<EngineSlot> {
        let mut map = self.slots.lock().await;
        Arc::clone(
            map.entry(slot_id.to_string())
                .or_insert_with(|| Arc::new(EngineSlot::new(slot_id.to_string()))),
        )
    }

    async fn get_slot(&self, slot_id: &str) -> Option<Arc<EngineSlot>> {
        let map = self.slots.lock().await;
        map.get(slot_id).cloned()
    }

    async fn all_slots(&self) -> Vec<Arc<EngineSlot>> {
        let map = self.slots.lock().await;
        map.values().cloned().collect()
    }

    fn set_pid(&self, slot_id: &str, pid: u32) {
        if let Ok(mut map) = self.active_pids.lock() {
            if pid > 0 {
                map.insert(slot_id.to_string(), pid);
            } else {
                map.remove(slot_id);
            }
        }
    }

    pub async fn load_engine(
        &self,
        app: AppHandle,
        slot_id: String,
        path: String,
        low_priority: bool,
    ) -> Result<EngineMetadata, String> {
        let slot = self.get_or_create_slot(&slot_id).await;
        self.unload_slot(&slot).await?;

        let exe_path = Path::new(&path);
        if !exe_path.exists() {
            return Err(format!("Engine executable not found: {}", path));
        }

        let mut cmd = Command::new(exe_path);
        if let Some(parent) = exe_path.parent() {
            cmd.current_dir(parent);
        }
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn engine executable: {}", e))?;

        let pid = child.id().unwrap_or(0);
        #[cfg(windows)]
        let job_guard = if pid > 0 { attach_job_object(pid) } else { None };
        let enforced_low_priority = low_priority || self.is_safe_cap_enabled();
        if pid > 0 {
            apply_process_priority(pid, enforced_low_priority);
        }

        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to attach to engine stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to attach to engine stdout".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "Failed to attach to engine stderr".to_string())?;

        // Drain stderr so verbose GPU engines (Lc0/CUDA/ONNX) never block on full stderr pipes
        let stderr_task = tokio::spawn(async move {
            let mut reader = BufReader::new(stderr).lines();
            while let Ok(Some(_)) = reader.next_line().await {}
        });

        let (uciok_tx, mut uciok_rx) = watch::channel(false);
        let (ready_tx, ready_rx) = watch::channel(0u64);
        let discovered_meta = Arc::new(Mutex::new((
            exe_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("UCI Engine")
                .to_string(),
            String::new(),
            Vec::<UciOption>::new(),
        )));

        let search_state = Arc::new(Mutex::new(SharedSearchState {
            fen: String::new(),
            is_thinking: false,
            best_move: None,
            lines: BTreeMap::new(),
            dirty: false,
        }));

        let meta_clone = Arc::clone(&discovered_meta);
        let state_clone = Arc::clone(&search_state);
        let accepting_clone = Arc::clone(&slot.accepting_info);
        let search_id_clone = Arc::clone(&slot.search_id);
        let slot_id_reader = slot.slot_id.clone();
        let app_for_reader = app.clone();

        let reader_task = tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            let mut ready_count = 0u64;
            while let Ok(Some(line)) = lines.next_line().await {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }

                if let Some(rest) = trimmed.strip_prefix("id name ") {
                    let mut m = meta_clone.lock().await;
                    m.0 = rest.trim().to_string();
                    continue;
                }
                if let Some(rest) = trimmed.strip_prefix("id author ") {
                    let mut m = meta_clone.lock().await;
                    m.1 = rest.trim().to_string();
                    continue;
                }
                if trimmed.starts_with("option ") {
                    if let Some(opt) = parse_uci_option(trimmed) {
                        let mut m = meta_clone.lock().await;
                        m.2.push(opt);
                    }
                    continue;
                }
                if trimmed == "uciok" {
                    let _ = uciok_tx.send(true);
                    continue;
                }
                if trimmed == "readyok" {
                    ready_count += 1;
                    let _ = ready_tx.send(ready_count);
                    continue;
                }

                if !accepting_clone.load(Ordering::SeqCst) {
                    continue;
                }

                if trimmed.starts_with("info ") {
                    if let Some(parsed) = parse_info_line(trimmed) {
                        let mut st = state_clone.lock().await;
                        st.lines.insert(parsed.multipv, parsed);
                        st.dirty = true;
                    }
                    continue;
                }

                if let Some(rest) = trimmed.strip_prefix("bestmove ") {
                    let best = rest.split_whitespace().next().map(|s| s.to_string());
                    let payload = {
                        let mut st = state_clone.lock().await;
                        st.is_thinking = false;
                        st.best_move = best;
                        st.dirty = false;
                        build_payload(&slot_id_reader, search_id_clone.load(Ordering::SeqCst), &st)
                    };
                    let _ = app_for_reader.emit("engine://analysis", payload);
                }
            }
        });

        // Coalesced ~110ms UI event emitter per slot (smooth updates without flooding WebView2)
        let state_for_flush = Arc::clone(&search_state);
        let search_id_for_flush = Arc::clone(&slot.search_id);
        let slot_id_flush = slot.slot_id.clone();
        let app_for_flush = app.clone();
        let flusher_task = tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(110));
            loop {
                ticker.tick().await;
                let maybe_payload = {
                    let mut st = state_for_flush.lock().await;
                    if st.dirty {
                        st.dirty = false;
                        Some(build_payload(
                            &slot_id_flush,
                            search_id_for_flush.load(Ordering::SeqCst),
                            &st,
                        ))
                    } else {
                        None
                    }
                };
                if let Some(payload) = maybe_payload {
                    let _ = app_for_flush.emit("engine://analysis", payload);
                }
            }
        });

        // Send UCI handshake
        write_uci_line(&mut stdin, "uci").await?;

        let uci_wait = tokio::time::timeout(Duration::from_secs(8), async {
            while !*uciok_rx.borrow() {
                if uciok_rx.changed().await.is_err() {
                    break;
                }
            }
        })
        .await;

        if uci_wait.is_err() || !*uciok_rx.borrow() {
            reader_task.abort();
            stderr_task.abort();
            flusher_task.abort();
            let _ = child.kill().await;
            return Err(
                "Engine did not respond with 'uciok' within 8 seconds. Verify this is a valid UCI chess engine executable."
                    .to_string(),
            );
        }

        let mut ready_rx_wait = ready_rx.clone();
        let before_ready = *ready_rx_wait.borrow();
        write_uci_line(&mut stdin, "isready").await?;
        wait_ready(&mut ready_rx_wait, before_ready, Duration::from_secs(15)).await?;

        let (name, author, options) = discovered_meta.lock().await.clone();
        let archetype = detect_engine_archetype(&name, &options);
        let mut applied_options = HashMap::new();
        for opt in &options {
            if let Some(def) = &opt.default {
                applied_options.insert(opt.name.clone(), def.clone());
            }
        }

        let metadata = EngineMetadata {
            slot_id: slot.slot_id.clone(),
            path: path.clone(),
            name: name.clone(),
            author: author.clone(),
            archetype: archetype.clone(),
            pid,
            options: options.clone(),
            applied_options: applied_options.clone(),
        };

        self.set_pid(&slot.slot_id, pid);

        let mut guard = slot.active.lock().await;
        *guard = Some(ActiveEngine {
            child,
            stdin,
            pid,
            path,
            name,
            author,
            archetype,
            options,
            applied_options,
            uciok_rx,
            ready_rx,
            discovered_meta,
            search_state,
            reader_task,
            stderr_task,
            flusher_task,
            #[cfg(windows)]
            _job_guard: job_guard,
        });

        Ok(metadata)
    }

    async fn unload_slot(&self, slot: &EngineSlot) -> Result<(), String> {
        slot.accepting_info.store(false, Ordering::SeqCst);
        slot.search_id.fetch_add(1, Ordering::SeqCst);
        self.set_pid(&slot.slot_id, 0);

        let mut guard = slot.active.lock().await;
        if let Some(mut eng) = guard.take() {
            let _ = write_uci_line(&mut eng.stdin, "stop").await;
            let _ = write_uci_line(&mut eng.stdin, "quit").await;
            eng.reader_task.abort();
            eng.stderr_task.abort();
            eng.flusher_task.abort();
            let _ = tokio::time::timeout(Duration::from_millis(400), eng.child.wait()).await;
            let _ = eng.child.kill().await;
            let _ = (
                &eng.uciok_rx,
                &eng.discovered_meta,
                &eng.path,
                &eng.name,
                &eng.author,
                &eng.archetype,
            );
        }
        Ok(())
    }

    pub async fn unload_engine(&self, slot_id: Option<String>) -> Result<(), String> {
        match slot_id {
            Some(id) => {
                if let Some(slot) = self.get_slot(&id).await {
                    self.unload_slot(&slot).await?;
                }
                let mut map = self.slots.lock().await;
                map.remove(&id);
                Ok(())
            }
            None => self.unload_all().await,
        }
    }

    pub async fn unload_all(&self) -> Result<(), String> {
        let slots = self.all_slots().await;
        for slot in slots {
            let _ = self.unload_slot(&slot).await;
        }
        let mut map = self.slots.lock().await;
        map.clear();
        Ok(())
    }

    pub async fn get_metadata(&self, slot_id: &str) -> Option<EngineMetadata> {
        let slot = self.get_slot(slot_id).await?;
        let guard = slot.active.lock().await;
        guard.as_ref().map(|eng| EngineMetadata {
            slot_id: slot.slot_id.clone(),
            path: eng.path.clone(),
            name: eng.name.clone(),
            author: eng.author.clone(),
            archetype: eng.archetype.clone(),
            pid: eng.pid,
            options: eng.options.clone(),
            applied_options: eng.applied_options.clone(),
        })
    }

    pub async fn set_engine_options(
        &self,
        slot_id: &str,
        new_options: HashMap<String, String>,
        low_priority: Option<bool>,
    ) -> Result<HashMap<String, String>, String> {
        let slot = self
            .get_slot(slot_id)
            .await
            .ok_or_else(|| format!("Engine slot '{}' is not loaded", slot_id))?;

        let safe_cap = self.is_safe_cap_enabled();
        let limits = self.safe_limits();
        let active_slots = self
            .active_pids
            .lock()
            .map(|m| m.len().max(1))
            .unwrap_or(1) as i64;

        let mut guard = slot.active.lock().await;
        let eng = guard
            .as_mut()
            .ok_or_else(|| format!("Engine slot '{}' is not loaded", slot_id))?;

        let effective_low = if safe_cap { Some(true) } else { low_priority };
        if let Some(low) = effective_low {
            if eng.pid > 0 {
                apply_process_priority(eng.pid, low);
            }
        }

        // Only send options that actually changed, enforcing hard OS-safe ceilings when safe_cap is ON
        let mut to_send: Vec<(String, String, bool)> = Vec::new();
        for (name, raw_value) in new_options {
            let Some(spec) = eng.options.iter().find(|o| o.name.eq_ignore_ascii_case(&name)) else {
                continue;
            };
            let is_button = spec.option_type == "button";
            let value = if safe_cap && !is_button {
                let lower = spec.name.to_lowercase();
                if lower == "threads" {
                    if let Ok(req) = raw_value.parse::<i64>() {
                        let cap = if eng.archetype == "gpu_mcts" {
                            (2 / active_slots).max(1)
                        } else {
                            (limits.max_total_threads / active_slots).max(1)
                        };
                        let min_v = spec.min.unwrap_or(1).max(1);
                        req.clamp(min_v, cap.max(min_v)).to_string()
                    } else {
                        raw_value
                    }
                } else if lower == "hash" {
                    if let Ok(req) = raw_value.parse::<i64>() {
                        let cap = ((limits.max_total_hash_mb / active_slots).max(64) / 64) * 64;
                        let min_v = spec.min.unwrap_or(1).max(1);
                        req.clamp(min_v, cap.max(min_v)).to_string()
                    } else {
                        raw_value
                    }
                } else if lower == "minibatchsize" {
                    if let Ok(req) = raw_value.parse::<i64>() {
                        let cap = (limits.max_gpu_minibatch / active_slots).max(16);
                        let min_v = spec.min.unwrap_or(1).max(1);
                        req.clamp(min_v, cap.max(min_v)).to_string()
                    } else {
                        raw_value
                    }
                } else if lower == "nncachesize" {
                    if let Ok(req) = raw_value.parse::<i64>() {
                        let cap = (limits.max_nn_cache / active_slots).max(50_000);
                        let min_v = spec.min.unwrap_or(0).max(0);
                        req.clamp(min_v, cap.max(min_v)).to_string()
                    } else {
                        raw_value
                    }
                } else {
                    raw_value
                }
            } else {
                raw_value
            };

            if !is_button {
                if let Some(prev) = eng.applied_options.get(&spec.name) {
                    if prev == &value {
                        continue;
                    }
                }
            }
            to_send.push((spec.name.clone(), value, is_button));
        }

        if to_send.is_empty() {
            return Ok(eng.applied_options.clone());
        }

        // Pause any running search cleanly before mutating UCI options
        slot.accepting_info.store(false, Ordering::SeqCst);
        let before_stop = *eng.ready_rx.borrow();
        write_uci_line(&mut eng.stdin, "stop").await?;
        write_uci_line(&mut eng.stdin, "isready").await?;
        wait_ready(&mut eng.ready_rx, before_stop, Duration::from_secs(10)).await?;

        for (name, value, is_button) in to_send {
            if is_button {
                write_uci_line(&mut eng.stdin, &format!("setoption name {}", name)).await?;
            } else {
                write_uci_line(
                    &mut eng.stdin,
                    &format!("setoption name {} value {}", name, value),
                )
                .await?;
                eng.applied_options.insert(name, value);
            }
        }

        let before_ready = *eng.ready_rx.borrow();
        write_uci_line(&mut eng.stdin, "isready").await?;
        wait_ready(&mut eng.ready_rx, before_ready, Duration::from_secs(20)).await?;

        Ok(eng.applied_options.clone())
    }

    async fn new_game_slot(&self, slot: &EngineSlot) -> Result<(), String> {
        let mut guard = slot.active.lock().await;
        let Some(eng) = guard.as_mut() else {
            return Ok(());
        };

        slot.accepting_info.store(false, Ordering::SeqCst);
        slot.search_id.fetch_add(1, Ordering::SeqCst);

        let before = *eng.ready_rx.borrow();
        write_uci_line(&mut eng.stdin, "stop").await?;
        write_uci_line(&mut eng.stdin, "ucinewgame").await?;
        write_uci_line(&mut eng.stdin, "isready").await?;
        wait_ready(&mut eng.ready_rx, before, Duration::from_secs(15)).await?;

        let mut st = eng.search_state.lock().await;
        st.is_thinking = false;
        st.lines.clear();
        st.best_move = None;
        st.dirty = false;

        Ok(())
    }

    pub async fn new_game(&self, slot_id: Option<String>) -> Result<(), String> {
        match slot_id {
            Some(id) => {
                if let Some(slot) = self.get_slot(&id).await {
                    self.new_game_slot(&slot).await?;
                }
                Ok(())
            }
            None => {
                let slots = self.all_slots().await;
                for slot in slots {
                    let _ = self.new_game_slot(&slot).await;
                }
                Ok(())
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn start_analysis(
        &self,
        slot_id: &str,
        fen: String,
        root_fen: Option<String>,
        uci_moves: Vec<String>,
        depth: Option<u32>,
        multipv: Option<u32>,
        infinite: bool,
        movetime_ms: Option<u64>,
    ) -> Result<u64, String> {
        let slot = self
            .get_slot(slot_id)
            .await
            .ok_or_else(|| format!("Engine slot '{}' is not loaded", slot_id))?;

        // Stamp request sequence BEFORE acquiring lock so rapid move scrubbing skips stale calls
        let my_req = slot.request_seq.fetch_add(1, Ordering::SeqCst) + 1;
        slot.accepting_info.store(false, Ordering::SeqCst);

        let mut guard = slot.active.lock().await;
        if slot.request_seq.load(Ordering::SeqCst) != my_req {
            return Ok(slot.search_id.load(Ordering::SeqCst));
        }

        let eng = guard
            .as_mut()
            .ok_or_else(|| format!("Engine slot '{}' is not loaded", slot_id))?;

        // Barrier: stop previous search and wait for readyok so zero stale info lines leak
        let new_search_id = slot.search_id.fetch_add(1, Ordering::SeqCst) + 1;

        let before = *eng.ready_rx.borrow();
        write_uci_line(&mut eng.stdin, "stop").await?;

        // Update MultiPV only when changed
        if let Some(mpv) = multipv {
            if let Some(spec) = eng
                .options
                .iter()
                .find(|o| o.name.eq_ignore_ascii_case("MultiPV"))
            {
                let clamped = mpv
                    .clamp(
                        spec.min.unwrap_or(1).max(1) as u32,
                        spec.max.unwrap_or(500).max(1) as u32,
                    )
                    .to_string();
                if eng.applied_options.get(&spec.name) != Some(&clamped) {
                    write_uci_line(
                        &mut eng.stdin,
                        &format!("setoption name {} value {}", spec.name, clamped),
                    )
                    .await?;
                    eng.applied_options.insert(spec.name.clone(), clamped);
                }
            }
        }

        write_uci_line(&mut eng.stdin, "isready").await?;
        wait_ready(&mut eng.ready_rx, before, Duration::from_secs(10)).await?;

        // If another move arrived while waiting for readyok, abandon this stale search immediately
        if slot.request_seq.load(Ordering::SeqCst) != my_req {
            return Ok(slot.search_id.load(Ordering::SeqCst));
        }

        {
            let mut st = eng.search_state.lock().await;
            st.fen = fen.clone();
            st.is_thinking = true;
            st.best_move = None;
            st.lines.clear();
            st.dirty = false;
        }

        const STANDARD_STARTPOS: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        let pos_cmd = if !uci_moves.is_empty() {
            let moves_str = uci_moves.join(" ");
            match root_fen.as_deref() {
                None | Some(STANDARD_STARTPOS) => format!("position startpos moves {}", moves_str),
                Some(custom_root) => format!("position fen {} moves {}", custom_root, moves_str),
            }
        } else {
            format!("position fen {}", fen)
        };

        slot.accepting_info.store(true, Ordering::SeqCst);
        write_uci_line(&mut eng.stdin, &pos_cmd).await?;

        let go_cmd = if let Some(ms) = movetime_ms {
            format!("go movetime {}", ms.max(50))
        } else if infinite {
            "go infinite".to_string()
        } else {
            format!("go depth {}", depth.unwrap_or(20).max(1))
        };
        write_uci_line(&mut eng.stdin, &go_cmd).await?;

        Ok(new_search_id)
    }

    async fn stop_slot(&self, slot: &EngineSlot) -> Result<(), String> {
        slot.accepting_info.store(false, Ordering::SeqCst);
        slot.search_id.fetch_add(1, Ordering::SeqCst);

        let mut guard = slot.active.lock().await;
        if let Some(eng) = guard.as_mut() {
            write_uci_line(&mut eng.stdin, "stop").await?;
            let mut st = eng.search_state.lock().await;
            st.is_thinking = false;
            st.dirty = false;
        }
        Ok(())
    }

    pub async fn stop_analysis(&self, slot_id: Option<String>) -> Result<(), String> {
        match slot_id {
            Some(id) => {
                if let Some(slot) = self.get_slot(&id).await {
                    self.stop_slot(&slot).await?;
                }
                Ok(())
            }
            None => {
                let slots = self.all_slots().await;
                for slot in slots {
                    let _ = self.stop_slot(&slot).await;
                }
                Ok(())
            }
        }
    }
}

fn build_payload(slot_id: &str, search_id: u64, st: &SharedSearchState) -> AnalysisPayload {
    let lines: Vec<EngineLine> = st.lines.values().cloned().collect();
    let lead = lines.first();
    AnalysisPayload {
        slot_id: slot_id.to_string(),
        search_id,
        fen: st.fen.clone(),
        is_thinking: st.is_thinking,
        best_move: st.best_move.clone(),
        depth: lead.map(|l| l.depth).unwrap_or(0),
        seldepth: lead.and_then(|l| l.seldepth),
        nodes: lead.map(|l| l.nodes).unwrap_or(0),
        nps: lead.map(|l| l.nps).unwrap_or(0),
        hashfull: lead.and_then(|l| l.hashfull),
        tbhits: lead.and_then(|l| l.tbhits),
        time_ms: lead.map(|l| l.time_ms).unwrap_or(0),
        lines,
    }
}

async fn write_uci_line(stdin: &mut ChildStdin, cmd: &str) -> Result<(), String> {
    stdin
        .write_all(format!("{}\n", cmd).as_bytes())
        .await
        .map_err(|e| format!("Failed writing to engine stdin: {}", e))?;
    stdin
        .flush()
        .await
        .map_err(|e| format!("Failed flushing engine stdin: {}", e))
}

async fn wait_ready(
    ready_rx: &mut watch::Receiver<u64>,
    before: u64,
    timeout: Duration,
) -> Result<(), String> {
    let res = tokio::time::timeout(timeout, async {
        while *ready_rx.borrow() <= before {
            if ready_rx.changed().await.is_err() {
                break;
            }
        }
    })
    .await;

    if res.is_err() || *ready_rx.borrow() <= before {
        return Err("Timed out waiting for engine 'readyok'".to_string());
    }
    Ok(())
}
