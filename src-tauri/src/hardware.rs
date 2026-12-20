use serde::{Deserialize, Serialize};
use sysinfo::System;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    /// 0-based DXGI hardware adapter index (used by DirectML / onnx-dml).
    pub adapter_index: u32,
    /// 0-based CUDA device index if this is an NVIDIA GPU.
    pub cuda_index: Option<u32>,
    pub name: String,
    pub vendor: String,
    pub vendor_id: u32,
    pub vram_mb: u64,
    pub is_discrete: bool,
    pub recommended_lc0_backend: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineRecommendation {
    pub engine_name: String,
    pub category: String,
    pub suitability: String,
    pub recommended_build: String,
    pub suggested_settings: String,
    pub reason: String,
    pub download_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub os: String,
    pub arch: String,
    pub cpu_brand: String,
    pub physical_cores: usize,
    pub logical_cores: usize,
    pub simd_features: Vec<String>,
    pub recommended_simd_tier: String,
    pub total_ram_mb: u64,
    pub available_ram_mb: u64,
    pub gpus: Vec<GpuInfo>,
    pub recommendations: Vec<EngineRecommendation>,
}

pub fn detect_hardware() -> HardwareProfile {
    let mut sys = System::new();
    sys.refresh_cpu_list(sysinfo::CpuRefreshKind::everything());
    sys.refresh_memory();

    let cpu_brand = sys
        .cpus()
        .first()
        .map(|c| c.brand().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Unknown CPU".to_string());

    let logical_cores = sys.cpus().len().max(1);
    let physical_cores = sys.physical_core_count().unwrap_or(logical_cores).max(1);

    let total_ram_mb = sys.total_memory() / (1024 * 1024);
    let available_ram_mb = sys.available_memory() / (1024 * 1024);

    let (simd_features, recommended_simd_tier) = detect_simd_features();
    let gpus = detect_gpus();

    let mut profile = HardwareProfile {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        cpu_brand,
        physical_cores,
        logical_cores,
        simd_features,
        recommended_simd_tier,
        total_ram_mb,
        available_ram_mb,
        gpus,
        recommendations: Vec::new(),
    };

    profile.recommendations = build_recommendations(&profile);
    profile
}

fn detect_simd_features() -> (Vec<String>, String) {
    let mut features = Vec::new();

    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        if std::arch::is_x86_feature_detected!("avx512vnni") {
            features.push("AVX-512 VNNI".to_string());
        }
        if std::arch::is_x86_feature_detected!("avx512f") {
            features.push("AVX-512".to_string());
        }
        if std::arch::is_x86_feature_detected!("avx2") {
            features.push("AVX2".to_string());
        }
        if std::arch::is_x86_feature_detected!("bmi2") {
            features.push("BMI2".to_string());
        }
        if std::arch::is_x86_feature_detected!("sse4.1") {
            features.push("SSE4.1".to_string());
        }
        if std::arch::is_x86_feature_detected!("popcnt") {
            features.push("POPCNT".to_string());
        }

        let tier = if std::arch::is_x86_feature_detected!("avx512vnni")
            && std::arch::is_x86_feature_detected!("avx512f")
        {
            "avx512-vnni"
        } else if std::arch::is_x86_feature_detected!("avx512f") {
            "avx512"
        } else if std::arch::is_x86_feature_detected!("avx2")
            && std::arch::is_x86_feature_detected!("bmi2")
        {
            "avx2-bmi2"
        } else if std::arch::is_x86_feature_detected!("avx2") {
            "avx2"
        } else if std::arch::is_x86_feature_detected!("sse4.1")
            && std::arch::is_x86_feature_detected!("popcnt")
        {
            "sse41-popcnt"
        } else {
            "x86-64"
        };

        return (features, tier.to_string());
    }

    #[cfg(target_arch = "aarch64")]
    {
        features.push("NEON".to_string());
        return (features, "arm64-neon".to_string());
    }

    #[allow(unreachable_code)]
    (features, "generic".to_string())
}

