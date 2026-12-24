import React from 'react';
import { Icon } from '../Icons';

const WAVE_HEIGHTS = [0.45, 0.78, 1.0, 0.62, 0.96, 0.72, 0.48];
const WAVE_DELAYS = ['0ms', '140ms', '280ms', '420ms', '180ms', '340ms', '80ms'];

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
  // Voice-to-Move state & controls
  voiceState = null,
  onToggleVoice,
  onCancelVoice,
  onUndoVoice,
}) {
  const voiceActive = Boolean(
    voiceState &&
      (voiceState.mode === 'continuous' ||
        voiceState.mode === 'ptt' ||
        voiceState.loading ||
        voiceState.transcribing ||
        voiceState.waitingForEngine ||
        voiceState.capsuleBanner)
  );

  // Morphed Voice-to-Move Listening Capsule (Stitch Apple HIG Design)
  if (voiceActive && voiceState) {
    const isPtt = voiceState.mode === 'ptt';
    const isListening = voiceState.mode === 'continuous' || isPtt;
    const isBusy = voiceState.loading || voiceState.transcribing || voiceState.waitingForEngine;
    const level = Math.max(0, Math.min(1, voiceState.audioLevel || 0));
    const liveSpeaking = Boolean(voiceState.isSpeaking || isPtt);

    return (
      <div
        className={`aris-voice-capsule ${isListening ? 'is-listening' : ''} ${
          voiceState.error ? 'is-error' : ''
        }`}
        role="status"
        aria-live="polite"
        aria-label={voiceState.summary || voiceState.statusText || 'Voice to move'}
      >
        {/* Left: Active Blue Circular Microphone Toggle */}
        <button
          type="button"
          className={`aris-voice-mic-circle ${liveSpeaking ? 'is-speaking' : ''} ${
            !isListening && !isBusy ? 'is-idle' : ''
          }`}
          onClick={onToggleVoice}
          aria-label={isListening ? 'Stop voice listening' : 'Start voice listening'}
          title={
            isPtt
              ? 'Push-to-Talk active (Release V to execute)'
              : isListening
                ? 'Listening hands-free (Click to pause · Hold V for Push-to-Talk)'
                : 'Click to resume listening (or Hold V)'
          }
        >
          <Icon name="mic" size={16} filled />
        </button>

        {/* Center: Reactive Monochrome Waveform + Live Status / Transcript → Execution Badge */}
        <div className="aris-voice-body">
          {(isListening || voiceState.transcribing) && !voiceState.loading && (
            <div
              className={`aris-voice-wave ${
                voiceState.transcribing ? 'is-thinking' : liveSpeaking ? 'is-live' : ''
              }`}
              aria-hidden="true"
            >
              {WAVE_HEIGHTS.map((baseH, idx) => {
                const scaleY = liveSpeaking
                  ? Math.max(0.28, Math.min(1, 0.25 + level * baseH * 1.15))
                  : 0.28;
                return (
                  <span
                    key={idx}
                    className="aris-voice-bar"
                    style={
                      voiceState.transcribing
                        ? { animationDelay: WAVE_DELAYS[idx] }
                        : { transform: `scaleY(${scaleY.toFixed(2)})` }
                    }
                  />
                );
              })}
            </div>
          )}

          {voiceState.loading ? (
            <div className="aris-voice-progress-wrap">
              <span className="aris-voice-status-text">
                {voiceState.statusText || 'Loading local Whisper model…'}
                {typeof voiceState.loadProgress === 'number' && voiceState.loadProgress > 0
                  ? ` (${voiceState.loadProgress}%)`
                  : ''}
              </span>
              {typeof voiceState.loadProgress === 'number' && voiceState.loadProgress > 0 && (
                <div className="aris-voice-progress-track">
                  <div
                    className="aris-voice-progress-fill"
                    style={{ width: `${Math.min(100, voiceState.loadProgress)}%` }}
                  />
                </div>
              )}
            </div>
          ) : voiceState.error ? (
            <span className="aris-voice-error-text" title={voiceState.error}>
              {voiceState.error}
            </span>
          ) : voiceState.waitingForEngine ? (
            <span className="aris-voice-status-text">{voiceState.statusText}</span>
          ) : voiceState.transcribing ? (
            <span className="aris-voice-status-text">Understanding speech…</span>
          ) : voiceState.lastTranscript && voiceState.lastSummary ? (
            <div className="aris-voice-result-row">
              <span className="aris-voice-quote" title={voiceState.lastTranscript}>
                “{voiceState.lastTranscript}”
              </span>
              <span className="aris-voice-arrow" aria-hidden="true">
                →
              </span>
              <span className="aris-voice-badge" title={voiceState.lastSummary}>
                {voiceState.lastSummary}
              </span>
              {voiceState.lastLatencyMs > 0 && (
                <span className="aris-mono-muted" title="Speech recognition latency">
                  {voiceState.lastLatencyMs}ms
                </span>
              )}
            </div>
          ) : voiceState.lastTranscript && voiceState.unmatched ? (
            <div className="aris-voice-result-row">
              <span className="aris-voice-quote" title={voiceState.lastTranscript}>
                “{voiceState.lastTranscript}”
              </span>
              <span className="aris-voice-unmatched">No legal move / command</span>
            </div>
          ) : (
            <span className="aris-voice-status-text">
              {isPtt
                ? 'Listening (Release V to execute)…'
                : voiceState.isSpeaking
                  ? 'Listening…'
                  : 'Speak moves or commands · Hold V'}
            </span>
          )}
        </div>

        {/* Right: Optional One-Click Voice Undo + Close */}
        <div className="aris-voice-actions">
          {voiceState.canUndo && onUndoVoice && (
            <button
              type="button"
              className="aris-voice-undo-btn"
              onClick={onUndoVoice}
              title="Revert last voice command (or say 'Undo that')"
            >
              <Icon name="undo" size={13} />
              <span>Undo</span>
            </button>
          )}
          <button
            type="button"
            className="aris-pill-icon-btn muted"
            onClick={onCancelVoice}
            aria-label="Close voice to move"
            title="Stop Voice-to-Move (Esc)"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      </div>
    );
  }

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
        {onToggleVoice && (
          <button
            type="button"
            className="aris-pill-icon-btn muted"
            onClick={onToggleVoice}
            aria-label="Voice to move"
            title="Voice-to-Move (Click for hands-free · Hold V for Push-to-Talk)"
          >
            <Icon name="mic" size={16} />
          </button>
        )}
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
      {onToggleVoice && (
        <button
          type="button"
          className="aris-pill-icon-btn muted"
          onClick={onToggleVoice}
          aria-label="Voice to move"
          title="Voice-to-Move (Click for hands-free · Hold V for Push-to-Talk)"
        >
          <Icon name="mic" size={16} />
        </button>
      )}
    </div>
  );
});

export default ControlCapsule;
