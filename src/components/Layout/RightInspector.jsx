import React, { useMemo, useState } from 'react';
import { Icon } from '../Icons';
import OpeningExplorer from './OpeningExplorer';
import {
  classifyMoveQuality,
  formatNps,
  formatPvWithMoveNumbers,
  getMoveMeta,
} from '../../utils/chessHelpers';

// Recursive inline variation renderer (supports arbitrarily deep nested branches)
function VariationLine({ startNodeId, treeNodes, activeNodeId, onSelectMoveNode, nested = false }) {
  const items = [];
  let currId = startNodeId;
  let forceNum = true;

  while (currId) {
    const node = treeNodes[currId];
    if (!node) break;
    const parent = treeNodes[node.parentId];
    const { isWhite, moveNum } = getMoveMeta(node, parent);
    const prefix = isWhite ? `${moveNum}. ` : forceNum ? `${moveNum}... ` : '';

    items.push(
      <button
        key={node.id}
        type="button"
        className={`aris-var-move ${node.id === activeNodeId ? 'active' : ''}`}
        onClick={() => onSelectMoveNode(node.id)}
      >
        {prefix && <span className="aris-var-num">{prefix}</span>}
        <span>{node.san}</span>
      </button>
    );

    // Emit nested sub-variations branching off this node's siblings (for non-root moves of this branch)
    const siblings = currId !== startNodeId ? (parent?.childrenIds || []).slice(1) : [];
    if (siblings.length > 0) {
      for (const sibId of siblings) {
        items.push(
          <span key={`sub-${sibId}`} className="aris-var-sub">
            (
            <VariationLine
              startNodeId={sibId}
              treeNodes={treeNodes}
              activeNodeId={activeNodeId}
              onSelectMoveNode={onSelectMoveNode}
              nested
            />
            )
          </span>
        );
      }
      forceNum = true;
    } else {
      forceNum = false;
    }

    currId = node.childrenIds?.[0] || null;
  }

  return nested ? <>{items}</> : <span className="aris-var-tokens">{items}</span>;
}

