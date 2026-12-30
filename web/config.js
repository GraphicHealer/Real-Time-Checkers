// Game configuration — edit this file to customize the game without modifying index.html.
const CONFIG = {
  GAME: {
    TITLE: 'Real-Time-Checkers',
    MODAL_TITLE: 'Real\u2011Time\u2011Checkers',
    SIDEBAR_TITLE: 'Checkers',
    HOW_TO_PLAY: 'Move pieces diagonally across the board. Jump over opponent pieces to capture them. Reach the opposite end to become a king and move in any direction!',
    PLAYERS: {
      RED_NAME: 'Red',
      BLACK_NAME: 'Black'
    }
  },

  VIEW_MODE: '3D', // '3D' or '2D'

  BOARD: {
    LAYERS: 1,         // Number of stacked boards (z); odd or even, >= 1
    SIZE: 8,           // Board width & height (x and y); must be an even integer >= 4
    TILE_SIZE: 1,
    GAP: 1.5,          // Vertical gap between layers in 3D view
    TILE_OPACITY: 0.7,
    LAYER_SPACING_2D: 2
  },

  COLORS: {
    SCENE_BACKGROUND: 0x202020,
    WOOD: 0x8B4513,
    DARK_TILE: 0x225522,
    LIGHT_TILE: 0x888888,
    RED: 0xaa0000,
    BLACK: 0x000000,
    GOLD: 0xffd700,
    HIGHLIGHT: 0x0000ff,
    VALID_MOVE: 0x00ff00
  },

  UI: {
    SIDEBAR_BG: '#2a2a2a',
    TEXT_COLOR: '#ffffff',
    PRIMARY_BUTTON: '#4a90e2',
    PRIMARY_BUTTON_HOVER: '#357abd',
    DISABLED_BUTTON: '#666666',
    MODAL_BG: 'rgba(0, 0, 0, 1)',
    HELP_BG: '#2a2a2a',
    HELP_HEADING: '#4a90e2',
    HELP_SUBHEADING: '#6ab0ff',
    RED_PIECE_LIGHT: '#ff4b4b',
    RED_PIECE_DARK: '#aa0000',
    BLACK_PIECE_LIGHT: '#555555',
    BLACK_PIECE_DARK: '#000000'
  },

  ANIMATION: {
    MOVE_DURATION_MS: 300,
    CAPTURE_DURATION_MS: 100,
    CROWN_DURATION_MS: 300
  },

  AUDIO: {
    MUTED_BY_DEFAULT: false
  },

  WS_URL: 'wss://rtcheckers.graphichealer.com',
  // WS_URL: 'ws://localhost:3000',

  ICE_SERVERS: [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:global.stun.twilio.com:3478' },
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'stun:openrelay.metered.ca:80' },
    { urls: 'stun:stun.stunprotocol.org:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
  ]
};

export default CONFIG;
