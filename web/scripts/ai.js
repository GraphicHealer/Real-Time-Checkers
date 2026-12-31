import {
  DRAW_REPETITION_COUNT,
  isValidTile,
  quietTurnDrawLimit
} from './engine.js';

export const EVAL_WEIGHTS = {
  WIN: 100000,
  MAN: 100,
  KING: 180,
  ROW_ADVANCEMENT: 7,
  LAYER_ADVANCEMENT: 5,
  CENTER_CONTROL: 3,
  KING_CENTER: 5,
  MOBILITY: 2,
  SUPPORT: 6,
  BACK_ROW_GUARD: 8,
  KING_PURSUIT: 5,
  ENDGAME_ENGAGEMENT: 6
};

export const DEFAULT_EVAL_PROFILE = {
  kingPursuit: 1.0,
  support: 1.0,
  backRow: 1.0,
  center: 1.0
};

export const AI_DIFFICULTIES = {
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
};

const MAX_QUIESCENCE_PLY = 24;
const MAX_SEARCH_PLY = 128;
const FORCED_WIN_THRESHOLD = EVAL_WEIGHTS.WIN - 1000;

// Piece encoding on flat Uint8Array board
const EMPTY = 0;
const RED_MAN = 1;
const RED_KING = 2;
const BLACK_MAN = 3;
const BLACK_KING = 4;

// Side encoding
const SIDE_RED = 0;
const SIDE_BLACK = 1;

// Transposition table constants (262,144 entries, power of 2)
const TT_BITS = 18;
const TT_SIZE = 1 << TT_BITS;
const TT_MASK = TT_SIZE - 1;
const TT_EMPTY = 0;
const TT_EXACT = 1;
const TT_LOWER = 2;
const TT_UPPER = 3;

const ttKeyHi = new Uint32Array(TT_SIZE);
const ttKeyLo = new Uint32Array(TT_SIZE);
const ttDepth = new Int8Array(TT_SIZE);
const ttFlag = new Uint8Array(TT_SIZE);
const ttScore = new Int32Array(TT_SIZE);
const ttMoveCode = new Int32Array(TT_SIZE);
const ttGen = new Uint8Array(TT_SIZE);
let ttGeneration = 0;
let ttBoardKey = '';

// Cache precomputed board geometry and Zobrist tables by "size:layers"
const geometryCache = new Map();

function createPrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0);
  };
}

function getGeometry(size, layers) {
  const key = `${size}:${layers}`;
  let geo = geometryCache.get(key);
  if (geo) return geo;

  const layerSize = size * size;
  const totalSquares = layers * layerSize;
  const playableList = [];
  const promoMask = new Uint8Array(totalSquares);
  const sqToL = new Uint8Array(totalSquares);
  const sqToR = new Uint8Array(totalSquares);
  const sqToC = new Uint8Array(totalSquares);

  for (let l = 0; l < layers; l++) {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const sq = (l * size + r) * size + c;
        sqToL[sq] = l;
        sqToR[sq] = r;
        sqToC[sq] = c;
        if (isValidTile(l, r, c)) {
          playableList.push(sq);
        }
        if (l === 0 && r === 0) promoMask[sq] |= 1;
        if (l === layers - 1 && r === size - 1) promoMask[sq] |= 2;
      }
    }
  }

  const playableSquares = new Int32Array(playableList);

  // Build step and jump tables for each piece type (1..4)
  const stepOffset = [null];
  const stepTo = [null];
  const jumpOffset = [null];
  const jumpMid = [null];
  const jumpLand = [null];

  const pieceRowDirs = [
    null,
    [-1, 0],     // RED_MAN
    [-1, 0, 1],  // RED_KING
    [1, 0],      // BLACK_MAN
    [-1, 0, 1]   // BLACK_KING
  ];

  for (let pt = 1; pt <= 4; pt++) {
    const sOff = new Int32Array(totalSquares + 1);
    const sTo = [];
    const jOff = new Int32Array(totalSquares + 1);
    const jMid = [];
    const jLand = [];
    const rowDirs = pieceRowDirs[pt];

    for (let sq = 0; sq < totalSquares; sq++) {
      sOff[sq] = sTo.length;
      jOff[sq] = jMid.length;
      const l = sqToL[sq];
      const r = sqToR[sq];
      const c = sqToC[sq];
      if (!isValidTile(l, r, c)) continue;

      for (let dl = -1; dl <= 1; dl++) {
        for (let di = 0; di < rowDirs.length; di++) {
          const dr = rowDirs[di];
          for (let dc = -1; dc <= 1; dc++) {
            if (dl === 0 && dr === 0 && dc === 0) continue;
            const nl = l + dl;
            const nr = r + dr;
            const nc = c + dc;
            if (
              nl < 0 || nl >= layers ||
              nr < 0 || nr >= size ||
              nc < 0 || nc >= size ||
              !isValidTile(nl, nr, nc)
            ) {
              continue;
            }
            const midSq = (nl * size + nr) * size + nc;
            sTo.push(midSq);

            const jl = nl + dl;
            const jr = nr + dr;
            const jc = nc + dc;
            if (
              jl >= 0 && jl < layers &&
              jr >= 0 && jr < size &&
              jc >= 0 && jc < size
            ) {
              jMid.push(midSq);
              jLand.push((jl * size + jr) * size + jc);
            }
          }
        }
      }
    }
    sOff[totalSquares] = sTo.length;
    jOff[totalSquares] = jMid.length;

    stepOffset.push(sOff);
    stepTo.push(new Int32Array(sTo));
    jumpOffset.push(jOff);
    jumpMid.push(new Int32Array(jMid));
    jumpLand.push(new Int32Array(jLand));
  }

  // Precompute piece-square evaluation values (material + row/layer advancement)
  const psqValue = new Int32Array(5 * totalSquares);
  const manCenterScore = new Int32Array(totalSquares);
  const kingCenterScore = new Int32Array(totalSquares);
  const halfSize = (size - 1) / 2;
  const halfLayers = (layers - 1) / 2;

  for (let sq = 0; sq < totalSquares; sq++) {
    const l = sqToL[sq];
    const r = sqToR[sq];
    const c = sqToC[sq];
    let redManVal = EVAL_WEIGHTS.MAN + (size - 1 - r) * EVAL_WEIGHTS.ROW_ADVANCEMENT;
    let blackManVal = EVAL_WEIGHTS.MAN + r * EVAL_WEIGHTS.ROW_ADVANCEMENT;
    if (layers > 1) {
      redManVal += (layers - 1 - l) * EVAL_WEIGHTS.LAYER_ADVANCEMENT;
      blackManVal += l * EVAL_WEIGHTS.LAYER_ADVANCEMENT;
    }
    psqValue[RED_MAN * totalSquares + sq] = redManVal;
    psqValue[RED_KING * totalSquares + sq] = EVAL_WEIGHTS.KING;
    psqValue[BLACK_MAN * totalSquares + sq] = blackManVal;
    psqValue[BLACK_KING * totalSquares + sq] = EVAL_WEIGHTS.KING;

    const cNorm = halfSize > 0 ? 1 - Math.abs(c - halfSize) / halfSize : 1;
    const rNorm = halfSize > 0 ? 1 - Math.abs(r - halfSize) / halfSize : 1;
    const lNorm = halfLayers > 0 ? 1 - Math.abs(l - halfLayers) / halfLayers : 1;
    manCenterScore[sq] = Math.round(EVAL_WEIGHTS.CENTER_CONTROL * cNorm);
    kingCenterScore[sq] = Math.round(
      EVAL_WEIGHTS.KING_CENTER * (rNorm + cNorm + (layers > 1 ? lNorm : 0))
    );
  }

  // Precompute backing neighbor lists for piece support (pieces protecting each other on jump diagonals)
  const redBackOffset = new Int32Array(totalSquares + 1);
  const redBackList = [];
  const blackBackOffset = new Int32Array(totalSquares + 1);
  const blackBackList = [];

  for (let sq = 0; sq < totalSquares; sq++) {
    redBackOffset[sq] = redBackList.length;
    blackBackOffset[sq] = blackBackList.length;
    const l = sqToL[sq];
    const r = sqToR[sq];
    const c = sqToC[sq];
    if (!isValidTile(l, r, c)) continue;

    for (let dl = -1; dl <= 1; dl++) {
      const nl = l + dl;
      const attL = l - dl;
      if (nl < 0 || nl >= layers || attL < 0 || attL >= layers) continue;
      for (let dc = -1; dc <= 1; dc++) {
        const nc = c + dc;
        const attC = c - dc;
        if (nc < 0 || nc >= size || attC < 0 || attC >= size) continue;
        // Backing square for Red (behind Red, row + 1; attacker would jump from row - 1)
        const rRed = r + 1;
        const attRRed = r - 1;
        if (rRed >= 0 && rRed < size && attRRed >= 0 && attRRed < size && isValidTile(nl, rRed, nc)) {
          redBackList.push((nl * size + rRed) * size + nc);
        }
        // Backing square for Black (behind Black, row - 1; attacker would jump from row + 1)
        const rBlk = r - 1;
        const attRBlk = r + 1;
        if (rBlk >= 0 && rBlk < size && attRBlk >= 0 && attRBlk < size && isValidTile(nl, rBlk, nc)) {
          blackBackList.push((nl * size + rBlk) * size + nc);
        }
      }
    }
  }
  redBackOffset[totalSquares] = redBackList.length;
  blackBackOffset[totalSquares] = blackBackList.length;
  const redBackSq = new Int32Array(redBackList);
  const blackBackSq = new Int32Array(blackBackList);
  const maxManhattanDist = (size - 1) * 2 + (layers - 1);

  // Precompute deterministic 64-bit (hi, lo) Zobrist keys
  const rng = createPrng(0x9e3779b9 ^ (size * 131) ^ (layers * 17));
  const zobristHi = new Uint32Array(5 * totalSquares);
  const zobristLo = new Uint32Array(5 * totalSquares);
  for (let pt = 1; pt <= 4; pt++) {
    const base = pt * totalSquares;
    for (let sq = 0; sq < totalSquares; sq++) {
      zobristHi[base + sq] = rng();
      zobristLo[base + sq] = rng();
    }
  }
  const zobristSideHi = rng();
  const zobristSideLo = rng();

  geo = {
    size,
    layers,
    totalSquares,
    playableSquares,
    promoMask,
    sqToL,
    sqToR,
    sqToC,
    stepOffset,
    stepTo,
    jumpOffset,
    jumpMid,
    jumpLand,
    psqValue,
    manCenterScore,
    kingCenterScore,
    redBackOffset,
    redBackSq,
    blackBackOffset,
    blackBackSq,
    maxManhattanDist,
    zobristHi,
    zobristLo,
    zobristSideHi,
    zobristSideLo,
    quietLimit: quietTurnDrawLimit(size, layers)
  };
  geometryCache.set(key, geo);
  return geo;
}

