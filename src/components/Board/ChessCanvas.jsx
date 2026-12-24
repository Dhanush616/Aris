import React, { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { getPieceKey, loadPieceImages } from '../UI/chessPieces';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const LAST_MOVE_WASH = 'rgba(255, 214, 10, 0.22)';
const PREVIEW_MOVE_WASH = 'rgba(10, 132, 255, 0.28)';
const SELECTED_WASH = 'rgba(10, 132, 255, 0.24)';

function resolveDrawColor(e) {
  if (e.shiftKey) return '#FF453A'; // Red
  if (e.altKey) return '#0A84FF'; // Blue
  if (e.ctrlKey || e.metaKey) return '#FFD60A'; // Yellow
  return '#30D158'; // Green (default)
}

function squareToCoords(sq, flipped) {
  const file = sq.charCodeAt(0) - 97;
  const rank = parseInt(sq[1], 10) - 1;
  return {
    col: flipped ? 7 - file : file,
    row: flipped ? rank : 7 - rank,
  };
}

function coordsToSquare(col, row, flipped) {
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  const file = flipped ? 7 - col : col;
  const rank = flipped ? row + 1 : 8 - row;
  return `${FILES[file]}${rank}`;
}

function parseFenBoard(fen) {
  const board = {};
  const placement = (fen || '').split(' ')[0];
  if (!placement) return board;
  const ranks = placement.split('/');
  for (let r = 0; r < 8 && r < ranks.length; r++) {
    let f = 0;
    for (const ch of ranks[r]) {
      if (ch >= '1' && ch <= '8') {
        f += parseInt(ch, 10);
      } else {
        const isWhite = ch === ch.toUpperCase();
        board[`${FILES[f]}${8 - r}`] = {
          color: isWhite ? 'w' : 'b',
          type: ch.toLowerCase(),
        };
        f += 1;
      }
    }
  }
  return board;
}

function buildStraightArrowPath(ctx, x1, y1, x2, y2, sqSize, scale) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 4) return false;

  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;

  const startOffset = Math.min(sqSize * 0.2, len * 0.22);
  const endInset = sqSize * 0.05;
  const shaftHalfW = sqSize * (0.086 * scale);
  const headHalfW = sqSize * (0.205 * scale);
  const headLen = Math.min(sqSize * (0.295 * scale), (len - startOffset - endInset) * 0.56);

  const sx = x1 + ux * startOffset;
  const sy = y1 + uy * startOffset;
  const tx = x2 - ux * endInset;
  const ty = y2 - uy * endInset;
  const nx = tx - ux * headLen;
  const ny = ty - uy * headLen;

  const angle = Math.atan2(uy, ux);
  ctx.beginPath();
  ctx.arc(sx, sy, shaftHalfW, angle + Math.PI / 2, angle + (3 * Math.PI) / 2, false);
  ctx.lineTo(nx - px * shaftHalfW, ny - py * shaftHalfW);
  ctx.lineTo(nx - px * headHalfW, ny - py * headHalfW);
  ctx.lineTo(tx, ty);
  ctx.lineTo(nx + px * headHalfW, ny + py * headHalfW);
  ctx.lineTo(nx + px * shaftHalfW, ny + py * shaftHalfW);
  ctx.closePath();
  return true;
}

