/**
 * Replaces secrets with a marker before transcript text leaves this Mac (GOAL-2027-0066).
 * It prefers false positives: a hidden file hash costs nothing, a leaked key does.
 */
const MARK = '[secret]';

const KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const PATTERNS: RegExp[] = [
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g, // Anthropic, OpenAI, Stripe
  /\b(?:gh[pousr]_|github_pat_|glpat-|hf_|nvapi-|npm_|whsec_|dckr_pat_|tskey-|tk_|xox[a-z]-|sbp_|vcp_)[A-Za-z0-9_-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, // JWT
  /\b[a-f0-9]{32,}\b/gi, // hex keys; also hides file hashes
];

// A name and what stands between the name and its value: name=value, "name": "value", h['name'] = value, ("name", "value").
const SEP = String.raw`((?:\\*["'\`])?)(\]?\s*(?:[:=]+>?|\bis\b|,)\s*)`;
const NAMED = new RegExp(String.raw`((?:pass(?:word|wd|phrase|code)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credentials?|otp|totp|pin)[A-Za-z0-9_]{0,60})${SEP}`, 'gi');
const FLAG = /(--?(?:password|passphrase|token|secret|api-key|pass))((?:\\*["'`](?=\s*,))?)([ =]+|\s*,\s*)/gi;
const WORD = new RegExp(String.raw`(?<![\w-])([\w-]{4,80})${SEP}`, 'gi');
const LOGIN_HEADER = /authorization$|cookies?$|^x-.*(?:key|token|secret|auth)/i;
const PASSWORD = /^pass(?:word|wd|phrase|code)/i;
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const BASIC = /\b([Bb]asic|BASIC)\s+(?=\S*[A-Z0-9=])[A-Za-z0-9+/=_-]{8,}/g; // "basic understanding" is prose
const URL_LOGIN = /((?<![a-z0-9+.-])[a-z0-9+.-]+:\/\/[^\s:/@]*:)[^\s@/]+@/gi;
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const LONG = /[A-Za-z0-9_+=-]{28,}/g;
// People describe passwords in prose, so the value can stand anywhere on the line. On such a line every token with a digit goes.
const PASSWORD_LINE = /^.*\b(?:pass(?:words?|wd|codes?|phrases?)|pins?|otps?)\b.*$/gim;
const WITH_DIGIT = /[^\s"'`,;()[\]]*\d[^\s"'`,;()[\]]*/g;
// A letter, a digit and a password symbol in one short word: a password on any line.
const STRONG = /(?<![^\s"'`,;:=()[\]])(?=[^\s"'`]*[A-Za-z])(?=[^\s"'`]*\d)(?=[^\s"'`]*[@#$%^&*!])[A-Za-z0-9@#$%^&*!_+-]{6,64}(?![A-Za-z0-9@#$%^&*!_+/.:-])/g;

/** A plain word after "token is" is prose, not a value. After "=" or ":", and for passwords, it is a value. */
const isProse = (name: string, quote: string, sep: string, v: string) => /^\s*is\s*$/i.test(sep) && !quote && !/^(pass|pin|otp|totp)/i.test(name) && /^[a-z]+[.!?]?$/.test(v);

const OPENING = /(\\*)["'`]/y;
const DONE = /^(?:\\*["'`])?\[secret\](?:[\s,;)}\]"'`\\]|$)/; // an earlier rule hid this value
const JOIN = /\s*\+\s*(?=\\*["'`])/y; // "a" + "b"

/**
 * Finds the quote that closes a string. `level` is the number of backslashes before the opening quote:
 * 0 in plain text, 1 in JSON inside a string, 3 one level deeper. A quote with other backslashes belongs to the text.
 */
function closing(t: string, from: number, end: number, quote: string, level: number, shell: boolean): number {
  for (let i = from, run = 0; i < end; i++) {
    if (t[i] === '\\') { run++; continue; }
    if (t[i] === quote && ((shell && quote === "'" && level === 0) || (run >= level && (run - level) % (2 * (level + 1)) === 0))) return i;
    run = 0;
  }
  return -1;
}

/** Reads a value as a shell or a program does: quoted and plain parts that touch are one value. */
function valueEnd(t: string, from: number, end: number, stop: RegExp, shell: boolean, escaped: boolean): number {
  OPENING.lastIndex = from;
  const level = OPENING.exec(t)?.[1]!.length ?? 0;
  let i = from;
  while (i < end) {
    if (t.startsWith(MARK, i)) { i += MARK.length; continue; }
    let run = 0;
    while (t[i + run] === '\\') run++;
    const c = t[i + run] ?? '';
    // A quote that nothing on the line closes, before a stop: it closes text around the value.
    const edge = i + run + 1 >= end || stop.test(t[i + run + 1]!);
    if (/["'`]/.test(c) && (run === 0 || run === level || escaped)) {
      const close = closing(t, i + run + 1, end, c, run, shell);
      if (close < 0) { if (i === from) return end; if (edge) break; i += run + 1; continue; }
      i = close + 1;
      JOIN.lastIndex = i;
      if (JOIN.test(t)) i = JOIN.lastIndex;
    } else if (run && edge && /["'`]/.test(c)) break;
    else if (run) i += /["'`]/.test(c) || run % 2 ? run + 1 : run;
    else if (stop.test(c)) break;
    else i++;
  }
  return Math.min(i, end);
}

/** Replaces the value after every name that `pattern` finds. `whole` tells that the value can run to the end of the line. */
function hideValues(t: string, pattern: RegExp, o: { name?: RegExp; whole: (name: string, quote: string, quoted: boolean) => boolean; stop: RegExp; outer?: boolean }): string {
  let out = '', pos = 0;
  pattern.lastIndex = 0;
  for (let m; (m = pattern.exec(t));) {
    const [, name, quote, sep] = m as unknown as [string, string, string, string];
    const at = pattern.lastIndex;
    if (o.name && !o.name.test(name)) continue;
    OPENING.lastIndex = at;
    const open = OPENING.exec(t)?.[0] ?? '';
    if (sep.includes(',') && !(quote && open)) continue;
    if (DONE.test(t.slice(at, at + 24))) continue;
    const newline = t.indexOf('\n', at);
    const eol = newline < 0 ? t.length : newline;
    // Shells, JSON and programs read the same quotes differently, so the longest reading counts.
    const read = (from: number) => Math.max(...[false, true].flatMap(shell => [false, true].map(escaped => valueEnd(t, from, eol, o.stop, shell, escaped))));
    let end = read(at);
    if (o.whole(name, quote, !!open)) {
      end = eol;
      // -H "Cookie: a=b": the value stops where the quote before the name closes.
      const before = o.outer && !quote ? /(\\{0,8})(["'`])$/.exec(t.slice(Math.max(0, m.index - 9), m.index)) : null;
      if (before) {
        const ends = [false, true].map(shell => closing(t, at, eol, before[2]!, before[1]!.length, shell));
        if (ends.every(e => e >= 0)) {
          end = Math.max(...ends.map(e => { const after = read(e + 1); return after > e + 1 ? after : e - before[1]!.length; }));
        }
      }
    }
    const value = t.slice(at, end);
    if (!value.replace(/[\\"'`\s]/g, '') || (!open && end !== eol && value.length < 4) || isProse(name, quote, sep, value)) continue;
    out += t.slice(pos, at) + (open ? open + MARK + (closing(t, at + open.length, eol, open.at(-1)!, open.length - 1, false) >= 0 ? open : '') : MARK);
    pos = pattern.lastIndex = end;
  }
  return out + t.slice(pos);
}

const looksRandom = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 3;

export function redact(text: string): string {
  let t = text;
  t = t.replace(KEY_BLOCK, MARK);
  // Values go first: a known key format can be only a part of a value.
  t = hideValues(t, WORD, { name: LOGIN_HEADER, whole: (_, quote, quoted) => !(quote && quoted), stop: /[\s,;)}\]]/, outer: true });
  t = hideValues(t, FLAG, { whole: () => false, stop: /\s/ });
  t = hideValues(t, NAMED, { whole: (name, _, quoted) => PASSWORD.test(name) && !quoted, stop: /[\s,;)}\]]/ });
  for (const p of PATTERNS) t = t.replace(p, MARK);
  t = t.replace(URL_LOGIN, `$1${MARK}@`);
  t = t.replace(BEARER, `$1 ${MARK}`).replace(BASIC, `$1 ${MARK}`);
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
