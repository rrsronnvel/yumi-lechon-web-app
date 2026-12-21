export const TOKEN_STORAGE_KEY = "lechon_auth_token";
export const USER_STORAGE_KEY = "lechon_auth_user";
export const ACTIVE_SESSION_STORAGE_KEY = "lechon_auth_session";
export const AUTH_SESSION_CHANGED_EVENT = "lechon-auth-session-changed";

const SESSION_RECORD_PREFIX = `${ACTIVE_SESSION_STORAGE_KEY}:`;
const REJECTED_SESSION = "rejected";
const DEFAULT_TTL_MS = 12 * 60 * 60 * 1000;
const LEGACY_EXPIRY_GRACE_MS = 24 * 60 * 60 * 1000;

export interface UserProfile {
  id?: number;
  username: string;
  fullName: string;
  role: string;
  canAssignRiders?: boolean;
}

interface AuthSession {
  token: string;
  user: UserProfile;
  signedInAtLocalMs?: number;
  ttlMs?: number;
}

interface AuthState {
  session: AuthSession | null;
  rejectedByServer: boolean;
  expiredLocally?: boolean;
}

function decodeJwtPart(part: string) {
  const bytes = Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (byte) => byte.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

function readJwtTiming(token: string): { exp: number; iat?: number } | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part) && part.length % 4 !== 1)) {
    return null;
  }

  try {
    const header = decodeJwtPart(parts[0]);
    const payload = decodeJwtPart(parts[1]);
    return typeof header?.alg === "string" && !!header.alg && header.alg.toLowerCase() !== "none" &&
      typeof payload?.exp === "number" && Number.isFinite(payload.exp * 1000)
      ? { exp: payload.exp, iat: typeof payload.iat === "number" ? payload.iat : undefined }
      : null;
  } catch {
    return null;
  }
}

function tokenSignature(token: string): string {
  return token.slice(token.lastIndexOf(".") + 1);
}

export function isAuthStorageKey(key: string | null): boolean {
  return key === null || key === ACTIVE_SESSION_STORAGE_KEY || key === TOKEN_STORAGE_KEY ||
    key === USER_STORAGE_KEY || key.startsWith(SESSION_RECORD_PREFIX);
}

function parseStoredJson<T>(value: string | null): T | null {
  try {
    return JSON.parse(value ?? "null");
  } catch {
    return null;
  }
}

function hasValidProfile(user?: UserProfile | null): boolean {
  return Boolean(user && typeof user.username === "string" && user.username &&
    typeof user.fullName === "string" && typeof user.role === "string" && user.role);
}

export function readAuthState(storage: Storage = localStorage): AuthState {
  const activeSignature = storage.getItem(ACTIVE_SESSION_STORAGE_KEY);
  const legacyToken = activeSignature === null ? storage.getItem(TOKEN_STORAGE_KEY) : null;
  const signature = activeSignature ?? (legacyToken ? tokenSignature(legacyToken) : null);
  const record = signature ? storage.getItem(SESSION_RECORD_PREFIX + signature) : null;
  const legacyProfile = activeSignature === null ? storage.getItem(USER_STORAGE_KEY) : null;

  // Another tab can publish a new session while this tab reads the previous record.
  if (storage.getItem(ACTIVE_SESSION_STORAGE_KEY) !== activeSignature) return readAuthState(storage);
  if (record === REJECTED_SESSION) return { session: null, rejectedByServer: true };
  const stored = activeSignature === null
    ? { token: legacyToken, user: parseStoredJson<UserProfile>(legacyProfile) }
    : parseStoredJson<AuthSession>(record);
  const timing = typeof stored?.token === "string" ? readJwtTiming(stored.token) : null;
  if (!stored?.token || !timing || !hasValidProfile(stored.user)) {
    return { session: null, rejectedByServer: false };
  }

  const { token, user, signedInAtLocalMs, ttlMs } = stored as AuthSession;
  const now = Date.now();
  const expired = signedInAtLocalMs !== undefined && Number.isFinite(signedInAtLocalMs) &&
    ttlMs !== undefined && Number.isFinite(ttlMs) && ttlMs > 0
    ? now - signedInAtLocalMs >= Math.max(0, ttlMs - 30_000)
    : now - timing.exp * 1000 > LEGACY_EXPIRY_GRACE_MS;
  if (expired) {
    // Remove only the record read by this tab. Keep the pointer as a tombstone.
    if (activeSignature) storage.removeItem(SESSION_RECORD_PREFIX + activeSignature);
    else if (storage.getItem(TOKEN_STORAGE_KEY) === token) clearLegacySession(storage);
    return { session: null, rejectedByServer: false, expiredLocally: true };
  }

  return { session: { token, user, signedInAtLocalMs, ttlMs }, rejectedByServer: false };
}

export function readAuthSession(storage: Storage = localStorage): AuthSession | null {
  return readAuthState(storage).session;
}

function clearLegacySession(storage: Storage) {
  storage.removeItem(TOKEN_STORAGE_KEY);
  storage.removeItem(USER_STORAGE_KEY);
}

export function saveAuthSession(token: string, user: UserProfile, storage: Storage = localStorage) {
  const timing = readJwtTiming(token);
  if (!timing || !hasValidProfile(user)) throw new Error("The server returned an invalid shift session.");

  const lifetime = timing.iat === undefined ? DEFAULT_TTL_MS : (timing.exp - timing.iat) * 1000;
  const session: AuthSession = {
    token, user, signedInAtLocalMs: Date.now(),
    ttlMs: Number.isFinite(lifetime) && lifetime > 0 ? lifetime : DEFAULT_TTL_MS,
  };

  const previousToken = storage.getItem(TOKEN_STORAGE_KEY);
  const previousSignature = storage.getItem(ACTIVE_SESSION_STORAGE_KEY) ??
    (previousToken ? tokenSignature(previousToken) : null);
  const signature = tokenSignature(session.token);
  storage.setItem(SESSION_RECORD_PREFIX + signature, JSON.stringify(session));
  storage.setItem(ACTIVE_SESSION_STORAGE_KEY, signature);
  if (previousSignature && previousSignature !== signature) {
    storage.removeItem(SESSION_RECORD_PREFIX + previousSignature);
  }
  clearLegacySession(storage);
}

export function updateAuthSessionUser(token: string, user: UserProfile, storage: Storage = localStorage) {
  const current = readAuthSession(storage);
  if (current?.token !== token) return;
  // Upgrade legacy storage without assigning a new lifetime to an old token.
  const signature = tokenSignature(token);
  storage.setItem(SESSION_RECORD_PREFIX + signature, JSON.stringify({ ...current, user }));
  if (storage.getItem(ACTIVE_SESSION_STORAGE_KEY) === null && storage.getItem(TOKEN_STORAGE_KEY) === token) {
    storage.setItem(ACTIVE_SESSION_STORAGE_KEY, signature);
    clearLegacySession(storage);
  }
}

export function clearAuthSession(storage: Storage = localStorage) {
  const signature = storage.getItem(ACTIVE_SESSION_STORAGE_KEY);
  if (signature) storage.removeItem(SESSION_RECORD_PREFIX + signature);
  clearLegacySession(storage);
}

export function rejectAuthSession(requestToken: string, storage: Storage = localStorage): boolean {
  const state = readAuthState(storage);
  if (state.expiredLocally) return true;
  if (state.session?.token !== requestToken) return false;

  // Invalidate the request token's record so a concurrent login keeps its own record.
  storage.setItem(SESSION_RECORD_PREFIX + tokenSignature(requestToken), REJECTED_SESSION);
  return true;
}
