import { Chess } from 'chess.js';
import { detectEcoOpening } from './ecoBook';

export const BOARD_THEMES = {
  slate: {
    id: 'slate',
    name: 'Studio Slate',
    light: '#ECEEF1',
    dark: '#8F99A8',
    lightDm: '#B9C0C9',
    darkDm: '#525C6B',
  },
  maple: {
    id: 'maple',
    name: 'Warm Maple',
    light: '#EFE4D4',
    dark: '#AD8B6B',
    lightDm: '#C7B9A5',
    darkDm: '#785D46',
  },
  sage: {
    id: 'sage',
    name: 'Botanical Sage',
    light: '#E8EDE8',
    dark: '#7E9481',
    lightDm: '#B8C2B8',
    darkDm: '#4E6151',
  },
  ink: {
    id: 'ink',
    name: 'Monochrome Ink',
    light: '#F2F2F2',
    dark: '#9E9E9E',
    lightDm: '#BDBDBD',
    darkDm: '#5C5C5C',
  },
};

export function getBoardColors(themeId, oledDimming = true) {
  const theme = BOARD_THEMES[themeId] || BOARD_THEMES.slate;
  return oledDimming
    ? { light: theme.lightDm, dark: theme.darkDm }
    : { light: theme.light, dark: theme.dark };
}

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export function computeMaterialBalance(fen) {
  const placement = (fen || '').split(' ')[0];
  if (!placement) return { diff: 0, label: 'Even' };

  let white = 0;
  let black = 0;
  for (const ch of placement) {
    const lower = ch.toLowerCase();
    const val = PIECE_VALUES[lower];
    if (!val) continue;
    if (ch === lower) black += val;
    else white += val;
  }
  const diff = white - black;
  if (diff === 0) return { diff: 0, label: 'Even' };
  return {
    diff,
    label: diff > 0 ? `+${diff} W` : `+${Math.abs(diff)} B`,
  };
}

export function detectOpening(sanHistory, currentFen = null, historyFens = null) {
  const res = detectEcoOpening(sanHistory, currentFen, historyFens);
  if (res.eco) {
    return {
      name: `${res.shortName} · ${res.eco}`,
      eco: res.eco,
      isBook: res.isBook,
    };
  }
  if (!sanHistory || sanHistory.length === 0) {
    return { name: 'Starting Position', eco: '', isBook: false };
  }
  return { name: 'Analysis', eco: '', isBook: false };
}

export function formatEval(scoreType, scoreValue, isBlackToMove) {
  if (scoreType === 'mate') {
    let m = scoreValue;
    if (isBlackToMove) m = -m;
    return {
      text: m > 0 ? `+M${m}` : `-M${Math.abs(m)}`,
      winPercent: m > 0 ? 100 : 0,
    };
  }
  const cpSide = scoreValue;
  const sideWinPct = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cpSide)) - 1);
  let cpWhite = cpSide / 100;
  if (isBlackToMove) cpWhite = -cpWhite;
  const whiteWinPct = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * (cpWhite * 100))) - 1);
  const text = cpWhite > 0 ? `+${cpWhite.toFixed(2)}` : cpWhite.toFixed(2);
  return {
    text,
    sideWinPercent: Math.round(sideWinPct),
    winPercent: Math.round(whiteWinPct * 10) / 10,
  };
}

export function formatNps(nps) {
  if (!nps) return '0 n/s';
  if (nps >= 1_000_000) return `${(nps / 1_000_000).toFixed(1)}M n/s`;
  if (nps >= 1_000) return `${(nps / 1_000).toFixed(0)}k n/s`;
  return `${nps} n/s`;
}