fn recommended_backend_for_gpu(vendor: &str, name: &str, vram_mb: u64) -> String {
    let lower = name.to_lowercase();
    if vendor == "NVIDIA" {
        if lower.contains("rtx") || lower.contains("gtx 16") || lower.contains("a100") || lower.contains("h100") || lower.contains("l40") {
            "cuda-fp16".to_string()
        } else {
            "cuda".to_string()
        }
    } else if cfg!(target_os = "windows") && vram_mb >= 512 {
        "onnx-dml".to_string()
    } else if cfg!(target_os = "macos") {
        "metal".to_string()
    } else if vendor == "AMD" {
        "onnx-rocm".to_string()
    } else {
        "blas".to_string()
    }
}

#[cfg(windows)]
fn detect_gpus() -> Vec<GpuInfo> {
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };

    let mut gpus = Vec::new();
    let mut cuda_counter = 0u32;

    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return gpus;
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
                    let vendor_id = desc.VendorId;
                    let vendor = match vendor_id {
                        0x10DE => "NVIDIA",
                        0x1002 => "AMD",
                        0x8086 => "Intel",
                        _ => "Other",
                    }
                    .to_string();
                    let vram_mb = (desc.DedicatedVideoMemory as u64) / (1024 * 1024);
                    let lower = name.to_lowercase();
                    let is_discrete = vendor == "NVIDIA"
                        || (vendor == "AMD" && vram_mb >= 1024 && !lower.contains("radeon(tm) graphics"))
                        || (vendor == "Intel" && lower.contains("arc"));

                    let cuda_index = if vendor == "NVIDIA" {
                        let idx = cuda_counter;
                        cuda_counter += 1;
                        Some(idx)
                    } else {
                        None
                    };

                    let recommended_lc0_backend =
                        recommended_backend_for_gpu(&vendor, &name, vram_mb);

                    gpus.push(GpuInfo {
                        adapter_index: gpus.len() as u32,
                        cuda_index,
                        name,
                        vendor,
                        vendor_id,
                        vram_mb,
                        is_discrete,
                        recommended_lc0_backend,
                    });
                }
            }
            raw_idx += 1;
        }
    }

    gpus
}

#[cfg(not(windows))]
fn detect_gpus() -> Vec<GpuInfo> {
    Vec::new()
}

pub fn pick_best_gpu(gpus: &[GpuInfo]) -> Option<&GpuInfo> {
    gpus.iter()
        .max_by_key(|g| {
            let vendor_rank: u64 = match g.vendor.as_str() {
                "NVIDIA" => 3,
                "AMD" => 2,
                "Intel" => 1,
                _ => 0,
            };
            let discrete_rank: u64 = if g.is_discrete { 1 } else { 0 };
            (discrete_rank, vendor_rank, g.vram_mb)
        })
}

pub fn recommended_minibatch_for_vram(vram_mb: u64) -> u32 {
    if vram_mb >= 11000 {
        256
    } else if vram_mb >= 5500 {
        128
    } else if vram_mb >= 3500 {
        64
    } else {
        32
    }
}