function encodeMoveCode(from, to, totalSquares) {
  return from * totalSquares + to + 1;
}

function buildPositionFromState(state) {
  const { size, layers, board, currentPlayer } = state;
  const geo = getGeometry(size, layers);
  const N = geo.totalSquares;
  const flat = new Uint8Array(N);
  const { psqValue, zobristHi, zobristLo } = geo;

  let redCount = 0;
  let blackCount = 0;
  let redEval = 0;
  let blackEval = 0;
  let hashHi = 0;
  let hashLo = 0;

  for (let l = 0; l < layers; l++) {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const piece = board[l][r][c];
        if (!piece) continue;
        const sq = (l * size + r) * size + c;
        let pt;
        if (piece.c === 'r') {
          pt = piece.king ? RED_KING : RED_MAN;
          redCount++;
          redEval += psqValue[pt * N + sq];
        } else {
          pt = piece.king ? BLACK_KING : BLACK_MAN;
          blackCount++;
          blackEval += psqValue[pt * N + sq];
        }
        flat[sq] = pt;
        hashHi = (hashHi ^ zobristHi[pt * N + sq]) >>> 0;
        hashLo = (hashLo ^ zobristLo[pt * N + sq]) >>> 0;
      }
    }
  }

  const side = currentPlayer === 'b' ? SIDE_BLACK : SIDE_RED;
  if (side === SIDE_BLACK) {
    hashHi = (hashHi ^ geo.zobristSideHi) >>> 0;
    hashLo = (hashLo ^ geo.zobristSideLo) >>> 0;
  }

  // Convert prior positionCounts from state into Zobrist (hi, lo, count) entries
  // so threefold repetition works seamlessly across real-game history + search path.
  const baseRepHi = [];
  const baseRepLo = [];
  const baseRepCount = [];
  let hasBaseTwofold = false;
  const rawCounts = state.positionCounts;
  if (rawCounts) {
    const playable = geo.playableSquares;
    const pLen = playable.length;
    for (const key in rawCounts) {
      const cnt = rawCounts[key];
      if (!cnt || cnt <= 0) continue;
      if (cnt >= 2) hasBaseTwofold = true;
      const colonIdx = key.indexOf(':');
      if (colonIdx === -1) continue;
      const keySide = key.slice(0, colonIdx) === 'b' ? SIDE_BLACK : SIDE_RED;
      const boardStr = key.slice(colonIdx + 1);
      if (boardStr.length !== pLen) continue;

      let kHi = 0;
      let kLo = 0;
      for (let i = 0; i < pLen; i++) {
        const ch = boardStr.charCodeAt(i);
        if (ch === 46) continue; // '.'
        let pt = 0;
        if (ch === 114) pt = RED_MAN;         // 'r'
        else if (ch === 82) pt = RED_KING;    // 'R'
        else if (ch === 98) pt = BLACK_MAN;   // 'b'
        else if (ch === 66) pt = BLACK_KING;  // 'B'
        if (pt !== 0) {
          const sq = playable[i];
          kHi = (kHi ^ zobristHi[pt * N + sq]) >>> 0;
          kLo = (kLo ^ zobristLo[pt * N + sq]) >>> 0;
        }
      }
      if (keySide === SIDE_BLACK) {
        kHi = (kHi ^ geo.zobristSideHi) >>> 0;
        kLo = (kLo ^ geo.zobristSideLo) >>> 0;
      }
      // Subtract 1 for the current root position because the root itself will be pushed at histTop=0
      const adjusted = (kHi === hashHi && kLo === hashLo) ? cnt - 1 : cnt;
      if (adjusted > 0) {
        baseRepHi.push(kHi);
        baseRepLo.push(kLo);
        baseRepCount.push(adjusted);
      }
    }
  }

  const histHi = new Uint32Array(MAX_SEARCH_PLY + 8);
  const histLo = new Uint32Array(MAX_SEARCH_PLY + 8);
  const irrevStack = new Int32Array(MAX_SEARCH_PLY + 8);
  histHi[0] = hashHi;
  histLo[0] = hashLo;
  irrevStack[0] = 0;

  return {
    geo,
    board: flat,
    side,
    forcedCaptures: Boolean(state.forcedCaptures),
    redCount,
    blackCount,
    redEval,
    blackEval,
    hashHi,
    hashLo,
    turnsSinceProgress: state.turnsSinceProgress ?? 0,
    histHi,
    histLo,
    irrevStack,
    histTop: 0,
    baseRepHi: new Uint32Array(baseRepHi),
    baseRepLo: new Uint32Array(baseRepLo),
    baseRepCount: new Uint8Array(baseRepCount),
    hasBaseTwofold
  };
}

