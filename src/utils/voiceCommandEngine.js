import { Chess } from 'chess.js';

// ── Whisper Hallucination & Noise Guard ──────────────────────────────────────
const HALLUCINATION_EXACT = new Set([
  '',
  'you',
  'thank you',
  'thanks',
  'thank you very much',
  'thanks for watching',
  'thank you for watching',
  'thanks for listening',
  'please subscribe',
  'subscribe',
  'like and subscribe',
  'bye',
  'bye bye',
  'goodbye',
  'see you next time',
  'uh',
  'um',
  'hmm',
  'mm',
  'oh',
  'ah',
  'okay',
  'ok',
  'yeah',
  'yes',
  'no',
  'so',
  'the',
  'a',
  'i',
  'it',
  'and',
  'music',
  'silence',
  'blank audio',
  'applause',
  'laughter',
  'coughing',
  'sigh',
]);

const HALLUCINATION_PATTERNS = [
  /^\[.*\]$/,
  /^\(.*\)$/,
  /^♪.*♪$/,
  /subtitles?\s+by/i,
  /transcribed\s+by/i,
  /amara\.org/i,
  /thank\s+you\s+for\s+watching/i,
  /thanks\s+for\s+watching/i,
  /please\s+like\s+and\s+subscribe/i,
];

export function isWhisperHallucination(rawText) {
  if (!rawText || typeof rawText !== 'string') return true;
  const trimmed = rawText.trim();
  if (!trimmed) return true;
  for (const re of HALLUCINATION_PATTERNS) {
    if (re.test(trimmed)) return true;
  }
  const stripped = trimmed
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return true;
  if (HALLUCINATION_EXACT.has(stripped)) return true;
  // Repeated single word hallucinations like "you you you you"
  const parts = stripped.split(' ');
  if (parts.length >= 3 && parts.every((w) => w === parts[0]) && HALLUCINATION_EXACT.has(parts[0])) {
    return true;
  }
  return false;
}

// ── Self-Correction Trimming ─────────────────────────────────────────────────
const SELF_CORRECTION_RE =
  /(?:^|\b)(?:actually\s+wait|no\s+wait|wait\s+no|scratch\s+that|never\s*mind|i\s+mean|sorry\s+wait|no\s+sorry|wait\s+actually)\b[,.\s]*/gi;

function applySelfCorrection(text) {
  let lastEnd = -1;
  let m;
  SELF_CORRECTION_RE.lastIndex = 0;
  while ((m = SELF_CORRECTION_RE.exec(text)) !== null) {
    lastEnd = m.index + m[0].length;
  }
  if (lastEnd >= 0) {
    const tail = text.slice(lastEnd).trim();
    if (tail.length > 0) return tail;
  }
  return text;
}

