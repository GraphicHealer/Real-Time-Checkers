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

  RULES: {
    FORCED_CAPTURES: false // When true, players must take available captures (official checkers rules)
  },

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
    CROWN_DURATION_MS: 300,
    COMPUTER_DELAY_MS: 450
  },

  AI: {
    DEFAULT_DIFFICULTY: 'medium',
    MAX_TIME_MS: 3000,
    DIFFICULTIES: {
      easy: {
        label: 'Easy',
        maxDepth: 2,
        maxTimeMs: 3000,
        weakMoveChance: 0.55,
        scoreTolerance: 60,
        evalProfile: { kingPursuit: 0.35, support: 0.2, backRow: 0.2, center: 0.3 }
      },
      medium: {
        label: 'Medium',
        maxDepth: 4,
        maxTimeMs: 3000,
        weakMoveChance: 0.2,
        scoreTolerance: 25,
        evalProfile: { kingPursuit: 0.7, support: 0.6, backRow: 0.6, center: 0.6 }
      },
      hard: {
        label: 'Hard',
        maxDepth: 5,
        maxTimeMs: 3000,
        weakMoveChance: 0,
        scoreTolerance: 0,
        evalProfile: { kingPursuit: 1.0, support: 1.0, backRow: 1.0, center: 1.0 }
      },
      expert: {
        label: 'Expert',
        maxDepth: 64,
        maxTimeMs: 3000,
        weakMoveChance: 0,
        scoreTolerance: 0,
        evalProfile: { kingPursuit: 1.25, support: 1.2, backRow: 1.15, center: 1.15 }
      }
    }
  },

  AUDIO: {
    MUTED_BY_DEFAULT: false
  },

  HOLIDAY: {
    CHRISTMAS: {
      ENABLED: true,             // Set false to disable seasonal theme
      START_MONTH: 12,           // 1-based month (December)
      START_DAY: 1,
      END_MONTH: 1,              // 1-based month (January)
      END_DAY: 7,                // End of first week of January (inclusive)
      SNOW_COUNT: 420,
      SNOW_SPEED: 0.035,
      SCENE_BACKGROUND: 0x101b29,
      SANTA_HAT_RED: 0xd62828,
      SANTA_HAT_WHITE: 0xfafafa,
      UI: {
        SIDEBAR_BG: '#13261d',
        TEXT_COLOR: '#f7fafc',
        PRIMARY_BUTTON: '#b92b27',
        PRIMARY_BUTTON_HOVER: '#96201c',
        DISABLED_BUTTON: '#4b5a53',
        MODAL_BG: 'radial-gradient(circle at 50% 25%, rgba(22, 48, 38, 0.96), rgba(10, 21, 34, 0.98))',
        HELP_BG: '#13261d',
        HELP_HEADING: '#f4c553',
        HELP_SUBHEADING: '#7cd4a6'
      },
      AUDIO: {
        MOVE: 'audio/christmas/move.mp3',
        CAPTURE: 'audio/christmas/capture.mp3',
        KING: 'audio/christmas/king.mp3',
        WIN: 'audio/christmas/win.mp3'
      }
    }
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