function buildKnightArrowPath(ctx, x1, y1, x2, y2, sqSize, scale) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  // Go 2 squares along the longer axis first, then turn 90° for 1 square
  const verticalFirst = Math.abs(dy) > Math.abs(dx);
  const ex = verticalFirst ? x1 : x2;
  const ey = verticalFirst ? y2 : y1;

  const len1 = Math.hypot(ex - x1, ey - y1);
  const len2 = Math.hypot(x2 - ex, y2 - ey);
  if (len1 < 4 || len2 < 4) return false;

  const u1x = (ex - x1) / len1;
  const u1y = (ey - y1) / len1;
  const u2x = (x2 - ex) / len2;
  const u2y = (y2 - ey) / len2;

  const w = sqSize * (0.086 * scale);
  const headHalfW = sqSize * (0.205 * scale);
  const headLen = sqSize * (0.295 * scale);
  const startOffset = sqSize * 0.2;
  const endInset = sqSize * 0.05;

  const sx = x1 + u1x * startOffset;
  const sy = y1 + u1y * startOffset;
  const tx = x2 - u2x * endInset;
  const ty = y2 - u2y * endInset;
  const nx = tx - u2x * headLen;
  const ny = ty - u2y * headLen;

  const eInX = ex + u2x * w - u1x * w;
  const eInY = ey + u2y * w - u1y * w;
  const eOutX = ex - u2x * w + u1x * w;
  const eOutY = ey - u2y * w + u1y * w;

  const aStart = Math.atan2(-u2y, -u2x);
  const aEnd = Math.atan2(u2y, u2x);
  const cross = u2x * u1y - u2y * u1x;
  const anticlockwise = cross < 0;

  const rIn = w * 0.45;
  const rOut = rIn + w * 2;

  ctx.beginPath();
  ctx.moveTo(sx + u2x * w, sy + u2y * w);
  ctx.arcTo(eInX, eInY, nx - u1x * w, ny - u1y * w, rIn);
  ctx.lineTo(nx - u1x * w, ny - u1y * w);
  ctx.lineTo(nx - u1x * headHalfW, ny - u1y * headHalfW);
  ctx.lineTo(tx, ty);
  ctx.lineTo(nx + u1x * headHalfW, ny + u1y * headHalfW);
  ctx.lineTo(nx + u1x * w, ny + u1y * w);
  ctx.arcTo(eOutX, eOutY, sx - u2x * w, sy - u2y * w, rOut);
  ctx.lineTo(sx - u2x * w, sy - u2y * w);
  ctx.arc(sx, sy, w, aStart, aEnd, anticlockwise);
  ctx.closePath();
  return true;
}

