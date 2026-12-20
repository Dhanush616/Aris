import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';

export function isTauriRuntime() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function getHardwareProfile() {
  if (!isTauriRuntime()) return null;
  return invoke('get_hardware_profile');
}

export async function getSafeLimits() {
  if (!isTauriRuntime()) return null;
  return invoke('get_safe_limits');
}

export async function setSafeResourceCap(enabled) {
  if (!isTauriRuntime()) return null;
  return invoke('set_safe_resource_cap', { enabled });
}

export async function loadEngine(path, lowPriority = true, slotId = null) {
  return invoke('load_engine', { path, lowPriority, slotId });
}

export async function unloadEngine(slotId = null) {
  if (!isTauriRuntime()) return;
  return invoke('unload_engine', { slotId });
}

export async function getEngineMetadata(slotId = null) {
  if (!isTauriRuntime()) return null;
  return invoke('get_engine_metadata', { slotId });
}

export async function applyPreset(mode, slotId = null, cpuPeers = null, gpuPeers = null) {
  return invoke('apply_preset', { mode, slotId, cpuPeers, gpuPeers });
}

export async function setEngineOptions(options, lowPriority = null, slotId = null) {
  return invoke('set_engine_options', { options, lowPriority, slotId });
}

export async function engineNewGame(slotId = null) {
  if (!isTauriRuntime()) return;
  return invoke('engine_new_game', { slotId });
}

export async function startAnalysis({
  fen,
  rootFen = null,
  uciMoves = [],
  depth = 24,
  multipv = 3,
  infinite = true,
  movetimeMs = null,
  slotId = null,
}) {
  return invoke('start_analysis', {
    fen,
    rootFen,
    uciMoves,
    depth,
    multipv,
    infinite,
    movetimeMs,
    slotId,
  });
}

export async function stopAnalysis(slotId = null) {
  if (!isTauriRuntime()) return;
  return invoke('stop_analysis', { slotId });
}

export async function setTelemetryEnabled(enabled) {
  if (!isTauriRuntime()) return false;
  return invoke('set_telemetry_enabled', { enabled });
}

export async function onEngineAnalysis(handler) {
  if (!isTauriRuntime()) return () => {};
  return listen('engine://analysis', (event) => handler(event.payload));
}

export async function onSystemTelemetry(handler) {
  if (!isTauriRuntime()) return () => {};
  return listen('system://telemetry', (event) => handler(event.payload));
}

export async function pickEngineExecutable() {
  const selected = await open({
    title: 'Select UCI Chess Engine Executable',
    multiple: false,
    directory: false,
    filters: [
      { name: 'Engine Executables', extensions: ['exe', 'bin', 'app'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickPgnOrFenFile() {
  const selected = await open({
    title: 'Open PGN or FEN File',
    multiple: false,
    directory: false,
    filters: [
      { name: 'Chess Files', extensions: ['pgn', 'fen', 'txt'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickWeightsFile() {
  const selected = await open({
    title: 'Select Neural Network Weights File',
    multiple: false,
    directory: false,
    filters: [
      { name: 'Neural Weights', extensions: ['gz', 'pb', 'onnx', 'nnue', 'bin'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickPolyglotBookFile() {
  const selected = await open({
    title: 'Select Polyglot Opening Book (.bin)',
    multiple: false,
    directory: false,
    filters: [
      { name: 'Polyglot Book', extensions: ['bin'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function probePolyglotBook(path, fen) {
  if (!isTauriRuntime() || !path || !fen) return [];
  return invoke('probe_polyglot_book', { path, fen });
}

export async function pickDirectory(title = 'Select Folder') {
  const selected = await open({
    title,
    multiple: false,
    directory: true,
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickOpenDbFile() {
  const selected = await open({
    title: 'Open Game Library JSON',
    multiple: false,
    directory: false,
    filters: [{ name: 'JSON Files', extensions: ['json'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSaveDbFile() {
  const selected = await save({
    title: 'Create Game Library JSON',
    defaultPath: 'aris_library.json',
    filters: [{ name: 'JSON Files', extensions: ['json'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function readDbFile(path) {
  return invoke('read_db_file', { path });
}

export async function writeDbFile(path, content) {
  return invoke('write_db_file', { path, content });
}

export async function fileExists(path) {
  if (!isTauriRuntime()) return false;
  return invoke('file_exists', { path });
}
