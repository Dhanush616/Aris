use ndarray::{s, Array1, Array2, Array3};
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Value;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;

const BASE_CHESS_HOTWORDS: &[&str] = &[
    "knight", "bishop", "rook", "queen", "king", "pawn",
    "castle", "castles", "kingside", "queenside", "short", "long",
    "takes", "captures", "check", "checkmate", "mate", "promote", "promotes",
    "move", "moves", "line", "lines", "back", "forward", "undo", "revert",
    "first", "second", "third", "fourth", "fifth", "best", "top",
    "flip", "board", "threat", "pause", "resume", "engine", "start", "end",
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8",
    "b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8",
    "c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8",
    "d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8",
    "e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8",
    "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8",
    "g1", "g2", "g3", "g4", "g5", "g6", "g7", "g8",
    "h1", "h2", "h3", "h4", "h5", "h6", "h7", "h8",
];

/// Self-contained, pure-Rust + ONNX Runtime driver for NVIDIA Parakeet TDT 0.6B v3 (INT8).
/// Runs the official NeMo `nemo128.onnx` preprocessor + `encoder-model.onnx` + `decoder_joint-model.onnx`
/// with acoustic edge padding and margin-gated shallow-fusion chess hotword biasing.
pub struct ParakeetTdtEngine {
    preprocessor: Session,
    encoder: Session,
    decoder_joint: Session,
    id_to_token: Vec<String>,
    token_lookup: HashMap<String, Vec<usize>>,
    base_boost_ids: HashSet<usize>,
    blank_id: usize,
    vocab_size: usize,
}

impl ParakeetTdtEngine {
    pub fn load(model_dir: &Path, intra_threads: usize) -> Result<Self, String> {
        let prep_path = model_dir.join("nemo128.onnx");
        let enc_path = model_dir.join("encoder-model.onnx");
        let dec_path = model_dir.join("decoder_joint-model.onnx");
        let vocab_path = model_dir.join("vocab.txt");

        for (label, p) in [
            ("nemo128.onnx", &prep_path),
            ("encoder-model.onnx", &enc_path),
            ("decoder_joint-model.onnx", &dec_path),
            ("vocab.txt", &vocab_path),
        ] {
            if !p.is_file() {
                return Err(format!("Missing Parakeet model file: {}", label));
            }
        }

        let (id_to_token, blank_id) = load_vocab(&vocab_path)?;
        let vocab_size = id_to_token.len();
        if vocab_size < 100 {
            return Err("Parakeet vocab.txt appears empty or invalid".to_string());
        }

        let token_lookup = build_token_lookup(&id_to_token, blank_id);
        let base_boost_ids = resolve_hotword_token_ids(&token_lookup, BASE_CHESS_HOTWORDS);

        let threads = intra_threads.clamp(1, 8);

        let preprocessor = Session::builder()
            .map_err(|e| format!("ORT preprocessor builder error: {}", e))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| format!("ORT opt error: {}", e))?
            .with_intra_threads(2)
            .map_err(|e| format!("ORT threads error: {}", e))?
            .with_inter_threads(1)
            .map_err(|e| format!("ORT inter-threads error: {}", e))?
            .commit_from_file(&prep_path)
            .map_err(|e| format!("Failed loading nemo128.onnx: {}", e))?;

