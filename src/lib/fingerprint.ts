/**
 * A short fingerprint of a text: its length plus a 32-bit FNV-1a hash. Used
 * to tell whether a message's text is still the version that was sent to a
 * model (Retry replaces a message's text under the same id). Pure, so the
 * server and the browser compute the same value. Not a security measure.
 */
export function textFingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${text.length.toString(36)}.${h.toString(36)}`;
}
