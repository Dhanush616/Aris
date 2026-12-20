import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../Icons';

const LeftSidebar = React.memo(function LeftSidebar({
  open,
  onToggleSidebar,
  engineProfiles,
  activeProfileId,
  runningProfileIds = [],
  pausedSlots = {},
  maxParallelEngines = 3,
  onSelectEngineProfile,
  onToggleParallelEngine,
  onTogglePauseSlot,
  onEditEngineProfile,
  onRemoveEngineProfile,
  onOpenAddEngine,
  onOpenNewGame,
  onNewAnalysis,
  recentGames,
  activeGameId,
  onSelectRecentGame,
  onRenameRecentGame,
  onDeleteRecentGame,
  onOpenBoardEditor,
  onOpenImport,
  onOpenSettings,
}) {
  const [editingId, setEditingId] = useState('');
  const [editDraft, setEditDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [controlsOpen, setControlsOpen] = useState(false);
  const editInputRef = useRef(null);

  useEffect(() => {
    if (!controlsOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setControlsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controlsOpen]);

  useEffect(() => {
    if (editingId && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingId]);

  const { analysisItems, gameItems } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matches = (g) => {
      if (!q) return true;
      return (
        (g.name || '').toLowerCase().includes(q) ||
        (g.date || '').toLowerCase().includes(q) ||
        (g.pgn || '').toLowerCase().includes(q)
      );
    };

    return {
      analysisItems: recentGames.filter((g) => g.mode !== 'game' && matches(g)),
      gameItems: recentGames.filter((g) => g.mode === 'game' && matches(g)),
    };
  }, [recentGames, searchQuery]);

  if (!open) return null;

  const beginRename = (game) => {
    setEditingId(game.id);
    setEditDraft(game.name || '');
  };

  const commitRename = () => {
    const id = editingId;
    const trimmed = editDraft.trim();
    setEditingId('');
    if (id && trimmed) {
      onRenameRecentGame?.(id, trimmed);
    }
  };

  const renderSavedItem = (g) => {
    const isCurrent = g.id === activeGameId;
    const isEditing = editingId === g.id;
    return (
      <div
        key={g.id}
        className={`aris-nav-item ${isCurrent ? 'active-recent' : ''}`}
      >
        {isEditing ? (
          <div className="aris-recent-edit-row">
            <Icon name="chess" size={15} />
            <input
              ref={editInputRef}
              type="text"
              className="aris-recent-rename-input"
              value={editDraft}
              maxLength={80}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label="Rename saved item"
              onChange={(e) => setEditDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setEditingId('');
                }
              }}
            />
          </div>
        ) : (
          <>
            <button
              type="button"
              className="aris-nav-engine-btn"
              onClick={() => onSelectRecentGame(g)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                beginRename(g);
              }}
              title={`${g.name} (double-click to rename)`}
            >
              <Icon name="chess" size={15} />
              <span className="aris-truncate">{g.name}</span>
            </button>
            <div className="aris-recent-actions">
              <button
                type="button"
                className="aris-recent-del-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  beginRename(g);
                }}
                title="Rename"
                aria-label={`Rename ${g.name}`}
              >
                <Icon name="edit" size={11} />
              </button>
              <button
                type="button"
                className="aris-recent-del-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteRecentGame(g.id);
                }}
                title="Delete"
                aria-label={`Delete ${g.name}`}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <aside className="aris-sidebar" aria-label="Navigation">
      {/* Top: ENGINES */}
      <nav className="aris-side-section" aria-label="Engines">
        <div className="aris-side-heading-row">
          <h2 className="aris-side-heading">Engines</h2>
          <div className="aris-side-head-actions">
            <button
              type="button"
              className="aris-side-mini-btn"
              onClick={onOpenAddEngine}
              aria-label="Add engine"
              title="Add UCI Engine"
            >
              <Icon name="add" size={15} />
            </button>
            <button
              type="button"
              className="aris-side-mini-btn"
              onClick={onToggleSidebar}
              aria-label="Hide navigation sidebar"
              title="Hide Sidebar"
            >
              <Icon name="dock_to_left" size={15} />
            </button>
            <button
              type="button"
              className={`aris-side-mini-btn ${controlsOpen ? 'is-active' : ''}`}
              onClick={() => setControlsOpen((v) => !v)}
              aria-label="Controls and shortcuts"
              aria-expanded={controlsOpen}
              title="Controls & Shortcuts"
            >
              <Icon name="info" size={15} />
            </button>
          </div>
        </div>

        {controlsOpen && (
          <>
            <div
              className="aris-popover-backdrop"
              onClick={() => setControlsOpen(false)}
              aria-hidden="true"
            />
            <div
              className="aris-controls-popover"
              role="dialog"
              aria-label="Controls and shortcuts"
            >
              <div className="aris-controls-head">
                <span className="aris-controls-title">Controls</span>
                <button
                  type="button"
                  className="aris-side-mini-btn"
                  onClick={() => setControlsOpen(false)}
                  aria-label="Close controls"
                >
                  <Icon name="close" size={13} />
                </button>
              </div>

              <div className="aris-controls-section">
                <div className="aris-controls-subhead">Board &amp; Drawing</div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">Click Arrow</span>
                  <span className="aris-body-muted">Play engine move</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">Right-Click</span>
                  <span className="aris-body-muted">Highlight square</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">Right-Drag</span>
                  <span className="aris-body-muted">Draw arrow (Shift · Alt · Ctrl)</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">Scroll Wheel</span>
                  <span className="aris-body-muted">Step moves</span>
                </div>
              </div>

              <div className="aris-controls-section border-top">
                <div className="aris-controls-subhead">Keyboard</div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">Space / P</span>
                  <span className="aris-body-muted">Play / pause playback</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">Ctrl+Space / P</span>
                  <span className="aris-body-muted">Pause / resume engines</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">1 – 5</span>
                  <span className="aris-body-muted">Play candidate line #1–#5</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">← / →</span>
                  <span className="aris-body-muted">Previous / next move</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">Home / End</span>
                  <span className="aris-body-muted">Start / end of line</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">F</span>
                  <span className="aris-body-muted">Flip board</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">T</span>
                  <span className="aris-body-muted">Toggle threat arrow</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">Ctrl+C / V</span>
                  <span className="aris-body-muted">Copy FEN / paste FEN or PGN</span>
                </div>
                <div className="aris-shortcut-row">
                  <span className="aris-kbd-pill">Esc</span>
                  <span className="aris-body-muted">Clear drawings / close dialog</span>
                </div>
              </div>
            </div>
          </>
        )}

        {engineProfiles.length === 0 ? (
          <button
            type="button"
            className="aris-nav-item muted"
            onClick={onOpenAddEngine}
          >
            <span className="aris-nav-left">
              <Icon name="add" size={16} />
              <span className="aris-truncate">Add UCI Engine…</span>
            </span>
          </button>
        ) : (
          engineProfiles.map((prof) => {
            const runningIdx = runningProfileIds.indexOf(prof.id);
            const isRunning = runningIdx >= 0;
            const isPrimary = prof.id === activeProfileId;
            const isPaused = Boolean(pausedSlots[prof.id]);
            const canAddParallel =
              !isRunning &&
              runningProfileIds.length > 0 &&
              runningProfileIds.length < maxParallelEngines;
            const isGpu =
              prof.archetype === 'gpu_mcts' || /leela|lc0|ceres|maia/i.test(prof.name || prof.path);

            return (
              <div
                key={prof.id}
                className={`aris-nav-item ${isRunning ? 'active-engine' : ''} ${
                  isPrimary && runningProfileIds.length > 1 ? 'primary-slot' : ''
                }`}
              >
                <button
                  type="button"
                  className="aris-nav-engine-btn"
                  onClick={() => onSelectEngineProfile(prof.id)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onEditEngineProfile?.(prof);
                  }}
                  title={`${prof.name} (${prof.presetMode || 'balanced'})\n${prof.path}`}
                >
                  <Icon name={isGpu ? 'hub' : 'memory'} size={17} />
                  <span className="aris-truncate">{prof.name}</span>
                </button>
                <div className="aris-recent-actions">
                  {canAddParallel && (
                    <button
                      type="button"
                      className="aris-recent-del-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleParallelEngine?.(prof.id);
                      }}
                      title="Run side-by-side with active engine"
                      aria-label={`Run ${prof.name} side-by-side`}
                    >
                      <Icon name="add" size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="aris-recent-del-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditEngineProfile?.(prof);
                    }}
                    title="Edit engine profile"
                    aria-label={`Edit ${prof.name}`}
                  >
                    <Icon name="edit" size={11} />
                  </button>
                  {isRunning && runningProfileIds.length > 1 ? (
                    <button
                      type="button"
                      className="aris-recent-del-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleParallelEngine?.(prof.id);
                      }}
                      title="Stop & remove from parallel analysis"
                      aria-label={`Stop ${prof.name}`}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="aris-recent-del-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveEngineProfile?.(prof.id);
                      }}
                      title="Delete engine profile"
                      aria-label={`Delete ${prof.name}`}
                    >
                      <Icon name="trash" size={11} />
                    </button>
                  )}
                </div>
                {isRunning && (
                  <button
                    type="button"
                    className={`aris-engine-pause-btn ${isPaused ? 'paused' : ''}`}
                    onClick={() => onTogglePauseSlot?.(prof.id)}
                    aria-label={isPaused ? `Resume ${prof.name}` : `Pause ${prof.name}`}
                    title={isPaused ? 'Resume' : 'Pause'}
                  >
                    <Icon name={isPaused ? 'play_arrow' : 'pause'} size={12} filled />
                  </button>
                )}
              </div>
            );
          })
        )}
      </nav>

      {/* Middle: Dedicated New Game & New Analysis Actions */}
      <div className="aris-side-actions">
        <button
          type="button"
          className="aris-new-game-btn"
          onClick={onOpenNewGame}
        >
          <span className="aris-nav-left">
            <Icon name="add" size={16} />
            <span>New Game</span>
          </span>
          <span className="aris-kbd">Ctrl+N</span>
        </button>
        <button
          type="button"
          className="aris-new-game-btn secondary"
          onClick={onNewAnalysis}
        >
          <span className="aris-nav-left">
            <Icon name="query_stats" size={15} />
            <span>New Analysis</span>
          </span>
        </button>
      </div>

      {/* Bottom: Library — Separate Analysis & Games Sections */}
      <nav className="aris-side-section aris-side-recents" aria-label="Saved boards and games">
        <div className="aris-recents-search">
          <Icon name="search" size={13} className="aris-recents-search-icon" />
          <input
            type="text"
            className="aris-recents-search-input"
            placeholder="Search"
            value={searchQuery}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-label="Search games and analysis boards"
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchQuery) {
                e.preventDefault();
                e.stopPropagation();
                setSearchQuery('');
              }
            }}
          />
          {searchQuery && (
            <button
              type="button"
              className="aris-recents-search-clear"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
            >
              <Icon name="close" size={11} />
            </button>
          )}
        </div>

        <div className="aris-recents-list">
          {analysisItems.length === 0 && gameItems.length === 0 ? (
            <div className="aris-recents-empty">
              {searchQuery.trim() ? 'No matches' : 'No saved items'}
            </div>
          ) : (
            <>
              {gameItems.length > 0 && (
                <>
                  <div className="aris-side-subhead first">Games</div>
                  {gameItems.map(renderSavedItem)}
                </>
              )}
              {analysisItems.length > 0 && (
                <>
                  <div className={`aris-side-subhead ${gameItems.length === 0 ? 'first' : ''}`}>
                    Analysis
                  </div>
                  {analysisItems.map(renderSavedItem)}
                </>
              )}
            </>
          )}
        </div>
      </nav>

      {/* Pinned Utility Footer */}
      <div className="aris-side-footer">
        <button type="button" className="aris-nav-item" onClick={onOpenBoardEditor}>
          <span className="aris-nav-left">
            <Icon name="grid_on" size={17} />
            <span>Board Setup</span>
          </span>
        </button>
        <button type="button" className="aris-nav-item" onClick={onOpenImport}>
          <span className="aris-nav-left">
            <Icon name="upload_file" size={17} />
            <span>Import PGN / FEN</span>
          </span>
          <span className="aris-kbd">Ctrl+I</span>
        </button>
        <button type="button" className="aris-nav-item" onClick={onOpenSettings}>
          <span className="aris-nav-left">
            <Icon name="settings" size={17} />
            <span>Settings</span>
          </span>
          <span className="aris-kbd">Ctrl+,</span>
        </button>
      </div>
    </aside>
  );
});

export default LeftSidebar;
