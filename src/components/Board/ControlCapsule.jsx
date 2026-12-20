import React from 'react';
import { Icon } from '../Icons';

const ControlCapsule = React.memo(function ControlCapsule({
  mode,
  // Analysis playback state
  isAutoPlaying,
  onFirst,
  onPrev,
  onToggleAutoPlay,
  onToggleEnginePause,
  onNext,
  onLast,
  // Shared
  boardFlipped,
  onFlipBoard,
  showThreat = false,
  onToggleThreat,
  onPlayFromHere,
  canPlayFromHere = true,
  // Game mode actions
  onTakeback,
  onOfferDraw,
  onResign,
  gameOver,
}) {
  // Game Mode Action Pill
  if (mode === 'game') {
    return (
      <div className="aris-playback-pill game" role="toolbar" aria-label="Game actions">
        <button
          type="button"
          className="aris-game-pill-btn"
          onClick={onTakeback}
          disabled={gameOver}
        >
          <Icon name="undo" size={15} />
          <span>Takeback</span>
        </button>
        <button
          type="button"
          className="aris-game-pill-btn"
          onClick={onOfferDraw}
          disabled={gameOver}
        >
          <Icon name="handshake" size={15} />
          <span>Draw</span>
        </button>
        <button
          type="button"
          className="aris-game-pill-btn"
          onClick={onResign}
          disabled={gameOver}
        >
          <Icon name="flag" size={15} />
          <span>Resign</span>
        </button>

        <div className="aris-pill-divider" aria-hidden="true" />

        <button
          type="button"
          className={`aris-pill-icon-btn muted ${boardFlipped ? 'active' : ''}`}
          onClick={onFlipBoard}
          aria-label="Flip board"
          title="Flip Board (F)"
        >
          <Icon name="swap_vert" size={17} />
        </button>
      </div>
    );
  }

  // Analysis Mode Floating Playback Pill
  return (
    <div className="aris-playback-pill" role="toolbar" aria-label="Move playback">
      <button
        type="button"
        className="aris-pill-icon-btn"
        onClick={onFirst}
        aria-label="First move"
        title="First (Home)"
      >
        <Icon name="skip_previous" size={17} />
      </button>
      <button
        type="button"
        className="aris-pill-icon-btn"
        onClick={onPrev}
        aria-label="Previous move"
        title="Previous (←)"
      >
        <Icon name="chevron_left" size={18} />
      </button>
      <button
        type="button"
        className={`aris-pill-icon-btn ${isAutoPlaying ? 'playing' : ''}`}
        onClick={(e) => {
          if ((e.ctrlKey || e.metaKey) && onToggleEnginePause) {
            e.preventDefault();
            onToggleEnginePause();
          } else {
            onToggleAutoPlay?.();
          }
        }}
        aria-label={isAutoPlaying ? 'Pause replay' : 'Auto-play replay'}
        title={
          isAutoPlaying
            ? 'Pause Playback (Space / P) · Ctrl+Click or Ctrl+Space for engine'
            : 'Play Moves (Space / P) · Ctrl+Click or Ctrl+Space for engine'
        }
      >
        <Icon name={isAutoPlaying ? 'pause' : 'play_arrow'} size={17} filled />
      </button>
      <button
        type="button"
        className="aris-pill-icon-btn"
        onClick={onNext}
        aria-label="Next move"
        title="Next (→)"
      >
        <Icon name="chevron_right" size={18} />
      </button>
      <button
        type="button"
        className="aris-pill-icon-btn"
        onClick={onLast}
        aria-label="Last move"
        title="Last (End)"
      >
        <Icon name="skip_next" size={17} />
      </button>

      <div className="aris-pill-divider" aria-hidden="true" />

      <button
        type="button"
        className={`aris-pill-icon-btn muted ${boardFlipped ? 'active' : ''}`}
        onClick={onFlipBoard}
        aria-label="Flip board"
        title="Flip Board (F)"
      >
        <Icon name="swap_vert" size={17} />
      </button>
      {onToggleThreat && (
        <button
          type="button"
          className={`aris-pill-icon-btn muted ${showThreat ? 'threat-active' : ''}`}
          onClick={onToggleThreat}
          aria-pressed={showThreat}
          aria-label="Show opponent threat arrow"
          title="Opponent Threat Arrow (T)"
        >
          <Icon name="threat" size={16} />
        </button>
      )}
      {onPlayFromHere && (
        <button
          type="button"
          className="aris-pill-icon-btn muted"
          onClick={onPlayFromHere}
          disabled={!canPlayFromHere}
          aria-label="Play from this position against engine"
          title={
            canPlayFromHere
              ? 'Play From Here (Practice vs Engine)'
              : 'Position is already game over'
          }
        >
          <Icon name="swords" size={16} />
        </button>
      )}
    </div>
  );
});

export default ControlCapsule;
