use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UciOption {
    pub name: String,
    pub option_type: String,
    pub default: Option<String>,
    pub min: Option<i64>,
    pub max: Option<i64>,
    pub vars: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EngineLine {
    pub multipv: u32,
    pub depth: u32,
    pub seldepth: Option<u32>,
    pub score_type: String, // "cp" | "mate"
    pub score_value: i32,
    pub nodes: u64,
    pub nps: u64,
    pub hashfull: Option<u32>, // per-mille 0..=1000
    pub tbhits: Option<u64>,
    pub time_ms: u64,
    pub pv: Vec<String>,
}

pub fn parse_uci_option(line: &str) -> Option<UciOption> {
    let trimmed = line.trim();
    if !trimmed.starts_with("option ") {
        return None;
    }

    let tokens: Vec<&str> = trimmed.split_whitespace().collect();
    let name_idx = tokens.iter().position(|&t| t == "name")?;
    let type_idx = tokens.iter().position(|&t| t == "type")?;
    if type_idx <= name_idx + 1 || type_idx + 1 >= tokens.len() {
        return None;
    }

    let name = tokens[name_idx + 1..type_idx].join(" ");
    let option_type = tokens[type_idx + 1].to_string();

    let mut default_val: Option<String> = None;
    let mut min_val: Option<i64> = None;
    let mut max_val: Option<i64> = None;
    let mut vars: Vec<String> = Vec::new();

    let keywords = ["default", "min", "max", "var"];
    let mut i = type_idx + 2;
    while i < tokens.len() {
        match tokens[i] {
            "default" => {
                i += 1;
                let start = i;
                while i < tokens.len() && !keywords.contains(&tokens[i]) {
                    i += 1;
                }
                let val = tokens[start..i].join(" ");
                default_val = Some(if val == "<empty>" { String::new() } else { val });
            }
            "min" => {
                i += 1;
                if i < tokens.len() {
                    min_val = tokens[i].parse::<i64>().ok();
                    i += 1;
                }
            }
            "max" => {
                i += 1;
                if i < tokens.len() {
                    max_val = tokens[i].parse::<i64>().ok();
                    i += 1;
                }
            }
            "var" => {
                i += 1;
                let start = i;
                while i < tokens.len() && !keywords.contains(&tokens[i]) {
                    i += 1;
                }
                if start < i {
                    vars.push(tokens[start..i].join(" "));
                }
            }
            _ => {
                i += 1;
            }
        }
    }

    Some(UciOption {
        name,
        option_type,
        default: default_val,
        min: min_val,
        max: max_val,
        vars,
    })
}

pub fn parse_info_line(line: &str) -> Option<EngineLine> {
    let trimmed = line.trim();
    if !trimmed.starts_with("info ") {
        return None;
    }

    let tokens: Vec<&str> = trimmed.split_whitespace().collect();
    let mut depth: Option<u32> = None;
    let mut seldepth: Option<u32> = None;
    let mut multipv: u32 = 1;
    let mut score_type: Option<String> = None;
    let mut score_value: Option<i32> = None;
    let mut is_bound = false;
    let mut nodes: u64 = 0;
    let mut nps: u64 = 0;
    let mut hashfull: Option<u32> = None;
    let mut tbhits: Option<u64> = None;
    let mut time_ms: u64 = 0;
    let mut pv: Vec<String> = Vec::new();

    let mut i = 1;
    while i < tokens.len() {
        match tokens[i] {
            "depth" if i + 1 < tokens.len() => {
                depth = tokens[i + 1].parse().ok();
                i += 2;
            }
            "seldepth" if i + 1 < tokens.len() => {
                seldepth = tokens[i + 1].parse().ok();
                i += 2;
            }
            "multipv" if i + 1 < tokens.len() => {
                if let Ok(v) = tokens[i + 1].parse::<u32>() {
                    multipv = v.max(1);
                }
                i += 2;
            }
            "score" if i + 2 < tokens.len() => {
                let kind = tokens[i + 1];
                if kind == "cp" || kind == "mate" {
                    score_type = Some(kind.to_string());
                    score_value = tokens[i + 2].parse().ok();
                    i += 3;
                    if i < tokens.len() && (tokens[i] == "lowerbound" || tokens[i] == "upperbound") {
                        is_bound = true;
                        i += 1;
                    }
                } else {
                    i += 1;
                }
            }
            "nodes" if i + 1 < tokens.len() => {
                nodes = tokens[i + 1].parse().unwrap_or(0);
                i += 2;
            }
            "nps" if i + 1 < tokens.len() => {
                nps = tokens[i + 1].parse().unwrap_or(0);
                i += 2;
            }
            "hashfull" if i + 1 < tokens.len() => {
                hashfull = tokens[i + 1].parse().ok();
                i += 2;
            }
            "tbhits" if i + 1 < tokens.len() => {
                tbhits = tokens[i + 1].parse().ok();
                i += 2;
            }
            "time" if i + 1 < tokens.len() => {
                time_ms = tokens[i + 1].parse().unwrap_or(0);
                i += 2;
            }
            "pv" => {
                pv = tokens[i + 1..].iter().map(|s| s.to_string()).collect();
                break;
            }
            "string" => {
                // `info string ...` carries free-form diagnostics, not PV analysis
                return None;
            }
            _ => {
                i += 1;
            }
        }
    }

    // Ignore fail-high / fail-low bound-only lines to prevent eval bar jitter
    if is_bound {
        return None;
    }

    if pv.is_empty() {
        return None;
    }

    Some(EngineLine {
        multipv,
        depth: depth?,
        seldepth,
        score_type: score_type?,
        score_value: score_value?,
        nodes,
        nps,
        hashfull,
        tbhits,
        time_ms,
        pv,
    })
}

pub fn detect_engine_archetype(engine_name: &str, options: &[UciOption]) -> String {
    let lower_name = engine_name.to_lowercase();
    let has_gpu_option = options.iter().any(|o| {
        let n = o.name.to_lowercase();
        n == "backend" || n == "weightsfile" || n == "minibatchsize" || n == "nncachesize"
    });

    if has_gpu_option
        || lower_name.contains("lc0")
        || lower_name.contains("leela")
        || lower_name.contains("ceres")
        || lower_name.contains("maia")
    {
        "gpu_mcts".to_string()
    } else {
        "cpu_nnue".to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_spin_combo_string_check_and_button_options() {
        let spin = parse_uci_option("option name Threads type spin default 1 min 1 max 1024").unwrap();
        assert_eq!(spin.name, "Threads");
        assert_eq!(spin.option_type, "spin");
        assert_eq!(spin.default.as_deref(), Some("1"));
        assert_eq!(spin.min, Some(1));
        assert_eq!(spin.max, Some(1024));

        let combo = parse_uci_option(
            "option name Backend type combo default cudnn-auto var cudnn-auto var cuda-fp16 var onnx-dml var blas",
        )
        .unwrap();
        assert_eq!(combo.name, "Backend");
        assert_eq!(combo.option_type, "combo");
        assert_eq!(combo.default.as_deref(), Some("cudnn-auto"));
        assert_eq!(combo.vars, vec!["cudnn-auto", "cuda-fp16", "onnx-dml", "blas"]);

        let str_opt = parse_uci_option("option name SyzygyPath type string default <empty>").unwrap();
        assert_eq!(str_opt.name, "SyzygyPath");
        assert_eq!(str_opt.default.as_deref(), Some(""));

        let btn = parse_uci_option("option name Clear Hash type button").unwrap();
        assert_eq!(btn.name, "Clear Hash");
        assert_eq!(btn.option_type, "button");
    }

    #[test]
    fn parses_stockfish_and_lc0_info_lines() {
        let sf = parse_info_line(
            "info depth 22 seldepth 31 multipv 2 score cp 34 nodes 1842100 nps 4500000 hashfull 412 tbhits 15 time 409 pv e2e4 e7e5 g1f3",
        )
        .unwrap();
        assert_eq!(sf.depth, 22);
        assert_eq!(sf.seldepth, Some(31));
        assert_eq!(sf.multipv, 2);
        assert_eq!(sf.score_type, "cp");
        assert_eq!(sf.score_value, 34);
        assert_eq!(sf.hashfull, Some(412));
        assert_eq!(sf.tbhits, Some(15));
        assert_eq!(sf.pv, vec!["e2e4", "e7e5", "g1f3"]);

        // Single-PV line omitting multipv defaults to 1
        let mate = parse_info_line(
            "info depth 18 score mate -3 nodes 50000 nps 250000 time 200 pv d8h4",
        )
        .unwrap();
        assert_eq!(mate.multipv, 1);
        assert_eq!(mate.score_type, "mate");
        assert_eq!(mate.score_value, -3);

        // Lowerbound lines are skipped to avoid eval flicker
        let bound = parse_info_line(
            "info depth 20 score cp 120 lowerbound nodes 10000 nps 100000 time 100 pv e2e4",
        );
        assert!(bound.is_none());
    }
}
