import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Icon } from '../Icons';
import { lookupEcoBookMoves } from '../../utils/ecoBook';
import {
  isTauriRuntime,
  pickPolyglotBookFile,
  probePolyglotBook,
} from '../../services/tauriBridge';

const lichessCache = new Map();

function formatGamesCount(n) {
  if (!n) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(n);
}

function uciToSan(fen, uci) {
  if (!fen || !uci || uci.length < 4) return uci;
  try {
    const c = new Chess(fen);
    const res = c.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4] || undefined,
    });
    return res ? res.san : uci;
  } catch {
    return uci;
  }
}

function fileBasename(p) {
  if (!p) return '';
  return p.split(/[\\/]/).pop() || p;
}

const OpeningExplorer = React.memo(function OpeningExplorer({
  currentFen,
  source,
  onHoverPvMove,
  onLeavePv,
  onPlayPvMoves,
}) {
  // Local Polyglot .bin book state
  const [polyglotPath, setPolyglotPath] = useState(
    () => localStorage.getItem('aris_polyglot_book_path') || ''
  );
  const [polyglotMoves, setPolyglotMoves] = useState([]);
  const [polyglotError, setPolyglotError] = useState('');
  const [polyglotLoading, setPolyglotLoading] = useState(false);

  // Lichess Explorer (Masters / Lichess DB) state
  const [lichessDb, setLichessDb] = useState('masters'); // 'masters' | 'lichess'
  const [lichessToken, setLichessToken] = useState(
    () => localStorage.getItem('aris_lichess_token') || ''
  );
  const [tokenDraft, setTokenDraft] = useState('');
  const [showTokenInput, setShowTokenInput] = useState(false);
  const [lichessMoves, setLichessMoves] = useState([]);
  const [lichessOpening, setLichessOpening] = useState('');
  const [lichessStatus, setLichessStatus] = useState('idle'); // 'idle' | 'loading' | 'auth' | 'error'
  const [lichessError, setLichessError] = useState('');
  const abortRef = useRef(null);

  // 1. Instant offline ECO book continuations
  const ecoMoves = useMemo(
    () => (source === 'eco' ? lookupEcoBookMoves(currentFen) : []),
    [source, currentFen]
  );

  // 2. Native Rust Polyglot .bin probe
  useEffect(() => {
    if (source !== 'polyglot' || !polyglotPath || !currentFen) {
      setPolyglotMoves([]);
      setPolyglotError('');
      return;
    }
    if (!isTauriRuntime()) {
      setPolyglotMoves([]);
      setPolyglotError('Polyglot .bin lookup requires the desktop app.');
      return;
    }

    let active = true;
    setPolyglotLoading(true);
    setPolyglotError('');

    probePolyglotBook(polyglotPath, currentFen)
      .then((rows) => {
        if (!active) return;
        const mapped = (rows || []).map((r) => ({
          uci: r.uci,
          san: uciToSan(currentFen, r.uci),
          weight: r.weight,
          percent: r.percent,
        }));
        setPolyglotMoves(mapped);
        setPolyglotLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setPolyglotMoves([]);
        setPolyglotError(String(err));
        setPolyglotLoading(false);
      });

    return () => {
      active = false;
    };
  }, [source, polyglotPath, currentFen]);

  // 3. Online Lichess Explorer (Masters / Lichess DB) with caching & optional Bearer token
  useEffect(() => {
    if (source !== 'lichess' || !currentFen) return;

    const cacheKey = `${lichessDb}|${currentFen}`;
    const cached = lichessCache.get(cacheKey);
    if (cached) {
      setLichessMoves(cached.moves);
      setLichessOpening(cached.opening);
      setLichessStatus('idle');
      setLichessError('');
      return;
    }

    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setLichessStatus('loading');
    setLichessError('');

    const timer = setTimeout(async () => {
      try {
        const base =
          lichessDb === 'masters'
            ? 'https://explorer.lichess.ovh/masters?topGames=0&moves=10'
            : 'https://explorer.lichess.ovh/lichess?variant=standard&speeds=blitz,rapid,classical&ratings=1600,1800,2000,2200,2500&topGames=0&recentGames=0&moves=10';
        const url = `${base}&fen=${encodeURIComponent(currentFen)}`;
        const headers = { Accept: 'application/json' };
        if (lichessToken.trim()) {
          headers.Authorization = `Bearer ${lichessToken.trim()}`;
        }

        const res = await fetch(url, { headers, signal: controller.signal });
        if (res.status === 401 || res.status === 403) {
          setLichessMoves([]);
          setLichessOpening('');
          setLichessStatus('auth');
          setLichessError('Lichess Explorer requires a free Personal Access Token.');
          return;
        }
        if (res.status === 429) {
          setLichessStatus('error');
          setLichessError('Rate limited by Lichess — pause briefly and retry.');
          return;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        const moves = (data.moves || []).map((m) => {
          const total = (m.white || 0) + (m.draws || 0) + (m.black || 0);
          const denom = total || 1;
          return {
            uci: m.uci,
            san: m.san || uciToSan(currentFen, m.uci),
            total,
            whitePct: Math.round(((m.white || 0) / denom) * 100),
            drawPct: Math.round(((m.draws || 0) / denom) * 100),
            blackPct: Math.round(((m.black || 0) / denom) * 100),
          };
        });
        const opName = data.opening ? `${data.opening.name} · ${data.opening.eco}` : '';
        lichessCache.set(cacheKey, { moves, opening: opName });
        if (lichessCache.size > 400) {
          lichessCache.delete(lichessCache.keys().next().value);
        }
        setLichessMoves(moves);
        setLichessOpening(opName);
        setLichessStatus('idle');
      } catch (err) {
        if (err?.name === 'AbortError') return;
        setLichessStatus('error');
        setLichessError('Offline or unreachable.');
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, lichessDb, currentFen, lichessToken]);

  const handlePickPolyglot = async () => {
    try {
      const picked = await pickPolyglotBookFile();
      if (!picked) return;
      setPolyglotPath(picked);
      localStorage.setItem('aris_polyglot_book_path', picked);
    } catch {
      /* ignore cancel */
    }
  };

  const handleClearPolyglot = () => {
    setPolyglotPath('');
    setPolyglotMoves([]);
    setPolyglotError('');
    localStorage.removeItem('aris_polyglot_book_path');
  };

  const handleSaveToken = (e) => {
    e.preventDefault();
    const cleaned = tokenDraft.trim();
    setLichessToken(cleaned);
    if (cleaned) localStorage.setItem('aris_lichess_token', cleaned);
    else localStorage.removeItem('aris_lichess_token');
    lichessCache.clear();
    setTokenDraft('');
    setShowTokenInput(false);
  };

  // ── Render: Built-in Expanded ECO Book ────────────────────────────────────
  if (source === 'eco') {
    return (
      <div className="aris-book-scroll" onMouseLeave={onLeavePv}>
        {ecoMoves.length === 0 ? (
          <div className="aris-book-empty">
            <span>Out of built-in ECO book</span>
            <span className="aris-book-empty-sub">
              Switch to .bin for a local Polyglot book or Lichess DB.
            </span>
          </div>
        ) : (
          <div className="aris-book-list">
            {ecoMoves.map((m) => (
              <button
                key={m.uci}
                type="button"
                className="aris-book-row"
                onMouseEnter={() => onHoverPvMove?.([m.uci], 0)}
                onClick={() => onPlayPvMoves?.([m.uci], 0)}
                title={`${m.san} · ${m.openingName} (${m.eco})`}
              >
                <span className="aris-book-san">{m.san}</span>
                <span className="aris-book-label aris-truncate">{m.openingName}</span>
                <span className="aris-book-share">{m.pct}%</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // ── Render: Local Polyglot .bin Book ──────────────────────────────────────
  if (source === 'polyglot') {
    return (
      <div className="aris-book-scroll" onMouseLeave={onLeavePv}>
        <div className="aris-book-toolbar">
          <span className="aris-book-file aris-truncate" title={polyglotPath || 'No book selected'}>
            {polyglotPath ? fileBasename(polyglotPath) : 'No .bin book loaded'}
          </span>
          <div className="aris-book-toolbar-actions">
            <button
              type="button"
              className="aris-pv-cycle-btn"
              onClick={handlePickPolyglot}
              title="Choose a Polyglot .bin opening book"
            >
              {polyglotPath ? 'Change' : 'Open .bin'}
            </button>
            {polyglotPath && (
              <button
                type="button"
                className="aris-side-mini-btn"
                onClick={handleClearPolyglot}
                title="Unload book"
                aria-label="Unload Polyglot book"
              >
                <Icon name="close" size={11} />
              </button>
            )}
          </div>
        </div>

        {polyglotError ? (
          <div className="aris-book-empty">
            <span>{polyglotError}</span>
          </div>
        ) : !polyglotPath ? (
          <div className="aris-book-empty">
            <span>Load any Polyglot (.bin) book</span>
            <span className="aris-book-empty-sub">
              Instant offline binary search · supports Cerebellum, Perfect, Komodo, GM2001.
            </span>
          </div>
        ) : polyglotLoading ? (
          <div className="aris-book-empty">
            <span>Searching book…</span>
          </div>
        ) : polyglotMoves.length === 0 ? (
          <div className="aris-book-empty">
            <span>Position not in {fileBasename(polyglotPath)}</span>
          </div>
        ) : (
          <div className="aris-book-list">
            {polyglotMoves.map((m) => (
              <button
                key={m.uci}
                type="button"
                className="aris-book-row polyglot"
                onMouseEnter={() => onHoverPvMove?.([m.uci], 0)}
                onClick={() => onPlayPvMoves?.([m.uci], 0)}
                title={`${m.san} · Weight ${m.weight} (${m.percent}%)`}
              >
                <span className="aris-book-san">{m.san}</span>
                <div className="aris-book-bar-track">
                  <div
                    className="aris-book-bar-fill"
                    style={{ width: `${Math.max(4, Math.min(100, m.percent))}%` }}
                  />
                </div>
                <span className="aris-book-share">{m.percent.toFixed(0)}%</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // ── Render: Lichess Masters / Lichess DB ──────────────────────────────────
  return (
    <div className="aris-book-scroll" onMouseLeave={onLeavePv}>
      <div className="aris-book-toolbar">
        <div className="aris-book-subseg" role="tablist" aria-label="Lichess database">
          <button
            type="button"
            className={`aris-book-subseg-btn ${lichessDb === 'masters' ? 'active' : ''}`}
            onClick={() => setLichessDb('masters')}
          >
            Masters
          </button>
          <button
            type="button"
            className={`aris-book-subseg-btn ${lichessDb === 'lichess' ? 'active' : ''}`}
            onClick={() => setLichessDb('lichess')}
          >
            Lichess
          </button>
        </div>
        <button
          type="button"
          className="aris-pv-cycle-btn"
          onClick={() => {
            setTokenDraft(lichessToken);
            setShowTokenInput((v) => !v);
          }}
          title="Configure optional Lichess Personal Access Token"
        >
          {lichessToken ? 'Token ✓' : 'Token'}
        </button>
      </div>

      {(showTokenInput || lichessStatus === 'auth') && (
        <form className="aris-book-token-form" onSubmit={handleSaveToken}>
          <input
            type="password"
            className="aris-book-token-input"
            placeholder="Paste Lichess token (lip_…)"
            value={tokenDraft}
            onChange={(e) => setTokenDraft(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="aris-pv-cycle-btn">
            Save
          </button>
        </form>
      )}

      {lichessOpening && (
        <div className="aris-book-subopening aris-truncate" title={lichessOpening}>
          {lichessOpening}
        </div>
      )}

      {lichessStatus === 'loading' ? (
        <div className="aris-book-empty">
          <span>Querying {lichessDb === 'masters' ? 'Masters' : 'Lichess'} DB…</span>
        </div>
      ) : lichessStatus === 'auth' ? (
        <div className="aris-book-empty">
          <span>{lichessError}</span>
          <span className="aris-book-empty-sub">
            Create one at lichess.org → Preferences → API access tokens.
          </span>
        </div>
      ) : lichessStatus === 'error' ? (
        <div className="aris-book-empty">
          <span>{lichessError}</span>
        </div>
      ) : lichessMoves.length === 0 ? (
        <div className="aris-book-empty">
          <span>No games in {lichessDb === 'masters' ? 'Masters' : 'Lichess'} DB</span>
        </div>
      ) : (
        <div className="aris-book-list">
          {lichessMoves.map((m) => (
            <button
              key={m.uci}
              type="button"
              className="aris-book-row wdl"
              onMouseEnter={() => onHoverPvMove?.([m.uci], 0)}
              onClick={() => onPlayPvMoves?.([m.uci], 0)}
              title={`${m.san} · ${m.total.toLocaleString()} games (${m.whitePct}% W · ${m.drawPct}% D · ${m.blackPct}% B)`}
            >
              <span className="aris-book-san">{m.san}</span>
              <span className="aris-book-count">{formatGamesCount(m.total)}</span>
              <div className="aris-wdl-bar" aria-label={`${m.whitePct}% White, ${m.drawPct}% Draw, ${m.blackPct}% Black`}>
                {m.whitePct > 0 && (
                  <span className="aris-wdl-w" style={{ width: `${m.whitePct}%` }}>
                    {m.whitePct >= 22 ? `${m.whitePct}` : ''}
                  </span>
                )}
                {m.drawPct > 0 && (
                  <span className="aris-wdl-d" style={{ width: `${m.drawPct}%` }}>
                    {m.drawPct >= 22 ? `${m.drawPct}` : ''}
                  </span>
                )}
                {m.blackPct > 0 && (
                  <span className="aris-wdl-b" style={{ width: `${m.blackPct}%` }}>
                    {m.blackPct >= 22 ? `${m.blackPct}` : ''}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

export default OpeningExplorer;
