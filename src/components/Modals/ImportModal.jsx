import React, { useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { Icon } from '../Icons';
import { MiniPreviewBoard } from '../Board/ChessCanvas';
import { pickPgnOrFenFile, readDbFile } from '../../services/tauriBridge';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export default function ImportModal({
  isOpen,
  onClose,
  boardColors,
  onImportParsed,
}) {
  const [sourceTab, setSourceTab] = useState('paste');
  const [rawText, setRawText] = useState('');
  const [boardName, setBoardName] = useState('');

  const parsed = useMemo(() => {
    const text = rawText.trim();
    if (!text) {
      return {
        valid: false,
        kind: null,
        fen: START_FEN,
        suggestedName: '',
        status: 'Paste a FEN string or PGN game',
        detail: '',
      };
    }

    // 1. Try FEN first
    try {
      const c = new Chess(text);
      const turn = c.turn() === 'w' ? 'White to move' : 'Black to move';
      const moveNum = text.split(' ')[5] || '1';
      return {
        valid: true,
        kind: 'fen',
        fen: c.fen(),
        moves: [],
        suggestedName: '',
        status: `Valid FEN · ${turn}`,
        detail: `Move ${moveNum}`,
      };
    } catch {
      /* not FEN, try PGN */
    }

    // 2. Try PGN
    try {
      const c = new Chess();
      c.loadPgn(text);
      const history = c.history({ verbose: true });
      if (history.length > 0) {
        const headers = c.getHeaders ? c.getHeaders() : {};
        const ev = headers.Event && headers.Event !== '?' ? headers.Event : '';
        const players =
          headers.White && headers.Black && headers.White !== '?' && headers.Black !== '?'
            ? `${headers.White} vs ${headers.Black}`
            : '';
        return {
          valid: true,
          kind: 'pgn',
          fen: c.fen(),
          rawPgn: text,
          moves: history,
          suggestedName: ev || players,
          status: `Valid PGN · ${history.length} plies`,
          detail: `Move ${Math.ceil(history.length / 2)}`,
        };
      }
    } catch {
      /* invalid */
    }

    return {
      valid: false,
      kind: null,
      fen: START_FEN,
      suggestedName: '',
      status: 'Invalid FEN or PGN format',
      detail: '',
    };
  }, [rawText]);

  if (!isOpen) return null;

  const handleOpenFile = async () => {
    try {
      const path = await pickPgnOrFenFile();
      if (!path) return;
      const content = await readDbFile(path);
      setRawText(content);
      setSourceTab('paste');
    } catch (e) {
      alert('Failed to read file: ' + (e?.message || e));
    }
  };

  const handleImport = () => {
    if (!parsed.valid) return;
    onImportParsed({
      ...parsed,
      name: boardName.trim() || parsed.suggestedName || '',
    });
    setRawText('');
    setBoardName('');
    onClose();
  };

  const handleClose = () => {
    setBoardName('');
    onClose();
  };

  return (
    <div className="aris-modal-backdrop" role="dialog" aria-modal="true" onClick={handleClose}>
      <div className="aris-sheet w-520" onClick={(e) => e.stopPropagation()}>
        <header className="aris-sheet-header">
          <h2 className="aris-sheet-title">Import Position or Game</h2>
          <button
            type="button"
            className="aris-sheet-close"
            onClick={handleClose}
            aria-label="Close modal"
          >
            <Icon name="close" size={16} />
          </button>
        </header>

        {/* Compact Segmented Switch */}
        <div className="aris-seg-full">
          <button
            type="button"
            className={`aris-seg-full-btn ${sourceTab === 'paste' ? 'active' : ''}`}
            onClick={() => setSourceTab('paste')}
          >
            Paste Text
          </button>
          <button
            type="button"
            className={`aris-seg-full-btn ${sourceTab === 'file' ? 'active' : ''}`}
            onClick={() => {
              setSourceTab('file');
              handleOpenFile();
            }}
          >
            Open File
          </button>
        </div>

        {/* Optional Name Field */}
        <div className="aris-field-col">
          <label htmlFor="aris-import-name" className="aris-side-heading">
            Name
          </label>
          <input
            id="aris-import-name"
            type="text"
            className="aris-text-input"
            maxLength={80}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={boardName}
            onChange={(e) => setBoardName(e.target.value)}
          />
        </div>

        {/* Input + Live Mini-Board Preview */}
        <div className="aris-import-grid">
          <div className="aris-field-col">
            <label htmlFor="aris-import-text" className="aris-side-heading">
              FEN or PGN
            </label>
            <textarea
              id="aris-import-text"
              className="aris-textarea"
              placeholder="Paste FEN or PGN here…"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              autoFocus
            />
          </div>

          <div className="aris-field-col">
            <span className="aris-side-heading">Preview</span>
            <MiniPreviewBoard fen={parsed.fen} boardColors={boardColors} />
          </div>
        </div>

        {/* Parsed Status Bar */}
        <div className="aris-status-row">
          <div className="aris-status-left">
            <span className={parsed.valid ? 'aris-text-best' : 'aris-text-muted'}>
              <Icon name="check_circle" size={16} />
            </span>
            <span className="aris-label-lg">{parsed.status}</span>
          </div>
          {parsed.detail && <span className="aris-mono-muted">{parsed.detail}</span>}
        </div>

        <footer className="aris-sheet-footer">
          <button type="button" className="aris-btn-ghost-muted" onClick={handleClose}>
            Cancel
          </button>
          <button
            type="button"
            className="aris-btn-primary"
            disabled={!parsed.valid}
            onClick={handleImport}
          >
            Import
          </button>
        </footer>
      </div>
    </div>
  );
}
