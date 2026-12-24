import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';

import LeftSidebar from './components/Layout/LeftSidebar';
import RightInspector from './components/Layout/RightInspector';
import { ChessCanvas } from './components/Board/ChessCanvas';
import EvalBar from './components/Board/EvalBar';
import EvalGraphStrip from './components/Board/EvalGraphStrip';
import ControlCapsule from './components/Board/ControlCapsule';
import SettingsModal from './components/Modals/SettingsModal';
import AddEngineModal from './components/Modals/AddEngineModal';
import ImportModal from './components/Modals/ImportModal';
import NewGameModal from './components/Modals/NewGameModal';
import BoardEditorModal from './components/Modals/BoardEditorModal';
import { Icon } from './components/Icons';

import {
  classifyMoveQuality,
  computeMaterialBalance,
  detectEngineStrengthSupport,
  detectOpening,
  formatClock,
  formatEval,
  getBoardColors,
  mapEloToSkillLevel,
  parsePgnWithVariations,
  serializeTreeToPgn,
} from './utils/chessHelpers';
import { getSoundKindForMove, playChessSound } from './utils/chessAudio';
import {
  buildDynamicWhisperPrompt,
  buildLegalMoveHotwords,
  parseVoiceCommandStream,
  resolveMoveNumberNodes,
} from './utils/voiceCommandEngine';
import { VoiceEngineService } from './services/voiceService';
import {
  applyPreset,
  engineNewGame,
  fileExists,
  getHardwareProfile,
  getSafeLimits,
  isTauriRuntime,
  loadEngine,
  onEngineAnalysis,
  readDbFile,
  setEngineOptions,
  setSafeResourceCap,
  setTelemetryEnabled,
  startAnalysis,
  stopAnalysis,
  unloadEngine,
  writeDbFile,
} from './services/tauriBridge';

const ROOT_ID = 'root';
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const DEFAULT_TIME_CONTROL = { id: '10+0', label: '10+0', baseSec: 600, incSec: 0 };

const ARROW_RANK_STYLES = [
  { opacity: 0.86, weightScale: 1.0 }, // #1 strongest move
  { opacity: 0.76, weightScale: 0.88 }, // #2
  { opacity: 0.68, weightScale: 0.78 }, // #3
  { opacity: 0.6, weightScale: 0.7 }, // #4
  { opacity: 0.54, weightScale: 0.64 }, // #5
];
const MULTI_ENGINE_COLORS = ['#0A84FF', '#BF5AF2', '#FF9F0A']; // Engine card header accents
const MAX_PARALLEL_ENGINES = 3;

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function buildNullMoveFen(fen) {
  if (!fen) return null;
  try {
    const c = new Chess(fen);
    if (c.isGameOver() || c.inCheck()) return null;
    const parts = fen.split(' ');
    if (parts.length < 4) return null;
    parts[1] = parts[1] === 'w' ? 'b' : 'w';
    parts[3] = '-'; // clear en passant after null move
    const flipped = parts.join(' ');
    const checkFlipped = new Chess(flipped);
    if (checkFlipped.isGameOver()) return null;
    return checkFlipped.fen();
  } catch {
    return null;
  }
}

function getTerminalEval(fen) {
  if (!fen) return null;
  try {
    const c = new Chess(fen);
    if (c.isCheckmate()) {
      const whiteMated = c.turn() === 'w';
      return {
        evalText: whiteMated ? '-M0' : '+M0',
        whiteWinPercent: whiteMated ? 0 : 100,
      };
    }
    if (c.isDraw() || c.isStalemate()) {
      return { evalText: '0.00', whiteWinPercent: 50 };
    }
  } catch {
    /* ignore */
  }
  return null;
}

function makeInitialTree(startFen) {
  const c = startFen ? new Chess(startFen) : new Chess();
  return {
    [ROOT_ID]: {
      id: ROOT_ID,
      fen: c.fen(),
      san: 'Start',
      uci: null,
      parentId: null,
      childrenIds: [],
      depth: 0,
    },
  };
}

function buildTreeFromMoves(moves, startFen) {
  const c = startFen ? new Chess(startFen) : new Chess();
  const map = makeInitialTree(startFen);
  const rootFen = map[ROOT_ID].fen;
  let parentId = ROOT_ID;
  let pgnTokens = '';
  for (let i = 0; i < (moves || []).length; i++) {
    const res = c.move(moves[i].san);
    if (!res) break;
    if (i % 2 === 0) pgnTokens += `${Math.floor(i / 2) + 1}. `;
    pgnTokens += `${res.san} `;
    const id = `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`;
    map[id] = {
      id,
      fen: c.fen(),
      san: res.san,
      uci: `${res.from}${res.to}${res.promotion || ''}`,
      parentId,
      childrenIds: [],
      depth: map[parentId].depth + 1,
    };
    map[parentId].childrenIds.push(id);
    parentId = id;
  }
  return {
    treeNodes: map,
    activeNodeId: parentId,
    position: c.fen(),
    rootFen,
    pgnBody: pgnTokens.trim() || '*',
  };
}

function parseSavedRecordToTree(record) {
  try {
    if (record.pgn && record.pgn !== '*') {
      const parsed = parsePgnWithVariations(record.pgn, record.fen, ROOT_ID);
      if (parsed.treeNodes[ROOT_ID]?.childrenIds?.length > 0) {
        return { ...parsed, pgnBody: serializeTreeToPgn(parsed.treeNodes, ROOT_ID) };
      }
      const tree = makeInitialTree(parsed.rootFen || record.fen || START_FEN);
      return {
        treeNodes: tree,
        activeNodeId: ROOT_ID,
        position: tree[ROOT_ID].fen,
        rootFen: tree[ROOT_ID].fen,
        pgnBody: '*',
      };
    }
    const tree = makeInitialTree(record.fen || START_FEN);
    return {
      treeNodes: tree,
      activeNodeId: ROOT_ID,
      position: tree[ROOT_ID].fen,
      rootFen: tree[ROOT_ID].fen,
      pgnBody: '*',
    };
  } catch {
    const tree = makeInitialTree();
    return {
      treeNodes: tree,
      activeNodeId: ROOT_ID,
      position: tree[ROOT_ID].fen,
      rootFen: tree[ROOT_ID].fen,
      pgnBody: '*',
    };
  }
}

function normalizeEngineProfiles(rawList, legacyPath) {
  const list = Array.isArray(rawList)
    ? rawList
        .filter((p) => p && p.path)
        .map((p, idx) => ({
          id: p.id || `prof_${idx}_${p.path.replace(/[^a-zA-Z0-9]/g, '').slice(-10)}`,
          name: p.name || p.path.split(/[\\/]/).pop() || 'UCI Engine',
          path: p.path,
          archetype: p.archetype || 'cpu_nnue',
          presetMode: p.presetMode || 'balanced',
          customOptions:
            p.customOptions && typeof p.customOptions === 'object' ? p.customOptions : {},
          limitStrength: Boolean(p.limitStrength),
          targetElo: Number.isFinite(p.targetElo) ? p.targetElo : 1800,
          strengthSupport: p.strengthSupport || null,
          autoNamed: Boolean(p.autoNamed),
        }))
    : [];

  if (legacyPath && !list.some((p) => p.path === legacyPath)) {
    list.unshift({
      id: `prof_legacy_${Date.now()}`,
      name: legacyPath.split(/[\\/]/).pop() || 'UCI Engine',
      path: legacyPath,
      archetype: 'cpu_nnue',
      presetMode: localStorage.getItem('aris_preset_mode') || 'balanced',
      customOptions: {},
      limitStrength: false,
      targetElo: 1800,
      strengthSupport: null,
      autoNamed: true,
    });
  }
  return list;
}

function createAnalysisWorkspace() {
  const tree = makeInitialTree();
  return {
    treeNodes: tree,
    activeNodeId: ROOT_ID,
    position: tree[ROOT_ID].fen,
    activeId: '',
    reviewSourceId: '',
    title: '',
    boardFlipped: false,
  };
}

function createGameWorkspace() {
  const tree = makeInitialTree();
  return {
    treeNodes: tree,
    activeNodeId: ROOT_ID,
    position: tree[ROOT_ID].fen,
    activeId: '',
    title: '',
    boardFlipped: false,
    playerSide: 'white',
    strengthElo: 1800,
    timeControl: DEFAULT_TIME_CONTROL,
    whiteClock: DEFAULT_TIME_CONTROL.baseSec,
    blackClock: DEFAULT_TIME_CONTROL.baseSec,
    resultText: '',
  };
}

function computeAdvantageScore(scoreType, scoreValue) {
  const val = Number(scoreValue) || 0;
  if (scoreType === 'mate') {
    if (val > 0) return 100000 - val;
    if (val < 0) return -100000 - val;
    return -100000;
  }
  return val;
}

function compareLinesByAdvantage(a, b) {
  const diff = (b.advantageScore ?? 0) - (a.advantageScore ?? 0);
  if (diff !== 0) return diff;
  const depthDiff = (b.depth || 0) - (a.depth || 0);
  if (depthDiff !== 0) return depthDiff;
  return (a.multipv || 0) - (b.multipv || 0);
}

function formatLineForUi(rawLine, fen, sanCache) {
  const isBlackToMove = fen.split(' ')[1] === 'b';
  const ev = formatEval(rawLine.scoreType, rawLine.scoreValue, isBlackToMove);
  const advantageScore = computeAdvantageScore(rawLine.scoreType, rawLine.scoreValue);
  const uciMoves = Array.isArray(rawLine.pv) ? rawLine.pv.slice(0, 12) : [];
  const rawPv = uciMoves.join(' ');
  const key = `${fen}|${rawPv}`;

  let moves = sanCache.get(key);
  if (!moves) {
    moves = [];
    try {
      const c = new Chess(fen);
      for (const m of uciMoves) {
        if (m.length < 4) break;
        const obj = c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] || 'q' });
        if (!obj) break;
        moves.push(obj.san);
      }
    } catch {
      moves = uciMoves;
    }
    if (sanCache.size > 300) sanCache.clear();
    sanCache.set(key, moves);
  }

  return {
    multipv: rawLine.multipv,
    depth: rawLine.depth,
    seldepth: rawLine.seldepth,
    score: ev.text,
    winPercent: ev.winPercent,
    advantageScore,
    moves,
    uciMoves,
    nodes: rawLine.nodes,
    nps: rawLine.nps,
    timeMs: rawLine.timeMs,
  };
}

