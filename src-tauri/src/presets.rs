use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use crate::hardware::{pick_best_gpu, recommended_minibatch_for_vram, HardwareProfile};
use crate::uci::UciOption;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafeLimits {
    pub enabled: bool,
    pub max_total_threads: i64,
    pub max_total_hash_mb: i64,
    pub max_gpu_minibatch: i64,
    pub max_nn_cache: i64,
}

pub fn compute_safe_limits(hw: &HardwareProfile, enabled: bool) -> SafeLimits {
    let phys_cap = ((hw.physical_cores as f64) * 0.60).floor() as i64;
    let logical_leave_two = hw.logical_cores.saturating_sub(2) as i64;
    let max_total_threads = phys_cap.min(logical_leave_two).max(1);

    let ram_from_total = ((hw.total_ram_mb as f64) * 0.25) as i64;
    let ram_from_avail = ((hw.available_ram_mb as f64) * 0.35) as i64;
    let max_total_hash_mb = round_pow2_or_64(ram_from_total.min(ram_from_avail).clamp(128, 2048));

    SafeLimits {
        enabled,
        max_total_threads,
        max_total_hash_mb,
        max_gpu_minibatch: 128,
        max_nn_cache: 250_000,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetPlan {
    pub mode: String,
    pub engine_archetype: String,
    pub low_priority: bool,
    pub options: HashMap<String, String>,
    pub summary: String,
}

fn find_option<'a>(options: &'a [UciOption], target: &str) -> Option<&'a UciOption> {
    let lower = target.to_lowercase();
    options.iter().find(|o| o.name.to_lowercase() == lower)
}

fn clamp_spin(opt: &UciOption, desired: i64) -> String {
    let mut val = desired;
    if let Some(min) = opt.min {
        val = val.max(min);
    }
    if let Some(max) = opt.max {
        val = val.min(max);
    }
    val.to_string()
}

fn pick_matching_backend(opt: &UciOption, vendor: &str, is_windows: bool) -> Option<String> {
    let preferences: Vec<&str> = if vendor == "NVIDIA" {
        vec![
            "cuda-fp16",
            "cudnn-fp16",
            "cuda-auto",
            "cudnn-auto",
            "onnx-trt",
            "onnx-cuda",
            "cuda",
            "cudnn",
            "onnx-dml",
            "opencl",
            "blas",
        ]
    } else if is_windows {
        vec!["onnx-dml", "dx12", "opencl", "onnx-cpu", "blas", "eigen"]
    } else if vendor == "AMD" {
        vec!["hip-fp16", "onnx-rocm", "opencl", "blas", "eigen"]
    } else {
        vec!["metal", "opencl", "onnx-cpu", "blas", "eigen"]
    };

    if opt.vars.is_empty() {
        return preferences.first().map(|s| s.to_string());
    }

    for pref in preferences {
        if let Some(found) = opt.vars.iter().find(|v| v.eq_ignore_ascii_case(pref)) {
            return Some(found.clone());
        }
    }
    opt.vars.first().cloned()
}

#[allow(dead_code)]
pub fn compute_preset(
    mode: &str,
    engine_archetype: &str,
    hw: &HardwareProfile,
    uci_options: &[UciOption],
) -> PresetPlan {
    let (cpu_peers, gpu_peers) = if engine_archetype == "gpu_mcts" {
        (0, 1)
    } else {
        (1, 0)
    };
    compute_preset_budgeted(mode, engine_archetype, hw, uci_options, cpu_peers, gpu_peers, false)
}

