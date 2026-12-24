import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  buildDynamicWhisperPrompt,
  isWhisperHallucination,
  parseVoiceCommandStream,
} from '../src/utils/voiceCommandEngine.js';

function buildTreeFromSanList(sanList, startFen) {
  const c = startFen ? new Chess(startFen) : new Chess();
  const tree = {
    root: {
      id: 'root',
      fen: c.fen(),
      san: 'Start',
      uci: null,
      parentId: null,
      childrenIds: [],
      depth: 0,
    },
  };
  let parentId = 'root';
  for (let i = 0; i < sanList.length; i++) {
    const m = c.move(sanList[i]);
    if (!m) throw new Error(`Illegal test move ${sanList[i]} at ply ${i}`);
    const id = `n_${i + 1}`;
    tree[id] = {
      id,
      fen: c.fen(),
      san: m.san,
      uci: `${m.from}${m.to}${m.promotion || ''}`,
      parentId,
      childrenIds: [],
      depth: i + 1,
    };
    tree[parentId].childrenIds.push(id);
    parentId = id;
  }
  return { treeNodes: tree, activeNodeId: parentId, fen: c.fen() };
}

// Standard 12-move Ruy Lopez game for navigation + move-number jump tests
const RUY_LOPEZ_24_PLIES = [
  'e4', 'e5',       // 1
  'Nf3', 'Nc6',     // 2
  'Bb5', 'a6',      // 3
  'Ba4', 'Nf6',     // 4
  'O-O', 'Be7',     // 5
  'Re1', 'b5',      // 6
  'Bb3', 'd6',      // 7
  'c3', 'O-O',      // 8
  'h3', 'Na5',      // 9
  'Bc2', 'c5',      // 10 (White=n_19 Bc2, Black=n_20 c5)
  'd4', 'Qc7',      // 11 (White=n_21 d4,  Black=n_22 Qc7)
  'Nbd2', 'cxd4',   // 12 (White=n_23 Nbd2, Black=n_24 cxd4)
];

const ruyCtx = buildTreeFromSanList(RUY_LOPEZ_24_PLIES);
const startCtx = buildTreeFromSanList([]);

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

console.log('Running Aris Voice Command Compiler Test Suite...\n');

// 1. Hallucinations
test('Filters Whisper silence hallucinations', () => {
  assert.equal(isWhisperHallucination('Thank you.'), true);
  assert.equal(isWhisperHallucination('Thanks for watching!'), true);
  assert.equal(isWhisperHallucination('[BLANK_AUDIO]'), true);
  assert.equal(isWhisperHallucination('you you you'), true);
  assert.equal(isWhisperHallucination('e4'), false);
  assert.equal(isWhisperHallucination('play the 3rd line'), false);
});

// 2. User explicit examples
test('Exact user request: "play the 3rd line"', () => {
  const res = parseVoiceCommandStream('play the 3rd line', ruyCtx);
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0].type, 'play_line');
  assert.equal(res.actions[0].lineIndex, 2);
  assert.equal(res.actions[0].plies, 1);
});

test('Exact user request: "go back to move number 10"', () => {
  const res = parseVoiceCommandStream('go back to move number 10', ruyCtx);
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0].type, 'goto_move');
  assert.equal(res.actions[0].moveNumber, 10);
  assert.equal(res.actions[0].resolvedNodeId, 'n_19'); // 10. Bc2
});

test('Compound user request: "go back to move number 10 and play the 3rd line"', () => {
  const res = parseVoiceCommandStream('go back to move number 10 and play the 3rd line', ruyCtx);
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].type, 'goto_move');
  assert.equal(res.actions[0].moveNumber, 10);
  assert.equal(res.actions[1].type, 'play_line');
  assert.equal(res.actions[1].lineIndex, 2);
});