export default function App() {
  const chessRef = useRef(new Chess());
  const pvSanCacheRef = useRef(new Map());
  const previewCacheRef = useRef(new Map());
  const evalCacheRef = useRef(new Map()); // fen -> { lines, evalText, whiteWinPercent }

  // ── Workspace Mode & Layout State ─────────────────────────────────────────
  const [mode, setMode] = useState('analysis'); // 'analysis' | 'game'
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // ── Board Appearance Preferences (Stitch Settings) ────────────────────────
  const [boardTheme, setBoardTheme] = useState(
    () => localStorage.getItem('aris_board_theme') || 'slate'
  );
  const [showCoordinates, setShowCoordinates] = useState(
    () => localStorage.getItem('aris_show_coords') !== 'false'
  );
  const [oledDimming, setOledDimming] = useState(
    () => localStorage.getItem('aris_oled_dimming') !== 'false'
  );
  const [smoothAnimations, setSmoothAnimations] = useState(
    () => localStorage.getItem('aris_smooth_anim') !== 'false'
  );
  const [moveSounds, setMoveSounds] = useState(
    () => localStorage.getItem('aris_move_sounds') !== 'false'
  );
  const moveSoundsRef = useRef(moveSounds);
  moveSoundsRef.current = moveSounds;
  const [replaySpeedMs, setReplaySpeedMs] = useState(
    () => parseInt(localStorage.getItem('aris_replay_ms') || '800', 10) || 800
  );

  // ── Separated Analysis & Game Workspaces ──────────────────────────────────
  const [analysisWs, setAnalysisWs] = useState(createAnalysisWorkspace);
  const [gameWs, setGameWs] = useState(createGameWorkspace);
  const analysisWsRef = useRef(analysisWs);
  analysisWsRef.current = analysisWs;
  const gameWsRef = useRef(gameWs);
  gameWsRef.current = gameWs;

  const activeWs = mode === 'game' ? gameWs : analysisWs;
  const treeNodes = activeWs.treeNodes;
  const activeNodeId = activeWs.activeNodeId;
  const position = activeWs.position;
  const activeGameId = activeWs.activeId;
  const boardTitle = activeWs.title;
  const boardFlipped = activeWs.boardFlipped;

  const treeNodesRef = useRef(treeNodes);
  treeNodesRef.current = treeNodes;
  const activeNodeIdRef = useRef(activeNodeId);
  activeNodeIdRef.current = activeNodeId;
  const positionRef = useRef(position);
  positionRef.current = position;

  const [previewState, setPreviewState] = useState(null);
  const [evalGraphTick, setEvalGraphTick] = useState(0);

  // Derived Game Mode values (strictly isolated in gameWs)
  const playerSide = gameWs.playerSide;
  const gameStrengthElo = gameWs.strengthElo;
  const timeControl = gameWs.timeControl;
  const whiteClock = gameWs.whiteClock;
  const blackClock = gameWs.blackClock;
  const gameResultText = gameWs.resultText;
  const [engineMoving, setEngineMoving] = useState(false);

  const setActiveNodeId = useCallback((updater) => {
    const targetSetter = modeRef.current === 'game' ? setGameWs : setAnalysisWs;
    targetSetter((prev) => {
      const nextId = typeof updater === 'function' ? updater(prev.activeNodeId) : updater;
      const nextFen = prev.treeNodes[nextId]?.fen || prev.position;
      if (nextId === prev.activeNodeId && nextFen === prev.position) return prev;
      return { ...prev, activeNodeId: nextId, position: nextFen };
    });
  }, []);

  const setBoardFlipped = useCallback((updater) => {
    const targetSetter = modeRef.current === 'game' ? setGameWs : setAnalysisWs;
    targetSetter((prev) => ({
      ...prev,
      boardFlipped: typeof updater === 'function' ? updater(prev.boardFlipped) : updater,
    }));
  }, []);

  const setGameResultText = useCallback((text) => {
    setGameWs((prev) => (prev.resultText === text ? prev : { ...prev, resultText: text }));
  }, []);

  // ── Auto-Play Replay State ────────────────────────────────────────────────
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const isAutoPlayingRef = useRef(isAutoPlaying);
  isAutoPlayingRef.current = isAutoPlaying;

  const toggleAutoPlay = useCallback(() => {
    if (modeRef.current !== 'analysis') return;
    if (isAutoPlayingRef.current) {
      setIsAutoPlaying(false);
      return;
    }
    const nodes = treeNodesRef.current;
    const currId = activeNodeIdRef.current;
    const hasNext = Boolean(nodes[currId]?.childrenIds?.length);
    const hasAnyMoves = Boolean(nodes[ROOT_ID]?.childrenIds?.length);
    if (!hasNext && !hasAnyMoves) return;
    if (!hasNext && hasAnyMoves) {
      setActiveNodeId(ROOT_ID);
    }
    setIsAutoPlaying(true);
  }, [setActiveNodeId]);

  // ── Hardware & UCI Engine Profiles State ──────────────────────────────────
  const [hardwareProfile, setHardwareProfile] = useState(null);
  const [unrestrictedHardware, setUnrestrictedHardware] = useState(
    () => localStorage.getItem('aris_unrestricted_hardware') === 'true'
  );
  const [safeLimits, setSafeLimits] = useState(null);
  const [engineProfiles, setEngineProfiles] = useState(() =>
    normalizeEngineProfiles(
      readJson('aris_engine_profiles', []),
      localStorage.getItem('chess_engine_path') || ''
    )
  );
  const [activeProfileId, setActiveProfileId] = useState(() => {
    const savedId = localStorage.getItem('aris_active_profile_id') || '';
    const legacyPath = localStorage.getItem('chess_engine_path') || '';
    const initial = normalizeEngineProfiles(readJson('aris_engine_profiles', []), legacyPath);
    if (savedId && initial.some((p) => p.id === savedId)) return savedId;
    const byLegacy = legacyPath ? initial.find((p) => p.path === legacyPath) : null;
    return byLegacy?.id || initial[0]?.id || '';
  });
  const [secondaryProfileIds, setSecondaryProfileIds] = useState(() =>
    readJson('aris_secondary_profile_ids', [])
  );
  const [pausedSlots, setPausedSlots] = useState({}); // { [profileId]: boolean }
  const pausedSlotsRef = useRef(pausedSlots);
  pausedSlotsRef.current = pausedSlots;

  const [slotStates, setSlotStates] = useState({}); // { [profileId]: { ready, error, lines, options, appliedOptions, presetSummary, archetype } }

  const engineProfilesRef = useRef(engineProfiles);
  engineProfilesRef.current = engineProfiles;
  const activeProfileIdRef = useRef(activeProfileId);
  activeProfileIdRef.current = activeProfileId;
  const loadedSlotPathsRef = useRef(new Map()); // profileId -> loaded binary path

  const runningProfileIds = useMemo(() => {
    if (!activeProfileId) return [];
    const validSet = new Set(engineProfiles.map((p) => p.id));
    if (!validSet.has(activeProfileId)) return [];
    const extras = secondaryProfileIds.filter((id) => id !== activeProfileId && validSet.has(id));
    return [activeProfileId, ...extras].slice(0, MAX_PARALLEL_ENGINES);
  }, [activeProfileId, secondaryProfileIds, engineProfiles]);
  const runningProfileIdsRef = useRef(runningProfileIds);
  runningProfileIdsRef.current = runningProfileIds;
  const runningKey = runningProfileIds.join('|');

  const [engineName, setEngineName] = useState('No Engine');
  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState('');
  const [uciOptions, setUciOptions] = useState([]);
  const [appliedOptions, setAppliedOptions] = useState({});
  const [presetMode, setPresetMode] = useState(
    () => localStorage.getItem('aris_preset_mode') || 'balanced'
  );
  const [presetSummary, setPresetSummary] = useState('');
  const [multiPv, setMultiPv] = useState(() => {
    const v = parseInt(localStorage.getItem('aris_multipv') || '3', 10);
    return Number.isNaN(v) ? 3 : Math.min(5, Math.max(1, v));
  });
  const [infiniteMode, setInfiniteMode] = useState(() => {
    const raw = localStorage.getItem('aris_infinite_mode');
    return raw === null ? true : raw === 'true';
  });
  const [searchDepth, setSearchDepth] = useState(
    () => parseInt(localStorage.getItem('aris_search_depth') || '24', 10) || 24
  );
  const isEnginePaused = Boolean(activeProfileId && pausedSlots[activeProfileId]);
  const setIsEnginePaused = useCallback((updater) => {
    setPausedSlots((prev) => {
      const ids = runningProfileIdsRef.current;
      if (ids.length === 0) return prev;
      const primaryId = activeProfileIdRef.current;
      const curr = Boolean(primaryId && prev[primaryId]);
      const nextVal = typeof updater === 'function' ? updater(curr) : Boolean(updater);
      const next = { ...prev };
      for (const id of ids) next[id] = nextVal;
      return next;
    });
  }, []);

  const [engineLines, setEngineLines] = useState([]);
  const engineLinesRef = useRef(engineLines);
  engineLinesRef.current = engineLines;
  const activeSearchIdRef = useRef(0);
  const activeSearchIdsRef = useRef(new Map()); // slotId -> searchId
  const pendingEngineMoveSearchIdRef = useRef(0);
  const sweepSearchIdRef = useRef(0);
  const sweepResolverRef = useRef(null);
  const isScanningGraphRef = useRef(false);
  const [graphScanProgress, setGraphScanProgress] = useState(null); // { done, total } | null
  const [scanDoneTick, setScanDoneTick] = useState(0);
  const [showThreat, setShowThreat] = useState(false);
  const showThreatRef = useRef(showThreat);
  showThreatRef.current = showThreat;
  const threatCacheRef = useRef(new Map()); // positionFen -> { startSquare, endSquare } | null
  const threatSearchIdRef = useRef(0);
  const threatTargetPosRef = useRef('');
  const threatResolverRef = useRef(null);
  const [threatTick, setThreatTick] = useState(0);

  // ── Recents / Library State ───────────────────────────────────────────────
  const [recentGames, setRecentGames] = useState([]);
  const [dbFilePath, setDbFilePath] = useState('');

  // ── Modals State ──────────────────────────────────────────────────────────
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addEngineOpen, setAddEngineOpen] = useState(false);
  const [editingEngineProfile, setEditingEngineProfile] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [newGameOpen, setNewGameOpen] = useState(false);
  const [newGameStartFen, setNewGameStartFen] = useState(null);
  const [boardEditorOpen, setBoardEditorOpen] = useState(false);

  // Persist preferences
  useEffect(() => localStorage.setItem('aris_board_theme', boardTheme), [boardTheme]);
  useEffect(() => localStorage.setItem('aris_show_coords', String(showCoordinates)), [showCoordinates]);
  useEffect(() => localStorage.setItem('aris_oled_dimming', String(oledDimming)), [oledDimming]);
  useEffect(() => localStorage.setItem('aris_smooth_anim', String(smoothAnimations)), [smoothAnimations]);
  useEffect(() => localStorage.setItem('aris_move_sounds', String(moveSounds)), [moveSounds]);
  useEffect(() => localStorage.setItem('aris_replay_ms', String(replaySpeedMs)), [replaySpeedMs]);
  useEffect(() => localStorage.setItem('aris_multipv', String(multiPv)), [multiPv]);
  useEffect(() => localStorage.setItem('aris_infinite_mode', String(infiniteMode)), [infiniteMode]);
  useEffect(() => localStorage.setItem('aris_search_depth', String(searchDepth)), [searchDepth]);
  useEffect(() => localStorage.setItem('aris_preset_mode', presetMode), [presetMode]);
  useEffect(() => {
    localStorage.setItem('aris_engine_profiles', JSON.stringify(engineProfiles));
  }, [engineProfiles]);
  useEffect(() => {
    if (activeProfileId) localStorage.setItem('aris_active_profile_id', activeProfileId);
    else localStorage.removeItem('aris_active_profile_id');
  }, [activeProfileId]);
  useEffect(() => {
    localStorage.setItem('aris_secondary_profile_ids', JSON.stringify(secondaryProfileIds));
  }, [secondaryProfileIds]);

  const boardColors = useMemo(
    () => getBoardColors(boardTheme, oledDimming),
    [boardTheme, oledDimming]
  );

  // ── Move Execution Helper (strictly scoped to target workspace) ───────────
  const playMoveOnTree = useCallback((moveObj, targetMode) => {
    const resolvedMode = targetMode || modeRef.current;
    const ws = resolvedMode === 'game' ? gameWsRef.current : analysisWsRef.current;
    const setter = resolvedMode === 'game' ? setGameWs : setAnalysisWs;
    const nodes = ws.treeNodes;
    const currId = ws.activeNodeId;
    const baseNode = nodes[currId] || nodes[ROOT_ID];
    const c = chessRef.current;
    c.load(baseNode.fen);

    try {
      const res = c.move(moveObj);
      if (!res) return false;
      const newFen = c.fen();
      const uci = `${res.from}${res.to}${res.promotion || ''}`;
      if (moveSoundsRef.current) {
        playChessSound(getSoundKindForMove(res, c));
      }

      const existingChild = baseNode.childrenIds.find((id) => nodes[id]?.san === res.san);
      if (existingChild) {
        setter((prev) => ({
          ...prev,
          activeNodeId: existingChild,
          position: newFen,
        }));
        return true;
      }

      const newId = Date.now().toString() + Math.random().toString(36).slice(2, 6);
      setter((prev) => {
        const parent = prev.treeNodes[currId];
        if (!parent) return prev;
        return {
          ...prev,
          treeNodes: {
            ...prev.treeNodes,
            [newId]: {
              id: newId,
              fen: newFen,
              san: res.san,
              uci,
              parentId: currId,
              childrenIds: [],
              depth: parent.depth + 1,
            },
            [currId]: {
              ...parent,
              childrenIds: [...parent.childrenIds, newId],
            },
          },
          activeNodeId: newId,
          position: newFen,
          ...(resolvedMode === 'analysis' ? { reviewSourceId: '' } : {}),
        };
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  // Startup: hardware inspection, saved games DB, engine analysis listener
  useEffect(() => {
    let mounted = true;
    let unlisten = null;

    (async () => {
      try {
        const storedDb = localStorage.getItem('chess_db_file_path');
        if (storedDb && isTauriRuntime() && (await fileExists(storedDb))) {
          const text = await readDbFile(storedDb);
          if (mounted) {
            setDbFilePath(storedDb);
            setRecentGames(JSON.parse(text));
          }
        } else {
          const stored = readJson('chess_saved_games', []);
          if (mounted) setRecentGames(stored);
        }
      } catch {
        /* ignore */
      }

      if (!isTauriRuntime()) return;

      try {
        const hw = await getHardwareProfile();
        if (mounted) setHardwareProfile(hw);
        const capEnabled = localStorage.getItem('aris_unrestricted_hardware') !== 'true';
        const limits = await setSafeResourceCap(capEnabled);
        if (mounted && limits) setSafeLimits(limits);
        else {
          const fallback = await getSafeLimits();
          if (mounted && fallback) setSafeLimits(fallback);
        }
      } catch {
        /* ignore */
      }

      unlisten = await onEngineAnalysis((payload) => {
        if (!mounted) return;
        const slotId = payload.slotId || activeProfileIdRef.current;

        // Play vs Engine: cache live evals during engine turns + capture bestMove reply
        if (
          modeRef.current === 'game' &&
          slotId === activeProfileIdRef.current &&
          pendingEngineMoveSearchIdRef.current > 0 &&
          payload.searchId === pendingEngineMoveSearchIdRef.current
        ) {
          if (payload.lines?.length > 0 && payload.fen) {
            const leadRaw = payload.lines.find((l) => l.multipv === 1) || payload.lines[0];
            if (leadRaw) {
              const formattedLead = formatLineForUi(leadRaw, payload.fen, pvSanCacheRef.current);
              evalCacheRef.current.set(payload.fen, {
                lines: [formattedLead],
                evalText: formattedLead.score,
                whiteWinPercent: formattedLead.winPercent,
                shallow: true,
              });
              setEvalGraphTick((t) => t + 1);
            }
          }
          if (payload.bestMove && payload.bestMove !== '(none)') {
            pendingEngineMoveSearchIdRef.current = 0;
            setEngineMoving(false);
            const m = payload.bestMove;
            if (m.length >= 4) {
              playMoveOnTree(
                { from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] || 'q' },
                'game'
              );
            }
          }
          return;
        }

        if (modeRef.current !== 'analysis') return;

        // Background Eval Graph Sweep capture (primary slot only)
        if (
          slotId === activeProfileIdRef.current &&
          sweepSearchIdRef.current > 0 &&
          payload.searchId === sweepSearchIdRef.current
        ) {
          if (payload.lines?.length > 0 && payload.fen) {
            const formatted = payload.lines
              .map((l) => formatLineForUi(l, payload.fen, pvSanCacheRef.current))
              .sort(compareLinesByAdvantage)
              .slice(0, 5);
            const lead = formatted[0];
            if (lead) {
              evalCacheRef.current.set(payload.fen, {
                lines: formatted,
                evalText: lead.score,
                whiteWinPercent: lead.winPercent,
                shallow: true,
              });
              if (evalCacheRef.current.size > 800) {
                evalCacheRef.current.delete(evalCacheRef.current.keys().next().value);
              }
              setEvalGraphTick((t) => t + 1);
            }
          }
          if (payload.bestMove) {
            sweepSearchIdRef.current = 0;
            const resolve = sweepResolverRef.current;
            sweepResolverRef.current = null;
            if (resolve) resolve();
          }
          return;
        }

        // Fast Threat Arrow probe capture (null-move opponent threat, primary slot only)
        if (
          slotId === activeProfileIdRef.current &&
          threatSearchIdRef.current > 0 &&
          payload.searchId === threatSearchIdRef.current
        ) {
          const rawUci =
            payload.bestMove ||
            payload.lines?.find((l) => l.pv?.length > 0)?.pv?.[0] ||
            '';
          if (rawUci && rawUci.length >= 4 && rawUci !== '(none)' && rawUci !== '0000') {
            const targetPos = threatTargetPosRef.current;
            if (targetPos) {
              threatCacheRef.current.set(targetPos, {
                startSquare: rawUci.slice(0, 2),
                endSquare: rawUci.slice(2, 4),
              });
              if (threatCacheRef.current.size > 400) {
                threatCacheRef.current.delete(threatCacheRef.current.keys().next().value);
              }
              setThreatTick((t) => t + 1);
            }
          }
          if (payload.bestMove) {
            threatSearchIdRef.current = 0;
            const resolve = threatResolverRef.current;
            threatResolverRef.current = null;
            if (resolve) resolve();
          }
          return;
        }

        const expectedSid = activeSearchIdsRef.current.get(slotId);
        if (!expectedSid || payload.searchId !== expectedSid) return;

        const formatted = (payload.lines || [])
          .map((l) => formatLineForUi(l, payload.fen, pvSanCacheRef.current))
          .sort(compareLinesByAdvantage)
          .slice(0, 5);

        setSlotStates((prev) => ({
          ...prev,
          [slotId]: {
            ...(prev[slotId] || {}),
            lines: formatted,
          },
        }));

        if (slotId === activeProfileIdRef.current) {
          const lead = formatted[0];
          const evalText = lead ? lead.score : '0.00';
          const whiteWinPercent = lead ? lead.winPercent : 50;

          const prev = evalCacheRef.current.get(payload.fen);
          evalCacheRef.current.set(payload.fen, {
            lines: formatted,
            evalText,
            whiteWinPercent,
          });
          if (evalCacheRef.current.size > 800) {
            evalCacheRef.current.delete(evalCacheRef.current.keys().next().value);
          }

          if (!prev || Math.abs((prev.whiteWinPercent ?? 50) - whiteWinPercent) >= 1) {
            setEvalGraphTick((t) => t + 1);
          }

          setEngineLines(formatted);
        }
      });

      await setTelemetryEnabled(false);
    })();

    return () => {
      mounted = false;
      if (unlisten) unlisten();
    };
  }, [playMoveOnTree]);

  // Load, unload & auto-budget all active parallel engine slots whenever runningProfileIds changes
  const [slotsReadyTick, setSlotsReadyTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const ids = runningProfileIdsRef.current;

    if (ids.length === 0) {
      loadedSlotPathsRef.current.clear();
      activeSearchIdsRef.current.clear();
      setSlotStates({});
      setEngineReady(false);
      setEngineName('No Engine');
      setUciOptions([]);
      setAppliedOptions({});
      setEngineLines([]);
      unloadEngine().catch(() => {});
      return;
    }

    const primaryProf = engineProfilesRef.current.find((p) => p.id === ids[0]);
    if (!isTauriRuntime()) {
      setEngineName(primaryProf?.name || 'UCI Engine');
      setPresetMode(primaryProf?.presetMode || 'balanced');
      setEngineError('Run inside Tauri desktop app to spawn native UCI engines.');
      return;
    }

    (async () => {
      setEngineError('');
      const desiredSet = new Set(ids);

      // 1. Unload any previously running slots no longer in runningProfileIds
      const toUnload = [];
      for (const loadedId of Array.from(loadedSlotPathsRef.current.keys())) {
        if (!desiredSet.has(loadedId)) {
          toUnload.push(loadedId);
          loadedSlotPathsRef.current.delete(loadedId);
          activeSearchIdsRef.current.delete(loadedId);
        }
      }
      if (toUnload.length > 0) {
        await Promise.all(toUnload.map((id) => unloadEngine(id).catch(() => {})));
        if (cancelled) return;
      }

      // 2. Load any new slots (or slots whose binary path changed) in parallel
      const resolvedArchetypes = new Map();
      await Promise.all(
        ids.map(async (slotId) => {
          const prof = engineProfilesRef.current.find((p) => p.id === slotId);
          if (!prof?.path) return;
          const targetPreset = prof.presetMode || 'balanced';
          const needsLoad = loadedSlotPathsRef.current.get(slotId) !== prof.path;

          if (needsLoad) {
            if (slotId === activeProfileIdRef.current) setEngineReady(false);
            setSlotStates((prev) => ({
              ...prev,
              [slotId]: { ...(prev[slotId] || {}), ready: false, error: '' },
            }));
            try {
              const meta = await loadEngine(
                prof.path,
                targetPreset !== 'max' || ids.length > 1,
                slotId
              );
              if (cancelled) return;
              loadedSlotPathsRef.current.set(slotId, prof.path);
              const strengthSupport = detectEngineStrengthSupport(meta.options || []);
              const resolvedName = prof.autoNamed && meta.name ? meta.name : prof.name;
              const arch = meta.archetype || prof.archetype || 'cpu_nnue';
              resolvedArchetypes.set(slotId, arch);

              setEngineProfiles((prev) =>
                prev.map((p) =>
                  p.id === slotId
                    ? {
                        ...p,
                        name: resolvedName,
                        autoNamed: false,
                        archetype: arch,
                        strengthSupport,
                      }
                    : p
                )
              );

              setSlotStates((prev) => ({
                ...prev,
                [slotId]: {
                  ...(prev[slotId] || {}),
                  ready: true,
                  error: '',
                  options: meta.options || [],
                  appliedOptions: meta.appliedOptions || {},
                  archetype: arch,
                },
              }));

              if (slotId === activeProfileIdRef.current) {
                setEngineName(resolvedName);
                setUciOptions(meta.options || []);
                setAppliedOptions(meta.appliedOptions || {});
              }
            } catch (err) {
              if (cancelled) return;
              loadedSlotPathsRef.current.delete(slotId);
              const errMsg = String(err);
              setSlotStates((prev) => ({
                ...prev,
                [slotId]: { ...(prev[slotId] || {}), ready: false, error: errMsg },
              }));
              if (slotId === activeProfileIdRef.current) {
                setEngineError(errMsg);
                setEngineReady(false);
              }
            }
          } else {
            resolvedArchetypes.set(slotId, prof.archetype || 'cpu_nnue');
            if (slotId === activeProfileIdRef.current) {
              setEngineName(prof.name);
            }
          }
        })
      );

      if (cancelled) return;

      // 3. Auto-split CPU threads, Hash RAM & GPU Minibatch across all concurrent slots
      let cpuPeers = 0;
      let gpuPeers = 0;
      for (const slotId of ids) {
        if (!loadedSlotPathsRef.current.has(slotId)) continue;
        const arch =
          resolvedArchetypes.get(slotId) ||
          engineProfilesRef.current.find((p) => p.id === slotId)?.archetype ||
          'cpu_nnue';
        if (arch === 'gpu_mcts') gpuPeers += 1;
        else cpuPeers += 1;
      }

      await Promise.all(
        ids.map(async (slotId) => {
          if (!loadedSlotPathsRef.current.has(slotId)) return;
          const prof = engineProfilesRef.current.find((p) => p.id === slotId);
          if (!prof) return;
          const targetPreset = prof.presetMode || 'balanced';
          if (slotId === activeProfileIdRef.current) setPresetMode(targetPreset);

          try {
            let latestApplied = null;
            let summary = '';
            if (targetPreset !== 'custom') {
              const [plan, applied] = await applyPreset(
                targetPreset,
                slotId,
                cpuPeers,
                gpuPeers
              );
              if (cancelled) return;
              latestApplied = applied;
              summary = plan.summary;
            }

            const overrides = prof.customOptions || {};
            if (Object.keys(overrides).length > 0) {
              const applied = await setEngineOptions(
                overrides,
                targetPreset !== 'max' || ids.length > 1,
                slotId
              );
              if (cancelled) return;
              latestApplied = applied;
              if (targetPreset === 'custom') {
                const t = overrides.Threads || applied.Threads || '?';
                const h = overrides.Hash || applied.Hash || '?';
                summary = `Custom · ${t}T · ${h} MB`;
              }
            }

            // Always keep secondary analysis engines at full strength so Multi-PV never collapses to 1 line
            if (slotId !== activeProfileIdRef.current && prof.strengthSupport) {
              const sup = prof.strengthSupport;
              const uncapped = {};
              if (sup.hasLimitToggle) uncapped.UCI_LimitStrength = 'false';
              if (sup.mode === 'skill_level') {
                uncapped[sup.optionName] = String(sup.max ?? sup.defaultVal ?? 20);
              } else if (sup.skillOptionName) {
                uncapped[sup.skillOptionName] = String(sup.skillMax ?? 20);
              }
              if (Object.keys(uncapped).length > 0) {
                latestApplied = await setEngineOptions(uncapped, null, slotId);
              }
            }

            if (cancelled) return;
            setSlotStates((prev) => ({
              ...prev,
              [slotId]: {
                ...(prev[slotId] || {}),
                ready: true,
                appliedOptions: latestApplied || prev[slotId]?.appliedOptions || {},
                presetSummary: summary || prev[slotId]?.presetSummary || '',
              },
            }));

            if (slotId === activeProfileIdRef.current) {
              if (latestApplied) setAppliedOptions(latestApplied);
              if (summary) setPresetSummary(summary);
              setEngineReady(true);
            }
          } catch (err) {
            if (cancelled) return;
            if (slotId === activeProfileIdRef.current) {
              setEngineError(String(err));
            }
          }
        })
      );

      if (!cancelled) {
        setSlotsReadyTick((t) => t + 1);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [runningKey]);

  const getUciPathToNode = useCallback((nodeId, targetMode) => {
    const ws = (targetMode || modeRef.current) === 'game' ? gameWsRef.current : analysisWsRef.current;
    const nodes = ws.treeNodes;
    const uciMoves = [];
    let curr = nodes[nodeId];
    while (curr && curr.parentId) {
      if (curr.uci) uciMoves.push(curr.uci);
      curr = nodes[curr.parentId];
    }
    uciMoves.reverse();
    return {
      rootFen: nodes[ROOT_ID]?.fen || null,
      uciMoves,
    };
  }, []);

  // Analysis Mode: Zero-blanking cached hydrate + 35ms debounced parallel fan-out across all running slots
  const analysisVerRef = useRef(0);
  const analysisTimerRef = useRef(null);
  const prevAnalysisPositionRef = useRef('');
  const pausedSig = runningProfileIds.map((id) => (pausedSlots[id] ? '1' : '0')).join('');

  useEffect(() => {
    setPreviewState(null);
    if (analysisTimerRef.current) {
      clearTimeout(analysisTimerRef.current);
      analysisTimerRef.current = null;
    }

    if (mode !== 'analysis') {
      // Stop any secondary analysis engines while playing a live Game
      for (const secId of secondaryProfileIds) {
        stopAnalysis(secId).catch(() => {});
      }
      return;
    }

    const posChanged = prevAnalysisPositionRef.current !== position;
    prevAnalysisPositionRef.current = position;

    if (posChanged) {
      const cached = evalCacheRef.current.get(position);
      if (cached && runningProfileIds.length === 1) {
        setEngineLines(cached.lines);
      } else {
        setEngineLines([]);
        setSlotStates((prev) => {
          const next = {};
          for (const [k, v] of Object.entries(prev)) {
            next[k] = v?.lines?.length ? { ...v, lines: [] } : v;
          }
          return next;
        });
      }
    }

    if (!isTauriRuntime() || runningProfileIds.length === 0) return;

    // Immediately stop any individually paused slots
    for (const slotId of runningProfileIds) {
      if (pausedSlots[slotId]) {
        activeSearchIdsRef.current.delete(slotId);
        stopAnalysis(slotId).catch(() => {});
      }
    }

    const unpausedSlots = runningProfileIds.filter(
      (id) => !pausedSlots[id] && loadedSlotPathsRef.current.has(id)
    );
    if (unpausedSlots.length === 0) {
      return;
    }

    // While a fast Eval Graph sweep is filling missing plies, wait for it to finish
    if (isScanningGraphRef.current) return;

    analysisTimerRef.current = setTimeout(async () => {
      if (isScanningGraphRef.current) return;
      const c = new Chess(position);
      if (c.isGameOver()) {
        await stopAnalysis().catch(() => {});
        setEngineLines([]);
        setSlotStates((prev) => {
          const next = {};
          for (const [k, v] of Object.entries(prev)) {
            next[k] = v?.lines?.length ? { ...v, lines: [] } : v;
          }
          return next;
        });
        return;
      }

      const ver = ++analysisVerRef.current;
      const { rootFen, uciMoves } = getUciPathToNode(activeNodeId, 'analysis');
      const perSlotMultiPv = multiPv;
      const primaryId = activeProfileIdRef.current;

      // Kick off secondary engines immediately so a quick threat probe never delays them
      const secondaryUnpaused = unpausedSlots.filter((id) => id !== primaryId);
      const secondaryPromise = Promise.all(
        secondaryUnpaused.map(async (slotId) => {
          try {
            const sid = await startAnalysis({
              fen: position,
              rootFen,
              uciMoves,
              depth: searchDepth,
              multipv: perSlotMultiPv,
              infinite: infiniteMode,
              movetimeMs: null,
              slotId,
            });
            if (ver === analysisVerRef.current && sid > 0) {
              activeSearchIdsRef.current.set(slotId, sid);
            }
          } catch {
            /* secondary slot error handled on load */
          }
        })
      );

      // If Threat Arrow is ON and not yet cached for this FEN, run a snappy 105ms null-move probe
      // on the primary slot, cache it, then immediately start full Multi-PV analysis
      if (
        showThreatRef.current &&
        unpausedSlots.includes(primaryId) &&
        !threatCacheRef.current.has(position)
      ) {
        const threatFen = buildNullMoveFen(position);
        if (!threatFen) {
          threatCacheRef.current.set(position, null);
          setThreatTick((t) => t + 1);
        } else {
          threatTargetPosRef.current = position;
          await new Promise((resolve) => {
            let settled = false;
            const done = () => {
              if (settled) return;
              settled = true;
              clearTimeout(safety);
              if (threatResolverRef.current === done) threatResolverRef.current = null;
              resolve();
            };
            const safety = setTimeout(done, 260);
            threatResolverRef.current = done;

            startAnalysis({
              fen: threatFen,
              rootFen: threatFen,
              uciMoves: [],
              depth: 13,
              multipv: 1,
              infinite: false,
              movetimeMs: 105,
              slotId: primaryId,
            })
              .then((sid) => {
                if (ver !== analysisVerRef.current) {
                  done();
                  return;
                }
                if (sid > 0) threatSearchIdRef.current = sid;
                else done();
              })
              .catch(() => done());
          });
          threatSearchIdRef.current = 0;
          if (ver !== analysisVerRef.current) return;
        }
      }

      if (unpausedSlots.includes(primaryId)) {
        try {
          const sid = await startAnalysis({
            fen: position,
            rootFen,
            uciMoves,
            depth: searchDepth,
            multipv: perSlotMultiPv,
            infinite: infiniteMode,
            movetimeMs: null,
            slotId: primaryId,
          });
          if (ver === analysisVerRef.current && sid > 0) {
            activeSearchIdsRef.current.set(primaryId, sid);
            activeSearchIdRef.current = sid;
          }
        } catch (err) {
          if (ver === analysisVerRef.current) {
            setEngineError(String(err));
          }
        }
      }

      await secondaryPromise;
    }, 35);

    return () => {
      if (analysisTimerRef.current) clearTimeout(analysisTimerRef.current);
      threatSearchIdRef.current = 0;
      if (threatResolverRef.current) {
        threatResolverRef.current();
        threatResolverRef.current = null;
      }
    };
  }, [
    mode,
    position,
    activeNodeId,
    engineReady,
    isEnginePaused,
    pausedSig,
    runningKey,
    slotsReadyTick,
    searchDepth,
    multiPv,
    infiniteMode,
    scanDoneTick,
    showThreat,
    activeProfileId,
    runningProfileIds,
    secondaryProfileIds,
    pausedSlots,
    getUciPathToNode,
  ]);

  // Background Eval Graph Sweep: when entering Analysis with >= 2 un-evaluated plies
  // (e.g., after playing a Game or importing a PGN), quickly scan missing plies so the
  // entire Eval Graph curve evolves accurately, then resume deep Multi-PV analysis.
  const sweepVerRef = useRef(0);
  const mainlineSignature = useMemo(() => {
    const ids = [];
    let curr = treeNodes[ROOT_ID];
    while (curr) {
      ids.push(curr.id);
      if (curr.childrenIds.length === 0) break;
      curr = treeNodes[curr.childrenIds[0]];
    }
    return ids.join(',');
  }, [treeNodes]);

  useEffect(() => {
    if (mode !== 'analysis' || !engineReady || isEnginePaused || !isTauriRuntime()) {
      sweepVerRef.current += 1;
      sweepSearchIdRef.current = 0;
      if (sweepResolverRef.current) {
        sweepResolverRef.current();
        sweepResolverRef.current = null;
      }
      isScanningGraphRef.current = false;
      setGraphScanProgress(null);
      return;
    }

    // Collect mainline nodes missing cached evaluation (skip root and terminal positions)
    const missing = [];
    const nodes = treeNodesRef.current;
    const rootFen = nodes[ROOT_ID]?.fen || null;
    const uciSoFar = [];
    let curr = nodes[ROOT_ID];
    while (curr && curr.childrenIds.length > 0) {
      curr = nodes[curr.childrenIds[0]];
      if (!curr) break;
      if (curr.uci) uciSoFar.push(curr.uci);
      if (!evalCacheRef.current.has(curr.fen) && !getTerminalEval(curr.fen)) {
        missing.push({
          id: curr.id,
          fen: curr.fen,
          uciMoves: [...uciSoFar],
        });
      }
    }

    // Only trigger a background sweep when there are at least 2 un-evaluated plies
    // (a single new move gets evaluated immediately by normal live analysis)
    if (missing.length < 2) return;

    const ver = ++sweepVerRef.current;
    isScanningGraphRef.current = true;
    activeSearchIdRef.current = 0;
    setGraphScanProgress({ done: 0, total: missing.length });

    let timer = setTimeout(async () => {
      timer = null;
      try {
        for (let i = 0; i < missing.length; i++) {
          if (ver !== sweepVerRef.current || modeRef.current !== 'analysis') return;
          const item = missing[i];
          if (evalCacheRef.current.has(item.fen)) {
            setGraphScanProgress({ done: i + 1, total: missing.length });
            continue;
          }

          await new Promise((resolve) => {
            let settled = false;
            const done = () => {
              if (settled) return;
              settled = true;
              clearTimeout(safety);
              if (sweepResolverRef.current === done) sweepResolverRef.current = null;
              resolve();
            };
            const safety = setTimeout(done, 450);
            sweepResolverRef.current = done;

            startAnalysis({
              fen: item.fen,
              rootFen,
              uciMoves: item.uciMoves,
              depth: 12,
              multipv: 1,
              infinite: false,
              movetimeMs: 70,
              slotId: activeProfileIdRef.current,
            })
              .then((sid) => {
                if (ver !== sweepVerRef.current) {
                  done();
                  return;
                }
                if (sid > 0) sweepSearchIdRef.current = sid;
                else done();
              })
              .catch(() => done());
          });

          if (ver !== sweepVerRef.current) return;
          setGraphScanProgress({ done: i + 1, total: missing.length });
        }
      } finally {
        if (ver === sweepVerRef.current) {
          sweepSearchIdRef.current = 0;
          isScanningGraphRef.current = false;
          setGraphScanProgress(null);
          setScanDoneTick((t) => t + 1);
        }
      }
    }, 140);

    return () => {
      if (timer) clearTimeout(timer);
      sweepVerRef.current += 1;
      sweepSearchIdRef.current = 0;
      if (sweepResolverRef.current) {
        sweepResolverRef.current();
        sweepResolverRef.current = null;
      }
      isScanningGraphRef.current = false;
      setGraphScanProgress(null);
    };
  }, [mode, engineReady, isEnginePaused, mainlineSignature]);

  const activeEngineStrengthSupport = useMemo(
    () => (engineReady ? detectEngineStrengthSupport(uciOptions) : null),
    [engineReady, uciOptions]
  );

  // Sync UCI strength cap in Game mode; always run full uncapped strength in Analysis mode
  // so engines never collapse Multi-PV to 1 line when a profile has a Game Elo cap saved.
  useEffect(() => {
    if (!engineReady || !isTauriRuntime() || !activeEngineStrengthSupport) return;

    const opts = {};
    const desiredElo = mode === 'game' ? gameStrengthElo : null;

    if (desiredElo !== null) {
      if (activeEngineStrengthSupport.mode === 'uci_elo') {
        const clamped = Math.max(
          activeEngineStrengthSupport.min,
          Math.min(activeEngineStrengthSupport.max, desiredElo)
        );
        if (activeEngineStrengthSupport.hasLimitToggle) {
          opts.UCI_LimitStrength = 'true';
        }
        opts.UCI_Elo = String(clamped);
      } else if (activeEngineStrengthSupport.mode === 'skill_level') {
        const lv = mapEloToSkillLevel(
          desiredElo,
          activeEngineStrengthSupport.min,
          activeEngineStrengthSupport.max
        );
        if (activeEngineStrengthSupport.hasLimitToggle) {
          opts.UCI_LimitStrength = 'true';
        }
        opts[activeEngineStrengthSupport.optionName] = String(lv);
      }
    } else {
      // Restore full strength when uncapped in Analysis mode
      if (activeEngineStrengthSupport.hasLimitToggle) {
        opts.UCI_LimitStrength = 'false';
      }
      if (activeEngineStrengthSupport.mode === 'skill_level') {
        opts[activeEngineStrengthSupport.optionName] = String(
          activeEngineStrengthSupport.max ?? activeEngineStrengthSupport.defaultVal ?? 20
        );
      } else if (activeEngineStrengthSupport.skillOptionName) {
        opts[activeEngineStrengthSupport.skillOptionName] = String(
          activeEngineStrengthSupport.skillMax ?? 20
        );
      }
    }

    if (Object.keys(opts).length > 0 && activeProfileIdRef.current) {
      setEngineOptions(opts, null, activeProfileIdRef.current)
        .then((applied) => setAppliedOptions(applied))
        .catch(() => {});
    }
  }, [mode, engineReady, gameStrengthElo, activeEngineStrengthSupport]);

  // Game Mode: Detect Game Over & Trigger Engine Opponent Reply (strictly isolated to gameWs)
  useEffect(() => {
    if (mode !== 'game') return;

    const c = new Chess(gameWs.position);
    if (c.isCheckmate()) {
      setGameResultText(c.turn() === 'w' ? 'Black wins · Mate' : 'White wins · Mate');
      setEngineMoving(false);
      return;
    }
    if (c.isDraw() || c.isStalemate()) {
      setGameResultText('Draw');
      setEngineMoving(false);
      return;
    }
    if (gameWs.resultText) return;

    const turnSide = c.turn() === 'w' ? 'white' : 'black';
    if (turnSide === gameWs.playerSide || !engineReady || !isTauriRuntime()) {
      setEngineMoving(false);
      return;
    }

    let cancelled = false;
    setEngineMoving(true);

    const timer = setTimeout(async () => {
      if (cancelled) return;
      const { rootFen, uciMoves } = getUciPathToNode(gameWs.activeNodeId, 'game');
      const movetime = Math.round(250 + ((gameWs.strengthElo - 800) / 2400) * 950);
      try {
        const sid = await startAnalysis({
          fen: gameWs.position,
          rootFen,
          uciMoves,
          depth: null,
          multipv: 1,
          infinite: false,
          movetimeMs: movetime,
          slotId: activeProfileIdRef.current,
        });
        if (!cancelled && sid > 0) {
          pendingEngineMoveSearchIdRef.current = sid;
        } else if (!cancelled) {
          setEngineMoving(false);
        }
      } catch {
        if (!cancelled) setEngineMoving(false);
      }
    }, 60);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      pendingEngineMoveSearchIdRef.current = 0;
    };
  }, [
    mode,
    gameWs.activeId,
    gameWs.position,
    gameWs.activeNodeId,
    gameWs.playerSide,
    gameWs.resultText,
    gameWs.strengthElo,
    engineReady,
    getUciPathToNode,
    setGameResultText,
  ]);

  // Game Mode Digital Clock Countdown (pauses automatically when viewing Analysis tab)
  useEffect(() => {
    if (mode !== 'game' || gameWs.timeControl.baseSec === 0 || gameWs.resultText) return;
    const turn = gameWs.position.split(' ')[1];
    const id = setInterval(() => {
      setGameWs((prev) => {
        if (prev.resultText || prev.timeControl.baseSec === 0) return prev;
        if (turn === 'w') {
          if (prev.whiteClock <= 1) {
            return { ...prev, whiteClock: 0, resultText: 'Black wins · Time' };
          }
          return { ...prev, whiteClock: prev.whiteClock - 1 };
        }
        if (prev.blackClock <= 1) {
          return { ...prev, blackClock: 0, resultText: 'White wins · Time' };
        }
        return { ...prev, blackClock: prev.blackClock - 1 };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [mode, gameWs.position, gameWs.timeControl.baseSec, gameWs.resultText]);

  // Keep chessRef synced with active workspace position
  useEffect(() => {
    if (chessRef.current.fen() !== position) {
      try {
        chessRef.current.load(position);
      } catch {
        /* ignore */
      }
    }
  }, [position]);

  // Auto-Play Replay Timer
  useEffect(() => {
    if (!isAutoPlaying || mode !== 'analysis') return;
    const id = setInterval(() => {
      setActiveNodeId((prev) => {
        const nextChild = treeNodesRef.current[prev]?.childrenIds?.[0];
        if (!nextChild) {
          setIsAutoPlaying(false);
          return prev;
        }
        if (moveSoundsRef.current) {
          const node = treeNodesRef.current[nextChild];
          playChessSound(getSoundKindForMove(node));
        }
        return nextChild;
      });
    }, replaySpeedMs);
    return () => clearInterval(id);
  }, [isAutoPlaying, mode, replaySpeedMs, setActiveNodeId]);

  // ── Navigation Helpers ────────────────────────────────────────────────────
  const stepNavigate = useCallback(
    (delta) => {
      setIsAutoPlaying(false);
      if (delta < 0) {
        setActiveNodeId((prev) => {
          const parentId = treeNodesRef.current[prev]?.parentId;
          if (parentId && moveSoundsRef.current) playChessSound('move');
          return parentId || prev;
        });
      } else if (delta > 0) {
        setActiveNodeId((prev) => {
          const children = treeNodesRef.current[prev]?.childrenIds;
          const nextId = children && children.length > 0 ? children[0] : null;
          if (nextId && moveSoundsRef.current) {
            playChessSound(getSoundKindForMove(treeNodesRef.current[nextId]));
          }
          return nextId || prev;
        });
      }
    },
    [setActiveNodeId]
  );

  const goFirst = useCallback(() => {
    setIsAutoPlaying(false);
    setActiveNodeId(ROOT_ID);
  }, [setActiveNodeId]);

  const goLast = useCallback(() => {
    setIsAutoPlaying(false);
    setActiveNodeId((prev) => {
      let curr = prev;
      while (treeNodesRef.current[curr]?.childrenIds?.length > 0) {
        curr = treeNodesRef.current[curr].childrenIds[0];
      }
      return curr;
    });
  }, [setActiveNodeId]);

  // ── PV Hover Preview & Click-to-Play Line ─────────────────────────────────
  const handleHoverPvMove = useCallback((uciMoves, upToIdx) => {
    if (!uciMoves || uciMoves.length === 0) return;
    const baseFen = positionRef.current;
    const slice = uciMoves.slice(0, upToIdx + 1);
    const key = `${baseFen}|${slice.join(' ')}`;

    let cached = previewCacheRef.current.get(key);
    if (!cached) {
      try {
        const c = new Chess(baseFen);
        let lastMove = null;
        for (const uci of slice) {
          if (uci.length < 4) break;
          const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
          if (!m) break;
          lastMove = { from: m.from, to: m.to };
        }
        cached = { fen: c.fen(), lastMove };
        if (previewCacheRef.current.size > 250) previewCacheRef.current.clear();
        previewCacheRef.current.set(key, cached);
      } catch {
        return;
      }
    }
    setPreviewState(cached);
  }, []);

  const handleLeavePv = useCallback(() => setPreviewState(null), []);

  const handlePlayPvMoves = useCallback((uciMoves, upToIdx) => {
    if (!uciMoves || uciMoves.length === 0) return;
    setPreviewState(null);
    const slice = uciMoves.slice(0, upToIdx + 1);
    const nodes = { ...treeNodesRef.current };
    let currId = activeNodeIdRef.current;
    const c = chessRef.current;
    c.load((nodes[currId] || nodes[ROOT_ID]).fen);

    let lastRes = null;
    for (const uci of slice) {
      if (uci.length < 4) break;
      const res = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
      if (!res) break;
      lastRes = res;
      const existing = nodes[currId].childrenIds.find((id) => nodes[id]?.san === res.san);
      if (existing) {
        currId = existing;
      } else {
        const newId = Date.now().toString() + Math.random().toString(36).slice(2, 7);
        nodes[newId] = {
          id: newId,
          fen: c.fen(),
          san: res.san,
          uci: `${res.from}${res.to}${res.promotion || ''}`,
          parentId: currId,
          childrenIds: [],
          depth: nodes[currId].depth + 1,
        };
        nodes[currId] = {
          ...nodes[currId],
          childrenIds: [...nodes[currId].childrenIds, newId],
        };
        currId = newId;
      }
    }
    if (lastRes && moveSoundsRef.current) {
      playChessSound(getSoundKindForMove(lastRes, c));
    }
    setAnalysisWs((prev) => ({
      ...prev,
      treeNodes: nodes,
      activeNodeId: currId,
      position: c.fen(),
      reviewSourceId: '',
    }));
  }, []);

  // ── Voice-to-Move State & Native Parakeet TDT / Whisper Engine ────────────
  const [voiceSettings, setVoiceSettings] = useState(() => {
    const saved = readJson('aris_voice_settings', {});
    const defaultBackend = isTauriRuntime() ? 'parakeet' : 'builtin';
    // Auto-migrate previous slow default ('builtin' + 'small.en') on desktop to fast Native Parakeet TDT
    const migratedBackend =
      !saved.backend || (isTauriRuntime() && saved.backend === 'builtin' && !saved.userChoseBrowserWhisper)
        ? defaultBackend
        : saved.backend;
    const migratedHangover =
      !saved.silenceHangoverMs || saved.silenceHangoverMs === 950 ? 480 : saved.silenceHangoverMs;
    return {
      backend: migratedBackend,
      modelKey: saved.modelKey || 'base.en',
      preferWebGpu: saved.preferWebGpu !== false,
      nativeBinaryPath: saved.nativeBinaryPath || '',
      nativeModelPath: saved.nativeModelPath || '',
      silenceHangoverMs: migratedHangover,
      userChoseBrowserWhisper: Boolean(saved.userChoseBrowserWhisper),
    };
  });
  const voiceSettingsRef = useRef(voiceSettings);
  voiceSettingsRef.current = voiceSettings;

  const [voiceState, setVoiceState] = useState({
    mode: 'idle', // 'idle' | 'continuous' | 'ptt'
    loading: false,
    loadProgress: 0,
    ready: false,
    readyLabel: '',
    device: '',
    statusText: '',
    isSpeaking: false,
    audioLevel: 0,
    transcribing: false,
    waitingForEngine: false,
    lastTranscript: '',
    lastSummary: '',
    lastLatencyMs: 0,
    unmatched: false,
    error: '',
    canUndo: false,
    capsuleBanner: false,
  });
  const voiceStateRef = useRef(voiceState);
  voiceStateRef.current = voiceState;

  const [voiceTargetSquare, setVoiceTargetSquare] = useState(null);
  const [clearDrawingsTick, setClearDrawingsTick] = useState(0);
  const voiceServiceRef = useRef(null);
  const voiceUndoStackRef = useRef([]);
  const voiceTargetTimerRef = useRef(null);
  const voiceBannerTimerRef = useRef(null);
  const pttHeldRef = useRef(false);
  const pttWasContinuousRef = useRef(false);
  const voiceHandlersRef = useRef({});
  const multiEngineSlotsRef = useRef([]);

  useEffect(() => {
    try {
      localStorage.setItem('aris_voice_settings', JSON.stringify(voiceSettings));
    } catch {
      /* ignore */
    }
    voiceServiceRef.current?.configure(voiceSettings);
  }, [voiceSettings]);

  const flashVoiceTargetSquare = useCallback((sq) => {
    if (voiceTargetTimerRef.current) {
      clearTimeout(voiceTargetTimerRef.current);
      voiceTargetTimerRef.current = null;
    }
    if (!sq) {
      setVoiceTargetSquare(null);
      return;
    }
    setVoiceTargetSquare(sq);
    voiceTargetTimerRef.current = setTimeout(() => {
      setVoiceTargetSquare(null);
      voiceTargetTimerRef.current = null;
    }, 1200);
  }, []);

  const flashVoiceBanner = useCallback((durationMs = 4200) => {
    if (voiceBannerTimerRef.current) {
      clearTimeout(voiceBannerTimerRef.current);
      voiceBannerTimerRef.current = null;
    }
    setVoiceState((prev) => ({ ...prev, capsuleBanner: true }));
    voiceBannerTimerRef.current = setTimeout(() => {
      setVoiceState((prev) => ({ ...prev, capsuleBanner: false }));
      voiceBannerTimerRef.current = null;
    }, durationMs);
  }, []);

  // ── Keyboard-First Shortcuts & Direct Clipboard FEN/PGN Paste ─────────────
  const loadImportedGameRef = useRef(null);

  useEffect(() => {
    const isTypingTarget = (el) =>
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement ||
      Boolean(el?.isContentEditable);

    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setNewGameStartFen(null);
        setNewGameOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setImportOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const sel = window.getSelection?.()?.toString();
        if (!sel && !isTypingTarget(e.target)) {
          e.preventDefault();
          navigator.clipboard?.writeText(positionRef.current).catch(() => {});
        }
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        !isTypingTarget(e.target) &&
        (e.key === ' ' || e.key.toLowerCase() === 'p' || e.key === 'Pause')
      ) {
        e.preventDefault();
        setIsEnginePaused((p) => !p);
        return;
      }
      if (e.key === 'Escape') {
        setSettingsOpen(false);
        setAddEngineOpen(false);
        setImportOpen(false);
        setNewGameOpen(false);
        setNewGameStartFen(null);
        setBoardEditorOpen(false);
        if (voiceStateRef.current.mode !== 'idle' || voiceStateRef.current.capsuleBanner) {
          voiceHandlersRef.current.cancelVoice?.();
        }
        return;
      }

      if (isTypingTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      if ((e.key === 'v' || e.key === 'V') && !e.repeat) {
        e.preventDefault();
        voiceHandlersRef.current.beginPushToTalk?.();
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepNavigate(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepNavigate(1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        goFirst();
      } else if (e.key === 'End') {
        e.preventDefault();
        goLast();
      } else if (
        (e.key === ' ' || e.key === 'p' || e.key === 'P' || e.key === 'Pause') &&
        modeRef.current === 'analysis'
      ) {
        e.preventDefault();
        toggleAutoPlay();
      } else if (e.key === 'f' || e.key === 'F') {
        setBoardFlipped((f) => !f);
      } else if ((e.key === 't' || e.key === 'T') && modeRef.current === 'analysis') {
        setShowThreat((t) => !t);
      } else if (modeRef.current === 'analysis' && /^[1-5]$/.test(e.key)) {
        const lineIdx = parseInt(e.key, 10) - 1;
        const line = engineLinesRef.current[lineIdx];
        if (line?.uciMoves?.length > 0) {
          e.preventDefault();
          handlePlayPvMoves(line.uciMoves, 0);
        }
      }
    };

    const onPaste = (e) => {
      if (isTypingTarget(e.target)) return;
      const text = (e.clipboardData?.getData('text') || '').trim();
      if (!text || !loadImportedGameRef.current) return;

      // 1. Direct FEN paste
      try {
        const c = new Chess(text);
        e.preventDefault();
        loadImportedGameRef.current({ kind: 'fen', fen: c.fen() });
        return;
      } catch {
        /* not a FEN */
      }

      // 2. Direct PGN paste (require at least one valid chess move)
      try {
        const c = new Chess();
        c.loadPgn(text);
        const hist = c.history({ verbose: true });
        if (hist.length > 0) {
          e.preventDefault();
          const fenTag = text.match(/\[FEN\s+"([^"]+)"\]/i)?.[1];
          const eventTag = text.match(/\[Event\s+"([^"]+)"\]/i)?.[1];
          loadImportedGameRef.current({
            kind: 'pgn',
            rawPgn: text,
            startFen: fenTag || undefined,
            moves: hist,
            name: eventTag && eventTag !== '?' ? eventTag : '',
          });
        }
      } catch {
        /* not a valid PGN */
      }
    };

    const onKeyUp = (e) => {
      if (e.key === 'v' || e.key === 'V') {
        voiceHandlersRef.current.endPushToTalk?.();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('paste', onPaste);
    };
  }, [
    stepNavigate,
    goFirst,
    goLast,
    toggleAutoPlay,
    handlePlayPvMoves,
    setBoardFlipped,
    setIsEnginePaused,
  ]);

  // ── Derived Mainline, Opening, Material & Eval Graph ──────────────────────
  const mainlineMoves = useMemo(() => {
    const arr = [];
    let curr = treeNodes[ROOT_ID];
    while (curr && curr.childrenIds.length > 0) {
      curr = treeNodes[curr.childrenIds[0]];
      if (curr) arr.push(curr);
    }
    return arr;
  }, [treeNodes]);

  const { activePathSan, activePathFens } = useMemo(() => {
    const sans = [];
    const fens = [];
    let curr = treeNodes[activeNodeId];
    while (curr && curr.parentId) {
      sans.push(curr.san);
      fens.push(curr.fen);
      curr = treeNodes[curr.parentId];
    }
    return { activePathSan: sans.reverse(), activePathFens: fens.reverse() };
  }, [treeNodes, activeNodeId]);

  const opening = useMemo(
    () => detectOpening(activePathSan, position, activePathFens),
    [activePathSan, position, activePathFens]
  );
  const material = useMemo(() => computeMaterialBalance(position), [position]);

  const activePly = treeNodes[activeNodeId]?.depth || 0;
  const activeLastMove = useMemo(() => {
    const uci = treeNodes[activeNodeId]?.uci;
    if (!uci || uci.length < 4) return null;
    return { from: uci.slice(0, 2), to: uci.slice(2, 4) };
  }, [treeNodes, activeNodeId]);

  const { evalText, whiteWinPercent } = useMemo(() => {
    const term = getTerminalEval(position);
    if (term) return term;
    const lead = engineLines.find((l) => l.multipv === 1);
    if (lead) return { evalText: lead.score, whiteWinPercent: lead.winPercent };
    const cached = evalCacheRef.current.get(position);
    if (cached) return { evalText: cached.evalText, whiteWinPercent: cached.whiteWinPercent };
    return { evalText: '0.00', whiteWinPercent: 50 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineLines, position, evalGraphTick]);

  // Active branch line (from ROOT through activeNodeId to the tip of its branch)
  // so Eval Graph & Eval Sweep follow whichever variation the user is analyzing!
  const activeLineNodes = useMemo(() => {
    const prefix = [];
    let up = treeNodes[activeNodeId];
    while (up) {
      prefix.push(up);
      up = up.parentId ? treeNodes[up.parentId] : null;
    }
    prefix.reverse();
    if (prefix.length === 0 && treeNodes[ROOT_ID]) {
      prefix.push(treeNodes[ROOT_ID]);
    }
    let tail = prefix[prefix.length - 1];
    while (tail && tail.childrenIds?.length > 0) {
      tail = treeNodes[tail.childrenIds[0]];
      if (tail) prefix.push(tail);
    }
    return prefix;
  }, [treeNodes, activeNodeId]);

  const evalGraphPoints = useMemo(() => {
    const raw = activeLineNodes.map((curr, idx) => {
      const term = getTerminalEval(curr.fen);
      const cached = evalCacheRef.current.get(curr.fen);
      if (term) return { id: curr.id, pct: term.whiteWinPercent, known: true };
      if (cached) return { id: curr.id, pct: cached.whiteWinPercent, known: true };
      if (idx === 0) return { id: curr.id, pct: 50, known: true };
      return { id: curr.id, pct: null, known: false };
    });

    // Smoothly bridge any still-scanning plies between known points (no artificial 50% drops)
    return raw.map((pt, i) => {
      if (pt.known && pt.pct !== null) {
        return { id: pt.id, whiteWinPercent: pt.pct };
      }
      let prevIdx = i - 1;
      while (prevIdx >= 0 && !raw[prevIdx].known) prevIdx -= 1;
      let nextIdx = i + 1;
      while (nextIdx < raw.length && !raw[nextIdx].known) nextIdx += 1;

      if (prevIdx >= 0 && nextIdx < raw.length) {
        const t = (i - prevIdx) / (nextIdx - prevIdx);
        const val = raw[prevIdx].pct + (raw[nextIdx].pct - raw[prevIdx].pct) * t;
        return { id: pt.id, whiteWinPercent: val };
      }
      if (prevIdx >= 0) return { id: pt.id, whiteWinPercent: raw[prevIdx].pct };
      if (nextIdx < raw.length) return { id: pt.id, whiteWinPercent: raw[nextIdx].pct };
      return { id: pt.id, whiteWinPercent: 50 };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLineNodes, evalGraphTick]);

  // ── PGN / FEN Export & Copy (preserves all Analysis variations!) ──────────
  const buildPgnString = useCallback(() => {
    const nodes = treeNodes;
    const startFen = nodes[ROOT_ID]?.fen;
    const isCustomStart = startFen && startFen !== START_FEN;
    const body = serializeTreeToPgn(nodes, ROOT_ID);
    const headers = [];
    const title = boardTitle.trim();
    if (title) headers.push(`[Event "${title.replace(/"/g, "'")}"]`);
    if (isCustomStart) {
      headers.push('[SetUp "1"]');
      headers.push(`[FEN "${startFen}"]`);
    }
    return headers.length > 0 ? `${headers.join('\n')}\n\n${body}` : body;
  }, [treeNodes, boardTitle]);

  const handleCopyFen = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(positionRef.current);
      return true;
    } catch {
      return false;
    }
  }, []);

  const handleCopyPgn = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(buildPgnString());
      return true;
    } catch {
      return false;
    }
  }, [buildPgnString]);

  // ── Recents Auto-Save / Load / DB Handlers ────────────────────────────────
  const recentGamesRef = useRef(recentGames);
  recentGamesRef.current = recentGames;
  const activeGameIdRef = useRef(activeGameId);
  activeGameIdRef.current = activeGameId;
  const boardTitleRef = useRef(boardTitle);
  boardTitleRef.current = boardTitle;
  const dbFilePathRef = useRef(dbFilePath);
  dbFilePathRef.current = dbFilePath;
  const dbWriteTimerRef = useRef(null);

  const persistRecentGames = useCallback(
    (updated, immediateDisk = false) => {
      recentGamesRef.current = updated;
      setRecentGames(updated);
      try {
        localStorage.setItem('chess_saved_games', JSON.stringify(updated));
      } catch {
        /* ignore quota errors */
      }
      const path = dbFilePathRef.current;
      if (path && isTauriRuntime()) {
        if (dbWriteTimerRef.current) {
          clearTimeout(dbWriteTimerRef.current);
          dbWriteTimerRef.current = null;
        }
        const json = JSON.stringify(updated, null, 2);
        if (immediateDisk) {
          writeDbFile(path, json).catch(() => {});
        } else {
          dbWriteTimerRef.current = setTimeout(() => {
            dbWriteTimerRef.current = null;
            writeDbFile(path, json).catch(() => {});
          }, 300);
        }
      }
    },
    []
  );

  // Continuously auto-save active game / analysis board as moves are played
  const mainlineMovesRef = useRef(mainlineMoves);
  mainlineMovesRef.current = mainlineMoves;
  const openingRef = useRef(opening);
  openingRef.current = opening;
  const engineNameRef = useRef(engineName);
  engineNameRef.current = engineName;

  useEffect(() => {
    const currId = activeGameId;
    const moves = mainlineMoves;
    const rootFen = treeNodesRef.current[ROOT_ID]?.fen;
    const pgn = buildPgnString();

    if (!currId) {
      // Do not auto-duplicate a Played Game being reviewed in Analysis until user edits/renames it
      if (mode === 'analysis' && analysisWsRef.current.reviewSourceId) return;
      // Auto-create a Recents entry as soon as the user plays a move on a fresh startup board
      if (moves.length === 0) return;
      const custom = boardTitleRef.current.trim();
      const autoName =
        opening.name !== 'Starting Position'
          ? mode === 'game'
            ? `${opening.name} · vs ${engineName}`
            : opening.name
          : mode === 'game'
          ? `Game vs ${engineName}`
          : `Analysis · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      const resolvedName = custom || autoName;
      const entry = {
        id: Date.now().toString(),
        name: resolvedName,
        autoNamed: !custom,
        mode,
        pgn,
        fen: rootFen,
        date: new Date().toLocaleDateString(),
        ...(mode === 'game'
          ? {
              playerSide: gameWsRef.current.playerSide,
              strengthElo: gameWsRef.current.strengthElo,
              timeControl: gameWsRef.current.timeControl,
              whiteClock: gameWsRef.current.whiteClock,
              blackClock: gameWsRef.current.blackClock,
              resultText: gameWsRef.current.resultText,
            }
          : {}),
      };
      if (mode === 'game') {
        setGameWs((prev) => ({
          ...prev,
          activeId: entry.id,
          title: custom ? prev.title : resolvedName,
        }));
      } else {
        setAnalysisWs((prev) => ({
          ...prev,
          activeId: entry.id,
          title: custom ? prev.title : resolvedName,
        }));
      }
      persistRecentGames([entry, ...recentGamesRef.current].slice(0, 40), false);
      return;
    }

    const list = recentGamesRef.current;
    const idx = list.findIndex((g) => g.id === currId);
    if (idx === -1) return;

    const existing = list[idx];
    let nextName = existing.name;
    if (existing.autoNamed && opening.name !== 'Starting Position') {
      nextName = mode === 'game' ? `${opening.name} · vs ${engineName}` : opening.name;
    }

    const gameMetaChanged =
      mode === 'game' &&
      (existing.resultText !== gameWs.resultText ||
        existing.whiteClock !== gameWs.whiteClock ||
        existing.blackClock !== gameWs.blackClock);

    if (
      existing.pgn === pgn &&
      existing.fen === rootFen &&
      existing.name === nextName &&
      !gameMetaChanged
    ) {
      return;
    }

    const updatedEntry = {
      ...existing,
      name: nextName,
      pgn,
      fen: rootFen,
      date: new Date().toLocaleDateString(),
      ...(mode === 'game'
        ? {
            playerSide: gameWs.playerSide,
            strengthElo: gameWs.strengthElo,
            timeControl: gameWs.timeControl,
            whiteClock: gameWs.whiteClock,
            blackClock: gameWs.blackClock,
            resultText: gameWs.resultText,
          }
        : {}),
    };
    const nextList = [...list];
    nextList[idx] = updatedEntry;
    if (nextName !== boardTitleRef.current && existing.autoNamed) {
      if (mode === 'game') setGameWs((prev) => ({ ...prev, title: nextName }));
      else setAnalysisWs((prev) => ({ ...prev, title: nextName }));
    }
    persistRecentGames(nextList, false);
  }, [
    activeGameId,
    mainlineMoves,
    opening.name,
    mode,
    engineName,
    gameWs.resultText,
    gameWs.whiteClock,
    gameWs.blackClock,
    gameWs.playerSide,
    gameWs.strengthElo,
    gameWs.timeControl,
    buildPgnString,
    persistRecentGames,
  ]);

  // Flush latest saved games immediately when closing the app
  useEffect(() => {
    const flushOnClose = () => {
      if (dbWriteTimerRef.current) {
        clearTimeout(dbWriteTimerRef.current);
        dbWriteTimerRef.current = null;
      }
      const list = recentGamesRef.current;
      try {
        localStorage.setItem('chess_saved_games', JSON.stringify(list));
      } catch {
        /* ignore */
      }
      if (dbFilePathRef.current && isTauriRuntime()) {
        writeDbFile(dbFilePathRef.current, JSON.stringify(list, null, 2)).catch(() => {});
      }
    };
    window.addEventListener('beforeunload', flushOnClose);
    window.addEventListener('pagehide', flushOnClose);
    return () => {
      window.removeEventListener('beforeunload', flushOnClose);
      window.removeEventListener('pagehide', flushOnClose);
    };
  }, []);

  const handleRenameRecentGame = useCallback(
    (id, nextName) => {
      const cleaned = nextName.trim();
      if (!cleaned) return;
      const updated = recentGamesRef.current.map((g) =>
        g.id === id ? { ...g, name: cleaned, autoNamed: false } : g
      );
      if (id === analysisWsRef.current.activeId || id === analysisWsRef.current.reviewSourceId) {
        setAnalysisWs((prev) => ({ ...prev, title: cleaned }));
      }
      if (id === gameWsRef.current.activeId) {
        setGameWs((prev) => ({ ...prev, title: cleaned }));
      }
      persistRecentGames(updated, true);
    },
    [persistRecentGames]
  );

  const handleDeleteRecentGame = useCallback(
    (id) => {
      const updated = recentGamesRef.current.filter((g) => g.id !== id);
      if (id === analysisWsRef.current.activeId) {
        setAnalysisWs((prev) => ({ ...prev, activeId: '', title: '' }));
      }
      if (id === gameWsRef.current.activeId) {
        pendingEngineMoveSearchIdRef.current = 0;
        setEngineMoving(false);
        stopAnalysis().catch(() => {});
        setGameWs((prev) => ({ ...prev, activeId: '', title: '' }));
      }
      persistRecentGames(updated, true);
    },
    [persistRecentGames]
  );

  const loadImportedGame = useCallback(
    ({ kind, fen, startFen, rawPgn, moves, name }) => {
      setIsAutoPlaying(false);
      pendingEngineMoveSearchIdRef.current = 0;
      setEngineMoving(false);
      stopAnalysis().catch(() => {});
      engineNewGame().catch(() => {});

      const built =
        kind === 'fen'
          ? (() => {
              const tree = makeInitialTree(fen);
              return {
                treeNodes: tree,
                activeNodeId: ROOT_ID,
                position: tree[ROOT_ID].fen,
                rootFen: tree[ROOT_ID].fen,
                pgnBody: '*',
              };
            })()
          : rawPgn
          ? (() => {
              const parsed = parsePgnWithVariations(rawPgn, startFen, ROOT_ID);
              return { ...parsed, pgnBody: serializeTreeToPgn(parsed.treeNodes, ROOT_ID) };
            })()
          : buildTreeFromMoves(moves, startFen);

      const custom = (name || '').trim();
      const detected = detectOpening((moves || []).map((m) => m.san));
      const resolvedName =
        custom ||
        (detected.name !== 'Starting Position'
          ? detected.name
          : kind === 'fen'
          ? 'Imported Position'
          : 'Imported Game');
      const entry = {
        id: Date.now().toString(),
        name: resolvedName,
        autoNamed: !custom,
        mode: 'analysis',
        pgn: custom ? `[Event "${custom.replace(/"/g, "'")}"]\n\n${built.pgnBody}` : built.pgnBody,
        fen: built.rootFen,
        date: new Date().toLocaleDateString(),
      };

      setMode('analysis');
      setAnalysisWs({
        treeNodes: built.treeNodes,
        activeNodeId: built.activeNodeId,
        position: built.position,
        activeId: entry.id,
        reviewSourceId: '',
        title: resolvedName,
        boardFlipped: false,
      });
      persistRecentGames([entry, ...recentGamesRef.current].slice(0, 40), true);
    },
    [persistRecentGames]
  );
  loadImportedGameRef.current = loadImportedGame;

  const handleSelectRecentGame = useCallback((record) => {
    // Synchronously cancel any running engine search so switching games/boards NEVER freezes
    setIsAutoPlaying(false);
    setPreviewState(null);
    pendingEngineMoveSearchIdRef.current = 0;
    activeSearchIdRef.current = 0;
    setEngineMoving(false);
    stopAnalysis().catch(() => {});

    const built = parseSavedRecordToTree(record);

    if (record.mode === 'game') {
      const side = record.playerSide || 'white';
      const tc = record.timeControl || DEFAULT_TIME_CONTROL;
      setMode('game');
      setGameWs({
        treeNodes: built.treeNodes,
        activeNodeId: built.activeNodeId,
        position: built.position,
        activeId: record.id,
        title: record.name || '',
        boardFlipped: side === 'black',
        playerSide: side,
        strengthElo: record.strengthElo || 1800,
        timeControl: tc,
        whiteClock: record.whiteClock ?? tc.baseSec,
        blackClock: record.blackClock ?? tc.baseSec,
        resultText: record.resultText || '',
      });
      return;
    }

    setMode('analysis');
    setAnalysisWs({
      treeNodes: built.treeNodes,
      activeNodeId: built.activeNodeId,
      position: built.position,
      activeId: record.id,
      reviewSourceId: '',
      title: record.name || '',
      boardFlipped: false,
    });
  }, []);

  // ── New Game & Engine Profile Handlers ────────────────────────────────────
  const handleStartNewGame = useCallback(
    ({
      mode: nextMode,
      name,
      profileId: pickedProfileId,
      strengthElo,
      playerSide: side,
      timeControl: tc,
      startFen: requestedFen = null,
    }) => {
      setIsAutoPlaying(false);
      setPreviewState(null);
      pendingEngineMoveSearchIdRef.current = 0;
      activeSearchIdRef.current = 0;
      setEngineMoving(false);
      stopAnalysis().catch(() => {});
      engineNewGame().catch(() => {});

      const customFen = requestedFen && requestedFen !== START_FEN ? requestedFen : null;
      const fresh = makeInitialTree(customFen || START_FEN);
      const startFen = fresh[ROOT_ID].fen;

      if (pickedProfileId && pickedProfileId !== activeProfileIdRef.current) {
        setActiveProfileId(pickedProfileId);
      }

      const oppName =
        engineProfilesRef.current.find((p) => p.id === pickedProfileId)?.name ||
        engineNameRef.current ||
        'Engine';
      const custom = (name || '').trim();
      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const resolvedName =
        custom ||
        (nextMode === 'game'
          ? customFen
            ? `Practice vs ${oppName}`
            : `Game vs ${oppName}`
          : `Analysis · ${stamp}`);

      const pgnHeaders = [];
      if (custom) pgnHeaders.push(`[Event "${custom.replace(/"/g, "'")}"]`);
      if (customFen) {
        pgnHeaders.push('[SetUp "1"]');
        pgnHeaders.push(`[FEN "${startFen}"]`);
      }
      const initialPgn = pgnHeaders.length > 0 ? `${pgnHeaders.join('\n')}\n\n*` : '*';

      const entry = {
        id: Date.now().toString(),
        name: resolvedName,
        autoNamed: !custom,
        mode: nextMode,
        pgn: initialPgn,
        fen: startFen,
        date: new Date().toLocaleDateString(),
        ...(nextMode === 'game'
          ? {
              playerSide: side,
              strengthElo,
              timeControl: tc,
              whiteClock: tc.baseSec,
              blackClock: tc.baseSec,
              resultText: '',
            }
          : {}),
      };
      persistRecentGames([entry, ...recentGamesRef.current].slice(0, 40), true);

      if (nextMode === 'game') {
        setMode('game');
        setGameWs({
          treeNodes: fresh,
          activeNodeId: ROOT_ID,
          position: startFen,
          activeId: entry.id,
          title: resolvedName,
          boardFlipped: side === 'black',
          playerSide: side,
          strengthElo,
          timeControl: tc,
          whiteClock: tc.baseSec,
          blackClock: tc.baseSec,
          resultText: '',
        });
      } else {
        setMode('analysis');
        setAnalysisWs({
          treeNodes: fresh,
          activeNodeId: ROOT_ID,
          position: startFen,
          activeId: entry.id,
          reviewSourceId: '',
          title: resolvedName,
          boardFlipped: false,
        });
      }
    },
    [persistRecentGames]
  );

  const handleNewAnalysis = useCallback(() => {
    setIsAutoPlaying(false);
    setPreviewState(null);
    pendingEngineMoveSearchIdRef.current = 0;
    activeSearchIdRef.current = 0;
    setEngineMoving(false);
    stopAnalysis().catch(() => {});
    engineNewGame().catch(() => {});

    const fresh = makeInitialTree();
    const startFen = fresh[ROOT_ID].fen;
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const resolvedName = `Analysis · ${stamp}`;
    const entry = {
      id: Date.now().toString(),
      name: resolvedName,
      autoNamed: true,
      mode: 'analysis',
      pgn: '*',
      fen: startFen,
      date: new Date().toLocaleDateString(),
    };

    persistRecentGames([entry, ...recentGamesRef.current].slice(0, 40), true);
    setMode('analysis');
    setAnalysisWs({
      treeNodes: fresh,
      activeNodeId: ROOT_ID,
      position: startFen,
      activeId: entry.id,
      reviewSourceId: '',
      title: resolvedName,
      boardFlipped: false,
    });
  }, [persistRecentGames]);

  const handleSaveAndAnalyzeGame = useCallback(() => {
    const gws = gameWsRef.current;
    pendingEngineMoveSearchIdRef.current = 0;
    activeSearchIdRef.current = 0;
    setEngineMoving(false);
    stopAnalysis().catch(() => {});

    // Extract mainline moves + PGN directly from gameWs
    const moves = [];
    let curr = gws.treeNodes[ROOT_ID];
    while (curr && curr.childrenIds.length > 0) {
      curr = gws.treeNodes[curr.childrenIds[0]];
      if (curr) moves.push(curr);
    }
    let movesText = '';
    for (let i = 0; i < moves.length; i++) {
      if (i % 2 === 0) movesText += `${Math.floor(i / 2) + 1}. `;
      movesText += `${moves[i].san} `;
    }
    const body = movesText.trim() || '*';
    const rootFen = gws.treeNodes[ROOT_ID]?.fen || START_FEN;
    const baseName = gws.title.trim() || `Game vs ${engineNameRef.current || 'Engine'}`;
    const pgn = `[Event "${baseName.replace(/"/g, "'")}"]\n\n${body}`;

    // 1. Ensure current game is saved/updated in Games list
    let list = [...recentGamesRef.current];
    let savedGameId = gws.activeId;
    if (savedGameId && list.some((g) => g.id === savedGameId)) {
      list = list.map((g) =>
        g.id === savedGameId
          ? {
              ...g,
              name: baseName,
              pgn,
              fen: rootFen,
              date: new Date().toLocaleDateString(),
              playerSide: gws.playerSide,
              strengthElo: gws.strengthElo,
              timeControl: gws.timeControl,
              whiteClock: gws.whiteClock,
              blackClock: gws.blackClock,
              resultText: gws.resultText,
            }
          : g
      );
    } else {
      savedGameId = Date.now().toString();
      list = [
        {
          id: savedGameId,
          name: baseName,
          autoNamed: false,
          mode: 'game',
          pgn,
          fen: rootFen,
          date: new Date().toLocaleDateString(),
          playerSide: gws.playerSide,
          strengthElo: gws.strengthElo,
          timeControl: gws.timeControl,
          whiteClock: gws.whiteClock,
          blackClock: gws.blackClock,
          resultText: gws.resultText,
        },
        ...list,
      ];
      setGameWs((prev) => ({ ...prev, activeId: savedGameId, title: baseName }));
    }

    // 2. Create a dedicated saved Analysis study copy so the original game stays untouched
    const analysisEntry = {
      id: `${Date.now()}_a`,
      name: baseName,
      autoNamed: false,
      mode: 'analysis',
      pgn,
      fen: rootFen,
      date: new Date().toLocaleDateString(),
    };
    persistRecentGames([analysisEntry, ...list].slice(0, 40), true);

    // 3. Load cloned tree into Analysis workspace & switch to Analysis (triggers Eval Graph sweep!)
    const built = buildTreeFromMoves(
      moves.map((m) => ({ san: m.san })),
      rootFen !== START_FEN ? rootFen : undefined
    );
    setMode('analysis');
    setAnalysisWs({
      treeNodes: built.treeNodes,
      activeNodeId: built.activeNodeId,
      position: built.position,
      activeId: analysisEntry.id,
      reviewSourceId: '',
      title: baseName,
      boardFlipped: gws.playerSide === 'black',
    });
  }, [persistRecentGames]);

  // Variation management in Analysis Mode (promote to mainline / delete branch)
  const handlePromoteVariation = useCallback((nodeId) => {
    setAnalysisWs((prev) => {
      const target = prev.treeNodes[nodeId];
      if (!target || !target.parentId) return prev;
      const parent = prev.treeNodes[target.parentId];
      if (!parent || !parent.childrenIds.includes(nodeId)) return prev;
      const nextChildren = [nodeId, ...parent.childrenIds.filter((id) => id !== nodeId)];
      return {
        ...prev,
        treeNodes: {
          ...prev.treeNodes,
          [parent.id]: { ...parent, childrenIds: nextChildren },
        },
      };
    });
  }, []);

  const handleDeleteVariation = useCallback((nodeId) => {
    setAnalysisWs((prev) => {
      const target = prev.treeNodes[nodeId];
      if (!target || !target.parentId) return prev;
      const parent = prev.treeNodes[target.parentId];
      if (!parent) return prev;

      // Collect entire subtree to remove
      const toRemove = new Set();
      const stack = [nodeId];
      while (stack.length > 0) {
        const curr = stack.pop();
        if (!curr || toRemove.has(curr)) continue;
        toRemove.add(curr);
        const kids = prev.treeNodes[curr]?.childrenIds || [];
        for (const k of kids) stack.push(k);
      }

      const nextNodes = {};
      for (const [k, v] of Object.entries(prev.treeNodes)) {
        if (!toRemove.has(k)) nextNodes[k] = v;
      }
      nextNodes[parent.id] = {
        ...parent,
        childrenIds: parent.childrenIds.filter((id) => id !== nodeId),
      };

      const activeRemoved = toRemove.has(prev.activeNodeId);
      const nextActiveId = activeRemoved ? parent.id : prev.activeNodeId;
      const nextPosition = nextNodes[nextActiveId]?.fen || prev.position;
      return {
        ...prev,
        treeNodes: nextNodes,
        activeNodeId: nextActiveId,
        position: nextPosition,
      };
    });
  }, []);

  const handleAddEngine = useCallback(
    ({ name, path, presetMode: profPreset, threads, hashMb, limitStrength, targetElo }) => {
      const id = `prof_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const customName = (name || '').trim();
      const fallbackName = path.split(/[\\/]/).pop()?.replace(/\.exe$/i, '') || 'UCI Engine';
      const nextPreset = profPreset || 'balanced';
      const customOptions =
        nextPreset === 'custom' ? { Threads: String(threads), Hash: String(hashMb) } : {};

      const newProfile = {
        id,
        name: customName || fallbackName,
        autoNamed: !customName,
        path,
        archetype: /lc0|leela|ceres|maia/i.test(path) ? 'gpu_mcts' : 'cpu_nnue',
        presetMode: nextPreset,
        customOptions,
        limitStrength: Boolean(limitStrength),
        targetElo: targetElo || 1800,
        strengthSupport: null,
      };

      const nextList = [newProfile, ...engineProfilesRef.current];
      engineProfilesRef.current = nextList;
      setEngineProfiles(nextList);
      setActiveProfileId(id);
    },
    []
  );

  const handleSaveEngineProfile = useCallback(
    async (
      profileId,
      { name, path, presetMode: profPreset, threads, hashMb, limitStrength, targetElo }
    ) => {
      const existing = engineProfilesRef.current.find((p) => p.id === profileId);
      if (!existing) return;

      const resolvedName =
        (name || '').trim() || existing.name || path.split(/[\\/]/).pop() || 'UCI Engine';
      const nextPreset = profPreset || 'balanced';
      const nextCustomOptions =
        nextPreset === 'custom'
          ? {
              ...(existing.customOptions || {}),
              Threads: String(threads),
              Hash: String(hashMb),
            }
          : {};
      const pathChanged = path !== existing.path;

      const updatedProfile = {
        ...existing,
        name: resolvedName,
        autoNamed: false,
        path,
        archetype: /lc0|leela|ceres|maia/i.test(path) ? 'gpu_mcts' : 'cpu_nnue',
        presetMode: nextPreset,
        customOptions: nextCustomOptions,
        limitStrength: Boolean(limitStrength),
        targetElo: targetElo || 1800,
        ...(pathChanged ? { strengthSupport: null } : {}),
      };

      const nextList = engineProfilesRef.current.map((p) =>
        p.id === profileId ? updatedProfile : p
      );
      engineProfilesRef.current = nextList;
      setEngineProfiles(nextList);

      if (profileId === activeProfileIdRef.current) {
        setEngineName(resolvedName);
        setPresetMode(nextPreset);
      }

      if (isTauriRuntime() && runningProfileIdsRef.current.includes(profileId)) {
        if (pathChanged) {
          loadedSlotPathsRef.current.delete(profileId);
          setSlotsReadyTick((t) => t + 1);
          if (profileId === activeProfileIdRef.current) {
            setActiveProfileId('');
            setTimeout(() => setActiveProfileId(profileId), 0);
          } else {
            setSecondaryProfileIds((prev) => prev.filter((id) => id !== profileId));
            setTimeout(() => setSecondaryProfileIds((prev) => [...prev, profileId]), 0);
          }
        } else if (loadedSlotPathsRef.current.has(profileId)) {
          try {
            const ids = runningProfileIdsRef.current;
            let cpuPeers = 0;
            let gpuPeers = 0;
            for (const sid of ids) {
              const p = nextList.find((x) => x.id === sid);
              if (p?.archetype === 'gpu_mcts') gpuPeers += 1;
              else cpuPeers += 1;
            }
            if (nextPreset !== 'custom') {
              const [plan, applied] = await applyPreset(nextPreset, profileId, cpuPeers, gpuPeers);
              setSlotStates((prev) => ({
                ...prev,
                [profileId]: {
                  ...(prev[profileId] || {}),
                  appliedOptions: applied,
                  presetSummary: plan.summary,
                },
              }));
              if (profileId === activeProfileIdRef.current) {
                setPresetSummary(plan.summary);
                setAppliedOptions(applied);
              }
            } else {
              const applied = await setEngineOptions(nextCustomOptions, true, profileId);
              const summary = `Custom · ${threads}T · ${hashMb} MB`;
              setSlotStates((prev) => ({
                ...prev,
                [profileId]: {
                  ...(prev[profileId] || {}),
                  appliedOptions: applied,
                  presetSummary: summary,
                },
              }));
              if (profileId === activeProfileIdRef.current) {
                setAppliedOptions(applied);
                setPresetSummary(summary);
              }
            }
          } catch (err) {
            if (profileId === activeProfileIdRef.current) setEngineError(String(err));
          }
        }
      }
    },
    []
  );

  const handleRenameEngineProfile = useCallback((profileId, nextName) => {
    const cleaned = nextName.trim();
    if (!cleaned) return;
    setEngineProfiles((prev) =>
      prev.map((p) => (p.id === profileId ? { ...p, name: cleaned, autoNamed: false } : p))
    );
    if (profileId === activeProfileIdRef.current) {
      setEngineName(cleaned);
    }
  }, []);

  const handleDuplicateEngineProfile = useCallback((profileId) => {
    const src = engineProfilesRef.current.find((p) => p.id === profileId);
    if (!src) return;
    const copy = {
      ...src,
      id: `prof_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${src.name} Copy`,
      autoNamed: false,
      customOptions: { ...(src.customOptions || {}) },
    };
    const nextList = [copy, ...engineProfilesRef.current];
    engineProfilesRef.current = nextList;
    setEngineProfiles(nextList);
    setActiveProfileId(copy.id);
  }, []);

  const handleRemoveEngineProfile = useCallback(
    (profileId) => {
      const nextList = engineProfilesRef.current.filter((p) => p.id !== profileId);
      engineProfilesRef.current = nextList;
      setEngineProfiles(nextList);
      setSecondaryProfileIds((prev) => prev.filter((id) => id !== profileId));
      if (profileId === activeProfileIdRef.current) {
        const remainingRunning = secondaryProfileIds.filter(
          (id) => id !== profileId && nextList.some((p) => p.id === id)
        );
        setActiveProfileId(remainingRunning[0] || nextList[0]?.id || '');
      }
    },
    [secondaryProfileIds]
  );

  const handleToggleParallelEngine = useCallback((profileId) => {
    const currRunning = runningProfileIdsRef.current;
    if (currRunning.includes(profileId)) {
      // Detach from parallel analysis (never detach the last remaining engine)
      if (currRunning.length <= 1) return;
      if (profileId === activeProfileIdRef.current) {
        const nextPrimary = currRunning.find((id) => id !== profileId) || '';
        setSecondaryProfileIds((prev) =>
          prev.filter((id) => id !== profileId && id !== nextPrimary)
        );
        setActiveProfileId(nextPrimary);
      } else {
        setSecondaryProfileIds((prev) => prev.filter((id) => id !== profileId));
      }
      return;
    }

    // Add to parallel analysis (up to MAX_PARALLEL_ENGINES)
    if (!activeProfileIdRef.current) {
      setActiveProfileId(profileId);
      return;
    }
    if (currRunning.length >= MAX_PARALLEL_ENGINES) return;
    setPausedSlots((prev) => ({ ...prev, [profileId]: false }));
    setSecondaryProfileIds((prev) => (prev.includes(profileId) ? prev : [...prev, profileId]));
  }, []);

  const handleSelectEngineProfile = useCallback((profileId) => {
    // If already running as a secondary engine, promote it to primary while keeping the parallel pool
    if (runningProfileIdsRef.current.includes(profileId)) {
      if (profileId === activeProfileIdRef.current) return;
      const oldPrimary = activeProfileIdRef.current;
      setSecondaryProfileIds((prev) => {
        const without = prev.filter((id) => id !== profileId);
        return oldPrimary ? [oldPrimary, ...without] : without;
      });
      setActiveProfileId(profileId);
      return;
    }
    // Selecting an inactive engine switches to it cleanly as the single active engine
    setSecondaryProfileIds([]);
    setActiveProfileId(profileId);
  }, []);

  const handleTogglePauseSlot = useCallback((slotId) => {
    setPausedSlots((prev) => ({ ...prev, [slotId]: !prev[slotId] }));
  }, []);

  const handleApplyPreset = useCallback(
    async (preset) => {
      setPresetMode(preset);
      const currId = activeProfileIdRef.current;
      if (currId) {
        setEngineProfiles((prev) =>
          prev.map((p) =>
            p.id === currId ? { ...p, presetMode: preset, customOptions: {} } : p
          )
        );
      }
      if (!engineReady || !currId) return;
      try {
        const ids = runningProfileIdsRef.current;
        let cpuPeers = 0;
        let gpuPeers = 0;
        for (const sid of ids) {
          const p = engineProfilesRef.current.find((x) => x.id === sid);
          if (p?.archetype === 'gpu_mcts') gpuPeers += 1;
          else cpuPeers += 1;
        }
        const [plan, applied] = await applyPreset(preset, currId, cpuPeers, gpuPeers);
        setPresetSummary(plan.summary);
        setAppliedOptions(applied);
        setSlotStates((prev) => ({
          ...prev,
          [currId]: { ...(prev[currId] || {}), appliedOptions: applied, presetSummary: plan.summary },
        }));
      } catch (err) {
        setEngineError(String(err));
      }
    },
    [engineReady]
  );

  const handleApplyUciOption = useCallback(
    async (name, value) => {
      const currId = activeProfileIdRef.current;
      setPresetMode('custom');
      setPresetSummary(`${name} = ${value}`);
      if (currId) {
        setEngineProfiles((prev) =>
          prev.map((p) =>
            p.id === currId
              ? {
                  ...p,
                  presetMode: 'custom',
                  customOptions: { ...(p.customOptions || {}), [name]: value },
                }
              : p
          )
        );
      }
      if (!engineReady || !currId) return;
      try {
        const applied = await setEngineOptions({ [name]: value }, null, currId);
        setAppliedOptions(applied);
      } catch (err) {
        setEngineError(String(err));
      }
    },
    [engineReady]
  );

  const handleTriggerUciButton = useCallback(
    async (name) => {
      if (!engineReady || !activeProfileIdRef.current) return;
      await setEngineOptions({ [name]: '' }, null, activeProfileIdRef.current).catch(() => {});
    },
    [engineReady]
  );

  const handleToggleUnrestrictedHardware = useCallback(async (unlock) => {
    setUnrestrictedHardware(unlock);
    localStorage.setItem('aris_unrestricted_hardware', String(unlock));
    if (!isTauriRuntime()) return;
    try {
      const nextLimits = await setSafeResourceCap(!unlock);
      if (nextLimits) setSafeLimits(nextLimits);

      // Re-budget all currently running slots under the new cap setting immediately
      const ids = runningProfileIdsRef.current;
      let cpuPeers = 0;
      let gpuPeers = 0;
      for (const sid of ids) {
        const p = engineProfilesRef.current.find((x) => x.id === sid);
        if (p?.archetype === 'gpu_mcts') gpuPeers += 1;
        else cpuPeers += 1;
      }

      await Promise.all(
        ids.map(async (slotId) => {
          if (!loadedSlotPathsRef.current.has(slotId)) return;
          const prof = engineProfilesRef.current.find((x) => x.id === slotId);
          if (!prof) return;
          const targetPreset = prof.presetMode || 'balanced';
          if (targetPreset !== 'custom') {
            const [plan, applied] = await applyPreset(targetPreset, slotId, cpuPeers, gpuPeers);
            setSlotStates((prev) => ({
              ...prev,
              [slotId]: {
                ...(prev[slotId] || {}),
                appliedOptions: applied,
                presetSummary: plan.summary,
              },
            }));
            if (slotId === activeProfileIdRef.current) {
              setPresetSummary(plan.summary);
              setAppliedOptions(applied);
            }
          } else if (prof.customOptions && Object.keys(prof.customOptions).length > 0) {
            const applied = await setEngineOptions(prof.customOptions, !unlock, slotId);
            setSlotStates((prev) => ({
              ...prev,
              [slotId]: { ...(prev[slotId] || {}), appliedOptions: applied },
            }));
            if (slotId === activeProfileIdRef.current) {
              setAppliedOptions(applied);
            }
          }
        })
      );
    } catch (err) {
      setEngineError(String(err));
    }
  }, []);

  const handleOpenDbPath = useCallback(async (path) => {
    try {
      const content = await readDbFile(path);
      const list = JSON.parse(content);
      setDbFilePath(path);
      localStorage.setItem('chess_db_file_path', path);
      setRecentGames(Array.isArray(list) ? list : []);
    } catch (e) {
      alert('Invalid JSON DB file: ' + (e?.message || e));
    }
  }, []);

  const handleCreateDbPath = useCallback(
    async (path) => {
      try {
        await writeDbFile(path, JSON.stringify(recentGames, null, 2));
        setDbFilePath(path);
        localStorage.setItem('chess_db_file_path', path);
      } catch (e) {
        alert('Failed to create DB file: ' + (e?.message || e));
      }
    },
    [recentGames]
  );

  // Game Mode actions (strictly scoped to gameWs)
  const handleTakeback = useCallback(() => {
    if (gameWsRef.current.resultText) return;
    pendingEngineMoveSearchIdRef.current = 0;
    setEngineMoving(false);
    stopAnalysis().catch(() => {});
    setGameWs((prev) => {
      const p1 = prev.treeNodes[prev.activeNodeId]?.parentId;
      const p2 = p1 ? prev.treeNodes[p1]?.parentId : null;
      const targetId = p2 || p1 || prev.activeNodeId;
      const targetFen = prev.treeNodes[targetId]?.fen || prev.position;
      return { ...prev, activeNodeId: targetId, position: targetFen };
    });
  }, []);

  const handleBoardMove = useCallback(
    (moveObj) => {
      if (mode === 'game' && gameWsRef.current.resultText) return false;
      const movedWasWhite = positionRef.current.split(' ')[1] === 'w';
      const ok = playMoveOnTree(moveObj, mode);
      if (ok && mode === 'game' && gameWsRef.current.timeControl.incSec > 0) {
        const inc = gameWsRef.current.timeControl.incSec;
        setGameWs((prev) =>
          movedWasWhite
            ? { ...prev, whiteClock: prev.whiteClock + inc }
            : { ...prev, blackClock: prev.blackClock + inc }
        );
      }
      return ok;
    },
    [mode, playMoveOnTree]
  );

  // Checkmate status banner above the board
  const mateBanner = useMemo(() => {
    try {
      const c = new Chess(position);
      if (!c.isCheckmate()) return null;
      const matedSide = c.turn() === 'w' ? 'white' : 'black';
      if (mode === 'game') {
        return matedSide === playerSide
          ? { text: 'Checkmated', tone: 'danger' }
          : { text: 'Checkmate · You Win', tone: 'success' };
      }
      return {
        text: matedSide === 'white' ? 'White Checkmated' : 'Black Checkmated',
        tone: 'danger',
      };
    } catch {
      return null;
    }
  }, [position, mode, playerSide]);

  // Top & Bottom Player Strip Info (flips cleanly with boardFlipped!)
  const isWhiteToMove = position.split(' ')[1] === 'w';
  const topColor = boardFlipped ? 'white' : 'black';
  const bottomColor = boardFlipped ? 'black' : 'white';
  const topIsActive = (topColor === 'white') === isWhiteToMove;
  const bottomIsActive = !topIsActive;

  const boardSizeClass = sidebarOpen ? 'size-normal' : 'size-focus';

  // Build concise bottom strip move preview (e.g. "Ply 3 · 1. Nf3 d5 2. c4")
  const recentMovesSummary = useMemo(() => {
    if (activePathSan.length === 0) {
      const rootPlacement = (treeNodes[ROOT_ID]?.fen || START_FEN).split(' ')[0];
      const startPlacement = START_FEN.split(' ')[0];
      return rootPlacement === startPlacement ? 'Starting Position' : 'Custom Position';
    }
    const tail = activePathSan.slice(-4);
    const startPly = activePathSan.length - tail.length;
    let s = `Ply ${activePly} · `;
    tail.forEach((san, i) => {
      const ply = startPly + i;
      if (ply % 2 === 0) s += `${Math.floor(ply / 2) + 1}. ${san} `;
      else if (i === 0) s += `${Math.floor(ply / 2) + 1}... ${san} `;
      else s += `${san} `;
    });
    return s.trim();
  }, [activePathSan, activePly, treeNodes]);

  // Build side-by-side multi-engine view data (single source of truth for both RightInspector & board arrows)
  const multiEngineSlots = useMemo(() => {
    return runningProfileIds.map((id, idx) => {
      const prof = engineProfiles.find((p) => p.id === id);
      const st = slotStates[id] || {};
      const rawLines = id === activeProfileId ? engineLines : st.lines || [];
      const lead = rawLines[0];
      const lines = rawLines.map((line) => ({
        ...line,
        quality: classifyMoveQuality(line, lead),
      }));
      return {
        id,
        name: prof?.name || 'UCI Engine',
        archetype: st.archetype || prof?.archetype || 'cpu_nnue',
        color: MULTI_ENGINE_COLORS[idx] || '#0A84FF',
        ready: id === activeProfileId ? engineReady : Boolean(st.ready),
        paused: Boolean(pausedSlots[id]),
        error: id === activeProfileId ? engineError : st.error || '',
        presetSummary: id === activeProfileId ? presetSummary : st.presetSummary || '',
        appliedOptions: id === activeProfileId ? appliedOptions : st.appliedOptions || {},
        lines,
      };
    });
  }, [
    runningProfileIds,
    engineProfiles,
    slotStates,
    activeProfileId,
    engineLines,
    engineReady,
    pausedSlots,
    engineError,
    presetSummary,
    appliedOptions,
  ]);

  multiEngineSlotsRef.current = multiEngineSlots;

  // ── Voice-to-Move Execution Engine & Service Wiring ───────────────────────
  const handleUndoVoice = useCallback(() => {
    const snap = voiceUndoStackRef.current.pop();
    if (!snap) return;
    setIsAutoPlaying(false);
    setAnalysisWs(snap.analysisWs);
    setGameWs(snap.gameWs);
    setShowThreat(snap.showThreat);
    flashVoiceTargetSquare(null);
    setVoiceState((prev) => ({
      ...prev,
      lastSummary: 'Reverted',
      canUndo: voiceUndoStackRef.current.length > 0,
      error: '',
      unmatched: false,
    }));
    if (voiceStateRef.current.mode === 'idle') {
      flashVoiceBanner(2600);
    }
  }, [flashVoiceTargetSquare, flashVoiceBanner]);

  const handleCancelVoice = useCallback(() => {
    pttHeldRef.current = false;
    pttWasContinuousRef.current = false;
    voiceServiceRef.current?.stopListening({ keepMicWarm: false });
    if (voiceBannerTimerRef.current) {
      clearTimeout(voiceBannerTimerRef.current);
      voiceBannerTimerRef.current = null;
    }
    setVoiceState((prev) => ({
      ...prev,
      mode: 'idle',
      isSpeaking: false,
      audioLevel: 0,
      transcribing: false,
      waitingForEngine: false,
      capsuleBanner: false,
      error: '',
    }));
  }, []);

  const executeVoicePlan = useCallback(
    async (plan) => {
      if (!plan || plan.ignored) return;

      if (!plan.actions || plan.actions.length === 0) {
        setVoiceState((prev) => ({
          ...prev,
          lastTranscript: plan.raw,
          lastSummary: '',
          unmatched: true,
          error: '',
        }));
        if (voiceStateRef.current.mode === 'idle') flashVoiceBanner(3400);
        return;
      }

      // Handle pure stop_listening or undo_voice without pushing onto undo stack
      if (plan.actions.length === 1 && plan.actions[0].type === 'stop_listening') {
        handleCancelVoice();
        return;
      }
      if (plan.actions.length === 1 && plan.actions[0].type === 'undo_voice') {
        if (voiceUndoStackRef.current.length > 0) {
          handleUndoVoice();
        } else {
          stepNavigate(-1);
          setVoiceState((prev) => ({
            ...prev,
            lastTranscript: plan.raw,
            lastSummary: 'Back 1',
            unmatched: false,
            error: '',
          }));
          if (voiceStateRef.current.mode === 'idle') flashVoiceBanner(2800);
        }
        return;
      }

      // Snapshot current workspace state so multi-step commands can be reverted in one click / "undo that"
      const isMutating = plan.actions.some(
        (a) => !['copy_fen', 'copy_pgn', 'stop_listening', 'undo_voice'].includes(a.type)
      );
      if (isMutating) {
        voiceUndoStackRef.current.push({
          mode: modeRef.current,
          analysisWs: analysisWsRef.current,
          gameWs: gameWsRef.current,
          showThreat: showThreatRef.current,
        });
        if (voiceUndoStackRef.current.length > 10) {
          voiceUndoStackRef.current.shift();
        }
      }

      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const summaryParts = [];
      let lastSquare = null;
      let lastError = '';

      const resolveEngineLinesForFen = (fen, engineQuery) => {
        const slots = multiEngineSlotsRef.current || [];
        if (engineQuery) {
          const q = engineQuery.toLowerCase();
          const matched = slots.find((s) => s.name?.toLowerCase().includes(q));
          if (matched && positionRef.current === fen && matched.lines?.length > 0) {
            return matched.lines;
          }
        }
        if (positionRef.current === fen) {
          if (slots[0]?.lines?.length > 0) return slots[0].lines;
          if (engineLinesRef.current?.length > 0) return engineLinesRef.current;
        }
        const cached = evalCacheRef.current.get(fen);
        if (cached?.lines?.length > 0) return cached.lines;
        return [];
      };

      const waitForEngineLine = async (fen, lineIndex, engineQuery) => {
        const existing = resolveEngineLinesForFen(fen, engineQuery);
        if (existing[lineIndex]?.uciMoves?.length > 0) return existing[lineIndex];

        // If user asked for Line #4 or #5 while Multi-PV is lower, auto-expand Multi-PV
        if (lineIndex + 1 > multiPv && lineIndex + 1 <= 5) {
          setMultiPv(lineIndex + 1);
        }

        const hasLiveEngine = runningProfileIdsRef.current.some(
          (id) => !pausedSlotsRef.current[id] && loadedSlotPathsRef.current.has(id)
        );
        if (!hasLiveEngine) return null;

        setVoiceState((prev) => ({
          ...prev,
          waitingForEngine: true,
          statusText: `Waiting for Line #${lineIndex + 1}…`,
        }));

        const deadline = performance.now() + 3400;
        while (performance.now() < deadline) {
          await sleep(85);
          const lines = resolveEngineLinesForFen(fen, engineQuery);
          if (lines[lineIndex]?.uciMoves?.length > 0) {
            setVoiceState((prev) => ({ ...prev, waitingForEngine: false, statusText: '' }));
            return lines[lineIndex];
          }
        }
        setVoiceState((prev) => ({ ...prev, waitingForEngine: false, statusText: '' }));
        return null;
      };

      const syncAnalysisCursor = (nextNodeId) => {
        const node = treeNodesRef.current[nextNodeId];
        if (!node) return;
        activeNodeIdRef.current = nextNodeId;
        positionRef.current = node.fen;
        if (modeRef.current === 'analysis') {
          analysisWsRef.current = {
            ...analysisWsRef.current,
            activeNodeId: nextNodeId,
            position: node.fen,
          };
        }
        setActiveNodeId(nextNodeId);
      };

      for (const act of plan.actions) {
        if (act.type === 'stop_listening') {
          handleCancelVoice();
          return;
        }

        if (act.type === 'undo_voice') {
          handleUndoVoice();
          continue;
        }

        if (act.type === 'goto_move') {
          if (modeRef.current !== 'analysis') {
            lastError = 'Move jumping is available in Analysis mode';
            continue;
          }
          setIsAutoPlaying(false);
          let nodeId = act.resolvedNodeId;
          if (!nodeId || !treeNodesRef.current[nodeId]) {
            const res = resolveMoveNumberNodes(
              treeNodesRef.current,
              activeNodeIdRef.current,
              ROOT_ID,
              act.moveNumber,
              act.side,
              act.before
            );
            nodeId = res.primaryId;
          }
          if (nodeId && treeNodesRef.current[nodeId]) {
            syncAnalysisCursor(nodeId);
            if (moveSoundsRef.current) playChessSound('move');
            summaryParts.push(act.label);
            await sleep(35);
          } else {
            lastError = `Move ${act.moveNumber} not found in this game`;
          }
          continue;
        }

        if (act.type === 'step_nav') {
          if (modeRef.current !== 'analysis') {
            if (act.delta < 0) {
              handleTakeback();
              summaryParts.push('Takeback');
            }
            continue;
          }
          setIsAutoPlaying(false);
          const steps = Math.abs(act.delta);
          const dir = act.delta < 0 ? -1 : 1;
          let curr = activeNodeIdRef.current;
          for (let s = 0; s < steps; s++) {
            const nextId =
              dir < 0
                ? treeNodesRef.current[curr]?.parentId
                : treeNodesRef.current[curr]?.childrenIds?.[0];
            if (!nextId) break;
            curr = nextId;
          }
          if (curr !== activeNodeIdRef.current && treeNodesRef.current[curr]) {
            syncAnalysisCursor(curr);
            if (moveSoundsRef.current) playChessSound('move');
            summaryParts.push(act.label);
            await sleep(35);
          }
          continue;
        }

        if (act.type === 'goto_start') {
          if (modeRef.current === 'analysis') {
            syncAnalysisCursor(ROOT_ID);
            goFirst();
            summaryParts.push('Start');
            await sleep(35);
          }
          continue;
        }

        if (act.type === 'goto_end') {
          if (modeRef.current === 'analysis') {
            let curr = activeNodeIdRef.current;
            while (treeNodesRef.current[curr]?.childrenIds?.length > 0) {
              curr = treeNodesRef.current[curr].childrenIds[0];
            }
            syncAnalysisCursor(curr);
            goLast();
            summaryParts.push('End');
            await sleep(35);
          }
          continue;
        }

        if (act.type === 'goto_mainline') {
          if (modeRef.current === 'analysis') {
            const mainSet = new Set();
            let m = ROOT_ID;
            while (m && treeNodesRef.current[m] && !mainSet.has(m)) {
              mainSet.add(m);
              m = treeNodesRef.current[m].childrenIds?.[0] || null;
            }
            let curr = activeNodeIdRef.current;
            while (curr && !mainSet.has(curr) && treeNodesRef.current[curr]?.parentId) {
              curr = treeNodesRef.current[curr].parentId;
            }
            if (curr && treeNodesRef.current[curr]) {
              syncAnalysisCursor(curr);
              summaryParts.push('Main line');
              await sleep(35);
            }
          }
          continue;
        }

        if (act.type === 'switch_variation') {
          if (modeRef.current === 'analysis') {
            const node = treeNodesRef.current[activeNodeIdRef.current];
            const parent = node?.parentId ? treeNodesRef.current[node.parentId] : null;
            if (parent && parent.childrenIds.length > 1) {
              const curIdx = parent.childrenIds.indexOf(node.id);
              const nextIdx =
                (curIdx + (act.direction > 0 ? 1 : -1) + parent.childrenIds.length) %
                parent.childrenIds.length;
              const nextId = parent.childrenIds[nextIdx];
              syncAnalysisCursor(nextId);
              summaryParts.push(treeNodesRef.current[nextId].san || act.label);
              await sleep(35);
            }
          }
          continue;
        }

        if (act.type === 'promote_variation') {
          if (modeRef.current === 'analysis') {
            handlePromoteVariation(activeNodeIdRef.current);
            summaryParts.push('Promoted');
          }
          continue;
        }

        if (act.type === 'delete_variation') {
          if (modeRef.current === 'analysis') {
            handleDeleteVariation(activeNodeIdRef.current);
            summaryParts.push('Deleted variation');
          }
          continue;
        }

        if (act.type === 'play_moves') {
          setIsAutoPlaying(false);
          const playedSans = [];
          const movesList = act.moves || [];
          for (let mi = 0; mi < movesList.length; mi++) {
            const mv = movesList[mi];
            if (modeRef.current === 'game') {
              // In Game mode, only allow the player's own move when it's their turn
              const turn = (positionRef.current.split(' ')[1] || 'w');
              const myTurn = gameWsRef.current.playerSide === 'white' ? 'w' : 'b';
              if (turn !== myTurn || gameWsRef.current.resultText) break;
              const ok = handleBoardMove({ from: mv.from, to: mv.to, promotion: mv.promotion });
              if (!ok) break;
              playedSans.push(mv.san);
              lastSquare = mv.to;
              break;
            } else {
              const ok = playMoveOnTree(
                { from: mv.from, to: mv.to, promotion: mv.promotion },
                'analysis'
              );
              if (!ok) break;
              playedSans.push(mv.san);
              lastSquare = mv.to;
              flashVoiceTargetSquare(mv.to);
              if (mi + 1 < movesList.length) {
                await sleep(70);
              }
            }
          }
          if (playedSans.length > 0) {
            summaryParts.push(playedSans.join(' '));
          }
          continue;
        }

        if (act.type === 'play_line') {
          if (modeRef.current !== 'analysis') {
            lastError = 'Engine lines are available in Analysis mode';
            continue;
          }
          setIsAutoPlaying(false);
          const targetFen = positionRef.current;
          const line = await waitForEngineLine(targetFen, act.lineIndex, act.engineQuery);
          if (!line || !line.uciMoves?.length) {
            lastError = `Line #${act.lineIndex + 1} unavailable (load an engine or wait for analysis)`;
            continue;
          }
          const plies = Math.min(act.plies || 1, line.uciMoves.length);
          const playedSans = [];
          for (let k = 0; k < plies; k++) {
            const uci = line.uciMoves[k];
            if (!uci || uci.length < 4) break;
            const ok = playMoveOnTree(
              { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined },
              'analysis'
            );
            if (!ok) break;
            playedSans.push(line.moves?.[k] || uci);
            lastSquare = uci.slice(2, 4);
            flashVoiceTargetSquare(lastSquare);
            if (k + 1 < plies) {
              await sleep(70);
            }
          }
          if (playedSans.length > 0) {
            summaryParts.push(`Line #${act.lineIndex + 1} (${playedSans.join(' ')})`);
          }
          continue;
        }

        if (act.type === 'flip_board') {
          if (act.orientation === 'white') setBoardFlipped(false);
          else if (act.orientation === 'black') setBoardFlipped(true);
          else setBoardFlipped((f) => !f);
          summaryParts.push(act.label);
          continue;
        }

        if (act.type === 'toggle_threat') {
          if (modeRef.current === 'analysis') {
            setShowThreat((t) => (act.value === 'toggle' ? !t : Boolean(act.value)));
            summaryParts.push(act.label);
          }
          continue;
        }

        if (act.type === 'toggle_engine') {
          setIsEnginePaused((p) =>
            act.value === 'pause' ? true : act.value === 'resume' ? false : !p
          );
          summaryParts.push(act.label);
          continue;
        }

        if (act.type === 'toggle_autoplay') {
          if (modeRef.current === 'analysis') {
            if (act.value === 'stop') setIsAutoPlaying(false);
            else if (act.value === 'start' && !isAutoPlayingRef.current) toggleAutoPlay();
            else toggleAutoPlay();
            summaryParts.push(act.label);
          }
          continue;
        }

        if (act.type === 'copy_fen') {
          handleCopyFen();
          summaryParts.push('Copied FEN');
          continue;
        }

        if (act.type === 'copy_pgn') {
          handleCopyPgn();
          summaryParts.push('Copied PGN');
          continue;
        }

        if (act.type === 'clear_drawings') {
          setClearDrawingsTick((t) => t + 1);
          summaryParts.push('Cleared drawings');
          continue;
        }

        if (act.type === 'new_analysis') {
          handleNewAnalysis();
          summaryParts.push('New analysis');
          continue;
        }

        if (act.type === 'play_from_here') {
          if (!getTerminalEval(positionRef.current)) {
            setIsAutoPlaying(false);
            setNewGameStartFen(positionRef.current);
            setNewGameOpen(true);
            summaryParts.push('Play from here');
          }
          continue;
        }

        if (act.type === 'takeback') {
          if (modeRef.current === 'game') {
            handleTakeback();
            summaryParts.push('Takeback');
          } else {
            let curr = activeNodeIdRef.current;
            for (let s = 0; s < (act.count || 1); s++) {
              const pid = treeNodesRef.current[curr]?.parentId;
              if (!pid) break;
              curr = pid;
            }
            if (curr !== activeNodeIdRef.current) {
              activeNodeIdRef.current = curr;
              positionRef.current = treeNodesRef.current[curr].fen;
              setActiveNodeId(curr);
              summaryParts.push(act.label);
            }
          }
        }
      }

      if (lastSquare) {
        flashVoiceTargetSquare(lastSquare);
      }

      setVoiceState((prev) => ({
        ...prev,
        lastTranscript: plan.raw,
        lastSummary: summaryParts.join(' · ') || plan.summary,
        unmatched: summaryParts.length === 0 && !lastError,
        error: lastError,
        canUndo: voiceUndoStackRef.current.length > 0,
      }));

      if (voiceStateRef.current.mode === 'idle') {
        flashVoiceBanner(4500);
      }
    },
    [
      multiPv,
      handleCancelVoice,
      handleUndoVoice,
      stepNavigate,
      setActiveNodeId,
      goFirst,
      goLast,
      handlePromoteVariation,
      handleDeleteVariation,
      handleBoardMove,
      playMoveOnTree,
      flashVoiceTargetSquare,
      flashVoiceBanner,
      setBoardFlipped,
      setIsEnginePaused,
      toggleAutoPlay,
      handleCopyFen,
      handleCopyPgn,
      handleNewAnalysis,
      handleTakeback,
    ]
  );

  // Initialize singleton VoiceEngineService cleanly once
  const executeVoicePlanRef = useRef(executeVoicePlan);
  executeVoicePlanRef.current = executeVoicePlan;

  useEffect(() => {
    const svc = new VoiceEngineService({
      getDynamicPrompt: () => {
        const lines = multiEngineSlotsRef.current?.[0]?.lines || engineLinesRef.current || [];
        return buildDynamicWhisperPrompt(positionRef.current, lines);
      },
      getLegalMoveHotwords: () => buildLegalMoveHotwords(positionRef.current),
      onModelStatus: (msg) => {
        setVoiceState((prev) => ({
          ...prev,
          loading: msg.status === 'loading',
          statusText: msg.message || prev.statusText,
          error: '',
        }));
      },
      onModelProgress: (msg) => {
        setVoiceState((prev) => ({
          ...prev,
          loading: true,
          loadProgress: typeof msg.progress === 'number' ? msg.progress : prev.loadProgress,
          statusText:
            msg.message ||
            (msg.totalMb > 0
              ? `Downloading model (${msg.loadedMb}/${msg.totalMb} MB)…`
              : `Downloading model…`),
        }));
      },
      onModelReady: (msg) => {
        setVoiceState((prev) => ({
          ...prev,
          loading: false,
          loadProgress: 100,
          ready: true,
          readyLabel: msg.label || prev.readyLabel,
          device: msg.device || prev.device,
          statusText: '',
          error: '',
        }));
      },
      onModeChange: ({ mode: nextMode }) => {
        setVoiceState((prev) => ({
          ...prev,
          mode: nextMode,
          ...(nextMode !== 'idle' ? { error: '' } : {}),
        }));
      },
      onSpeechStart: () => {
        setVoiceState((prev) => ({
          ...prev,
          isSpeaking: true,
          error: '',
          unmatched: false,
        }));
      },
      onAudioLevel: ({ level, isSpeaking }) => {
        setVoiceState((prev) => {
          if (
            Math.abs((prev.audioLevel || 0) - level) < 0.03 &&
            prev.isSpeaking === isSpeaking
          ) {
            return prev;
          }
          return { ...prev, audioLevel: level, isSpeaking };
        });
      },
      onTranscribing: ({ active }) => {
        setVoiceState((prev) => ({ ...prev, transcribing: active }));
      },
      onTranscript: async ({ text, latencyMs }) => {
        if (typeof latencyMs === 'number') {
          setVoiceState((prev) => ({ ...prev, lastLatencyMs: latencyMs }));
        }
        const plan = parseVoiceCommandStream(text, {
          fen: positionRef.current,
          treeNodes: treeNodesRef.current,
          activeNodeId: activeNodeIdRef.current,
          rootId: ROOT_ID,
          mode: modeRef.current,
          engineLines: multiEngineSlotsRef.current?.[0]?.lines || engineLinesRef.current || [],
          engineNames: (multiEngineSlotsRef.current || []).map((s) => s.name),
          getCachedLinesForFen: (fen) => evalCacheRef.current.get(fen)?.lines || null,
        });
        await executeVoicePlanRef.current?.(plan);
      },
      onError: (message) => {
        setVoiceState((prev) => ({
          ...prev,
          loading: false,
          transcribing: false,
          waitingForEngine: false,
          error: message,
        }));
        if (voiceStateRef.current.mode === 'idle') {
          flashVoiceBanner(5000);
        }
      },
    });
    svc.configure(voiceSettingsRef.current);
    voiceServiceRef.current = svc;

    return () => {
      if (voiceTargetTimerRef.current) clearTimeout(voiceTargetTimerRef.current);
      if (voiceBannerTimerRef.current) clearTimeout(voiceBannerTimerRef.current);
      svc.dispose().catch(() => {});
      voiceServiceRef.current = null;
    };
  }, [flashVoiceBanner]);

  const handleToggleVoice = useCallback(async () => {
    const svc = voiceServiceRef.current;
    if (!svc) return;
    if (voiceStateRef.current.mode === 'continuous' || voiceStateRef.current.mode === 'ptt') {
      svc.stopListening({ keepMicWarm: false });
      setVoiceState((prev) => ({
        ...prev,
        mode: 'idle',
        isSpeaking: false,
        audioLevel: 0,
        capsuleBanner: false,
      }));
      return;
    }
    try {
      setVoiceState((prev) => ({
        ...prev,
        error: '',
        unmatched: false,
        lastTranscript: '',
        lastSummary: '',
      }));
      svc.configure(voiceSettingsRef.current);
      await svc.startContinuous();
    } catch (err) {
      setVoiceState((prev) => ({
        ...prev,
        loading: false,
        mode: 'idle',
        error: err?.message || 'Unable to start Voice-to-Move',
      }));
      flashVoiceBanner(5500);
    }
  }, [flashVoiceBanner]);

  const handleBeginPushToTalk = useCallback(async () => {
    if (pttHeldRef.current) return;
    const svc = voiceServiceRef.current;
    if (!svc) return;
    pttHeldRef.current = true;
    pttWasContinuousRef.current = voiceStateRef.current.mode === 'continuous';
    try {
      svc.configure(voiceSettingsRef.current);
      await svc.beginPushToTalk();
      if (!pttHeldRef.current) {
        // User released V before model/mic finished warming up
        svc.endPushToTalk(pttWasContinuousRef.current);
      }
    } catch (err) {
      pttHeldRef.current = false;
      setVoiceState((prev) => ({
        ...prev,
        loading: false,
        mode: 'idle',
        error: err?.message || 'Unable to start Push-to-Talk',
      }));
      flashVoiceBanner(5000);
    }
  }, [flashVoiceBanner]);

  const handleEndPushToTalk = useCallback(() => {
    if (!pttHeldRef.current) return;
    pttHeldRef.current = false;
    voiceServiceRef.current?.endPushToTalk(pttWasContinuousRef.current);
    if (!pttWasContinuousRef.current) {
      flashVoiceBanner(4500);
    }
  }, [flashVoiceBanner]);

  const handlePreloadVoiceModel = useCallback(async () => {
    const svc = voiceServiceRef.current;
    if (!svc) return;
    try {
      svc.configure(voiceSettingsRef.current);
      await svc.ensureModelReady();
    } catch (err) {
      setVoiceState((prev) => ({
        ...prev,
        loading: false,
        error: err?.message || 'Failed to load Whisper model',
      }));
    }
  }, []);

  voiceHandlersRef.current = {
    cancelVoice: handleCancelVoice,
    beginPushToTalk: handleBeginPushToTalk,
    endPushToTalk: handleEndPushToTalk,
  };

  // Derive board arrows directly from multiEngineSlots so every arrow matches its exact engine line color 1-to-1
  const boardArrows = useMemo(() => {
    if (mode !== 'analysis') return [];
    const activeSlots = multiEngineSlots.filter((s) => !s.paused && s.lines.length > 0);
    let next = [];

    if (activeSlots.length === 1) {
      const maxArrows = Math.min(multiPv, ARROW_RANK_STYLES.length);
      next = activeSlots[0].lines
        .filter((l) => l.uciMoves?.[0]?.length >= 4)
        .slice(0, maxArrows)
        .map((l, idx) => {
          const m = l.uciMoves[0];
          const rs = ARROW_RANK_STYLES[idx] || ARROW_RANK_STYLES[ARROW_RANK_STYLES.length - 1];
          return {
            startSquare: m.slice(0, 2),
            endSquare: m.slice(2, 4),
            promotion: m.length >= 5 ? m[4] : undefined,
            color: l.quality.color,
            opacity: rs.opacity,
            weightScale: rs.weightScale,
          };
        });
    } else if (activeSlots.length >= 2) {
      const targetArrows = Math.min(Math.max(multiPv, 4), ARROW_RANK_STYLES.length);
      const seenMoves = new Set();

      for (const slot of activeSlots) {
        for (const line of slot.lines.slice(0, multiPv)) {
          if (next.length >= targetArrows) break;
          const m = line.uciMoves?.[0];
          if (!m || m.length < 4 || seenMoves.has(m)) continue;
          seenMoves.add(m);
          const rs = ARROW_RANK_STYLES[next.length] || ARROW_RANK_STYLES[ARROW_RANK_STYLES.length - 1];
          next.push({
            startSquare: m.slice(0, 2),
            endSquare: m.slice(2, 4),
            promotion: m.length >= 5 ? m[4] : undefined,
            color: line.quality.color,
            opacity: rs.opacity,
            weightScale: rs.weightScale,
          });
        }
        if (next.length >= targetArrows) break;
      }
    }

    // Append dashed crimson Opponent Threat Arrow when Threat mode (T) is active
    if (showThreat && threatTick >= 0) {
      const threat = threatCacheRef.current.get(position);
      if (threat?.startSquare && threat?.endSquare) {
        next.push({
          startSquare: threat.startSquare,
          endSquare: threat.endSquare,
          color: '#FF453A',
          opacity: 0.78,
          weightScale: 0.94,
          isThreat: true,
        });
      }
    }

    return next;
  }, [mode, multiEngineSlots, multiPv, showThreat, position, threatTick]);

  return (
    <div className="aris-app-shell">
      <div className="aris-workspace-columns">
        <LeftSidebar
          open={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((o) => !o)}
          engineProfiles={engineProfiles}
          activeProfileId={activeProfileId}
          runningProfileIds={runningProfileIds}
          pausedSlots={pausedSlots}
          maxParallelEngines={MAX_PARALLEL_ENGINES}
          onSelectEngineProfile={handleSelectEngineProfile}
          onToggleParallelEngine={handleToggleParallelEngine}
          onTogglePauseSlot={handleTogglePauseSlot}
          onEditEngineProfile={(prof) => {
            setEditingEngineProfile(prof);
            setAddEngineOpen(true);
          }}
          onRemoveEngineProfile={handleRemoveEngineProfile}
          onOpenAddEngine={() => {
            setEditingEngineProfile(null);
            setAddEngineOpen(true);
          }}
          onOpenNewGame={() => {
            setNewGameStartFen(null);
            setNewGameOpen(true);
          }}
          onNewAnalysis={handleNewAnalysis}
          recentGames={recentGames}
          activeGameId={activeGameId || (mode === 'analysis' ? analysisWs.reviewSourceId : '')}
          onSelectRecentGame={handleSelectRecentGame}
          onRenameRecentGame={handleRenameRecentGame}
          onDeleteRecentGame={handleDeleteRecentGame}
          onOpenBoardEditor={() => setBoardEditorOpen(true)}
          onOpenImport={() => setImportOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        {/* Column 2: Center Main Canvas */}
        <main className="aris-center-canvas">
          {!sidebarOpen && (
            <button
              type="button"
              className="aris-icon-square aris-sidebar-float-toggle"
              onClick={() => setSidebarOpen(true)}
              aria-label="Show navigation sidebar"
              title="Show Sidebar"
            >
              <Icon name="dock_to_left" size={18} />
            </button>
          )}
          <div className={`aris-board-assembly ${boardSizeClass}`}>
            {mateBanner && (
              <div className="aris-mate-banner-row" role="status" aria-live="polite">
                <span className={`aris-mate-pill ${mateBanner.tone}`}>{mateBanner.text}</span>
              </div>
            )}

            {/* Top Player Strip */}
            <div className="aris-player-strip">
              <div className="aris-player-left">
                {mode === 'game' ? (
                  <>
                    {topColor !== playerSide && (
                      <Icon name="memory" size={15} className="aris-icon-muted" />
                    )}
                    <span className="aris-player-name">
                      {topColor === 'black' ? 'Black' : 'White'} ·{' '}
                      {topColor === playerSide ? 'You' : engineName}
                    </span>
                    {topColor !== playerSide && (
                      <span className="aris-mono-muted">
                        {activeEngineStrengthSupport?.supported ? gameStrengthElo : 'Max'}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <span className={`aris-player-label ${topIsActive ? 'is-turn' : ''}`}>
                      {topColor === 'black' ? 'Black' : 'White'}
                    </span>
                    {engineReady && (
                      <span className="aris-mono-muted">· {engineName}</span>
                    )}
                  </>
                )}
              </div>

              {mode === 'game' ? (
                <div className={`aris-clock-pill ${topIsActive && !gameResultText ? 'active' : ''}`}>
                  {timeControl.baseSec > 0
                    ? formatClock(topColor === 'white' ? whiteClock : blackClock)
                    : '∞'}
                </div>
              ) : (
                <span className="aris-mono-muted">{material.label}</span>
              )}
            </div>

            {/* Eval Bar (Analysis only) + 8x8 Canvas Board */}
            <div className="aris-board-row">
              {mode === 'analysis' && (
                <EvalBar
                  evalText={evalText}
                  whiteWinPercent={whiteWinPercent}
                  boardFlipped={boardFlipped}
                />
              )}

              <ChessCanvas
                fen={position}
                previewState={previewState}
                lastMove={activeLastMove}
                boardFlipped={boardFlipped}
                boardColors={boardColors}
                showCoordinates={showCoordinates}
                smoothAnimations={smoothAnimations}
                arrows={boardArrows}
                interactive={mode === 'analysis' || (!engineMoving && !gameResultText)}
                allowedColor={mode === 'game' ? (playerSide === 'white' ? 'w' : 'b') : null}
                voiceTargetSquare={voiceTargetSquare}
                clearDrawingsTick={clearDrawingsTick}
                onMove={handleBoardMove}
                onWheelNavigate={mode === 'analysis' ? stepNavigate : null}
              />
            </div>

            {/* Bottom Player Strip */}
            <div className="aris-player-strip">
              <div className="aris-player-left">
                <span
                  className={
                    mode === 'game'
                      ? 'aris-player-name'
                      : `aris-player-label ${bottomIsActive ? 'is-turn' : ''}`
                  }
                >
                  {bottomColor === 'white' ? 'White' : 'Black'}
                  {mode === 'game'
                    ? bottomColor === playerSide
                      ? ' · You'
                      : ` · ${engineName}`
                    : ''}
                </span>
              </div>

              {mode === 'game' ? (
                <div className={`aris-clock-pill ${bottomIsActive && !gameResultText ? 'active' : ''}`}>
                  {timeControl.baseSec > 0
                    ? formatClock(bottomColor === 'white' ? whiteClock : blackClock)
                    : '∞'}
                </div>
              ) : (
                <span className="aris-mono-muted">{recentMovesSummary}</span>
              )}
            </div>

            {/* Lower Controls: Floating Playback / Game Pill + Eval Graph Strip */}
            <div className="aris-lower-controls">
              <ControlCapsule
                mode={mode}
                isAutoPlaying={isAutoPlaying}
                onFirst={goFirst}
                onPrev={() => stepNavigate(-1)}
                onToggleAutoPlay={toggleAutoPlay}
                onToggleEnginePause={() => setIsEnginePaused((p) => !p)}
                onNext={() => stepNavigate(1)}
                onLast={goLast}
                boardFlipped={boardFlipped}
                onFlipBoard={() => setBoardFlipped((f) => !f)}
                showThreat={showThreat}
                onToggleThreat={() => setShowThreat((t) => !t)}
                canPlayFromHere={!getTerminalEval(position)}
                onPlayFromHere={() => {
                  if (getTerminalEval(position)) return;
                  setIsAutoPlaying(false);
                  setNewGameStartFen(position);
                  setNewGameOpen(true);
                }}
                onTakeback={handleTakeback}
                onOfferDraw={() => {
                  pendingEngineMoveSearchIdRef.current = 0;
                  setEngineMoving(false);
                  stopAnalysis().catch(() => {});
                  setGameResultText('Draw agreed');
                }}
                onResign={() => {
                  pendingEngineMoveSearchIdRef.current = 0;
                  setEngineMoving(false);
                  stopAnalysis().catch(() => {});
                  setGameResultText(
                    playerSide === 'white' ? 'Black wins · Resignation' : 'White wins · Resignation'
                  );
                }}
                gameOver={Boolean(gameResultText)}
                voiceState={voiceState}
                onToggleVoice={handleToggleVoice}
                onCancelVoice={handleCancelVoice}
                onUndoVoice={handleUndoVoice}
              />

              {mode === 'analysis' && (
                <EvalGraphStrip
                  points={evalGraphPoints}
                  activeNodeId={activeNodeId}
                  evalText={evalText}
                  whiteWinPercent={whiteWinPercent}
                  scanProgress={graphScanProgress}
                  onSelectNode={setActiveNodeId}
                />
              )}
            </div>
          </div>
        </main>

        {/* Column 3: Right Inspector */}
        <RightInspector
          mode={mode}
          engineLoaded={engineReady}
          engineError={engineError}
          isEnginePaused={isEnginePaused}
          multiPv={multiPv}
          onChangeMultiPv={setMultiPv}
          engineLines={multiEngineSlots[0]?.lines || engineLines}
          multiEngineSlots={multiEngineSlots}
          onTogglePauseSlot={handleTogglePauseSlot}
          onDetachEngineSlot={handleToggleParallelEngine}
          currentFen={position}
          onHoverPvMove={handleHoverPvMove}
          onLeavePv={handleLeavePv}
          onPlayPvMoves={handlePlayPvMoves}
          onOpenAddEngine={() => setAddEngineOpen(true)}
          gameTimeLabel={`${timeControl.label} · ${
            timeControl.baseSec === 0 ? 'Casual' : timeControl.baseSec <= 300 ? 'Blitz' : 'Rapid'
          }`}
          gameStatusText={gameResultText || (engineMoving ? 'Engine thinking…' : '')}
          gameFinished={Boolean(gameResultText)}
          onSaveAndAnalyzeGame={handleSaveAndAnalyzeGame}
          treeNodes={treeNodes}
          mainlineMoves={mainlineMoves}
          activeNodeId={activeNodeId}
          activePly={activePly}
          opening={opening}
          onSelectMoveNode={mode === 'analysis' ? setActiveNodeId : () => {}}
          onPromoteVariation={handlePromoteVariation}
          onDeleteVariation={handleDeleteVariation}
          onCopyFen={handleCopyFen}
          onCopyPgn={handleCopyPgn}
        />
      </div>

      {/* macOS Modal Sheets */}
      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        boardTheme={boardTheme}
        setBoardTheme={setBoardTheme}
        showCoordinates={showCoordinates}
        setShowCoordinates={setShowCoordinates}
        oledDimming={oledDimming}
        setOledDimming={setOledDimming}
        smoothAnimations={smoothAnimations}
        setSmoothAnimations={setSmoothAnimations}
        moveSounds={moveSounds}
        setMoveSounds={setMoveSounds}
        replaySpeedMs={replaySpeedMs}
        setReplaySpeedMs={setReplaySpeedMs}
        dbFilePath={dbFilePath}
        onOpenDbPath={handleOpenDbPath}
        onCreateDbPath={handleCreateDbPath}
        hardwareProfile={hardwareProfile}
        unrestrictedHardware={unrestrictedHardware}
        safeLimits={safeLimits}
        onToggleUnrestrictedHardware={handleToggleUnrestrictedHardware}
        engineProfiles={engineProfiles}
        activeProfileId={activeProfileId}
        activeEngineStrengthSupport={activeEngineStrengthSupport}
        onSelectEngineProfile={handleSelectEngineProfile}
        onRenameEngineProfile={handleRenameEngineProfile}
        onDuplicateEngineProfile={handleDuplicateEngineProfile}
        onRemoveEngineProfile={handleRemoveEngineProfile}
        onOpenAddEngine={() => {
          setSettingsOpen(false);
          setEditingEngineProfile(null);
          setAddEngineOpen(true);
        }}
        presetMode={presetMode}
        presetSummary={presetSummary}
        onApplyPreset={handleApplyPreset}
        multiPv={multiPv}
        setMultiPv={setMultiPv}
        infiniteMode={infiniteMode}
        setInfiniteMode={setInfiniteMode}
        searchDepth={searchDepth}
        setSearchDepth={setSearchDepth}
        uciOptions={uciOptions}
        appliedOptions={appliedOptions}
        onApplyUciOption={handleApplyUciOption}
        onTriggerUciButton={handleTriggerUciButton}
        voiceSettings={voiceSettings}
        setVoiceSettings={setVoiceSettings}
        voiceRuntimeStatus={voiceState}
        onPreloadVoiceModel={handlePreloadVoiceModel}
      />

      <AddEngineModal
        key={editingEngineProfile?.id || (addEngineOpen ? 'new-open' : 'new-closed')}
        isOpen={addEngineOpen}
        onClose={() => {
          setAddEngineOpen(false);
          setEditingEngineProfile(null);
        }}
        hardwareProfile={hardwareProfile}
        safeLimits={safeLimits}
        engineProfiles={engineProfiles}
        editingProfile={editingEngineProfile}
        onAddEngine={handleAddEngine}
        onSaveProfile={handleSaveEngineProfile}
      />

      <ImportModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        boardColors={boardColors}
        onImportParsed={loadImportedGame}
      />

      <NewGameModal
        key={newGameOpen ? (newGameStartFen || 'standard') : 'closed'}
        isOpen={newGameOpen}
        onClose={() => {
          setNewGameOpen(false);
          setNewGameStartFen(null);
        }}
        engineProfiles={engineProfiles}
        activeProfileId={activeProfileId}
        activeEngineStrengthSupport={activeEngineStrengthSupport}
        initialFen={newGameStartFen}
        boardColors={boardColors}
        onStartNewGame={handleStartNewGame}
      />

      <BoardEditorModal
        key={boardEditorOpen ? position : 'closed'}
        isOpen={boardEditorOpen}
        initialFen={position}
        boardColors={boardColors}
        onClose={() => setBoardEditorOpen(false)}
        onApplyPosition={loadImportedGame}
        onPlayFromPosition={(fen) => {
          setIsAutoPlaying(false);
          setNewGameStartFen(fen);
          setNewGameOpen(true);
        }}
      />
    </div>
  );
}