        let encoder = Session::builder()
            .map_err(|e| format!("ORT encoder builder error: {}", e))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| format!("ORT opt error: {}", e))?
            .with_intra_threads(threads)
            .map_err(|e| format!("ORT threads error: {}", e))?
            .with_inter_threads(1)
            .map_err(|e| format!("ORT inter-threads error: {}", e))?
            .commit_from_file(&enc_path)
            .map_err(|e| format!("Failed loading encoder-model.onnx: {}", e))?;

        let decoder_joint = Session::builder()
            .map_err(|e| format!("ORT decoder builder error: {}", e))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| format!("ORT opt error: {}", e))?
            .with_intra_threads(threads.min(4))
            .map_err(|e| format!("ORT threads error: {}", e))?
            .with_inter_threads(1)
            .map_err(|e| format!("ORT inter-threads error: {}", e))?
            .commit_from_file(&dec_path)
            .map_err(|e| format!("Failed loading decoder_joint-model.onnx: {}", e))?;

        Ok(Self {
            preprocessor,
            encoder,
            decoder_joint,
            id_to_token,
            token_lookup,
            base_boost_ids,
            blank_id,
            vocab_size,
        })
    }

    /// Transcribe 16kHz mono f32 PCM samples using NeMo preprocessor + FastConformer-TDT greedy decoding.
    /// `extra_hotwords` supplies ALL currently legal moves (not just engine top lines) for equal-opportunity
    /// margin-gated shallow-fusion biasing inside the TDT decoder.
    pub fn transcribe_16k(
        &mut self,
        samples: Vec<f32>,
        extra_hotwords: &[String],
    ) -> Result<String, String> {
        if samples.len() < 800 {
            return Ok(String::new());
        }

        // Pad 160ms leading + 240ms trailing silence so short 2-syllable moves ("a3", "h4", "g4", "b4")
        // never get clipped by FastConformer's 8x subsampling boundary receptive field.
        let lead_pad = 2560usize; // 160ms @ 16kHz
        let tail_pad = 3840usize; // 240ms @ 16kHz
        let mut padded = Vec::with_capacity(lead_pad + samples.len() + tail_pad);
        padded.resize(lead_pad, 0.0);
        padded.extend_from_slice(&samples);
        padded.resize(padded.len() + tail_pad, 0.0);
        let num_samples = padded.len();

        // Build per-utterance boosted token ID set (all legal moves + base chess vocabulary)
        let mut dynamic_boost_ids: HashSet<usize> = HashSet::new();
        for w in extra_hotwords {
            for part in w.split_whitespace() {
                let norm = part.trim().to_ascii_lowercase();
                if let Some(ids) = self.token_lookup.get(&norm) {
                    for &id in ids {
                        dynamic_boost_ids.insert(id);
                    }
                }
            }
        }

        // 1. Official NeMo 128-bin log-mel preprocessor (`nemo128.onnx`)
        let waveform = Array2::from_shape_vec((1, num_samples), padded)
            .map_err(|e| format!("Waveform shape error: {}", e))?;
        let wave_len = Array1::from_vec(vec![num_samples as i64]);

        let prep_outputs = self
            .preprocessor
            .run(ort::inputs![
                Value::from_array(waveform).map_err(|e| format!("Waveform tensor error: {}", e))?,
                Value::from_array(wave_len).map_err(|e| format!("Length tensor error: {}", e))?
            ])
            .map_err(|e| format!("Parakeet preprocessor failed: {}", e))?;

        let (feat_shape, feat_data) = prep_outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Failed extracting mel features: {}", e))?;
        let (_, feat_lens_data) = prep_outputs[1]
            .try_extract_tensor::<i64>()
            .map_err(|e| format!("Failed extracting mel lengths: {}", e))?;

        let f_dims = feat_shape.as_ref();
        if f_dims.len() != 3 {
            return Err(format!("Unexpected mel feature rank: {:?}", f_dims));
        }
        let features = Array3::from_shape_vec(
            (f_dims[0] as usize, f_dims[1] as usize, f_dims[2] as usize),
            feat_data.to_vec(),
        )
        .map_err(|e| format!("Failed reshaping mel features: {}", e))?;
        let feat_len = Array1::from_vec(vec![feat_lens_data[0]]);
        drop(prep_outputs);

        // 2. FastConformer Encoder (`encoder-model.onnx`) -> [1, encoder_dim, T_enc]
        let enc_outputs = self
            .encoder
            .run(ort::inputs![
                "audio_signal" => Value::from_array(features).map_err(|e| format!("Feature tensor error: {}", e))?,
                "length" => Value::from_array(feat_len).map_err(|e| format!("Feature len tensor error: {}", e))?
            ])
            .map_err(|e| format!("Parakeet encoder failed: {}", e))?;

        let (enc_shape, enc_data) = enc_outputs["outputs"]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Failed extracting encoder output: {}", e))?;
        let (_, enc_lens) = enc_outputs["encoded_lengths"]
            .try_extract_tensor::<i64>()
            .map_err(|e| format!("Failed extracting encoder lengths: {}", e))?;

        let e_dims = enc_shape.as_ref();
        if e_dims.len() != 3 {
            return Err(format!("Unexpected encoder output rank: {:?}", e_dims));
        }
        let encoder_out = Array3::from_shape_vec(
            (e_dims[0] as usize, e_dims[1] as usize, e_dims[2] as usize),
            enc_data.to_vec(),
        )
        .map_err(|e| format!("Failed building encoder tensor: {}", e))?;

        let encoder_dim = e_dims[1] as usize;
        let max_t = (enc_lens[0].max(0) as usize).min(e_dims[2] as usize);
        drop(enc_outputs);
        if max_t == 0 {
            return Ok(String::new());
        }

        // 3. TDT Greedy Decoding Loop with Margin-Gated Chess Shallow Fusion
        let mut state_h = Array3::<f32>::zeros((2, 1, 640));
        let mut state_c = Array3::<f32>::zeros((2, 1, 640));
        let mut last_token: i32 = self.blank_id as i32;
        let mut t: usize = 0;
        let mut emitted_on_frame: usize = 0;
        let max_tokens_per_step: usize = 10;
        let mut emitted_ids: Vec<usize> = Vec::with_capacity(64);

        while t < max_t {
            let frame = encoder_out
                .slice(s![0, .., t])
                .to_owned()
                .into_shape_with_order((1, encoder_dim, 1))
                .map_err(|e| format!("Frame reshape error: {}", e))?;
            let targets = Array2::from_shape_vec((1, 1), vec![last_token])
                .map_err(|e| format!("Targets shape error: {}", e))?;
            let target_len = Array1::from_vec(vec![1i32]);

            let dec_out = self
                .decoder_joint
                .run(ort::inputs![
                    "encoder_outputs" => Value::from_array(frame).map_err(|e| format!("Frame tensor error: {}", e))?,
                    "targets" => Value::from_array(targets).map_err(|e| format!("Targets tensor error: {}", e))?,
                    "target_length" => Value::from_array(target_len).map_err(|e| format!("Target len tensor error: {}", e))?,
                    "input_states_1" => Value::from_array(state_h.clone()).map_err(|e| format!("State h tensor error: {}", e))?,
                    "input_states_2" => Value::from_array(state_c.clone()).map_err(|e| format!("State c tensor error: {}", e))?
                ])
                .map_err(|e| format!("Parakeet TDT decoder failed: {}", e))?;

            let (_, logits) = dec_out["outputs"]
                .try_extract_tensor::<f32>()
                .map_err(|e| format!("Failed extracting decoder logits: {}", e))?;

            let vocab_end = self.vocab_size.min(logits.len());
            let mut raw_best_tok = self.blank_id;
            let mut raw_best_val = f32::NEG_INFINITY;
            for (i, &v) in logits[..vocab_end].iter().enumerate() {
                if v > raw_best_val {
                    raw_best_val = v;
                    raw_best_tok = i;
                }
            }

            // Margin-gated shallow fusion:
            // Never override `<blk>` (prevents silence hallucinations!), only tip close acoustic
            // ties on speech frames (e.g. "night" vs "knight", "age" vs "h", "before" vs "b4")
            // toward chess vocabulary & all legal moves equally.
            let best_tok = if raw_best_tok != self.blank_id {
                let mut adj_best_tok = raw_best_tok;
                let mut adj_best_val = raw_best_val
                    + token_boost(&self.base_boost_ids, &dynamic_boost_ids, raw_best_tok);

                for &cand_id in self.base_boost_ids.iter().chain(dynamic_boost_ids.iter()) {
                    if cand_id >= vocab_end || cand_id == self.blank_id {
                        continue;
                    }
                    let base_v = logits[cand_id];
                    // Only consider acoustically plausible candidates within 2.6 logits of raw winner
                    if base_v + 2.6 >= raw_best_val {
                        let boosted =
                            base_v + token_boost(&self.base_boost_ids, &dynamic_boost_ids, cand_id);
                        if boosted > adj_best_val {
                            adj_best_val = boosted;
                            adj_best_tok = cand_id;
                        }
                    }
                }
                adj_best_tok
            } else {
                raw_best_tok
            };

            let mut duration_step: usize = 0;
            if logits.len() > self.vocab_size {
                let mut best_dur_val = f32::NEG_INFINITY;
                for (i, &v) in logits[self.vocab_size..].iter().enumerate() {
                    if v > best_dur_val {
                        best_dur_val = v;
                        duration_step = i;
                    }
                }
            }

            if best_tok != self.blank_id {
                if let Ok((h_shape, h_data)) = dec_out["output_states_1"].try_extract_tensor::<f32>() {
                    let d = h_shape.as_ref();
                    if d.len() == 3 {
                        state_h = Array3::from_shape_vec(
                            (d[0] as usize, d[1] as usize, d[2] as usize),
                            h_data.to_vec(),
                        )
                        .map_err(|e| format!("State h reshape error: {}", e))?;
                    }
                }
                if let Ok((c_shape, c_data)) = dec_out["output_states_2"].try_extract_tensor::<f32>() {
                    let d = c_shape.as_ref();
                    if d.len() == 3 {
                        state_c = Array3::from_shape_vec(
                            (d[0] as usize, d[1] as usize, d[2] as usize),
                            c_data.to_vec(),
                        )
                        .map_err(|e| format!("State c reshape error: {}", e))?;
                    }
                }

                emitted_ids.push(best_tok);
                last_token = best_tok as i32;

                if duration_step > 0 {
                    t += duration_step;
                    emitted_on_frame = 0;
                } else {
                    emitted_on_frame += 1;
                    if emitted_on_frame >= max_tokens_per_step {
                        t += 1;
                        emitted_on_frame = 0;
                    }
                }
            } else {
                t += duration_step.max(1);
                emitted_on_frame = 0;
            }
        }

        Ok(decode_sentencepiece_tokens(&self.id_to_token, self.blank_id, &emitted_ids))
    }
}

