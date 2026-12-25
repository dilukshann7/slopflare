/** What begins a comment or quoted text, or ends a statement. */
const NEXT = /--|\/\*|['"`[;]/g;
const NAME = String.raw`(?:(?:main|"main")\s*\.\s*)?(?:"((?:[^"]|"")+)"|` + '`([^`]+)`' + String.raw`|\[([^\]]+)\]|'([^']+)'|([^\s"'` + '`' + String.raw`[(;.]+))`;
const CREATE = new RegExp(String.raw`^create\s+(?:virtual\s+)?table\s+(if\s+not\s+exists\s+)?${NAME}`, 'i');
const DROP = new RegExp(String.raw`^drop\s+table\s+(?:if\s+exists\s+)?${NAME}`, 'i');
/** Outside of quotes, these mean that a statement writes although it begins with WITH, and that an INSERT may change rows that are there. */
const WRITES = /\b(?:insert|update|delete|replace into)(?=\W)/i;
const UPSERTS = /\bdo update(?=\W)/i;
const nameIn = (found: (string | undefined)[]) => (found.find(Boolean) ?? '').replace(/""/g, '"');

/** Enough of a statement to see what it does, and to what. */
const HEAD = 400;
/** https://developers.cloudflare.com/d1/platform/limits/ */
const LONGEST = 100_000;

/**
 * Reads an SQL file part by part and notes what its statements would do. It is no check of the SQL:
 * only Cloudflare can tell whether a statement works.
 */
export class SqlReader {
  statements = 0;
  /** Tables that it creates, although they may be there already. */
  readonly creates = new Set<string>();
  readonly drops = new Set<string>();
  /** Statements that change or delete what is there. */
  changes = 0;
  /** Cloudflare runs the file in a transaction of its own, and refuses another one inside. */
  transaction = false;
  /** It creates the table that Cloudflare keeps for itself. */
  reserved = false;
  /** Statements that are longer than Cloudflare takes. */
  long = 0;

  /** Half of a sign: what begins or ends a comment has two characters, and they may arrive apart. */
  private rest = '';
  /** What ends the quoted text or the comment that is being read. */
  private until = '';
  private comment = false;
  private head = '';
  private tail = '';
  /** The end of the text outside of quotes: a word may arrive in two parts. */
  private words = '';
  private writes = false;
  private upserts = false;
  /** In bytes. */
  private length = 0;

  read(part: string) {
    const text = this.rest + part;
    this.rest = '';
    for (let at = 0; at < text.length; ) {
      if (this.until) {
        const end = text.indexOf(this.until, at), to = end < 0 ? text.length : end + this.until.length;
        if (end < 0 && this.until === '*/' && text.endsWith('*')) this.rest = '*';
        if (!this.comment) this.keep(text.slice(at, to), true);
        if (end >= 0) this.until = '';
        at = to;
        continue;
      }
      NEXT.lastIndex = at;
      const found = NEXT.exec(text);
      if (!found) {
        this.rest = /[-/]$/.exec(text)?.[0] ?? '';
        return this.keep(text.slice(at, text.length - this.rest.length));
      }
      this.keep(text.slice(at, found.index));
      const [sign] = found;
      at = found.index + sign.length;
      this.comment = sign === '--' || sign === '/*';
      if (sign === ';') this.close();
      else this.until = { '--': '\n', '/*': '*/', '[': ']' }[sign] ?? sign;
      if (sign !== ';') this.keep(this.comment ? ' ' : sign);
    }
  }

  end() {
    if (!this.until) this.keep(this.rest);
    this.close(true);
  }

  private keep(part: string, quoted = false) {
    if (!this.head) part = part.trimStart();
    if (!part) return;
    // Most pieces of a long INSERT are only a comma or a quote, and no words go on across those.
    if (!quoted && /^[^\w\s]$/.test(part) && !/\w$/.test(this.words)) this.words = part;
    else if (!quoted) {
      const words = (this.words + part).replace(/\s+/g, ' ');
      this.writes ||= WRITES.test(words);
      this.upserts ||= UPSERTS.test(words);
      // The rest of a word that is cut off here must not look like a word of its own.
      this.words = words.length > 20 ? words.slice(-20).replace(/^\w+/, '_') : words;
    }
    this.length += Buffer.byteLength(part);
    if (this.head.length < HEAD) this.head += part.slice(0, HEAD - this.head.length);
    this.tail = (this.tail + part).slice(-12);
  }

  private close(last = false) {
    const { head, writes, upserts } = this;
    // The statements inside of a trigger end with a semicolon too.
    if (!last && /^create\s+(temp\w*\s+)?trigger\b/i.test(head) && !/\bend\s*$/i.test(this.tail)) return this.keep(';');
    if (this.length > LONGEST) this.long++;
    this.head = this.tail = this.words = '';
    this.writes = this.upserts = false;
    this.length = 0;
    // What is left of a trigger in which a CASE ended right before a semicolon.
    if (!head || /^end$/i.test(head.trim())) return;
    this.statements++;
    if (/^(begin|commit|rollback|savepoint|release|end\s+transaction)\b/i.test(head)) this.transaction = true;
    if (/^(delete|update|replace|alter|drop|insert\s+or\s+replace)\b/i.test(head) || (writes && /^with\b/i.test(head)) || (upserts && /^insert\b/i.test(head))) this.changes++;
    const [, exists, ...made] = head.match(CREATE) ?? [];
    const table = nameIn(made);
    if (table.toLowerCase() === '_cf_kv') this.reserved = true;
    else if (table && !exists && !this.drops.has(table)) this.creates.add(table);
    const [, ...gone] = head.match(DROP) ?? [];
    if (gone.length) this.drops.add(nameIn(gone));
  }
}
