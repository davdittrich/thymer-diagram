// Single owner of the origin-keyed consent storage rules shared by the draw
// command (window.confirm) and the side panel (Allow/Decline banner). Declined
// consent is never stored; a blocked localStorage falls back to session memory.

export const consentKey = (origin) => `dg-consent:${origin}`;

export function hasConsent(origin, memory) {
  if (memory.has(origin)) return true; // storage may be readable yet refuse writes
  try {
    return globalThis.localStorage.getItem(consentKey(origin)) === '1';
  } catch {
    return false;
  }
}

export function rememberConsent(origin, memory) {
  memory.add(origin);
  try {
    globalThis.localStorage.setItem(consentKey(origin), '1');
  } catch {
    // session memory holds the origin instead
  }
}