export function formatClock(totalSeconds) {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatPvWithMoveNumbers(sanMoves, fen) {
  if (!sanMoves || sanMoves.length === 0) return [];
  const parts = (fen || '').split(' ');
  let isBlack = parts[1] === 'b';
  let moveNum = parseInt(parts[5] || '1', 10) || 1;

  return sanMoves.map((san, idx) => {
    let prefix = '';
    if (!isBlack) {
      prefix = `${moveNum}. `;
    } else if (idx === 0) {
      prefix = `${moveNum}... `;
    }
    const label = `${prefix}${san}`;
    if (isBlack) moveNum += 1;
    isBlack = !isBlack;
    return { san, label };
  });
}

// Inspect UCI options advertised by an engine to determine exact Elo / Skill cap support
export function detectEngineStrengthSupport(uciOptions) {
  const opts = Array.isArray(uciOptions) ? uciOptions : [];
  const findOpt = (names) =>
    opts.find((o) => names.some((n) => (o.name || '').toLowerCase() === n));

  const limitOpt = findOpt(['uci_limitstrength']);
  const eloOpt = findOpt(['uci_elo']);
  const skillOpt = findOpt(['skill_level', 'skill level']);

  if (eloOpt) {
    const min = Number.isFinite(eloOpt.min) ? eloOpt.min : 800;
    const max = Number.isFinite(eloOpt.max) ? eloOpt.max : 3200;
    return {
      supported: true,
      mode: 'uci_elo',
      hasLimitToggle: Boolean(limitOpt),
      min,
      max,
      skillOptionName: skillOpt?.name || null,
      skillMax: Number.isFinite(skillOpt?.max) ? skillOpt.max : null,
      shortLabel: `Elo Cap · ${min}–${max}`,
      detailText: `Native UCI_Elo supported (${min}–${max} Elo)`,
    };
  }

  if (skillOpt) {
    const min = Number.isFinite(skillOpt.min) ? skillOpt.min : 0;
    const max = Number.isFinite(skillOpt.max) ? skillOpt.max : 20;
    return {
      supported: true,
      mode: 'skill_level',
      optionName: skillOpt.name,
      hasLimitToggle: Boolean(limitOpt),
      min,
      max,
      defaultVal: skillOpt.default ?? String(max),
      shortLabel: `Skill Cap · Lv ${min}–${max}`,
      detailText: `Native ${skillOpt.name} supported (Lv ${min}–${max})`,
    };
  }

  return {
    supported: false,
    mode: 'none',
    hasLimitToggle: Boolean(limitOpt),
    min: 800,
    max: 3200,
    shortLabel: 'No Elo Cap',
    detailText: 'No native Elo cap — plays at full strength (think time scaled)',
  };
}

export function mapEloToSkillLevel(elo, minLevel = 0, maxLevel = 20) {
  const ratio = Math.max(0, Math.min(1, (elo - 800) / (3200 - 800)));
  return Math.round(minLevel + ratio * (maxLevel - minLevel));
}

export function getMoveMeta(node, parentNode) {
  const parts = (parentNode?.fen || '').split(' ');
  const isWhite = (parts[1] || 'w') === 'w';
  const moveNum = parseInt(parts[5] || '1', 10) || 1;
  return { isWhite, moveNum };
}

// Serialize a full variation tree (treeNodes) into standard PGN with ( ... ) RAV variations
export function serializeTreeToPgn(treeNodes, rootId = 'root') {
  const root = treeNodes?.[rootId];
  if (!root || !root.childrenIds || root.childrenIds.length === 0) return '*';

  const walkBranch = (startId, emitSiblingsOfStart) => {
    const tokens = [];
    let currId = startId;
    let forceNumber = true;

    while (currId) {
      const node = treeNodes[currId];
      if (!node) break;
      const parent = treeNodes[node.parentId];
      const { isWhite, moveNum } = getMoveMeta(node, parent);

      if (isWhite) {
        tokens.push(`${moveNum}. ${node.san}`);
      } else if (forceNumber) {
        tokens.push(`${moveNum}... ${node.san}`);
      } else {
        tokens.push(node.san);
      }

      const shouldEmitSiblings = currId === startId ? emitSiblingsOfStart : true;
      const siblings = shouldEmitSiblings ? (parent?.childrenIds || []).slice(1) : [];
      if (siblings.length > 0) {
        for (const sibId of siblings) {
          const sub = walkBranch(sibId, false);
          if (sub) tokens.push(`(${sub})`);
        }
        forceNumber = true;
      } else {
        forceNumber = false;
      }

      currId = node.childrenIds?.[0] || null;
    }

    return tokens.join(' ');
  };

  return walkBranch(root.childrenIds[0], true) || '*';
}

// Parse standard PGN (including arbitrarily nested RAV variations) into a variation tree
export function parsePgnWithVariations(pgnText, fallbackFen, rootId = 'root') {
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const raw = (pgnText || '').trim();

  // Extract [FEN "..."] header if present
  const fenMatch = raw.match(/\[FEN\s+"([^"]+)"\]/i);
  const startFen = fenMatch?.[1] || (fallbackFen && fallbackFen !== START_FEN ? fallbackFen : START_FEN);

  const rootChess = new Chess(startFen);
  const nodes = {
    [rootId]: {
      id: rootId,
      fen: rootChess.fen(),
      san: 'Start',
      uci: null,
      parentId: null,
      childrenIds: [],
      depth: 0,
    },
  };

  // Strip header tags, brace comments, semicolon comments, and NAGs
  const movetext = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/;[^\n]*/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/\(/g, ' ( ')
    .replace(/\)/g, ' ) ');

  const rawTokens = movetext.split(/\s+/).filter(Boolean);
  let seq = 0;

  let currId = rootId;
  let prevId = null;
  let currChess = new Chess(nodes[rootId].fen);
  const stack = [];
  let lastMainlineId = rootId;

  for (const tok of rawTokens) {
    if (tok === '(') {
      stack.push({ currId, prevId, fen: currChess.fen() });
      const branchParentId = prevId || rootId;
      currId = branchParentId;
      prevId = nodes[branchParentId]?.parentId || null;
      currChess = new Chess(nodes[branchParentId].fen);
      continue;
    }

    if (tok === ')') {
      const saved = stack.pop();
      if (saved) {
        currId = saved.currId;
        prevId = saved.prevId;
        currChess = new Chess(saved.fen);
      }
      continue;
    }

    // Skip move numbers (1., 12..., ...) and game results
    if (
      /^\d+\.+$/.test(tok) ||
      tok === '...' ||
      tok === '*' ||
      tok === '1-0' ||
      tok === '0-1' ||
      tok === '1/2-1/2'
    ) {
      continue;
    }

    // Strip leading move number glued to SAN (e.g., "1.e4" or "1...c5")
    const cleanedSan = tok.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
    if (!cleanedSan) continue;

    try {
      const res = currChess.move(cleanedSan);
      if (!res) continue;

      const parent = nodes[currId];
      const existing = parent.childrenIds.find((id) => nodes[id]?.san === res.san);
      if (existing) {
        prevId = currId;
        currId = existing;
      } else {
        seq += 1;
        const id = `${Date.now()}_${seq}_${Math.random().toString(36).slice(2, 5)}`;
        nodes[id] = {
          id,
          fen: currChess.fen(),
          san: res.san,
          uci: `${res.from}${res.to}${res.promotion || ''}`,
          parentId: currId,
          childrenIds: [],
          depth: parent.depth + 1,
        };
        parent.childrenIds.push(id);
        prevId = currId;
        currId = id;
      }

      if (stack.length === 0) {
        lastMainlineId = currId;
      }
    } catch {
      /* skip invalid token */
    }
  }

  return {
    treeNodes: nodes,
    activeNodeId: lastMainlineId,
    position: nodes[lastMainlineId].fen,
    rootFen: nodes[rootId].fen,
  };
}