pub fn build_recommendations(hw: &HardwareProfile) -> Vec<EngineRecommendation> {
    let mut recs = Vec::new();

    // 1. Stockfish (CPU-NNUE)
    let sf_build = match hw.recommended_simd_tier.as_str() {
        "avx512-vnni" => "stockfish-windows-x86-64-vnni512.exe (or avx512)",
        "avx512" => "stockfish-windows-x86-64-avx512.exe",
        "avx2-bmi2" => "stockfish-windows-x86-64-bmi2.exe (or avx2)",
        "avx2" => "stockfish-windows-x86-64-avx2.exe",
        "sse41-popcnt" => "stockfish-windows-x86-64-sse41-popcnt.exe",
        "arm64-neon" => "stockfish-arm64 (NEON)",
        _ => "stockfish-x86-64.exe",
    };

    let balanced_threads = hw.physical_cores.saturating_sub(1).max(1);
    let max_threads = hw.logical_cores.saturating_sub(1).max(hw.physical_cores).max(1);
    let safe_hash_mb = ((hw.available_ram_mb / 5).clamp(128, 2048) / 64).max(1) * 64;

    recs.push(EngineRecommendation {
        engine_name: "Stockfish (17 / 18 / 19)".to_string(),
        category: "CPU-NNUE".to_string(),
        suitability: "Optimal".to_string(),
        recommended_build: sf_build.to_string(),
        suggested_settings: format!(
            "{}–{} Threads, {} MB Hash (CPU-only, ignores GPU)",
            balanced_threads, max_threads, safe_hash_mb
        ),
        reason: format!(
            "Detected {} ({} physical / {} logical cores, tier: {}). NNUE runs directly on CPU SIMD.",
            hw.cpu_brand, hw.physical_cores, hw.logical_cores, hw.recommended_simd_tier
        ),
        download_url: "https://stockfishchess.org/download/".to_string(),
    });

    // 2. Leela Chess Zero (Lc0 — GPU-MCTS)
    if let Some(best_gpu) = pick_best_gpu(&hw.gpus) {
        let mb = recommended_minibatch_for_vram(best_gpu.vram_mb);
        if best_gpu.vendor == "NVIDIA" {
            let gpu_id = best_gpu.cuda_index.unwrap_or(0);
            recs.push(EngineRecommendation {
                engine_name: "Leela Chess Zero (Lc0)".to_string(),
                category: "GPU-MCTS".to_string(),
                suitability: if best_gpu.vram_mb >= 4000 { "Optimal" } else { "Good" }.to_string(),
                recommended_build: format!(
                    "lc0-windows-gpu-nvidia-cuda12 (Backend: {})",
                    best_gpu.recommended_lc0_backend
                ),
                suggested_settings: format!(
                    "Backend={}, BackendOptions=(gpu={}), MinibatchSize={}, Threads=2",
                    best_gpu.recommended_lc0_backend, gpu_id, mb
                ),
                reason: format!(
                    "Detected NVIDIA {} ({} MB VRAM). CUDA/cuDNN FP16 leverages Tensor Cores for deep neural nets.",
                    best_gpu.name, best_gpu.vram_mb
                ),
                download_url: "https://lczero.org/play/download/".to_string(),
            });

            // 3. Ceres (NVIDIA CUDA MCTS)
            recs.push(EngineRecommendation {
                engine_name: "Ceres".to_string(),
                category: "GPU-MCTS".to_string(),
                suitability: if best_gpu.vram_mb >= 6000 { "Optimal" } else { "Good" }.to_string(),
                recommended_build: "Ceres (Windows x64 + CUDA/cuDNN + .NET)".to_string(),
                suggested_settings: format!("GPU:0 ({}), FP16 enabled", best_gpu.name),
                reason: format!(
                    "NVIDIA {} detected. Ceres specializes in CUDA/TensorRT MCTS with Lc0/Ceres weights.",
                    best_gpu.name
                ),
                download_url: "https://github.com/dje-dev/Ceres/releases".to_string(),
            });
        } else {
            recs.push(EngineRecommendation {
                engine_name: "Leela Chess Zero (Lc0)".to_string(),
                category: "GPU-MCTS".to_string(),
                suitability: if best_gpu.is_discrete { "Good" } else { "Fallback" }.to_string(),
                recommended_build: format!(
                    "lc0-windows-onnx-dml (DirectX 12 / DirectML — Backend: {})",
                    best_gpu.recommended_lc0_backend
                ),
                suggested_settings: format!(
                    "Backend={}, BackendOptions=(gpu={}), MinibatchSize={}, Threads=2",
                    best_gpu.recommended_lc0_backend, best_gpu.adapter_index, mb
                ),
                reason: format!(
                    "Detected {} ({} MB VRAM). DirectML enables GPU acceleration on AMD/Intel Windows GPUs (Ceres requires NVIDIA CUDA).",
                    best_gpu.name, best_gpu.vram_mb
                ),
                download_url: "https://lczero.org/play/download/".to_string(),
            });
        }
    } else {
        recs.push(EngineRecommendation {
            engine_name: "Leela Chess Zero (Lc0)".to_string(),
            category: "GPU-MCTS".to_string(),
            suitability: "Fallback".to_string(),
            recommended_build: "lc0-windows-cpu-dnnl (or blas/onnx-cpu)".to_string(),
            suggested_settings: format!("Backend=blas, Threads={}", balanced_threads),
            reason: "No dedicated GPU detected. Lc0 can still run on CPU with small networks (e.g., Maia).".to_string(),
            download_url: "https://lczero.org/play/download/".to_string(),
        });
    }

    // 4. Other Top CPU-NNUE & Human-like options
    recs.push(EngineRecommendation {
        engine_name: "Obsidian / PlentyChess / Berserk / Komodo Dragon".to_string(),
        category: "CPU-NNUE".to_string(),
        suitability: "Optimal".to_string(),
        recommended_build: format!("Native {} build", hw.recommended_simd_tier),
        suggested_settings: format!(
            "{}–{} Threads, {} MB Hash",
            balanced_threads, max_threads, safe_hash_mb
        ),
        reason: "All modern alpha-beta NNUE engines follow Stockfish's CPU SIMD + RAM scaling profile.".to_string(),
        download_url: "https://computerchess.org.uk/ccrl/4040/".to_string(),
    });

    recs.push(EngineRecommendation {
        engine_name: "Maia Chess (Human-Like 1100–1900)".to_string(),
        category: "GPU-MCTS".to_string(),
        suitability: "Optimal".to_string(),
        recommended_build: "Lc0 binary + maia-1500.pb.gz weights".to_string(),
        suggested_settings: "WeightsFile=<maia.pb.gz>, fast on any CPU or GPU".to_string(),
        reason: "Compact neural networks trained on human games—lightweight enough for any laptop.".to_string(),
        download_url: "https://maiachess.com/".to_string(),
    });

    recs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recommendations_adapt_to_nvidia_rtx() {
        let mut hw = HardwareProfile {
            os: "windows".into(),
            arch: "x86_64".into(),
            cpu_brand: "AMD Ryzen 9 7950X".into(),
            physical_cores: 16,
            logical_cores: 32,
            simd_features: vec!["AVX-512 VNNI".into(), "AVX2".into()],
            recommended_simd_tier: "avx512-vnni".into(),
            total_ram_mb: 32768,
            available_ram_mb: 24000,
            gpus: vec![
                GpuInfo {
                    adapter_index: 0,
                    cuda_index: None,
                    name: "AMD Radeon(TM) Graphics".into(),
                    vendor: "AMD".into(),
                    vendor_id: 0x1002,
                    vram_mb: 512,
                    is_discrete: false,
                    recommended_lc0_backend: "onnx-dml".into(),
                },
                GpuInfo {
                    adapter_index: 1,
                    cuda_index: Some(0),
                    name: "NVIDIA GeForce RTX 4070".into(),
                    vendor: "NVIDIA".into(),
                    vendor_id: 0x10DE,
                    vram_mb: 12288,
                    is_discrete: true,
                    recommended_lc0_backend: "cuda-fp16".into(),
                },
            ],
            recommendations: vec![],
        };
        hw.recommendations = build_recommendations(&hw);
        assert!(hw.recommendations[0].recommended_build.contains("vnni512"));
        let lc0 = hw
            .recommendations
            .iter()
            .find(|r| r.engine_name.contains("Lc0"))
            .unwrap();
        assert_eq!(lc0.suitability, "Optimal");
        assert!(lc0.suggested_settings.contains("gpu=0"));
        assert!(lc0.suggested_settings.contains("MinibatchSize=256"));
        assert!(hw.recommendations.iter().any(|r| r.engine_name == "Ceres"));
    }

    #[test]
    fn recommendations_adapt_to_amd_directml() {
        let mut hw = HardwareProfile {
            os: "windows".into(),
            arch: "x86_64".into(),
            cpu_brand: "Intel Core i7".into(),
            physical_cores: 8,
            logical_cores: 16,
            simd_features: vec!["AVX2".into(), "BMI2".into()],
            recommended_simd_tier: "avx2-bmi2".into(),
            total_ram_mb: 16384,
            available_ram_mb: 10000,
            gpus: vec![GpuInfo {
                adapter_index: 0,
                cuda_index: None,
                name: "AMD Radeon RX 6700 XT".into(),
                vendor: "AMD".into(),
                vendor_id: 0x1002,
                vram_mb: 12288,
                is_discrete: true,
                recommended_lc0_backend: "onnx-dml".into(),
            }],
            recommendations: vec![],
        };
        hw.recommendations = build_recommendations(&hw);
        let lc0 = hw
            .recommendations
            .iter()
            .find(|r| r.engine_name.contains("Lc0"))
            .unwrap();
        assert!(lc0.recommended_build.contains("onnx-dml"));
        assert!(!hw.recommendations.iter().any(|r| r.engine_name == "Ceres"));
    }
}
