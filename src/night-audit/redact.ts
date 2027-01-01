/**
 * Replaces secrets with a marker before transcript text leaves this Mac (GOAL-2027-0066).
 * It prefers false positives: a hidden file hash costs nothing, a leaked key does.
 */
const MARK = '[secret]';

const PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g, // Anthropic, OpenAI, Stripe
  /\b(?:gh[pousr]_|github_pat_|glpat-|hf_|nvapi-|npm_|whsec_|dckr_pat_|tskey-|tk_|xox[a-z]-|sbp_|vcp_)[A-Za-z0-9_-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, // JWT
  /\b[a-f0-9]{32,}\b/gi, // hex keys; also hides file hashes
];

// name=value, "name": "value", --name value, "the password is value"
const NAMED = /((?:pass(?:word|wd|phrase|code)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credentials?|otp|totp|pin)[A-Za-z0-9_]*["'`]?\s*(?:[:=]+|\bis\b)\s*["'`]?)([^\s"'`,;)}\]]{4,})/gi;
const FLAG = /(--?(?:password|token|secret|api-key|pass)[ =])(\S{4,})/gi;
const AUTH = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g;
const URL_LOGIN = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)[^\s@/]+@/gi;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const LONG = /[A-Za-z0-9_+=-]{28,}/g;
// People describe passwords in prose, so the value can stand anywhere on the line. On such a line every token with a digit goes.
const PASSWORD_LINE = /^.*\b(?:pass(?:words?|wd|codes?|phrases?)|pins?|otps?)\b.*$/gim;
const WITH_DIGIT = /[^\s"'`,;()[\]]*\d[^\s"'`,;()[\]]*/g;
// A letter, a digit and a password symbol in one short word: a password on any line.
const STRONG = /(?<![^\s"'`,;:=()[\]])(?=[^\s"'`]*[A-Za-z])(?=[^\s"'`]*\d)(?=[^\s"'`]*[@#$%^&*!])[A-Za-z0-9@#$%^&*!_+-]{6,64}(?![A-Za-z0-9@#$%^&*!_+/.:-])/g;

/** Plain words after "token is …" are prose, not a value. Passwords get no such benefit. */
const isProse = (name: string, v: string) => !/^(pass|pin|otp|totp)/i.test(name) && /^[a-z]+[.!?]?$/.test(v);
const looksRandom = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 3;

export function redact(text: string): string {
  let t = text;
  for (const p of PATTERNS) t = t.replace(p, MARK);
  t = t.replace(URL_LOGIN, `$1${MARK}@`);
  t = t.replace(AUTH, `$1 ${MARK}`);
  t = t.replace(FLAG, `$1${MARK}`);
  t = t.replace(NAMED, (all, name: string, value: string) => (isProse(name, value) ? all : `${name}${MARK}`));
  t = t.replace(EMAIL, '[email]');
  t = t.replace(PASSWORD_LINE, line => line.replace(WITH_DIGIT, w => (w.length >= 4 ? MARK : w)));
  t = t.replace(STRONG, MARK);
  return t.replace(LONG, s => (looksRandom(s) ? MARK : s));
}

/** Redacts every string inside a JSON value. */
export function redactDeep<T>(v: T): T {
  if (typeof v === 'string') return redact(v) as T;
  if (Array.isArray(v)) return v.map(redactDeep) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x)])) as T;
  return v;
}