test('Compound without connector: "go back to move 10 play third line 4 moves deep"', () => {
  const res = parseVoiceCommandStream('go back to move 10 play third line 4 moves deep', ruyCtx);
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].type, 'goto_move');
  assert.equal(res.actions[0].moveNumber, 10);
  assert.equal(res.actions[1].type, 'play_line');
  assert.equal(res.actions[1].lineIndex, 2);
  assert.equal(res.actions[1].plies, 4);
});

test('First K moves of line N: "play the first 5 moves of the second line"', () => {
  const res = parseVoiceCommandStream('play the first 5 moves of the second line', ruyCtx);
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0].type, 'play_line');
  assert.equal(res.actions[0].lineIndex, 1);
  assert.equal(res.actions[0].plies, 5);
});

test('Engine-specific line: "play Stockfish\'s second line"', () => {
  const res = parseVoiceCommandStream("play Stockfish's second line", {
    ...ruyCtx,
    engineNames: ['Stockfish 17', 'Lc0'],
  });
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0].type, 'play_line');
  assert.equal(res.actions[0].lineIndex, 1);
  assert.equal(res.actions[0].engineQuery, 'Stockfish 17');
});

// 3. Long complex move streams
test('7-move spoken Ruy Lopez stream in one breath', () => {
  const res = parseVoiceCommandStream(
    'play e4 e5 knight f3 knight c6 bishop b5 a6 bishop a4',
    startCtx
  );
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0].type, 'play_moves');
  assert.deepEqual(
    res.actions[0].moves.map((m) => m.san),
    ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4']
  );
  assert.equal(res.targetSquare, 'a4');
});

test('Noisy Whisper homophone move stream: "before e5 knife 3 night see six bishop be five"', () => {
  const res = parseVoiceCommandStream(
    'before e5 knife 3 night see six bishop be five',
    startCtx
  );
  assert.equal(res.actions.length, 1);
  assert.deepEqual(
    res.actions[0].moves.map((m) => m.san),
    ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']
  );
});

test('Noisy Whisper pawn capture: "details c4" -> dxc4', () => {
  const qgd = buildTreeFromSanList(['Nf3', 'd5', 'c4']);
  const res = parseVoiceCommandStream('details c4', qgd);
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0].moves[0].san, 'dxc4');
});

test('Spoken pawn capture: "d takes c4" -> dxc4', () => {
  const qgd = buildTreeFromSanList(['Nf3', 'd5', 'c4']);
  const res = parseVoiceCommandStream('d takes c4', qgd);
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0].moves[0].san, 'dxc4');
});

// 4. Stateful navigation + move execution on the jumped-to position!
test('Smart move-10 jump + White alternative move (auto-resolves BEFORE 10.Bc2!)', () => {
  // At move 10: 10. Bc2 c5. If user says "go back to move 10 and play d4",
  // d4 is legal BEFORE 10.Bc2 (White to move at move 10) AND after 10...c5!
  // Let's test a move ONLY legal for White before 10.Bc2: "bishop a4" (Ba4 is legal from b3 before Bc2!)
  const res = parseVoiceCommandStream('go back to move 10 and play bishop a4', ruyCtx);
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].type, 'goto_move');
  assert.equal(res.actions[0].resolvedNodeId, 'n_18'); // Before 10. Bc2 (after 9...Na5)
  assert.equal(res.actions[1].type, 'play_moves');
  assert.equal(res.actions[1].moves[0].san, 'Ba4');
});

test('Jump to Black move 10 specifically: "jump to black\'s move 10 and play d4"', () => {
  const res = parseVoiceCommandStream("jump to black's move 10 and play d4", ruyCtx);
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].type, 'goto_move');
  assert.equal(res.actions[0].side, 'b');
  assert.equal(res.actions[0].resolvedNodeId, 'n_20'); // 10... c5
  assert.equal(res.actions[1].moves[0].san, 'd4');
});

