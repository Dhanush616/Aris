import { Chess } from 'chess.js';

// Comprehensive offline ECO opening repertoire (A00–E99, 220+ canonical lines)
// Indexed lazily by normalized FEN key for instant transposition-aware recognition
// and offline opening-tree continuations.
export const ECO_LINES = [
  // ── A00–A09: Uncommon & Réti Openings ─────────────────────────────────────
  { eco: 'A00', name: 'Polish Opening', moves: 'b4' },
  { eco: 'A00', name: 'Grob Opening', moves: 'g4' },
  { eco: 'A00', name: 'Hungarian Opening', moves: 'g3' },
  { eco: 'A00', name: 'Van Geet Opening', moves: 'Nc3' },
  { eco: 'A00', name: 'Mieses Opening', moves: 'd3' },
  { eco: 'A00', name: 'Sokolsky · Outflank', moves: 'b4 e5 Bb2' },
  { eco: 'A01', name: 'Nimzo-Larsen Attack', moves: 'b3' },
  { eco: 'A01', name: 'Nimzo-Larsen · Modern', moves: 'b3 e5 Bb2 Nc6' },
  { eco: 'A01', name: 'Nimzo-Larsen · Classical', moves: 'b3 d5 Bb2' },
  { eco: 'A02', name: "Bird's Opening", moves: 'f4' },
  { eco: 'A02', name: "Bird's · From's Gambit", moves: 'f4 e5 fxe5 d6' },
  { eco: 'A03', name: "Bird's · Dutch Variation", moves: 'f4 d5 Nf3 Nf6 e3' },
  { eco: 'A04', name: 'Réti Opening', moves: 'Nf3' },
  { eco: 'A04', name: 'Réti · Sicilian Invitation', moves: 'Nf3 c5' },
  { eco: 'A04', name: 'Réti · Dutch Invitation', moves: 'Nf3 f5' },
  { eco: 'A05', name: 'Réti · King’s Indian Setup', moves: 'Nf3 Nf6' },
  { eco: 'A06', name: 'Réti · Classical', moves: 'Nf3 d5' },
  { eco: 'A07', name: "King's Indian Attack", moves: 'Nf3 d5 g3' },
  { eco: 'A07', name: "King's Indian Attack · Yugoslav", moves: 'Nf3 d5 g3 c6 Bg2 Bg4' },
  { eco: 'A08', name: "King's Indian Attack · French", moves: 'Nf3 d5 g3 c5 Bg2 Nc6 O-O' },
  { eco: 'A09', name: 'Réti Gambit', moves: 'Nf3 d5 c4' },
  { eco: 'A09', name: 'Réti · Advance', moves: 'Nf3 d5 c4 d4' },
  { eco: 'A09', name: 'Réti · Accepted', moves: 'Nf3 d5 c4 dxc4' },

  // ── A10–A39: English Opening ──────────────────────────────────────────────
  { eco: 'A10', name: 'English Opening', moves: 'c4' },
  { eco: 'A10', name: 'English · Anglo-Dutch', moves: 'c4 f5' },
  { eco: 'A11', name: 'English · Caro-Kann Defensive', moves: 'c4 c6' },
  { eco: 'A13', name: 'English · Agincourt Defense', moves: 'c4 e6' },
  { eco: 'A14', name: 'English · Neo-Catalan', moves: 'c4 e6 Nf3 d5 g3 Nf6 Bg2 Be7 O-O' },
  { eco: 'A15', name: 'English · Anglo-Indian', moves: 'c4 Nf6' },
  { eco: 'A16', name: 'English · Anglo-Grünfeld', moves: 'c4 Nf6 Nc3 d5' },
  { eco: 'A17', name: 'English · Hedgehog', moves: 'c4 Nf6 Nc3 e6 Nf3 b6' },
  { eco: 'A20', name: 'English · Reversed Sicilian', moves: 'c4 e5' },
  { eco: 'A21', name: 'English · Reversed Sicilian', moves: 'c4 e5 Nc3' },
  { eco: 'A22', name: 'English · Bremen System', moves: 'c4 e5 Nc3 Nf6 g3' },
  { eco: 'A25', name: 'English · Closed Sicilian Reversed', moves: 'c4 e5 Nc3 Nc6 g3 g6 Bg2 Bg7' },
  { eco: 'A28', name: 'English · Four Knights', moves: 'c4 e5 Nc3 Nf6 Nf3 Nc6' },
  { eco: 'A29', name: 'English · Four Knights Fianchetto', moves: 'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5' },
  { eco: 'A30', name: 'English · Symmetrical', moves: 'c4 c5' },
  { eco: 'A31', name: 'English · Symmetrical Anti-Benoni', moves: 'c4 c5 Nf3 Nf6 d4 cxd4 Nxd4' },
  { eco: 'A34', name: 'English · Symmetrical Three Knights', moves: 'c4 c5 Nc3 Nf6 Nf3' },
  { eco: 'A36', name: 'English · Ultra-Symmetrical', moves: 'c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7' },
  { eco: 'A37', name: 'English · Botvinnik System', moves: 'c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 e4' },

  // ── A40–A99: Queen's Pawn, Benoni, Benko & Dutch ──────────────────────────
  { eco: 'A40', name: "Queen's Pawn Game", moves: 'd4' },
  { eco: 'A40', name: 'Englund Gambit', moves: 'd4 e5 dxe5' },
  { eco: 'A40', name: 'Modern Defense · 1.d4', moves: 'd4 g6' },
  { eco: 'A41', name: 'Old Indian / Modern', moves: 'd4 d6' },
  { eco: 'A43', name: 'Old Benoni', moves: 'd4 c5' },
  { eco: 'A45', name: 'Trompowsky Attack', moves: 'd4 Nf6 Bg5' },
  { eco: 'A45', name: 'Trompowsky · 2...Ne4', moves: 'd4 Nf6 Bg5 Ne4' },
  { eco: 'A45', name: 'Trompowsky · 2...e6', moves: 'd4 Nf6 Bg5 e6' },
  { eco: 'A45', name: 'Jobava London System', moves: 'd4 d5 Nc3 Nf6 Bf4' },
  { eco: 'A45', name: 'Jobava London · 1...Nf6', moves: 'd4 Nf6 Nc3 d5 Bf4' },
  { eco: 'A46', name: 'Torre Attack', moves: 'd4 Nf6 Nf3 e6 Bg5' },
  { eco: 'A48', name: 'London System · East Indian', moves: 'd4 Nf6 Nf3 g6 Bf4' },
  { eco: 'A50', name: 'Indian Defense', moves: 'd4 Nf6 c4' },
  { eco: 'A51', name: 'Budapest Gambit', moves: 'd4 Nf6 c4 e5' },
  { eco: 'A52', name: 'Budapest Gambit Accepted', moves: 'd4 Nf6 c4 e5 dxe5 Ng4' },
  { eco: 'A53', name: 'Old Indian Defense', moves: 'd4 Nf6 c4 d6 Nc3' },
  { eco: 'A56', name: 'Benoni Defense', moves: 'd4 Nf6 c4 c5 d5' },
  { eco: 'A57', name: 'Benko Gambit', moves: 'd4 Nf6 c4 c5 d5 b5' },
  { eco: 'A58', name: 'Benko Gambit Accepted', moves: 'd4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6' },
  { eco: 'A60', name: 'Modern Benoni', moves: 'd4 Nf6 c4 c5 d5 e6' },
  { eco: 'A65', name: 'Modern Benoni · Main Line', moves: 'd4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6' },
  { eco: 'A70', name: 'Modern Benoni · Classical', moves: 'd4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6 Nf3 Bg7' },
  { eco: 'A80', name: 'Dutch Defense', moves: 'd4 f5' },
  { eco: 'A81', name: 'Dutch · Fianchetto', moves: 'd4 f5 g3 Nf6 Bg2' },
  { eco: 'A83', name: 'Dutch · Staunton Gambit', moves: 'd4 f5 e4 fxe4 Nc3' },
  { eco: 'A85', name: 'Dutch · Classical', moves: 'd4 f5 c4 Nf6 Nc3 e6' },
  { eco: 'A87', name: 'Dutch · Leningrad', moves: 'd4 f5 c4 Nf6 g3 g6 Bg2 Bg7 Nf3 O-O' },
  { eco: 'A90', name: 'Dutch · Stonewall', moves: 'd4 f5 c4 Nf6 g3 e6 Bg2 d5 Nf3 c6' },

  // ── B00–B19: Semi-Open Games (Scandinavian, Alekhine, Pirc, Caro-Kann) ────
  { eco: 'B00', name: "King's Pawn Game", moves: 'e4' },
  { eco: 'B00', name: "Owen's Defense", moves: 'e4 b6' },
  { eco: 'B00', name: 'Nimzowitsch Defense', moves: 'e4 Nc6' },
  { eco: 'B01', name: 'Scandinavian Defense', moves: 'e4 d5' },
  { eco: 'B01', name: 'Scandinavian · Modern', moves: 'e4 d5 exd5 Nf6' },
  { eco: 'B01', name: 'Scandinavian · Mieses-Kotrc', moves: 'e4 d5 exd5 Qxd5 Nc3 Qa5' },
  { eco: 'B01', name: 'Scandinavian · Gubinsky-Melts', moves: 'e4 d5 exd5 Qxd5 Nc3 Qd6' },
  { eco: 'B01', name: 'Scandinavian · Qa5 Main', moves: 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3' },
  { eco: 'B02', name: "Alekhine's Defense", moves: 'e4 Nf6' },
  { eco: 'B03', name: "Alekhine's · Four Pawns Attack", moves: 'e4 Nf6 e5 Nd5 d4 d6 c4 Nb6 f4' },
  { eco: 'B04', name: "Alekhine's · Modern Variation", moves: 'e4 Nf6 e5 Nd5 d4 d6 Nf3' },
  { eco: 'B06', name: 'Modern Defense', moves: 'e4 g6' },
  { eco: 'B06', name: 'Modern · Robatsch', moves: 'e4 g6 d4 Bg7 Nc3 d6' },
  { eco: 'B07', name: 'Pirc Defense', moves: 'e4 d6 d4 Nf6 Nc3' },
  { eco: 'B08', name: 'Pirc · Classical System', moves: 'e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2' },
  { eco: 'B09', name: 'Pirc · Austrian Attack', moves: 'e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3' },
  { eco: 'B10', name: 'Caro-Kann Defense', moves: 'e4 c6' },
  { eco: 'B10', name: 'Caro-Kann · Two Knights', moves: 'e4 c6 Nc3 d5 Nf3' },
  { eco: 'B12', name: 'Caro-Kann · Advance', moves: 'e4 c6 d4 d5 e5' },
  { eco: 'B12', name: 'Caro-Kann · Advance Short', moves: 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2' },
  { eco: 'B12', name: 'Caro-Kann · Advance Tal', moves: 'e4 c6 d4 d5 e5 Bf5 h4' },
  { eco: 'B12', name: 'Caro-Kann · Fantasy', moves: 'e4 c6 d4 d5 f3' },
  { eco: 'B13', name: 'Caro-Kann · Exchange', moves: 'e4 c6 d4 d5 exd5 cxd5' },
  { eco: 'B14', name: 'Caro-Kann · Panov-Botvinnik', moves: 'e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3' },
  { eco: 'B15', name: 'Caro-Kann · Tartakower', moves: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Nxf6+ exf6' },
  { eco: 'B17', name: 'Caro-Kann · Karpov', moves: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nd7' },
  { eco: 'B18', name: 'Caro-Kann · Classical', moves: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5' },
  { eco: 'B19', name: 'Caro-Kann · Classical Main', moves: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7' },

  // ── B20–B99: Sicilian Defense ─────────────────────────────────────────────
  { eco: 'B20', name: 'Sicilian Defense', moves: 'e4 c5' },
  { eco: 'B21', name: 'Sicilian · Smith-Morra Gambit', moves: 'e4 c5 d4 cxd4 c3' },
  { eco: 'B22', name: 'Sicilian · Alapin', moves: 'e4 c5 c3' },
  { eco: 'B22', name: 'Sicilian · Alapin 2...Nf6', moves: 'e4 c5 c3 Nf6 e5 Nd5' },
  { eco: 'B22', name: 'Sicilian · Alapin 2...d5', moves: 'e4 c5 c3 d5 exd5 Qxd5 d4' },
  { eco: 'B23', name: 'Sicilian · Closed', moves: 'e4 c5 Nc3 Nc6' },
  { eco: 'B23', name: 'Sicilian · Grand Prix Attack', moves: 'e4 c5 Nc3 Nc6 f4' },
  { eco: 'B27', name: 'Sicilian · 2.Nf3', moves: 'e4 c5 Nf3' },
  { eco: 'B27', name: 'Sicilian · Hyperaccelerated Dragon', moves: 'e4 c5 Nf3 g6' },
  { eco: 'B30', name: 'Sicilian · 2...Nc6', moves: 'e4 c5 Nf3 Nc6' },
  { eco: 'B30', name: 'Sicilian · Rossolimo', moves: 'e4 c5 Nf3 Nc6 Bb5' },
  { eco: 'B32', name: 'Open Sicilian', moves: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4' },
  { eco: 'B33', name: 'Sicilian · Sveshnikov', moves: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5' },
  { eco: 'B33', name: 'Sicilian · Sveshnikov Main', moves: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5' },
  { eco: 'B35', name: 'Sicilian · Accelerated Dragon', moves: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 Nc3 Bg7' },
  { eco: 'B36', name: 'Sicilian · Maróczy Bind', moves: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 c4' },
  { eco: 'B40', name: 'Sicilian · 2...e6', moves: 'e4 c5 Nf3 e6' },
  { eco: 'B42', name: 'Sicilian · Kan', moves: 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6' },
  { eco: 'B46', name: 'Sicilian · Taimanov', moves: 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6' },
  { eco: 'B48', name: 'Sicilian · Taimanov Bastrikov', moves: 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7' },
  { eco: 'B50', name: 'Sicilian · 2...d6', moves: 'e4 c5 Nf3 d6' },
  { eco: 'B52', name: 'Sicilian · Moscow', moves: 'e4 c5 Nf3 d6 Bb5+' },
  { eco: 'B54', name: 'Sicilian · Open 2...d6', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4' },
  { eco: 'B56', name: 'Sicilian · Classical', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6' },
  { eco: 'B60', name: 'Sicilian · Richter-Rauzer', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bg5' },
  { eco: 'B70', name: 'Sicilian · Dragon', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6' },
  { eco: 'B76', name: 'Sicilian · Dragon Yugoslav Attack', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6' },
  { eco: 'B80', name: 'Sicilian · Scheveningen', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6' },
  { eco: 'B81', name: 'Sicilian · Keres Attack', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 g4' },
  { eco: 'B90', name: 'Sicilian · Najdorf', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6' },
  { eco: 'B90', name: 'Sicilian · Najdorf English Attack', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5' },
  { eco: 'B92', name: 'Sicilian · Najdorf Opocensky', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5' },
  { eco: 'B96', name: 'Sicilian · Najdorf 6.Bg5', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6' },
  { eco: 'B97', name: 'Sicilian · Najdorf Poisoned Pawn', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Qb6' },

  // ── C00–C19: French Defense ───────────────────────────────────────────────
  { eco: 'C00', name: 'French Defense', moves: 'e4 e6' },
  { eco: 'C00', name: "French · King's Indian Attack", moves: 'e4 e6 d3 d5 Nd2' },
  { eco: 'C01', name: 'French · Exchange', moves: 'e4 e6 d4 d5 exd5 exd5' },
  { eco: 'C02', name: 'French · Advance', moves: 'e4 e6 d4 d5 e5' },
  { eco: 'C02', name: 'French · Advance Paulsen', moves: 'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3' },
  { eco: 'C03', name: 'French · Tarrasch', moves: 'e4 e6 d4 d5 Nd2' },
  { eco: 'C05', name: 'French · Tarrasch Closed', moves: 'e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7' },
  { eco: 'C07', name: 'French · Tarrasch Open', moves: 'e4 e6 d4 d5 Nd2 c5 exd5 Qxd5' },
  { eco: 'C10', name: 'French · Rubinstein', moves: 'e4 e6 d4 d5 Nc3 dxe4 Nxe4' },
  { eco: 'C11', name: 'French · Classical', moves: 'e4 e6 d4 d5 Nc3 Nf6' },
  { eco: 'C11', name: 'French · Steinitz', moves: 'e4 e6 d4 d5 Nc3 Nf6 e5 Nfd7 f4 c5 Nf3 Nc6' },
  { eco: 'C13', name: 'French · Burn / Classical 4.Bg5', moves: 'e4 e6 d4 d5 Nc3 Nf6 Bg5' },
  { eco: 'C15', name: 'French · Winawer', moves: 'e4 e6 d4 d5 Nc3 Bb4' },
  { eco: 'C18', name: 'French · Winawer Poisoned Pawn', moves: 'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4' },

  // ── C20–C59: Open Games (Vienna, King's Gambit, Petrov, Scotch, Italian) ──
  { eco: 'C20', name: "King's Pawn Game", moves: 'e4 e5' },
  { eco: 'C21', name: 'Center Game', moves: 'e4 e5 d4 exd4' },
  { eco: 'C21', name: 'Danish Gambit', moves: 'e4 e5 d4 exd4 c3' },
  { eco: 'C23', name: "Bishop's Opening", moves: 'e4 e5 Bc4' },
  { eco: 'C25', name: 'Vienna Game', moves: 'e4 e5 Nc3' },
  { eco: 'C26', name: 'Vienna · Falkbeer', moves: 'e4 e5 Nc3 Nf6' },
  { eco: 'C27', name: 'Vienna · Frankenstein-Dracula', moves: 'e4 e5 Nc3 Nf6 Bc4 Nxe4' },
  { eco: 'C29', name: 'Vienna Gambit', moves: 'e4 e5 Nc3 Nf6 f4' },
  { eco: 'C30', name: "King's Gambit", moves: 'e4 e5 f4' },
  { eco: 'C30', name: "King's Gambit Declined", moves: 'e4 e5 f4 Bc5' },
  { eco: 'C31', name: 'Falkbeer Countergambit', moves: 'e4 e5 f4 d5' },
  { eco: 'C33', name: "King's Gambit Accepted", moves: 'e4 e5 f4 exf4' },
  { eco: 'C36', name: "King's Knight Gambit", moves: 'e4 e5 f4 exf4 Nf3 d5' },
  { eco: 'C40', name: 'Latvian Gambit', moves: 'e4 e5 Nf3 f5' },
  { eco: 'C40', name: 'Elephant Gambit', moves: 'e4 e5 Nf3 d5' },
  { eco: 'C41', name: 'Philidor Defense', moves: 'e4 e5 Nf3 d6' },
  { eco: 'C41', name: 'Philidor · Hanham', moves: 'e4 e5 Nf3 d6 d4 Nd7' },
  { eco: 'C42', name: "Petrov's Defense", moves: 'e4 e5 Nf3 Nf6' },
  { eco: 'C42', name: "Petrov's · Classical", moves: 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5' },
  { eco: 'C42', name: 'Stafford Gambit', moves: 'e4 e5 Nf3 Nf6 Nxe5 Nc6' },
  { eco: 'C43', name: "Petrov's · Modern Attack", moves: 'e4 e5 Nf3 Nf6 d4' },
  { eco: 'C44', name: 'Scotch Game', moves: 'e4 e5 Nf3 Nc6 d4' },
  { eco: 'C44', name: 'Ponziani Opening', moves: 'e4 e5 Nf3 Nc6 c3' },
  { eco: 'C44', name: 'Scotch Gambit', moves: 'e4 e5 Nf3 Nc6 d4 exd4 Bc4' },
  { eco: 'C45', name: 'Scotch · Classical', moves: 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5' },
  { eco: 'C45', name: 'Scotch · Schmidt', moves: 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6' },
  { eco: 'C45', name: 'Scotch · Mieses', moves: 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7' },
  { eco: 'C47', name: 'Four Knights Game', moves: 'e4 e5 Nf3 Nc6 Nc3 Nf6' },
  { eco: 'C47', name: 'Four Knights · Scotch', moves: 'e4 e5 Nf3 Nc6 Nc3 Nf6 d4' },
  { eco: 'C48', name: 'Four Knights · Spanish', moves: 'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5' },
  { eco: 'C50', name: 'Italian Game', moves: 'e4 e5 Nf3 Nc6 Bc4' },
  { eco: 'C50', name: 'Giuoco Piano', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5' },
  { eco: 'C50', name: 'Giuoco Pianissimo', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 c3' },
  { eco: 'C51', name: 'Evans Gambit', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4' },
  { eco: 'C52', name: 'Evans Gambit Accepted', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5' },
  { eco: 'C53', name: 'Italian · Classical Main', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+' },
  { eco: 'C54', name: 'Italian · Giuoco Piano Modern', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3' },
  { eco: 'C55', name: 'Two Knights Defense', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6' },
  { eco: 'C57', name: 'Two Knights · Fried Liver / Ng5', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5' },
  { eco: 'C57', name: 'Two Knights · Traxler', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 Bc5' },
  { eco: 'C58', name: 'Two Knights · Polerio Defense', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5' },

  // ── C60–C99: Ruy Lopez (Spanish Opening) ──────────────────────────────────
  { eco: 'C60', name: 'Ruy Lopez', moves: 'e4 e5 Nf3 Nc6 Bb5' },
  { eco: 'C62', name: 'Ruy Lopez · Old Steinitz', moves: 'e4 e5 Nf3 Nc6 Bb5 d6' },
  { eco: 'C63', name: 'Ruy Lopez · Schliemann', moves: 'e4 e5 Nf3 Nc6 Bb5 f5' },
  { eco: 'C64', name: 'Ruy Lopez · Classical', moves: 'e4 e5 Nf3 Nc6 Bb5 Bc5' },
  { eco: 'C65', name: 'Ruy Lopez · Berlin Defense', moves: 'e4 e5 Nf3 Nc6 Bb5 Nf6' },
  { eco: 'C67', name: 'Ruy Lopez · Berlin Endgame', moves: 'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8+ Kxd8' },
  { eco: 'C68', name: 'Ruy Lopez · Exchange', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6' },
  { eco: 'C70', name: 'Ruy Lopez · Morphy Defense', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4' },
  { eco: 'C77', name: 'Ruy Lopez · Anderssen', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 d3' },
  { eco: 'C78', name: 'Ruy Lopez · Arkhangelsk', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O b5 Bb3 Bb7' },
  { eco: 'C80', name: 'Ruy Lopez · Open', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Nxe4' },
  { eco: 'C84', name: 'Ruy Lopez · Closed', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7' },
  { eco: 'C88', name: 'Ruy Lopez · Anti-Marshall', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O a4' },
  { eco: 'C89', name: 'Ruy Lopez · Marshall Attack', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O c3 d5' },
  { eco: 'C92', name: 'Ruy Lopez · Zaitsev / Closed', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3' },
  { eco: 'C95', name: 'Ruy Lopez · Breyer', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8' },
  { eco: 'C97', name: 'Ruy Lopez · Chigorin', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5' },

  // ── D00–D69: Queen's Pawn, London, Slav & Queen's Gambit ──────────────────
  { eco: 'D00', name: "Queen's Pawn · Closed", moves: 'd4 d5' },
  { eco: 'D00', name: 'Blackmar-Diemer Gambit', moves: 'd4 d5 e4 dxe4 Nc3' },
  { eco: 'D02', name: 'London System', moves: 'd4 d5 Nf3 Nf6 Bf4' },
  { eco: 'D02', name: 'London System · 2.Bf4', moves: 'd4 d5 Bf4' },
  { eco: 'D02', name: 'London System · Main', moves: 'd4 d5 Bf4 Nf6 e3 e6 Nf3 c5 c3' },
  { eco: 'D04', name: 'Colle System', moves: 'd4 d5 Nf3 Nf6 e3 e6 Bd3' },
  { eco: 'D05', name: 'Colle-Zukertort', moves: 'd4 d5 Nf3 Nf6 e3 e6 Bd3 c5 b3' },
  { eco: 'D06', name: "Queen's Gambit", moves: 'd4 d5 c4' },
  { eco: 'D07', name: 'Chigorin Defense', moves: 'd4 d5 c4 Nc6' },
  { eco: 'D08', name: 'Albin Countergambit', moves: 'd4 d5 c4 e5' },
  { eco: 'D10', name: 'Slav Defense', moves: 'd4 d5 c4 c6' },
  { eco: 'D11', name: 'Slav · Modern', moves: 'd4 d5 c4 c6 Nf3 Nf6' },
  { eco: 'D13', name: 'Slav · Exchange', moves: 'd4 d5 c4 c6 Nf3 Nf6 cxd5 cxd5' },
  { eco: 'D15', name: 'Slav · Three Knights', moves: 'd4 d5 c4 c6 Nf3 Nf6 Nc3' },
  { eco: 'D17', name: 'Slav · Czech Main Line', moves: 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5' },
  { eco: 'D20', name: "Queen's Gambit Accepted", moves: 'd4 d5 c4 dxc4' },
  { eco: 'D24', name: 'QGA · Classical', moves: 'd4 d5 c4 dxc4 Nf3 Nf6 Nc3' },
  { eco: 'D27', name: 'QGA · Main Line', moves: 'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5' },
  { eco: 'D30', name: "Queen's Gambit Declined", moves: 'd4 d5 c4 e6' },
  { eco: 'D31', name: 'QGD · 3.Nc3', moves: 'd4 d5 c4 e6 Nc3' },
  { eco: 'D31', name: 'Semi-Slav / QGD Noteboom', moves: 'd4 d5 c4 e6 Nc3 c6' },
  { eco: 'D32', name: 'Tarrasch Defense', moves: 'd4 d5 c4 e6 Nc3 c5' },
  { eco: 'D35', name: 'QGD · Exchange Variation', moves: 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5' },
  { eco: 'D37', name: 'QGD · 3.Nf3', moves: 'd4 d5 c4 e6 Nf3 Nf6' },
  { eco: 'D37', name: 'QGD · 3.Nc3 Nf6', moves: 'd4 d5 c4 e6 Nc3 Nf6' },
  { eco: 'D37', name: 'QGD · Harrwitz / 5.Bf4', moves: 'd4 d5 c4 e6 Nc3 Nf6 Nf3 Be7 Bf4' },
  { eco: 'D38', name: 'QGD · Ragozin Defense', moves: 'd4 d5 c4 e6 Nc3 Nf6 Nf3 Bb4' },
  { eco: 'D40', name: 'Semi-Tarrasch Defense', moves: 'd4 d5 c4 e6 Nc3 Nf6 Nf3 c5' },
  { eco: 'D43', name: 'Semi-Slav Defense', moves: 'd4 d5 c4 e6 Nc3 Nf6 Nf3 c6' },
  { eco: 'D44', name: 'Semi-Slav · Botvinnik', moves: 'd4 d5 c4 e6 Nc3 Nf6 Nf3 c6 Bg5 dxc4 e4 b5' },
  { eco: 'D45', name: 'Semi-Slav · Anti-Meran', moves: 'd4 d5 c4 e6 Nc3 Nf6 Nf3 c6 e3 Nbd7 Qc2' },
  { eco: 'D46', name: 'Semi-Slav · Meran', moves: 'd4 d5 c4 e6 Nc3 Nf6 Nf3 c6 e3 Nbd7 Bd3 dxc4 Bxc4 b5' },
  { eco: 'D52', name: 'QGD · Cambridge Springs', moves: 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Nbd7 e3 c6 Nf3 Qa5' },
  { eco: 'D53', name: 'QGD · Classical 4.Bg5', moves: 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7' },
  { eco: 'D58', name: 'QGD · Tartakower', moves: 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6' },
  { eco: 'D63', name: 'QGD · Orthodox Defense', moves: 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 Nbd7 Rc1' },

  // ── D70–D99: Grünfeld Defense ─────────────────────────────────────────────
  { eco: 'D70', name: 'Neo-Grünfeld Defense', moves: 'd4 Nf6 c4 g6 g3 d5' },
  { eco: 'D80', name: 'Grünfeld Defense', moves: 'd4 Nf6 c4 g6 Nc3 d5' },
  { eco: 'D85', name: 'Grünfeld · Exchange', moves: 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7' },
  { eco: 'D86', name: 'Grünfeld · Exchange Classical', moves: 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Bc4 c5 Ne2' },
  { eco: 'D90', name: 'Grünfeld · Three Knights', moves: 'd4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7' },
  { eco: 'D97', name: 'Grünfeld · Russian System', moves: 'd4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7 Qb3' },

  // ── E00–E59: Catalan, Bogo-Indian, Queen's Indian & Nimzo-Indian ──────────
  { eco: 'E00', name: 'Catalan Opening', moves: 'd4 Nf6 c4 e6 g3' },
  { eco: 'E01', name: 'Catalan · Closed', moves: 'd4 Nf6 c4 e6 g3 d5 Bg2' },
  { eco: 'E04', name: 'Catalan · Open', moves: 'd4 Nf6 c4 e6 g3 d5 Bg2 dxc4 Nf3' },
  { eco: 'E06', name: 'Catalan · Closed Main', moves: 'd4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O' },
  { eco: 'E11', name: 'Bogo-Indian Defense', moves: 'd4 Nf6 c4 e6 Nf3 Bb4+' },
  { eco: 'E12', name: "Queen's Indian Defense", moves: 'd4 Nf6 c4 e6 Nf3 b6' },
  { eco: 'E15', name: "Queen's Indian · Fianchetto", moves: 'd4 Nf6 c4 e6 Nf3 b6 g3 Ba6' },
  { eco: 'E17', name: "Queen's Indian · Classical", moves: 'd4 Nf6 c4 e6 Nf3 b6 g3 Bb7 Bg2 Be7 O-O O-O' },
  { eco: 'E20', name: 'Nimzo-Indian Defense', moves: 'd4 Nf6 c4 e6 Nc3 Bb4' },
  { eco: 'E21', name: 'Nimzo-Indian · Three Knights', moves: 'd4 Nf6 c4 e6 Nc3 Bb4 Nf3' },
  { eco: 'E24', name: 'Nimzo-Indian · Sämisch', moves: 'd4 Nf6 c4 e6 Nc3 Bb4 a3 Bxc3+ bxc3' },
  { eco: 'E32', name: 'Nimzo-Indian · Classical', moves: 'd4 Nf6 c4 e6 Nc3 Bb4 Qc2' },
  { eco: 'E41', name: 'Nimzo-Indian · Hübner', moves: 'd4 Nf6 c4 e6 Nc3 Bb4 e3 c5 Bd3 Nc6 Nf3 Bxc3+' },
  { eco: 'E46', name: 'Nimzo-Indian · Rubinstein', moves: 'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O' },
  { eco: 'E54', name: 'Nimzo-Indian · Gligoric / Main', moves: 'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O' },

  // ── E60–E99: King's Indian Defense ────────────────────────────────────────
  { eco: 'E60', name: "King's Indian Defense", moves: 'd4 Nf6 c4 g6' },
  { eco: 'E61', name: "King's Indian · 3.Nc3", moves: 'd4 Nf6 c4 g6 Nc3 Bg7' },
  { eco: 'E62', name: "King's Indian · Fianchetto", moves: 'd4 Nf6 c4 g6 Nc3 Bg7 Nf3 d6 g3 O-O Bg2' },
  { eco: 'E70', name: "King's Indian · 4.e4", moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6' },
  { eco: 'E73', name: "King's Indian · Averbakh", moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Be2 O-O Bg5' },
  { eco: 'E76', name: "King's Indian · Four Pawns Attack", moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f4' },
  { eco: 'E80', name: "King's Indian · Sämisch", moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3' },
  { eco: 'E90', name: "King's Indian · Classical", moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O' },
  { eco: 'E92', name: "King's Indian · Gligoric", moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 Be3' },
  { eco: 'E94', name: "King's Indian · Orthodox", moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O' },
  { eco: 'E97', name: "King's Indian · Mar del Plata", moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7' },
];

export function normalizePositionKey(fen) {
  const parts = (fen || '').trim().split(/\s+/);
  if (parts.length < 2) return '';
  return `${parts[0]} ${parts[1]} ${parts[2] || '-'}`;
}

let cachedIndex = null;

function ensureEcoIndex() {
  if (cachedIndex) return cachedIndex;

  const posToOpening = new Map(); // normKey -> { eco, name, ply }
  const posToEdges = new Map(); // normKey -> Map(uci -> { uci, san, count, childEco, childName })

  for (const entry of ECO_LINES) {
    const tokens = entry.moves.trim().split(/\s+/).filter(Boolean);
    const c = new Chess();
    let valid = true;

    for (let i = 0; i < tokens.length; i++) {
      const parentKey = normalizePositionKey(c.fen());
      let res = null;
      try {
        res = c.move(tokens[i]);
      } catch {
        valid = false;
        break;
      }
      if (!res) {
        valid = false;
        break;
      }

      const uci = `${res.from}${res.to}${res.promotion || ''}`;
      let edgeMap = posToEdges.get(parentKey);
      if (!edgeMap) {
        edgeMap = new Map();
        posToEdges.set(parentKey, edgeMap);
      }
      const existing = edgeMap.get(uci);
      if (existing) {
        existing.count += 1;
        // Prefer the more general/shorter name for an immediate next-move label
        if (i === tokens.length - 1 && (!existing.exact || tokens.length < existing.exactPly)) {
          existing.childEco = entry.eco;
          existing.childName = entry.name;
          existing.exact = true;
          existing.exactPly = tokens.length;
        }
      } else {
        edgeMap.set(uci, {
          uci,
          san: res.san,
          count: 1,
          childEco: entry.eco,
          childName: entry.name,
          exact: i === tokens.length - 1,
          exactPly: i === tokens.length - 1 ? tokens.length : 999,
        });
      }
    }

    if (valid) {
      const endKey = normalizePositionKey(c.fen());
      const prev = posToOpening.get(endKey);
      if (!prev || tokens.length >= prev.ply) {
        posToOpening.set(endKey, {
          eco: entry.eco,
          name: entry.name,
          ply: tokens.length,
        });
      }
    }
  }

  // Convert edge maps into sorted arrays
  const posToMoves = new Map();
  for (const [key, edgeMap] of posToEdges.entries()) {
    const list = Array.from(edgeMap.values())
      .sort((a, b) => b.count - a.count || a.san.localeCompare(b.san))
      .map(({ uci, san, count, childEco, childName }) => ({
        uci,
        san,
        count,
        eco: childEco,
        openingName: childName,
      }));
    posToMoves.set(key, list);
  }

  cachedIndex = { posToOpening, posToMoves };
  return cachedIndex;
}

/**
 * Transposition-aware ECO opening detector.
 * Checks exact position match first, then walks backwards along the game history
 * so leaving theory still displays the last named opening played.
 */
export function detectEcoOpening(sanMoves, currentFen, historyFens = null) {
  const { posToOpening } = ensureEcoIndex();

  // 1. Direct transposition lookup on current FEN
  if (currentFen) {
    const direct = posToOpening.get(normalizePositionKey(currentFen));
    if (direct) {
      return { eco: direct.eco, name: `${direct.eco} · ${direct.name}`, shortName: direct.name, isBook: true };
    }
  }

  // 2. Walk backwards along provided history FENs (captures transpositions before leaving book!)
  if (Array.isArray(historyFens) && historyFens.length > 0) {
    for (let i = historyFens.length - 1; i >= 0; i--) {
      const hit = posToOpening.get(normalizePositionKey(historyFens[i]));
      if (hit) {
        return {
          eco: hit.eco,
          name: `${hit.eco} · ${hit.name}`,
          shortName: hit.name,
          isBook: i === historyFens.length - 1,
        };
      }
    }
  }

  // 3. Fallback SAN prefix matching (for callers passing only sanMoves)
  if (Array.isArray(sanMoves) && sanMoves.length > 0) {
    let best = null;
    let bestLen = 0;
    for (const entry of ECO_LINES) {
      const seq = entry.moves.split(' ');
      if (seq.length <= sanMoves.length && seq.length > bestLen) {
        let match = true;
        for (let i = 0; i < seq.length; i++) {
          if (seq[i] !== sanMoves[i]) {
            match = false;
            break;
          }
        }
        if (match) {
          best = entry;
          bestLen = seq.length;
        }
      }
    }
    if (best) {
      return {
        eco: best.eco,
        name: `${best.eco} · ${best.name}`,
        shortName: best.name,
        isBook: sanMoves.length <= bestLen + 2,
      };
    }
  }

  return { eco: '', name: 'Starting Position', shortName: 'Starting Position', isBook: false };
}

/**
 * Returns instant offline ECO book continuations for any FEN position.
 */
export function lookupEcoBookMoves(fen) {
  if (!fen) return [];
  const { posToMoves } = ensureEcoIndex();
  const list = posToMoves.get(normalizePositionKey(fen)) || [];
  const total = list.reduce((acc, m) => acc + m.count, 0) || 1;
  return list.map((m) => ({
    ...m,
    pct: Math.round((m.count / total) * 100),
  }));
}
