import {
  createState,
  legalMoves,
  applyMove,
  winner as getWinner,
  drawReason as getDrawReason
} from './engine.js';

export const RULES_VERSION = 1;
export const SUPPORTED_RULES_VERSIONS = [1];
export const REPLAY_STORAGE_KEY = 'edrtc_replays_v1';
export const MAX_SAVED_REPLAYS = 20;
export const MAX_SHARE_HASH_LENGTH = 4000;
export const MAX_DECOMPRESSED_BYTES = 256 * 1024;
export const MAX_ENCODED_PAYLOAD_LENGTH = 64 * 1024;
export const MAX_REPLAY_BOARD_SIZE = 20;
export const MAX_REPLAY_BOARD_LAYERS = 12;
export const MAX_REPLAY_MOVES = 5000;
export const MAX_REPLAY_KEYFRAMES = 16;

function isValidCoord(coord, size, layers) {
  if (!coord || typeof coord !== 'object') return false;
  const { l, r, c } = coord;
  return (
    Number.isInteger(l) && l >= 0 && l < layers &&
    Number.isInteger(r) && r >= 0 && r < size &&
    Number.isInteger(c) && c >= 0 && c < size
  );
}

function sameCoord(a, b) {
  return a.l === b.l && a.r === b.r && a.c === b.c;
}

function samePath(pathA, pathB) {
  if (pathA.length !== pathB.length) return false;
  for (let i = 0; i < pathA.length; i++) {
    if (!sameCoord(pathA[i], pathB[i])) return false;
  }
  return true;
}

export function createReplayRecord({ size, layers, mode = 'local' }) {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    rulesVersion: RULES_VERSION,
    size,
    layers,
    mode,
    createdAt: Date.now(),
    moves: [],
    result: null
  };
}

export function validateReplay(raw, limits = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid replay data: expected an object.' };
  }

  const maxSize = Math.max(MAX_REPLAY_BOARD_SIZE, limits.maxSize || 0);
  const maxLayers = Math.max(MAX_REPLAY_BOARD_LAYERS, limits.maxLayers || 0);

  const rulesVersion = raw.rulesVersion;
  if (!Number.isInteger(rulesVersion) || !SUPPORTED_RULES_VERSIONS.includes(rulesVersion)) {
    return {
      ok: false,
      error: `Unsupported rules version: ${rulesVersion ?? 'missing'} (supported: ${SUPPORTED_RULES_VERSIONS.join(', ')}).`
    };
  }

  const { size, layers, moves } = raw;
  if (!Number.isInteger(size) || size < 4 || size % 2 !== 0 || size > maxSize) {
    return { ok: false, error: `Invalid board size: ${size}. Size must be an even integer between 4 and ${maxSize}.` };
  }
  if (!Number.isInteger(layers) || layers < 1 || layers > maxLayers) {
    return { ok: false, error: `Invalid layer count: ${layers}. Layers must be an integer between 1 and ${maxLayers}.` };
  }
  if (!Array.isArray(moves)) {
    return { ok: false, error: 'Invalid replay data: moves must be an array.' };
  }
  if (moves.length > MAX_REPLAY_MOVES) {
    return { ok: false, error: `Replay exceeds maximum move limit (${MAX_REPLAY_MOVES}).` };
  }

  let engineState = createState(size, layers);
  const keyframeStep = Math.max(1, Math.ceil((moves.length + 1) / MAX_REPLAY_KEYFRAMES));
  const keyframes = new Map([[0, engineState]]);
  const validatedMoves = [];

  for (let i = 0; i < moves.length; i++) {
    const entry = moves[i];
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: `Invalid move entry at turn ${i + 1}.` };
    }
    if (!isValidCoord(entry.from, size, layers)) {
      return { ok: false, error: `Invalid origin coordinate at turn ${i + 1}.` };
    }
    const path = Array.isArray(entry.path) && entry.path.length > 0
      ? entry.path
      : (entry.to ? [entry.to] : null);
    if (!path || !path.every(step => isValidCoord(step, size, layers))) {
      return { ok: false, error: `Invalid path coordinates at turn ${i + 1}.` };
    }

    const candidates = legalMoves(engineState);
    const matched = candidates.find(m => sameCoord(m.from, entry.from) && samePath(m.path, path));
    if (!matched) {
      return { ok: false, error: `Illegal move at turn ${i + 1}.` };
    }

    validatedMoves.push(matched);
    engineState = applyMove(engineState, matched);
    if ((i + 1) % keyframeStep === 0) {
      keyframes.set(i + 1, engineState);
    }
  }

  let result = raw.result ?? null;
  if (result !== null) {
    const validWin = typeof result === 'object' && (result.winner === 'r' || result.winner === 'b');
    const validDraw = typeof result === 'object' && typeof result.draw === 'string' && result.draw.length > 0;
    if (!validWin && !validDraw) {
      return { ok: false, error: 'Invalid replay result metadata.' };
    }
  } else {
    const w = getWinner(engineState);
    const d = getDrawReason(engineState);
    if (w) result = { winner: w };
    else if (d) result = { draw: d };
  }

  const normalized = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    rulesVersion,
    size,
    layers,
    mode: typeof raw.mode === 'string' ? raw.mode : 'imported',
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    moves: validatedMoves.map(m => ({
      from: { l: m.from.l, r: m.from.r, c: m.from.c },
      path: m.path.map(p => ({ l: p.l, r: p.r, c: p.c }))
    })),
    result
  };

  return {
    ok: true,
    replay: normalized,
    moves: validatedMoves,
    keyframes,
    keyframeStep
  };
}