test('Go back 3 moves and play a new 2-move sequence', () => {
  // End of RUY_LOPEZ is n_24 (12...cxd4). Back 3 plies -> n_21 (11. d4), Black to move!
  const res = parseVoiceCommandStream('go back 3 moves and play knight c6 then bishop e3', ruyCtx);
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].type, 'step_nav');
  assert.equal(res.actions[0].delta, -3);
  assert.deepEqual(
    res.actions[1].moves.map((m) => m.san),
    ['Nc6', 'Be3']
  );
});

test('Self-correction trimming: "play e4 actually wait no go back to move 5 and flip the board"', () => {
  const res = parseVoiceCommandStream(
    'play e4 actually wait go back to move 5 and flip the board',
    ruyCtx
  );
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].type, 'goto_move');
  assert.equal(res.actions[0].moveNumber, 5);
  assert.equal(res.actions[1].type, 'flip_board');
});

test('Castling variants (short, long, kingside, queenside, bare "castle")', () => {
  const ksCtx = buildTreeFromSanList(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6']);
  assert.equal(parseVoiceCommandStream('castle kingside', ksCtx).actions[0].moves[0].san, 'O-O');
  assert.equal(parseVoiceCommandStream('castle short', ksCtx).actions[0].moves[0].san, 'O-O');
  assert.equal(parseVoiceCommandStream('castle', ksCtx).actions[0].moves[0].san, 'O-O');

  const qsFen = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1';
  const qsCtx = buildTreeFromSanList([], qsFen);
  assert.equal(parseVoiceCommandStream('castle queenside', qsCtx).actions[0].moves[0].san, 'O-O-O');
  assert.equal(parseVoiceCommandStream('long castle', qsCtx).actions[0].moves[0].san, 'O-O-O');
  assert.equal(parseVoiceCommandStream('o-o-o', qsCtx).actions[0].moves[0].san, 'O-O-O');
});

test('Disambiguated piece moves: "rook a to d1", "rook h to d1", and "knight g to f3"', () => {
  const rookFen = '4k3/8/8/8/8/8/6K1/R6R w - - 0 1';
  const rookCtx = buildTreeFromSanList([], rookFen);
  assert.equal(parseVoiceCommandStream('rook a to d1', rookCtx).actions[0].moves[0].san, 'Rad1');
  assert.equal(parseVoiceCommandStream('rook h to d1', rookCtx).actions[0].moves[0].san, 'Rhd1');

  const knightFen = '4k3/8/8/8/8/8/3N4/6NK w - - 0 1';
  const knightCtx = buildTreeFromSanList([], knightFen);
  assert.equal(parseVoiceCommandStream('knight g to f3', knightCtx).actions[0].moves[0].san, 'Ngf3');
  assert.equal(parseVoiceCommandStream('knight d to f3', knightCtx).actions[0].moves[0].san, 'Ndf3');
});

test('Full moves back, undo that, and stop listening', () => {
  const r1 = parseVoiceCommandStream('go back 2 full moves', ruyCtx);
  assert.equal(r1.actions[0].type, 'step_nav');
  assert.equal(r1.actions[0].delta, -4);

  const r2 = parseVoiceCommandStream('undo that', ruyCtx);
  assert.equal(r2.actions[0].type, 'undo_voice');

  const r3 = parseVoiceCommandStream('stop listening', ruyCtx);
  assert.equal(r3.actions[0].type, 'stop_listening');
});

test('Underpromotion & promotion: "e8 promotes to knight" & "e takes f8 equals queen"', () => {
  const promoFen = '5r1k/4P3/8/8/8/8/8/4K3 w - - 0 1';
  const promoCtx = buildTreeFromSanList([], promoFen);
  assert.equal(
    parseVoiceCommandStream('e8 promotes to knight', promoCtx).actions[0].moves[0].san,
    'e8=N'
  );
  assert.equal(
    parseVoiceCommandStream('e takes f8 promotes to queen', promoCtx).actions[0].moves[0].san,
    'exf8=Q+'
  );
});

test('Recapture and descriptive captures ("recapture", "take the pawn")', () => {
  // ruyCtx last move is 12...cxd4 so White's cxd4 is the unique recapture on d4
  const res = parseVoiceCommandStream('recapture', ruyCtx);
  assert.equal(res.actions[0].moves[0].san, 'cxd4');
});

test('En passant', () => {
  const epCtx = buildTreeFromSanList(['e4', 'a6', 'e5', 'd5']);
  const res = parseVoiceCommandStream('en passant', epCtx);
  assert.equal(res.actions[0].moves[0].san, 'exd6');
});

test('Coordinate move: "g1 to f3" and "e2 e4"', () => {
  const res = parseVoiceCommandStream('e2 to e4 then e7 e5 then g1 to f3', startCtx);
  assert.deepEqual(
    res.actions[0].moves.map((m) => m.san),
    ['e4', 'e5', 'Nf3']
  );
});

test('Multi-command utility chain: "show threat, pause engine, and copy fen"', () => {
  const res = parseVoiceCommandStream('show the opponent threat, pause the engine, and copy fen', ruyCtx);
  assert.deepEqual(
    res.actions.map((a) => a.type),
    ['toggle_threat', 'toggle_engine', 'copy_fen']
  );
  assert.equal(res.actions[0].value, true);
  assert.equal(res.actions[1].value, 'pause');
});

test('Start/end/mainline/variation commands', () => {
  assert.equal(parseVoiceCommandStream('go to the beginning', ruyCtx).actions[0].type, 'goto_start');
  assert.equal(parseVoiceCommandStream('go to the end', ruyCtx).actions[0].type, 'goto_end');
  assert.equal(parseVoiceCommandStream('return to the main line', ruyCtx).actions[0].type, 'goto_mainline');
  assert.equal(parseVoiceCommandStream('promote this variation', ruyCtx).actions[0].type, 'promote_variation');
  assert.equal(parseVoiceCommandStream('delete this variation', ruyCtx).actions[0].type, 'delete_variation');
  assert.equal(parseVoiceCommandStream('next variation', ruyCtx).actions[0].type, 'switch_variation');
});

test('Spoken English multi-word move numbers ("move number twenty four", "twelfth move")', () => {
  const res1 = parseVoiceCommandStream('go back to move number eleven', ruyCtx);
  assert.equal(res1.actions[0].type, 'goto_move');
  assert.equal(res1.actions[0].moveNumber, 11);
  assert.equal(res1.actions[0].resolvedNodeId, 'n_21');

  const res2 = parseVoiceCommandStream('go back to the twelfth move', ruyCtx);
  assert.equal(res2.actions[0].type, 'goto_move');
  assert.equal(res2.actions[0].moveNumber, 12);
});

test('Natural conversational filler wrapper', () => {
  const res = parseVoiceCommandStream(
    'uh let us see what happens if we go back to move ten and play the best move',
    ruyCtx
  );
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].type, 'goto_move');
  assert.equal(res.actions[0].moveNumber, 10);
  assert.equal(res.actions[1].type, 'play_line');
  assert.equal(res.actions[1].lineIndex, 0);
});