function getRepetitionCount(pos) {
  const hi = pos.hashHi;
  const lo = pos.hashLo;
  const floor = pos.irrevStack[pos.histTop];
  let count = 0;

  for (let i = pos.histTop; i >= floor; i -= 2) {
    if (pos.histHi[i] === hi && pos.histLo[i] === lo) {
      count++;
    }
  }

  // Only include pre-root game history if no irreversible move occurred since root
  if (floor === 0) {
    const bHi = pos.baseRepHi;
    const bLo = pos.baseRepLo;
    const bCnt = pos.baseRepCount;
    for (let i = 0; i < bHi.length; i++) {
      if (bHi[i] === hi && bLo[i] === lo) {
        count += bCnt[i];
        break;
      }
    }
  }

  return count;
}

// Fast flat-board jump sequence generator (mutates board in-place and restores on backtrack)
const tmpPath = new Int32Array(256);
const tmpCaps = new Int32Array(256);

function collectFlatJumps(board, geo, startSq, curSq, pt, pathLen, promotedSoFar, results, allowPartialJumps = false) {
  const jOff = geo.jumpOffset[pt];
  const jMid = geo.jumpMid[pt];
  const jLand = geo.jumpLand[pt];
  const start = jOff[curSq];
  const end = jOff[curSq + 1];
  const isRed = pt <= RED_KING;
  const promoBit = isRed ? 1 : 2;
  const kingPt = isRed ? RED_KING : BLACK_KING;
  const promoMask = geo.promoMask;

  let foundNext = false;

  for (let i = start; i < end; i++) {
    const mid = jMid[i];
    const target = board[mid];
    if (target === EMPTY) continue;
    if (isRed ? target <= RED_KING : target >= BLACK_MAN) continue;

    const land = jLand[i];
    if (board[land] !== EMPTY) continue;

    foundNext = true;
    const nextPromoted = promotedSoFar || ((pt === RED_MAN || pt === BLACK_MAN) && (promoMask[land] & promoBit) !== 0);
    const nextPt = nextPromoted ? kingPt : pt;

    board[curSq] = EMPTY;
    board[mid] = EMPTY;
    board[land] = nextPt;
    tmpPath[pathLen] = land;
    tmpCaps[pathLen] = mid;

    collectFlatJumps(board, geo, startSq, land, nextPt, pathLen + 1, nextPromoted, results, allowPartialJumps);

    board[land] = EMPTY;
    board[mid] = target;
    board[curSq] = pt;
  }

  if (pathLen > 0 && (!foundNext || allowPartialJumps)) {
    const caps = new Int32Array(pathLen);
    const path = new Int32Array(pathLen);
    for (let k = 0; k < pathLen; k++) {
      caps[k] = tmpCaps[k];
      path[k] = tmpPath[k];
    }
    results.push({
      from: startSq,
      to: curSq,
      caps,
      path,
      capLen: pathLen,
      promo: promotedSoFar ? 1 : 0
    });
  }
}

function hasAnyJumpFlat(pos) {
  const { geo, board, side } = pos;
  const playable = geo.playableSquares;
  const pLen = playable.length;
  const jumpOffset = geo.jumpOffset;
  const jumpMid = geo.jumpMid;
  const jumpLand = geo.jumpLand;

  for (let i = 0; i < pLen; i++) {
    const sq = playable[i];
    const pt = board[sq];
    if (pt === EMPTY) continue;
    if (side === SIDE_RED ? pt >= BLACK_MAN : pt <= RED_KING) continue;

    const jOff = jumpOffset[pt];
    const jMid = jumpMid[pt];
    const jLand = jumpLand[pt];
    const end = jOff[sq + 1];
    for (let k = jOff[sq]; k < end; k++) {
      const target = board[jMid[k]];
      if (target === EMPTY) continue;
      if (side === SIDE_RED ? target <= RED_KING : target >= BLACK_MAN) continue;
      if (board[jLand[k]] === EMPTY) return true;
    }
  }
  return false;
}

function hasAnySimpleMoveFlat(pos) {
  const { geo, board, side } = pos;
  const playable = geo.playableSquares;
  const pLen = playable.length;
  const stepOffset = geo.stepOffset;
  const stepTo = geo.stepTo;

  for (let i = 0; i < pLen; i++) {
    const sq = playable[i];
    const pt = board[sq];
    if (pt === EMPTY) continue;
    if (side === SIDE_RED ? pt >= BLACK_MAN : pt <= RED_KING) continue;

    const sOff = stepOffset[pt];
    const sTo = stepTo[pt];
    const end = sOff[sq + 1];
    for (let k = sOff[sq]; k < end; k++) {
      if (board[sTo[k]] === EMPTY) return true;
    }
  }
  return false;
}

