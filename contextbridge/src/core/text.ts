/**
 * Text utilities shared by extraction, conflict detection and the coverage check.
 *
 * Everything here is deterministic: the same Jira text and the same plan always give the same result,
 * so a coding agent (and a person) can trust and reproduce what ContextBridge reports.
 */

/** Words that carry no meaning for matching a requirement to an implementation. */
const STOPWORDS = new Set(
  (
    'a an the and or but if then else when whenever while of to in on at by for with from into onto over under as is are was were ' +
    'be been being am do does did done doing have has had having it its this that these those there here which who whom whose what ' +
    'where why how so than too very can could should would may might must shall will wont not no nor never always only also just ' +
    'any all each every some such own same other others more most less least few many much up down out off about after before again ' +
    'once both either neither via per within without between through during until unless because since though although i we you he ' +
    'she they me us him her them my our your his their its new use used uses using make makes made get gets got set sets let lets ' +
    'need needs needed able ensure ensures given user users system app application feature features support supports allow allows ' +
    'value values case cases etc eg ie yes true false null undefined none const var function return returns import export async ' +
    'await class interface type public private protected static void string number boolean try catch throw self def end fn func ' +
    'pub mut impl struct test tests expect describe tobe toequal equal assert assert_eq true false like want wants still well ' +
    'way ways thing things one ones time see now currently current already able unable whether'
  ).split(/\s+/),
);

/**
 * Words with the same meaning in requirements and code. Kept to general software vocabulary;
 * the key is the lower-case word, the value its canonical form.
 */
const CANONICAL: Record<string, string> = {
  login: 'signin', logon: 'signin', signin: 'signin', logins: 'signin', signins: 'signin',
  logout: 'signout', signout: 'signout',
  lockout: 'lock', lockouts: 'lock', locked: 'lock', locking: 'lock', locks: 'lock',
  unlocked: 'unlock', unlocking: 'unlock', unlocks: 'unlock',
  attempts: 'attempt', attempted: 'attempt', attempting: 'attempt', try: 'attempt', tries: 'attempt', tried: 'attempt',
  failed: 'fail', fails: 'fail', failure: 'fail', failures: 'fail', failing: 'fail', unsuccessful: 'fail',
  incorrect: 'fail', wrong: 'fail', invalid: 'fail',
  minutes: 'minute', mins: 'minute',
  seconds: 'second', secs: 'second', sec: 'second',
  hours: 'hour', hrs: 'hour', hr: 'hour',
  milliseconds: 'millisecond', millisecond: 'millisecond', millis: 'millisecond', ms: 'millisecond',
  days: 'day', weeks: 'week',
  characters: 'character', chars: 'character', char: 'character',
  emails: 'email', emailed: 'email', emailing: 'email',
  notification: 'notify', notifications: 'notify', notified: 'notify', notifies: 'notify', notifying: 'notify',
  alert: 'notify', alerts: 'notify', alerted: 'notify',
  administrator: 'admin', administrators: 'admin', admins: 'admin',
  respond: 'response', responds: 'response', responded: 'response', responses: 'response',
  msg: 'message', messages: 'message',
  pwd: 'password', passwords: 'password', passphrase: 'password',
  counter: 'count', counters: 'count', counts: 'count', counted: 'count', counting: 'count',
  remaining: 'remain', remains: 'remain', remained: 'remain', left: 'remain',
  reveal: 'show', reveals: 'show', revealed: 'show', revealing: 'show', disclose: 'show', discloses: 'show',
  disclosed: 'show', expose: 'show', exposes: 'show', exposed: 'show', display: 'show', displays: 'show',
  displayed: 'show', shows: 'show', shown: 'show', showing: 'show', tell: 'show', tells: 'show', told: 'show',
  registered: 'register', registration: 'register', registers: 'register',
  deleted: 'delete', deletes: 'delete', deleting: 'delete', removal: 'delete', remove: 'delete', removed: 'delete',
  removes: 'delete', erase: 'delete',
  logged: 'log', logs: 'log', logging: 'log',
  audited: 'audit', audits: 'audit', auditing: 'audit',
  successful: 'success', succeeded: 'success', succeeds: 'success', succeed: 'success', successfully: 'success',
  retries: 'retry', retried: 'retry', retrying: 'retry',
  timeouts: 'timeout', expires: 'expire', expired: 'expire', expiry: 'expire', expiration: 'expire', expiring: 'expire',
  limits: 'limit', limited: 'limit', limiting: 'limit', ratelimit: 'limit',
  requests: 'request', requested: 'request',
  percent: 'percent', percentage: 'percent', pct: 'percent',
  bytes: 'byte', kilobytes: 'kb', megabytes: 'mb', gigabytes: 'gb',
};

