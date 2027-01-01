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

// name=value, "name": "value", --name value, "the password is value". A quote can carry a backslash (JSON inside a string).
const NAME = String.raw`(?:pass(?:word|wd|phrase|code)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credentials?|otp|totp|pin)[A-Za-z0-9_]*\\?["'\`]?`;
const SEP = String.raw`\s*(?:[:=]+|\bis\b)\s*`;
const QUOTED = String.raw`(\\?["'\`])(?:(?!\2)(?:\\.|[^\n\\]))+\2`;
const NAMED_QUOTED = new RegExp(`(${NAME}${SEP})${QUOTED}`, 'gi');
const FLAG_QUOTED = new RegExp(String.raw`(--?(?:password|passphrase|token|secret|api-key|pass)[ =])${QUOTED}`, 'gi');
// A password or passphrase without quotes can have spaces, so the rest of the line goes.
const PASSWORD_REST = new RegExp(String.raw`(pass(?:word|wd|phrase|code)[A-Za-z0-9_]*\\?["'\`]?${SEP})(?!\\?["'\`]\[secret\])\S.*`, 'gi');
const NAMED = new RegExp(String.raw`(${NAME}(${SEP})\\?["'\`]?)([^\s"'\`,;)}\]]{4,})`, 'gi');
const FLAG = /(--?(?:password|passphrase|token|secret|api-key|pass)[ =])(\S{4,})/gi;
// The whole value of a login header, whatever the scheme.
const HEADER = /\b((?:proxy-)?authorization|(?:set-)?cookie|x-[a-z-]{0,40}(?:key|token|secret|auth)[a-z-]{0,40})(\\?["'`]?\s*[:=]\s*\\?["'`]?)[^\n"'`\\]+/gi;
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const BASIC = /\b([Bb]asic|BASIC)\s+(?=\S*[A-Z0-9=])[A-Za-z0-9+/=_-]{8,}/g; // "basic understanding" is prose
const URL_LOGIN = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)[^\s@/]+@/gi;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const LONG = /[A-Za-z0-9_+=-]{28,}/g;
// People describe passwords in prose, so the value can stand anywhere on the line. On such a line every token with a digit goes.
const PASSWORD_LINE = /^.*\b(?:pass(?:words?|wd|codes?|phrases?)|pins?|otps?)\b.*$/gim;
const WITH_DIGIT = /[^\s"'`,;()[\]]*\d[^\s"'`,;()[\]]*/g;
// A letter, a digit and a password symbol in one short word: a password on any line.
const STRONG = /(?<![^\s"'`,;:=()[\]])(?=[^\s"'`]*[A-Za-z])(?=[^\s"'`]*\d)(?=[^\s"'`]*[@#$%^&*!])[A-Za-z0-9@#$%^&*!_+-]{6,64}(?![A-Za-z0-9@#$%^&*!_+/.:-])/g;

/** A plain word after "token is" is prose, not a value. After "=" or ":", and for passwords, it is a value. */
const isProse = (name: string, sep: string, v: string) => sep.trim().toLowerCase() === 'is' && !/^(pass|pin|otp|totp)/i.test(name) && !/["'`]$/.test(name) && /^[a-z]+[.!?]?$/.test(v);
const looksRandom = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 3;

export function redact(text: string): string {
  let t = text;
  for (const p of PATTERNS) t = t.replace(p, MARK);
  t = t.replace(URL_LOGIN, `$1${MARK}@`);
  t = t.replace(HEADER, `$1$2${MARK}`);
  t = t.replace(BEARER, `$1 ${MARK}`).replace(BASIC, `$1 ${MARK}`);
  t = t.replace(FLAG_QUOTED, `$1$2${MARK}$2`).replace(NAMED_QUOTED, `$1$2${MARK}$2`);
  t = t.replace(FLAG, (all, flag: string, value: string) => (value.includes(MARK) ? all : `${flag}${MARK}`));
  t = t.replace(PASSWORD_REST, `$1${MARK}`);
  t = t.replace(NAMED, (all, name: string, sep: string, value: string) => (value.startsWith('[secret') || isProse(name, sep, value) ? all : `${name}${MARK}`));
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
