use crate::parakeet::ParakeetTdtEngine;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

const PARAKEET_MODEL_DIR_NAME: &str = "parakeet-tdt-0.6b-v3-int8";
const PARAKEET_FILES: [(&str, &str, u64); 4] = [
    (
        "vocab.txt",
        "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/vocab.txt",
        96_000,
    ),
    (
        "nemo128.onnx",
        "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/nemo128.onnx",
        145_000,
    ),
    (
        "decoder_joint-model.onnx",
        "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/decoder_joint-model.int8.onnx",
        9_000_000,
    ),
    (
        "encoder-model.onnx",
        "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/encoder-model.int8.onnx",
        652_000_000,
    ),
];

#[cfg(windows)]
struct VoiceJobGuard(windows::Win32::Foundation::HANDLE);

#[cfg(windows)]
unsafe impl Send for VoiceJobGuard {}
#[cfg(windows)]
unsafe impl Sync for VoiceJobGuard {}

#[cfg(windows)]
impl Drop for VoiceJobGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.0);
        }
    }
}

#[cfg(windows)]
fn attach_job_object(pid: u32) -> Option<VoiceJobGuard> {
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
        if SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
        .is_err()
        {
            let _ = CloseHandle(job);
            return None;
        }
        if let Ok(proc_handle) = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid) {
            let _ = AssignProcessToJobObject(job, proc_handle);
            let _ = CloseHandle(proc_handle);
        }
        Some(VoiceJobGuard(job))
    }
}

#[cfg(not(windows))]
struct VoiceJobGuard;