function generateMovesFlat(pos, capturesOnly = false) {
  const { geo, board, side } = pos;
  const playable = geo.playableSquares;
  const pLen = playable.length;
  const jumps = [];

  // Pass 1: check for any jumps
  for (let i = 0; i < pLen; i++) {
    const sq = playable[i];
    const pt = board[sq];
    if (pt === EMPTY) continue;
    if (side === SIDE_RED ? pt >= BLACK_MAN : pt <= RED_KING) continue;

    const jOff = geo.jumpOffset[pt];
    const jMid = geo.jumpMid[pt];
    const jLand = geo.jumpLand[pt];
    const start = jOff[sq];
    const end = jOff[sq + 1];
    let hasJump = false;

    for (let k = start; k < end; k++) {
      const target = board[jMid[k]];
      if (target === EMPTY) continue;
      if (side === SIDE_RED ? target <= RED_KING : target >= BLACK_MAN) continue;
      if (board[jLand[k]] === EMPTY) {
        hasJump = true;
        break;
      }
    }

    if (hasJump) {
      collectFlatJumps(board, geo, sq, sq, pt, 0, false, jumps, !pos.forcedCaptures);
    }
  }

  if (capturesOnly) return jumps;
  if (pos.forcedCaptures && jumps.length > 0) return jumps;

  // Pass 2: simple moves
  const simple = [];
  const promoMask = geo.promoMask;
  const promoBit = side === SIDE_RED ? 1 : 2;
  const manPt = side === SIDE_RED ? RED_MAN : BLACK_MAN;

  for (let i = 0; i < pLen; i++) {
    const sq = playable[i];
    const pt = board[sq];
    if (pt === EMPTY) continue;
    if (side === SIDE_RED ? pt >= BLACK_MAN : pt <= RED_KING) continue;

    const sOff = geo.stepOffset[pt];
    const sTo = geo.stepTo[pt];
    const start = sOff[sq];
    const end = sOff[sq + 1];
    const isMan = pt === manPt;

    for (let k = start; k < end; k++) {
      const to = sTo[k];
      if (board[to] === EMPTY) {
        simple.push({
          from: sq,
          to,
          caps: null,
          path: null,
          capLen: 0,
          promo: (isMan && (promoMask[to] & promoBit) !== 0) ? 1 : 0
        });
      }
    }
  }

  return jumps.length > 0 ? jumps.concat(simple) : simple;
}

// Preallocated undo stack (one per ply) so make/unmake does zero allocations
function createUndoStack() {
  const stack = new Array(MAX_SEARCH_PLY + 8);
  for (let i = 0; i < stack.length; i++) {
    stack[i] = {
      movedPt: 0,
      prevTurns: 0,
      prevHashHi: 0,
      prevHashLo: 0,
      prevRedEval: 0,
      prevBlackEval: 0,
      prevRedCount: 0,
      prevBlackCount: 0,
      capturedPts: new Uint8Array(32)
    };
  }
  return stack;
}

function makeMoveFlat(pos, move, undo) {
  const { geo, board } = pos;
  const N = geo.totalSquares;
  const { psqValue, zobristHi, zobristLo } = geo;
  const from = move.from;
  const to = move.to;
  const movedPt = board[from];
  const isRed = movedPt <= RED_KING;

  undo.movedPt = movedPt;
  undo.prevTurns = pos.turnsSinceProgress;
  undo.prevHashHi = pos.hashHi;
  undo.prevHashLo = pos.hashLo;
  undo.prevRedEval = pos.redEval;
  undo.prevBlackEval = pos.blackEval;
  undo.prevRedCount = pos.redCount;
  undo.prevBlackCount = pos.blackCount;

  let hHi = pos.hashHi;
  let hLo = pos.hashLo;

  // Remove piece from origin
  board[from] = EMPTY;
  hHi = (hHi ^ zobristHi[movedPt * N + from]) >>> 0;
  hLo = (hLo ^ zobristLo[movedPt * N + from]) >>> 0;
  if (isRed) {
    pos.redEval -= psqValue[movedPt * N + from];
  } else {
    pos.blackEval -= psqValue[movedPt * N + from];
  }

  // Remove captured pieces
  const capLen = move.capLen;
  if (capLen > 0) {
    if (undo.capturedPts.length < capLen) {
      undo.capturedPts = new Uint8Array(capLen * 2);
    }
    const caps = move.caps;
    const saved = undo.capturedPts;
    for (let i = 0; i < capLen; i++) {
      const capSq = caps[i];
      const capPt = board[capSq];
      saved[i] = capPt;
      board[capSq] = EMPTY;
      hHi = (hHi ^ zobristHi[capPt * N + capSq]) >>> 0;
      hLo = (hLo ^ zobristLo[capPt * N + capSq]) >>> 0;
      if (capPt <= RED_KING) {
        pos.redCount--;
        pos.redEval -= psqValue[capPt * N + capSq];
      } else {
        pos.blackCount--;
        pos.blackEval -= psqValue[capPt * N + capSq];
      }
    }
  }

  // Place piece at destination (promoted if applicable)
  const finalPt = move.promo ? (isRed ? RED_KING : BLACK_KING) : movedPt;
  board[to] = finalPt;
  hHi = (hHi ^ zobristHi[finalPt * N + to]) >>> 0;
  hLo = (hLo ^ zobristLo[finalPt * N + to]) >>> 0;
  if (isRed) {
    pos.redEval += psqValue[finalPt * N + to];
  } else {
    pos.blackEval += psqValue[finalPt * N + to];
  }

  // Flip side to move
  pos.side ^= 1;
  hHi = (hHi ^ geo.zobristSideHi) >>> 0;
  hLo = (hLo ^ geo.zobristSideLo) >>> 0;
  pos.hashHi = hHi;
  pos.hashLo = hLo;

  const madeProgress = capLen > 0 || move.promo === 1;
  pos.turnsSinceProgress = madeProgress ? 0 : pos.turnsSinceProgress + 1;

  const repIrreversible =
    madeProgress ||
    ((movedPt === RED_MAN || movedPt === BLACK_MAN) && geo.sqToR[from] !== geo.sqToR[to]);

  const nextTop = pos.histTop + 1;
  pos.histTop = nextTop;
  pos.histHi[nextTop] = hHi;
  pos.histLo[nextTop] = hLo;
  pos.irrevStack[nextTop] = repIrreversible ? nextTop : pos.irrevStack[nextTop - 1];
}