pub fn compute_preset_budgeted(
    mode: &str,
    engine_archetype: &str,
    hw: &HardwareProfile,
    uci_options: &[UciOption],
    cpu_peers: usize,
    gpu_peers: usize,
    safe_cap: bool,
) -> PresetPlan {
    let cpu_div = cpu_peers.max(1);
    let gpu_div = gpu_peers.max(1);
    let limits = compute_safe_limits(hw, safe_cap);
    let normalized_mode = match mode.to_lowercase().as_str() {
        "eco" => "eco",
        "max" | "max_power" | "max-power" => "max",
        _ => "balanced",
    };

    let mut applied = HashMap::new();
    let low_priority = safe_cap || normalized_mode != "max" || cpu_div > 1 || gpu_div > 1;

    if engine_archetype == "gpu_mcts" {
        let mut summary_parts = Vec::new();

        // GPU feeder threads: MCTS engines run best with 1-4 threads feeding the GPU
        let base_threads: i64 = match normalized_mode {
            "eco" => 1,
            "balanced" => 2,
            _ => hw.physical_cores.min(4).max(2) as i64,
        };
        let mut desired_threads = (base_threads / gpu_div as i64).max(1);
        if safe_cap {
            desired_threads = desired_threads.min((2 / gpu_div as i64).max(1));
        }
        if let Some(opt) = find_option(uci_options, "Threads") {
            let val = clamp_spin(opt, desired_threads);
            summary_parts.push(format!("{} feeder threads", val));
            applied.insert(opt.name.clone(), val);
        }

        // Backend & GPU device selection
        if let Some(best_gpu) = pick_best_gpu(&hw.gpus) {
            if let Some(backend_opt) = find_option(uci_options, "Backend") {
                if let Some(chosen) = pick_matching_backend(
                    backend_opt,
                    &best_gpu.vendor,
                    hw.os == "windows",
                ) {
                    summary_parts.push(format!("Backend {}", chosen));
                    let is_cuda = chosen.contains("cuda") || chosen.contains("cudnn") || chosen.contains("trt");
                    applied.insert(backend_opt.name.clone(), chosen);

                    if let Some(opts_opt) = find_option(uci_options, "BackendOptions") {
                        let gpu_idx = if is_cuda {
                            best_gpu.cuda_index.unwrap_or(0)
                        } else {
                            best_gpu.adapter_index
                        };
                        applied.insert(opts_opt.name.clone(), format!("gpu={}", gpu_idx));
                        summary_parts.push(format!("gpu={} ({})", gpu_idx, best_gpu.name));
                    }
                }
            }

            // MinibatchSize tuned for VRAM and split across concurrent GPU peers
            if let Some(mb_opt) = find_option(uci_options, "MinibatchSize") {
                let base_mb = recommended_minibatch_for_vram(best_gpu.vram_mb) as i64;
                let desired_mb = match normalized_mode {
                    "eco" => (base_mb / 2).max(16),
                    "balanced" => base_mb,
                    _ => (base_mb * 2).min(512),
                };
                let mut split_mb = (desired_mb / gpu_div as i64).max(16);
                if safe_cap {
                    split_mb = split_mb.min((limits.max_gpu_minibatch / gpu_div as i64).max(16));
                }
                let val = clamp_spin(mb_opt, split_mb);
                summary_parts.push(format!("Minibatch {}", val));
                applied.insert(mb_opt.name.clone(), val);
            }
        } else if let Some(backend_opt) = find_option(uci_options, "Backend") {
            if let Some(chosen) = pick_matching_backend(backend_opt, "Other", hw.os == "windows") {
                summary_parts.push(format!("CPU Backend {}", chosen));
                applied.insert(backend_opt.name.clone(), chosen);
            }
        }

        // NNCacheSize scaled by available RAM and concurrent GPU peers
        if let Some(cache_opt) = find_option(uci_options, "NNCacheSize") {
            let base_cache: i64 = match normalized_mode {
                "eco" => 100_000,
                "balanced" => if hw.total_ram_mb >= 16000 { 500_000 } else { 200_000 },
                _ => if hw.total_ram_mb >= 32000 { 2_000_000 } else { 1_000_000 },
            };
            let mut desired_cache = (base_cache / gpu_div as i64).max(50_000);
            if safe_cap {
                desired_cache = desired_cache.min((limits.max_nn_cache / gpu_div as i64).max(50_000));
            }
            let val = clamp_spin(cache_opt, desired_cache);
            applied.insert(cache_opt.name.clone(), val);
        }

        return PresetPlan {
            mode: normalized_mode.to_string(),
            engine_archetype: engine_archetype.to_string(),
            low_priority,
            options: applied,
            summary: format!(
                "{} (GPU-MCTS{}): {}",
                capitalize(normalized_mode),
                if gpu_div > 1 { format!(" · 1/{}", gpu_div) } else { String::new() },
                summary_parts.join(", ")
            ),
        };
    }

    // Default: CPU-NNUE (Stockfish, Patricia, Obsidian, PlentyChess, Berserk, Dragon, etc.)
    // Reserve 2 feeder threads if GPU engines are running concurrently
    let gpu_reserve = if gpu_peers > 0 && (cpu_peers > 0) {
        (gpu_peers * 2).min(hw.physical_cores.saturating_sub(1))
    } else {
        0
    };
    let effective_phys = hw.physical_cores.saturating_sub(gpu_reserve).max(1);
    let effective_logical = hw.logical_cores.saturating_sub(gpu_reserve).max(effective_phys);

    let total_cpu_threads: i64 = match normalized_mode {
        "eco" => ((effective_phys as f64 * 0.25).floor() as i64).max(1),
        "balanced" => {
            let pct = if cpu_div > 1 { 0.75 } else { 0.50 };
            ((effective_phys as f64 * pct).ceil() as i64).max(cpu_div as i64)
        }
        _ => effective_logical.saturating_sub(2).max(effective_phys).max(1) as i64,
    };
    let mut desired_threads = (total_cpu_threads / cpu_div as i64).max(1);
    if safe_cap {
        let per_slot_cap = (limits.max_total_threads / cpu_div as i64).max(1);
        desired_threads = desired_threads.min(per_slot_cap);
    }

    let total_hash_mb: i64 = match normalized_mode {
        "eco" => 128,
        "balanced" => {
            let pct = (hw.available_ram_mb as f64 * 0.12) as i64;
            round_pow2_or_64(pct.clamp(128, 1024))
        }
        _ => {
            let pct = (hw.available_ram_mb as f64 * 0.30) as i64;
            round_pow2_or_64(pct.clamp(256, 4096))
        }
    };
    let mut desired_hash_mb = round_pow2_or_64((total_hash_mb / cpu_div as i64).max(64));
    if safe_cap {
        let per_slot_hash_cap = round_pow2_or_64((limits.max_total_hash_mb / cpu_div as i64).max(64));
        desired_hash_mb = desired_hash_mb.min(per_slot_hash_cap);
    }

    let mut summary_parts = Vec::new();

    if let Some(opt) = find_option(uci_options, "Threads") {
        let val = clamp_spin(opt, desired_threads);
        summary_parts.push(format!("{} Threads", val));
        applied.insert(opt.name.clone(), val);
    }
    if let Some(opt) = find_option(uci_options, "Hash") {
        let val = clamp_spin(opt, desired_hash_mb);
        summary_parts.push(format!("{} MB Hash", val));
        applied.insert(opt.name.clone(), val);
    }
    if let Some(opt) = find_option(uci_options, "UCI_ShowWDL") {
        applied.insert(opt.name.clone(), "true".to_string());
    }

    summary_parts.push(if low_priority {
        "BelowNormal priority".to_string()
    } else {
        "Normal priority".to_string()
    });

    PresetPlan {
        mode: normalized_mode.to_string(),
        engine_archetype: engine_archetype.to_string(),
        low_priority,
        options: applied,
        summary: format!(
            "{} (CPU-NNUE{}): {}",
            capitalize(normalized_mode),
            if cpu_div > 1 { format!(" · 1/{}", cpu_div) } else { String::new() },
            summary_parts.join(", ")
        ),
    }
}