#[cfg(not(windows))]
fn attach_job_object(_pid: u32) -> Option<VoiceJobGuard> {
    None
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperServerStatus {
    pub running: bool,
    pub port: Option<u16>,
    pub binary_path: String,
    pub model_path: String,
    pub pid: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperTranscriptResult {
    pub text: String,
    pub latency_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParakeetStatus {
    pub downloaded: bool,
    pub loaded: bool,
    pub model_dir: String,
    pub threads: usize,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParakeetProgressEvent {
    pub stage: String, // "downloading" | "loading" | "ready"
    pub file: String,
    pub progress: u32, // 0..100
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub message: String,
}

struct RunningServer {
    child: Child,
    port: u16,
    binary_path: String,
    model_path: String,
    pid: u32,
    _job: Option<VoiceJobGuard>,
}

pub struct VoiceServerManager {
    inner: Mutex<Option<RunningServer>>,
    parakeet: Arc<StdMutex<Option<ParakeetTdtEngine>>>,
    parakeet_init_lock: Mutex<()>,
    parakeet_threads: usize,
}

impl VoiceServerManager {
    pub fn new(physical_cores: usize) -> Self {
        // Cap ONNX intra-op threads so Parakeet runs in ~60-180ms without starving chess engines
        let threads = (physical_cores / 2).clamp(2, 6);
        Self {
            inner: Mutex::new(None),
            parakeet: Arc::new(StdMutex::new(None)),
            parakeet_init_lock: Mutex::new(()),
            parakeet_threads: threads,
        }
    }

    fn resolve_parakeet_dir(app: &AppHandle) -> Result<PathBuf, String> {
        let base = app
            .path()
            .app_local_data_dir()
            .map_err(|e| format!("Could not locate app local data directory: {}", e))?;
        Ok(base.join("voice-models").join(PARAKEET_MODEL_DIR_NAME))
    }

    fn are_parakeet_files_present(dir: &Path) -> bool {
        PARAKEET_FILES.iter().all(|(local_name, _, _)| {
            let p = dir.join(local_name);
            p.is_file() && p.metadata().map(|m| m.len() > 1024).unwrap_or(false)
        })
    }

    pub fn parakeet_status(&self, app: &AppHandle) -> ParakeetStatus {
        let dir = Self::resolve_parakeet_dir(app).unwrap_or_else(|_| PathBuf::new());
        let downloaded = !dir.as_os_str().is_empty() && Self::are_parakeet_files_present(&dir);
        let loaded = self
            .parakeet
            .lock()
            .map(|g| g.is_some())
            .unwrap_or(false);
        ParakeetStatus {
            downloaded,
            loaded,
            model_dir: dir.to_string_lossy().to_string(),
            threads: self.parakeet_threads,
            label: "Parakeet TDT 0.6B v3 (INT8 Native)".to_string(),
        }
    }

    pub async fn init_parakeet(&self, app: AppHandle) -> Result<ParakeetStatus, String> {
        // Fast path if already loaded in memory
        if self.parakeet.lock().map(|g| g.is_some()).unwrap_or(false) {
            return Ok(self.parakeet_status(&app));
        }

        // Serialize concurrent init/download calls
        let _init_guard = self.parakeet_init_lock.lock().await;
        if self.parakeet.lock().map(|g| g.is_some()).unwrap_or(false) {
            return Ok(self.parakeet_status(&app));
        }

        let dir = Self::resolve_parakeet_dir(&app)?;
        tokio::fs::create_dir_all(&dir)
            .await
            .map_err(|e| format!("Failed creating model directory: {}", e))?;

        // 1. Download any missing INT8 ONNX model files with live progress
        if !Self::are_parakeet_files_present(&dir) {
            let client = reqwest::Client::builder()
                .user_agent("Aris-Chess/3.0")
                .connect_timeout(Duration::from_secs(20))
                .build()
                .map_err(|e| format!("HTTP client error: {}", e))?;

            let estimated_total: u64 = PARAKEET_FILES.iter().map(|(_, _, sz)| *sz).sum();
            let mut completed_bytes: u64 = 0;

            for (local_name, url, fallback_size) in PARAKEET_FILES.iter() {
                let target_path = dir.join(local_name);
                if target_path.is_file()
                    && target_path.metadata().map(|m| m.len() > 1024).unwrap_or(false)
                {
                    completed_bytes += target_path.metadata().map(|m| m.len()).unwrap_or(*fallback_size);
                    continue;
                }

                let part_path = dir.join(format!("{}.part", local_name));
                let resp = client
                    .get(*url)
                    .send()
                    .await
                    .map_err(|e| format!("Download failed for {}: {}", local_name, e))?;

                if !resp.status().is_success() {
                    return Err(format!(
                        "Failed to download {} (HTTP {})",
                        local_name,
                        resp.status()
                    ));
                }

                let file_total = resp.content_length().unwrap_or(*fallback_size);
                let total_all = estimated_total.max(completed_bytes + file_total);

                let mut file = tokio::fs::File::create(&part_path)
                    .await
                    .map_err(|e| format!("Could not create temp file {}: {}", local_name, e))?;

                let mut stream = resp.bytes_stream();
                let mut file_downloaded: u64 = 0;
                let mut last_emit = Instant::now() - Duration::from_secs(1);

                while let Some(chunk_res) = stream.next().await {
                    let chunk = chunk_res
                        .map_err(|e| format!("Network error downloading {}: {}", local_name, e))?;
                    file.write_all(&chunk)
                        .await
                        .map_err(|e| format!("Disk write error for {}: {}", local_name, e))?;
                    file_downloaded += chunk.len() as u64;

                    if last_emit.elapsed() >= Duration::from_millis(120) {
                        last_emit = Instant::now();
                        let agg = completed_bytes + file_downloaded;
                        let pct = ((agg as f64 / total_all.max(1) as f64) * 100.0)
                            .clamp(0.0, 99.0) as u32;
                        let dl_mb = (agg as f64 / (1024.0 * 1024.0) * 10.0).round() / 10.0;
                        let tot_mb = (total_all as f64 / (1024.0 * 1024.0) * 10.0).round() / 10.0;
                        let _ = app.emit(
                            "voice://parakeet-progress",
                            ParakeetProgressEvent {
                                stage: "downloading".to_string(),
                                file: local_name.to_string(),
                                progress: pct,
                                downloaded_mb: dl_mb,
                                total_mb: tot_mb,
                                message: format!(
                                    "Downloading Parakeet TDT ({:.0}/{:.0} MB)…",
                                    dl_mb, tot_mb
                                ),
                            },
                        );
                    }
                }

                file.flush()
                    .await
                    .map_err(|e| format!("Failed flushing {}: {}", local_name, e))?;
                drop(file);

                tokio::fs::rename(&part_path, &target_path)
                    .await
                    .map_err(|e| format!("Failed finalizing {}: {}", local_name, e))?;

                completed_bytes += file_downloaded;
            }
        }

        // 2. Load INT8 ONNX sessions natively in blocking worker thread
        let _ = app.emit(
            "voice://parakeet-progress",
            ParakeetProgressEvent {
                stage: "loading".to_string(),
                file: String::new(),
                progress: 100,
                downloaded_mb: 0.0,
                total_mb: 0.0,
                message: "Initializing Parakeet TDT native engine…".to_string(),
            },
        );

        let dir_clone = dir.clone();
        let threads = self.parakeet_threads;
        let loaded_model = tokio::task::spawn_blocking(move || {
            ParakeetTdtEngine::load(&dir_clone, threads)
        })
        .await
        .map_err(|e| format!("Parakeet load task crashed: {}", e))??;

        {
            let mut guard = self
                .parakeet
                .lock()
                .map_err(|_| "Parakeet state lock poisoned".to_string())?;
            *guard = Some(loaded_model);
        }

        let _ = app.emit(
            "voice://parakeet-progress",
            ParakeetProgressEvent {
                stage: "ready".to_string(),
                file: String::new(),
                progress: 100,
                downloaded_mb: 0.0,
                total_mb: 0.0,
                message: "Parakeet TDT ready".to_string(),
            },
        );

        Ok(self.parakeet_status(&app))
    }

    pub async fn transcribe_parakeet(
        &self,
        pcm_b64: String,
        hotwords: Vec<String>,
    ) -> Result<WhisperTranscriptResult, String> {
        let samples = decode_pcm16_b64_to_f32(&pcm_b64)?;
        if samples.len() < 1600 {
            return Ok(WhisperTranscriptResult {
                text: String::new(),
                latency_ms: 0,
            });
        }

        let parakeet_arc = Arc::clone(&self.parakeet);
        tokio::task::spawn_blocking(move || {
            let started = Instant::now();
            let mut guard = parakeet_arc
                .lock()
                .map_err(|_| "Parakeet engine lock poisoned".to_string())?;
            let model = guard
                .as_mut()
                .ok_or_else(|| "Parakeet TDT model is not loaded yet.".to_string())?;

            let text = model.transcribe_16k(samples, &hotwords)?;

            let latency_ms = started.elapsed().as_millis() as u64;
            Ok(WhisperTranscriptResult {
                text: text.trim().to_string(),
                latency_ms,
            })
        })
        .await
        .map_err(|e| format!("Parakeet transcription task failed: {}", e))?
    }

    pub fn unload_parakeet(&self) {
        if let Ok(mut guard) = self.parakeet.lock() {
            *guard = None;
        }
    }

    // ── Optional External whisper-server.exe Backend ─────────────────────────

    pub async fn status(&self) -> WhisperServerStatus {
        let mut guard = self.inner.lock().await;
        if let Some(srv) = guard.as_mut() {
            if let Ok(Some(_)) = srv.child.try_wait() {
                *guard = None;
            }
        }
        match guard.as_ref() {
            Some(srv) => WhisperServerStatus {
                running: true,
                port: Some(srv.port),
                binary_path: srv.binary_path.clone(),
                model_path: srv.model_path.clone(),
                pid: Some(srv.pid),
            },
            None => WhisperServerStatus {
                running: false,
                port: None,
                binary_path: String::new(),
                model_path: String::new(),
                pid: None,
            },
        }
    }

    pub async fn stop(&self) -> Result<(), String> {
        let mut guard = self.inner.lock().await;
        if let Some(mut srv) = guard.take() {
            let _ = srv.child.kill().await;
            let _ = srv.child.wait().await;
        }
        Ok(())
    }

    pub async fn start(
        &self,
        binary_path: String,
        model_path: String,
        threads: Option<u32>,
    ) -> Result<WhisperServerStatus, String> {
        let bin = Path::new(&binary_path);
        if !bin.is_file() {
            return Err(format!("whisper-server binary not found: {}", binary_path));
        }
        let model = Path::new(&model_path);
        if !model.is_file() {
            return Err(format!("GGML Whisper model not found: {}", model_path));
        }

        {
            let mut guard = self.inner.lock().await;
            if let Some(srv) = guard.as_mut() {
                let alive = matches!(srv.child.try_wait(), Ok(None));
                if alive && srv.binary_path == binary_path && srv.model_path == model_path {
                    return Ok(WhisperServerStatus {
                        running: true,
                        port: Some(srv.port),
                        binary_path: srv.binary_path.clone(),
                        model_path: srv.model_path.clone(),
                        pid: Some(srv.pid),
                    });
                }
                let _ = srv.child.kill().await;
                let _ = srv.child.wait().await;
                *guard = None;
            }
        }

        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("Failed to allocate local port: {}", e))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("Failed to inspect local port: {}", e))?
            .port();
        drop(listener);

        let mut cmd = Command::new(&binary_path);
        if let Some(parent) = bin.parent() {
            cmd.current_dir(parent);
        }
        let thread_count = threads.unwrap_or(4).clamp(1, 16);
        cmd.arg("-m")
            .arg(&model_path)
            .arg("--host")
            .arg("127.0.0.1")
            .arg("--port")
            .arg(port.to_string())
            .arg("-t")
            .arg(thread_count.to_string())
            .arg("-l")
            .arg("en")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to launch whisper-server: {}", e))?;
        let pid = child.id().unwrap_or(0);
        let job = if pid > 0 { attach_job_object(pid) } else { None };

        let deadline = Instant::now() + Duration::from_secs(25);
        let mut ready = false;
        while Instant::now() < deadline {
            if let Ok(Some(exit)) = child.try_wait() {
                return Err(format!(
                    "whisper-server exited early (status {}). Verify it is whisper-server.exe and the GGML model is valid.",
                    exit
                ));
            }
            let addr: SocketAddr = ([127, 0, 0, 1], port).into();
            if TcpStream::connect_timeout(&addr, Duration::from_millis(120)).is_ok() {
                ready = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }

        if !ready {
            let _ = child.kill().await;
            return Err("Timed out waiting for whisper-server to load the model.".to_string());
        }

        let status = WhisperServerStatus {
            running: true,
            port: Some(port),
            binary_path: binary_path.clone(),
            model_path: model_path.clone(),
            pid: Some(pid),
        };

        let mut guard = self.inner.lock().await;
        *guard = Some(RunningServer {
            child,
            port,
            binary_path,
            model_path,
            pid,
            _job: job,
        });

        Ok(status)
    }

    pub async fn transcribe(
        &self,
        samples: Vec<f32>,
        prompt: String,
    ) -> Result<WhisperTranscriptResult, String> {
        if samples.is_empty() {
            return Ok(WhisperTranscriptResult {
                text: String::new(),
                latency_ms: 0,
            });
        }

        let port = {
            let mut guard = self.inner.lock().await;
            let srv = guard
                .as_mut()
                .ok_or_else(|| "Native whisper-server is not running.".to_string())?;
            if let Ok(Some(_)) = srv.child.try_wait() {
                *guard = None;
                return Err("Native whisper-server stopped unexpectedly.".to_string());
            }
            srv.port
        };

        let started = Instant::now();
        let wav_bytes = encode_pcm_f32_to_wav16(&samples, 16_000);
        let text = post_whisper_inference(port, &wav_bytes, &prompt).await?;
        let latency_ms = started.elapsed().as_millis() as u64;

        Ok(WhisperTranscriptResult { text, latency_ms })
    }
}

fn decode_pcm16_b64_to_f32(b64: &str) -> Result<Vec<f32>, String> {
    let bytes = decode_base64(b64)?;
    if bytes.len() < 2 {
        return Ok(Vec::new());
    }
    let sample_count = bytes.len() / 2;
    let mut out = Vec::with_capacity(sample_count);
    for i in 0..sample_count {
        let s = i16::from_le_bytes([bytes[i * 2], bytes[i * 2 + 1]]);
        out.push(s as f32 / 32768.0);
    }
    Ok(out)
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((input.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for &b in input.as_bytes() {
        let val = match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a' + 26) as u32,
            b'0'..=b'9' => (b - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\r' | b'\n' | b' ' => continue,
            _ => return Err("Invalid base64 audio payload".to_string()),
        };
        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

fn encode_pcm_f32_to_wav16(samples: &[f32], sample_rate: u32) -> Vec<u8> {
    let num_samples = samples.len();
    let data_bytes = (num_samples * 2) as u32;
    let riff_size = 36u32.saturating_add(data_bytes);

    let mut buf = Vec::with_capacity(44 + num_samples * 2);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&riff_size.to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&sample_rate.to_le_bytes());
    buf.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());

    for &s in samples {
        let clamped = s.clamp(-1.0, 1.0);
        let v = (clamped * 32767.0) as i16;
        buf.extend_from_slice(&v.to_le_bytes());
    }
    buf
}

async fn post_whisper_inference(port: u16, wav_bytes: &[u8], prompt: &str) -> Result<String, String> {
    let boundary = "----ArisWhisperBoundary7MA4YWxkTrZu0gW";
    let mut body = Vec::with_capacity(wav_bytes.len() + prompt.len() + 1024);

    let push_field = |buf: &mut Vec<u8>, name: &str, value: &str| {
        buf.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
        buf.extend_from_slice(
            format!("Content-Disposition: form-data; name=\"{}\"\r\n\r\n", name).as_bytes(),
        );
        buf.extend_from_slice(value.as_bytes());
        buf.extend_from_slice(b"\r\n");
    };

    push_field(&mut body, "response_format", "json");
    push_field(&mut body, "language", "en");
    push_field(&mut body, "temperature", "0.0");
    if !prompt.trim().is_empty() {
        push_field(&mut body, "prompt", prompt.trim());
    }

    body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
    body.extend_from_slice(
        b"Content-Disposition: form-data; name=\"file\"; filename=\"utterance.wav\"\r\n",
    );
    body.extend_from_slice(b"Content-Type: audio/wav\r\n\r\n");
    body.extend_from_slice(wav_bytes);
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());

    let header = format!(
        "POST /inference HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Type: multipart/form-data; boundary={}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        port,
        boundary,
        body.len()
    );

    let port_copy = port;
    let body_owned = body;
    tokio::task::spawn_blocking(move || {
        let addr: SocketAddr = ([127, 0, 0, 1], port_copy).into();
        let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(5))
            .map_err(|e| format!("Failed connecting to local whisper-server: {}", e))?;
        let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
        let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));

        stream
            .write_all(header.as_bytes())
            .map_err(|e| format!("Failed sending header to whisper-server: {}", e))?;
        stream
            .write_all(&body_owned)
            .map_err(|e| format!("Failed sending audio to whisper-server: {}", e))?;
        stream
            .flush()
            .map_err(|e| format!("Failed flushing request to whisper-server: {}", e))?;

        let mut raw_resp = Vec::new();
        stream
            .read_to_end(&mut raw_resp)
            .map_err(|e| format!("Failed reading whisper-server response: {}", e))?;

        let resp_str = String::from_utf8_lossy(&raw_resp);
        let (_, resp_body) = resp_str
            .split_once("\r\n\r\n")
            .ok_or_else(|| "Malformed HTTP response from whisper-server.".to_string())?;

        let trimmed = resp_body.trim();
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
            if let Some(txt) = val.get("text").and_then(|v| v.as_str()) {
                return Ok(txt.trim().to_string());
            }
            if let Some(err) = val.get("error").and_then(|v| v.as_str()) {
                return Err(format!("whisper-server error: {}", err));
            }
        }
        Ok(trimmed.to_string())
    })
    .await
    .map_err(|e| format!("whisper-server task failed: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_header_matches_pcm16_mono() {
        let wav = encode_pcm_f32_to_wav16(&[0.0, 0.5, -0.5, 1.0], 16_000);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(wav.len(), 44 + 8);
    }

    #[test]
    fn base64_pcm16_roundtrip_decodes_cleanly() {
        // Two i16 samples: 0 (0x00, 0x00) and 16384 (0x00, 0x40) -> base64 "AAAAQA=="
        let decoded = decode_pcm16_b64_to_f32("AAAAQA==").unwrap();
        assert_eq!(decoded.len(), 2);
        assert!((decoded[0] - 0.0).abs() < 1e-4);
        assert!((decoded[1] - 0.5).abs() < 1e-4);
    }
}
