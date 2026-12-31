export const DRAW_BASE_TURNS = 80;
export const DRAW_BASE_PLAYABLE_TILES = 32;
export const DRAW_REPETITION_COUNT = 3;

export function validateBoardDimensions(size, layers) {
  if (!Number.isInteger(size) || size < 4 || size % 2 !== 0) {
    throw new Error(`Board size must be an even integer >= 4 (got ${size}).`);
  }
  if (!Number.isInteger(layers) || layers < 1) {
    throw new Error(`Board layers must be an integer >= 1 (got ${layers}).`);
  }
}

export function inBounds(size, layers, l, r, c) {
  return l >= 0 && l < layers && r >= 0 && r < size && c >= 0 && c < size;
}

export function isValidTile(l, r, c) {
  return (l + r + c) % 2 === 0;
}

export function countPlayableTiles(size, layers) {
  let playable = 0;
  for (let l = 0; l < layers; l++) {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (isValidTile(l, r, c)) playable++;
      }
    }
  }
  return playable;
}

export function quietTurnDrawLimit(size, layers) {
  const playable = countPlayableTiles(size, layers);
  return Math.round(DRAW_BASE_TURNS * Math.sqrt(playable / DRAW_BASE_PLAYABLE_TILES));
}

export function positionKey(state) {
  const { size, layers, board, currentPlayer } = state;
  let key = `${currentPlayer || ''}:`;
  for (let l = 0; l < layers; l++) {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isValidTile(l, r, c)) continue;
        const piece = board[l][r][c];
        if (!piece) {
          key += '.';
        } else if (piece.c === 'r') {
          key += piece.king ? 'R' : 'r';
        } else {
          key += piece.king ? 'B' : 'b';
        }
      }
    }
  }
  return key;
}

export function shouldPromote(color, pos, size, layers) {
  if (color === 'r') return pos.l === 0 && pos.r === 0;
  if (color === 'b') return pos.l === layers - 1 && pos.r === size - 1;
  return false;
}

function cloneBoard(board) {
  return board.map(layer =>
    layer.map(row =>
      row.map(piece => (piece ? { c: piece.c, king: Boolean(piece.king) } : null))
    )
  );
}

function getRowOffsets(piece) {
  return piece.king ? [-1, 0, 1] : [piece.c === 'r' ? -1 : 1, 0];
}

function getSingleSimpleMoves(board, size, layers, l, r, c) {
  const piece = board[l][r][c];
  if (!piece) return [];

  const results = [];
  const layerOffsets = [-1, 0, 1];
  const rowOffsets = getRowOffsets(piece);
  const colOffsets = [-1, 0, 1];

  for (const dl of layerOffsets) {
    for (const dr of rowOffsets) {
      for (const dc of colOffsets) {
        if (dl === 0 && dr === 0 && dc === 0) continue;

        const nl = l + dl;
        const nr = r + dr;
        const nc = c + dc;
        if (!inBounds(size, layers, nl, nr, nc) || !isValidTile(nl, nr, nc)) continue;

        if (!board[nl][nr][nc]) {
          const to = { l: nl, r: nr, c: nc };
          results.push({
            from: { l, r, c },
            to,
            path: [to],
            captures: []
          });
        }
      }
    }
  }

  return results;
}

function getSingleJumps(board, size, layers, l, r, c) {
  const piece = board[l][r][c];
  if (!piece) return [];

  const jumps = [];
  const layerOffsets = [-1, 0, 1];
  const rowOffsets = getRowOffsets(piece);
  const colOffsets = [-1, 0, 1];

  for (const dl of layerOffsets) {
    for (const dr of rowOffsets) {
      for (const dc of colOffsets) {
        if (dl === 0 && dr === 0 && dc === 0) continue;

        const nl = l + dl;
        const nr = r + dr;
        const nc = c + dc;
        if (!inBounds(size, layers, nl, nr, nc) || !isValidTile(nl, nr, nc)) continue;

        const target = board[nl][nr][nc];
        if (target && target.c !== piece.c) {
          const jl = nl + dl;
          const jr = nr + dr;
          const jc = nc + dc;
          if (inBounds(size, layers, jl, jr, jc) && !board[jl][jr][jc]) {
            jumps.push({
              to: { l: jl, r: jr, c: jc },
              capture: { l: nl, r: nr, c: nc }
            });
          }
        }
      }
    }
  }

  return jumps;
}

function collectJumpSequences(workingBoard, size, layers, start, current, path, captures, results, allowPartialJumps = false) {
  const piece = workingBoard[current.l][current.r][current.c];
  const nextJumps = getSingleJumps(workingBoard, size, layers, current.l, current.r, current.c);

  if (path.length > 0 && (nextJumps.length === 0 || allowPartialJumps)) {
    results.push({
      from: { ...start },
      to: { ...current },
      path: path.map(p => ({ ...p })),
      captures: captures.map(cap => ({ ...cap }))
    });
  }

  if (nextJumps.length === 0) {
    return;
  }

  for (const hop of nextJumps) {
    const cap = hop.capture;
    const land = hop.to;
    const capturedPiece = workingBoard[cap.l][cap.r][cap.c];
    const promoted = piece.king || shouldPromote(piece.c, land, size, layers);

    // Apply hop to working copy: remove captured piece immediately so it can never be jumped twice,
    // and keep current mid-jump promotion behavior (promoted piece continues jumping as a king).
    workingBoard[current.l][current.r][current.c] = null;
    workingBoard[cap.l][cap.r][cap.c] = null;
    workingBoard[land.l][land.r][land.c] = { c: piece.c, king: promoted };

    path.push(land);
    captures.push(cap);

    collectJumpSequences(workingBoard, size, layers, start, land, path, captures, results, allowPartialJumps);

    path.pop();
    captures.pop();

    workingBoard[land.l][land.r][land.c] = null;
    workingBoard[cap.l][cap.r][cap.c] = capturedPiece;
    workingBoard[current.l][current.r][current.c] = piece;
  }
}