/** Spelled-out numbers that requirements often use. */
const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90, hundred: 100,
};

interface UnitInfo {
  dim: string;
  factor: number;
}

/** Units a quantity can carry. Durations are compared in seconds, sizes in bytes. */
const UNITS: Record<string, UnitInfo> = {
  millisecond: { dim: 'duration', factor: 0.001 },
  second: { dim: 'duration', factor: 1 },
  minute: { dim: 'duration', factor: 60 },
  hour: { dim: 'duration', factor: 3600 },
  day: { dim: 'duration', factor: 86400 },
  week: { dim: 'duration', factor: 604800 },
  attempt: { dim: 'attempt', factor: 1 },
  retry: { dim: 'retry', factor: 1 },
  character: { dim: 'length', factor: 1 },
  digit: { dim: 'digit', factor: 1 },
  byte: { dim: 'size', factor: 1 },
  kb: { dim: 'size', factor: 1024 },
  mb: { dim: 'size', factor: 1024 * 1024 },
  gb: { dim: 'size', factor: 1024 * 1024 * 1024 },
  percent: { dim: 'percent', factor: 1 },
  request: { dim: 'request', factor: 1 },
  item: { dim: 'item', factor: 1 },
  result: { dim: 'result', factor: 1 },
  record: { dim: 'record', factor: 1 },
  row: { dim: 'row', factor: 1 },
};

/** Short unit spellings that only count when written right after a number ("15m", "30 s"). */
const SHORT_UNITS: Record<string, string> = { s: 'second', m: 'minute', min: 'minute', h: 'hour', d: 'day', w: 'week' };

/** Plural and verb endings, reduced so "locks", "locked" and "locking" meet. Consistency matters more than linguistics. */
function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.length > 3 && /(sh|ch|x|z)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  if (w.length > 3 && /([bdfgklmnprtz])\1$/.test(w)) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

/** Canonical forms are fixed points: "minute" stays "minute" rather than being stemmed to "minut". */
const CANONICAL_VALUES = new Set([...Object.values(CANONICAL), ...Object.keys(UNITS)]);

/** The canonical, stemmed form of one lower-case word, or '' if it carries no meaning. */
export function canonical(word: string): string {
  const w = word.toLowerCase();
  if (w.length < 2 || STOPWORDS.has(w)) return '';
  if (CANONICAL_VALUES.has(w)) return w;
  if (CANONICAL[w]) return CANONICAL[w];
  const s = stem(w);
  if (CANONICAL_VALUES.has(s)) return s;
  if (CANONICAL[s]) return CANONICAL[s];
  if (STOPWORDS.has(s)) return '';
  return s;
}

/** Splits camelCase, snake_case and kebab-case, and joins the multi-word terms ("sign in") that mean one thing. */
export function normaliseText(text: string): string {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2')
    .replace(/[_]+/g, ' ')
    .replace(/\b(sign|log)[\s-]?(in|on)\b/gi, 'signin')
    .replace(/\b(sign|log)[\s-]?out\b/gi, 'signout')
    .replace(/\be-mail/gi, 'email')
    .replace(/\block[\s-]out\b/gi, 'lockout')
    .replace(/\brate[\s-]limit/gi, 'ratelimit')
    .replace(/\btoo many requests\b/gi, 'toomanyrequests');
}

