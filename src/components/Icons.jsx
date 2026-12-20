import React from 'react';

// Crisp 100% offline-safe Material Symbols Outlined SVG paths used across all 12 Stitch screens
export function Icon({ name, size = 18, filled = false, className = '' }) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: filled ? 'currentColor' : 'none',
    stroke: filled ? 'none' : 'currentColor',
    strokeWidth: filled ? 0 : 1.75,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    className: `aris-icon ${className}`.trim(),
    'aria-hidden': true,
  };

  switch (name) {
    case 'dock_to_left':
      return (
        <svg {...props}>
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <line x1="9" y1="4" x2="9" y2="20" />
        </svg>
      );
    case 'memory':
      return (
        <svg {...props}>
          <rect x="6" y="6" width="12" height="12" rx="2" />
          <rect x="9.5" y="9.5" width="5" height="5" rx="0.75" />
          <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
        </svg>
      );
    case 'hub':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="2.5" />
          <circle cx="5.5" cy="7.5" r="1.75" />
          <circle cx="18.5" cy="7.5" r="1.75" />
          <circle cx="5.5" cy="17" r="1.75" />
          <circle cx="18.5" cy="17" r="1.75" />
          <path d="M7.1 8.5L10 10.6M16.9 8.5L14 10.6M7.1 15.8L10 13.5M16.9 15.8L14 13.5" />
        </svg>
      );
    case 'add':
      return (
        <svg {...props}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case 'pause':
      return (
        <svg {...props} fill="currentColor" stroke="none">
          <rect x="6.5" y="5" width="4" height="14" rx="1.2" />
          <rect x="13.5" y="5" width="4" height="14" rx="1.2" />
        </svg>
      );
    case 'play_arrow':
      return (
        <svg {...props} fill="currentColor" stroke="none">
          <path d="M8 5.5v13l10.5-6.5z" />
        </svg>
      );
    case 'chess':
      return (
        <svg {...props}>
          <path d="M8 19h8M9 19l1-6h4l1 6M9.5 13c-.8-1.2-1.5-2.5-1.5-4a4 4 0 0 1 8 0c0 1.5-.7 2.8-1.5 4" />
          <circle cx="12" cy="5.5" r="1.5" />
        </svg>
      );
    case 'upload_file':
      return (
        <svg {...props}>
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <path d="M14 3v5h5M12 17v-6M9.5 13.5L12 11l2.5 2.5" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case 'skip_previous':
      return (
        <svg {...props} fill="currentColor" stroke="none">
          <rect x="5.5" y="6" width="2.2" height="12" rx="0.8" />
          <path d="M18 6.5v11L9.5 12z" />
        </svg>
      );
    case 'chevron_left':
      return (
        <svg {...props}>
          <path d="M15 6l-6 6 6 6" />
        </svg>
      );
    case 'chevron_right':
      return (
        <svg {...props}>
          <path d="M9 6l6 6-6 6" />
        </svg>
      );
    case 'skip_next':
      return (
        <svg {...props} fill="currentColor" stroke="none">
          <path d="M6 6.5v11L14.5 12z" />
          <rect x="16.3" y="6" width="2.2" height="12" rx="0.8" />
        </svg>
      );
    case 'swap_vert':
      return (
        <svg {...props}>
          <path d="M8 6v12M5 9l3-3 3 3M16 18V6M13 15l3 3 3-3" />
        </svg>
      );
    case 'mic':
      return (
        <svg {...props}>
          <rect x="9" y="3.5" width="6" height="10.5" rx="3" fill={filled ? 'currentColor' : 'none'} />
          <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6" stroke="currentColor" strokeWidth="1.75" fill="none" />
        </svg>
      );
    case 'close':
      return (
        <svg {...props}>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      );
    case 'content_copy':
      return (
        <svg {...props}>
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      );
    case 'check':
      return (
        <svg {...props}>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      );
    case 'check_circle':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <path d="M8.5 12.3l2.3 2.3 4.8-5" />
        </svg>
      );
    case 'tune':
      return (
        <svg {...props}>
          <path d="M4 7h8M16 7h4M4 17h4M12 17h8M4 12h10M18 12h2" />
          <circle cx="14" cy="7" r="2" />
          <circle cx="10" cy="17" r="2" />
          <circle cx="16" cy="12" r="2" />
        </svg>
      );
    case 'grid_on':
      return (
        <svg {...props}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="2" />
          <path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17" />
        </svg>
      );
    case 'terminal':
      return (
        <svg {...props}>
          <path d="M5 7l5 5-5 5M12 17h7" />
        </svg>
      );
    case 'unfold_more':
      return (
        <svg {...props}>
          <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />
        </svg>
      );
    case 'undo':
      return (
        <svg {...props}>
          <path d="M9 14L4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
        </svg>
      );
    case 'handshake':
      return (
        <svg {...props}>
          <path d="M4 12l4-4 4 3 4-3 4 4-4 5-4-2-4 2-4-5z" />
        </svg>
      );
    case 'flag':
      return (
        <svg {...props}>
          <path d="M5 21V4m0 0h12l-2.5 4.5L17 13H5" />
        </svg>
      );
    case 'query_stats':
      return (
        <svg {...props}>
          <path d="M4 19h16M6 15l4-5 4 3 4-6" />
        </svg>
      );
    case 'shuffle':
      return (
        <svg {...props}>
          <path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
        </svg>
      );
    case 'king':
      return (
        <svg {...props}>
          <path d="M12 3v4M10 5h4M7 19h10l1-7-3 2-3-5-3 5-3-2 1 7z" />
        </svg>
      );
    case 'save':
      return (
        <svg {...props}>
          <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
          <path d="M17 21v-7H7v7M7 3v5h8" />
        </svg>
      );
    case 'trash':
      return (
        <svg {...props}>
          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13M9 7V4h6v3" />
        </svg>
      );
    case 'edit':
      return (
        <svg {...props}>
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
        </svg>
      );
    case 'search':
      return (
        <svg {...props}>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.8-3.8" />
        </svg>
      );
    case 'arrow_upward':
      return (
        <svg {...props}>
          <path d="M12 19V5M6 11l6-6 6 6" />
        </svg>
      );
    case 'refresh':
      return (
        <svg {...props}>
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <path d="M21 3v6h-6" />
        </svg>
      );
    case 'info':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 16v-4" />
          <path d="M12 8h.01" />
        </svg>
      );
    case 'threat':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="8" />
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </svg>
      );
    case 'pointer':
      return (
        <svg {...props}>
          <path d="M5 3l14 7-6 2-2 6-6-15z" />
        </svg>
      );
    case 'eraser':
      return (
        <svg {...props}>
          <path d="M20 20H7L3 16l9-9 8 8-4 5" />
          <path d="M10 9l6 6" />
        </svg>
      );
    case 'swords':
      return (
        <svg {...props}>
          <path d="M14.5 17.5L3 6V3h3l11.5 11.5" />
          <path d="M13 19l6-6" />
          <path d="M16 16l4 4" />
          <path d="M19 21l2-2" />
          <path d="M14.5 6.5L18 3h3v3l-3.5 3.5" />
          <path d="M5 14l4 4" />
          <path d="M7 17l-3 3" />
          <path d="M3 19l2 2" />
        </svg>
      );
    default:
      return null;
  }
}