function unmakeMoveFlat(pos, move, undo) {
  const board = pos.board;
  board[move.to] = EMPTY;

  const capLen = move.capLen;
  if (capLen > 0) {
    const caps = move.caps;
    const saved = undo.capturedPts;
    for (let i = capLen - 1; i >= 0; i--) {
      board[caps[i]] = saved[i];
    }
  }

  board[move.from] = undo.movedPt;
  pos.side ^= 1;
  pos.turnsSinceProgress = undo.prevTurns;
  pos.hashHi = undo.prevHashHi;
  pos.hashLo = undo.prevHashLo;
  pos.redEval = undo.prevRedEval;
  pos.blackEval = undo.prevBlackEval;
  pos.redCount = undo.prevRedCount;
  pos.blackCount = undo.prevBlackCount;
  pos.histTop--;
}

// Fast zero-allocation evaluation using incremental material/advancement + direct neighbor mobility.
// When checkBlocked is true, returns -EVAL_WEIGHTS.WIN + ply if the side to move has 0 legal moves,
// or null if not blocked (returning the normal eval score).
let evalScratchCap = 256;
let evalRedSq = new Int32Array(evalScratchCap);
let evalBlackSq = new Int32Array(evalScratchCap);
let evalRedKings = new Int32Array(evalScratchCap);
let evalBlackKings = new Int32Array(evalScratchCap);

function ensureEvalScratch(cap) {
  if (cap <= evalScratchCap) return;
  evalScratchCap = cap;
  evalRedSq = new Int32Array(cap);
  evalBlackSq = new Int32Array(cap);
  evalRedKings = new Int32Array(cap);
  evalBlackKings = new Int32Array(cap);
}

function resolveEvalWeights(profile) {
  const p = profile || DEFAULT_EVAL_PROFILE;
  return {
    kingPursuit: Math.round(EVAL_WEIGHTS.KING_PURSUIT * (p.kingPursuit ?? 1)),
    endgameEngagement: Math.round(EVAL_WEIGHTS.ENDGAME_ENGAGEMENT * (p.kingPursuit ?? 1)),
    support: Math.round(EVAL_WEIGHTS.SUPPORT * (p.support ?? 1)),
    backRow: Math.round(EVAL_WEIGHTS.BACK_ROW_GUARD * (p.backRow ?? 1)),
    centerScale: p.center ?? 1
  };
}

function evaluateFlat(pos, ply = 0, checkBlocked = false, evalW = null) {
  const isRedTurn = pos.side === SIDE_RED;
  const myPieces = isRedTurn ? pos.redCount : pos.blackCount;
  const oppPieces = isRedTurn ? pos.blackCount : pos.redCount;
  if (myPieces === 0) return -EVAL_WEIGHTS.WIN + ply;
  if (oppPieces === 0) return EVAL_WEIGHTS.WIN - ply;

  const { geo, board } = pos;
  const playable = geo.playableSquares;
  const pLen = playable.length;
  const stepOffset = geo.stepOffset;
  const stepTo = geo.stepTo;
  const jumpOffset = geo.jumpOffset;
  const jumpMid = geo.jumpMid;
  const jumpLand = geo.jumpLand;
  const redBackOffset = geo.redBackOffset;
  const redBackSq = geo.redBackSq;
  const blackBackOffset = geo.blackBackOffset;
  const blackBackSq = geo.blackBackSq;
  const manCenterScore = geo.manCenterScore;
  const kingCenterScore = geo.kingCenterScore;
  const promoMask = geo.promoMask;
  const sqToL = geo.sqToL;
  const sqToR = geo.sqToR;
  const sqToC = geo.sqToC;

  ensureEvalScratch(pos.redCount + pos.blackCount + 4);

  let redSimple = 0;
  let redJumps = 0;
  let blackSimple = 0;
  let blackJumps = 0;
  let redMen = 0;
  let blackMen = 0;
  let redN = 0;
  let blackN = 0;
  let redKingN = 0;
  let blackKingN = 0;
  let redSupport = 0;
  let blackSupport = 0;
  let redBackGuards = 0;
  let blackBackGuards = 0;
  let redCenter = 0;
  let blackCenter = 0;

  for (let i = 0; i < pLen; i++) {
    const sq = playable[i];
    const pt = board[sq];
    if (pt === EMPTY) continue;

    const isRed = pt <= RED_KING;
    const sOff = stepOffset[pt];
    const sTo = stepTo[pt];
    const sEnd = sOff[sq + 1];
    let simple = 0;
    for (let k = sOff[sq]; k < sEnd; k++) {
      if (board[sTo[k]] === EMPTY) simple++;
    }

    const jOff = jumpOffset[pt];
    const jMid = jumpMid[pt];
    const jLand = jumpLand[pt];
    const jEnd = jOff[sq + 1];
    let jumps = 0;
    for (let k = jOff[sq]; k < jEnd; k++) {
      const target = board[jMid[k]];
      if (target === EMPTY) continue;
      if (isRed ? target >= BLACK_MAN : target <= RED_KING) {
        if (board[jLand[k]] === EMPTY) jumps++;
      }
    }

    if (isRed) {
      redSimple += simple;
      redJumps += jumps;
      evalRedSq[redN++] = sq;
      if (pt === RED_KING) {
        evalRedKings[redKingN++] = sq;
        redCenter += kingCenterScore[sq];
      } else {
        redMen++;
        redCenter += manCenterScore[sq];
      }
      // Red defends Black's promotion row (promoMask & 2)
      if ((promoMask[sq] & 2) !== 0) redBackGuards++;
      // Count friendly backing pieces behind Red (capped at 2 per piece)
      let sup = 0;
      for (let k = redBackOffset[sq], end = redBackOffset[sq + 1]; k < end; k++) {
        const bp = board[redBackSq[k]];
        if (bp === RED_MAN || bp === RED_KING) {
          sup++;
          if (sup === 2) break;
        }
      }
      redSupport += sup;
    } else {
      blackSimple += simple;
      blackJumps += jumps;
      evalBlackSq[blackN++] = sq;
      if (pt === BLACK_KING) {
        evalBlackKings[blackKingN++] = sq;
        blackCenter += kingCenterScore[sq];
      } else {
        blackMen++;
        blackCenter += manCenterScore[sq];
      }
      // Black defends Red's promotion row (promoMask & 1)
      if ((promoMask[sq] & 1) !== 0) blackBackGuards++;
      // Count friendly backing pieces behind Black (capped at 2 per piece)
      let sup = 0;
      for (let k = blackBackOffset[sq], end = blackBackOffset[sq + 1]; k < end; k++) {
        const bp = board[blackBackSq[k]];
        if (bp === BLACK_MAN || bp === BLACK_KING) {
          sup++;
          if (sup === 2) break;
        }
      }
      blackSupport += sup;
    }
  }

  const redMob = redJumps > 0 ? redJumps : redSimple;
  const blackMob = blackJumps > 0 ? blackJumps : blackSimple;

  if (checkBlocked && (isRedTurn ? redMob : blackMob) === 0) {
    return -EVAL_WEIGHTS.WIN + ply;
  }

  const w = evalW || resolveEvalWeights(DEFAULT_EVAL_PROFILE);

  // Back-row defense matters while the opponent still has non-king men trying to promote
  const redGuardScore = blackMen > 0 ? redBackGuards * w.backRow : 0;
  const blackGuardScore = redMen > 0 ? blackBackGuards * w.backRow : 0;

  // King pursuit: reward kings for closing 3D distance to enemy pieces instead of shuffling.
  // Use pure material (excluding advancement) so an advanced enemy man cannot mask a material lead.
  // When one side leads, only the leading side gets pursuit so the trailing side cannot cancel it out.
  let redPursuit = 0;
  let blackPursuit = 0;
  const maxDist = geo.maxManhattanDist;
  const isLoneKingEndgame = redN === 1 && blackN === 1 && redKingN === 1 && blackKingN === 1;
  if (w.kingPursuit > 0 && !isLoneKingEndgame && (redKingN > 0 || blackKingN > 0)) {
    const redPureMat = redMen * EVAL_WEIGHTS.MAN + redKingN * EVAL_WEIGHTS.KING;
    const blackPureMat = blackMen * EVAL_WEIGHTS.MAN + blackKingN * EVAL_WEIGHTS.KING;
    const pureMatDiff = redPureMat - blackPureMat;
    const redChaseW = pureMatDiff > 0
      ? w.kingPursuit + w.endgameEngagement
      : (pureMatDiff === 0 ? w.kingPursuit : 0);
    const blackChaseW = pureMatDiff < 0
      ? w.kingPursuit + w.endgameEngagement
      : (pureMatDiff === 0 ? w.kingPursuit : 0);

    if (redChaseW > 0) {
      for (let i = 0; i < redKingN; i++) {
        const kSq = evalRedKings[i];
        const kl = sqToL[kSq], kr = sqToR[kSq], kc = sqToC[kSq];
        let minDist = maxDist;
        for (let j = 0; j < blackN; j++) {
          const eSq = evalBlackSq[j];
          const d = Math.abs(kl - sqToL[eSq]) + Math.abs(kr - sqToR[eSq]) + Math.abs(kc - sqToC[eSq]);
          if (d < minDist) minDist = d;
        }
        redPursuit += (maxDist - minDist) * redChaseW;
      }
    }

    if (blackChaseW > 0) {
      for (let i = 0; i < blackKingN; i++) {
        const kSq = evalBlackKings[i];
        const kl = sqToL[kSq], kr = sqToR[kSq], kc = sqToC[kSq];
        let minDist = maxDist;
        for (let j = 0; j < redN; j++) {
          const eSq = evalRedSq[j];
          const d = Math.abs(kl - sqToL[eSq]) + Math.abs(kr - sqToR[eSq]) + Math.abs(kc - sqToC[eSq]);
          if (d < minDist) minDist = d;
        }
        blackPursuit += (maxDist - minDist) * blackChaseW;
      }
    }
  }

  const redTotal =
    pos.redEval +
    Math.round(redCenter * w.centerScale) +
    redSupport * w.support +
    redGuardScore +
    redPursuit +
    redMob * EVAL_WEIGHTS.MOBILITY;

  const blackTotal =
    pos.blackEval +
    Math.round(blackCenter * w.centerScale) +
    blackSupport * w.support +
    blackGuardScore +
    blackPursuit +
    blackMob * EVAL_WEIGHTS.MOBILITY;

  return isRedTurn ? (redTotal - blackTotal) : (blackTotal - redTotal);
}

