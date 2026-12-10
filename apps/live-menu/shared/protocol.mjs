export const ROOM_TTL_MS = 4 * 60 * 60 * 1000;
export const MAX_CLIENTS = 8;
export const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{10}$/;
export const VIEWS = ['showcase', 'ingredients', 'menu'];

export function parseChange(body, allowed) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).some((k) => !['slug', 'revision'].includes(k))
  )
    return null;
  if (!allowed.has(body.slug) || !Number.isSafeInteger(body.revision) || body.revision < 0)
    return null;
  return { slug: body.slug, revision: body.revision };
}
export function publicState(state) {
  return {
    code: state.code,
    slug: state.slug,
    revision: state.revision,
    expiresAt: state.expiresAt,
  };
}
export function canChange(state, change, hash, now = Date.now()) {
  if (!state || state.expiresAt <= now) return 404;
  if (hash !== state.controllerHash) return 403;
  if (change.revision !== state.revision) return 409;
  return 200;
}
