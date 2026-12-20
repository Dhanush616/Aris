import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Icon } from '../Icons';
import { getPieceDataUrl, loadPieceImages } from '../UI/chessPieces';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const WHITE_PIECES = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP'];
const BLACK_PIECES = ['bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];

function parseBoardFromFen(fen) {
  const map = {};
  const placement = (fen || START_FEN).split(' ')[0] || '';
  const ranks = placement.split('/');
  for (let r = 0; r < 8 && r < ranks.length; r++) {
    let f = 0;
    for (const ch of ranks[r]) {
      if (ch >= '1' && ch <= '8') {
        f += parseInt(ch, 10);
      } else if (f < 8) {
        const isWhite = ch === ch.toUpperCase();
        const key = `${isWhite ? 'w' : 'b'}${ch.toUpperCase()}`;
        map[`${FILES[f]}${8 - r}`] = key;
        f += 1;
      }
    }
  }
  return map;
}

function parseMetaFromFen(fen) {
  const parts = (fen || START_FEN).split(' ');
  const turn = parts[1] === 'b' ? 'b' : 'w';
  const cStr = parts[2] || '-';
  return {
    turn,
    castling: {
      K: cStr.includes('K'),
      Q: cStr.includes('Q'),
      k: cStr.includes('k'),
      q: cStr.includes('q'),
    },
  };
}

function buildFen(boardMap, turn, castling) {
  const rows = [];
  for (let r = 8; r >= 1; r--) {
    let empty = 0;
    let row = '';
    for (let f = 0; f < 8; f++) {
      const key = boardMap[`${FILES[f]}${r}`];
      if (!key) {
        empty += 1;
      } else {
        if (empty > 0) {
          row += String(empty);
          empty = 0;
        }
        const letter = key[1];
        row += key[0] === 'w' ? letter.toUpperCase() : letter.toLowerCase();
      }
    }
    if (empty > 0) row += String(empty);
    rows.push(row);
  }

  // Only emit castling rights when the relevant King and Rook are on their home squares
  let cStr = '';
  if (castling.K && boardMap.e1 === 'wK' && boardMap.h1 === 'wR') cStr += 'K';
  if (castling.Q && boardMap.e1 === 'wK' && boardMap.a1 === 'wR') cStr += 'Q';
  if (castling.k && boardMap.e8 === 'bK' && boardMap.h8 === 'bR') cStr += 'k';
  if (castling.q && boardMap.e8 === 'bK' && boardMap.a8 === 'bR') cStr += 'q';

  return `${rows.join('/')} ${turn} ${cStr || '-'} - 0 1`;
}

function detectCheckState(boardMap, castling) {
  let wKings = 0;
  let bKings = 0;
  for (const key of Object.values(boardMap)) {
    if (key === 'wK') wKings += 1;
    else if (key === 'bK') bKings += 1;
  }
  if (wKings !== 1 || bKings !== 1) return { wInCheck: false, bInCheck: false };

  let wInCheck = false;
  let bInCheck = false;
  try {
    wInCheck = new Chess(buildFen(boardMap, 'w', castling)).inCheck();
  } catch {
    /* ignore */
  }
  try {
    bInCheck = new Chess(buildFen(boardMap, 'b', castling)).inCheck();
  } catch {
    /* ignore */
  }
  return { wInCheck, bInCheck };
}

function validatePosition(boardMap, fen, turn, checkState) {
  const counts = {
    wK: 0, wQ: 0, wR: 0, wB: 0, wN: 0, wP: 0,
    bK: 0, bQ: 0, bR: 0, bB: 0, bN: 0, bP: 0,
  };
  let wTotal = 0;
  let bTotal = 0;

  for (const [sq, key] of Object.entries(boardMap)) {
    if (key in counts) counts[key] += 1;
    if (key[0] === 'w') wTotal += 1;
    else if (key[0] === 'b') bTotal += 1;
    if ((key === 'wP' || key === 'bP') && (sq[1] === '1' || sq[1] === '8')) {
      return { valid: false, reason: 'Pawns cannot be on the 1st or 8th rank' };
    }
  }

  if (counts.wK !== 1) {
    return { valid: false, reason: counts.wK === 0 ? 'Place a White King' : 'Only one White King allowed' };
  }
  if (counts.bK !== 1) {
    return { valid: false, reason: counts.bK === 0 ? 'Place a Black King' : 'Only one Black King allowed' };
  }
  if (counts.wP > 8 || counts.bP > 8) {
    return { valid: false, reason: 'Max 8 pawns per side' };
  }
  if (wTotal > 16 || bTotal > 16) {
    return { valid: false, reason: 'Max 16 pieces per side' };
  }

  // Promotion budget: extra promoted pieces cannot exceed missing pawns
  const wExtra =
    Math.max(0, counts.wQ - 1) +
    Math.max(0, counts.wR - 2) +
    Math.max(0, counts.wB - 2) +
    Math.max(0, counts.wN - 2);
  if (wExtra > 8 - counts.wP) {
    return { valid: false, reason: 'Too many White pieces for remaining pawns' };
  }
  const bExtra =
    Math.max(0, counts.bQ - 1) +
    Math.max(0, counts.bR - 2) +
    Math.max(0, counts.bB - 2) +
    Math.max(0, counts.bN - 2);
  if (bExtra > 8 - counts.bP) {
    return { valid: false, reason: 'Too many Black pieces for remaining pawns' };
  }

  // Non-adjacent kings check
  const wKingSq = Object.keys(boardMap).find((sq) => boardMap[sq] === 'wK');
  const bKingSq = Object.keys(boardMap).find((sq) => boardMap[sq] === 'bK');
  if (wKingSq && bKingSq) {
    const df = Math.abs(wKingSq.charCodeAt(0) - bKingSq.charCodeAt(0));
    const dr = Math.abs(parseInt(wKingSq[1], 10) - parseInt(bKingSq[1], 10));
    if (df <= 1 && dr <= 1) {
      return { valid: false, reason: 'Kings cannot be adjacent' };
    }
  }

  if (checkState?.wInCheck && checkState?.bInCheck) {
    return { valid: false, reason: 'Both kings cannot be in check' };
  }

  try {
    const c = new Chess(fen);
    // Ensure the side NOT to move is not already in check (illegal position for UCI engines)
    const oppTurn = turn === 'w' ? 'b' : 'w';
    const flippedFen = fen.replace(` ${turn} `, ` ${oppTurn} `);
    try {
      const oppChess = new Chess(flippedFen);
      if (oppChess.inCheck()) {
        return { valid: false, reason: 'Side not to move cannot be in check' };
      }
    } catch {
      return { valid: false, reason: 'Side not to move cannot be in check' };
    }
    return { valid: true, fen: c.fen(), isGameOver: c.isGameOver(), reason: 'Valid position' };
  } catch {
    return { valid: false, reason: 'Invalid chess position' };
  }
}

export default function BoardEditorModal({
  isOpen,
  initialFen,
  boardColors,
  onClose,
  onApplyPosition,
  onPlayFromPosition,
}) {
  const [boardMap, setBoardMap] = useState(() => parseBoardFromFen(initialFen));
  const [turn, setTurn] = useState(() => parseMetaFromFen(initialFen).turn);
  const [castling, setCastling] = useState(() => parseMetaFromFen(initialFen).castling);
  const [flipped, setFlipped] = useState(false);
  const [tool, setTool] = useState('pointer'); // 'pointer' | 'eraser' | 'wK'..'bP'
  const [copied, setCopied] = useState(false);

  const boardMapRef = useRef(boardMap);
  boardMapRef.current = boardMap;
  const turnRef = useRef(turn);
  turnRef.current = turn;
  const castlingRef = useRef(castling);
  castlingRef.current = castling;

  const undoStackRef = useRef([]);
  const redoStackRef = useRef([]);
  const [canUndo, setCanUndo] = useState(false);

  const pushHistory = useCallback(() => {
    undoStackRef.current.push({
      boardMap: { ...boardMapRef.current },
      turn: turnRef.current,
      castling: { ...castlingRef.current },
    });
    if (undoStackRef.current.length > 60) {
      undoStackRef.current.shift();
    }
    redoStackRef.current = [];
    setCanUndo(true);
  }, []);

  const handleUndo = useCallback(() => {
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    redoStackRef.current.push({
      boardMap: { ...boardMapRef.current },
      turn: turnRef.current,
      castling: { ...castlingRef.current },
    });
    setBoardMap(prev.boardMap);
    setTurn(prev.turn);
    setCastling(prev.castling);
    setCanUndo(undoStackRef.current.length > 0);
  }, []);

  const handleRedo = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current.push({
      boardMap: { ...boardMapRef.current },
      turn: turnRef.current,
      castling: { ...castlingRef.current },
    });
    setBoardMap(next.boardMap);
    setTurn(next.turn);
    setCastling(next.castling);
    setCanUndo(true);
  }, []);

  const canvasRef = useRef(null);
  const imagesRef = useRef(null);
  const dragRef = useRef({
    active: false,
    mode: null, // 'move' | 'paint' | 'erase'
    fromSq: null,
    pieceKey: null,
    x: 0,
    y: 0,
    lastPaintedSq: null,
  });

  const checkState = useMemo(
    () => detectCheckState(boardMap, castling),
    [boardMap, castling]
  );
  // Automatically switch Side to Move whenever one King is in check (the only legal turn)
  const forcedTurn =
    checkState.wInCheck && !checkState.bInCheck
      ? 'w'
      : checkState.bInCheck && !checkState.wInCheck
      ? 'b'
      : null;
  const effectiveTurn = forcedTurn || turn;

  const fen = useMemo(
    () => buildFen(boardMap, effectiveTurn, castling),
    [boardMap, effectiveTurn, castling]
  );
  const validation = useMemo(
    () => validatePosition(boardMap, fen, effectiveTurn, checkState),
    [boardMap, fen, effectiveTurn, checkState]
  );

  // Draw the 8x8 setup board canvas
  const drawEditorBoard = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const side = 328;
    if (canvas.width !== Math.round(side * dpr)) {
      canvas.width = Math.round(side * dpr);
      canvas.height = Math.round(side * dpr);
    }
    const sqSize = side / 8;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, side, side);

    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? boardColors.light : boardColors.dark;
        ctx.fillRect(c * sqSize, r * sqSize, sqSize, sqSize);
      }
    }

    // Subtle edge coordinates
    ctx.font = '600 9px "JetBrains Mono", ui-monospace, monospace';
    for (let i = 0; i < 8; i++) {
      const rankLabel = flipped ? String(i + 1) : String(8 - i);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(20,20,22,0.62)' : 'rgba(245,245,247,0.7)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(rankLabel, 3, i * sqSize + 2);

      const fileLabel = flipped ? FILES[7 - i] : FILES[i];
      ctx.fillStyle = (7 + i) % 2 === 0 ? 'rgba(20,20,22,0.62)' : 'rgba(245,245,247,0.7)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(fileLabel, (i + 1) * sqSize - 3, side - 2);
    }

    const imgs = imagesRef.current;
    const drag = dragRef.current;
    if (imgs) {
      const pad = sqSize * 0.06;
      const pSize = sqSize - pad * 2;
      for (const [sq, key] of Object.entries(boardMap)) {
        if (drag.active && drag.mode === 'move' && drag.fromSq === sq) continue;
        const img = imgs[key];
        if (!img) continue;
        const f = sq.charCodeAt(0) - 97;
        const rk = parseInt(sq[1], 10) - 1;
        const col = flipped ? 7 - f : f;
        const row = flipped ? rk : 7 - rk;
        ctx.drawImage(img, col * sqSize + pad, row * sqSize + pad, pSize, pSize);
      }

      if (drag.active && drag.mode === 'move' && drag.pieceKey && imgs[drag.pieceKey]) {
        const dragSize = sqSize * 1.05;
        ctx.drawImage(
          imgs[drag.pieceKey],
          drag.x - dragSize / 2,
          drag.y - dragSize / 2,
          dragSize,
          dragSize
        );
      }
    }

    ctx.restore();
  };

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    loadPieceImages().then((imgs) => {
      if (!active) return;
      imagesRef.current = imgs;
      drawEditorBoard();
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) drawEditorBoard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, boardMap, flipped, boardColors]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        handleUndo();
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        e.stopPropagation();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, handleUndo, handleRedo]);

  if (!isOpen) return null;

  const pointerToSquare = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return { sq: null, x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) {
      return { sq: null, x, y };
    }
    const col = Math.floor((x / rect.width) * 8);
    const row = Math.floor((y / rect.height) * 8);
    const f = flipped ? 7 - col : col;
    const rk = flipped ? row + 1 : 8 - row;
    return { sq: `${FILES[f]}${rk}`, x, y };
  };

  const placePiece = (sq, pieceKey, toggleIfSame = false) => {
    if (!sq) return;
    setBoardMap((prev) => {
      const next = { ...prev };
      if (!pieceKey) {
        delete next[sq];
        return next;
      }
      if (toggleIfSame && next[sq] === pieceKey) {
        delete next[sq];
        return next;
      }
      // Keep at most one White King and one Black King automatically
      if (pieceKey === 'wK' || pieceKey === 'bK') {
        for (const [k, v] of Object.entries(next)) {
          if (v === pieceKey) delete next[k];
        }
      }
      next[sq] = pieceKey;
      return next;
    });
  };

  const handlePointerDown = (e) => {
    const { sq, x, y } = pointerToSquare(e);
    if (!sq) return;

    // Right-click always erases the clicked square
    if (e.button === 2) {
      if (boardMap[sq]) {
        pushHistory();
        placePiece(sq, null);
      }
      return;
    }
    if (e.button !== 0) return;

    const drag = dragRef.current;
    if (tool === 'eraser') {
      pushHistory();
      drag.active = true;
      drag.mode = 'erase';
      drag.lastPaintedSq = sq;
      e.currentTarget.setPointerCapture(e.pointerId);
      placePiece(sq, null);
      return;
    }

    if (tool === 'pointer') {
      const existing = boardMap[sq];
      if (!existing) return;
      drag.active = true;
      drag.mode = 'move';
      drag.fromSq = sq;
      drag.pieceKey = existing;
      drag.x = x;
      drag.y = y;
      e.currentTarget.setPointerCapture(e.pointerId);
      drawEditorBoard();
      return;
    }

    // Piece brush mode: place/toggle piece and allow drag-painting
    pushHistory();
    drag.active = true;
    drag.mode = 'paint';
    drag.pieceKey = tool;
    drag.lastPaintedSq = sq;
    e.currentTarget.setPointerCapture(e.pointerId);
    placePiece(sq, tool, true);
  };

  const handlePointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag.active) return;
    const { sq, x, y } = pointerToSquare(e);

    if (drag.mode === 'move') {
      drag.x = x;
      drag.y = y;
      drawEditorBoard();
      return;
    }

    if (sq && sq !== drag.lastPaintedSq) {
      drag.lastPaintedSq = sq;
      if (drag.mode === 'erase') placePiece(sq, null);
      else if (drag.mode === 'paint') placePiece(sq, drag.pieceKey, false);
    }
  };

  const handlePointerUp = (e) => {
    const drag = dragRef.current;
    if (!drag.active) return;
    const { sq } = pointerToSquare(e);

    if (drag.mode === 'move') {
      const fromSq = drag.fromSq;
      const key = drag.pieceKey;
      drag.active = false;
      drag.mode = null;
      drag.fromSq = null;
      drag.pieceKey = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (sq === fromSq) {
        drawEditorBoard();
        return;
      }
      pushHistory();
      setBoardMap((prev) => {
        const next = { ...prev };
        delete next[fromSq];
        if (sq) {
          if (key === 'wK' || key === 'bK') {
            for (const [k, v] of Object.entries(next)) {
              if (v === key) delete next[k];
            }
          }
          next[sq] = key;
        }
        return next;
      });
      return;
    }

    drag.active = false;
    drag.mode = null;
    drag.lastPaintedSq = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const applyStartPos = () => {
    pushHistory();
    setBoardMap(parseBoardFromFen(START_FEN));
    setTurn('w');
    setCastling({ K: true, Q: true, k: true, q: true });
  };

  const applyClearBoard = () => {
    pushHistory();
    setBoardMap({});
    setCastling({ K: false, Q: false, k: false, q: false });
  };

  const handleCopyFen = () => {
    navigator.clipboard?.writeText(fen).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="aris-modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="aris-sheet aris-editor-sheet" onClick={(e) => e.stopPropagation()}>
        <header className="aris-sheet-header">
          <h2 className="aris-sheet-title">Board Setup</h2>
          <button
            type="button"
            className="aris-sheet-close"
            onClick={onClose}
            aria-label="Close board setup"
          >
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="aris-editor-grid">
          {/* Left: Interactive 8x8 Canvas */}
          <div className="aris-editor-board-col">
            <canvas
              ref={canvasRef}
              className="aris-editor-canvas"
              style={{ width: '328px', height: '328px' }}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
            <div className="aris-editor-quick-row">
              <button
                type="button"
                className="aris-btn-secondary compact"
                disabled={!canUndo}
                onClick={handleUndo}
                title="Undo (Ctrl+Z)"
              >
                Undo
              </button>
              <button type="button" className="aris-btn-secondary compact" onClick={applyStartPos}>
                Start Pos
              </button>
              <button
                type="button"
                className="aris-btn-secondary compact"
                onClick={applyClearBoard}
              >
                Clear
              </button>
              <button
                type="button"
                className="aris-btn-secondary compact"
                onClick={() => setFlipped((f) => !f)}
              >
                Flip
              </button>
            </div>
          </div>

          {/* Right: Piece Palette & Position Controls */}
          <div className="aris-editor-controls-col">
            <div className="aris-field-col">
              <span className="aris-side-heading">Tools &amp; Pieces</span>
              <div className="aris-editor-tools-row">
                <button
                  type="button"
                  className={`aris-editor-tool-btn ${tool === 'pointer' ? 'active' : ''}`}
                  onClick={() => setTool('pointer')}
                  title="Drag pieces to move (drag off board to remove)"
                >
                  <Icon name="pointer" size={14} />
                  <span>Move</span>
                </button>
                <button
                  type="button"
                  className={`aris-editor-tool-btn ${tool === 'eraser' ? 'active' : ''}`}
                  onClick={() => setTool('eraser')}
                  title="Click or drag to erase pieces (or right-click any square)"
                >
                  <Icon name="eraser" size={14} />
                  <span>Erase</span>
                </button>
              </div>

              <div className="aris-editor-palette">
                {[...WHITE_PIECES, ...BLACK_PIECES].map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={`aris-editor-piece-btn ${tool === key ? 'active' : ''}`}
                    onClick={() => setTool(key)}
                    title={`Place ${key[0] === 'w' ? 'White' : 'Black'} ${key[1]}`}
                  >
                    <img src={getPieceDataUrl(key)} alt={key} draggable={false} />
                  </button>
                ))}
              </div>
            </div>

            <div className="aris-field-col">
              <div className="aris-editor-fen-head">
                <span className="aris-side-heading">Side to Move</span>
                {forcedTurn && (
                  <span className="aris-mono-muted">
                    Auto · {forcedTurn === 'w' ? 'White' : 'Black'} in check
                  </span>
                )}
              </div>
              <div className="aris-seg-full">
                <button
                  type="button"
                  className={`aris-seg-full-btn ${effectiveTurn === 'w' ? 'active' : ''}`}
                  disabled={forcedTurn === 'b'}
                  onClick={() => {
                    if (turn !== 'w') {
                      pushHistory();
                      setTurn('w');
                    }
                  }}
                >
                  White
                </button>
                <button
                  type="button"
                  className={`aris-seg-full-btn ${effectiveTurn === 'b' ? 'active' : ''}`}
                  disabled={forcedTurn === 'w'}
                  onClick={() => {
                    if (turn !== 'b') {
                      pushHistory();
                      setTurn('b');
                    }
                  }}
                >
                  Black
                </button>
              </div>
            </div>

            <div className="aris-field-col">
              <span className="aris-side-heading">Castling</span>
              <div className="aris-editor-castle-row">
                {[
                  { key: 'K', label: 'W O-O' },
                  { key: 'Q', label: 'W O-O-O' },
                  { key: 'k', label: 'B O-O' },
                  { key: 'q', label: 'B O-O-O' },
                ].map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    className={`aris-time-pill ${castling[c.key] ? 'active' : ''}`}
                    onClick={() => {
                      pushHistory();
                      setCastling((prev) => ({ ...prev, [c.key]: !prev[c.key] }));
                    }}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="aris-editor-fen-box">
              <div className="aris-editor-fen-head">
                <span className={`aris-editor-valid ${validation.valid ? 'ok' : 'err'}`}>
                  {validation.reason}
                </span>
                <button
                  type="button"
                  className={`aris-copy-btn ${copied ? 'copied' : ''}`}
                  onClick={handleCopyFen}
                >
                  {copied ? 'Copied' : 'Copy FEN'}
                </button>
              </div>
              <div className="aris-editor-fen-text" title={fen}>
                {fen}
              </div>
            </div>
          </div>
        </div>

        <footer className="aris-sheet-footer">
          <button type="button" className="aris-btn-ghost-muted" onClick={onClose}>
            Cancel
          </button>
          {onPlayFromPosition && (
            <button
              type="button"
              className="aris-btn-secondary"
              disabled={!validation.valid || validation.isGameOver}
              title={
                validation.isGameOver
                  ? 'Position is already checkmate or stalemate'
                  : 'Practice this position against an engine'
              }
              onClick={() => {
                if (!validation.valid || validation.isGameOver) return;
                onClose();
                onPlayFromPosition(validation.fen);
              }}
            >
              Play vs Engine
            </button>
          )}
          <button
            type="button"
            className="aris-btn-primary"
            disabled={!validation.valid}
            onClick={() => {
              if (!validation.valid) return;
              onApplyPosition({
                kind: 'fen',
                fen: validation.fen,
                name: 'Custom Position',
              });
              onClose();
            }}
          >
            Analyze Position
          </button>
        </footer>
      </div>
    </div>
  );
}