export function evaluate(state, difficultyOrProfile = null) {
  const pos = buildPositionFromState(state);
  const profile = typeof difficultyOrProfile === 'string'
    ? (AI_DIFFICULTIES[difficultyOrProfile]?.evalProfile || DEFAULT_EVAL_PROFILE)
    : (difficultyOrProfile?.evalProfile || difficultyOrProfile || DEFAULT_EVAL_PROFILE);
  return evaluateFlat(pos, 0, false, resolveEvalWeights(profile));
}

function flatMoveToEngineMove(move, geo) {
  const { sqToL, sqToR, sqToC } = geo;
  const from = { l: sqToL[move.from], r: sqToR[move.from], c: sqToC[move.from] };
  const to = { l: sqToL[move.to], r: sqToR[move.to], c: sqToC[move.to] };

  if (move.capLen === 0) {
    return { from, to, path: [to], captures: [] };
  }

  const path = new Array(move.capLen);
  const captures = new Array(move.capLen);
  for (let i = 0; i < move.capLen; i++) {
    const pSq = move.path[i];
    const cSq = move.caps[i];
    path[i] = { l: sqToL[pSq], r: sqToR[pSq], c: sqToC[pSq] };
    captures[i] = { l: sqToL[cSq], r: sqToR[cSq], c: sqToC[cSq] };
  }
  return { from, to, path, captures };
}

function scoreMoves(moves, ttCode, ply, pos, ctx) {
  const len = moves.length;
  let scores = ctx.scoreScratch[ply];
  if (scores.length < len) {
    scores = new Int32Array(len * 2);
    ctx.scoreScratch[ply] = scores;
  }
  const N = pos.geo.totalSquares;
  const board = pos.board;
  const killer1 = ctx.killer1[ply];
  const killer2 = ctx.killer2[ply];
  const historyBase = pos.side === SIDE_RED ? 0 : N * N;
  const history = ctx.history;

  for (let i = 0; i < len; i++) {
    const m = moves[i];
    const code = encodeMoveCode(m.from, m.to, N);
    if (code === ttCode) {
      scores[i] = 10000000;
      continue;
    }

    let s = 0;
    if (m.capLen > 0) {
      s += 100000 + m.capLen * 2000;
      const caps = m.caps;
      for (let k = 0; k < m.capLen; k++) {
        const capPt = board[caps[k]];
        if (capPt === RED_KING || capPt === BLACK_KING) s += 500;
      }
      if (m.promo) s += 1500;
    } else {
      if (m.promo) s += 50000;
      if (code === killer1) s += 20000;
      else if (code === killer2) s += 15000;
      else if (history) {
        s += history[historyBase + m.from * N + m.to];
      }
    }
    scores[i] = s;
  }
  return scores;
}

function pickNextMove(moves, scores, startIdx) {
  let bestIdx = startIdx;
  let bestScore = scores[startIdx];
  for (let i = startIdx + 1; i < moves.length; i++) {
    if (scores[i] > bestScore) {
      bestScore = scores[i];
      bestIdx = i;
    }
  }
  if (bestIdx !== startIdx) {
    const tmpM = moves[startIdx];
    moves[startIdx] = moves[bestIdx];
    moves[bestIdx] = tmpM;
    const tmpS = scores[startIdx];
    scores[startIdx] = scores[bestIdx];
    scores[bestIdx] = tmpS;
  }
  return moves[startIdx];
}

