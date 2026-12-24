import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../Icons';
import { BOARD_THEMES } from '../../utils/chessHelpers';
import {
  isTauriRuntime,
  pickDirectory,
  pickOpenDbFile,
  pickSaveDbFile,
  pickWeightsFile,
  pickWhisperBinary,
  pickWhisperModel,
} from '../../services/tauriBridge';
import { VOICE_MODEL_OPTIONS } from '../../services/voiceService';

const PRIORITY_UCI = [
  'Threads',
  'Hash',
  'Backend',
  'BackendOptions',
  'WeightsFile',
  'MinibatchSize',
  'NNCacheSize',
  'SyzygyPath',
  'UCI_ShowWDL',
];

function formatGb(mb) {
  if (!mb) return '0 GB';
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`;
}

export default function SettingsModal({
  isOpen,
  onClose,
  // Board settings
  boardTheme,
  setBoardTheme,
  showCoordinates,
  setShowCoordinates,
  oledDimming,
  setOledDimming,
  smoothAnimations,
  setSmoothAnimations,
  // General settings
  moveSounds,
  setMoveSounds,
  replaySpeedMs,
  setReplaySpeedMs,
  dbFilePath,
  onOpenDbPath,
  onCreateDbPath,
  // Engine settings
  hardwareProfile,
  unrestrictedHardware,
  safeLimits,
  onToggleUnrestrictedHardware,
  engineProfiles,
  activeProfileId,
  activeEngineStrengthSupport,
  onSelectEngineProfile,
  onRenameEngineProfile,
  onDuplicateEngineProfile,
  onRemoveEngineProfile,
  onOpenAddEngine,
  presetMode,
  presetSummary,
  onApplyPreset,
  multiPv,
  setMultiPv,
  infiniteMode,
  setInfiniteMode,
  searchDepth,
  setSearchDepth,
  uciOptions,
  appliedOptions,
  onApplyUciOption,
  onTriggerUciButton,
  // Voice settings
  voiceSettings,
  setVoiceSettings,
  voiceRuntimeStatus,
  onPreloadVoiceModel,
}) {
  const [tab, setTab] = useState('board');
  const [uciFilter, setUciFilter] = useState('');
  const [editingProfileId, setEditingProfileId] = useState('');
  const [profileDraft, setProfileDraft] = useState('');
  const profileInputRef = useRef(null);

  useEffect(() => {
    if (editingProfileId && profileInputRef.current) {
      profileInputRef.current.focus();
      profileInputRef.current.select();
    }
  }, [editingProfileId]);
  const [draftUci, setDraftUci] = useState({});

  const visibleUci = useMemo(() => {
    if (!uciOptions || uciOptions.length === 0) return [];
    const q = uciFilter.trim().toLowerCase();
    return uciOptions
      .filter((o) => {
        if (o.name.toLowerCase() === 'multipv') return false;
        if (q) return o.name.toLowerCase().includes(q);
        return PRIORITY_UCI.some((p) => p.toLowerCase() === o.name.toLowerCase());
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [uciOptions, uciFilter]);

  if (!isOpen) return null;

  const getOptVal = (opt) => {
    if (Object.prototype.hasOwnProperty.call(draftUci, opt.name)) return draftUci[opt.name];
    if (appliedOptions && Object.prototype.hasOwnProperty.call(appliedOptions, opt.name)) {
      return appliedOptions[opt.name];
    }
    return opt.default ?? '';
  };

  const commitOpt = async (name, value) => {
    setDraftUci((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
    await onApplyUciOption(name, String(value));
  };

  const browseOptPath = async (optName) => {
    try {
      const lower = optName.toLowerCase();
      const picked =
        lower.includes('syzygy') || (lower.includes('path') && !lower.includes('file'))
          ? await pickDirectory(optName)
          : await pickWeightsFile();
      if (picked) await commitOpt(optName, picked);
    } catch {
      /* ignore cancel */
    }
  };

  return (
    <div className="aris-modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="aris-settings-window" onClick={(e) => e.stopPropagation()}>
        {/* Left Settings Sidebar (160px) */}
        <nav className="aris-settings-sidebar" aria-label="Settings categories">
          <h2 className="aris-side-heading aris-settings-heading">Settings</h2>
          {[
            { id: 'general', icon: 'tune', label: 'General' },
            { id: 'board', icon: 'grid_on', label: 'Board' },
            { id: 'engines', icon: 'memory', label: 'Engines' },
            { id: 'voice', icon: 'mic', label: 'Voice' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              className={`aris-settings-tab ${tab === item.id ? 'active' : ''}`}
              aria-current={tab === item.id ? 'page' : undefined}
              onClick={() => setTab(item.id)}
            >
              <Icon name={item.icon} size={17} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        {/* Right Settings Pane */}
        <div className="aris-settings-pane">
          <div className="aris-settings-scroll">
            {tab === 'board' && (
              <div className="aris-settings-stack">
                <div className="aris-settings-block">
                  <span className="aris-side-heading">Board Theme</span>
                  <div className="aris-theme-grid">
                    {Object.values(BOARD_THEMES).map((theme) => {
                      const active = boardTheme === theme.id;
                      const light = oledDimming ? theme.lightDm : theme.light;
                      const dark = oledDimming ? theme.darkDm : theme.dark;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          aria-pressed={active}
                          className={`aris-theme-swatch ${active ? 'active' : ''}`}
                          onClick={() => setBoardTheme(theme.id)}
                        >
                          <div className="aris-swatch-preview">
                            <span style={{ backgroundColor: light }} />
                            <span style={{ backgroundColor: dark }} />
                          </div>
                          <span className="aris-swatch-name">{theme.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="aris-settings-row border-top">
                  <span className="aris-label-lg">Piece Set</span>
                  <div className="aris-select-pill">
                    <span>Modern Staunton</span>
                    <Icon name="unfold_more" size={15} />
                  </div>
                </div>

                <div className="aris-settings-toggles border-top">
                  <div className="aris-settings-row">
                    <span className="aris-label-lg">Show Coordinates</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showCoordinates}
                      className={`aris-switch ${showCoordinates ? 'on' : ''}`}
                      onClick={() => setShowCoordinates(!showCoordinates)}
                    >
                      <span className="aris-switch-knob" />
                    </button>
                  </div>

                  <div className="aris-settings-row">
                    <span className="aris-label-lg">OLED Dark Dimming</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={oledDimming}
                      className={`aris-switch ${oledDimming ? 'on' : ''}`}
                      onClick={() => setOledDimming(!oledDimming)}
                    >
                      <span className="aris-switch-knob" />
                    </button>
                  </div>

                  <div className="aris-settings-row">
                    <span className="aris-label-lg">Smooth Move Animations</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={smoothAnimations}
                      className={`aris-switch ${smoothAnimations ? 'on' : ''}`}
                      onClick={() => setSmoothAnimations(!smoothAnimations)}
                    >
                      <span className="aris-switch-knob" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {tab === 'general' && (
              <div className="aris-settings-stack">
                <div className="aris-settings-row">
                  <div>
                    <div className="aris-label-lg">Move Sounds</div>
                    <div className="aris-body-muted">
                      Subtle acoustic audio for moves, captures, castles &amp; checks
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={moveSounds}
                    className={`aris-switch ${moveSounds ? 'on' : ''}`}
                    onClick={() => setMoveSounds(!moveSounds)}
                  >
                    <span className="aris-switch-knob" />
                  </button>
                </div>

                <div className="aris-settings-row border-top">
                  <span className="aris-label-lg">Auto-Play Speed</span>
                  <div className="aris-seg-inline">
                    {[
                      { label: '0.5s', ms: 500 },
                      { label: '0.8s', ms: 800 },
                      { label: '1.2s', ms: 1200 },
                      { label: '2.0s', ms: 2000 },
                    ].map((s) => (
                      <button
                        key={s.ms}
                        type="button"
                        className={`aris-seg-item ${replaySpeedMs === s.ms ? 'active' : ''}`}
                        onClick={() => setReplaySpeedMs(s.ms)}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="aris-settings-block border-top">
                  <div className="aris-settings-row">
                    <div>
                      <div className="aris-label-lg">Game Library Database</div>
                      <div className="aris-body-muted aris-truncate" style={{ maxWidth: '240px' }}>
                        {dbFilePath || 'Local app storage'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        className="aris-btn-secondary compact"
                        onClick={async () => {
                          const p = await pickOpenDbFile().catch(() => null);
                          if (p) onOpenDbPath(p);
                        }}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        className="aris-btn-secondary compact"
                        onClick={async () => {
                          const p = await pickSaveDbFile().catch(() => null);
                          if (p) onCreateDbPath(p);
                        }}
                      >
                        Create
                      </button>
                    </div>
                  </div>
                </div>

                <div className="aris-settings-block border-top">
                  <span className="aris-side-heading">Shortcuts &amp; Drawing</span>
                  <div className="aris-shortcuts-grid">
                    {[
                      ['Space / P', 'Play / pause replay (Ctrl for engine)'],
                      ['1 – 5', 'Play candidate line #1–#5'],
                      ['V (Hold)', 'Voice-to-Move Push-to-Talk'],
                      ['T', 'Toggle opponent threat arrow'],
                      ['F', 'Flip board'],
                      ['← / →', 'Previous / next move'],
                      ['Ctrl+C / V', 'Copy FEN / paste FEN or PGN'],
                      ['Right-Drag', 'Draw arrow (Shift red · Alt blue · Ctrl yellow)'],
                    ].map(([key, desc]) => (
                      <div key={key} className="aris-shortcut-row">
                        <span className="aris-kbd-pill">{key}</span>
                        <span className="aris-body-muted">{desc}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'engines' && (
              <div className="aris-settings-stack">
                {hardwareProfile && (
                  <div className="aris-hw-banner">
                    <div className="aris-hw-line">
                      <strong>{hardwareProfile.cpuBrand}</strong>
                      <span>
                        {hardwareProfile.physicalCores}C/{hardwareProfile.logicalCores}T ·{' '}
                        {hardwareProfile.recommendedSimdTier.toUpperCase()} ·{' '}
                        {formatGb(hardwareProfile.totalRamMb)}
                      </span>
                    </div>
                    {hardwareProfile.gpus?.[0] && (
                      <div className="aris-hw-line muted">
                        <span>{hardwareProfile.gpus[0].name}</span>
                        <span>
                          {formatGb(hardwareProfile.gpus[0].vramMb)} ·{' '}
                          {hardwareProfile.gpus[0].recommendedLc0Backend}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div className="aris-settings-row">
                  <div>
                    <div className="aris-label-lg">Unlock Full Hardware</div>
                    <div className="aris-body-muted">
                      {unrestrictedHardware
                        ? 'Caution: engines may use up to 100% CPU, RAM & GPU'
                        : safeLimits
                        ? `Safe cap ON · max ${safeLimits.maxTotalThreads}T & ${safeLimits.maxTotalHashMb} MB Hash total (prevents freezes)`
                        : 'Safe cap ON · limits CPU, RAM & GPU so your PC cannot freeze'}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={unrestrictedHardware}
                    className={`aris-switch ${unrestrictedHardware ? 'on' : ''}`}
                    onClick={() => onToggleUnrestrictedHardware?.(!unrestrictedHardware)}
                  >
                    <span className="aris-switch-knob" />
                  </button>
                </div>

                <div className="aris-settings-row border-top">
                  <span className="aris-label-lg">Auto-Config Profile</span>
                  <div className="aris-seg-inline">
                    {[
                      { id: 'eco', label: 'Eco' },
                      { id: 'balanced', label: 'Balanced' },
                      { id: 'max', label: 'Max' },
                    ].map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`aris-seg-item ${presetMode === p.id ? 'active' : ''}`}
                        onClick={() => onApplyPreset(p.id)}
                        disabled={!activeProfileId}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
                {presetSummary && <div className="aris-body-muted">{presetSummary}</div>}

                <div className="aris-settings-row border-top">
                  <span className="aris-label-lg">Multi-PV Lines</span>
                  <div className="aris-stepper">
                    <button type="button" onClick={() => setMultiPv(Math.max(1, multiPv - 1))}>
                      −
                    </button>
                    <span>{multiPv}</span>
                    <button type="button" onClick={() => setMultiPv(Math.min(5, multiPv + 1))}>
                      +
                    </button>
                  </div>
                </div>

                <div className="aris-settings-row">
                  <span className="aris-label-lg">Infinite Analysis</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={infiniteMode}
                    className={`aris-switch ${infiniteMode ? 'on' : ''}`}
                    onClick={() => setInfiniteMode(!infiniteMode)}
                  >
                    <span className="aris-switch-knob" />
                  </button>
                </div>

                {!infiniteMode && (
                  <div className="aris-settings-row">
                    <span className="aris-label-lg">Target Depth</span>
                    <div className="aris-stepper">
                      <button
                        type="button"
                        onClick={() => setSearchDepth(Math.max(6, searchDepth - 1))}
                      >
                        −
                      </button>
                      <span>{searchDepth}</span>
                      <button
                        type="button"
                        onClick={() => setSearchDepth(Math.min(40, searchDepth + 1))}
                      >
                        +
                      </button>
                    </div>
                  </div>
                )}

                <div className="aris-settings-block border-top">
                  <div className="aris-settings-row">
                    <span className="aris-side-heading">Engine Profiles</span>
                    <button
                      type="button"
                      className="aris-btn-secondary compact"
                      onClick={onOpenAddEngine}
                    >
                      + New Profile
                    </button>
                  </div>
                  {engineProfiles.length === 0 ? (
                    <div className="aris-body-muted">No engine profiles yet</div>
                  ) : (
                    <div className="aris-installed-list">
                      {engineProfiles.map((p) => {
                        const isActive = p.id === activeProfileId;
                        const isEditing = editingProfileId === p.id;
                        const cap =
                          isActive && activeEngineStrengthSupport
                            ? activeEngineStrengthSupport
                            : p.strengthSupport || null;
                        const presetLabel =
                          (p.presetMode || 'balanced').charAt(0).toUpperCase() +
                          (p.presetMode || 'balanced').slice(1);
                        return (
                          <div
                            key={p.id}
                            className={`aris-installed-row ${isActive ? 'is-active' : ''}`}
                          >
                            {isEditing ? (
                              <input
                                ref={profileInputRef}
                                type="text"
                                className="aris-recent-rename-input"
                                value={profileDraft}
                                maxLength={60}
                                autoComplete="off"
                                autoCorrect="off"
                                autoCapitalize="off"
                                spellCheck={false}
                                aria-label="Rename engine profile"
                                onChange={(e) => setProfileDraft(e.target.value)}
                                onBlur={() => {
                                  const cleaned = profileDraft.trim();
                                  setEditingProfileId('');
                                  if (cleaned) onRenameEngineProfile?.(p.id, cleaned);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const cleaned = profileDraft.trim();
                                    setEditingProfileId('');
                                    if (cleaned) onRenameEngineProfile?.(p.id, cleaned);
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setEditingProfileId('');
                                  }
                                }}
                              />
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="aris-installed-left aris-installed-select"
                                  onClick={() => onSelectEngineProfile?.(p.id)}
                                  onDoubleClick={() => {
                                    setEditingProfileId(p.id);
                                    setProfileDraft(p.name || '');
                                  }}
                                  title={`${p.name}\n${p.path}`}
                                >
                                  <span className="aris-truncate">{p.name}</span>
                                  <span className="aris-cap-pill neutral">{presetLabel}</span>
                                  {p.limitStrength && p.targetElo && (
                                    <span className="aris-cap-pill skill" title="Profile Elo Cap">
                                      {p.targetElo} Elo
                                    </span>
                                  )}
                                  {cap && (
                                    <span
                                      className={`aris-cap-pill ${
                                        cap.mode === 'uci_elo'
                                          ? 'supported'
                                          : cap.mode === 'skill_level'
                                          ? 'skill'
                                          : 'unsupported'
                                      }`}
                                      title={cap.detailText}
                                    >
                                      {cap.shortLabel}
                                    </span>
                                  )}
                                </button>
                                <div className="aris-profile-actions">
                                  <button
                                    type="button"
                                    className="aris-side-mini-btn"
                                    onClick={() => {
                                      setEditingProfileId(p.id);
                                      setProfileDraft(p.name || '');
                                    }}
                                    title="Rename profile"
                                  >
                                    <Icon name="edit" size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    className="aris-side-mini-btn"
                                    onClick={() => onDuplicateEngineProfile?.(p.id)}
                                    title="Duplicate profile"
                                  >
                                    <Icon name="content_copy" size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    className="aris-side-mini-btn"
                                    onClick={() => onRemoveEngineProfile(p.id)}
                                    title="Remove profile"
                                  >
                                    <Icon name="trash" size={14} />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {uciOptions && uciOptions.length > 0 && (
                  <div className="aris-settings-block border-top">
                    <div className="aris-settings-row">
                      <span className="aris-side-heading">UCI Options ({uciOptions.length})</span>
                      <input
                        className="aris-mini-search"
                        placeholder="Filter all options…"
                        value={uciFilter}
                        onChange={(e) => setUciFilter(e.target.value)}
                      />
                    </div>
                    <div className="aris-uci-grid">
                      {visibleUci.map((opt) => {
                        const val = getOptVal(opt);
                        const isPath =
                          opt.optionType === 'string' &&
                          /(path|file|weights)/i.test(opt.name);
                        return (
                          <div key={opt.name} className="aris-uci-row">
                            <span className="aris-uci-label" title={opt.name}>
                              {opt.name}
                            </span>
                            {opt.optionType === 'check' && (
                              <button
                                type="button"
                                role="switch"
                                aria-checked={val === 'true'}
                                className={`aris-switch small ${val === 'true' ? 'on' : ''}`}
                                onClick={() =>
                                  commitOpt(opt.name, val === 'true' ? 'false' : 'true')
                                }
                              >
                                <span className="aris-switch-knob" />
                              </button>
                            )}
                            {opt.optionType === 'combo' && (
                              <select
                                className="aris-input-sm"
                                value={val}
                                onChange={(e) => commitOpt(opt.name, e.target.value)}
                              >
                                {opt.vars.map((v) => (
                                  <option key={v} value={v}>
                                    {v}
                                  </option>
                                ))}
                              </select>
                            )}
                            {opt.optionType === 'spin' && (
                              <input
                                type="number"
                                className="aris-input-sm num"
                                min={opt.min ?? undefined}
                                max={opt.max ?? undefined}
                                value={val}
                                onChange={(e) =>
                                  setDraftUci((prev) => ({ ...prev, [opt.name]: e.target.value }))
                                }
                                onBlur={(e) => {
                                  if (e.target.value !== '') commitOpt(opt.name, e.target.value);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && e.currentTarget.value !== '') {
                                    commitOpt(opt.name, e.currentTarget.value);
                                  }
                                }}
                              />
                            )}
                            {opt.optionType === 'string' && (
                              <div className="aris-path-input-row">
                                <input
                                  type="text"
                                  className="aris-input-sm"
                                  value={val}
                                  onChange={(e) =>
                                    setDraftUci((prev) => ({
                                      ...prev,
                                      [opt.name]: e.target.value,
                                    }))
                                  }
                                  onBlur={(e) => commitOpt(opt.name, e.target.value)}
                                />
                                {isPath && (
                                  <button
                                    type="button"
                                    className="aris-btn-secondary compact"
                                    onClick={() => browseOptPath(opt.name)}
                                  >
                                    …
                                  </button>
                                )}
                              </div>
                            )}
                            {opt.optionType === 'button' && (
                              <button
                                type="button"
                                className="aris-btn-secondary compact"
                                onClick={() => onTriggerUciButton(opt.name)}
                              >
                                Run
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'voice' && voiceSettings && (
              <div className="aris-settings-stack">
                <div className="aris-settings-block">
                  <span className="aris-side-heading">100% Offline Speech Engine</span>
                  <div className="aris-seg-inline" style={{ width: '100%' }}>
                    {[
                      { id: 'parakeet', label: 'Parakeet TDT (Fastest)', desktopOnly: true },
                      { id: 'native', label: 'whisper.cpp', desktopOnly: true },
                      { id: 'builtin', label: 'Browser Whisper', desktopOnly: false },
                    ].map((opt) => {
                      const disabled = opt.desktopOnly && !isTauriRuntime();
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={disabled}
                          style={{ flex: 1 }}
                          className={`aris-seg-item ${voiceSettings.backend === opt.id ? 'active' : ''}`}
                          onClick={() =>
                            setVoiceSettings((prev) => ({
                              ...prev,
                              backend: opt.id,
                              userChoseBrowserWhisper: opt.id === 'builtin',
                            }))
                          }
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="aris-body-muted">
                    {voiceSettings.backend === 'parakeet'
                      ? 'NVIDIA Parakeet TDT 0.6B v3 (INT8) runs natively in Rust via ONNX Runtime — ~60–180ms per command with SOTA English accuracy and zero 30s Whisper padding.'
                      : voiceSettings.backend === 'native'
                        ? 'Connect your own local whisper-server.exe + GGML .bin model managed natively by Aris.'
                        : 'Fallback WebGPU/WASM Whisper running inside the WebView (slower than Native Parakeet).'}
                  </div>
                </div>

                {voiceSettings.backend === 'parakeet' && (
                  <div className="aris-settings-block border-top">
                    <div className="aris-hw-banner">
                      <div className="aris-hw-line">
                        <strong>NVIDIA Parakeet TDT 0.6B v3 (INT8)</strong>
                        <span>~660 MB · One-time local cache</span>
                      </div>
                      <div className="aris-hw-line muted">
                        <span>Native multi-threaded Rust ONNX Runtime (20–30× real-time on CPU)</span>
                      </div>
                    </div>
                  </div>
                )}

                {voiceSettings.backend === 'builtin' && (
                  <>
                    <div className="aris-settings-block border-top">
                      <span className="aris-side-heading">Browser Whisper Model</span>
                      <div className="aris-voice-model-list">
                        {VOICE_MODEL_OPTIONS.map((m) => {
                          const selected = voiceSettings.modelKey === m.id;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              className={`aris-voice-model-card ${selected ? 'active' : ''}`}
                              onClick={() =>
                                setVoiceSettings((prev) => ({ ...prev, modelKey: m.id }))
                              }
                            >
                              <div className="aris-voice-model-top">
                                <span className="aris-label-lg">{m.label}</span>
                                <span className="aris-mono-muted">{m.sizeLabel}</span>
                              </div>
                              <div className="aris-body-muted">{m.description}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="aris-settings-row border-top">
                      <div>
                        <div className="aris-label-lg">WebGPU Acceleration</div>
                        <div className="aris-body-muted">
                          Uses your GPU when available; falls back automatically to CPU WASM
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={voiceSettings.preferWebGpu}
                        className={`aris-switch ${voiceSettings.preferWebGpu ? 'on' : ''}`}
                        onClick={() =>
                          setVoiceSettings((prev) => ({
                            ...prev,
                            preferWebGpu: !prev.preferWebGpu,
                          }))
                        }
                      >
                        <span className="aris-switch-knob" />
                      </button>
                    </div>
                  </>
                )}

                {voiceSettings.backend === 'native' && (
                  <div className="aris-settings-block border-top">
                    <div className="aris-settings-row">
                      <div>
                        <div className="aris-label-lg">whisper-server Executable</div>
                        <div className="aris-body-muted aris-truncate" style={{ maxWidth: '250px' }}>
                          {voiceSettings.nativeBinaryPath || 'Not selected (whisper-server.exe)'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="aris-btn-secondary compact"
                        disabled={!isTauriRuntime()}
                        onClick={async () => {
                          const p = await pickWhisperBinary().catch(() => null);
                          if (p) {
                            setVoiceSettings((prev) => ({ ...prev, nativeBinaryPath: p }));
                          }
                        }}
                      >
                        Browse
                      </button>
                    </div>

                    <div className="aris-settings-row" style={{ marginTop: '8px' }}>
                      <div>
                        <div className="aris-label-lg">GGML Whisper Model (.bin)</div>
                        <div className="aris-body-muted aris-truncate" style={{ maxWidth: '250px' }}>
                          {voiceSettings.nativeModelPath || 'Not selected (e.g. ggml-large-v3-turbo-q5_0.bin)'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="aris-btn-secondary compact"
                        disabled={!isTauriRuntime()}
                        onClick={async () => {
                          const p = await pickWhisperModel().catch(() => null);
                          if (p) {
                            setVoiceSettings((prev) => ({ ...prev, nativeModelPath: p }));
                          }
                        }}
                      >
                        Browse
                      </button>
                    </div>
                  </div>
                )}

                <div className="aris-settings-row border-top">
                  <div>
                    <div className="aris-label-lg">Model Status</div>
                    <div className="aris-body-muted">
                      {voiceRuntimeStatus?.loading
                        ? `${voiceRuntimeStatus.statusText || 'Loading…'}${
                            voiceRuntimeStatus.loadProgress
                              ? ` (${voiceRuntimeStatus.loadProgress}%)`
                              : ''
                          }`
                        : voiceRuntimeStatus?.ready
                          ? `Ready · ${voiceRuntimeStatus.readyLabel || voiceSettings.backend} (${(
                              voiceRuntimeStatus.device || 'native'
                            ).toUpperCase()})`
                          : 'Downloads & caches locally on first use'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="aris-btn-secondary compact"
                    disabled={Boolean(voiceRuntimeStatus?.loading)}
                    onClick={onPreloadVoiceModel}
                  >
                    {voiceRuntimeStatus?.loading
                      ? 'Loading…'
                      : voiceRuntimeStatus?.ready
                        ? 'Reload'
                        : 'Download & Load'}
                  </button>
                </div>

                <div className="aris-settings-row border-top">
                  <div>
                    <div className="aris-label-lg">Hands-Free Pause Window</div>
                    <div className="aris-body-muted">
                      Silence before auto-executing (Hold V Push-to-Talk executes instantly on release)
                    </div>
                  </div>
                  <div className="aris-seg-inline">
                    {[
                      { label: '0.35s', ms: 350 },
                      { label: '0.48s', ms: 480 },
                      { label: '0.80s', ms: 800 },
                    ].map((s) => (
                      <button
                        key={s.ms}
                        type="button"
                        className={`aris-seg-item ${
                          voiceSettings.silenceHangoverMs === s.ms ? 'active' : ''
                        }`}
                        onClick={() =>
                          setVoiceSettings((prev) => ({ ...prev, silenceHangoverMs: s.ms }))
                        }
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="aris-settings-block border-top">
                  <span className="aris-side-heading">Example Complex Commands</span>
                  <div className="aris-shortcuts-grid">
                    {[
                      ['Move chain', '“e4 e5 knight f3 knight c6 bishop b5”'],
                      ['Jump + Line', '“go back to move number 10 and play the 3rd line”'],
                      ['Deep PV', '“play the 2nd line 4 moves deep”'],
                      ['Branching', '“go back 3 moves and play bishop c4”'],
                      ['Controls', '“flip board”, “show threat”, “pause engine”, “undo that”'],
                      ['Push-to-Talk', 'Hold V while speaking, release to execute immediately'],
                    ].map(([k, desc]) => (
                      <div key={k} className="aris-shortcut-row">
                        <span className="aris-kbd-pill">{k}</span>
                        <span className="aris-body-muted">{desc}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <footer className="aris-settings-footer">
            <button type="button" className="aris-btn-primary" onClick={onClose}>
              Done
            </button>
          </footer>
        </div>
      </div>
    </div>
  );
}
