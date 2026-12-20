import React from 'react';

const EvalBar = React.memo(function EvalBar({ evalText, whiteWinPercent, boardFlipped }) {
  const clamped = Math.max(0, Math.min(100, whiteWinPercent));
  const scale = clamped / 100;

  return (
    <div className="aris-eval-col" aria-label={`Engine evaluation ${evalText}`}>
      <div className="aris-eval-track">
        <div className="aris-eval-tick q1" aria-hidden="true" />
        <div className="aris-eval-tick mid" aria-hidden="true" />
        <div className="aris-eval-tick q3" aria-hidden="true" />
        <div
          className="aris-eval-fill"
          style={{
            transformOrigin: boardFlipped ? 'top' : 'bottom',
            transform: `scaleY(${scale})`,
          }}
        />
      </div>
      <span className="aris-eval-readout">{evalText}</span>
    </div>
  );
});

export default EvalBar;
