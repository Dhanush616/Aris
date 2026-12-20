import React, { useState } from 'react';
import { Icon } from '../Icons';
import { MiniPreviewBoard } from '../Board/ChessCanvas';
import { mapEloToSkillLevel } from '../../utils/chessHelpers';

const TIME_CONTROLS = [
  { id: 'unlimited', label: 'Unlimited', baseSec: 0, incSec: 0 },
  { id: '5+0', label: '5+0', baseSec: 300, incSec: 0 },
  { id: '10+0', label: '10+0', baseSec: 600, incSec: 0 },
  { id: '15+10', label: '15+10', baseSec: 900, incSec: 10 },
];

export default function NewGameModal({
  isOpen,
  onClose,
  engineProfiles,
  activeProfileId,
  activeEngineStrengthSupport,
  initialFen = null,
  boardColors,
  onStartNewGame,
}) {
  const isCustomStart = Boolean(initialFen);
  const initialTurn = initialFen?.split(' ')[1] === 'b' ? 'black' : 'white';
  const initialMoveNum = initialFen?.split(' ')[5] || '1';

  const [boardName, setBoardName] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState(activeProfileId || '');
  const [eloOverride, setEloOverride] = useState(null);
  const [playAs, setPlayAs] = useState(isCustomStart ? initialTurn : 'white'); // 'white' | 'random' | 'black'
  const [timeControlId, setTimeControlId] = useState(isCustomStart ? 'unlimited' : '10+0');

  if (!isOpen) return null;

  const currentProfileId = selectedProfileId || activeProfileId || engineProfiles[0]?.id || '';
  const selectedProfile = engineProfiles.find((p) => p.id === currentProfileId);
  const strengthSupport =
    currentProfileId && currentProfileId === activeProfileId && activeEngineStrengthSupport
      ? activeEngineStrengthSupport
      : selectedProfile?.strengthSupport || null;

  const sliderMin = strengthSupport?.mode === 'uci_elo' ? strengthSupport.min : 800;
  const sliderMax = strengthSupport?.mode === 'uci_elo' ? strengthSupport.max : 3200;
  const baseElo = selectedProfile?.limitStrength && selectedProfile?.targetElo
    ? selectedProfile.targetElo
    : 1800;
  const strengthElo = eloOverride ?? baseElo;
  const effectiveElo = Math.max(sliderMin, Math.min(sliderMax, strengthElo));
  const eloSpan = Math.max(1, sliderMax - sliderMin);
  const eloPct = Math.round(((effectiveElo - sliderMin) / eloSpan) * 100);
  const mappedSkillLevel =
    strengthSupport?.mode === 'skill_level'
      ? mapEloToSkillLevel(effectiveElo, strengthSupport.min, strengthSupport.max)
      : null;

  const handleClose = () => {
    setBoardName('');
    setEloOverride(null);
    onClose();
  };

  const handleStart = () => {
    const tc = TIME_CONTROLS.find((t) => t.id === timeControlId) || TIME_CONTROLS[2];
    const resolvedSide =
      playAs === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : playAs;

    onStartNewGame({
      mode: 'game',
      name: boardName.trim(),
      profileId: currentProfileId,
      strengthElo: effectiveElo,
      playerSide: resolvedSide,
      timeControl: tc,
      startFen: initialFen || null,
    });
    setBoardName('');
    setEloOverride(null);
    onClose();
  };

  return (
    <div className="aris-modal-backdrop" role="dialog" aria-modal="true" onClick={handleClose}>
      <div className="aris-sheet w-420" onClick={(e) => e.stopPropagation()}>
        <header className="aris-sheet-header">
          <h2 className="aris-sheet-title">{isCustomStart ? 'Play From Position' : 'New Game'}</h2>
          <button
            type="button"
            className="aris-sheet-close"
            onClick={handleClose}
            aria-label="Close modal"
          >
            <Icon name="close" size={16} />
          </button>
        </header>

        {isCustomStart && boardColors && (
          <div className="aris-play-from-preview">
            <div className="aris-play-from-thumb">
              <MiniPreviewBoard fen={initialFen} boardColors={boardColors} />
            </div>
            <div className="aris-play-from-meta">
              <span className="aris-play-from-turn">
                {initialTurn === 'white' ? 'White to move' : 'Black to move'} · Move {initialMoveNum}
              </span>
              <span className="aris-body-muted">
                {playAs === 'random'
                  ? 'Random side — engine moves first if needed'
                  : playAs === initialTurn
                  ? 'Your move first from this position'
                  : 'Engine plays the first move from here'}
              </span>
            </div>
          </div>
        )}

        {/* Optional Name Field */}
        <div className="aris-field-col">
          <label htmlFor="aris-new-board-name" className="aris-side-heading">
            Name
          </label>
          <input
            id="aris-new-board-name"
            type="text"
            className="aris-text-input"
            maxLength={80}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={boardName}
            onChange={(e) => setBoardName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleStart();
              }
            }}
          />
        </div>

        {/* Opponent Picker */}
            <div className="aris-opponent-row">
              <span className="aris-body-muted">Opponent</span>
              {engineProfiles.length > 0 ? (
                <select
                  className="aris-opponent-select"
                  value={currentProfileId}
                  onChange={(e) => {
                    setSelectedProfileId(e.target.value);
                    setEloOverride(null);
                  }}
                >
                  {engineProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="aris-mono-muted">No engine loaded</span>
              )}
            </div>

            {/* Strength Slider + Engine Elo Cap Indicator */}
            <div className="aris-field-col">
              <div className="aris-settings-row">
                <label htmlFor="aris-elo-slider" className="aris-label-lg">
                  {strengthSupport?.mode === 'none' ? 'Think Time Scale' : 'Strength'}
                </label>
                <span className="aris-mono-val">
                  {strengthSupport?.mode === 'none'
                    ? 'Full Strength'
                    : mappedSkillLevel !== null
                    ? `${effectiveElo} Elo · Lv ${mappedSkillLevel}`
                    : `${effectiveElo} Elo`}
                </span>
              </div>
              <input
                id="aris-elo-slider"
                type="range"
                className={`aris-range ${strengthSupport?.mode === 'none' ? 'is-muted' : ''}`}
                min={sliderMin}
                max={sliderMax}
                step={sliderMax - sliderMin > 400 ? 50 : 10}
                value={effectiveElo}
                style={{ '--fill': `${eloPct}%` }}
                onChange={(e) => setEloOverride(parseInt(e.target.value, 10))}
              />
              {currentProfileId && (
                <div
                  className={`aris-cap-banner ${
                    !strengthSupport
                      ? 'unknown'
                      : strengthSupport.mode === 'uci_elo'
                      ? 'supported'
                      : strengthSupport.mode === 'skill_level'
                      ? 'skill'
                      : 'unsupported'
                  }`}
                >
                  <Icon
                    name={strengthSupport?.supported ? 'check_circle' : 'tune'}
                    size={13}
                  />
                  <span>
                    {strengthSupport
                      ? strengthSupport.detailText
                      : 'Load this engine once to detect Elo cap support'}
                  </span>
                </div>
              )}
            </div>

            {/* Play As Cards */}
            <div className="aris-field-col">
              <span className="aris-side-heading">Play As</span>
              <div className="aris-side-cards">
                {[
                  { id: 'white', label: 'White', icon: 'king', filled: false },
                  { id: 'random', label: 'Random', icon: 'shuffle', filled: false },
                  { id: 'black', label: 'Black', icon: 'king', filled: true },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={playAs === opt.id}
                    className={`aris-side-card ${playAs === opt.id ? 'active' : ''}`}
                    onClick={() => setPlayAs(opt.id)}
                  >
                    <Icon name={opt.icon} size={22} filled={opt.filled} />
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Time Control Pills */}
            <div className="aris-field-col">
              <span className="aris-side-heading">Time Control</span>
              <div className="aris-time-grid">
                {TIME_CONTROLS.map((tc) => (
                  <button
                    key={tc.id}
                    type="button"
                    aria-pressed={timeControlId === tc.id}
                    className={`aris-time-pill ${timeControlId === tc.id ? 'active' : ''}`}
                    onClick={() => setTimeControlId(tc.id)}
                  >
                    {tc.label}
                  </button>
                ))}
              </div>
            </div>
        <footer className="aris-sheet-footer">
          <button type="button" className="aris-btn-ghost-muted" onClick={handleClose}>
            Cancel
          </button>
          <button type="button" className="aris-btn-primary" onClick={handleStart}>
            {isCustomStart ? 'Play Position' : 'Start Game'}
          </button>
        </footer>
      </div>
    </div>
  );
}
