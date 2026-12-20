import React, { useMemo, useState } from 'react';
import { Icon } from '../Icons';
import { mapEloToSkillLevel } from '../../utils/chessHelpers';
import { pickEngineExecutable } from '../../services/tauriBridge';

const PROFILE_PRESETS = [
  { id: 'eco', label: 'Eco' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'max', label: 'Max' },
  { id: 'custom', label: 'Custom' },
];

export default function AddEngineModal({
  isOpen,
  onClose,
  hardwareProfile,
  safeLimits = null,
  engineProfiles = [],
  editingProfile = null,
  onAddEngine,
  onSaveProfile,
}) {
  const safeCapOn = safeLimits ? safeLimits.enabled !== false : true;
  const hwThreads = hardwareProfile?.logicalCores || 16;
  const physicalCores = hardwareProfile?.physicalCores || Math.max(1, Math.floor(hwThreads / 2));
  const hwMaxHash = Math.min(
    4096,
    Math.max(512, Math.floor((hardwareProfile?.totalRamMb || 8192) / 4))
  );
  const maxThreads = safeCapOn
    ? Math.max(1, safeLimits?.maxTotalThreads || Math.max(1, Math.floor(physicalCores * 0.6)))
    : hwThreads;
  const maxHash = safeCapOn
    ? Math.max(128, safeLimits?.maxTotalHashMb || Math.min(2048, hwMaxHash))
    : hwMaxHash;

  const initialThreads = (() => {
    const t = parseInt(editingProfile?.customOptions?.Threads || '', 10);
    if (!Number.isNaN(t) && t >= 1) return Math.min(maxThreads, t);
    if (editingProfile?.presetMode === 'eco') return Math.min(maxThreads, Math.max(1, Math.floor(physicalCores * 0.25)));
    if (editingProfile?.presetMode === 'max') return maxThreads;
    return Math.min(maxThreads, Math.max(1, Math.ceil(physicalCores * 0.5)));
  })();

  const initialHash = (() => {
    const h = parseInt(editingProfile?.customOptions?.Hash || '', 10);
    if (!Number.isNaN(h) && h >= 16) return Math.min(maxHash, h);
    if (editingProfile?.presetMode === 'eco') return Math.min(256, maxHash);
    if (editingProfile?.presetMode === 'max') return maxHash;
    return Math.min(1024, maxHash);
  })();

  const [profileName, setProfileName] = useState(editingProfile?.name || '');
  const [selectedPath, setSelectedPath] = useState(editingProfile?.path || '');
  const [presetMode, setPresetMode] = useState(editingProfile?.presetMode || 'balanced');
  const [threads, setThreads] = useState(initialThreads);
  const [hashMb, setHashMb] = useState(initialHash);
  const [limitStrength, setLimitStrength] = useState(Boolean(editingProfile?.limitStrength));
  const [targetElo, setTargetElo] = useState(editingProfile?.targetElo || 1800);

  // Deduplicated list of already-known binaries so users can spin up extra profiles in 1 click
  const existingBinaries = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const p of engineProfiles) {
      if (!p?.path || seen.has(p.path)) continue;
      seen.add(p.path);
      out.push({ path: p.path, label: p.path.split(/[\\/]/).pop() || p.name });
    }
    return out;
  }, [engineProfiles]);

  // Detect Elo cap capability from editingProfile or any existing profile using the same binary
  const binaryStrengthSupport = useMemo(() => {
    if (editingProfile && editingProfile.path === selectedPath && editingProfile.strengthSupport) {
      return editingProfile.strengthSupport;
    }
    const matching = engineProfiles.find((p) => p.path === selectedPath && p.strengthSupport);
    return matching?.strengthSupport || null;
  }, [editingProfile, engineProfiles, selectedPath]);

  if (!isOpen) return null;

  const eloMin = binaryStrengthSupport?.mode === 'uci_elo' ? binaryStrengthSupport.min : 800;
  const eloMax = binaryStrengthSupport?.mode === 'uci_elo' ? binaryStrengthSupport.max : 3200;
  const effectiveElo = Math.max(eloMin, Math.min(eloMax, targetElo));
  const eloPct = Math.round(((effectiveElo - eloMin) / Math.max(1, eloMax - eloMin)) * 100);
  const mappedSkillLevel =
    binaryStrengthSupport?.mode === 'skill_level'
      ? mapEloToSkillLevel(effectiveElo, binaryStrengthSupport.min, binaryStrengthSupport.max)
      : null;
  const capUnsupported = binaryStrengthSupport?.mode === 'none';

  const handleBrowse = async () => {
    try {
      const picked = await pickEngineExecutable();
      if (picked) setSelectedPath(picked);
    } catch (e) {
      alert('Failed to pick engine binary: ' + (e?.message || e));
    }
  };

  const applyPresetDefaults = (nextPreset) => {
    setPresetMode(nextPreset);
    if (nextPreset === 'eco') {
      setThreads(Math.min(maxThreads, Math.max(1, Math.floor(physicalCores * 0.25))));
      setHashMb(Math.min(256, maxHash));
    } else if (nextPreset === 'balanced') {
      setThreads(Math.min(maxThreads, Math.max(1, Math.ceil(physicalCores * 0.5))));
      setHashMb(Math.min(1024, maxHash));
    } else if (nextPreset === 'max') {
      setThreads(maxThreads);
      setHashMb(maxHash);
    }
  };

  const handleClose = () => {
    setProfileName('');
    setSelectedPath('');
    onClose();
  };

  const handleSubmit = () => {
    if (!selectedPath) {
      handleBrowse();
      return;
    }
    const payload = {
      name: profileName.trim(),
      path: selectedPath,
      presetMode,
      threads,
      hashMb,
      limitStrength: capUnsupported ? false : limitStrength,
      targetElo: effectiveElo,
    };
    if (editingProfile && onSaveProfile) {
      onSaveProfile(editingProfile.id, payload);
    } else {
      onAddEngine(payload);
    }
    setProfileName('');
    setSelectedPath('');
    onClose();
  };

  const threadsPct = Math.round(((threads - 1) / Math.max(1, maxThreads - 1)) * 100);
  const hashPct = Math.round(((hashMb - 16) / Math.max(1, maxHash - 16)) * 100);

  return (
    <div className="aris-modal-backdrop" role="dialog" aria-modal="true" onClick={handleClose}>
      <div className="aris-sheet w-440" onClick={(e) => e.stopPropagation()}>
        <header className="aris-sheet-header">
          <h2 className="aris-sheet-title">
            {editingProfile ? 'Edit Engine Profile' : 'New Engine Profile'}
          </h2>
          <button
            type="button"
            className="aris-sheet-close"
            onClick={handleClose}
            aria-label="Close modal"
          >
            <Icon name="close" size={16} />
          </button>
        </header>

        {/* Profile Name */}
        <div className="aris-field-col">
          <label htmlFor="aris-profile-name" className="aris-side-heading">
            Profile Name
          </label>
          <input
            id="aris-profile-name"
            type="text"
            className="aris-text-input"
            maxLength={60}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={profileName}
            onChange={(e) => setProfileName(e.target.value)}
          />
        </div>

        {/* Browse UCI Binary Drop Zone */}
        <button type="button" className="aris-drop-zone" onClick={handleBrowse}>
          <div className="aris-drop-icon">
            <Icon name="terminal" size={20} />
          </div>
          <p className="aris-drop-title">
            {selectedPath ? (
              <span className="aris-mono-val">{selectedPath.split(/[\\/]/).pop()}</span>
            ) : (
              <>
                Select UCI binary or <span className="aris-link-blue">Browse…</span>
              </>
            )}
          </p>
          <p className="aris-drop-sub">
            Reuse any installed binary or pick a new UCI executable
          </p>
        </button>

        {/* Existing Binaries Quick Reuse */}
        {existingBinaries.length > 0 && (
          <div className="aris-field-col">
            <span className="aris-side-heading">Installed Binaries</span>
            <div className="aris-chip-row">
              {existingBinaries.map((bin) => (
                <button
                  key={bin.path}
                  type="button"
                  aria-pressed={selectedPath === bin.path}
                  className={`aris-preset-chip ${selectedPath === bin.path ? 'active' : ''}`}
                  onClick={() => setSelectedPath(bin.path)}
                  title={bin.path}
                >
                  {bin.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Hardware Profile Preset */}
        <div className="aris-field-col">
          <span className="aris-side-heading">Performance Profile</span>
          <div className="aris-time-grid">
            {PROFILE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={presetMode === p.id}
                className={`aris-time-pill ${presetMode === p.id ? 'active' : ''}`}
                onClick={() => applyPresetDefaults(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Resource Sliders */}
        <div className="aris-sliders-group">
          <div className="aris-field-col">
            <div className="aris-settings-row">
              <label htmlFor="aris-threads-range" className="aris-label-lg">
                CPU Threads
              </label>
              <span className="aris-mono-muted">
                {threads} / {maxThreads}
                {safeCapOn ? ' (safe cap)' : ''}
              </span>
            </div>
            <input
              id="aris-threads-range"
              type="range"
              className="aris-range"
              min={1}
              max={maxThreads}
              value={threads}
              style={{ '--fill': `${threadsPct}%` }}
              onChange={(e) => {
                setThreads(parseInt(e.target.value, 10));
                setPresetMode('custom');
              }}
            />
          </div>

          <div className="aris-field-col">
            <div className="aris-settings-row">
              <label htmlFor="aris-hash-range" className="aris-label-lg">
                Hash Memory
              </label>
              <span className="aris-mono-muted">{hashMb} MB</span>
            </div>
            <input
              id="aris-hash-range"
              type="range"
              className="aris-range"
              min={16}
              max={maxHash}
              step={16}
              value={hashMb}
              style={{ '--fill': `${hashPct}%` }}
              onChange={(e) => {
                setHashMb(parseInt(e.target.value, 10));
                setPresetMode('custom');
              }}
            />
          </div>

          {/* Elo Cap / Strength Limit */}
          <div className="aris-field-col">
            <div className="aris-settings-row">
              <span className="aris-label-lg">Elo Cap</span>
              <button
                type="button"
                role="switch"
                aria-checked={!capUnsupported && limitStrength}
                disabled={capUnsupported}
                className={`aris-switch ${!capUnsupported && limitStrength ? 'on' : ''}`}
                onClick={() => setLimitStrength((v) => !v)}
              >
                <span className="aris-switch-knob" />
              </button>
            </div>

            {!capUnsupported && limitStrength && (
              <>
                <div className="aris-settings-row">
                  <label htmlFor="aris-profile-elo-range" className="aris-body-muted">
                    Target Strength
                  </label>
                  <span className="aris-mono-val">
                    {mappedSkillLevel !== null
                      ? `${effectiveElo} Elo · Lv ${mappedSkillLevel}`
                      : `${effectiveElo} Elo`}
                  </span>
                </div>
                <input
                  id="aris-profile-elo-range"
                  type="range"
                  className="aris-range"
                  min={eloMin}
                  max={eloMax}
                  step={eloMax - eloMin > 400 ? 50 : 10}
                  value={effectiveElo}
                  style={{ '--fill': `${eloPct}%` }}
                  onChange={(e) => setTargetElo(parseInt(e.target.value, 10))}
                />
              </>
            )}

            {selectedPath && (
              <div
                className={`aris-cap-banner ${
                  !binaryStrengthSupport
                    ? 'unknown'
                    : binaryStrengthSupport.mode === 'uci_elo'
                    ? 'supported'
                    : binaryStrengthSupport.mode === 'skill_level'
                    ? 'skill'
                    : 'unsupported'
                }`}
              >
                <Icon
                  name={binaryStrengthSupport?.supported ? 'check_circle' : 'tune'}
                  size={13}
                />
                <span>
                  {binaryStrengthSupport
                    ? binaryStrengthSupport.detailText
                    : 'Elo cap support will be detected when loaded'}
                </span>
              </div>
            )}
          </div>
        </div>

        <footer className="aris-sheet-footer">
          <button type="button" className="aris-btn-ghost-muted" onClick={handleClose}>
            Cancel
          </button>
          <button type="button" className="aris-btn-primary" onClick={handleSubmit}>
            {!selectedPath
              ? 'Browse Binary…'
              : editingProfile
              ? 'Save Profile'
              : 'Create Profile'}
          </button>
        </footer>
      </div>
    </div>
  );
}