// ── English Cardinal & Ordinal Number Parsing (1–250) ────────────────────────
const ONES = {
  zero: 0,
  oh: 0,
  one: 1,
  won: 1,
  a: 1,
  an: 1,
  single: 1,
  two: 2,
  too: 2,
  couple: 2,
  three: 3,
  tree: 3,
  free: 3,
  four: 4,
  for: 4,
  fore: 4,
  five: 5,
  fife: 5,
  six: 6,
  sicks: 6,
  seven: 7,
  eight: 8,
  ate: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fourty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const ORDINALS = {
  first: 1,
  '1st': 1,
  top: 1,
  best: 1,
  main: 1,
  primary: 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  forth: 4,
  fifth: 5,
  '5th': 5,
  sixth: 6,
  '6th': 6,
  seventh: 7,
  '7th': 7,
  eighth: 8,
  '8th': 8,
  ninth: 9,
  '9th': 9,
  tenth: 10,
  '10th': 10,
  eleventh: 11,
  '11th': 11,
  twelfth: 12,
  '12th': 12,
  thirteenth: 13,
  '13th': 13,
  fourteenth: 14,
  '14th': 14,
  fifteenth: 15,
  '15th': 15,
  sixteenth: 16,
  '16th': 16,
  seventeenth: 17,
  '17th': 17,
  eighteenth: 18,
  '18th': 18,
  nineteenth: 19,
  '19th': 19,
  twentieth: 20,
  '20th': 20,
  thirtieth: 30,
  '30th': 30,
  fortieth: 40,
  '40th': 40,
  fiftieth: 50,
  '50th': 50,
};

/**
 * Parse a cardinal or ordinal number starting at tokens[idx].
 * Returns { value: number, consumed: number, isOrdinal: boolean } or null.
 */
export function parseNumberAt(tokens, idx, { allowLooseHomophones = false, allowArticle = false } = {}) {
  if (idx >= tokens.length) return null;
  const t0 = tokens[idx];

  // Explicit digit or ordinal like "10", "3rd", "#3", "14th"
  const digitMatch = t0.match(/^#?(\d+)(st|nd|rd|th)?$/);
  if (digitMatch) {
    const val = parseInt(digitMatch[1], 10);
    if (Number.isFinite(val)) {
      return { value: val, consumed: 1, isOrdinal: Boolean(digitMatch[2]) };
    }
  }

  // Hyphenated compound like "twenty-four" or "twenty-first"
  if (t0.includes('-')) {
    const parts = t0.split('-').filter(Boolean);
    if (parts.length === 2 && TENS[parts[0]] != null) {
      const second = ORDINALS[parts[1]] ?? ONES[parts[1]];
      if (second != null && second >= 1 && second <= 9) {
        return {
          value: TENS[parts[0]] + second,
          consumed: 1,
          isOrdinal: ORDINALS[parts[1]] != null,
        };
      }
    }
  }

  // Ordinal single word ("first", "third", "tenth", etc.)
  if (ORDINALS[t0] != null) {
    // Avoid treating "top"/"best"/"main" as move numbers unless requested via ordinal
    return { value: ORDINALS[t0], consumed: 1, isOrdinal: true };
  }

  // "a hundred [and] X" / "one hundred [and] X"
  if ((t0 === 'one' || t0 === 'a') && tokens[idx + 1] === 'hundred') {
    let consumed = 2;
    let total = 100;
    if (tokens[idx + consumed] === 'and') consumed += 1;
    const rem = parseNumberAt(tokens, idx + consumed, { allowLooseHomophones: false });
    if (rem && rem.value < 100) {
      return { value: total + rem.value, consumed: consumed + rem.consumed, isOrdinal: rem.isOrdinal };
    }
    return { value: total, consumed, isOrdinal: false };
  }

  if (t0 === 'hundred') {
    let consumed = 1;
    if (tokens[idx + consumed] === 'and') consumed += 1;
    const rem = parseNumberAt(tokens, idx + consumed, { allowLooseHomophones: false });
    if (rem && rem.value < 100) {
      return { value: 100 + rem.value, consumed: consumed + rem.consumed, isOrdinal: rem.isOrdinal };
    }
    return { value: 100, consumed, isOrdinal: false };
  }

  // Tens + optional ones ("twenty three", "thirty first")
  if (TENS[t0] != null) {
    const base = TENS[t0];
    const t1 = tokens[idx + 1];
    if (t1) {
      if (ORDINALS[t1] != null && ORDINALS[t1] >= 1 && ORDINALS[t1] <= 9) {
        return { value: base + ORDINALS[t1], consumed: 2, isOrdinal: true };
      }
      const nextOne = ONES[t1];
      if (
        nextOne != null &&
        nextOne >= 1 &&
        nextOne <= 9 &&
        !['a', 'an', 'for', 'too', 'single', 'couple'].includes(t1)
      ) {
        return { value: base + nextOne, consumed: 2, isOrdinal: false };
      }
    }
    return { value: base, consumed: 1, isOrdinal: false };
  }

  // Strict vs loose ones
  if (ONES[t0] != null) {
    if (!allowArticle && (t0 === 'a' || t0 === 'an')) return null;
    if (!allowLooseHomophones && ['for', 'fore', 'too', 'tree', 'free', 'won', 'ate', 'fife', 'sicks', 'oh'].includes(t0)) {
      return null;
    }
    return { value: ONES[t0], consumed: 1, isOrdinal: false };
  }

  return null;
}

// ── Phonetic Tables for Chess Pieces, Files, Ranks & Captures ────────────────
const PIECE_SYNONYMS = {
  n: new Set([
    'knight', 'night', 'nite', 'knite', 'knights', 'nights', 'knife', 'knives',
    'nine', 'nice', 'not', 'light', 'right', 'kite', 'bite', 'might',
    'horse', 'horsey', 'pony', 'n',
  ]),
  b: new Set(['bishop', 'bishops', 'bish', 'pushup', 'fishup', 'b']),
  r: new Set([
    'rook', 'rooks', 'rock', 'brook', 'look', 'book', 'cook', 'hook',
    'took', 'crook', 'ruck', 'work', 'tower', 'r',
  ]),
  q: new Set(['queen', 'queens', 'clean', 'keen', 'green', 'screen', 'cream', 'q']),
  k: new Set(['king', 'kings', 'keen', 'can', 'thing', 'sing', 'wing', 'ring', 'k']),
  p: new Set(['pawn', 'pawns', 'born', 'porn', 'pond', 'paul', 'palm', 'prawn', 'corn', 'horn', 'p']),
};

const PIECE_EXACT_SCORE = {
  n: new Set(['knight', 'n']),
  b: new Set(['bishop', 'b']),
  r: new Set(['rook', 'r']),
  q: new Set(['queen', 'q']),
  k: new Set(['king', 'k']),
  p: new Set(['pawn', 'p']),
};

const FILE_EXACT = {
  a: new Set(['a', 'alpha', 'alfa']),
  b: new Set(['b', 'bravo']),
  c: new Set(['c', 'charlie']),
  d: new Set(['d', 'delta']),
  e: new Set(['e', 'echo']),
  f: new Set(['f', 'foxtrot']),
  g: new Set(['g', 'golf']),
  h: new Set(['h', 'hotel']),
};

const FILE_FUZZY = {
  a: new Set(['a', 'ay', 'eh', 'hey', 'eight', '8', 'k', 'alpha', 'alfa']),
  b: new Set(['b', 'be', 'bee', 'bravo', 'boy', 'p', 'v']),
  c: new Set(['c', 'see', 'sea', 'si', 'charlie', 'z']),
  d: new Set(['d', 'dee', 'the', 'delta', 'day', 't']),
  e: new Set(['e', 'ee', 'he', 'eat', 'echo', 'i']),
  f: new Set(['f', 'ef', 'eff', 'if', 'of', 'at', 'half', 's', 'x', 'foxtrot']),
  g: new Set(['g', 'gee', 'ji', 'she', 'chief', 'j', 'golf']),
  h: new Set(['h', 'aitch', 'age', 'edge', 'each', 'etch', 'page', 'high', 'hotel', '8', 'eight']),
};

const RANK_EXACT = {
  '1': new Set(['1', 'one']),
  '2': new Set(['2', 'two']),
  '3': new Set(['3', 'three']),
  '4': new Set(['4', 'four']),
  '5': new Set(['5', 'five']),
  '6': new Set(['6', 'six']),
  '7': new Set(['7', 'seven']),
  '8': new Set(['8', 'eight']),
};

const RANK_FUZZY = {
  '1': new Set(['1', 'one', 'won', 'want']),
  '2': new Set(['2', 'two', 'too', 'to']),
  '3': new Set(['3', 'three', 'tree', 'free', 'through', 'thru']),
  '4': new Set(['4', 'four', 'for', 'fore', 'floor', 'far']),
  '5': new Set(['5', 'five', 'fife', 'hive']),
  '6': new Set(['6', 'six', 'sicks', 'sex', 'sticks']),
  '7': new Set(['7', 'seven']),
  '8': new Set(['8', 'eight', 'ate', 'hate']),
};

// High-signal single-token ASR mishearings for chess squares (covers uncommon sideline moves too!)
const FUSED_SQUARE_HINTS = {
  before: [
    { sq: 'b4', score: 0.82 },
    { sq: 'e4', score: 0.74 },
  ],
  afar: [{ sq: 'a4', score: 0.78 }],
  effort: [{ sq: 'f4', score: 0.78 }],
  seafood: [{ sq: 'c4', score: 0.74 }],
  seashore: [{ sq: 'c4', score: 0.74 }],
  deeper: [{ sq: 'd4', score: 0.64 }],
  '81': [{ sq: 'h1', score: 0.72 }, { sq: 'a1', score: 0.68 }],
  '82': [{ sq: 'h2', score: 0.72 }, { sq: 'a2', score: 0.68 }],
  '83': [{ sq: 'h3', score: 0.75 }, { sq: 'a3', score: 0.71 }],
  '84': [{ sq: 'h4', score: 0.75 }, { sq: 'a4', score: 0.71 }],
  '85': [{ sq: 'h5', score: 0.75 }, { sq: 'a5', score: 0.71 }],
  '86': [{ sq: 'h6', score: 0.75 }, { sq: 'a6', score: 0.71 }],
  '87': [{ sq: 'h7', score: 0.72 }, { sq: 'a7', score: 0.68 }],
  '88': [{ sq: 'h8', score: 0.72 }],
  '43': [{ sq: 'f3', score: 0.68 }],
  '44': [{ sq: 'f4', score: 0.68 }],
  '33': [{ sq: 'c3', score: 0.68 }],
  '34': [{ sq: 'c4', score: 0.68 }],
};

// Common single-token fused mishearings for complete moves (e.g., "knife3" -> Nf3, "details" -> d takes)
const CAPTURE_WORDS = new Set(['takes', 'take', 'captures', 'capture', 'captured', 'x', 'by', 'times', 'eats', 'eat', 'kills', 'beats']);
const PREP_WORDS = new Set(['to', 'on', 'at', 'into', 'onto', 'from', 'the', 'my', 'our', 'his', 'her', 'white', 'black']);
const CHECK_WORDS = new Set(['check', 'checkmate', 'mate', 'plus', 'checks', 'with', 'in']);
const PROMOTE_WORDS = new Set(['promote', 'promotes', 'promoting', 'promoted', 'promotion', 'underpromote', 'equals', 'equal', 'becomes', 'make', 'into', 'to', 'as', 'a', 'for']);

const FILLER_WORDS = new Set([
  'and',
  'then',
  'now',
  'please',
  'uh',
  'um',
  'uhh',
  'umm',
  'ok',
  'okay',
  'hey',
  'aris',
  'so',
  'just',
  'maybe',
  'also',
  'instead',
  'next',
  'after',
  'well',
  'like',
  'actually',
  'let',
  'lets',
  'us',
  'we',
  'can',
  'could',
  'should',
  'try',
  'playing',
  'play',
  'move',
  'do',
  'make',
  'what',
  'if',
  'happens',
  'see',
  'here',
  'there',
  'that',
  'this',
]);

// Words that signal the start of a non-move command (used to stop move beam-search from eating commands)
const COMMAND_BOUNDARY_WORDS = new Set([
  'go',
  'jump',
  'skip',
  'return',
  'back',
  'forward',
  'previous',
  'undo',
  'revert',
  'takeback',
  'flip',
  'rotate',
  'invert',
  'turn',
  'threat',
  'threats',
  'pause',
  'resume',
  'stop',
  'start',
  'autoplay',
  'replay',
  'copy',
  'clear',
  'reset',
  'promote',
  'delete',
  'remove',
  'mainline',
  'variation',
  'variations',
  'line',
  'lines',
  'engine',
  'engines',
  'beginning',
  'end',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  '1st',
  '2nd',
  '3rd',
  '4th',
  '5th',
  'best',
  'top',
  'listening',
  'voice',
  'cancel',
  'fen',
  'pgn',
  'analysis',
  'board',
  'drawings',
  'arrows',
]);

// ── Tokenization ─────────────────────────────────────────────────────────────
function tokenizeTranscript(raw) {
  const corrected = applySelfCorrection(String(raw || ''));
  const normalized = corrected
    .replace(/[’']/g, "'")
    .replace(/(?<![a-z0-9-])(?:0-0-0|o-o-o)(?![a-z0-9-])/gi, ' o-o-o ')
    .replace(/(?<![a-z0-9-])(?:0-0|o-o)(?![a-z0-9-])/gi, ' o-o ')
    .replace(/([a-h])x([a-h][1-8])/gi, '$1 takes $2')
    .replace(/([nbrqk])x([a-h][1-8])/gi, '$1 takes $2')
    .replace(/\bpush\s+up\b/gi, ' bishop ')
    .replace(/\bdish\s+up\b/gi, ' bishop ')
    .replace(/\bfish\s+up\b/gi, ' bishop ')
    .replace(/\bmove\s*#\s*(\d+)/gi, 'move $1')
    .replace(/\bline\s*#\s*(\d+)/gi, 'line $1')
    .replace(/\bnumber\s*#\s*(\d+)/gi, 'number $1')
    .replace(/[.,!?;:()[\]"{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return [];

  const rawTokens = normalized.split(' ');
  const tokens = [];
  for (let rawTok of rawTokens) {
    const lower = rawTok.toLowerCase();
    if (!lower) continue;
    // Keep castle tokens intact
    if (lower === 'o-o' || lower === 'o-o-o') {
      tokens.push(lower);
      continue;
    }
    // Strip possessive 's cleanly ("black's" -> "black", "stockfish's" -> "stockfish")
    if (lower === "let's") {
      tokens.push('lets');
      continue;
    }
    if (lower.endsWith("'s") && lower.length > 2) {
      tokens.push(lower.slice(0, -2));
      continue;
    }
    // Split glued punctuation/hyphens except ordinal/number compounds
    if (lower.includes('-') && !/^(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-/.test(lower)) {
      for (const p of lower.split('-')) {
        if (p) tokens.push(p);
      }
      continue;
    }
    tokens.push(lower);
  }
  return tokens;
}

// ── Tree Navigation & Move-Number Lookup Helpers ─────────────────────────────
function getLineageFromRoot(treeNodes, nodeId, rootId = 'root') {
  const path = [];
  let curr = nodeId;
  const seen = new Set();
  while (curr && treeNodes[curr] && !seen.has(curr)) {
    seen.add(curr);
    path.push(curr);
    curr = treeNodes[curr].parentId;
  }
  path.reverse();
  if (path.length === 0 && treeNodes[rootId]) path.push(rootId);
  return path;
}

function getFullBranchPath(treeNodes, activeNodeId, rootId = 'root') {
  // Root -> activeNodeId -> primary continuation children[0] to leaf
  const path = getLineageFromRoot(treeNodes, activeNodeId, rootId);
  let curr = path[path.length - 1];
  const seen = new Set(path);
  while (curr && treeNodes[curr]?.childrenIds?.length > 0) {
    const next = treeNodes[curr].childrenIds[0];
    if (!next || seen.has(next)) break;
    seen.add(next);
    path.push(next);
    curr = next;
  }
  return path;
}

function getMainlinePath(treeNodes, rootId = 'root') {
  const path = [];
  let curr = rootId;
  const seen = new Set();
  while (curr && treeNodes[curr] && !seen.has(curr)) {
    seen.add(curr);
    path.push(curr);
    curr = treeNodes[curr].childrenIds?.[0] || null;
  }
  return path;
}

/**
 * Compute move metadata for each node along a path:
 * For each non-root node, determine the fullmove number and mover side ('w' or 'b')
 * that PRODUCED that node.
 */
function annotatePathMoveNumbers(treeNodes, path) {
  const out = [];
  for (let i = 0; i < path.length; i++) {
    const id = path[i];
    const node = treeNodes[id];
    if (!node) continue;
    const fenParts = (node.fen || '').split(' ');
    const sideToMoveAfter = fenParts[1] || 'w';
    const fullMoveAfter = parseInt(fenParts[5] || '1', 10) || 1;
    if (i === 0) {
      out.push({
        id,
        fen: node.fen,
        san: node.san,
        ply: 0,
        moverSide: null,
        moveNumber: null,
        nextSideToMove: sideToMoveAfter,
        nextMoveNumber: fullMoveAfter,
      });
    } else {
      // If White just moved, sideToMoveAfter is 'b' and fullMoveAfter is STILL White's move number.
      // If Black just moved, sideToMoveAfter is 'w' and fullMoveAfter incremented by 1.
      const moverSide = sideToMoveAfter === 'b' ? 'w' : 'b';
      const moveNumber = moverSide === 'w' ? fullMoveAfter : Math.max(1, fullMoveAfter - 1);
      out.push({
        id,
        fen: node.fen,
        san: node.san,
        ply: i,
        moverSide,
        moveNumber,
        nextSideToMove: sideToMoveAfter,
        nextMoveNumber: fullMoveAfter,
      });
    }
  }
  return out;
}

/**
 * Find candidate node IDs for a spoken move number (e.g., "move 10", "black's move 10", "before move 10").
 * Returns { primaryId, alternateIds: string[] }.
 */
export function resolveMoveNumberNodes(treeNodes, activeNodeId, rootId, moveNumber, side = null, before = false) {
  if (!treeNodes || !Number.isFinite(moveNumber) || moveNumber < 0) {
    return { primaryId: null, alternateIds: [] };
  }
  if (moveNumber === 0) {
    return { primaryId: rootId, alternateIds: [] };
  }

  const branchPath = getFullBranchPath(treeNodes, activeNodeId, rootId);
  const mainPath = getMainlinePath(treeNodes, rootId);

  const searchIn = (path) => {
    const annotated = annotatePathMoveNumbers(treeNodes, path);
    const whiteEntry = annotated.find((e) => e.moveNumber === moveNumber && e.moverSide === 'w');
    const blackEntry = annotated.find((e) => e.moveNumber === moveNumber && e.moverSide === 'b');
    const beforeWhiteEntry = annotated.find(
      (e) => e.nextMoveNumber === moveNumber && e.nextSideToMove === 'w'
    );

    if (before) {
      if (side === 'b' && whiteEntry) return { primaryId: whiteEntry.id, alternateIds: [] };
      if (beforeWhiteEntry) return { primaryId: beforeWhiteEntry.id, alternateIds: [] };
    }
    if (side === 'b') {
      if (blackEntry) return { primaryId: blackEntry.id, alternateIds: whiteEntry ? [whiteEntry.id] : [] };
      if (whiteEntry) return { primaryId: whiteEntry.id, alternateIds: [] };
    }
    if (side === 'w') {
      if (whiteEntry) {
        const alts = [];
        if (beforeWhiteEntry) alts.push(beforeWhiteEntry.id);
        if (blackEntry) alts.push(blackEntry.id);
        return { primaryId: whiteEntry.id, alternateIds: alts };
      }
      if (beforeWhiteEntry) return { primaryId: beforeWhiteEntry.id, alternateIds: [] };
    }

    // Side unspecified: primary is White's move N (or Black's if FEN started on Black move N),
    // with alternates beforeWhite (ready to play White's Nth move) and Black's move N (ready to play N+1).
    const alts = [];
    if (whiteEntry) {
      if (beforeWhiteEntry) alts.push(beforeWhiteEntry.id);
      if (blackEntry) alts.push(blackEntry.id);
      return { primaryId: whiteEntry.id, alternateIds: alts };
    }
    if (blackEntry) {
      if (beforeWhiteEntry) alts.push(beforeWhiteEntry.id);
      return { primaryId: blackEntry.id, alternateIds: alts };
    }
    if (beforeWhiteEntry) {
      return { primaryId: beforeWhiteEntry.id, alternateIds: [] };
    }
    return null;
  };

  return searchIn(branchPath) || searchIn(mainPath) || { primaryId: null, alternateIds: [] };
}

// ── Square & Move Phonetic Scoring Engine ────────────────────────────────────
function matchFileTokens(tok) {
  const out = [];
  const seen = new Set();
  for (const file of 'abcdefgh') {
    if (FILE_EXACT[file].has(tok)) {
      out.push({ file, score: 1.0 });
      seen.add(file);
    }
  }
  for (const file of 'abcdefgh') {
    if (!seen.has(file) && FILE_FUZZY[file].has(tok)) {
      // Single-letter phonetic consonant confusion (p/v->b, s/x->f, j->g, z->c, t->d)
      const isConfusableLetter = /^[a-z]$/.test(tok) && tok !== file;
      out.push({ file, score: isConfusableLetter ? 0.74 : 0.78 });
      seen.add(file);
    }
  }
  return out;
}

function matchFileToken(tok) {
  return matchFileTokens(tok)[0] || null;
}

function matchRankToken(tok) {
  for (const rank of '12345678') {
    if (RANK_EXACT[rank].has(tok)) return { rank, score: 1.0 };
  }
  for (const rank of '12345678') {
    if (RANK_FUZZY[rank].has(tok)) return { rank, score: 0.78 };
  }
  return null;
}

function matchPieceTokens(tok) {
  const out = [];
  const seen = new Set();
  for (const p of ['n', 'b', 'r', 'q', 'k', 'p']) {
    if (PIECE_EXACT_SCORE[p].has(tok)) {
      out.push({ piece: p, score: 1.0 });
      seen.add(p);
    }
  }
  for (const p of ['n', 'b', 'r', 'q', 'k', 'p']) {
    if (!seen.has(p) && PIECE_SYNONYMS[p].has(tok)) {
      out.push({ piece: p, score: 0.82 });
      seen.add(p);
    }
  }
  return out;
}

function matchPieceToken(tok) {
  return matchPieceTokens(tok)[0] || null;
}

function normalizedEditSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const la = a.length;
  const lb = b.length;
  const dp = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
  for (let i = 0; i <= la; i++) dp[i][0] = i;
  for (let j = 0; j <= lb; j++) dp[0][j] = j;
  for (let i = 1; i <= la; i++) {
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return 1 - dp[la][lb] / Math.max(la, lb);
}

/**
 * Try to parse a chessboard square starting at span[idx].
 * Returns array of { square, consumed, score } candidates.
 */
function parseSquareCandidatesAt(span, idx) {
  const results = [];
  if (idx >= span.length) return results;
  const t0 = span[idx];

  // 1. Direct square token like "e4", "c6", "h7"
  if (/^[a-h][1-8]$/.test(t0)) {
    results.push({ square: t0, consumed: 1, score: 1.0 });
    return results;
  }

  // 2. Direct SAN-like token with check/capture markers stripped ("e4+", "f6#", "d4!")
  const cleaned = t0.replace(/[+#!?]/g, '');
  if (/^[a-h][1-8]$/.test(cleaned)) {
    results.push({ square: cleaned, consumed: 1, score: 0.98 });
    return results;
  }

  // 2b. Single-token ASR alpha-digit confusion ("p4" -> b4, "s3" -> f3, "j3" -> g3, "z4" -> c4, "v4" -> b4, "t4" -> d4)
  if (/^[a-z][1-8]$/.test(cleaned)) {
    const fileCands = matchFileTokens(cleaned[0]);
    for (const fc of fileCands) {
      results.push({ square: `${fc.file}${cleaned[1]}`, consumed: 1, score: Math.min(0.84, fc.score + 0.04) });
    }
  }

  // 3. Fused ASR square homophones ("before" -> b4/e4, "afar" -> a4, "86" -> h6/a6)
  if (FUSED_SQUARE_HINTS[t0]) {
    for (const h of FUSED_SQUARE_HINTS[t0]) {
      results.push({ square: h.sq, consumed: 1, score: h.score });
    }
  }

  // 4. Two-token square ("e" "4", "see" "six", "at" "three", "b" "for", "8" "3", "age" "4")
  if (idx + 1 < span.length) {
    const fCands = matchFileTokens(t0);
    const r = matchRankToken(span[idx + 1]);
    if (fCands.length > 0 && r) {
      let penalty = 0;
      if (t0 === 'the' || t0 === 'at' || t0 === 'of' || t0 === 'if' || t0 === 'he') penalty += 0.08;
      if (span[idx + 1] === 'to' || span[idx + 1] === 'for') penalty += 0.06;
      for (const f of fCands) {
        const sc = Math.max(0.58, Math.min(0.98, (f.score + r.score) / 2 - penalty));
        results.push({ square: `${f.file}${r.rank}`, consumed: 2, score: sc });
      }
    }
  }

  return results;
}

/**
 * Score a token span (length 1..6) against ALL legal moves in the given Chess instance.
 * Returns top matching moves sorted by score desc: [{ move, score, kind }].
 */
function matchSpanToLegalMoves(span, chess, lastMoveTo = null) {
  if (!span || span.length === 0) return [];
  const legal = chess.moves({ verbose: true });
  if (legal.length === 0) return [];

  const joined = span.join(' ');
  const matches = new Map(); // uci -> { move, score, kind }
  const record = (move, score, kind) => {
    const uci = `${move.from}${move.to}${move.promotion || ''}`;
    const prev = matches.get(uci);
    if (!prev || score > prev.score) {
      matches.set(uci, { move, score, kind });
    }
  };

  // ── 1. Direct SAN match (single token like "nf3", "bxc6", "e4", "rad1", "e8=q") ──
  if (span.length === 1) {
    const raw = span[0].replace(/[+#!?=]/g, '').toLowerCase();
    for (const m of legal) {
      const sanNorm = m.san.replace(/[+#!?=]/g, '').toLowerCase();
      if (raw === sanNorm) {
        record(m, 1.0, 'exact-san');
      } else if (raw === `${m.from}${m.to}${m.promotion || ''}`) {
        record(m, 0.99, 'exact-uci');
      }
    }
    // Common single-token fused knight mishearings ("knife3" -> Nf3, "nightf3" -> Nf3)
    const fusedKnight = raw.match(/^(?:night|knife|nite|knight)([a-h]?[1-8])$/);
    if (fusedKnight) {
      const target = fusedKnight[1];
      for (const m of legal) {
        if (m.piece === 'n' && (m.to === target || (target.length === 1 && m.to[1] === target))) {
          record(m, 0.88, 'fused-knight');
        }
      }
    }
    // Single-token fused "knife3" where 'f' got swallowed into 'knife' -> knight f3
    const knifeRank = raw.match(/^knife([1-8])$/);
    if (knifeRank) {
      for (const m of legal) {
        if (m.piece === 'n' && m.to === `f${knifeRank[1]}`) {
          record(m, 0.86, 'fused-knife');
        }
      }
    }
  }

  // ── 2. Castling (kingside / queenside) ────────────────────────────────────
  const isShortCastlePhrase =
    joined === 'o-o' ||
    joined === 'o o' ||
    /^(?:castle|castles|castling)(?:\s+(?:short|kingside|king\s+side|right))?$/.test(joined) ||
    /^(?:short|kingside|king\s+side)\s+(?:castle|castles|castling)$/.test(joined);

  const isLongCastlePhrase =
    joined === 'o-o-o' ||
    joined === 'o o o' ||
    /^(?:castle|castles|castling)\s+(?:long|queenside|queen\s+side|left|big)$/.test(joined) ||
    /^(?:long|queenside|queen\s+side|big)\s+(?:castle|castles|castling)$/.test(joined);

  if (isShortCastlePhrase || isLongCastlePhrase) {
    const ks = legal.find((m) => m.san.replace(/[+#]/g, '') === 'O-O');
    const qs = legal.find((m) => m.san.replace(/[+#]/g, '') === 'O-O-O');
    if (isLongCastlePhrase && qs) {
      record(qs, 0.99, 'castle-long');
    } else if (isShortCastlePhrase) {
      const explicitShort = /short|king|o-o|o o/.test(joined);
      if (ks) {
        record(ks, explicitShort ? 0.99 : qs ? 0.92 : 0.97, 'castle-short');
      } else if (!explicitShort && qs) {
        // User simply said "castle" and only queenside castling is legal!
        record(qs, 0.94, 'castle-only');
      }
    }
  }

  // ── 3. En passant ─────────────────────────────────────────────────────────
  if (joined === 'en passant' || joined === 'on passant' || joined === 'take en passant' || joined === 'captures en passant') {
    const epMoves = legal.filter((m) => m.flags.includes('e'));
    if (epMoves.length === 1) {
      record(epMoves[0], 0.97, 'en-passant');
    }
  }

  // ── 4. Recapture ("recapture", "take back on d5") ─────────────────────────
  if (
    lastMoveTo &&
    (joined === 'recapture' || joined === 'take it back' || joined === 'capture back' || joined === 'retake')
  ) {
    const recaps = legal.filter((m) => m.to === lastMoveTo && m.captured);
    if (recaps.length === 1) {
      record(recaps[0], 0.94, 'recapture');
    } else if (recaps.length > 1) {
      // Prefer pawn recapture if available, otherwise lowest value piece
      const order = { p: 1, n: 2, b: 3, r: 4, q: 5, k: 6 };
      recaps.sort((a, b) => (order[a.piece] || 9) - (order[b.piece] || 9));
      record(recaps[0], 0.84, 'recapture-best');
    }
  }

  // ── 5. Descriptive capture by victim piece ("take the knight", "capture queen") ─
  const victimMatch = joined.match(
    /^(?:takes?|captures?|eats?|win|grab)\s+(?:the\s+)?(?:white\s+|black\s+)?(pawn|knight|night|bishop|rook|rock|queen)$/
  );
  if (victimMatch) {
    const pm = matchPieceToken(victimMatch[1]);
    if (pm) {
      const caps = legal.filter((m) => m.captured === pm.piece);
      if (caps.length === 1) {
        record(caps[0], 0.93, 'capture-victim');
      } else if (caps.length > 1 && lastMoveTo) {
        const onLast = caps.filter((m) => m.to === lastMoveTo);
        if (onLast.length === 1) record(onLast[0], 0.9, 'capture-victim-last');
      }
    }
  }

  // ── 6. Push a named pawn ("push the e pawn", "push h pawn", "advance f pawn") ─
  const pushPawnMatch = joined.match(/^(?:push|advance|move)\s+(?:the\s+)?([a-z]+)\s+pawn$/);
  if (pushPawnMatch) {
    const f = matchFileToken(pushPawnMatch[1]);
    if (f) {
      const pushes = legal.filter((m) => m.piece === 'p' && m.from[0] === f.file && !m.captured);
      if (pushes.length === 1) {
        record(pushes[0], 0.9, 'push-pawn');
      }
    }
  }

  // ── 7. Structured Spoken Move Parser (piece / disambig / capture / dest / promo) ─
  // Strip trailing "check" / "checkmate" / "mate" while noting check intent!
  let work = [...span];
  let expectsCheck = false;
  while (work.length > 1 && CHECK_WORDS.has(work[work.length - 1])) {
    const last = work.pop();
    if (last === 'check' || last === 'checkmate' || last === 'mate' || last === 'checks') {
      expectsCheck = true;
    }
  }

  // Extract trailing promotion piece ("... promotes to knight", "... equals queen", "... knight")
  let promoPiece = null;
  if (work.length >= 2) {
    const lastPiece = matchPieceToken(work[work.length - 1]);
    if (lastPiece && ['q', 'r', 'b', 'n'].includes(lastPiece.piece)) {
      let cutIdx = work.length - 1;
      let sawPromoteCue = false;
      while (cutIdx > 0 && PROMOTE_WORDS.has(work[cutIdx - 1])) {
        if (['promote', 'promotes', 'promoting', 'promoted', 'promotion', 'underpromote', 'equals', 'equal', 'becomes', 'make'].includes(work[cutIdx - 1])) {
          sawPromoteCue = true;
        }
        cutIdx -= 1;
      }
      if (sawPromoteCue && cutIdx >= 1) {
        promoPiece = lastPiece.piece;
        work = work.slice(0, cutIdx);
      }
    }
  }

  // Also handle "knife 3" / "knife three" (two tokens!)
  if (work.length === 2 && (work[0] === 'knife' || work[0] === 'nice')) {
    const r = matchRankToken(work[1]);
    if (r) {
      for (const m of legal) {
        if (m.piece === 'n' && m.to === `f${r.rank}`) {
          record(m, 0.85, 'knife-rank');
        }
      }
    }
  }

  // Try coordinate move: [fromSquare] [optional "to"/"takes"] [toSquare]
  const fromSqCands = parseSquareCandidatesAt(work, 0);
  for (const fCand of fromSqCands) {
    let nextIdx = fCand.consumed;
    let sawCapture = false;
    while (nextIdx < work.length && (PREP_WORDS.has(work[nextIdx]) || CAPTURE_WORDS.has(work[nextIdx]))) {
      if (CAPTURE_WORDS.has(work[nextIdx])) sawCapture = true;
      nextIdx += 1;
    }
    if (nextIdx < work.length) {
      const toSqCands = parseSquareCandidatesAt(work, nextIdx);
      for (const tCand of toSqCands) {
        if (nextIdx + tCand.consumed === work.length) {
          for (const m of legal) {
            if (m.from === fCand.square && m.to === tCand.square) {
              if (promoPiece && m.promotion !== promoPiece) continue;
              if (!promoPiece && m.promotion && m.promotion !== 'q') continue;
              let sc = (fCand.score + tCand.score) / 2;
              if (sawCapture && m.captured) sc += 0.03;
              if (sawCapture && !m.captured) sc -= 0.12;
              if (expectsCheck && (m.san.includes('+') || m.san.includes('#'))) sc += 0.03;
              record(m, Math.min(0.99, sc), 'coord-move');
            }
          }
        }
      }
    }
  }

  // Try standard spoken algebraic:
  // [optional piece] [optional disambig file/rank] [optional takes/to/on] [destSquare]
  // Note: handle "d takes c4", "bishop takes c6", "knight b to d2", "rook from a to d1", "takes on d5", "e4"
  const parseAlgebraic = (startIdx, pieceCand, pieceScore) => {
    let i = startIdx;
    // Skip leading "the" / "my" / "from"
    while (i < work.length && (work[i] === 'the' || work[i] === 'my' || work[i] === 'from' || work[i] === 'on')) {
      i += 1;
    }
    if (i >= work.length) return;

    // Helper to finish matching destination square at index `destIdx`
    const tryDestAt = (destIdx, disambigFile, disambigRank, sawCapture, extraPenalty = 0) => {
      let j = destIdx;
      let cap = sawCapture;
      while (j < work.length && (PREP_WORDS.has(work[j]) || CAPTURE_WORDS.has(work[j]))) {
        if (CAPTURE_WORDS.has(work[j])) cap = true;
        j += 1;
      }
      if (j >= work.length) return;

      const destCands = parseSquareCandidatesAt(work, j);
      for (const dCand of destCands) {
        if (j + dCand.consumed !== work.length) continue;

        const pawnMovesOnDest = legal.filter((m) => m.to === dCand.square && m.piece === 'p');
        const allMovesOnDest = legal.filter((m) => m.to === dCand.square);

        for (const m of legal) {
          if (m.to !== dCand.square) continue;
          if (pieceCand && m.piece !== pieceCand) continue;
          // If no piece was named AND no capture/disambig was named:
          // - Always prefer pawn moves if a pawn can legally reach this square.
          // - Unambiguous destination rescue: if NO pawn can legally reach this square AND
          //   only ONE legal piece move lands here (e.g. Rg1, Ke2, Na3, Nh3, Qh5), allow it!
          let destRescuePenalty = 0;
          if (!pieceCand && !disambigFile && !disambigRank && !cap && m.piece !== 'p') {
            if (pawnMovesOnDest.length === 0 && allMovesOnDest.length === 1) {
              destRescuePenalty = 0.14;
            } else {
              continue;
            }
          }
          if (disambigFile && m.from[0] !== disambigFile) continue;
          if (disambigRank && m.from[1] !== disambigRank) continue;
          if (promoPiece && m.promotion !== promoPiece) continue;
          if (!promoPiece && m.promotion && m.promotion !== 'q') continue;

          let sc = (pieceScore + dCand.score) / 2 - extraPenalty - destRescuePenalty;
          if (cap) {
            if (m.captured) sc += 0.05;
            else sc -= 0.18;
          } else if (m.captured && pieceCand === 'p' && !disambigFile) {
            sc -= 0.08;
          }
          if (expectsCheck) {
            if (m.san.includes('+') || m.san.includes('#')) sc += 0.03;
            else sc -= 0.04;
          }
          // Reward disambiguation match
          if (disambigFile || disambigRank) sc += 0.03;
          // Slight preference for explicit piece match over bare square
          if (pieceCand && pieceCand !== 'p') sc += 0.02;

          record(m, Math.min(0.99, sc), 'algebraic');
        }
      }
    };

    // Case A: Direct destination (e.g. "knight f3", "knight takes f6", "takes d5", "e4")
    tryDestAt(i, null, null, false, 0);

    // Case B: Leading disambiguation file or rank before dest ("d takes c4", "rook a to d1", "knight g f3", "rook 1 d2")
    const fTok = matchFileToken(work[i]);
    if (fTok && i + 1 < work.length) {
      const fPen = fTok.score < 0.9 ? 0.06 : 0;
      // Avoid interpreting "a" or "the" as disambiguation unless followed by capture/prep/square
      const nextTok = work[i + 1];
      const looksLikeDisambig =
        CAPTURE_WORDS.has(nextTok) ||
        PREP_WORDS.has(nextTok) ||
        parseSquareCandidatesAt(work, i + 1).length > 0;
      if (looksLikeDisambig) {
        // For "d takes c4" without piece name, could be pawn capture (dxc4) OR piece on d-file capture
        tryDestAt(i + 1, fTok.file, null, false, fPen);
      }
    }

    const rTok = matchRankToken(work[i]);
    if (rTok && i + 1 < work.length && pieceCand && pieceCand !== 'p') {
      const rPen = rTok.score < 0.9 ? 0.06 : 0;
      tryDestAt(i + 1, null, rTok.rank, false, rPen);
    }

    // Case C: Full disambiguation square ("knight on b1 to d2" or "rook a1 d1")
    const disSqCands = parseSquareCandidatesAt(work, i);
    for (const ds of disSqCands) {
      if (i + ds.consumed < work.length) {
        tryDestAt(i + ds.consumed, ds.square[0], ds.square[1], false, 0);
      }
    }
  };

  // Try with ALL plausible leading piece tokens (e.g. "keen" tries both Queen & King!)
  const pCands = matchPieceTokens(work[0]);
  if (pCands.length > 0 && work.length >= 2) {
    const isSingleLetterFile = /^[a-h]$/.test(work[0]);
    if (!isSingleLetterFile) {
      for (const pc of pCands) {
        parseAlgebraic(1, pc.piece, pc.score);
      }
    } else if (work[0] === 'b') {
      parseAlgebraic(1, 'b', 0.84);
      parseAlgebraic(0, null, 0.92);
    }
  } else if (work.length >= 2 && work[0].length >= 3 && !CAPTURE_WORDS.has(work[0]) && !PREP_WORDS.has(work[0])) {
    // Unknown/mangled piece word rescue (e.g. "knite h3", "bishup a3", "rouk g1") via edit similarity
    const canonicalPieces = [
      ['n', 'knight'],
      ['b', 'bishop'],
      ['r', 'rook'],
      ['q', 'queen'],
      ['k', 'king'],
      ['p', 'pawn'],
    ];
    for (const [pCode, pWord] of canonicalPieces) {
      const sim = normalizedEditSimilarity(work[0], pWord);
      if (sim >= 0.65) {
        parseAlgebraic(1, pCode, Math.min(0.84, sim));
      }
    }
  }

  // Try without leading piece token (pawn moves, pawn captures like "d takes c4", or unambiguous piece destinations)
  parseAlgebraic(0, null, 0.94);

  // Also handle fused "details c4" -> "d takes c4" (super common Whisper error!)
  if (work.length >= 2 && (work[0] === 'details' || work[0] === 'detakes')) {
    const destCands = parseSquareCandidatesAt(work, 1);
    for (const d of destCands) {
      if (1 + d.consumed === work.length) {
        for (const m of legal) {
          if (m.piece === 'p' && m.from[0] === 'd' && m.captured && m.to === d.square) {
            record(m, 0.86, 'fused-dtakes');
          }
        }
      }
    }
  }

  return Array.from(matches.values())
    .filter((x) => x.score >= 0.62)
    .sort((a, b) => b.score - a.score);
}

/**
 * Beam-Search Move-Chain Decoder:
 * Decodes a contiguous slice of tokens into the highest-scoring legal sequence of 1..N chess moves,
 * advancing the virtual Chess board at every ply!
 */
function decodeMoveChainBeam(tokens, startIdx, maxEndIdx, startFen, initialLastMoveTo = null) {
  const BEAM_WIDTH = 8;
  const MAX_MOVE_TOKENS = 6;

  let beams = [
    {
      idx: startIdx,
      fen: startFen,
      lastMoveTo: initialLastMoveTo,
      moves: [],
      totalScore: 0,
      coveredTokens: 0,
    },
  ];

  const completed = [];

  while (beams.length > 0) {
    const nextBeams = [];

    for (const beam of beams) {
      // Advance over harmless inter-move connectors ("and", "then", "uh", "play")
      let pos = beam.idx;
      let skipped = 0;
      while (
        pos < maxEndIdx &&
        (tokens[pos] === 'and' ||
          tokens[pos] === 'then' ||
          tokens[pos] === 'uh' ||
          tokens[pos] === 'um' ||
          tokens[pos] === 'play' ||
          tokens[pos] === 'plays' ||
          tokens[pos] === 'with')
      ) {
        pos += 1;
        skipped += 1;
      }

      if (pos >= maxEndIdx) {
        if (beam.moves.length > 0) completed.push(beam);
        continue;
      }

      // Stop if we hit a clear non-move command keyword AFTER already decoding at least one move
      if (beam.moves.length > 0 && isClearCommandStart(tokens, pos)) {
        completed.push(beam);
        continue;
      }

      const chess = new Chess(beam.fen);
      let expanded = false;

      const maxLen = Math.min(MAX_MOVE_TOKENS, maxEndIdx - pos);
      for (let len = 1; len <= maxLen; len++) {
        // Don't cross a hard command boundary inside a single move span (except index 0)
        if (len > 1 && isClearCommandStart(tokens, pos + len - 1)) {
          break;
        }
        const span = tokens.slice(pos, pos + len);
        const cands = matchSpanToLegalMoves(span, chess, beam.lastMoveTo);
        if (cands.length === 0) continue;

        // Keep top 2 candidates per span length to resolve ambiguities on later plies
        for (const cand of cands.slice(0, 2)) {
          const nextChess = new Chess(beam.fen);
          const played = nextChess.move({
            from: cand.move.from,
            to: cand.move.to,
            promotion: cand.move.promotion,
          });
          if (!played) continue;
          expanded = true;
          // Prefer consuming more tokens when score is comparable (prevents splitting "knight f3" into garbage)
          const lengthBonus = len * 0.015;
          nextBeams.push({
            idx: pos + len,
            fen: nextChess.fen(),
            lastMoveTo: played.to,
            moves: [
              ...beam.moves,
              {
                san: played.san,
                uci: `${played.from}${played.to}${played.promotion || ''}`,
                from: played.from,
                to: played.to,
                promotion: played.promotion || undefined,
                score: cand.score,
              },
            ],
            totalScore: beam.totalScore + cand.score + lengthBonus,
            coveredTokens: beam.coveredTokens + len + skipped,
          });
        }
      }

      if (!expanded && beam.moves.length > 0) {
        completed.push(beam);
      }
    }

    // Prune beams: keep top BEAM_WIDTH prioritizing furthest progress + average quality
    nextBeams.sort((a, b) => {
      const avgA = a.totalScore / Math.max(1, a.moves.length);
      const avgB = b.totalScore / Math.max(1, b.moves.length);
      const rankA = a.coveredTokens * 0.45 + a.totalScore + avgA * 0.5;
      const rankB = b.coveredTokens * 0.45 + b.totalScore + avgB * 0.5;
      return rankB - rankA;
    });
    beams = nextBeams.slice(0, BEAM_WIDTH);
  }

  if (completed.length === 0) return null;

  completed.sort((a, b) => {
    const avgA = a.totalScore / a.moves.length;
    const avgB = b.totalScore / b.moves.length;
    const rankA = a.coveredTokens * 0.6 + avgA * 1.2 + a.moves.length * 0.15;
    const rankB = b.coveredTokens * 0.6 + avgB * 1.2 + b.moves.length * 0.15;
    return rankB - rankA;
  });

  const best = completed[0];
  const avgConfidence = best.moves.reduce((sum, m) => sum + m.score, 0) / best.moves.length;
  return {
    moves: best.moves,
    endIdx: best.idx,
    endFen: best.fen,
    confidence: Math.min(0.99, avgConfidence),
  };
}

// ── Command Recognizers (Navigation, Engine Lines, Board & App Controls) ─────

function isClearCommandStart(tokens, idx) {
  if (idx >= tokens.length) return false;
  return tryParseCommandAt(tokens, idx, { probeOnly: true }) !== null;
}

/**
 * Try to parse a non-move Aris command starting at tokens[idx].
 * Returns { action, consumed, confidence } or null.
 */
function tryParseCommandAt(tokens, idx, { engineNames = [] } = {}) {
  const t0 = tokens[idx];
  const t1 = tokens[idx + 1] || '';
  const t2 = tokens[idx + 2] || '';
  const t3 = tokens[idx + 3] || '';
  const slice6 = tokens.slice(idx, idx + 8).join(' ');

  // ── 1. Stop listening / cancel voice ──────────────────────────────────────
  if (
    /^(?:stop\s+listening|turn\s+off\s+(?:voice|mic|microphone)|disable\s+voice|close\s+voice|cancel\s+voice|mute\s+mic)\b/.test(
      slice6
    )
  ) {
    const m = slice6.match(
      /^(?:stop\s+listening|turn\s+off\s+(?:voice|mic|microphone)|disable\s+voice|close\s+voice|cancel\s+voice|mute\s+mic)/
    );
    return {
      action: { type: 'stop_listening', label: 'Stop listening' },
      consumed: m[0].split(' ').length,
      confidence: 0.98,
    };
  }

  // ── 2. Voice batch Undo / Revert ("undo that", "revert that", "undo voice") ─
  if (/^(?:undo\s+(?:that|voice|last\s+command)|revert(?:\s+that)?)\b/.test(slice6)) {
    const m = slice6.match(/^(?:undo\s+(?:that|voice|last\s+command)|revert(?:\s+that)?)/);
    return {
      action: { type: 'undo_voice', label: 'Undo' },
      consumed: m[0].split(' ').length,
      confidence: 0.96,
    };
  }

  // ── 3. Jump to Start / Beginning ──────────────────────────────────────────
  if (
    /^(?:(?:go(?:\s+back)?|jump|return|skip|reset)\s+(?:to\s+)?(?:the\s+)?)?(?:beginning|start\s+of\s+(?:the\s+)?(?:game|line|board)|very\s+start|first\s+position|starting\s+position)\b/.test(
      slice6
    ) ||
    /^(?:go(?:\s+back)?|jump|return)\s+to\s+(?:the\s+)?start\b/.test(slice6)
  ) {
    const m =
      slice6.match(
        /^(?:(?:go(?:\s+back)?|jump|return|skip|reset)\s+(?:to\s+)?(?:the\s+)?)?(?:beginning|start\s+of\s+(?:the\s+)?(?:game|line|board)|very\s+start|first\s+position|starting\s+position)/
      ) || slice6.match(/^(?:go(?:\s+back)?|jump|return)\s+to\s+(?:the\s+)?start/);
    return {
      action: { type: 'goto_start', label: 'Start' },
      consumed: m[0].split(' ').length,
      confidence: 0.97,
    };
  }

  // ── 4. Jump to End / Latest move ──────────────────────────────────────────
  if (
    /^(?:(?:go|jump|skip)\s+(?:to\s+)?(?:the\s+)?)?(?:end\s+of\s+(?:the\s+)?(?:game|line)|last\s+move|latest\s+move|final\s+position)\b/.test(
      slice6
    ) ||
    /^(?:go|jump|skip)\s+to\s+(?:the\s+)?end\b/.test(slice6)
  ) {
    const m =
      slice6.match(
        /^(?:(?:go|jump|skip)\s+(?:to\s+)?(?:the\s+)?)?(?:end\s+of\s+(?:the\s+)?(?:game|line)|last\s+move|latest\s+move|final\s+position)/
      ) || slice6.match(/^(?:go|jump|skip)\s+to\s+(?:the\s+)?end/);
    return {
      action: { type: 'goto_end', label: 'End' },
      consumed: m[0].split(' ').length,
      confidence: 0.97,
    };
  }

  // ── 5. Return to Mainline ─────────────────────────────────────────────────
  if (
    /^(?:(?:go(?:\s+back)?|return|back|jump)\s+(?:to\s+)?(?:the\s+)?)?(?:main\s+line|mainline)\b/.test(
      slice6
    )
  ) {
    const m = slice6.match(
      /^(?:(?:go(?:\s+back)?|return|back|jump)\s+(?:to\s+)?(?:the\s+)?)?(?:main\s+line|mainline)/
    );
    return {
      action: { type: 'goto_mainline', label: 'Main line' },
      consumed: m[0].split(' ').length,
      confidence: 0.96,
    };
  }

  // ── 6. Variation Management (promote / delete / switch) ───────────────────
  if (/^(?:promote\s+(?:this\s+)?(?:variation|line)|make\s+(?:this\s+)?(?:the\s+)?(?:main\s+line|mainline))\b/.test(slice6)) {
    const m = slice6.match(/^(?:promote\s+(?:this\s+)?(?:variation|line)|make\s+(?:this\s+)?(?:the\s+)?(?:main\s+line|mainline))/);
    return {
      action: { type: 'promote_variation', label: 'Promote variation' },
      consumed: m[0].split(' ').length,
      confidence: 0.96,
    };
  }
  if (/^(?:delete|remove)\s+(?:this\s+)?(?:variation|branch)\b/.test(slice6)) {
    const m = slice6.match(/^(?:delete|remove)\s+(?:this\s+)?(?:variation|branch)/);
    return {
      action: { type: 'delete_variation', label: 'Delete variation' },
      consumed: m[0].split(' ').length,
      confidence: 0.96,
    };
  }
  if (/^(?:(?:next|other|switch|previous|prev)\s+(?:the\s+)?variation|switch\s+variations)\b/.test(slice6)) {
    const m = slice6.match(/^(?:(?:next|other|switch|previous|prev)\s+(?:the\s+)?variation|switch\s+variations)/);
    const dir = /^(?:previous|prev)/.test(m[0]) ? -1 : 1;
    return {
      action: { type: 'switch_variation', direction: dir, label: dir > 0 ? 'Next variation' : 'Prev variation' },
      consumed: m[0].split(' ').length,
      confidence: 0.95,
    };
  }

  // ── 7. Jump to Specific Move Number ───────────────────────────────────────
  // Supports:
  //   "go back to move number 10", "go back to move 10", "jump to move 14",
  //   "go to black's move 10", "before move 10", "move number 12",
  //   "white's 10th move", "go back to the 10th move", "move 10 for black"
  {
    let i = idx;
    let sawNavVerb = false;
    let before = false;
    let side = null;

    // Optional verb prefix: "go back to", "go to", "jump to", "back to", "skip to", "return to"
    if (['go', 'jump', 'skip', 'return', 'back'].includes(tokens[i])) {
      sawNavVerb = true;
      i += 1;
      if (tokens[i] === 'back' || tokens[i] === 'forward') i += 1;
      if (tokens[i] === 'before') {
        before = true;
        i += 1;
      } else if (tokens[i] === 'to' || tokens[i] === 'at') {
        i += 1;
      }
      if (tokens[i] === 'before') {
        before = true;
        i += 1;
      }
      if (tokens[i] === 'the') i += 1;
    } else if (tokens[i] === 'before' && (tokens[i + 1] === 'move' || tokens[i + 1] === 'white' || tokens[i + 1] === 'black')) {
      sawNavVerb = true;
      before = true;
      i += 1;
    }

    // Optional side prefix ("black move 10", "white 12th move")
    if (tokens[i] === 'white' || tokens[i] === 'black') {
      side = tokens[i] === 'white' ? 'w' : 'b';
      i += 1;
    }

    // Form A: "move [number] <N> [for white|black]"
    if (tokens[i] === 'move' || tokens[i] === 'turn') {
      let j = i + 1;
      if (tokens[j] === 'number' || tokens[j] === 'no') j += 1;
      const num = parseNumberAt(tokens, j, { allowLooseHomophones: true });
      if (num && num.value >= 1 && num.value <= 250) {
        let end = j + num.consumed;
        // Optional trailing side ("for black", "white", "black")
        if (tokens[end] === 'for' && (tokens[end + 1] === 'white' || tokens[end + 1] === 'black')) {
          side = tokens[end + 1] === 'white' ? 'w' : 'b';
          end += 2;
        } else if (
          (tokens[end] === 'white' || tokens[end] === 'black') &&
          tokens[end + 1] !== 'to'
        ) {
          side = tokens[end] === 'white' ? 'w' : 'b';
          end += 1;
        }
        const sideLbl = side === 'w' ? ' (W)' : side === 'b' ? ' (B)' : '';
        return {
          action: {
            type: 'goto_move',
            moveNumber: num.value,
            side,
            before,
            label: `${before ? 'Before ' : ''}Move ${num.value}${sideLbl}`,
          },
          consumed: end - idx,
          confidence: sawNavVerb ? 0.98 : 0.93,
        };
      }
    }

    // Form B: "<ordinal> move" (e.g., "go back to the 10th move", "white's 12th move")
    if (sawNavVerb || side) {
      const ord = parseNumberAt(tokens, i, { allowLooseHomophones: false });
      if (ord && ord.isOrdinal && ord.value >= 1 && ord.value <= 250 && tokens[i + ord.consumed] === 'move') {
        const end = i + ord.consumed + 1;
        const sideLbl = side === 'w' ? ' (W)' : side === 'b' ? ' (B)' : '';
        return {
          action: {
            type: 'goto_move',
            moveNumber: ord.value,
            side,
            before,
            label: `${before ? 'Before ' : ''}Move ${ord.value}${sideLbl}`,
          },
          consumed: end - idx,
          confidence: 0.96,
        };
      }
    }
  }

  // ── 8. Play Engine Candidate Line (#1 – #5, optional depth & engine name) ─
  // Supports:
  //   "play the 3rd line", "play third line", "play line 3", "play line number 2",
  //   "play the top line", "play the best move", "play engine move", "play best line",
  //   "play the 3rd line 4 moves deep", "play the 2nd line for 3 moves",
  //   "play the first 4 moves of the 2nd line", "play the whole 1st line",
  //   "play stockfish's 2nd line", "third line", "2nd line", "line 3"
  {
    let i = idx;
    let sawVerb = false;
    let engineQuery = null;

    if (['play', 'plays', 'show', 'shows', 'try', 'do', 'use', 'execute', 'follow', 'pick', 'take'].includes(tokens[i])) {
      sawVerb = true;
      i += 1;
    }
    if (tokens[i] === 'me') i += 1;
    if (tokens[i] === 'the') i += 1;

    // Optional engine name prefix ("stockfish", "leela", "lc0", "obsidian", or active profile name)
    if (tokens[i]) {
      const matchedEngine = engineNames.find(
        (name) => name && (name.toLowerCase().includes(tokens[i]) || tokens[i].includes(name.toLowerCase().split(/\s+/)[0]))
      );
      if (
        (matchedEngine && tokens[i].length >= 3) ||
        ['stockfish', 'leela', 'lc0', 'komodo', 'dragon', 'obsidian', 'berserk', 'engine'].includes(tokens[i])
      ) {
        if (tokens[i] !== 'engine') engineQuery = matchedEngine || tokens[i];
        i += 1;
        if (tokens[i] === 'the') i += 1;
      }
    }

    // Form A: "first <K> moves of [the] <ordinal> line" / "top <K> moves of line <N>"
    if (
      (tokens[i] === 'first' || tokens[i] === 'top' || tokens[i] === 'next') &&
      parseNumberAt(tokens, i + 1, { allowLooseHomophones: true })
    ) {
      const depthNum = parseNumberAt(tokens, i + 1, { allowLooseHomophones: true });
      const afterDepth = i + 1 + depthNum.consumed;
      if (
        ['move', 'moves', 'ply', 'plies'].includes(tokens[afterDepth]) &&
        tokens[afterDepth + 1] === 'of'
      ) {
        let k = afterDepth + 2;
        if (tokens[k] === 'the') k += 1;
        let lineNum = null;
        let end = k;
        if (tokens[k] === 'line') {
          let m = k + 1;
          if (tokens[m] === 'number' || tokens[m] === 'no') m += 1;
          const n = parseNumberAt(tokens, m, { allowLooseHomophones: true });
          if (n && n.value >= 1 && n.value <= 5) {
            lineNum = n.value;
            end = m + n.consumed;
          }
        } else {
          const n = parseNumberAt(tokens, k, { allowLooseHomophones: false });
          if (n && n.value >= 1 && n.value <= 5 && ['line', 'engine', 'pv', 'suggestion', 'option', 'choice'].includes(tokens[k + n.consumed])) {
            lineNum = n.value;
            end = k + n.consumed + 1;
            if (tokens[end] === 'line') end += 1;
          }
        }
        if (lineNum != null) {
          const plies = Math.max(1, Math.min(10, depthNum.value));
          return {
            action: {
              type: 'play_line',
              lineIndex: lineNum - 1,
              plies,
              engineQuery,
              label: `Line #${lineNum} (${plies} ${plies === 1 ? 'ply' : 'plies'})`,
            },
            consumed: end - idx,
            confidence: 0.97,
          };
        }
      }
    }

    // Check for "whole" / "full" / "entire" modifier before ordinal line
    let fullLine = false;
    if (['whole', 'full', 'entire'].includes(tokens[i])) {
      fullLine = true;
      i += 1;
    }

    let lineNum = null;
    let end = i;

    // Form B: "line [number] <1..5>"
    if (tokens[i] === 'line' || tokens[i] === 'pv' || tokens[i] === 'option' || tokens[i] === 'choice') {
      let j = i + 1;
      if (tokens[j] === 'number' || tokens[j] === 'no') j += 1;
      const n = parseNumberAt(tokens, j, { allowLooseHomophones: true });
      if (n && n.value >= 1 && n.value <= 5) {
        lineNum = n.value;
        end = j + n.consumed;
      }
    }
    // Form C: "<ordinal|top|best> [engine] <line|move|suggestion|option|choice|pv>"
    else if (tokens[i] === 'engine' && ['move', 'line', 'suggestion'].includes(tokens[i + 1])) {
      lineNum = 1;
      end = i + 2;
    } else if (tokens[i] === 'second' && tokens[i + 1] === 'best' && ['move', 'line', 'option', 'choice'].includes(tokens[i + 2])) {
      lineNum = 2;
      end = i + 3;
    } else {
      const n = parseNumberAt(tokens, i, { allowLooseHomophones: false });
      if (n && n.value >= 1 && n.value <= 5) {
        let j = i + n.consumed;
        if (tokens[j] === 'engine' || tokens[j] === 'candidate' || tokens[j] === 'best') j += 1;
        const noun = tokens[j];
        if (
          noun === 'line' ||
          noun === 'pv' ||
          noun === 'option' ||
          noun === 'choice' ||
          noun === 'suggestion' ||
          ((n.isOrdinal || tokens[i] === 'top' || tokens[i] === 'best') && noun === 'move' && (sawVerb || tokens[i] === 'top' || tokens[i] === 'best'))
        ) {
          lineNum = n.value;
          end = j + 1;
        }
      }
    }

    if (lineNum != null) {
      let plies = fullLine ? 6 : 1;
      // Optional trailing depth: "for 3 moves", "3 moves deep", "4 plies", "two moves"
      let dIdx = end;
      if (tokens[dIdx] === 'for') dIdx += 1;
      const dNum = parseNumberAt(tokens, dIdx, { allowLooseHomophones: true });
      if (dNum && dNum.value >= 1 && dNum.value <= 12) {
        const unit = tokens[dIdx + dNum.consumed];
        if (['move', 'moves', 'ply', 'plies', 'step', 'steps'].includes(unit)) {
          plies = dNum.value;
          end = dIdx + dNum.consumed + 1;
          if (tokens[end] === 'deep' || tokens[end] === 'ahead') end += 1;
        }
      }
      return {
        action: {
          type: 'play_line',
          lineIndex: lineNum - 1,
          plies,
          engineQuery,
          label: plies > 1 ? `Line #${lineNum} (${plies} moves)` : `Line #${lineNum}`,
        },
        consumed: end - idx,
        confidence: sawVerb ? 0.98 : 0.94,
      };
    }
  }

  // ── 9. Relative Navigation (back / forward / undo / takeback) ─────────────
  // Supports: "go back", "go back 3 moves", "back 2", "step back 4 moves",
  //   "previous move", "undo", "undo 2 moves", "take back", "take back 2 moves",
  //   "go forward", "next move", "forward 3 moves", "go back 2 full moves"
  {
    let i = idx;
    let dir = 0;
    let isTakeback = false;

    if (
      (t0 === 'go' || t0 === 'step' || t0 === 'move') &&
      (t1 === 'back' || t1 === 'backward' || t1 === 'backwards')
    ) {
      dir = -1;
      i += 2;
    } else if (t0 === 'back' || t0 === 'backward' || t0 === 'backwards') {
      dir = -1;
      i += 1;
    } else if (t0 === 'previous' && (!t1 || t1 === 'move' || t1 === 'moves' || t1 === 'ply')) {
      dir = -1;
      i += t1 === 'move' || t1 === 'moves' || t1 === 'ply' ? 2 : 1;
    } else if (t0 === 'undo' || t0 === 'takeback') {
      dir = -1;
      isTakeback = t0 === 'takeback';
      i += 1;
      if (tokens[i] === 'last' && (tokens[i + 1] === 'move' || tokens[i + 1] === 'one')) {
        i += 2;
      }
    } else if (t0 === 'take' && t1 === 'back' && tokens[idx + 2] !== 'on') {
      dir = -1;
      isTakeback = true;
      i += 2;
    } else if ((t0 === 'go' || t0 === 'step' || t0 === 'move') && (t1 === 'forward' || t1 === 'forwards' || t1 === 'ahead')) {
      dir = 1;
      i += 2;
    } else if (t0 === 'forward' || t0 === 'forwards') {
      dir = 1;
      i += 1;
    } else if (t0 === 'next' && (t1 === 'move' || t1 === 'ply')) {
      dir = 1;
      i += 2;
    }

    if (dir !== 0) {
      let count = 1;
      let fullMoveMultiplier = 1;

      if (tokens[i] === 'by') i += 1;
      const num = parseNumberAt(tokens, i, { allowLooseHomophones: true, allowArticle: true });
      if (num && num.value >= 1 && num.value <= 100) {
        const afterNum = i + num.consumed;
        const nextW = tokens[afterNum];
        const nextW2 = tokens[afterNum + 1];
        // Make sure we don't eat "move 10" or a chess square
        if (nextW === 'full' && (nextW2 === 'move' || nextW2 === 'moves')) {
          count = num.value;
          fullMoveMultiplier = 2;
          i = afterNum + 2;
        } else if (['move', 'moves', 'ply', 'plies', 'step', 'steps', 'turn', 'turns'].includes(nextW)) {
          count = num.value;
          i = afterNum + 1;
        } else if (!nextW || ['and', 'then', 'please', 'now'].includes(nextW)) {
          count = num.value;
          i = afterNum;
        }
      } else if (['move', 'moves', 'ply', 'step'].includes(tokens[i])) {
        i += 1;
      }

      const delta = dir * count * fullMoveMultiplier;
      return {
        action: isTakeback
          ? {
              type: 'takeback',
              count: Math.abs(delta),
              label: Math.abs(delta) === 1 ? 'Takeback' : `Takeback ${Math.abs(delta)}`,
            }
          : {
              type: 'step_nav',
              delta,
              label:
                delta < 0
                  ? Math.abs(delta) === 1
                    ? 'Back 1'
                    : `Back ${Math.abs(delta)}`
                  : delta === 1
                    ? 'Forward 1'
                    : `Forward ${delta}`,
            },
        consumed: i - idx,
        confidence: 0.96,
      };
    }
  }

  // ── 10. Flip / Rotate Board ───────────────────────────────────────────────
  if (/^(?:flip|rotate|invert|turn)\s+(?:the\s+)?board\b/.test(slice6) || /^(?:flip\s+it|flip\s+sides)\b/.test(slice6)) {
    const m =
      slice6.match(/^(?:flip|rotate|invert|turn)\s+(?:the\s+)?board/) ||
      slice6.match(/^(?:flip\s+it|flip\s+sides)/);
    return {
      action: { type: 'flip_board', orientation: 'toggle', label: 'Flip board' },
      consumed: m[0].split(' ').length,
      confidence: 0.98,
    };
  }
  if (/^(?:view|play|show|look)\s+(?:from\s+)?(white|black)(?:\s+side|\s+perspective)?\b/.test(slice6)) {
    const m = slice6.match(/^(?:view|play|show|look)\s+(?:from\s+)?(white|black)(?:\s+side|\s+perspective)?/);
    const side = m[1];
    return {
      action: { type: 'flip_board', orientation: side, label: `View from ${side}` },
      consumed: m[0].split(' ').length,
      confidence: 0.95,
    };
  }

  // ── 11. Opponent Threat Arrow ─────────────────────────────────────────────
  if (
    /^(?:(?:show|enable|turn\s+on|hide|disable|turn\s+off|toggle)\s+(?:the\s+)?(?:opponent\s+)?threats?(?:\s+arrow)?|what\s+is\s+(?:the\s+)?(?:opponent\s+)?threat)\b/.test(
      slice6
    )
  ) {
    const m = slice6.match(
      /^(?:(?:show|enable|turn\s+on|hide|disable|turn\s+off|toggle)\s+(?:the\s+)?(?:opponent\s+)?threats?(?:\s+arrow)?|what\s+is\s+(?:the\s+)?(?:opponent\s+)?threat)/
    );
    let value = 'toggle';
    if (/^(?:show|enable|turn\s+on|what)/.test(m[0])) value = true;
    else if (/^(?:hide|disable|turn\s+off)/.test(m[0])) value = false;
    return {
      action: {
        type: 'toggle_threat',
        value,
        label: value === true ? 'Show threat' : value === false ? 'Hide threat' : 'Toggle threat',
      },
      consumed: m[0].split(' ').length,
      confidence: 0.97,
    };
  }

  // ── 12. Engine Pause / Resume ─────────────────────────────────────────────
  if (/^(?:pause|stop|freeze)\s+(?:the\s+)?(?:chess\s+)?engines?\b/.test(slice6)) {
    const m = slice6.match(/^(?:pause|stop|freeze)\s+(?:the\s+)?(?:chess\s+)?engines?/);
    return {
      action: { type: 'toggle_engine', value: 'pause', label: 'Pause engine' },
      consumed: m[0].split(' ').length,
      confidence: 0.97,
    };
  }
  if (/^(?:resume|start|unpause|run)\s+(?:the\s+)?(?:chess\s+)?engines?\b/.test(slice6)) {
    const m = slice6.match(/^(?:resume|start|unpause|run)\s+(?:the\s+)?(?:chess\s+)?engines?/);
    return {
      action: { type: 'toggle_engine', value: 'resume', label: 'Resume engine' },
      consumed: m[0].split(' ').length,
      confidence: 0.97,
    };
  }

  // ── 13. Auto-Play Replay ──────────────────────────────────────────────────
  if (/^(?:(?:start|begin|resume)\s+)?(?:auto\s*play|replay)\b/.test(slice6)) {
    const m = slice6.match(/^(?:(?:start|begin|resume)\s+)?(?:auto\s*play|replay)/);
    return {
      action: { type: 'toggle_autoplay', value: 'start', label: 'Auto-play' },
      consumed: m[0].split(' ').length,
      confidence: 0.96,
    };
  }
  if (/^(?:pause|stop)\s+(?:auto\s*play|replay|playback)\b/.test(slice6)) {
    const m = slice6.match(/^(?:pause|stop)\s+(?:auto\s*play|replay|playback)/);
    return {
      action: { type: 'toggle_autoplay', value: 'stop', label: 'Stop replay' },
      consumed: m[0].split(' ').length,
      confidence: 0.96,
    };
  }

  // ── 14. Copy FEN / Copy PGN / Clear Drawings / New Analysis / Play From Here ─
  if (/^copy\s+(?:the\s+)?fen\b/.test(slice6)) {
    const m = slice6.match(/^copy\s+(?:the\s+)?fen/);
    return {
      action: { type: 'copy_fen', label: 'Copy FEN' },
      consumed: m[0].split(' ').length,
      confidence: 0.97,
    };
  }
  if (/^copy\s+(?:the\s+)?pgn\b/.test(slice6)) {
    const m = slice6.match(/^copy\s+(?:the\s+)?pgn/);
    return {
      action: { type: 'copy_pgn', label: 'Copy PGN' },
      consumed: m[0].split(' ').length,
      confidence: 0.97,
    };
  }
  if (/^clear\s+(?:the\s+)?(?:arrows|drawings|highlights|annotations)\b/.test(slice6)) {
    const m = slice6.match(/^clear\s+(?:the\s+)?(?:arrows|drawings|highlights|annotations)/);
    return {
      action: { type: 'clear_drawings', label: 'Clear drawings' },
      consumed: m[0].split(' ').length,
      confidence: 0.96,
    };
  }
  if (/^(?:new\s+analysis|reset\s+(?:the\s+)?board|new\s+board)\b/.test(slice6)) {
    const m = slice6.match(/^(?:new\s+analysis|reset\s+(?:the\s+)?board|new\s+board)/);
    return {
      action: { type: 'new_analysis', label: 'New analysis' },
      consumed: m[0].split(' ').length,
      confidence: 0.96,
    };
  }
  if (/^(?:play|practice)\s+(?:from\s+here|this\s+position|against\s+(?:the\s+)?engine)\b/.test(slice6)) {
    const m = slice6.match(/^(?:play|practice)\s+(?:from\s+here|this\s+position|against\s+(?:the\s+)?engine)/);
    return {
      action: { type: 'play_from_here', label: 'Play from here' },
      consumed: m[0].split(' ').length,
      confidence: 0.96,
    };
  }

  // Note: suppress unused variable warnings cleanly
  void t2;
  void t3;
  return null;
}

// ── Main Stateful Voice Stream Compiler ──────────────────────────────────────
/**
 * Compile a potentially complex spoken stream of words into an ordered, validated
 * list of Aris actions by simulating the chess position & variation tree left-to-right.
 */
export function parseVoiceCommandStream(rawTranscript, context = {}) {
  const raw = String(rawTranscript || '').trim();
  if (isWhisperHallucination(raw)) {
    return {
      raw,
      cleaned: '',
      ignored: true,
      confidence: 0,
      actions: [],
      summary: '',
      unparsedText: '',
      targetSquare: null,
    };
  }

  const tokens = tokenizeTranscript(raw);
  if (tokens.length === 0) {
    return {
      raw,
      cleaned: '',
      ignored: true,
      confidence: 0,
      actions: [],
      summary: '',
      unparsedText: '',
      targetSquare: null,
    };
  }

  const rootId = context.rootId || 'root';
  const baseTree = context.treeNodes || {
    [rootId]: {
      id: rootId,
      fen: context.fen || new Chess().fen(),
      san: 'Start',
      uci: null,
      parentId: null,
      childrenIds: [],
      depth: 0,
    },
  };
  let simNodeId = context.activeNodeId && baseTree[context.activeNodeId] ? context.activeNodeId : rootId;
  let simFen = context.fen || baseTree[simNodeId]?.fen || new Chess().fen();
  let simLastMoveTo =
    baseTree[simNodeId]?.uci && baseTree[simNodeId].uci.length >= 4
      ? baseTree[simNodeId].uci.slice(2, 4)
      : null;

  const engineNames = Array.isArray(context.engineNames) ? context.engineNames : [];
  const actions = [];
  const confidences = [];
  const unparsedTokens = [];
  let targetSquare = null;

  const advanceVirtualTreeStep = (delta) => {
    let curr = simNodeId;
    if (delta < 0) {
      for (let s = 0; s < Math.abs(delta); s++) {
        const pid = baseTree[curr]?.parentId;
        if (!pid) break;
        curr = pid;
      }
    } else if (delta > 0) {
      for (let s = 0; s < delta; s++) {
        const cid = baseTree[curr]?.childrenIds?.[0];
        if (!cid) break;
        curr = cid;
      }
    }
    simNodeId = curr;
    simFen = baseTree[curr]?.fen || simFen;
    simLastMoveTo =
      baseTree[curr]?.uci && baseTree[curr].uci.length >= 4 ? baseTree[curr].uci.slice(2, 4) : null;
  };

  let idx = 0;
  let pendingMoveJumpAlts = null; // Smart disambiguation when "go back to move 10 and play Nf3" could mean before or after 10.X

  while (idx < tokens.length) {
    // 1. Try matching a structured command at `idx`
    const cmd = tryParseCommandAt(tokens, idx, { engineNames });
    if (cmd) {
      pendingMoveJumpAlts = null;
      const act = { ...cmd.action };

      // Update virtual simulation state so subsequent moves in the same stream validate on the NEW board!
      if (act.type === 'goto_move') {
        const resolved = resolveMoveNumberNodes(
          baseTree,
          simNodeId,
          rootId,
          act.moveNumber,
          act.side,
          act.before
        );
        if (resolved.primaryId) {
          act.resolvedNodeId = resolved.primaryId;
          simNodeId = resolved.primaryId;
          simFen = baseTree[resolved.primaryId].fen;
          simLastMoveTo =
            baseTree[resolved.primaryId].uci?.slice(2, 4) || null;
          if (!act.side && !act.before && resolved.alternateIds.length > 0) {
            pendingMoveJumpAlts = {
              actionIndex: actions.length,
              alternateIds: resolved.alternateIds,
            };
          }
        }
      } else if (act.type === 'goto_start') {
        simNodeId = rootId;
        simFen = baseTree[rootId]?.fen || new Chess().fen();
        simLastMoveTo = null;
      } else if (act.type === 'goto_end') {
        let curr = simNodeId;
        while (baseTree[curr]?.childrenIds?.length > 0) {
          curr = baseTree[curr].childrenIds[0];
        }
        simNodeId = curr;
        simFen = baseTree[curr]?.fen || simFen;
        simLastMoveTo = baseTree[curr]?.uci?.slice(2, 4) || null;
      } else if (act.type === 'goto_mainline') {
        const mainSet = new Set(getMainlinePath(baseTree, rootId));
        let curr = simNodeId;
        while (curr && !mainSet.has(curr) && baseTree[curr]?.parentId) {
          curr = baseTree[curr].parentId;
        }
        if (curr && baseTree[curr]) {
          simNodeId = curr;
          simFen = baseTree[curr].fen;
          simLastMoveTo = baseTree[curr].uci?.slice(2, 4) || null;
        }
      } else if (act.type === 'step_nav') {
        advanceVirtualTreeStep(act.delta);
      } else if (act.type === 'takeback') {
        advanceVirtualTreeStep(-act.count);
      } else if (act.type === 'play_line') {
        // If we already have cached/live engine lines for simFen, advance simFen so chained moves after "play 1st line and ..." also validate!
        const lines =
          simFen === context.fen && Array.isArray(context.engineLines)
            ? context.engineLines
            : context.getCachedLinesForFen?.(simFen) || null;
        const line = lines?.[act.lineIndex];
        if (line?.uciMoves?.length > 0) {
          try {
            const c = new Chess(simFen);
            const count = Math.min(act.plies || 1, line.uciMoves.length);
            for (let k = 0; k < count; k++) {
              const u = line.uciMoves[k];
              if (!u || u.length < 4) break;
              const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || 'q' });
              if (!m) break;
              targetSquare = m.to;
              simLastMoveTo = m.to;
            }
            simFen = c.fen();
          } catch {
            /* keep simFen */
          }
        }
      } else if (act.type === 'new_analysis') {
        simNodeId = rootId;
        simFen = new Chess().fen();
        simLastMoveTo = null;
      }

      actions.push(act);
      confidences.push(cmd.confidence);
      idx += cmd.consumed;
      continue;
    }

    // 2. Skip harmless connector/filler words ONLY if they don't start a legal move!
    // Wait: words like "play", "move", "and", "then", "uh" should be skipped if not part of a move,
    // whereas "a", "see", "the", "for", "at", "he", "if", "eat" CAN be part of a move ("see 4" -> c4, "the 5" -> d5)!
    const tok = tokens[idx];
    const safeSkip =
      FILLER_WORDS.has(tok) &&
      !['a', 'see', 'the', 'at', 'of', 'if', 'he', 'for', 'to', 'by', 'can'].includes(tok);

    if (safeSkip) {
      idx += 1;
      continue;
    }

    // 3. Try decoding a move chain (1..N legal moves) via Beam Search!
    let chain = decodeMoveChainBeam(tokens, idx, tokens.length, simFen, simLastMoveTo);

    // Smart move-number disambiguation:
    // If the previous command was "go back to move 10" (unspecified side) and the spoken move
    // wasn't legal at the primary node (e.g. after 10.Nf3), test the alternate move-10 nodes
    // (e.g. BEFORE 10.Nf3 so White can play a different 10th move, or after 10...Nc6)!
    if (pendingMoveJumpAlts) {
      let bestAlt = null;
      let bestAltScore = chain ? chain.confidence * chain.moves.length + 0.05 : 0;
      for (const altId of pendingMoveJumpAlts.alternateIds) {
        const altNode = baseTree[altId];
        if (!altNode) continue;
        const altChain = decodeMoveChainBeam(
          tokens,
          idx,
          tokens.length,
          altNode.fen,
          altNode.uci?.slice(2, 4) || null
        );
        if (altChain) {
          const score = altChain.confidence * altChain.moves.length;
          if (score > bestAltScore) {
            bestAltScore = score;
            bestAlt = { altId, altChain, altFen: altNode.fen };
          }
        }
      }
      if (bestAlt) {
        const prevAct = actions[pendingMoveJumpAlts.actionIndex];
        if (prevAct) {
          prevAct.resolvedNodeId = bestAlt.altId;
        }
        simNodeId = bestAlt.altId;
        simFen = bestAlt.altFen;
        chain = bestAlt.altChain;
      }
      pendingMoveJumpAlts = null;
    }

    if (chain && chain.moves.length > 0) {
      const label = chain.moves.map((m) => m.san).join(' ');
      actions.push({
        type: 'play_moves',
        moves: chain.moves,
        label,
      });
      confidences.push(chain.confidence);
      simFen = chain.endFen;
      const lastM = chain.moves[chain.moves.length - 1];
      simLastMoveTo = lastM.to;
      targetSquare = lastM.to;
      idx = chain.endIdx;
      continue;
    }

    // 4. Token didn't start a command or legal move — record as unparsed and advance.
    // Safety: if a spoken piece name (e.g. "bishop a6") had no legal move for that piece,
    // do NOT drop the piece word and silently mis-execute the following square as a pawn move!
    const looksLikePieceWord =
      (matchPieceTokens(tok).length > 0 && !/^[a-h]$/.test(tok)) ||
      ['knight', 'bishop', 'rook', 'queen', 'king'].some(
        (pw) => tok.length >= 4 && normalizedEditSimilarity(tok, pw) >= 0.72
      );
    if (looksLikePieceWord && idx + 1 < tokens.length) {
      const nextSq = parseSquareCandidatesAt(tokens, idx + 1);
      if (nextSq.length > 0) {
        unparsedTokens.push(...tokens.slice(idx, idx + 1 + nextSq[0].consumed));
        idx += 1 + nextSq[0].consumed;
        continue;
      }
    }
    if (!FILLER_WORDS.has(tok) && !PREP_WORDS.has(tok)) {
      unparsedTokens.push(tok);
    }
    idx += 1;
  }

  // Last-resort phonetic edit-distance fallback for single short utterances that missed exact/fuzzy rules
  // (e.g. unseen ASR typos on sideline moves like "bishup a3", "rouk h1", "knite a3")
  if (actions.length === 0 && tokens.length >= 1 && tokens.length <= 5) {
    const cleanedJoin = tokens.filter((t) => !['play', 'move', 'the', 'to', 'uh', 'um'].includes(t)).join(' ');
    if (cleanedJoin.length >= 2) {
      try {
        const c = new Chess(simFen);
        const legal = c.moves({ verbose: true });
        const scored = [];
        for (const m of legal) {
          const variants = [
            moveToSpokenPromptHint(m).toLowerCase(),
            m.san.replace(/[+#]/g, '').toLowerCase(),
            `${SPOKEN_PIECE[m.piece] || 'pawn'} ${m.to}`,
          ];
          let bestSim = 0;
          for (const v of variants) {
            const s = normalizedEditSimilarity(cleanedJoin, v);
            if (s > bestSim) bestSim = s;
          }
          if (bestSim >= 0.72) {
            scored.push({ move: m, sim: bestSim });
          }
        }
        scored.sort((a, b) => b.sim - a.sim);
        if (
          scored.length > 0 &&
          (scored.length === 1 || scored[0].sim - scored[1].sim >= 0.08)
        ) {
          const chosen = scored[0].move;
          actions.push({
            type: 'play_moves',
            moves: [
              {
                san: chosen.san,
                uci: `${chosen.from}${chosen.to}${chosen.promotion || ''}`,
                from: chosen.from,
                to: chosen.to,
                promotion: chosen.promotion || undefined,
                score: scored[0].sim,
              },
            ],
            label: chosen.san,
          });
          confidences.push(scored[0].sim);
          targetSquare = chosen.to;
          unparsedTokens.length = 0;
        }
      } catch {
        /* ignore */
      }
    }
  }

  const overallConfidence =
    confidences.length > 0
      ? confidences.reduce((sum, v) => sum + v, 0) / confidences.length
      : 0;

  const summary = actions.map((a) => a.label).filter(Boolean).join(' · ');

  return {
    raw,
    cleaned: tokens.join(' '),
    ignored: false,
    confidence: Math.round(overallConfidence * 100) / 100,
    actions,
    summary,
    unparsedText: unparsedTokens.join(' '),
    targetSquare,
  };
}

// ── Dynamic Position-Aware Whisper Initial Prompt Builder ────────────────────
const SPOKEN_PIECE = {
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

function moveToSpokenPromptHint(m) {
  const sanClean = m.san.replace(/[+#]/g, '');
  if (sanClean === 'O-O') return 'castle kingside';
  if (sanClean === 'O-O-O') return 'castle queenside';
  if (m.piece === 'p') {
    if (m.captured) return `${m.from[0]} takes ${m.to}`;
    return m.to;
  }
  const pName = SPOKEN_PIECE[m.piece] || '';
  if (m.captured) return `${pName} takes ${m.to}`;
  return `${pName} ${m.to}`;
}

/**
 * Generates a compact, high-signal Whisper initial prompt biased toward
 * chess vocabulary, Aris voice commands, and the CURRENT position's legal moves!
 * Kept under ~150 tokens so Whisper's decoder window stays fast and clean.
 */
export function buildDynamicWhisperPrompt(fen, engineLines = []) {
  const baseCommands =
    'Chess moves and analysis commands: e4, d4, c4, Nf3, Nc6, Bb5, dxc4, castle kingside, castle queenside, ' +
    'go back to move 10, play the 1st line, play the 2nd line, play the 3rd line, take back, undo, flip board, show threat, pause engine.';

  if (!fen) return baseCommands;

  try {
    const c = new Chess(fen);
    const legal = c.moves({ verbose: true });
    if (legal.length === 0) return baseCommands;

    // Prioritize top engine candidate moves first, then checks, captures, castles, piece moves
    const priorityUcis = new Set();
    for (const line of (engineLines || []).slice(0, 5)) {
      if (line?.uciMoves?.[0]) priorityUcis.add(line.uciMoves[0]);
    }

    const scored = legal.map((m) => {
      const uci = `${m.from}${m.to}${m.promotion || ''}`;
      let w = 0;
      if (priorityUcis.has(uci)) w += 100;
      if (m.san.includes('+') || m.san.includes('#')) w += 30;
      if (m.captured) w += 22;
      if (m.san.startsWith('O-O')) w += 25;
      if (m.piece !== 'p') w += 10;
      return { m, w };
    });

    scored.sort((a, b) => b.w - a.w);
    const hints = [];
    const seen = new Set();
    for (const { m } of scored) {
      const hint = moveToSpokenPromptHint(m);
      if (!seen.has(hint)) {
        seen.add(hint);
        hints.push(hint);
      }
      if (hints.length >= 18) break;
    }

    return `${baseCommands} Current legal moves: ${hints.join(', ')}.`;
  } catch {
    return baseCommands;
  }
}

/**
 * Builds a flat hotword list covering ALL legal moves in the current position equally
 * (sidelines and top moves alike) for Parakeet TDT's margin-gated shallow fusion.
 */
export function buildLegalMoveHotwords(fen) {
  if (!fen) return [];
  try {
    const c = new Chess(fen);
    const legal = c.moves({ verbose: true });
    const set = new Set();
    for (const m of legal) {
      set.add(m.to);
      set.add(m.to[0]);
      set.add(m.to[1]);
      if (m.piece !== 'p' && SPOKEN_PIECE[m.piece]) {
        set.add(SPOKEN_PIECE[m.piece]);
      }
      if (m.captured) {
        set.add('takes');
        if (m.piece === 'p') set.add(m.from[0]);
      }
      if (m.san.startsWith('O-O')) {
        set.add('castle');
        set.add(m.san.startsWith('O-O-O') ? 'queenside' : 'kingside');
      }
    }
    return Array.from(set);
  } catch {
    return [];
  }
}

export { COMMAND_BOUNDARY_WORDS };