function drawTaperedArrow(
  ctx,
  x1,
  y1,
  x2,
  y2,
  sqSize,
  color,
  opacity,
  weightScale,
  isHovered = false,
  isThreat = false
) {
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  const isKnight =
    (Math.abs(dx - sqSize) < sqSize * 0.2 && Math.abs(dy - sqSize * 2) < sqSize * 0.2) ||
    (Math.abs(dx - sqSize * 2) < sqSize * 0.2 && Math.abs(dy - sqSize) < sqSize * 0.2);

  const scale = isHovered ? weightScale * 1.07 : weightScale;

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const built = isKnight
    ? buildKnightArrowPath(ctx, x1, y1, x2, y2, sqSize, scale)
    : buildStraightArrowPath(ctx, x1, y1, x2, y2, sqSize, scale);
  if (!built) {
    ctx.restore();
    return;
  }

  if (isThreat) {
    // Sleek hollow crimson threat arrow (distinct from solid candidate arrows)
    ctx.globalAlpha = 0.32;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = Math.max(2, sqSize * 0.036);
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.globalAlpha = isHovered ? Math.min(0.96, opacity + 0.14) : opacity;
  ctx.fillStyle = color;
  ctx.shadowColor = isHovered ? color : 'rgba(0, 0, 0, 0.28)';
  ctx.shadowBlur = isHovered ? 12 : 5;
  ctx.shadowOffsetY = isHovered ? 0 : 2;
  ctx.fill();

  if (isHovered) {
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.stroke();
  }
  ctx.restore();
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hitTestArrow(x, y, size, arrows, flipped) {
  if (!arrows || arrows.length === 0 || size <= 0) return -1;
  const sqSize = size / 8;
  const col = Math.floor((x / size) * 8);
  const row = Math.floor((y / size) * 8);
  const pointerSq = coordsToSquare(col, row, flipped);

  const metrics = arrows.map((arrow) => {
    if (
      !arrow?.startSquare ||
      !arrow?.endSquare ||
      arrow.isThreat ||
      pointerSq === arrow.startSquare
    ) {
      return null;
    }
    const from = squareToCoords(arrow.startSquare, flipped);
    const to = squareToCoords(arrow.endSquare, flipped);
    const x1 = (from.col + 0.5) * sqSize;
    const y1 = (from.row + 0.5) * sqSize;
    const x2 = (to.col + 0.5) * sqSize;
    const y2 = (to.row + 0.5) * sqSize;
    const wScale = arrow.weightScale ?? 1.0;
    const headHitR = Math.max(sqSize * 0.28, sqSize * 0.24 * wScale);
    const shaftHitR = Math.max(sqSize * 0.14, sqSize * 0.11 * wScale);

    const dCol = Math.abs(to.col - from.col);
    const dRow = Math.abs(to.row - from.row);
    const isKnight = (dCol === 1 && dRow === 2) || (dCol === 2 && dRow === 1);

    if (isKnight) {
      const verticalFirst = dRow > dCol;
      const ex = verticalFirst ? x1 : x2;
      const ey = verticalFirst ? y2 : y1;
      const headDist = Math.hypot(x - x2, y - y2);
      const shaftDist = Math.min(
        distToSegment(x, y, x1, y1, ex, ey),
        distToSegment(x, y, ex, ey, x2, y2)
      );
      return {
        isHeadHit: headDist <= headHitR,
        isShaftHit: shaftDist <= shaftHitR,
      };
    }

    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 4) return null;

    const ux = dx / len;
    const uy = dy / len;
    const relX = x - x1;
    const relY = y - y1;
    const proj = relX * ux + relY * uy;
    const perp = Math.abs(relX * -uy + relY * ux);
    const headLen = sqSize * (0.3 * wScale);
    return {
      isHeadHit:
        proj >= len - headLen - sqSize * 0.06 &&
        proj <= len + sqSize * 0.14 &&
        perp <= headHitR,
      isShaftHit: proj >= sqSize * 0.32 && proj < len - headLen && perp <= shaftHitR,
    };
  });

  // Pass 1: Arrowheads first (so collinear shorter arrows like e2->e3 remain clickable under e2->e4)
  for (let i = 0; i < metrics.length; i++) {
    if (metrics[i]?.isHeadHit) return i;
  }

  // Pass 2: Arrow shafts in PV priority order
  for (let i = 0; i < metrics.length; i++) {
    if (metrics[i]?.isShaftHit) return i;
  }

  return -1;
}

export const ChessCanvas = React.memo(function ChessCanvas({
  fen,
  previewState,
  lastMove,
  boardFlipped,
  boardColors,
  showCoordinates = true,
  smoothAnimations = true,
  arrows = [],
  interactive = true,
  allowedColor = null, // null = both sides, 'w' or 'b' in Play vs Engine
  voiceTargetSquare = null,
  clearDrawingsTick = 0,
  onMove,
  onWheelNavigate,
}) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const pieceImagesRef = useRef(null);
  const rafRef = useRef(0);
  const animRef = useRef(null); // { pieceKey, fromSq, toSq, startTime, duration }

  const interactionRef = useRef({
    selectedSq: null,
    legalTargets: new Map(),
    dragging: false,
    dragFrom: null,
    dragPiece: null,
    pointerX: 0,
    pointerY: 0,
    downX: 0,
    downY: 0,
    movedDuringDrag: false,
    hoveredArrowIdx: -1,
    // Right-click analysis drawings
    userHighlights: new Map(), // sq -> hex color
    userArrows: new Map(), // "from:to" -> { from, to, color }
    rightDrawing: false,
    rightStartSq: null,
    rightCurrSq: null,
    rightColor: '#30D158',
  });

  const [pendingPromotion, setPendingPromotion] = useState(null);

  const propsRef = useRef({
    fen,
    previewState,
    lastMove,
    boardFlipped,
    boardColors,
    showCoordinates,
    smoothAnimations,
    arrows,
    interactive,
    allowedColor,
    voiceTargetSquare,
  });
  propsRef.current = {
    fen,
    previewState,
    lastMove,
    boardFlipped,
    boardColors,
    showCoordinates,
    smoothAnimations,
    arrows,
    interactive,
    allowedColor,
    voiceTargetSquare,
  };

  const drawBoard = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const size = canvas.width / dpr;
    if (size <= 0) return;

    const sqSize = size / 8;
    const {
      fen: liveFen,
      previewState: preview,
      lastMove: liveLastMove,
      boardFlipped: flipped,
      boardColors: colors,
      showCoordinates: coordsVisible,
      arrows: liveArrows,
    } = propsRef.current;

    const activeFen = preview ? preview.fen : liveFen;
    const activeLastMove = preview ? preview.lastMove : liveLastMove;
    const isPreviewing = Boolean(preview);
    const boardMap = parseFenBoard(activeFen);
    const inter = interactionRef.current;

    // Check detection
    let checkKingSq = null;
    try {
      const c = new Chess(activeFen);
      if (c.inCheck()) {
        const turnColor = c.turn();
        for (const [sq, p] of Object.entries(boardMap)) {
          if (p.type === 'k' && p.color === turnColor) {
            checkKingSq = sq;
            break;
          }
        }
      }
    } catch {
      /* ignore */
    }

    // Active spring animation progress
    let animProgress = null;
    const anim = animRef.current;
    if (anim) {
      const elapsed = performance.now() - anim.startTime;
      const t = Math.min(1, elapsed / anim.duration);
      // Apple ease-out cubic-bezier approximation
      animProgress = 1 - Math.pow(1 - t, 3);
      if (t >= 1) {
        animRef.current = null;
        animProgress = null;
      }
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    // 1. 64 squares + washes
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const isLight = (row + col) % 2 === 0;
        const x = col * sqSize;
        const y = row * sqSize;
        ctx.fillStyle = isLight ? colors.light : colors.dark;
        ctx.fillRect(x, y, sqSize, sqSize);

        const sq = coordsToSquare(col, row, flipped);

        if (activeLastMove && (sq === activeLastMove.from || sq === activeLastMove.to)) {
          ctx.fillStyle = isPreviewing ? PREVIEW_MOVE_WASH : LAST_MOVE_WASH;
          ctx.fillRect(x, y, sqSize, sqSize);
        }

        if (!isPreviewing && inter.selectedSq === sq) {
          ctx.fillStyle = SELECTED_WASH;
          ctx.fillRect(x, y, sqSize, sqSize);
        }

        if (!isPreviewing && propsRef.current.voiceTargetSquare === sq) {
          ctx.save();
          ctx.fillStyle = 'rgba(10, 132, 255, 0.24)';
          ctx.fillRect(x, y, sqSize, sqSize);
          ctx.strokeStyle = 'rgba(10, 132, 255, 0.92)';
          ctx.lineWidth = Math.max(2.2, sqSize * 0.048);
          const inset = ctx.lineWidth / 2;
          ctx.strokeRect(x + inset, y + inset, sqSize - ctx.lineWidth, sqSize - ctx.lineWidth);
          ctx.restore();
        }

        // Right-click custom square highlight (or live press preview)
        if (!isPreviewing) {
          const hlColor =
            inter.rightDrawing && inter.rightStartSq === sq && inter.rightCurrSq === sq
              ? inter.rightColor
              : inter.userHighlights.get(sq);
          if (hlColor) {
            ctx.save();
            ctx.fillStyle = hlColor;
            ctx.globalAlpha = 0.3;
            ctx.fillRect(x, y, sqSize, sqSize);
            ctx.globalAlpha = 0.88;
            ctx.strokeStyle = hlColor;
            ctx.lineWidth = Math.max(2, sqSize * 0.045);
            const inset = ctx.lineWidth / 2;
            ctx.strokeRect(x + inset, y + inset, sqSize - ctx.lineWidth, sqSize - ctx.lineWidth);
            ctx.restore();
          }
        }

        if (checkKingSq === sq) {
          const grad = ctx.createRadialGradient(
            x + sqSize / 2,
            y + sqSize / 2,
            sqSize * 0.08,
            x + sqSize / 2,
            y + sqSize / 2,
            sqSize * 0.56
          );
          grad.addColorStop(0, 'rgba(255, 69, 58, 0.85)');
          grad.addColorStop(0.65, 'rgba(255, 69, 58, 0.35)');
          grad.addColorStop(1, 'rgba(255, 69, 58, 0)');
          ctx.fillStyle = grad;
          ctx.fillRect(x, y, sqSize, sqSize);
        }
      }
    }

    // 2. Crisp monospace edge coordinates
    if (coordsVisible) {
      const coordFont = Math.max(9, Math.round(sqSize * 0.145));
      ctx.font = `600 ${coordFont}px "JetBrains Mono", ui-monospace, monospace`;
      for (let i = 0; i < 8; i++) {
        const rankLabel = flipped ? String(i + 1) : String(8 - i);
        const isLightRank = i % 2 === 0;
        ctx.fillStyle = isLightRank ? 'rgba(20, 20, 22, 0.65)' : 'rgba(245, 245, 247, 0.72)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(rankLabel, 4, i * sqSize + 3);

        const fileLabel = flipped ? FILES[7 - i] : FILES[i];
        const isLightFile = (7 + i) % 2 === 0;
        ctx.fillStyle = isLightFile ? 'rgba(20, 20, 22, 0.65)' : 'rgba(245, 245, 247, 0.72)';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(fileLabel, (i + 1) * sqSize - 4, size - 3);
      }
    }

    // 3. Legal move hints
    if (!isPreviewing && inter.legalTargets.size > 0) {
      for (const [targetSq, meta] of inter.legalTargets.entries()) {
        const { col, row } = squareToCoords(targetSq, flipped);
        const cx = (col + 0.5) * sqSize;
        const cy = (row + 0.5) * sqSize;
        ctx.save();
        if (meta.isCapture) {
          ctx.beginPath();
          ctx.arc(cx, cy, sqSize * 0.42, 0, Math.PI * 2);
          ctx.lineWidth = Math.max(3, sqSize * 0.072);
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, sqSize * 0.135, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 4. Pieces (with optional Apple spring glide)
    const imgs = pieceImagesRef.current;
    if (imgs) {
      const pad = sqSize * 0.07;
      const pieceDrawSize = sqSize - pad * 2;
      for (const [sq, piece] of Object.entries(boardMap)) {
        if (!isPreviewing && inter.dragging && inter.dragFrom === sq) continue;
        if (anim && animProgress !== null && anim.toSq === sq) continue;
        const img = imgs[getPieceKey(piece)];
        if (!img) continue;
        const { col, row } = squareToCoords(sq, flipped);
        ctx.drawImage(img, col * sqSize + pad, row * sqSize + pad, pieceDrawSize, pieceDrawSize);
      }

      if (anim && animProgress !== null) {
        const img = imgs[anim.pieceKey];
        if (img) {
          const fromC = squareToCoords(anim.fromSq, flipped);
          const toC = squareToCoords(anim.toSq, flipped);
          const cx = (fromC.col + (toC.col - fromC.col) * animProgress) * sqSize + pad;
          const cy = (fromC.row + (toC.row - fromC.row) * animProgress) * sqSize + pad;
          ctx.drawImage(img, cx, cy, pieceDrawSize, pieceDrawSize);
        }
      }
    }

    // 5. Stitch Multi-PV Arrows (#1 System Blue, #2 System Green, #3 System Yellow)
    if (!isPreviewing && liveArrows && liveArrows.length > 0) {
      const hoveredIdx = !inter.dragging ? inter.hoveredArrowIdx : -1;
      for (let i = liveArrows.length - 1; i >= 0; i--) {
        if (i === hoveredIdx) continue;
        const arrow = liveArrows[i];
        const from = squareToCoords(arrow.startSquare, flipped);
        const to = squareToCoords(arrow.endSquare, flipped);
        drawTaperedArrow(
          ctx,
          (from.col + 0.5) * sqSize,
          (from.row + 0.5) * sqSize,
          (to.col + 0.5) * sqSize,
          (to.row + 0.5) * sqSize,
          sqSize,
          arrow.color,
          arrow.opacity ?? 0.82,
          arrow.weightScale ?? 1.0,
          false,
          Boolean(arrow.isThreat)
        );
      }
      if (hoveredIdx >= 0 && hoveredIdx < liveArrows.length) {
        const arrow = liveArrows[hoveredIdx];
        const from = squareToCoords(arrow.startSquare, flipped);
        const to = squareToCoords(arrow.endSquare, flipped);
        drawTaperedArrow(
          ctx,
          (from.col + 0.5) * sqSize,
          (from.row + 0.5) * sqSize,
          (to.col + 0.5) * sqSize,
          (to.row + 0.5) * sqSize,
          sqSize,
          arrow.color,
          arrow.opacity ?? 0.82,
          arrow.weightScale ?? 1.0,
          true
        );
      }
    }

    // 5b. Right-click User Analysis Arrows + live drag preview
    if (!isPreviewing) {
      for (const ua of inter.userArrows.values()) {
        const from = squareToCoords(ua.from, flipped);
        const to = squareToCoords(ua.to, flipped);
        drawTaperedArrow(
          ctx,
          (from.col + 0.5) * sqSize,
          (from.row + 0.5) * sqSize,
          (to.col + 0.5) * sqSize,
          (to.row + 0.5) * sqSize,
          sqSize,
          ua.color,
          0.9,
          1.02,
          false
        );
      }
      if (
        inter.rightDrawing &&
        inter.rightStartSq &&
        inter.rightCurrSq &&
        inter.rightCurrSq !== inter.rightStartSq
      ) {
        const from = squareToCoords(inter.rightStartSq, flipped);
        const to = squareToCoords(inter.rightCurrSq, flipped);
        drawTaperedArrow(
          ctx,
          (from.col + 0.5) * sqSize,
          (from.row + 0.5) * sqSize,
          (to.col + 0.5) * sqSize,
          (to.row + 0.5) * sqSize,
          sqSize,
          inter.rightColor,
          0.72,
          1.0,
          false
        );
      }
    }

    // 6. Dragged piece under pointer
    if (!isPreviewing && inter.dragging && inter.dragPiece && imgs) {
      const img = imgs[getPieceKey(inter.dragPiece)];
      if (img) {
        const dragSize = sqSize * 1.05;
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
        ctx.shadowBlur = 14;
        ctx.shadowOffsetY = 6;
        ctx.drawImage(
          img,
          inter.pointerX - dragSize / 2,
          inter.pointerY - dragSize / 2,
          dragSize,
          dragSize
        );
        ctx.restore();
      }
    }

    ctx.restore();

    if (animRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        drawBoard();
      });
    }
  };

  const requestDraw = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      drawBoard();
    });
  };

  // Load piece images once
  useEffect(() => {
    let active = true;
    loadPieceImages().then((imgs) => {
      if (!active) return;
      pieceImagesRef.current = imgs;
      drawBoard();
    });
    return () => {
      active = false;
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ResizeObserver for crisp Retina/4K DPR sizing
  useEffect(() => {
    const el = containerRef.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;

    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      const side = Math.floor(Math.min(rect.width, rect.height));
      if (side <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(side * dpr);
      canvas.height = Math.round(side * dpr);
      canvas.style.width = `${side}px`;
      canvas.style.height = `${side}px`;
      drawBoard();
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reset interaction & optionally trigger Apple spring glide when FEN changes
  const prevFenRef = useRef(fen);
  useEffect(() => {
    const wasDragging = interactionRef.current.dragging;
    interactionRef.current.selectedSq = null;
    interactionRef.current.legalTargets.clear();
    interactionRef.current.dragging = false;
    interactionRef.current.dragFrom = null;
    interactionRef.current.dragPiece = null;
    interactionRef.current.movedDuringDrag = false;
    interactionRef.current.hoveredArrowIdx = -1;
    interactionRef.current.userHighlights.clear();
    interactionRef.current.userArrows.clear();
    interactionRef.current.rightDrawing = false;
    interactionRef.current.rightStartSq = null;
    interactionRef.current.rightCurrSq = null;
    if (canvasRef.current) canvasRef.current.style.cursor = '';
    setPendingPromotion(null);

    if (
      prevFenRef.current !== fen &&
      smoothAnimations &&
      !wasDragging &&
      lastMove?.from &&
      lastMove?.to
    ) {
      const boardMap = parseFenBoard(fen);
      const movedPiece = boardMap[lastMove.to];
      if (movedPiece) {
        animRef.current = {
          pieceKey: getPieceKey(movedPiece),
          fromSq: lastMove.from,
          toSq: lastMove.to,
          startTime: performance.now(),
          duration: 185,
        };
      }
    }
    prevFenRef.current = fen;
    drawBoard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen]);

  const arrowSig = (arrows || [])
    .map((a) => `${a.startSquare}${a.endSquare}${a.promotion || ''}${a.color}`)
    .join('|');

  useEffect(() => {
    if (interactionRef.current.hoveredArrowIdx !== -1) {
      interactionRef.current.hoveredArrowIdx = -1;
      if (canvasRef.current && !interactionRef.current.dragging) {
        canvasRef.current.style.cursor = '';
      }
    }
  }, [arrowSig, boardFlipped]);

  useEffect(() => {
    const onEsc = (e) => {
      if (e.key !== 'Escape') return;
      const inter = interactionRef.current;
      if (inter.userHighlights.size > 0 || inter.userArrows.size > 0 || inter.rightDrawing) {
        inter.userHighlights.clear();
        inter.userArrows.clear();
        inter.rightDrawing = false;
        inter.rightStartSq = null;
        inter.rightCurrSq = null;
        requestDraw();
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    requestDraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewState, lastMove, boardFlipped, boardColors, showCoordinates, arrows, voiceTargetSquare]);

  useEffect(() => {
    if (!clearDrawingsTick) return;
    const inter = interactionRef.current;
    inter.userHighlights.clear();
    inter.userArrows.clear();
    inter.rightDrawing = false;
    inter.rightStartSq = null;
    inter.rightCurrSq = null;
    requestDraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearDrawingsTick]);

  const selectSquare = (sq) => {
    const inter = interactionRef.current;
    inter.legalTargets.clear();
    inter.selectedSq = null;

    try {
      const c = new Chess(propsRef.current.fen);
      const moves = c.moves({ square: sq, verbose: true });
      if (moves.length === 0) return false;
      inter.selectedSq = sq;
      for (const m of moves) {
        const prev = inter.legalTargets.get(m.to);
        inter.legalTargets.set(m.to, {
          isCapture: Boolean(m.captured) || prev?.isCapture,
          isPromotion: Boolean(m.promotion) || prev?.isPromotion,
        });
      }
      return true;
    } catch {
      return false;
    }
  };

  const commitMove = (from, to) => {
    const meta = interactionRef.current.legalTargets.get(to);
    if (!meta) return false;

    if (meta.isPromotion) {
      const { col, row } = squareToCoords(to, propsRef.current.boardFlipped);
      const turn = propsRef.current.fen.split(' ')[1] || 'w';
      setPendingPromotion({ from, to, col, row, color: turn });
      return true;
    }

    interactionRef.current.selectedSq = null;
    interactionRef.current.legalTargets.clear();
    return onMove({ from, to });
  };

  const pointerToSquare = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return { sq: null, x: 0, y: 0, size: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const col = Math.floor((x / rect.width) * 8);
    const row = Math.floor((y / rect.height) * 8);
    return { sq: coordsToSquare(col, row, propsRef.current.boardFlipped), x, y, size: rect.width };
  };

  const handlePointerDown = (e) => {
    const inter = interactionRef.current;
    if (e.button === 2) {
      inter.selectedSq = null;
      inter.legalTargets.clear();
      inter.dragging = false;
      setPendingPromotion(null);
      if (!propsRef.current.previewState) {
        const { sq } = pointerToSquare(e);
        if (sq) {
          inter.rightDrawing = true;
          inter.rightStartSq = sq;
          inter.rightCurrSq = sq;
          inter.rightColor = resolveDrawColor(e);
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      }
      requestDraw();
      return;
    }
    if (e.button !== 0) return;

    // Any left-click clears custom right-click arrows & square highlights
    if (inter.userHighlights.size > 0 || inter.userArrows.size > 0) {
      inter.userHighlights.clear();
      inter.userArrows.clear();
      requestDraw();
    }

    if (!propsRef.current.interactive || propsRef.current.previewState) return;
    if (pendingPromotion) {
      setPendingPromotion(null);
      return;
    }

    const { sq, x, y, size } = pointerToSquare(e);
    if (!sq) return;

    if (inter.selectedSq && inter.legalTargets.has(sq)) {
      commitMove(inter.selectedSq, sq);
      requestDraw();
      return;
    }

    const boardMap = parseFenBoard(propsRef.current.fen);
    const turn = propsRef.current.fen.split(' ')[1];
    const allowed = propsRef.current.allowedColor;

    // Click on a Multi-PV engine arrow to immediately play that move
    const liveArrows = propsRef.current.arrows;
    const arrowIdx = hitTestArrow(x, y, size, liveArrows, propsRef.current.boardFlipped);
    if (arrowIdx >= 0) {
      const arrow = liveArrows[arrowIdx];
      const arrowPiece = boardMap[arrow.startSquare];
      if (arrowPiece && arrowPiece.color === turn && (!allowed || arrowPiece.color === allowed)) {
        inter.selectedSq = null;
        inter.legalTargets.clear();
        inter.hoveredArrowIdx = -1;
        if (canvasRef.current) canvasRef.current.style.cursor = '';
        onMove({
          from: arrow.startSquare,
          to: arrow.endSquare,
          promotion: arrow.promotion || 'q',
        });
        requestDraw();
        return;
      }
    }

    const piece = boardMap[sq];

    if (piece && piece.color === turn && (!allowed || piece.color === allowed) && selectSquare(sq)) {
      inter.dragging = true;
      inter.dragFrom = sq;
      inter.dragPiece = piece;
      inter.pointerX = x;
      inter.pointerY = y;
      inter.downX = x;
      inter.downY = y;
      inter.movedDuringDrag = false;
      inter.hoveredArrowIdx = -1;
      if (canvasRef.current) canvasRef.current.style.cursor = 'grabbing';
      e.currentTarget.setPointerCapture(e.pointerId);
      requestDraw();
    } else {
      inter.selectedSq = null;
      inter.legalTargets.clear();
      requestDraw();
    }
  };

  const handlePointerMove = (e) => {
    const inter = interactionRef.current;
    const { sq, x, y, size } = pointerToSquare(e);
    if (inter.rightDrawing) {
      if (sq !== inter.rightCurrSq) {
        inter.rightCurrSq = sq;
        requestDraw();
      }
      return;
    }
    if (inter.dragging) {
      inter.pointerX = x;
      inter.pointerY = y;
      if (Math.hypot(x - inter.downX, y - inter.downY) > 5) {
        inter.movedDuringDrag = true;
      }
      requestDraw();
      return;
    }

    if (!propsRef.current.interactive || propsRef.current.previewState) {
      if (inter.hoveredArrowIdx !== -1) {
        inter.hoveredArrowIdx = -1;
        if (canvasRef.current) canvasRef.current.style.cursor = '';
        requestDraw();
      }
      return;
    }

    const nextHover = hitTestArrow(
      x,
      y,
      size,
      propsRef.current.arrows,
      propsRef.current.boardFlipped
    );
    if (nextHover !== inter.hoveredArrowIdx) {
      inter.hoveredArrowIdx = nextHover;
      if (canvasRef.current) {
        canvasRef.current.style.cursor = nextHover >= 0 ? 'pointer' : '';
      }
      requestDraw();
    }
  };

  const handlePointerLeave = () => {
    const inter = interactionRef.current;
    if (inter.hoveredArrowIdx !== -1) {
      inter.hoveredArrowIdx = -1;
      if (canvasRef.current) canvasRef.current.style.cursor = '';
      requestDraw();
    }
  };

  const handlePointerUp = (e) => {
    const inter = interactionRef.current;
    if (inter.rightDrawing) {
      const { sq } = pointerToSquare(e);
      const startSq = inter.rightStartSq;
      const color = inter.rightColor;
      inter.rightDrawing = false;
      inter.rightStartSq = null;
      inter.rightCurrSq = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (startSq && sq) {
        if (sq === startSq) {
          if (inter.userHighlights.get(sq) === color) inter.userHighlights.delete(sq);
          else inter.userHighlights.set(sq, color);
        } else {
          const key = `${startSq}:${sq}`;
          const existing = inter.userArrows.get(key);
          if (existing && existing.color === color) inter.userArrows.delete(key);
          else inter.userArrows.set(key, { from: startSq, to: sq, color });
        }
      }
      requestDraw();
      return;
    }
    if (!inter.dragging) return;

    const { sq } = pointerToSquare(e);
    const from = inter.dragFrom;
    const wasDrag = inter.movedDuringDrag;

    inter.dragging = false;
    inter.dragFrom = null;
    inter.dragPiece = null;
    if (canvasRef.current) canvasRef.current.style.cursor = '';

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (sq && sq !== from && inter.legalTargets.has(sq)) {
      commitMove(from, sq);
    } else if (wasDrag) {
      inter.selectedSq = null;
      inter.legalTargets.clear();
    }
    requestDraw();
  };

  const wheelLockRef = useRef(0);
  const handleWheel = (e) => {
    if (!onWheelNavigate) return;
    e.preventDefault();
    const now = performance.now();
    if (now - wheelLockRef.current < 40) return;
    wheelLockRef.current = now;
    if (e.deltaY > 0) onWheelNavigate(1);
    else if (e.deltaY < 0) onWheelNavigate(-1);
  };

  return (
    <div
      ref={containerRef}
      className={`aris-board-box ${previewState ? 'is-preview' : ''}`}
      onWheel={handleWheel}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas
        ref={canvasRef}
        className="aris-board-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
      />

      {pendingPromotion && (
        <div
          className="aris-promo-popover"
          style={{
            left: `${pendingPromotion.col * 12.5}%`,
            top: pendingPromotion.row === 0 ? '0%' : 'auto',
            bottom: pendingPromotion.row === 7 ? '0%' : 'auto',
          }}
        >
          {['q', 'r', 'b', 'n'].map((p) => {
            const symbols = { q: '♕', r: '♖', b: '♗', n: '♘' };
            return (
              <button
                key={p}
                type="button"
                className="aris-promo-btn"
                onClick={() => {
                  const { from, to } = pendingPromotion;
                  setPendingPromotion(null);
                  onMove({ from, to, promotion: p });
                }}
              >
                {symbols[p]}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});

// Live 144×144 Studio Slate Mini-Board Preview for Import PGN / FEN Modal
export const MiniPreviewBoard = React.memo(function MiniPreviewBoard({ fen, boardColors }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    let active = true;
    const draw = (imgs) => {
      const canvas = canvasRef.current;
      if (!canvas || !active) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const size = 144;
      canvas.width = size * dpr;
      canvas.height = size * dpr;
      const sq = size / 8;
      const map = parseFenBoard(fen);

      ctx.save();
      ctx.scale(dpr, dpr);
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? boardColors.light : boardColors.dark;
          ctx.fillRect(c * sq, r * sq, sq, sq);
          const coord = `${FILES[c]}${8 - r}`;
          if (map[coord] && imgs) {
            const img = imgs[getPieceKey(map[coord])];
            if (img) ctx.drawImage(img, c * sq + 1, r * sq + 1, sq - 2, sq - 2);
          }
        }
      }
      ctx.restore();
    };

    loadPieceImages().then(draw);
    return () => {
      active = false;
    };
  }, [fen, boardColors]);

  return <canvas ref={canvasRef} className="aris-mini-board" />;
});