function toTtScore(score, ply) {
  if (score > FORCED_WIN_THRESHOLD) return score + ply;
  if (score < -FORCED_WIN_THRESHOLD) return score - ply;
  return score;
}

function fromTtScore(score, ply) {
  if (score > FORCED_WIN_THRESHOLD) return score - ply;
  if (score < -FORCED_WIN_THRESHOLD) return score + ply;
  return score;
}

function negamax(pos, depth, alpha, beta, ply, hasTwofold, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 1023) === 0 && performance.now() >= ctx.deadline) {
    ctx.timedOut = true;
    return 0;
  }

  const oppCount = pos.side === SIDE_RED ? pos.blackCount : pos.redCount;
  if (oppCount === 0) {
    return EVAL_WEIGHTS.WIN - ply;
  }

  const myCount = pos.side === SIDE_RED ? pos.redCount : pos.blackCount;
  if (myCount === 0) {
    return -EVAL_WEIGHTS.WIN + ply;
  }

  const repCount = getRepetitionCount(pos);
  const branchTwofold = hasTwofold || repCount >= 2;
  const nearDraw = branchTwofold || (pos.turnsSinceProgress + (depth > 0 ? depth : 0) >= pos.geo.quietLimit);

  const inOptionalQuiescence = depth <= 0 && !pos.forcedCaptures;

  // Fast leaf path: avoid allocating move objects when depth <= 0 and no capture to resolve
  if (depth <= 0 && (ply >= ctx.maxQuiescencePly || ply >= MAX_SEARCH_PLY - 1 || !hasAnyJumpFlat(pos))) {
    const evalScore = evaluateFlat(pos, ply, true, ctx.evalW);
    if (evalScore <= -FORCED_WIN_THRESHOLD) {
      return evalScore; // Blocked loss takes precedence over draw
    }
    if (repCount >= DRAW_REPETITION_COUNT || pos.turnsSinceProgress >= pos.geo.quietLimit) {
      return 0;
    }
    return evalScore;
  }

  let best = -Infinity;
  const origAlpha = alpha;

  const canStandPat = inOptionalQuiescence && hasAnySimpleMoveFlat(pos);
  if (canStandPat) {
    // Captures are optional and a quiet move exists: player may stand pat with static evaluation
    const standPat = evaluateFlat(pos, ply, true, ctx.evalW);
    if (standPat <= -FORCED_WIN_THRESHOLD) {
      return standPat;
    }
    if (repCount >= DRAW_REPETITION_COUNT || pos.turnsSinceProgress >= pos.geo.quietLimit) {
      return 0;
    }
    if (standPat >= beta) {
      return standPat;
    }
    best = standPat;
    if (standPat > alpha) {
      alpha = standPat;
    }
  }

  // Probe TT before generating moves when not in optional quiescence and not near a path-dependent draw
  const ttIdx = pos.hashLo & TT_MASK;
  let ttCode = 0;
  if (!inOptionalQuiescence && ttFlag[ttIdx] !== TT_EMPTY && ttKeyHi[ttIdx] === pos.hashHi && ttKeyLo[ttIdx] === pos.hashLo) {
    ttCode = ttMoveCode[ttIdx];
    if (!nearDraw && ttDepth[ttIdx] >= depth) {
      const cachedScore = fromTtScore(ttScore[ttIdx], ply);
      const flag = ttFlag[ttIdx];
      if (flag === TT_EXACT) return cachedScore;
      if (flag === TT_LOWER && cachedScore >= beta) return cachedScore;
      if (flag === TT_UPPER && cachedScore <= alpha) return cachedScore;
    }
  }

  const moves = generateMovesFlat(pos, inOptionalQuiescence);
  if (moves.length === 0) {
    return inOptionalQuiescence ? best : -EVAL_WEIGHTS.WIN + ply;
  }

  // Draw detection (after confirming neither side has won by elimination or block)
  if (repCount >= DRAW_REPETITION_COUNT || pos.turnsSinceProgress >= pos.geo.quietLimit) {
    return 0;
  }

  const scores = scoreMoves(moves, ttCode, ply, pos, ctx);
  const undo = ctx.undoStack[ply];
  const N = pos.geo.totalSquares;
  const nextDepth = depth > 0 ? depth - 1 : 0;

  let bestMoveCode = 0;

  for (let i = 0; i < moves.length; i++) {
    const move = pickNextMove(moves, scores, i);
    const movedPt = pos.board[move.from];
    const repIrrev =
      move.capLen > 0 ||
      move.promo === 1 ||
      ((movedPt === RED_MAN || movedPt === BLACK_MAN) && pos.geo.sqToR[move.from] !== pos.geo.sqToR[move.to]);
    const nextTwofold = repIrrev ? false : branchTwofold;
    makeMoveFlat(pos, move, undo);
    const score = -negamax(pos, nextDepth, -beta, -alpha, ply + 1, nextTwofold, ctx);
    unmakeMoveFlat(pos, move, undo);

    if (ctx.timedOut) return 0;

    if (score > best) {
      best = score;
      bestMoveCode = encodeMoveCode(move.from, move.to, N);
    }
    if (score > alpha) {
      alpha = score;
    }
    if (alpha >= beta) {
      if (move.capLen === 0) {
        const code = encodeMoveCode(move.from, move.to, N);
        if (ctx.killer1[ply] !== code) {
          ctx.killer2[ply] = ctx.killer1[ply];
          ctx.killer1[ply] = code;
        }
        if (ctx.history) {
          const hIdx = (pos.side === SIDE_RED ? 0 : N * N) + move.from * N + move.to;
          const bonus = (depth > 0 ? depth * depth : 1);
          const nextH = ctx.history[hIdx] + bonus;
          ctx.history[hIdx] = nextH > 14000 ? 14000 : nextH;
        }
      }
      break;
    }
  }

  if (!inOptionalQuiescence && !nearDraw && bestMoveCode !== 0) {
    const replace =
      ttFlag[ttIdx] === TT_EMPTY ||
      ttGen[ttIdx] !== ttGeneration ||
      depth >= ttDepth[ttIdx];
    if (replace) {
      ttKeyHi[ttIdx] = pos.hashHi;
      ttKeyLo[ttIdx] = pos.hashLo;
      ttDepth[ttIdx] = depth > 127 ? 127 : depth;
      ttScore[ttIdx] = toTtScore(best, ply);
      ttMoveCode[ttIdx] = bestMoveCode;
      ttGen[ttIdx] = ttGeneration;
      if (best <= origAlpha) ttFlag[ttIdx] = TT_UPPER;
      else if (best >= beta) ttFlag[ttIdx] = TT_LOWER;
      else ttFlag[ttIdx] = TT_EXACT;
    }
  }

  return best;
}