#[inline]
fn token_boost(
    base_boost_ids: &HashSet<usize>,
    dynamic_boost_ids: &HashSet<usize>,
    token_id: usize,
) -> f32 {
    if dynamic_boost_ids.contains(&token_id) {
        1.65
    } else if base_boost_ids.contains(&token_id) {
        1.35
    } else {
        0.0
    }
}

fn build_token_lookup(id_to_token: &[String], blank_id: usize) -> HashMap<String, Vec<usize>> {
    let mut map: HashMap<String, Vec<usize>> = HashMap::with_capacity(id_to_token.len());
    for (id, raw_tok) in id_to_token.iter().enumerate() {
        if id == blank_id || raw_tok.is_empty() || raw_tok.starts_with('<') {
            continue;
        }
        // Only index word-start SentencePiece tokens (prefixed with '▁') or single digits/squares
        // so common English subword fragments don't get over-boosted mid-word.
        let is_word_start = raw_tok.starts_with('\u{2581}');
        let stripped = raw_tok.trim_start_matches('\u{2581}').to_ascii_lowercase();
        if stripped.is_empty() {
            continue;
        }
        if is_word_start || (stripped.len() <= 2 && stripped.chars().all(|c| c.is_ascii_alphanumeric())) {
            map.entry(stripped).or_default().push(id);
        }
    }
    map
}