test('Chained: go to start -> Sicilian Najdorf 6 plies -> show threat', () => {
  const res = parseVoiceCommandStream(
    'go to the start and play e4 c5 knight f3 d6 d4 c takes d4 knight takes d4 and show threat',
    ruyCtx
  );
  assert.equal(res.actions.length, 3);
  assert.equal(res.actions[0].type, 'goto_start');
  assert.equal(res.actions[1].type, 'play_moves');
  assert.deepEqual(
    res.actions[1].moves.map((m) => m.san),
    ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4']
  );
  assert.equal(res.actions[2].type, 'toggle_threat');
});

test('Dynamic Whisper prompt includes current legal moves & engine candidates', () => {
  const prompt = buildDynamicWhisperPrompt(ruyCtx.fen, [
    { uciMoves: ['c3d4'] },
    { uciMoves: ['d2b3'] },
  ]);
  assert.ok(prompt.includes('c takes d4'), 'Should hint top engine capture c takes d4');
  assert.ok(prompt.includes('play the 3rd line'), 'Should include command vocabulary');
  assert.ok(prompt.length < 700, 'Prompt should stay compact for Whisper decoder');
});

test('Sideline & uncommon pawn moves with Parakeet phonetic variants (a3, a4, b4, f3, f4, g4, h3, h4)', () => {
  assert.equal(parseVoiceCommandStream('age 4', startCtx).actions[0].moves[0].san, 'h4');
  assert.equal(parseVoiceCommandStream('edge three', startCtx).actions[0].moves[0].san, 'h3');
  assert.equal(parseVoiceCommandStream('afar', startCtx).actions[0].moves[0].san, 'a4');
  assert.equal(parseVoiceCommandStream('p4', startCtx).actions[0].moves[0].san, 'b4');
  assert.equal(parseVoiceCommandStream('v4', startCtx).actions[0].moves[0].san, 'b4');
  assert.equal(parseVoiceCommandStream('s3', startCtx).actions[0].moves[0].san, 'f3');
  assert.equal(parseVoiceCommandStream('effort', startCtx).actions[0].moves[0].san, 'f4');
  assert.equal(parseVoiceCommandStream('j4', startCtx).actions[0].moves[0].san, 'g4');
  assert.equal(parseVoiceCommandStream('be four', startCtx).actions[0].moves[0].san, 'b4');
  assert.equal(parseVoiceCommandStream('a tree', startCtx).actions[0].moves[0].san, 'a3');
});

