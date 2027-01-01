/** The scope columns shared by knowledge and learnings. Stored rows mix upper and lower case. */
export interface Scoped { scopeType: string | null; scopeId: string | null }

/** A row with no scope ID and no scope type (or GLOBAL in any case) applies everywhere. */
export function isGlobalScope(r: Scoped): boolean {
  return !r.scopeId && (!r.scopeType || r.scopeType.toUpperCase() === 'GLOBAL');
}

/** Comparable scope: 'global', the prefixed ID, or the bare type when a scoped row has no ID. */
export function scopeKey(r: Scoped): string {
  if (isGlobalScope(r)) return 'global';
  return r.scopeId ?? `type:${r.scopeType!.toUpperCase()}`;
}