// ── 4-Tier Move Quality Color Scheme (Apple HIG Dark Semantic Tokens) ───────
export const MOVE_QUALITY_TIERS = {
  good: { tier: 'good', label: 'Good', color: '#30D158', onSolid: '#0b0b0c' },
  okay: { tier: 'okay', label: 'Okay', color: '#FFD60A', onSolid: '#0b0b0c' },
  mistake: { tier: 'mistake', label: 'Mistake', color: '#FF9F0A', onSolid: '#0b0b0c' },
  blunder: { tier: 'blunder', label: 'Blunder', color: '#FF453A', onSolid: '#ffffff' },
};

/**
 * Classifies a candidate engine line against the engine's best line using side-to-move
 * advantageScore (centipawns; ±100,000 range for forced mates).
 * - Good    (Green  #30D158): within 0.45 pawns of best move
 * - Okay    (Yellow #FFD60A): 0.46–1.10 pawns loss (or still winning by ≥5.00 pawns)
 * - Mistake (Orange #FF9F0A): 1.11–2.20 pawns loss
 * - Blunder (Red    #FF453A): >2.20 pawns loss or walking into / throwing away forced mate
 */
export function classifyMoveQuality(line, bestLine) {
  if (!line || !bestLine || line === bestLine) return MOVE_QUALITY_TIERS.good;
  const best = bestLine.advantageScore ?? 0;
  const curr = line.advantageScore ?? 0;

  if (curr >= best) return MOVE_QUALITY_TIERS.good;

  const MATE_THRESHOLD = 90000;
  // Best line is a forced mate for the side to move
  if (best >= MATE_THRESHOLD) {
    if (curr >= MATE_THRESHOLD) {
      return best - curr <= 2 ? MOVE_QUALITY_TIERS.good : MOVE_QUALITY_TIERS.okay;
    }
    if (curr >= 700) return MOVE_QUALITY_TIERS.okay;
    if (curr >= 300) return MOVE_QUALITY_TIERS.mistake;
    return MOVE_QUALITY_TIERS.blunder;
  }

  // Candidate walks into a forced mate while a non-mated defense exists
  if (best > -MATE_THRESHOLD && curr <= -MATE_THRESHOLD) {
    return MOVE_QUALITY_TIERS.blunder;
  }

  // Both lines are getting mated: delaying mate within 2 moves is good resistance
  if (best <= -MATE_THRESHOLD && curr <= -MATE_THRESHOLD) {
    const mateDiff = best - curr;
    if (mateDiff <= 2) return MOVE_QUALITY_TIERS.good;
    if (mateDiff <= 5) return MOVE_QUALITY_TIERS.mistake;
    return MOVE_QUALITY_TIERS.blunder;
  }

  const cpLoss = best - curr;
  if (cpLoss <= 45) return MOVE_QUALITY_TIERS.good;
  // Still completely winning (+5.00 or better) despite a slight slip -> Okay, not Blunder
  if (best >= 600 && curr >= 500) return MOVE_QUALITY_TIERS.okay;
  if (cpLoss <= 110) return MOVE_QUALITY_TIERS.okay;
  if (cpLoss <= 220) return MOVE_QUALITY_TIERS.mistake;
  return MOVE_QUALITY_TIERS.blunder;
}
