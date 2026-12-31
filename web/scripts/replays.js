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
export const MAX_ENCODED_PAYLOAD_LENGTH = 64 * 1024;
export const MAX_REPLAY_BOARD_SIZE = 20;
export const MAX_REPLAY_BOARD_LAYERS = 12;
export const MAX_REPLAY_MOVES = 5000;
export const MAX_REPLAY_KEYFRAMES = 16;

let activeReplayStorageKey = REPLAY_STORAGE_KEY;

export function getReplayStorageKey(title) {
  if (typeof title !== 'string' || !title.trim()) return REPLAY_STORAGE_KEY;
  const slug = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return slug ? `replays_v1_${slug}` : REPLAY_STORAGE_KEY;
}

export function setReplayStorageKey(title) {
  activeReplayStorageKey = getReplayStorageKey(title);
  return activeReplayStorageKey;
}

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

export function createReplayRecord({ size, layers, mode = 'local', forcedCaptures = false }) {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    rulesVersion: RULES_VERSION,
    size,
    layers,
    forcedCaptures: Boolean(forcedCaptures),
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

  const forcedCaptures = raw.forcedCaptures !== undefined ? Boolean(raw.forcedCaptures) : true;
  let engineState = createState(size, layers, { forcedCaptures });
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
    forcedCaptures,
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

const MODE_LIST = ['local', 'computer', 'aivai', 'online', 'shared', 'imported'];
const CUSTOM_CODE = 7;
const MAX_CUSTOM_MODE_BYTES = 64;
const MAX_CUSTOM_DRAW_BYTES = 128;

function crc16(bytes, length = bytes.length) {
  let crc = 0xffff;
  for (let i = 0; i < length; i++) {
    crc ^= bytes[i] << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function writeVarint(out, value) {
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
}

function readVarint(bytes, state) {
  let result = 0;
  let shift = 0;
  while (state.offset < bytes.length) {
    const b = bytes[state.offset++];
    result += (b & 0x7f) * (2 ** shift);
    if ((b & 0x80) === 0) return result;
    shift += 7;
    if (shift > 35) throw new Error('Invalid varint.');
  }
  throw new Error('Unexpected end of replay data.');
}

function bigIntToBytes(value) {
  if (value === 0n) return [];
  const hex = value.toString(16);
  const padded = hex.length % 2 === 0 ? hex : '0' + hex;
  const out = new Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBigInt(bytes, startOffset) {
  if (startOffset >= bytes.length) return 0n;
  let hex = '0x';
  for (let i = startOffset; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return BigInt(hex);
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) {
    throw new Error('Invalid base64url characters.');
  }
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function encodeReplayHash(replay) {
  const rulesVersion = replay?.rulesVersion ?? RULES_VERSION;
  const size = replay?.size;
  const layers = replay?.layers;
  const moves = Array.isArray(replay?.moves) ? replay.moves : [];
  if (!Number.isInteger(rulesVersion) || !SUPPORTED_RULES_VERSIONS.includes(rulesVersion)) {
    return { hash: '', tooLong: false, error: `Unsupported rules version: ${rulesVersion}.` };
  }
  if (!Number.isInteger(size) || size < 4 || size % 2 !== 0 || !Number.isInteger(layers) || layers < 1) {
    return { hash: '', tooLong: false, error: 'Invalid board dimensions.' };
  }
  if (moves.length > MAX_REPLAY_MOVES) {
    return { hash: '', tooLong: true, error: `Replay exceeds maximum move limit (${MAX_REPLAY_MOVES}).` };
  }

  const forcedCaptures = Boolean(replay?.forcedCaptures);
  let engineState = createState(size, layers, { forcedCaptures });
  const pairs = [];
  for (let i = 0; i < moves.length; i++) {
    const entry = moves[i];
    const path = Array.isArray(entry?.path) && entry.path.length > 0
      ? entry.path
      : (entry?.to ? [entry.to] : null);
    if (!entry || !path) {
      return { hash: '', tooLong: false, error: `Invalid move at turn ${i + 1}.` };
    }
    const candidates = legalMoves(engineState);
    const idx = candidates.findIndex(m => sameCoord(m.from, entry.from) && samePath(m.path, path));
    if (idx < 0) {
      return { hash: '', tooLong: false, error: `Illegal move at turn ${i + 1}.` };
    }
    pairs.push({ idx, base: candidates.length });
    engineState = applyMove(engineState, candidates[idx]);
  }

  let acc = 0n;
  for (let i = pairs.length - 1; i >= 0; i--) {
    const base = pairs[i].base;
    if (base > 1) {
      acc = acc * BigInt(base) + BigInt(pairs[i].idx);
    }
  }

  const mode = typeof replay.mode === 'string' ? replay.mode : 'local';
  const modeIdx = MODE_LIST.indexOf(mode);
  const modeCode = modeIdx >= 0 ? modeIdx : CUSTOM_CODE;

  const result = replay.result ?? null;
  let resultCode = 0;
  let customDraw = null;
  if (result && typeof result === 'object') {
    if (result.winner === 'r') resultCode = 1;
    else if (result.winner === 'b') resultCode = 2;
    else if (result.draw === 'repetition') resultCode = 3;
    else if (result.draw === 'quiet-turns') resultCode = 4;
    else if (typeof result.draw === 'string' && result.draw.length > 0) {
      resultCode = CUSTOM_CODE;
      customDraw = result.draw;
    }
  }

  const out = [];
  writeVarint(out, rulesVersion);
  writeVarint(out, (size - 4) / 2);
  writeVarint(out, layers - 1);
  out.push((modeCode & 0x07) | ((resultCode & 0x07) << 3) | (forcedCaptures ? 0 : 0x40));

  const textEncoder = new TextEncoder();
  if (modeCode === CUSTOM_CODE) {
    const modeBytes = textEncoder.encode(mode);
    if (modeBytes.length > MAX_CUSTOM_MODE_BYTES) {
      return { hash: '', tooLong: false, error: `Replay mode label exceeds ${MAX_CUSTOM_MODE_BYTES} bytes.` };
    }
    writeVarint(out, modeBytes.length);
    for (let i = 0; i < modeBytes.length; i++) out.push(modeBytes[i]);
  }
  if (resultCode === CUSTOM_CODE) {
    const drawBytes = textEncoder.encode(customDraw);
    if (drawBytes.length > MAX_CUSTOM_DRAW_BYTES) {
      return { hash: '', tooLong: false, error: `Replay result label exceeds ${MAX_CUSTOM_DRAW_BYTES} bytes.` };
    }
    writeVarint(out, drawBytes.length);
    for (let i = 0; i < drawBytes.length; i++) out.push(drawBytes[i]);
  }

  writeVarint(out, moves.length);
  const moveBytes = bigIntToBytes(acc);
  for (let i = 0; i < moveBytes.length; i++) out.push(moveBytes[i]);

  const checksum = crc16(out);
  out.push((checksum >> 8) & 0xff, checksum & 0xff);

  const hash = `#replay=${bytesToBase64Url(out)}`;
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
    const raw = base64UrlToBytes(payload);
    if (raw.length < 7) {
      return { ok: false, error: 'Truncated replay link.' };
    }
    const bodyLen = raw.length - 2;
    const expectedCrc = (raw[bodyLen] << 8) | raw[bodyLen + 1];
    if (crc16(raw, bodyLen) !== expectedCrc) {
      return { ok: false, error: 'Corrupted or truncated replay link.' };
    }
    const bytes = raw.subarray(0, bodyLen);
    const reader = { offset: 0 };

    const rulesVersion = readVarint(bytes, reader);
    if (!Number.isInteger(rulesVersion) || !SUPPORTED_RULES_VERSIONS.includes(rulesVersion)) {
      return {
        ok: false,
        error: `Unsupported rules version: ${rulesVersion ?? 'missing'} (supported: ${SUPPORTED_RULES_VERSIONS.join(', ')}).`
      };
    }

    const maxSize = Math.max(MAX_REPLAY_BOARD_SIZE, limits.maxSize || 0);
    const maxLayers = Math.max(MAX_REPLAY_BOARD_LAYERS, limits.maxLayers || 0);
    const size = readVarint(bytes, reader) * 2 + 4;
    const layers = readVarint(bytes, reader) + 1;

    if (!Number.isInteger(size) || size < 4 || size % 2 !== 0 || size > maxSize) {
      return { ok: false, error: `Invalid board size: ${size}. Size must be an even integer between 4 and ${maxSize}.` };
    }
    if (!Number.isInteger(layers) || layers < 1 || layers > maxLayers) {
      return { ok: false, error: `Invalid layer count: ${layers}. Layers must be an integer between 1 and ${maxLayers}.` };
    }

    if (reader.offset >= bytes.length) {
      return { ok: false, error: 'Truncated replay link header.' };
    }
    const flags = bytes[reader.offset++];
    const modeCode = flags & 0x07;
    const resultCode = (flags >> 3) & 0x07;
    const forcedCaptures = (flags & 0x40) === 0;

    const textDecoder = new TextDecoder();
    let mode;
    if (modeCode === CUSTOM_CODE) {
      const len = readVarint(bytes, reader);
      if (len > MAX_CUSTOM_MODE_BYTES || reader.offset + len > bytes.length) {
        return { ok: false, error: 'Invalid mode metadata in replay link.' };
      }
      mode = textDecoder.decode(bytes.subarray(reader.offset, reader.offset + len));
      reader.offset += len;
    } else if (modeCode < MODE_LIST.length) {
      mode = MODE_LIST[modeCode];
    } else {
      return { ok: false, error: 'Invalid mode metadata in replay link.' };
    }

    let result = null;
    if (resultCode === 1) result = { winner: 'r' };
    else if (resultCode === 2) result = { winner: 'b' };
    else if (resultCode === 3) result = { draw: 'repetition' };
    else if (resultCode === 4) result = { draw: 'quiet-turns' };
    else if (resultCode === CUSTOM_CODE) {
      const len = readVarint(bytes, reader);
      if (len === 0 || len > MAX_CUSTOM_DRAW_BYTES || reader.offset + len > bytes.length) {
        return { ok: false, error: 'Invalid replay result metadata.' };
      }
      result = { draw: textDecoder.decode(bytes.subarray(reader.offset, reader.offset + len)) };
      reader.offset += len;
    } else if (resultCode !== 0) {
      return { ok: false, error: 'Invalid replay result metadata.' };
    }

    const moveCount = readVarint(bytes, reader);
    if (!Number.isInteger(moveCount) || moveCount < 0 || moveCount > MAX_REPLAY_MOVES) {
      return { ok: false, error: `Replay exceeds maximum move limit (${MAX_REPLAY_MOVES}).` };
    }

    let acc = bytesToBigInt(bytes, reader.offset);
    let engineState = createState(size, layers, { forcedCaptures });
    const keyframeStep = Math.max(1, Math.ceil((moveCount + 1) / MAX_REPLAY_KEYFRAMES));
    const keyframes = new Map([[0, engineState]]);
    const validatedMoves = [];

    for (let i = 0; i < moveCount; i++) {
      const candidates = legalMoves(engineState);
      if (candidates.length === 0) {
        return { ok: false, error: `Illegal move at turn ${i + 1}.` };
      }
      const base = BigInt(candidates.length);
      let moveIdx = 0;
      if (base > 1n) {
        moveIdx = Number(acc % base);
        acc = acc / base;
      }
      const matched = candidates[moveIdx];
      validatedMoves.push(matched);
      engineState = applyMove(engineState, matched);
      if ((i + 1) % keyframeStep === 0) {
        keyframes.set(i + 1, engineState);
      }
    }

    if (acc !== 0n) {
      return { ok: false, error: 'Corrupted replay link data.' };
    }

    if (result === null) {
      const w = getWinner(engineState);
      const d = getDrawReason(engineState);
      if (w) result = { winner: w };
      else if (d) result = { draw: d };
    }

    const normalized = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      rulesVersion,
      size,
      layers,
      forcedCaptures,
      mode,
      createdAt: Date.now(),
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
  } catch (err) {
    return { ok: false, error: `Could not decode replay link: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export function exportReplayJson(replay) {
  return JSON.stringify({
    rulesVersion: replay.rulesVersion,
    size: replay.size,
    layers: replay.layers,
    forcedCaptures: Boolean(replay.forcedCaptures),
    mode: replay.mode || 'local',
    createdAt: replay.createdAt || Date.now(),
    moves: replay.moves,
    result: replay.result || null
  }, null, 2);
}

export function importReplayJson(text, limits = {}) {
  try {
    const parsed = JSON.parse(text);
    return validateReplay(parsed, limits);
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
    const raw = target.getItem(activeReplayStorageKey);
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
    target.setItem(activeReplayStorageKey, JSON.stringify(updated));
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
    target.setItem(activeReplayStorageKey, JSON.stringify(updated));
    return true;
  } catch {
    return false;
  }
}