const RightInspector = React.memo(function RightInspector({
  mode,
  // Engine state
  engineLoaded,
  engineError,
  isEnginePaused,
  multiPv,
  onChangeMultiPv,
  engineLines,
  multiEngineSlots = [],
  onTogglePauseSlot,
  onDetachEngineSlot,
  currentFen,
  onHoverPvMove,
  onLeavePv,
  onPlayPvMoves,
  onOpenAddEngine,
  // Game mode state
  gameTimeLabel,
  gameStatusText,
  gameFinished,
  onSaveAndAnalyzeGame,
  // Moves state
  treeNodes,
  mainlineMoves,
  activeNodeId,
  activePly,
  opening,
  onSelectMoveNode,
  onPromoteVariation,
  onDeleteVariation,
  onCopyFen,
  onCopyPgn,
}) {
  const [copiedKey, setCopiedKey] = useState('');
  const [bottomTab, setBottomTab] = useState('moves'); // 'moves' | 'book'
  const [bookSource, setBookSource] = useState('eco'); // 'eco' | 'polyglot' | 'lichess'
  const showBookTab = mode === 'analysis' && bottomTab === 'book';

  const handleCopy = async (kind) => {
    const ok = kind === 'fen' ? await onCopyFen() : await onCopyPgn();
    if (ok) {
      setCopiedKey(kind);
      setTimeout(() => setCopiedKey((prev) => (prev === kind ? '' : prev)), 1600);
    }
  };

  // Group mainline moves into clean move-number pairs + attach any sibling variations per row
  const moveRows = useMemo(() => {
    const rows = [];
    let i = 0;
    while (i < mainlineMoves.length) {
      const m = mainlineMoves[i];
      const parent = treeNodes?.[m.parentId];
      const { isWhite, moveNum } = getMoveMeta(m, parent);

      let white = null;
      let black = null;
      if (isWhite) {
        white = m;
        if (i + 1 < mainlineMoves.length) {
          const next = mainlineMoves[i + 1];
          const nextMeta = getMoveMeta(next, treeNodes?.[next.parentId]);
          if (!nextMeta.isWhite) {
            black = next;
            i += 2;
          } else {
            i += 1;
          }
        } else {
          i += 1;
        }
      } else {
        black = m;
        i += 1;
      }

      const variations = [];
      if (white) {
        const wSibs = (treeNodes?.[white.parentId]?.childrenIds || []).slice(1);
        for (const sibId of wSibs) variations.push(sibId);
      }
      if (black) {
        const bSibs = (treeNodes?.[black.parentId]?.childrenIds || []).slice(1);
        for (const sibId of bSibs) variations.push(sibId);
      }

      rows.push({
        key: white?.id || black?.id || `row-${moveNum}`,
        num: moveNum,
        white,
        black,
        variations,
      });
    }
    return rows;
  }, [mainlineMoves, treeNodes]);

  const leadLine = engineLines[0];
  const isMultiEngine = multiEngineSlots.length >= 2;
  const cycleMultiPv = () => {
    if (!onChangeMultiPv) return;
    onChangeMultiPv(multiPv >= 5 ? 1 : multiPv + 1);
  };
  const multiBudgetBadge = useMemo(() => {
    if (multiEngineSlots.length < 2) return '';
    const activeSlots = multiEngineSlots.filter((s) => !s.paused);
    if (activeSlots.length === 0) return 'All Paused';
    const hasCpu = activeSlots.some((s) => s.archetype !== 'gpu_mcts');
    const hasGpu = activeSlots.some((s) => s.archetype === 'gpu_mcts');
    if (activeSlots.length >= 2 && hasCpu && hasGpu) {
      return `${activeSlots.length} Active · CPU + GPU`;
    }
    return `${activeSlots.length} Active`;
  }, [multiEngineSlots]);

  return (
    <aside className="aris-inspector" aria-label="Inspector">
      {mode === 'analysis' ? (
        isMultiEngine ? (
          /* ── Multi-Engine Side-by-Side Comparison Stack (All Multi-PV Lines per Active Engine) ── */
          <section className="aris-engine-stack is-multi">
            <div className="aris-section-head">
              <h2 className="aris-side-heading">Engines</h2>
              <div className="aris-section-head-right">
                <span className="aris-mono-muted">{multiBudgetBadge}</span>
                {onChangeMultiPv && (
                  <button
                    type="button"
                    className="aris-pv-cycle-btn"
                    onClick={cycleMultiPv}
                    title="Lines per engine (click to change 1–5)"
                  >
                    {multiPv} Lines
                  </button>
                )}
              </div>
            </div>

            <div className="aris-pv-cards aris-multi-cards" onMouseLeave={onLeavePv}>
              {multiEngineSlots.map((slot) => {
                const slotLines = (slot.lines || []).slice(0, multiPv);
                const slotLead = slotLines[0];
                const winPct = slotLead
                  ? Math.max(0, Math.min(100, Math.round(slotLead.winPercent)))
                  : 50;
                const threadsVal = slot.appliedOptions?.Threads;
                const hashVal = slot.appliedOptions?.Hash;
                const budgetTag =
                  slot.archetype === 'gpu_mcts'
                    ? 'GPU'
                    : threadsVal
                    ? `${threadsVal}T${hashVal ? `·${hashVal}M` : ''}`
                    : '';

                return (
                  <article
                    key={slot.id}
                    className={`aris-pv-card aris-multi-slot-card ${slot.paused ? 'is-paused' : ''}`}
                  >
                    <header className="aris-pv-header">
                      <div className="aris-pv-left aris-multi-title-wrap">
                        <span className="aris-multi-name aris-truncate" title={slot.name}>
                          {slot.name}
                        </span>
                        {budgetTag && <span className="aris-multi-budget">{budgetTag}</span>}
                      </div>

                      <div className="aris-pv-right">
                        {slot.paused ? (
                          <span className="aris-mono-muted">Paused</span>
                        ) : slotLead ? (
                          <span className="aris-mono-muted">
                            D{slotLead.depth} · {formatNps(slotLead.nps)}
                          </span>
                        ) : (
                          <span className="aris-mono-muted">
                            {slot.error ? 'Error' : slot.ready ? 'Calculating…' : 'Loading…'}
                          </span>
                        )}
                        <button
                          type="button"
                          className="aris-side-mini-btn"
                          onClick={() => onTogglePauseSlot?.(slot.id)}
                          title={slot.paused ? 'Resume' : 'Pause'}
                        >
                          <Icon name={slot.paused ? 'play_arrow' : 'pause'} size={11} filled />
                        </button>
                        <button
                          type="button"
                          className="aris-side-mini-btn"
                          onClick={() => onDetachEngineSlot?.(slot.id)}
                          title="Remove from parallel analysis"
                        >
                          <Icon name="close" size={11} />
                        </button>
                      </div>
                    </header>

                    {slot.error ? (
                      <div className="aris-inline-error">{slot.error}</div>
                    ) : slot.paused ? null : slotLines.length > 0 ? (
                      <>
                        <div className="aris-multi-lines">
                          {slotLines.map((line, lineIdx) => {
                            const numberedTokens = formatPvWithMoveNumbers(
                              line.moves.slice(0, 7),
                              currentFen
                            );
                            const isPrimaryLine = lineIdx === 0;
                            const quality = line.quality || classifyMoveQuality(line, slotLead);
                            return (
                              <div key={line.multipv || lineIdx} className="aris-multi-pv-row">
                                <button
                                  type="button"
                                  className={`aris-score-pill compact ${
                                    isPrimaryLine ? 'is-lead' : ''
                                  }`}
                                  style={
                                    isPrimaryLine
                                      ? {
                                          backgroundColor: quality.color,
                                          color: quality.onSolid,
                                        }
                                      : {
                                          backgroundColor: `${quality.color}24`,
                                          color: quality.color,
                                        }
                                  }
                                  title={`${quality.label} · Click to play`}
                                  onClick={() => onPlayPvMoves(line.uciMoves, 0)}
                                  onMouseEnter={() => onHoverPvMove(line.uciMoves, 0)}
                                >
                                  {line.score}
                                </button>
                                <div className="aris-pv-line">
                                  {numberedTokens.map((tok, moveIdx) => (
                                    <button
                                      key={moveIdx}
                                      type="button"
                                      className="aris-pv-tok compact"
                                      onMouseEnter={() => onHoverPvMove(line.uciMoves, moveIdx)}
                                      onClick={() => onPlayPvMoves(line.uciMoves, moveIdx)}
                                    >
                                      {tok.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        <div className="aris-pv-progress-track">
                          <div
                            className="aris-pv-progress-fill"
                            style={{
                              width: `${winPct}%`,
                              backgroundColor: classifyMoveQuality(slotLead, slotLead).color,
                            }}
                          />
                        </div>
                      </>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </section>
        ) : (
        /* ── Single-Engine Analysis Mode: ENGINE + Multi-PV Cards ── */
        <section className="aris-engine-stack is-multi">
          <div className="aris-section-head">
            <h2 className="aris-side-heading">Engine</h2>
            <div className="aris-section-head-right">
              <span className="aris-mono-muted">
                {!engineLoaded
                  ? 'No Engine'
                  : isEnginePaused
                  ? 'Paused'
                  : leadLine
                  ? `D${leadLine.depth} · ${formatNps(leadLine.nps)}`
                  : ''}
              </span>
              {engineLoaded && onChangeMultiPv && (
                <button
                  type="button"
                  className="aris-pv-cycle-btn"
                  onClick={cycleMultiPv}
                  title="Multi-PV lines (click to change 1–5)"
                >
                  {multiPv} Lines
                </button>
              )}
            </div>
          </div>

          {engineError && <div className="aris-inline-error">{engineError}</div>}

          {!engineLoaded && !engineError && (
            <div className="aris-pv-card empty">
              <button
                type="button"
                className="aris-btn-primary compact"
                onClick={onOpenAddEngine}
              >
                Add UCI Engine…
              </button>
            </div>
          )}

          {engineLoaded && (
            <div
              className={`aris-pv-cards aris-multi-cards ${isEnginePaused ? 'is-paused' : ''}`}
              onMouseLeave={onLeavePv}
            >
              {engineLines.length === 0 ? (
                <div className="aris-pv-card empty-line">
                  <span className="aris-mono-muted">
                    {isEnginePaused ? 'Engine paused' : 'Calculating…'}
                  </span>
                </div>
              ) : (
                engineLines.slice(0, multiPv).map((line, idx) => {
                  const quality = line.quality || classifyMoveQuality(line, leadLine);
                  const accent = quality.color;
                  const isPrimary = idx === 0;
                  const numberedTokens = formatPvWithMoveNumbers(line.moves.slice(0, 8), currentFen);
                  const winPct = Math.max(0, Math.min(100, Math.round(line.winPercent)));

                  return (
                    <article
                      key={`pv-${line.multipv}`}
                      className={`aris-pv-card ${isPrimary && !isEnginePaused ? 'primary' : ''}`}
                    >
                      <header className="aris-pv-header">
                        <div className="aris-pv-left">
                          <span className="aris-mono-muted">#{idx + 1}</span>
                          <button
                            type="button"
                            className="aris-score-pill"
                            style={
                              isEnginePaused
                                ? undefined
                                : isPrimary
                                ? { backgroundColor: accent, color: quality.onSolid }
                                : { backgroundColor: `${accent}24`, color: accent }
                            }
                            title={`${quality.label} · Click to play`}
                            onClick={() => onPlayPvMoves(line.uciMoves, 0)}
                            onMouseEnter={() => onHoverPvMove(line.uciMoves, 0)}
                          >
                            {line.score}
                          </button>
                        </div>
                        <div className="aris-pv-right">
                          <span className="aris-mono-val">{winPct}% Win</span>
                          <span className="aris-mono-muted">· D{line.depth}</span>
                        </div>
                      </header>

                      <div className="aris-pv-line">
                        {numberedTokens.map((tok, moveIdx) => (
                          <button
                            key={moveIdx}
                            type="button"
                            className="aris-pv-tok"
                            onMouseEnter={() => onHoverPvMove(line.uciMoves, moveIdx)}
                            onClick={() => onPlayPvMoves(line.uciMoves, moveIdx)}
                          >
                            {tok.label}
                          </button>
                        ))}
                      </div>

                      <div className="aris-pv-progress-track">
                        <div
                          className="aris-pv-progress-fill"
                          style={{
                            width: `${winPct}%`,
                            backgroundColor: isEnginePaused ? '#636366' : accent,
                          }}
                        />
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          )}
        </section>
        )
      ) : (
        /* ── Game Mode: Compact Match Status + Save & Analyze Action ── */
        <section className="aris-engine-stack">
          <div className="aris-section-head">
            <h2 className="aris-side-heading">Match</h2>
            <span className="aris-mono-muted">{gameStatusText || gameTimeLabel}</span>
          </div>
          {mainlineMoves.length > 0 && (
            <button
              type="button"
              className={`aris-save-analyze-btn ${gameFinished ? 'primary' : ''}`}
              onClick={onSaveAndAnalyzeGame}
            >
              <Icon name="query_stats" size={15} />
              <span>Save &amp; Analyze</span>
            </button>
          )}
        </section>
      )}

      {/* ── Moves / Opening Explorer Card ── */}
      <article className="aris-moves-card">
        <header className="aris-moves-header">
          {mode === 'analysis' ? (
            <div className="aris-moves-tab-group" role="tablist" aria-label="Moves and opening book">
              <button
                type="button"
                role="tab"
                aria-selected={!showBookTab}
                className={`aris-moves-tab-btn ${!showBookTab ? 'active' : ''}`}
                onClick={() => setBottomTab('moves')}
              >
                Moves
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={showBookTab}
                className={`aris-moves-tab-btn ${showBookTab ? 'active' : ''}`}
                onClick={() => setBottomTab('book')}
              >
                Book
              </button>
            </div>
          ) : (
            <div className="aris-moves-title-group">
              <h3 className="aris-side-heading">Moves</h3>
              {opening.isBook && <span className="aris-book-badge">Book</span>}
            </div>
          )}

          {showBookTab ? (
            <div className="aris-book-source-pills" role="tablist" aria-label="Book source">
              {[
                { id: 'eco', label: 'ECO' },
                { id: 'polyglot', label: '.bin' },
                { id: 'lichess', label: 'Lichess' },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={bookSource === s.id}
                  className={`aris-book-src-btn ${bookSource === s.id ? 'active' : ''}`}
                  onClick={() => setBookSource(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          ) : (
            <span className="aris-mono-muted">Ply {activePly}</span>
          )}
        </header>

        {showBookTab ? (
          <OpeningExplorer
            currentFen={currentFen}
            source={bookSource}
            onHoverPvMove={onHoverPvMove}
            onLeavePv={onLeavePv}
            onPlayPvMoves={onPlayPvMoves}
          />
        ) : (
          <div className="aris-moves-grid-scroll">
            {moveRows.length === 0 ? (
              <div className="aris-moves-empty">No moves yet</div>
            ) : (
              <div className="aris-moves-grid">
                {moveRows.map((row) => (
                  <React.Fragment key={row.key}>
                    <span className="aris-move-num">{row.num}.</span>
                    {row.white ? (
                      <button
                        type="button"
                        className={`aris-move-cell ${
                          row.white.id === activeNodeId ? 'active' : ''
                        }`}
                        onClick={() => onSelectMoveNode(row.white.id)}
                      >
                        {row.white.san}
                      </button>
                    ) : (
                      <span className="aris-move-ellipsis">…</span>
                    )}
                    {row.black ? (
                      <button
                        type="button"
                        className={`aris-move-cell ${
                          row.black.id === activeNodeId ? 'active' : ''
                        }`}
                        onClick={() => onSelectMoveNode(row.black.id)}
                      >
                        {row.black.san}
                      </button>
                    ) : (
                      <span />
                    )}

                    {mode === 'analysis' && row.variations.length > 0 && (
                      <div className="aris-var-block">
                        {row.variations.map((varStartId) => (
                          <div key={varStartId} className="aris-var-row">
                            <VariationLine
                              startNodeId={varStartId}
                              treeNodes={treeNodes}
                              activeNodeId={activeNodeId}
                              onSelectMoveNode={onSelectMoveNode}
                            />
                            <div className="aris-var-actions">
                              <button
                                type="button"
                                className="aris-var-act-btn"
                                onClick={() => onPromoteVariation?.(varStartId)}
                                title="Promote to main line"
                                aria-label="Promote variation to main line"
                              >
                                <Icon name="arrow_upward" size={11} />
                              </button>
                              <button
                                type="button"
                                className="aris-var-act-btn danger"
                                onClick={() => onDeleteVariation?.(varStartId)}
                                title="Delete variation"
                                aria-label="Delete variation"
                              >
                                <Icon name="close" size={11} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
        )}

        <footer className="aris-moves-footer">
          <span className="aris-opening-name" title={opening.name}>
            {opening.name}
          </span>
          <div className="aris-copy-group">
            <button
              type="button"
              className={`aris-copy-btn ${copiedKey === 'fen' ? 'copied' : ''}`}
              onClick={() => handleCopy('fen')}
              aria-label="Copy FEN"
            >
              <Icon name={copiedKey === 'fen' ? 'check' : 'content_copy'} size={13} />
              <span>{copiedKey === 'fen' ? 'Copied' : 'FEN'}</span>
            </button>
            <button
              type="button"
              className={`aris-copy-btn ${copiedKey === 'pgn' ? 'copied' : ''}`}
              onClick={() => handleCopy('pgn')}
              aria-label="Copy PGN"
            >
              <Icon name={copiedKey === 'pgn' ? 'check' : 'content_copy'} size={13} />
              <span>{copiedKey === 'pgn' ? 'Copied' : 'PGN'}</span>
            </button>
          </div>
        </footer>
      </article>
    </aside>
  );
});

export default RightInspector;