fn resolve_hotword_token_ids(
    lookup: &HashMap<String, Vec<usize>>,
    words: &[&str],
) -> HashSet<usize> {
    let mut set = HashSet::new();
    for &w in words {
        let norm = w.to_ascii_lowercase();
        if let Some(ids) = lookup.get(&norm) {
            for &id in ids {
                set.insert(id);
            }
        }
    }
    set
}

fn load_vocab(path: &Path) -> Result<(Vec<String>, usize), String> {
    let file = File::open(path).map_err(|e| format!("Failed opening vocab.txt: {}", e))?;
    let reader = BufReader::new(file);
    let mut id_to_token: Vec<String> = Vec::with_capacity(8200);
    let mut blank_id: Option<usize> = None;

    for line in reader.lines() {
        let line = line.map_err(|e| format!("Failed reading vocab.txt: {}", e))?;
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            continue;
        }
        if let Some((tok, id_str)) = trimmed.rsplit_once(' ') {
            if let Ok(id) = id_str.trim().parse::<usize>() {
                if id >= id_to_token.len() {
                    id_to_token.resize(id + 1, String::new());
                }
                if tok == "<blk>" || tok == "<blank>" {
                    blank_id = Some(id);
                }
                id_to_token[id] = tok.to_string();
            }
        }
    }

    let resolved_blank = blank_id.unwrap_or_else(|| id_to_token.len().saturating_sub(1));
    Ok((id_to_token, resolved_blank))
}

fn decode_sentencepiece_tokens(id_to_token: &[String], blank_id: usize, ids: &[usize]) -> String {
    let mut raw = String::new();
    for &id in ids {
        if id == blank_id {
            continue;
        }
        if let Some(tok) = id_to_token.get(id) {
            if tok.starts_with('<') && tok.ends_with('>') {
                continue;
            }
            raw.push_str(tok);
        }
    }
    raw.replace('\u{2581}', " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sentencepiece_tokens_join_into_clean_words() {
        let vocab = vec![
            "\u{2581}go".to_string(),
            "\u{2581}back".to_string(),
            "\u{2581}to".to_string(),
            "\u{2581}move".to_string(),
            "\u{2581}10".to_string(),
            "\u{2581}and".to_string(),
            "\u{2581}play".to_string(),
            "\u{2581}the".to_string(),
            "\u{2581}3".to_string(),
            "rd".to_string(),
            "\u{2581}line".to_string(),
            "<blk>".to_string(),
        ];
        let text = decode_sentencepiece_tokens(&vocab, 11, &[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
        assert_eq!(text, "go back to move 10 and play the 3rd line");
    }

    #[test]
    fn hotword_lookup_indexes_word_start_chess_tokens() {
        let vocab = vec![
            "\u{2581}knight".to_string(),
            "\u{2581}h".to_string(),
            "4".to_string(),
            "<blk>".to_string(),
        ];
        let lookup = build_token_lookup(&vocab, 3);
        assert_eq!(lookup.get("knight"), Some(&vec![0]));
        assert_eq!(lookup.get("h"), Some(&vec![1]));
        assert_eq!(lookup.get("4"), Some(&vec![2]));
    }
}