/** Words of a text, normalised but not filtered, in order. */
export function words(text: string): string[] {
  return normaliseText(text)
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

/** The meaningful canonical terms of a text, in order, with repeats. Numbers are left to extractQuantities. */
export function termList(text: string): string[] {
  const out: string[] = [];
  for (const w of words(text)) {
    if (/^\d+$/.test(w) || NUMBER_WORDS[w.toLowerCase()] !== undefined) continue;
    const c = canonical(w);
    if (c) out.push(c);
  }
  return out;
}

export function termSet(text: string): Set<string> {
  return new Set(termList(text));
}

/**
 * The words a person wrote for canonical terms: "consecutive" rather than its stem "consecutiv". Falls back to the
 * term itself when the text has no such word.
 */
export function surfaceWords(text: string, terms: string[]): string[] {
  const byTerm = new Map<string, string>();
  for (const w of words(text)) {
    const c = canonical(w);
    if (c && !byTerm.has(c)) byTerm.set(c, w.toLowerCase());
  }
  return terms.map((t) => byTerm.get(t) ?? t);
}

/** True for canonical terms that name a unit, such as minute or attempt. */
export function isUnitTerm(term: string): boolean {
  return term in UNITS;
}

export interface Quantity {
  /** The number as written. */
  value: number;
  /** Canonical unit, for example minute. */
  unit: string;
  /** What is measured: duration, attempt, length... Only quantities of one dimension compare. */
  dim: string;
  /** The value in the dimension's base unit (seconds for durations), so 15 minutes equals 900 seconds. */
  base: number;
  /** Terms between the number and its unit ("5 consecutive failed attempts" -> consecutive, fail). */
  modifiers: string[];
  /** Other terms of the same clause: what the number is about. */
  subject: string[];
  /** The text the quantity was read from, for evidence. */
  raw: string;
}

/** Turns a quantity into words: "15 minutes". */
export function formatQuantity(q: Pick<Quantity, 'value' | 'unit'>): string {
  const unit = q.unit === 'percent' ? '%' : q.value === 1 ? q.unit : `${q.unit}s`;
  return q.unit === 'percent' ? `${q.value}%` : `${q.value} ${unit}`;
}

/** True when two quantities measure the same thing in the same dimension but disagree. */
export function sameDimension(a: Quantity, b: Quantity): boolean {
  return a.dim === b.dim;
}

export function sameAmount(a: Quantity, b: Quantity): boolean {
  return a.dim === b.dim && Math.abs(a.base - b.base) <= 1e-9 * Math.max(1, Math.abs(a.base));
}

type Token =
  | { kind: 'word'; text: string; synthetic?: boolean }
  | { kind: 'number'; value: number; text: string }
  | { kind: 'punct'; text: string };

/** Splits one clause into words, numbers (with simple products such as 15 * 60 * 1000 folded) and punctuation. */
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const re = /(\d+(?:\.\d+)?(?:\s*\*\s*\d+(?:\.\d+)?)+)|(\d{1,3}(?:,\d{3})+(?!\d)|\d+(?:\.\d+)?)|([A-Za-z]+)|([^\sA-Za-z0-9])/g;
  const source = normaliseText(text);
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    if (m[1]) {
      const factors = m[1].split('*').map((f) => Number(f.trim()));
      const value = factors.reduce((p, f) => p * f, 1);
      tokens.push({ kind: 'number', value, text: m[1] });
      // 15 * 60 * 1000 is milliseconds and 15 * 60 is seconds in almost every codebase.
      if (factors.includes(1000)) tokens.push({ kind: 'word', text: 'ms', synthetic: true });
      else if (factors.includes(60) || factors.includes(3600)) tokens.push({ kind: 'word', text: 's', synthetic: true });
    } else if (m[2]) {
      tokens.push({ kind: 'number', value: Number(m[2].replace(/,/g, '')), text: m[2] });
    } else if (m[3]) {
      const n = NUMBER_WORDS[m[3].toLowerCase()];
      tokens.push(n !== undefined ? { kind: 'number', value: n, text: m[3] } : { kind: 'word', text: m[3] });
    } else if (m[4]) {
      tokens.push({ kind: 'punct', text: m[4] });
    }
  }
  return tokens;
}