fn round_pow2_or_64(mb: i64) -> i64 {
    ((mb / 64).max(1)) * 64
}

fn capitalize(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        None => String::new(),
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hardware::GpuInfo;

    fn sample_hw() -> HardwareProfile {
        HardwareProfile {
            os: "windows".into(),
            arch: "x86_64".into(),
            cpu_brand: "Test CPU".into(),
            physical_cores: 8,
            logical_cores: 16,
            simd_features: vec!["AVX2".into()],
            recommended_simd_tier: "avx2".into(),
            total_ram_mb: 16384,
            available_ram_mb: 10000,
            gpus: vec![GpuInfo {
                adapter_index: 1,
                cuda_index: Some(0),
                name: "NVIDIA GeForce RTX 4060".into(),
                vendor: "NVIDIA".into(),
                vendor_id: 0x10DE,
                vram_mb: 8192,
                is_discrete: true,
                recommended_lc0_backend: "cuda-fp16".into(),
            }],
            recommendations: vec![],
        }
    }

    #[test]
    fn computes_stockfish_balanced_and_max_presets() {
        let opts = vec![
            UciOption {
                name: "Threads".into(),
                option_type: "spin".into(),
                default: Some("1".into()),
                min: Some(1),
                max: Some(128),
                vars: vec![],
            },
            UciOption {
                name: "Hash".into(),
                option_type: "spin".into(),
                default: Some("16".into()),
                min: Some(1),
                max: Some(33554432),
                vars: vec![],
            },
        ];

        let balanced = compute_preset("balanced", "cpu_nnue", &sample_hw(), &opts);
        assert_eq!(balanced.options.get("Threads").map(String::as_str), Some("4"));
        assert_eq!(balanced.options.get("Hash").map(String::as_str), Some("1024"));
        assert!(balanced.low_priority);

        let max = compute_preset("max", "cpu_nnue", &sample_hw(), &opts);
        assert_eq!(max.options.get("Threads").map(String::as_str), Some("14"));
        assert!(!max.low_priority);
    }

    #[test]
    fn computes_lc0_gpu_preset_with_cuda_index() {
        let opts = vec![
            UciOption {
                name: "Threads".into(),
                option_type: "spin".into(),
                default: Some("2".into()),
                min: Some(1),
                max: Some(128),
                vars: vec![],
            },
            UciOption {
                name: "Backend".into(),
                option_type: "combo".into(),
                default: Some("blas".into()),
                min: None,
                max: None,
                vars: vec!["blas".into(), "cuda-fp16".into(), "onnx-dml".into()],
            },
            UciOption {
                name: "BackendOptions".into(),
                option_type: "string".into(),
                default: Some("".into()),
                min: None,
                max: None,
                vars: vec![],
            },
            UciOption {
                name: "MinibatchSize".into(),
                option_type: "spin".into(),
                default: Some("256".into()),
                min: Some(1),
                max: Some(1024),
                vars: vec![],
            },
        ];

        let plan = compute_preset("balanced", "gpu_mcts", &sample_hw(), &opts);
        assert_eq!(plan.options.get("Threads").map(String::as_str), Some("2"));
        assert_eq!(plan.options.get("Backend").map(String::as_str), Some("cuda-fp16"));
        assert_eq!(plan.options.get("BackendOptions").map(String::as_str), Some("gpu=0"));
        assert_eq!(plan.options.get("MinibatchSize").map(String::as_str), Some("128"));
    }

    #[test]
    fn splits_cpu_threads_and_hash_for_dual_cpu_engines() {
        let opts = vec![
            UciOption {
                name: "Threads".into(),
                option_type: "spin".into(),
                default: Some("1".into()),
                min: Some(1),
                max: Some(128),
                vars: vec![],
            },
            UciOption {
                name: "Hash".into(),
                option_type: "spin".into(),
                default: Some("16".into()),
                min: Some(1),
                max: Some(33554432),
                vars: vec![],
            },
        ];

        // 2 concurrent CPU engines on 8-core / 16GB machine: each gets 3T & 512MB Hash in balanced (unrestricted)
        let split = compute_preset_budgeted("balanced", "cpu_nnue", &sample_hw(), &opts, 2, 0, false);
        assert_eq!(split.options.get("Threads").map(String::as_str), Some("3"));
        assert_eq!(split.options.get("Hash").map(String::as_str), Some("512"));
        assert!(split.low_priority);

        // 1 CPU + 1 GPU engine: CPU reserves 2 feeder threads for GPU, still gets 3T & full 1024MB
        let hybrid = compute_preset_budgeted("balanced", "cpu_nnue", &sample_hw(), &opts, 1, 1, false);
        assert_eq!(hybrid.options.get("Threads").map(String::as_str), Some("3"));
        assert_eq!(hybrid.options.get("Hash").map(String::as_str), Some("1024"));

        // Safe cap enabled: even "max" preset is strictly capped so PC cannot freeze
        let safe_max = compute_preset_budgeted("max", "cpu_nnue", &sample_hw(), &opts, 1, 0, true);
        assert_eq!(safe_max.options.get("Threads").map(String::as_str), Some("4"));
        assert_eq!(safe_max.options.get("Hash").map(String::as_str), Some("2048"));
        assert!(safe_max.low_priority);

        // Safe cap with 2 concurrent CPU engines: each gets at most 2T & 1024MB (total <= 4T & 2048MB)
        let safe_dual = compute_preset_budgeted("max", "cpu_nnue", &sample_hw(), &opts, 2, 0, true);
        assert_eq!(safe_dual.options.get("Threads").map(String::as_str), Some("2"));
        assert_eq!(safe_dual.options.get("Hash").map(String::as_str), Some("1024"));
        assert!(safe_dual.low_priority);
    }
}
