use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use sysinfo::{
    CpuRefreshKind, MemoryRefreshKind, Pid, ProcessRefreshKind, ProcessesToUpdate, RefreshKind,
    System,
};
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuTelemetry {
    pub name: String,
    pub vendor: String,
    pub utilization_percent: Option<u32>,
    pub temperature_c: Option<u32>,
    pub vram_used_mb: u64,
    pub vram_total_mb: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryPayload {
    pub system_cpu_percent: f32,
    pub engine_cpu_percent: f32,
    pub engine_ram_mb: u64,
    pub system_ram_used_mb: u64,
    pub system_ram_total_mb: u64,
    pub gpus: Vec<GpuTelemetry>,
}

pub struct TelemetryManager {
    enabled: Arc<AtomicBool>,
    active_pids: Arc<StdMutex<HashMap<String, u32>>>,
    task: Mutex<Option<tokio::task::JoinHandle<()>>>,
}

impl TelemetryManager {
    pub fn new(active_pids: Arc<StdMutex<HashMap<String, u32>>>) -> Self {
        Self {
            enabled: Arc::new(AtomicBool::new(false)),
            active_pids,
            task: Mutex::new(None),
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::SeqCst)
    }

    pub async fn set_enabled(&self, app: AppHandle, enable: bool) {
        let mut handle_guard = self.task.lock().await;
        if !enable {
            self.enabled.store(false, Ordering::SeqCst);
            if let Some(h) = handle_guard.take() {
                h.abort();
            }
            return;
        }

        if self.enabled.swap(true, Ordering::SeqCst) && handle_guard.is_some() {
            return;
        }

        let enabled_flag = Arc::clone(&self.enabled);
        let pids_map = Arc::clone(&self.active_pids);

        // Run polling on a dedicated blocking thread so DXGI/sysinfo never contend with Tokio async I/O
        let handle = tokio::task::spawn_blocking(move || {
            let mut sys = System::new_with_specifics(
                RefreshKind::nothing()
                    .with_cpu(CpuRefreshKind::everything())
                    .with_memory(MemoryRefreshKind::everything()),
            );

            // Initialize NVML and DXGI adapters ONCE (prevents compositor stutter from repeated DXGI factory creation)
            let nvml = nvml_wrapper::Nvml::init().ok();
            #[cfg(windows)]
            let dxgi_adapters = init_dxgi_adapters();

            sys.refresh_cpu_usage();

            while enabled_flag.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(2000));
                if !enabled_flag.load(Ordering::SeqCst) {
                    break;
                }

                sys.refresh_cpu_usage();
                sys.refresh_memory();

                let logical_cpus = sys.cpus().len().max(1) as f32;
                let system_cpu_percent = sys.global_cpu_usage().clamp(0.0, 100.0);

                let pid_list: Vec<Pid> = pids_map
                    .lock()
                    .map(|m| m.values().copied().filter(|&p| p > 0).map(Pid::from_u32).collect())
                    .unwrap_or_default();

                let (engine_cpu_percent, engine_ram_mb) = if !pid_list.is_empty() {
                    sys.refresh_processes_specifics(
                        ProcessesToUpdate::Some(&pid_list),
                        true,
                        ProcessRefreshKind::nothing().with_cpu().with_memory(),
                    );
                    let mut total_cpu = 0.0f32;
                    let mut total_ram = 0u64;
                    for pid in &pid_list {
                        if let Some(proc_info) = sys.process(*pid) {
                            total_cpu += proc_info.cpu_usage() / logical_cpus;
                            total_ram += proc_info.memory() / (1024 * 1024);
                        }
                    }
                    (total_cpu.clamp(0.0, 100.0), total_ram)
                } else {
                    (0.0, 0)
                };

                let system_ram_used_mb = sys.used_memory() / (1024 * 1024);
                let system_ram_total_mb = sys.total_memory() / (1024 * 1024);

                #[cfg(windows)]
                let gpus = sample_gpus(nvml.as_ref(), &dxgi_adapters);
                #[cfg(not(windows))]
                let gpus = sample_gpus(nvml.as_ref());

                let payload = TelemetryPayload {
                    system_cpu_percent,
                    engine_cpu_percent,
                    engine_ram_mb,
                    system_ram_used_mb,
                    system_ram_total_mb,
                    gpus,
                };

                let _ = app.emit("system://telemetry", payload);
            }
        });

        *handle_guard = Some(handle);
    }
}

#[cfg(windows)]
struct CachedDxgiAdapter {
    name: String,
    vendor: String,
    vram_total_mb: u64,
    adapter3: Option<windows::Win32::Graphics::Dxgi::IDXGIAdapter3>,
}