test('Sideline piece moves & mangled piece words (Na3, Nh3, Ke2, Rg1, Qh5, Bb5)', () => {
  assert.equal(parseVoiceCommandStream('not a3', startCtx).actions[0].moves[0].san, 'Na3');
  assert.equal(parseVoiceCommandStream('knite h3', startCtx).actions[0].moves[0].san, 'Nh3');

  const bongcloudCtx = buildTreeFromSanList(['e4', 'e5']);
  assert.equal(parseVoiceCommandStream('can e2', bongcloudCtx).actions[0].moves[0].san, 'Ke2');
  assert.equal(parseVoiceCommandStream('queen high five', bongcloudCtx).actions[0].moves[0].san, 'Qh5');

  const kingOnlyCtx = buildTreeFromSanList([], '4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  assert.equal(parseVoiceCommandStream('keen e2', kingOnlyCtx).actions[0].moves[0].san, 'Ke2');
  assert.equal(parseVoiceCommandStream('e2', kingOnlyCtx).actions[0].moves[0].san, 'Ke2'); // Unambiguous destination rescue!

  const rookCtx = buildTreeFromSanList(['g4', 'e5', 'Nf3', 'd5']);
  assert.equal(parseVoiceCommandStream('look g1', rookCtx).actions[0].moves[0].san, 'Rg1');
  const rookOnlyCtx = buildTreeFromSanList([], '4k3/8/8/8/8/8/8/4K2R w - - 0 1');
  assert.equal(parseVoiceCommandStream('g1', rookOnlyCtx).actions[0].moves[0].san, 'Rg1'); // Unambiguous destination rescue!

  const ruy2 = buildTreeFromSanList(['e4', 'e5', 'Nf3', 'Nc6']);
  assert.equal(parseVoiceCommandStream('push up b5', ruy2).actions[0].moves[0].san, 'Bb5');
  assert.equal(parseVoiceCommandStream('bishup a6', buildTreeFromSanList(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])).actions[0]?.moves?.[0]?.san ?? null, null);
  assert.equal(parseVoiceCommandStream('bishup a4', buildTreeFromSanList(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'])).actions[0].moves[0].san, 'Ba4');
});

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