function selectMoveForDifficulty(scoredMoves, settings, rng = Math.random) {
  const sorted = [...scoredMoves].sort((a, b) => b.score - a.score);
  const bestScore = sorted[0].score;
  const ties = sorted.filter(entry => entry.score === bestScore);

  const weakMoveChance = settings.weakMoveChance ?? 0;
  const scoreTolerance = settings.scoreTolerance ?? 0;

  if (weakMoveChance <= 0 || sorted.length === 1) {
    return ties[Math.floor(rng() * ties.length)].move;
  }

  if (rng() < weakMoveChance) {
    const nonLosing = sorted.filter(entry => entry.score > -FORCED_WIN_THRESHOLD);
    const poolBase = nonLosing.length > 1 ? nonLosing : sorted;

    if (scoreTolerance > 0) {
      const withinTolerance = poolBase.filter(entry => bestScore - entry.score <= scoreTolerance);
      const weaker = poolBase.filter(entry => entry.score < bestScore);

      if (weakMoveChance >= 0.5 && weaker.length > 0) {
        const weakerPool = weaker.slice(0, Math.min(weaker.length, 4));
        return weakerPool[Math.floor(rng() * weakerPool.length)].move;
      }

      if (withinTolerance.length > 1) {
        const alternatives = withinTolerance.filter(entry => entry.score < bestScore);
        if (alternatives.length > 0) {
          return alternatives[Math.floor(rng() * alternatives.length)].move;
        }
      }
    }
  }

  return ties[Math.floor(rng() * ties.length)].move;
}

export function chooseMove(state, difficultyOrConfig = 'medium', rng = Math.random) {
  const startTime = performance.now();
  const settings = typeof difficultyOrConfig === 'string'
    ? (AI_DIFFICULTIES[difficultyOrConfig] || AI_DIFFICULTIES.medium)
    : { ...AI_DIFFICULTIES.medium, ...difficultyOrConfig };

  const pos = buildPositionFromState(state);
  const geo = pos.geo;
  const rootMoves = generateMovesFlat(pos);

  if (rootMoves.length === 0) {
    return {
      move: null,
      depthReached: 0,
      positionsSearched: 0,
      timeMs: performance.now() - startTime
    };
  }

  if (rootMoves.length === 1) {
    return {
      move: flatMoveToEngineMove(rootMoves[0], geo),
      depthReached: 1,
      positionsSearched: 1,
      timeMs: performance.now() - startTime
    };
  }

  const evalW = resolveEvalWeights(settings.evalProfile);
  const boardKey = `${geo.size}:${geo.layers}:${pos.forcedCaptures ? 1 : 0}:${evalW.kingPursuit}:${evalW.endgameEngagement}:${evalW.support}:${evalW.backRow}:${evalW.centerScale}`;
  if (ttBoardKey !== boardKey) {
    ttFlag.fill(TT_EMPTY);
    ttBoardKey = boardKey;
    ttGeneration = 1;
  } else {
    ttGeneration = (ttGeneration + 1) & 0xff;
    if (ttGeneration === 0) {
      ttFlag.fill(TT_EMPTY);
      ttGeneration = 1;
    }
  }

  const maxTimeMs = Math.min(settings.maxTimeMs ?? 3000, 3000);
  const maxDepth = Number.isFinite(settings.maxDepth) ? Math.max(1, settings.maxDepth) : 64;
  const deadline = startTime + maxTimeMs;

  const N = geo.totalSquares;
  const scoreScratch = new Array(MAX_SEARCH_PLY + 8);
  for (let i = 0; i < scoreScratch.length; i++) {
    scoreScratch[i] = new Int32Array(512);
  }

  const ctx = {
    nodes: 0,
    deadline,
    timedOut: false,
    maxQuiescencePly: MAX_QUIESCENCE_PLY,
    undoStack: createUndoStack(),
    killer1: new Int32Array(MAX_SEARCH_PLY + 8),
    killer2: new Int32Array(MAX_SEARCH_PLY + 8),
    history: N <= 600 ? new Int32Array(2 * N * N) : null,
    scoreScratch,
    evalW
  };

  let completedDepth = 0;
  let completedScoredMoves = null;
  let pvMoveCode = 0;
  const rootUndo = ctx.undoStack[0];

  for (let depth = 1; depth <= maxDepth; depth++) {
    if (depth > 1 && performance.now() >= deadline) {
      break;
    }

    ctx.timedOut = false;
    ctx.maxQuiescencePly = Math.min(depth + MAX_QUIESCENCE_PLY, MAX_SEARCH_PLY - 1);

    const orderedRoot = rootMoves.slice();
    const rootScores = scoreMoves(orderedRoot, pvMoveCode, 0, pos, ctx);
    const currentScored = [];
    let alpha = -Infinity;
    const beta = Infinity;

    for (let i = 0; i < orderedRoot.length; i++) {
      const move = pickNextMove(orderedRoot, rootScores, i);
      const searchAlpha = (settings.weakMoveChance ?? 0) > 0
        ? -Infinity
        : (alpha === -Infinity ? -Infinity : alpha - 1);

      const movedPt = pos.board[move.from];
      const repIrrev =
        move.capLen > 0 ||
        move.promo === 1 ||
        ((movedPt === RED_MAN || movedPt === BLACK_MAN) && geo.sqToR[move.from] !== geo.sqToR[move.to]);
      const rootTwofold = repIrrev ? false : pos.hasBaseTwofold;
      makeMoveFlat(pos, move, rootUndo);
      const score = -negamax(pos, depth - 1, -beta, -searchAlpha, 1, rootTwofold, ctx);
      unmakeMoveFlat(pos, move, rootUndo);

      if (ctx.timedOut) break;

      currentScored.push({ move, score });
      if (score > alpha) alpha = score;
    }

    if (ctx.timedOut) {
      break;
    }

    completedDepth = depth;
    completedScoredMoves = currentScored;

    const bestEntry = currentScored.reduce((a, b) => (b.score > a.score ? b : a));
    pvMoveCode = encodeMoveCode(bestEntry.move.from, bestEntry.move.to, N);

    if (bestEntry.score >= FORCED_WIN_THRESHOLD) {
      break;
    }
  }

  const chosenFlatMove = completedScoredMoves
    ? selectMoveForDifficulty(completedScoredMoves, settings, rng)
    : rootMoves[Math.floor(rng() * rootMoves.length)];

  return {
    move: flatMoveToEngineMove(chosenFlatMove, geo),
    depthReached: completedDepth,
    positionsSearched: ctx.nodes,
    timeMs: performance.now() - startTime
  };
}