export function getReplayStateAt(session, index, currentIndex = -1, currentState = null) {
  const moves = session.moves;
  const target = Math.max(0, Math.min(index, moves.length));
  if (currentState && target === currentIndex) {
    return currentState;
  }
  if (currentState && target === currentIndex + 1) {
    return applyMove(currentState, moves[currentIndex]);
  }
  const step = Math.max(1, session.keyframeStep || 1);
  const baseIdx = Math.floor(target / step) * step;
  let st = session.keyframes.get(baseIdx);
  if (!st) {
    st = session.keyframes.get(0);
    for (let i = 0; i < target; i++) {
      st = applyMove(st, moves[i]);
    }
    return st;
  }
  for (let i = baseIdx; i < target; i++) {
    st = applyMove(st, moves[i]);
  }
  return st;
}

function toCompactPayload(replay) {
  return {
    v: replay.rulesVersion,
    s: replay.size,
    l: replay.layers,
    m: replay.moves.map(mv => {
      const flat = [mv.from.l, mv.from.r, mv.from.c];
      for (const p of mv.path) {
        flat.push(p.l, p.r, p.c);
      }
      return flat;
    }),
    r: replay.result || null,
    o: replay.mode || 'local'
  };
}

function fromCompactPayload(compact) {
  if (!compact || typeof compact !== 'object') return null;
  if ('rulesVersion' in compact) return compact;
  if (!Array.isArray(compact.m)) {
    return {
      rulesVersion: compact.v,
      size: compact.s,
      layers: compact.l,
      moves: null,
      result: compact.r ?? null,
      mode: compact.o || 'shared'
    };
  }
  const moves = compact.m.map(flat => {
    if (!Array.isArray(flat) || flat.length < 6 || flat.length % 3 !== 0) return null;
    const from = { l: flat[0], r: flat[1], c: flat[2] };
    const path = [];
    for (let i = 3; i < flat.length; i += 3) {
      path.push({ l: flat[i], r: flat[i + 1], c: flat[i + 2] });
    }
    return { from, path };
  });
  return {
    rulesVersion: compact.v,
    size: compact.s,
    layers: compact.l,
    moves,
    result: compact.r ?? null,
    mode: compact.o || 'shared'
  };
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressBytes(bytes) {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function decompressBytes(bytes, maxBytes = MAX_DECOMPRESSED_BYTES) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(bytes).then(() => writer.close()).catch(() => {});
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Replay payload exceeds maximum size (${maxBytes} bytes).`);
      }
      chunks.push(value);
    }
  } finally {
    await writePromise;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function encodeReplayHash(replay) {
  const json = JSON.stringify(toCompactPayload(replay));
  const rawBytes = new TextEncoder().encode(json);
  let encoded;
  if (typeof CompressionStream !== 'undefined') {
    const compressed = await compressBytes(rawBytes);
    encoded = 'z:' + bytesToBase64Url(compressed);
  } else {
    encoded = 'j:' + bytesToBase64Url(rawBytes);
  }
  const hash = `#replay=${encoded}`;
  return {
    hash,
    tooLong: hash.length > MAX_SHARE_HASH_LENGTH
  };
}

export async function decodeReplayHash(hashStr, limits = {}) {
  if (typeof hashStr !== 'string') {
    return { ok: false, error: 'Missing replay link.' };
  }
  const idx = hashStr.indexOf('#replay=');
  const payload = idx >= 0 ? hashStr.slice(idx + '#replay='.length).trim() : hashStr.trim();
  if (!payload) {
    return { ok: false, error: 'Empty replay link.' };
  }
  if (payload.length > MAX_ENCODED_PAYLOAD_LENGTH) {
    return { ok: false, error: 'Replay link payload is too large.' };
  }
  try {
    let rawBytes;
    if (payload.startsWith('z:')) {
      if (typeof DecompressionStream === 'undefined') {
        return { ok: false, error: 'Compressed replay links are not supported in this browser.' };
      }
      rawBytes = await decompressBytes(base64UrlToBytes(payload.slice(2)));
    } else if (payload.startsWith('j:')) {
      rawBytes = base64UrlToBytes(payload.slice(2));
    } else {
      rawBytes = base64UrlToBytes(payload);
    }
    const text = new TextDecoder().decode(rawBytes);
    const parsed = JSON.parse(text);
    const expanded = fromCompactPayload(parsed);
    return validateReplay(expanded, limits);
  } catch (err) {
    return { ok: false, error: `Could not decode replay link: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export function exportReplayJson(replay) {
  return JSON.stringify({
    rulesVersion: replay.rulesVersion,
    size: replay.size,
    layers: replay.layers,
    mode: replay.mode || 'local',
    createdAt: replay.createdAt || Date.now(),
    moves: replay.moves,
    result: replay.result || null
  }, null, 2);
}

export function importReplayJson(text, limits = {}) {
  try {
    const parsed = JSON.parse(text);
    const expanded = fromCompactPayload(parsed);
    return validateReplay(expanded, limits);
  } catch (err) {
    return { ok: false, error: `Invalid replay JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadSavedReplays(storage) {
  try {
    const target = storage === undefined ? getDefaultStorage() : storage;
    if (!target) return [];
    const raw = target.getItem(REPLAY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_SAVED_REPLAYS);
  } catch {
    return [];
  }
}

export function saveReplay(replay, storage) {
  if (!replay || !Array.isArray(replay.moves) || replay.moves.length === 0) return false;
  try {
    const target = storage === undefined ? getDefaultStorage() : storage;
    if (!target) return false;
    const existing = loadSavedReplays(target);
    const filtered = existing.filter(item => item && item.id !== replay.id);
    const updated = [replay, ...filtered].slice(0, MAX_SAVED_REPLAYS);
    target.setItem(REPLAY_STORAGE_KEY, JSON.stringify(updated));
    return true;
  } catch {
    return false;
  }
}

export function deleteSavedReplay(id, storage) {
  try {
    const target = storage === undefined ? getDefaultStorage() : storage;
    if (!target) return false;
    const existing = loadSavedReplays(target);
    const updated = existing.filter(item => item && item.id !== id);
    target.setItem(REPLAY_STORAGE_KEY, JSON.stringify(updated));
    return true;
  } catch {
    return false;
  }
}