#[cfg(windows)]
fn init_dxgi_adapters() -> Vec<CachedDxgiAdapter> {
    use windows::core::Interface;
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIAdapter3, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };

    let mut out = Vec::new();
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return out;
        };

        let mut raw_idx = 0u32;
        while let Ok(adapter) = factory.EnumAdapters1(raw_idx) {
            if let Ok(desc) = adapter.GetDesc1() {
                let is_software = (desc.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32)) != 0;
                if !is_software {
                    let end = desc
                        .Description
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(desc.Description.len());
                    let name = String::from_utf16_lossy(&desc.Description[..end])
                        .trim()
                        .to_string();
                    let vendor = match desc.VendorId {
                        0x10DE => "NVIDIA",
                        0x1002 => "AMD",
                        0x8086 => "Intel",
                        _ => "Other",
                    }
                    .to_string();
                    let vram_total_mb = (desc.DedicatedVideoMemory as u64) / (1024 * 1024);
                    let adapter3 = adapter.cast::<IDXGIAdapter3>().ok();

                    out.push(CachedDxgiAdapter {
                        name,
                        vendor,
                        vram_total_mb,
                        adapter3,
                    });
                }
            }
            raw_idx += 1;
        }
    }
    out
}

#[cfg(windows)]
fn sample_gpus(
    nvml: Option<&nvml_wrapper::Nvml>,
    dxgi_adapters: &[CachedDxgiAdapter],
) -> Vec<GpuTelemetry> {
    use windows::Win32::Graphics::Dxgi::{
        DXGI_MEMORY_SEGMENT_GROUP_LOCAL, DXGI_QUERY_VIDEO_MEMORY_INFO,
    };

    let mut results = Vec::new();
    let mut has_nvml = false;

    if let Some(nv) = nvml {
        if let Ok(count) = nv.device_count() {
            for idx in 0..count {
                if let Ok(dev) = nv.device_by_index(idx) {
                    has_nvml = true;
                    let name = dev.name().unwrap_or_else(|_| format!("NVIDIA GPU {}", idx));
                    let util = dev.utilization_rates().ok().map(|u| u.gpu);
                    let temp = dev
                        .temperature(nvml_wrapper::enum_wrappers::device::TemperatureSensor::Gpu)
                        .ok();
                    let (used_mb, total_mb) = dev
                        .memory_info()
                        .map(|m| (m.used / (1024 * 1024), m.total / (1024 * 1024)))
                        .unwrap_or((0, 0));

                    results.push(GpuTelemetry {
                        name,
                        vendor: "NVIDIA".to_string(),
                        utilization_percent: util,
                        temperature_c: temp,
                        vram_used_mb: used_mb,
                        vram_total_mb: total_mb,
                    });
                }
            }
        }
    }

    for cached in dxgi_adapters {
        if cached.vendor == "NVIDIA" && has_nvml {
            continue;
        }
        let mut vram_used_mb = 0u64;
        let mut vram_total_mb = cached.vram_total_mb;
        if let Some(ref a3) = cached.adapter3 {
            let mut info = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
            unsafe {
                if a3
                    .QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &mut info)
                    .is_ok()
                {
                    vram_used_mb = info.CurrentUsage / (1024 * 1024);
                    if vram_total_mb == 0 {
                        vram_total_mb = info.Budget / (1024 * 1024);
                    }
                }
            }
        }

        results.push(GpuTelemetry {
            name: cached.name.clone(),
            vendor: cached.vendor.clone(),
            utilization_percent: None,
            temperature_c: None,
            vram_used_mb,
            vram_total_mb,
        });
    }

    results
}

#[cfg(not(windows))]
fn sample_gpus(nvml: Option<&nvml_wrapper::Nvml>) -> Vec<GpuTelemetry> {
    let mut results = Vec::new();
    if let Some(nv) = nvml {
        if let Ok(count) = nv.device_count() {
            for idx in 0..count {
                if let Ok(dev) = nv.device_by_index(idx) {
                    let name = dev.name().unwrap_or_else(|_| format!("NVIDIA GPU {}", idx));
                    let util = dev.utilization_rates().ok().map(|u| u.gpu);
                    let temp = dev
                        .temperature(nvml_wrapper::enum_wrappers::device::TemperatureSensor::Gpu)
                        .ok();
                    let (used_mb, total_mb) = dev
                        .memory_info()
                        .map(|m| (m.used / (1024 * 1024), m.total / (1024 * 1024)))
                        .unwrap_or((0, 0));
                    results.push(GpuTelemetry {
                        name,
                        vendor: "NVIDIA".to_string(),
                        utilization_percent: util,
                        temperature_c: temp,
                        vram_used_mb: used_mb,
                        vram_total_mb: total_mb,
                    });
                }
            }
        }
    }
    results
}