/** Punctuation a unit may sit behind: "15 * time.Minute", "5 'failed' attempts". Anything else ends the search. */
const PASS_THROUGH = new Set(['*', '-', '.', "'", '"', '`']);
/** Words before a number that make it a code, not an amount: "HTTP 429", "status 404". */
const CODE_WORDS = new Set(['http', 'status', 'code', 'error', 'version', 'v', 'id', 'port', 'line', 'issue', 'ticket']);
/** Words that join two numbers into a range: "8 to 64 characters". */
const RANGE_WORDS = new Set(['to', 'and', 'or']);

function unitOf(word: string, distance: number): string | null {
  const lower = word.toLowerCase();
  if (distance === 0 && SHORT_UNITS[lower]) return SHORT_UNITS[lower];
  if (lower === '%') return 'percent';
  const c = CANONICAL[lower] ?? canonical(lower);
  return c && UNITS[c] ? c : null;
}

/**
 * Finds the numbers in a text that carry a unit, such as "15 minutes", "five failed attempts", "LOCKOUT_MS = 15 * 60 * 1000"
 * or "maxAttempts: 5". Unitless numbers are ignored: they cannot be compared safely.
 */
export function extractQuantities(text: string): Quantity[] {
  const out: Quantity[] = [];
  for (const clause of text.split(/\n|(?<=[.!?])\s+(?=[A-Z])/)) {
    const tokens = tokenize(clause);
    const clauseTerms = termList(clause);
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.kind !== 'number') continue;
      const before = tokens[i - 1];
      if (before?.kind === 'word' && CODE_WORDS.has(before.text.toLowerCase())) continue;
      // A conversion factor, not an amount: "LOCKOUT_MINUTES * 60 * 1000" or "60 * 1000 * minutes".
      const afterToken = tokens[i + 1]?.kind === 'word' && (tokens[i + 1] as { synthetic?: boolean }).synthetic ? tokens[i + 2] : tokens[i + 1];
      const isOperator = (tk?: Token) => tk?.kind === 'punct' && (tk.text === '*' || tk.text === '/');
      if (isOperator(before)) continue;
      if (isOperator(afterToken)) {
        // "15 * time.Minute" multiplies by a unit and is an amount; "15 * scale" is not.
        const k = tokens.indexOf(afterToken!);
        const next = tokens.slice(k + 1, k + 5).filter((tk): tk is Extract<Token, { kind: 'word' }> => tk.kind === 'word');
        if (!next.some((w) => unitOf(w.text, 1))) continue;
      }
      let unit: string | null = null;
      const modifiers: string[] = [];
      // 1. A unit after the number, with at most three words in between: "5 consecutive failed attempts".
      for (let j = i + 1, distance = 0; j < tokens.length && distance <= 3; j++) {
        const n = tokens[j];
        // "8 to 64 characters": the first number takes the unit of the second (step 2).
        if (n.kind === 'number') break;
        if (n.kind === 'punct') {
          if (n.text === '%') {
            unit = 'percent';
            break;
          }
          if (PASS_THROUGH.has(n.text)) continue;
          break;
        }
        const u = unitOf(n.text, distance);
        if (u) {
          unit = u;
          break;
        }
        const c = canonical(n.text);
        if (c) modifiers.push(c);
        distance++;
      }
      // 2. A range: "between 8 and 64 characters".
      if (!unit) {
        const joiner = tokens[i + 1];
        const second = tokens[i + 2];
        const after = tokens[i + 3];
        if (
          joiner &&
          second?.kind === 'number' &&
          ((joiner.kind === 'word' && RANGE_WORDS.has(joiner.text.toLowerCase())) || (joiner.kind === 'punct' && joiner.text === '-')) &&
          after?.kind === 'word'
        ) {
          unit = unitOf(after.text, 0);
        }
        modifiers.length = 0;
      }
      // 3. A unit in the name the number is assigned or compared to: "LOCKOUT_MINUTES = 15", "failedAttempts >= 5".
      if (!unit) {
        let j = i - 1;
        while (j >= 0 && tokens[j].kind === 'punct' && ['=', ':', '>', '<', '!', '('].includes(tokens[j].text)) j--;
        if (j < i - 1) {
          for (let k = j; k >= 0 && k >= j - 4 && tokens[k].kind === 'word'; k--) {
            const w = (tokens[k] as { text: string }).text.toLowerCase();
            // In names, "min" and "max" mean minimum and maximum, never minutes.
            const u = w === 'min' || w === 'm' || w === 's' || w === 'h' || w === 'd' ? null : unitOf(w, 1);
            if (u) {
              unit = u;
              break;
            }
          }
        }
      }
      if (!unit) continue;
      const info = UNITS[unit];
      const subject = clauseTerms.filter((term) => !isUnitTerm(term) && !modifiers.includes(term));
      out.push({
        value: t.value,
        unit,
        dim: info.dim,
        base: t.value * info.factor,
        modifiers,
        subject: [...new Set(subject)],
        raw: clause.trim().slice(0, 240),
      });
    }
  }
  return out;
}