export function createState(size, layers, options = {}) {
  validateBoardDimensions(size, layers);

  const board = Array.from({ length: layers }, () =>
    Array.from({ length: size }, () => Array(size).fill(null))
  );

  const pieceRows = Math.floor((size - 2) / 2);
  const redLayer = layers - 1;
  const blackLayer = 0;

  for (let r = size - pieceRows; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (isValidTile(redLayer, r, c)) {
        board[redLayer][r][c] = { c: 'r', king: false };
      }
    }
  }

  for (let r = 0; r < pieceRows; r++) {
    for (let c = 0; c < size; c++) {
      if (isValidTile(blackLayer, r, c)) {
        board[blackLayer][r][c] = { c: 'b', king: false };
      }
    }
  }

  const state = {
    size,
    layers,
    board,
    currentPlayer: 'r',
    turnsSinceProgress: 0,
    positionCounts: {},
    forcedCaptures: Boolean(options.forcedCaptures)
  };
  state.positionCounts[positionKey(state)] = 1;
  return state;
}

export function legalMoves(state) {
  const { size, layers, board, currentPlayer } = state;
  if (!currentPlayer) return [];

  const jumpMoves = [];
  let workingBoard = null;

  for (let l = 0; l < layers; l++) {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const piece = board[l][r][c];
        if (!piece || piece.c !== currentPlayer) continue;
        if (getSingleJumps(board, size, layers, l, r, c).length === 0) continue;

        if (!workingBoard) workingBoard = cloneBoard(board);
        const start = { l, r, c };
        collectJumpSequences(workingBoard, size, layers, start, start, [], [], jumpMoves, !state.forcedCaptures);
      }
    }
  }

  if (state.forcedCaptures && jumpMoves.length > 0) {
    return jumpMoves;
  }

  const simpleMoves = [];
  for (let l = 0; l < layers; l++) {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const piece = board[l][r][c];
        if (!piece || piece.c !== currentPlayer) continue;

        simpleMoves.push(...getSingleSimpleMoves(board, size, layers, l, r, c));
      }
    }
  }

  return jumpMoves.length > 0 ? [...jumpMoves, ...simpleMoves] : simpleMoves;
}

export function applyMove(state, move) {
  const { size, layers, currentPlayer } = state;
  const board = cloneBoard(state.board);
  const { from } = move;
  const piece = board[from.l][from.r][from.c];

  if (!piece) {
    throw new Error(`No piece at (${from.l}, ${from.r}, ${from.c}).`);
  }

  const path = Array.isArray(move.path) && move.path.length > 0 ? move.path : [move.to];
  const captures = Array.isArray(move.captures) ? move.captures : [];

  board[from.l][from.r][from.c] = null;

  for (const cap of captures) {
    board[cap.l][cap.r][cap.c] = null;
  }

  let king = Boolean(piece.king);
  for (const step of path) {
    if (!king && shouldPromote(piece.c, step, size, layers)) {
      king = true;
    }
  }

  const finalPos = path[path.length - 1];
  board[finalPos.l][finalPos.r][finalPos.c] = { c: piece.c, king };

  const promoted = !piece.king && king;
  const madeProgress = captures.length > 0 || promoted;
  const repIrreversible = madeProgress || (!piece.king && finalPos.r !== from.r);

  const nextState = {
    size,
    layers,
    board,
    currentPlayer: currentPlayer === 'r' ? 'b' : 'r',
    turnsSinceProgress: madeProgress ? 0 : (state.turnsSinceProgress ?? 0) + 1,
    positionCounts: {},
    forcedCaptures: Boolean(state.forcedCaptures)
  };

  const nextKey = positionKey(nextState);
  if (repIrreversible) {
    nextState.positionCounts[nextKey] = 1;
  } else {
    const prevCounts = state.positionCounts || {};
    for (const k in prevCounts) {
      nextState.positionCounts[k] = prevCounts[k];
    }
    nextState.positionCounts[nextKey] = (nextState.positionCounts[nextKey] || 0) + 1;
  }

  return nextState;
}

export function drawReason(state) {
  if (!state) return null;
  const counts = state.positionCounts;
  if (counts) {
    const key = positionKey(state);
    if ((counts[key] || 0) >= DRAW_REPETITION_COUNT) {
      return 'repetition';
    }
  }
  const limit = quietTurnDrawLimit(state.size, state.layers);
  if ((state.turnsSinceProgress ?? 0) >= limit) {
    return 'quiet-turns';
  }
  return null;
}

export function isDraw(state) {
  if (!state) return false;
  const reason = drawReason(state);
  if (!reason) return false;
  return winner(state) === null;
}

export function winner(state) {
  const { size, layers, board, currentPlayer } = state;
  let redCount = 0;
  let blackCount = 0;

  for (let l = 0; l < layers; l++) {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const piece = board[l][r][c];
        if (!piece) continue;
        if (piece.c === 'r') redCount++;
        else if (piece.c === 'b') blackCount++;
      }
    }
  }

  if (redCount === 0) return 'b';
  if (blackCount === 0) return 'r';

  if (currentPlayer && legalMoves(state).length === 0) {
    return currentPlayer === 'r' ? 'b' : 'r';
  }

  return null;
}