/** Quoted text in a requirement, such as an exact error message, that an implementation should contain verbatim. */
export function quotedLiterals(text: string): string[] {
  const out: string[] = [];
  const re = /"([^"\n]{3,120})"|“([^”\n]{3,120})”|`([^`\n]{2,120})`/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push((m[1] ?? m[2] ?? m[3]).trim());
  return out;
}

/** Case- and spacing-insensitive form for literal matching. */
export function squash(text: string): string {
  return text.toLowerCase().replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
}

const NEGATION = /\b(not|never|no|don'?t|doesn'?t|mustn'?t|shouldn'?t|cannot|can'?t|won'?t|without|avoid|nor|stop)\b/i;
const NOT_NEGATION = /\b(no (more|less|later|longer|fewer|sooner) than|not only|no matter)\b/gi;

/** True when a statement forbids something ("must not", "never", "do not"). Limits such as "no more than" do not count. */
export function isNegative(text: string): boolean {
  return NEGATION.test(text.replace(NOT_NEGATION, ' '));
}

/**
 * The terms a prohibition forbids: for "Do not reveal how many attempts remain" -> show, attempt, remain.
 * Returns [] when the text forbids nothing.
 */
export function prohibitedTerms(text: string): string[][] {
  const clean = text.replace(NOT_NEGATION, ' ');
  const out: string[][] = [];
  const re = /\b(?:must not|mustn'?t|should not|shouldn'?t|do not|don'?t|does not|doesn'?t|never|cannot|can'?t|won'?t|will not|avoid|not|no)\b([^.;:!?\n]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    // Stop at a contrast: "do not lock by IP, lock by account" forbids only the first part.
    const clause = m[1].split(/\b(?:but|instead|rather|however)\b|,|\(/i)[0];
    // Unit words stay: in "never reveal how many attempts remain", attempts is the thing forbidden.
    const terms = [...new Set(termList(clause))];
    if (terms.length >= 2) out.push(terms);
  }
  return out;
}

/** Overlap of two term sets: the shared terms, Jaccard similarity, and the share of the smaller set that is shared. */
export function overlap(a: Iterable<string>, b: Iterable<string>): { shared: string[]; jaccard: number; coverage: number } {
  const sa = new Set(a);
  const sb = new Set(b);
  const shared = [...sa].filter((t) => sb.has(t));
  const union = new Set([...sa, ...sb]).size;
  const smaller = Math.min(sa.size, sb.size);
  return { shared, jaccard: union === 0 ? 0 : shared.length / union, coverage: smaller === 0 ? 0 : shared.length / smaller };
}

/** How far apart two amounts are: 2 for 15 and 30 minutes, 3000 for 300 ms and 15 minutes. */
export function ratio(a: Quantity, b: Quantity): number {
  const lo = Math.min(Math.abs(a.base), Math.abs(b.base));
  const hi = Math.max(Math.abs(a.base), Math.abs(b.base));
  return lo === 0 ? Infinity : hi / lo;
}

/** Splits prose into sentences, keeping list items and short lines whole. */
export function sentences(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?])\s+(?=["'(A-Z0-9])/))
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Shortens multi-line text to at most `max` characters, keeping its line breaks. */
export function clipLines(text: string, max: number): string {
  const t = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Shortens text to at most `max` characters on a word boundary. */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
