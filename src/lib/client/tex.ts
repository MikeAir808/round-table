/**
 * Equations in model answers, read by the Markdown parser itself (1.5.0-rc.3).
 *
 * rc.2 rewrote the answer's text before parsing it, turning `\( … \)`,
 * `\[ … \]` and TeX in `$ … $` into `$$ … $$`. Rewriting text before the parser
 * has seen it can change code (for example a `$$` made inside a quoted code
 * block). Now the parser recognises these delimiters itself, in the same pass
 * and by the same rules as everything else (as it already did for remark-math's
 * `$$`): a code span or code block that starts first is code, and nothing inside
 * it is read as math. The answer's text is not rewritten.
 *
 * What is math (as in rc.2):
 *   - `$$ … $$`: on its own lines, a displayed equation (also when the closing
 *     `$$` ends its last line); inside a line, inline; alone on a line, displayed.
 *   - `\[ … \]`: starting a line and running over several lines (closed by a line
 *     that ends with `\]`), a displayed equation; on one line, inline when the
 *     content is clearly TeX or it is the whole line, and displayed when alone on
 *     its line.
 *   - `\( … \)` inside a line: inline.
 *   - `$ … $` inside a line, only when it is clearly TeX: the content has a
 *     command such as `\times` or `\frac`, or `^` / `_`; it starts and ends with
 *     a non-space; and the closing `$` is not followed by a digit. Amounts such
 *     as "$5 and $10" or "~$3.157bn" never qualify.
 *   `\( … \)`, `$ … $` and inline `\[ … \]` never hold a backtick, `$$` or a link's
 *   `](` (remark-math's inline `$$ … $$` can; see the final check below).
 *
 * After parsing (finish), a few things are read again so that code reads as
 * plain Markdown reads it:
 *   - what isn't an equation after all: a displayed one never closed (still being
 *     written, or forgotten), or holding a backtick, a code fence, an HTML block,
 *     a quote of its own, or a line that plain Markdown reads as code; an inline
 *     `$$ … $$` holding a backtick; `$$` in an image's description. That part is
 *     read again, from the block before it (and any link definitions sharing its
 *     lines) to the end of the answer, with its delimiters as plain text (stand-in
 *     characters, put back afterwards);
 *   - a displayed equation right after a list item or quote line is read inside
 *     that item, and lines right after an equation that plain Markdown reads as
 *     more of the paragraph (or of a list item started inside the equation, also
 *     inside a quote or list item) are read that way.
 *   Text is adjusted only for those readings, and only to show delimiters as typed
 *   or to keep lines where plain Markdown puts them; the answer itself is never
 *   changed.
 *
 * Then a final check (codeAsPlain), wherever an equation could change what is
 * code (mayChangeCode: a displayed one not set off by blank lines, or with lines
 * Markdown could read as blocks of their own; an inline one that could hide the
 * start or end of a link, raw HTML or an autolink in a paragraph with a backtick;
 * either holding a footnote reference; also equations that only appear once a part
 * is read again) and the answer has anything code can come from: the code shown
 * (each code block and code span, footnotes included, as the page shows it) is
 * compared with the code plain Markdown shows (read by the same reader without
 * equations). If it differs (a layout the readings above don't cover), the
 * equation nearest before each difference is shown as typed instead (an inline
 * one only for a difference in its own paragraph), and the answer read again until
 * the code matches; if a few rounds don't settle it, the answer is shown as plain
 * Markdown shows it (every equation as typed). Reading again is limited to about
 * eight times the answer's length; then the final check decides.
 * An answer with lone carriage returns as line endings, or holding nearly every
 * private-use character, is not read again: equations alone on a line and text
 * after an opening `$$` are still handled, the final check applies, and if a
 * displayed equation is never closed the answer is shown as plain Markdown shows it.
 *
 * Not changed from rc.2: a fenced code block labelled `math` (```` ```math ````) is
 * typeset as an equation, as on GitHub.
 */
import { math } from 'micromark-extension-math';
import { factorySpace } from 'micromark-factory-space';
import { markdownLineEnding, markdownSpace } from 'micromark-util-character';
import type { Code, Construct, Effects, Extension, State, TokenizeContext } from 'micromark-util-types';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { mathFromMarkdown } from 'mdast-util-math';
import type { Processor } from 'unified';

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    texProbe: 'texProbe';
  }
}

/** GitHub-flavoured Markdown options used by the renderer: single tildes are not strikethrough. */
export const GFM_OPTIONS = { singleTilde: false } as const;

const TEX_SIGNAL = /\\[A-Za-z]+|[\^_]/;
const BACKSLASH = 92;
const DOLLAR = 36;
const LEFT_PAREN = 40;
const RIGHT_PAREN = 41;
const LEFT_SQUARE = 91;
const RIGHT_SQUARE = 93;

const isEnd = (code: Code) => code === null || markdownLineEnding(code);
const charOf = (code: Code) => (code === null ? '' : code === -2 ? '\t' : code === -1 ? ' ' : code < 0 ? '\n' : String.fromCharCode(code));

// ---------------------------------------------------------------------------
// Inline: \( … \) and \[ … \] (clearly TeX) on one line
// ---------------------------------------------------------------------------

/** Looks ahead: is the backslash here followed by `closer`? */
function closerProbe(closer: number): Construct {
  return {
    partial: true,
    tokenize(effects, ok, nok) {
      return (code) => {
        effects.enter('texProbe');
        effects.consume(code);
        return (next: Code) => {
          if (next !== closer) return nok(next);
          effects.consume(next);
          effects.exit('texProbe');
          return ok;
        };
      };
    },
  };
}
const closeParen = closerProbe(RIGHT_PAREN);
const closeSquare = closerProbe(RIGHT_SQUARE);

const texInline: Construct = {
  name: 'texInline',
  tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    const self = this;
    let kind = 0;
    let inner = '';
    let inData = false;
    // At the start of a line: `\[ … \]` that is the whole line is an equation even without a TeX command.
    const lineStart = self.previous === null || markdownLineEnding(self.previous);
    return start;

    function start(code: Code): State | undefined {
      effects.enter('mathText');
      effects.enter('mathTextSequence');
      effects.consume(code); // the backslash
      return open;
    }
    function open(code: Code): State | undefined {
      if (code !== LEFT_PAREN && code !== LEFT_SQUARE) return nok(code);
      kind = code;
      effects.consume(code);
      effects.exit('mathTextSequence');
      return inside;
    }
    function inside(code: Code): State | undefined {
      if (isEnd(code)) return nok(code);
      if (code === BACKSLASH) return effects.check(kind === LEFT_PAREN ? closeParen : closeSquare, closing, content)(code);
      return content(code);
    }
    function content(code: Code): State | undefined {
      if (!inData) {
        effects.enter('mathTextData');
        inData = true;
      }
      inner += charOf(code);
      effects.consume(code);
      return inside;
    }
    function closing(code: Code): State | undefined {
      // Empty, or holding `$$`, a backtick or a link's `](`: not math (an equation has none of them).
      if (!inner.trim() || inner.includes('$$') || inner.includes('`') || inner.includes('](')) return nok(code);
      if (kind === LEFT_SQUARE && !TEX_SIGNAL.test(inner) && !lineStart) return nok(code);
      effects.exit('mathTextData');
      effects.enter('mathTextSequence');
      effects.consume(code); // the backslash
      return closeBracket;
    }
    function closeBracket(code: Code): State | undefined {
      effects.consume(code); // ) or ]
      effects.exit('mathTextSequence');
      return kind === LEFT_SQUARE && !TEX_SIGNAL.test(inner) ? wholeLine : done;
    }
    /** `\[ 42 \]` without a TeX command: only as a whole line (shown displayed). */
    function wholeLine(code: Code): State | undefined {
      if (!isEnd(code)) return nok(code);
      return done(code);
    }
    function done(code: Code): State | undefined {
      effects.exit('mathText');
      return ok(code);
    }
  },
};

// ---------------------------------------------------------------------------
// Inline: $ … $, only when it is clearly TeX
// ---------------------------------------------------------------------------

const texDollar: Construct = {
  name: 'texDollar',
  previous: (code) => code !== DOLLAR,
  tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    let inner = '';
    return start;

    function start(code: Code): State | undefined {
      effects.enter('mathText');
      effects.enter('mathTextSequence');
      effects.consume(code);
      effects.exit('mathTextSequence');
      return afterOpen;
    }
    function afterOpen(code: Code): State | undefined {
      if (isEnd(code) || code === DOLLAR || markdownSpace(code)) return nok(code);
      effects.enter('mathTextData');
      return data(code);
    }
    function data(code: Code): State | undefined {
      if (isEnd(code)) return nok(code);
      if (code === DOLLAR) return closing(code);
      inner += charOf(code);
      effects.consume(code);
      return code === BACKSLASH ? escaped : data;
    }
    function escaped(code: Code): State | undefined {
      if (isEnd(code)) return nok(code);
      inner += charOf(code);
      effects.consume(code);
      return data;
    }
    function closing(code: Code): State | undefined {
      if (/\s$/.test(inner) || inner.includes('`') || inner.includes('](') || !TEX_SIGNAL.test(inner)) return nok(code);
      effects.exit('mathTextData');
      effects.enter('mathTextSequence');
      effects.consume(code);
      effects.exit('mathTextSequence');
      return after;
    }
    function after(code: Code): State | undefined {
      // `$x$$` or `$x$5`: not math (money, or something else).
      if (code === DOLLAR || (code !== null && code >= 48 && code <= 57)) return nok(code);
      effects.exit('mathText');
      return ok(code);
    }
  },
};

// ---------------------------------------------------------------------------
// Displayed: \[ … \] starting a line, over one or more lines
// ---------------------------------------------------------------------------

/** What the line ahead holds: where a closing `\]` at its end starts, and whether it has a `\]` elsewhere. */
interface LineInfo {
  closeAt: number;
  hasCloser: boolean;
  /** Only spaces before the closing `\]` (or nothing at all). */
  valueBlank: boolean;
  /** Something an equation never has: a backtick, or a ``` / ~~~ fence. Then it isn't one. */
  notTex: boolean;
}

function lineProbe(info: LineInfo): Construct {
  return {
    partial: true,
    tokenize(effects, ok) {
      const codes: Code[] = [];
      return scan;
      function scan(code: Code): State | undefined {
        if (isEnd(code)) {
          let end = codes.length;
          while (end > 0 && markdownSpace(codes[end - 1])) end--;
          info.closeAt = end >= 2 && codes[end - 2] === BACKSLASH && codes[end - 1] === RIGHT_SQUARE ? end - 2 : -1;
          info.hasCloser = codes.some((c, i) => c === BACKSLASH && codes[i + 1] === RIGHT_SQUARE);
          info.valueBlank = codes.slice(0, info.closeAt < 0 ? end : info.closeAt).every((c) => markdownSpace(c));
          const line = codes.map(charOf).join('');
          info.notTex = line.includes('`') || /^\s*~~~/.test(line);
          return ok(code);
        }
        if (!codes.length) effects.enter('texProbe');
        codes.push(code);
        effects.consume(code);
        return (next: Code) => {
          if (isEnd(next)) effects.exit('texProbe');
          return scan(next);
        };
      }
    },
  };
}

const nonLazyContinuation: Construct = {
  partial: true,
  tokenize(this: TokenizeContext, effects, ok, nok) {
    const self = this;
    return (code) => {
      if (code === null) return ok(code);
      effects.enter('lineEnding');
      effects.consume(code);
      effects.exit('lineEnding');
      return (next: Code) => (self.parser.lazy[self.now().line] ? nok(next) : ok(next));
    };
  },
};

const texDisplay: Construct = {
  name: 'texDisplay',
  concrete: true,
  tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    const self = this;
    const tail = self.events[self.events.length - 1];
    const initialSize = tail && tail[1].type === 'linePrefix' ? tail[2].sliceSerialize(tail[1], true).length : 0;
    const info: LineInfo = { closeAt: -1, hasCloser: false, valueBlank: true, notTex: false };
    const probe = lineProbe(info);
    let left = 0;
    return start;

    function start(code: Code): State | undefined {
      effects.enter('mathFlow');
      effects.enter('mathFlowFence');
      effects.enter('mathFlowFenceSequence');
      effects.consume(code); // the backslash
      return openBracket;
    }
    function openBracket(code: Code): State | undefined {
      if (code !== LEFT_SQUARE) return nok(code);
      effects.consume(code);
      effects.exit('mathFlowFenceSequence');
      effects.exit('mathFlowFence');
      return effects.check(probe, firstLine, nok);
    }
    function firstLine(code: Code): State | undefined {
      // A `\]` on the first line (`\[ x \]`, `\[x\] and more`): read inline, and shown displayed when it
      // is alone on its line, so a one-line equation never ends a list item or quote early.
      if (info.hasCloser) return nok(code);
      if (info.notTex) return nok(code);
      if (self.interrupt) return ok(code);
      return lineStart(code);
    }
    /**
     * At the content of a line (the rest of the first line, or a whole later line), its probe done.
     * Like every block that spans lines, it never backs out after its first line: what isn't an
     * equation after all (never closed; or holding a blank line, a backtick or a fence) is read
     * again after parsing (notTexFix).
     */
    function lineStart(code: Code): State | undefined {
      left = info.closeAt;
      if (left === 0) return closeFence(code);
      if (isEnd(code)) return lineEnd(code);
      effects.enter('mathFlowValue');
      return value(code);
    }
    function value(code: Code): State | undefined {
      if (left === 0) {
        effects.exit('mathFlowValue');
        return closeFence(code);
      }
      if (isEnd(code)) {
        effects.exit('mathFlowValue');
        return lineEnd(code);
      }
      if (left > 0) left--;
      effects.consume(code);
      return value;
    }
    function closeFence(code: Code): State | undefined {
      effects.enter('mathFlowFence');
      effects.enter('mathFlowFenceSequence');
      effects.consume(code); // the backslash
      return (next: Code) => {
        effects.consume(next); // ]
        effects.exit('mathFlowFenceSequence');
        return factorySpace(effects, afterClose, 'whitespace');
      };
    }
    function afterClose(code: Code): State | undefined {
      effects.exit('mathFlowFence');
      effects.exit('mathFlow');
      return ok(code);
    }
    function lineEnd(code: Code): State | undefined {
      if (code === null) return after(code);
      return effects.attempt(nonLazyContinuation, nextLine, after)(code);
    }
    function nextLine(code: Code): State | undefined {
      const probeLine = (c: Code) => effects.check(probe, lineStart, lineStart)(c);
      return initialSize ? factorySpace(effects, probeLine, 'linePrefix', initialSize + 1)(code) : probeLine(code);
    }
    function after(code: Code): State | undefined {
      // Not closed: the reading after parsing (notTexFix) shows it as typed.
      effects.exit('mathFlow');
      return ok(code);
    }
  },
};

/** The micromark extension: remark-math's `$$` syntax (no single-dollar math), plus the delimiters above. */
export function texSyntax(): Extension[] {
  return [math({ singleDollarTextMath: false }), { flow: { [BACKSLASH]: texDisplay }, text: { [BACKSLASH]: texInline, [DOLLAR]: texDollar } }];
}

// ---------------------------------------------------------------------------
// After parsing
// ---------------------------------------------------------------------------

interface MdNode {
  type: string;
  value?: string;
  meta?: string | null;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: MdNode[];
  data?: Record<string, unknown>;
}

const startOf = (n: MdNode) => n.position?.start.offset ?? -1;
const endOf = (n: MdNode) => n.position?.end.offset ?? -1;

/** A displayed-equation node, as remark-math makes them (KaTeX draws it from the `math-display` class). */
function displayMath(value: string): MdNode {
  return {
    type: 'math',
    meta: null,
    value,
    data: { hName: 'pre', hChildren: [{ type: 'element', tagName: 'code', properties: { className: ['language-math', 'math-display'] }, children: [{ type: 'text', value }] }] },
  };
}

/** Is this displayed equation closed, given its source? (`$$` blocks: a closing run at least as long; `\[`: a line ending with `\]`.) */
function closed(source: string): boolean {
  const lines = source.split('\n');
  const last = lines[lines.length - 1];
  if (/^[\s>]*\\\[/.test(lines[0])) return /\\\]\s*$/.test(last) && (lines.length > 1 || /^[\s>]*\\\[.*\S.*\\\]\s*$/.test(last));
  if (lines.length < 2) return false;
  const open = /^[\s>]*(\$+)/.exec(lines[0])?.[1].length ?? 2;
  const close = /^[\s>]*(\$+)\s*$/.exec(last);
  return !!close && close[1].length >= open;
}

/**
 * Not an equation after all: a displayed one that is never closed, or that holds a backtick, a ``` / ~~~
 * fence line, or other text no equation has (notEquationText); or an inline `$$ … $$` holding a
 * backtick. (`\( … \)`, `$ … $` and inline `\[ … \]` are never read as math with a backtick in them.)
 * `column` is where the content of the quote or list item holding it starts (Box).
 */
function notTex(node: MdNode, source: string, column: number): boolean {
  if (startOf(node) < 0) return false;
  const src = source.slice(startOf(node), endOf(node));
  if (node.type === 'inlineMath') return src.startsWith('$$') && src.includes('`');
  if (node.type !== 'math') return false;
  return !closed(src) || notEquationText(src, source, startOf(node), column);
}

/**
 * Where text starts inside the quote or list item that holds a block: how many quote markers its lines
 * start with (`depth`), and the column its content starts at once those are removed (`column`): 0 at the
 * top level and in a quote, and the column after the marker in a list item (`- ` → 2, `1. ` → 3).
 * Plain Markdown measures indentation (4 spaces or more: code) from there.
 */
interface Box {
  depth: number;
  column: number;
}
const TOP: Box = { depth: 0, column: 0 };

/** The box of a child of a block whose box is `outer`. */
function boxOf(node: MdNode, outer: Box, source: string): Box {
  if (node.type === 'blockquote') return { depth: outer.depth + 1, column: 0 };
  if (node.type === 'listItem') return { depth: outer.depth, column: itemColumn(node, source, outer.depth) };
  return outer;
}

/** The column after `text`, starting at column `from` (a tab goes to the next multiple of 4). */
function columnAfter(text: string, from = 0): number {
  let col = from;
  for (const ch of text) col = ch === '\t' ? col + 4 - (col % 4) : col + 1;
  return col;
}

/**
 * A line inside `depth` quotes as it reads inside them: up to `depth` quote markers removed (each with the
 * space after it, which may be one column of a tab), and the indentation before its text as spaces,
 * counted from where the quote's text starts (tabs reach the next multiple of 4 in the whole line).
 */
function unquote(line: string, depth: number): string {
  if (!depth) return line;
  let i = 0;
  let col = 0;
  let start = 0; // the column where the quote's text starts
  for (let d = 0; d < depth; d++) {
    let j = i;
    let c = col;
    while (line[j] === ' ' || line[j] === '\t') c = columnAfter(line[j++], c);
    if (line[j] !== '>') break;
    i = j + 1;
    col = c + 1;
    start = col + 1;
    if (line[i] === ' ') {
      i++;
      col++;
    } else if (line[i] !== '\t') start = col; // no space after the marker
  }
  let j = i;
  let c = col;
  while (line[j] === ' ' || line[j] === '\t') c = columnAfter(line[j++], c);
  return ' '.repeat(Math.max(0, c - start)) + line.slice(j);
}

/** Where a list item's content starts (in its line as it reads inside its quotes), as CommonMark sets it. */
function itemColumn(item: MdNode, source: string, depth: number): number {
  const at = startOf(item);
  if (at < 0) return 0;
  const lineStart = source.lastIndexOf('\n', at - 1) + 1;
  const lineEnd = source.indexOf('\n', at);
  const rest = source.slice(at, lineEnd < 0 ? source.length : lineEnd);
  // The markers of the items it is in (`- > - x`) count as the spaces that continue them.
  const inner = unquote(continuation(source.slice(lineStart, at)) + rest, depth);
  const offset = inner.length - rest.length; // the marker, in `inner`
  const m = offset >= 0 ? /^((?:[-+*]|\d{1,9}[.)]))([ \t]*)(\S?)/.exec(inner.slice(offset)) : null;
  if (!m) return 0;
  const afterMarker = columnAfter(inner.slice(0, offset) + m[1]);
  const spaces = columnAfter(m[2], afterMarker) - afterMarker;
  // Nothing else on the line, or 5 spaces or more (then the item holds code): one space after the marker.
  return !m[3] || spaces >= 5 ? afterMarker + 1 : afterMarker + spaces;
}

/** The start of an HTML block (CommonMark kinds 1 to 6), at the start of a line after quote markers or list markers. */
const HTML_BLOCK =
  /\n[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*<(?:script|pre|style|textarea|!--|\?|![A-Za-z]|!\[CDATA\[|\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\s/>]|$))/i;

/**
 * Text no displayed equation has (`src` runs from its opening delimiter, which is at `at` in `source`;
 * `column` is where the content of the quote or list item holding it starts): then plain Markdown reads
 * it, and what it reads may be code.
 */
function notEquationText(src: string, source: string, at: number, column: number): boolean {
  // A backtick, or a code fence line (also after a list marker: `- ~~~`).
  if (src.includes('`') || /\n[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*(```|~~~)/.test(src)) return true;
  // A list marker followed by 5 spaces or a tab: a code block in a list item.
  if (/\n[ \t>]*(?:[-+*]|\d{1,9}[.)])( {5}|\t)/.test(src)) return true;
  // A line that starts an HTML block (`<div`, `<!--`, …; `< 0` does not): plain Markdown reads raw HTML.
  if (HTML_BLOCK.test(src)) return true;
  const openLine = source.slice(source.lastIndexOf('\n', at - 1) + 1, at);
  const depth = (openLine.match(/>/g) ?? []).length;
  let afterBlank = false;
  for (const line of src.split('\n').slice(1)) {
    // More quote markers than the equation's own quote: a quote, not part of an equation.
    if ((/^[ \t>]*/.exec(line)![0].match(/>/g) ?? []).length > depth) return true;
    const content = unquote(line, depth);
    if (!content.trim()) {
      afterBlank = true;
      continue;
    }
    // A blank line is fine (KaTeX shows it, as rc.2 did), but not a line after one indented 4 or more
    // from where the quote's or list item's text starts (the line's start at the top level): plain
    // Markdown reads that as a code block.
    if (afterBlank && columnAfter(/^[ \t]*/.exec(content)![0]) >= column + 4) return true;
    afterBlank = false;
  }
  return false;
}

type Parse = (text: string) => MdNode;

/**
 * How many more characters may be read again for this answer (about eight times its length), so that an
 * unusual layout costs a bounded amount of time: once this is used up nothing more is read again, and
 * the final check (codeAsPlain) shows the answer as plain Markdown reads it if its code differs.
 */
let budget = 0;

/** Blocks already read again (their positions are only about where they are in the answer): not looked at twice. */
type Done = WeakSet<MdNode>;

/**
 * Stand-ins for delimiters shown as typed while a part is read again: private-use characters that don't
 * occur in the answer (chosen for each answer, chooseStandIns), put back afterwards (asTyped, restore).
 * `$` → dollar; `\[` `\]` `\(` `\)` → backslash and open / close / paren / closeParen (as long as typed).
 */
const SI = { dollar: '\uE000', backslash: '\uE001', open: '\uE002', close: '\uE003', paren: '\uE004', closeParen: '\uE005' };

/** Picks stand-ins the answer doesn't contain. False only if it holds nearly every private-use character. */
function chooseStandIns(source: string): boolean {
  const free: string[] = [];
  for (let c = 0xe000; c <= 0xf8ff && free.length < 6; c++) if (!source.includes(String.fromCharCode(c))) free.push(String.fromCharCode(c));
  if (free.length < 6) return false;
  [SI.dollar, SI.backslash, SI.open, SI.close, SI.paren, SI.closeParen] = free;
  return true;
}

/** An edit: `len` characters at `at` (an offset into the answer) replaced with `text`. */
interface Edit {
  at: number;
  len: number;
  text: string;
}

/**
 * Edits (each as long as what it replaces) that make an equation's delimiters plain text: its opening
 * delimiter; in a displayed one, the same delimiter starting any later line inside it (a line inside one
 * has only quote markers and spaces before its text) and its closing `\]` alone on its line; in an inline one, its closing
 * delimiter too, unless `openerOnly` (as when an inline `$$` holding a backtick is read again: its
 * closing `$$` may then open the next equation, as it did before rc.3). `start` to `end`: the equation.
 */
function delimitersAsText(source: string, start: number, end: number, inline: boolean, edits: Edit[] = [], openerOnly = false): Edit[] {
  const put = (at: number, text: string) => edits.push({ at, len: text.length, text });
  const run = (at: number) => {
    let k = at;
    while (source[k] === '$') k++;
    return k - at;
  };
  const dollar = source[start] === '$';
  if (dollar) put(start, SI.dollar.repeat(run(start)));
  else put(start, SI.backslash + (source[start + 1] === '(' ? SI.paren : SI.open));
  if (inline) {
    if (openerOnly) return edits;
    let k = end;
    if (dollar) {
      while (k > start + 1 && source[k - 1] === '$') k--;
      if (k < end) put(k, SI.dollar.repeat(end - k));
    } else if (source[end - 2] === '\\') put(end - 2, SI.backslash + (source[end - 1] === ')' ? SI.closeParen : SI.close));
    return edits;
  }
  const lineRe = dollar ? /^([ \t>]*)(\${2,})/ : /^([ \t>]*)(\\\[)/;
  for (let at = source.indexOf('\n', start) + 1; at > 0 && at < end; ) {
    const lineEnd = source.indexOf('\n', at);
    const m = lineRe.exec(source.slice(at, lineEnd < 0 || lineEnd > end ? end : lineEnd));
    if (m) put(at + m[1].length, dollar ? SI.dollar.repeat(m[2].length) : SI.backslash + SI.open);
    if (lineEnd < 0) break;
    at = lineEnd + 1;
  }
  // The closing `\]`, when it is alone on its line (one that ends a line of text may close an inline `\[ … \]` there).
  const k = source.lastIndexOf('\\]', end - 1);
  if (!dollar && k > start + 1 && /^[ \t>]*$/.test(source.slice(source.lastIndexOf('\n', k - 1) + 1, k)) && closed(source.slice(start, end))) put(k, SI.backslash + SI.close);
  return edits;
}

/** `source` from `from` to `to` with these edits made (overlapping ones skipped). */
function withEdits(source: string, from: number, to: number, edits: Edit[]): string {
  edits.sort((x, y) => x.at - y.at);
  let text = '';
  let pos = from;
  for (const e of edits) {
    if (e.at < pos || e.at > to) continue;
    text += source.slice(pos, e.at) + e.text;
    pos = e.at + e.len;
  }
  return text + source.slice(pos, to);
}

/** Moves every position in this tree by `delta` (a part read on its own, back to where it is in the answer). */
function shift(node: MdNode, delta: number): void {
  if (node.position) {
    if (node.position.start.offset !== undefined) node.position.start.offset += delta;
    if (node.position.end.offset !== undefined) node.position.end.offset += delta;
  }
  node.children?.forEach((c) => shift(c, delta));
}

/**
 * A displayed equation that cuts into a paragraph with an open backtick (no blank line between): plain
 * Markdown may read the equation's line as part of a code span there, so it is not read as an equation.
 */
function cutsOpenCode(prev: MdNode | undefined, node: MdNode, source: string): boolean {
  if (!prev || node.type !== 'math' || startOf(prev) < 0) return false;
  if ((source.slice(endOf(prev), startOf(node)).match(/\n/g) ?? []).length !== 1) return false;
  const para = findParagraphEnding(prev);
  return !!para && hasText(para, (v) => v.includes('`'));
}

function findParagraphEnding(node: MdNode): MdNode | null {
  let n: MdNode | undefined = node;
  let para: MdNode | null = null;
  while (n) {
    if (n.type === 'paragraph') para = n;
    n = n.children?.[n.children.length - 1];
  }
  return para;
}

function hasText(node: MdNode, test: (v: string) => boolean): boolean {
  if (node.type === 'text' && test(node.value ?? '')) return true;
  return (node.children ?? []).some((c) => hasText(c, test));
}

/**
 * A displayed equation that starts on the line right after a list item or quote (no blank line between):
 * plain Markdown reads its lines as more of that item's paragraph, so later lines (an indented one,
 * say) still belong to the item. The equation is read inside the item instead, with the item's own
 * indentation (or quote markers), so everything after it stays where plain Markdown puts it.
 * Returns that indentation, or null.
 */
function intoItem(prev: MdNode | undefined, node: MdNode, source: string): string | null {
  if (!prev || node.type !== 'math' || (prev.type !== 'list' && prev.type !== 'blockquote') || startOf(prev) < 0) return null;
  if ((source.slice(endOf(prev), startOf(node)).match(/\n/g) ?? []).length !== 1) return null;
  const para = findParagraphEnding(prev);
  if (!para) return null;
  return continuation(source.slice(source.lastIndexOf('\n', startOf(para) - 1) + 1, startOf(para)));
}

/** List markers become spaces: the indentation that continues an item (`> - ` → `>   `). */
const continuation = (prefix: string) => prefix.replace(/(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/g, (m) => ' '.repeat(m.length));

/**
 * A `$$` display that is never closed, where a later line inside it ends with `$$` (and has no other
 * `$$`): rc.2 read the equation as closed there. Returns where that `$$` starts, or -1.
 */
function closesAtLineEnd(node: MdNode, source: string, column: number): number {
  if (node.type !== 'math' || !source.startsWith('$$', startOf(node))) return -1;
  const src = source.slice(startOf(node), endOf(node));
  if (closed(src)) return -1;
  const openLine = source.slice(source.lastIndexOf('\n', startOf(node) - 1) + 1, startOf(node));
  const depth = (openLine.match(/>/g) ?? []).length;
  let at = source.indexOf('\n', startOf(node)) + 1;
  while (at > 0 && at < endOf(node)) {
    const end = source.indexOf('\n', at);
    const line = source.slice(at, end < 0 ? endOf(node) : Math.min(end, endOf(node)));
    const trimmed = line.trimEnd();
    // Exactly `$$` after the equation's text, on a line of the equation's own quote (if any).
    const lead = /^[ \t>]*/.exec(trimmed)![0];
    if (/[^$\s]\s*\$\$$/.test(trimmed) && trimmed.split('$$').length === 2 && (lead.match(/>/g) ?? []).length === depth) {
      // Closed there, if what it then holds is an equation's text.
      const closeAt = at + trimmed.length - 2;
      return notEquationText(source.slice(startOf(node), closeAt), source, startOf(node), column) ? -1 : closeAt;
    }
    if (end < 0) break;
    at = end + 1;
  }
  return -1;
}

/**
 * Something to read again: an equation that isn't one after all, or one to read inside the item before
 * it (`into`). `column` is where the content of the quote or list item holding it starts (Box).
 */
interface Problem {
  node: MdNode;
  column: number;
  into?: string;
  image?: boolean;
}

/** Everything inside `node` to read again; `prev` is the block before `node`, if any; `box`: the quote or list item holding it. */
function findAllNotTex(node: MdNode, source: string, out: Problem[] = [], prev?: MdNode, box: Box = TOP): Problem[] {
  // An image's description is plain text: `$$` in it (which could pair up across a backtick) is read as typed.
  if (node.type === 'image' && startOf(node) >= 0 && source.slice(startOf(node), endOf(node)).includes('$$')) {
    out.push({ node, column: box.column, image: true });
    return out;
  }
  if (notTex(node, source, box.column) || cutsOpenCode(prev, node, source)) {
    out.push({ node, column: box.column });
    return out;
  }
  const into = intoItem(prev, node, source);
  if (into !== null) {
    out.push({ node, column: box.column, into });
    return out;
  }
  const inner = boxOf(node, box, source);
  (node.children ?? []).forEach((c, j, all) => findAllNotTex(c, source, out, j > 0 ? all[j - 1] : undefined, inner));
  return out;
}

/**
 * What isn't an equation after all (notTex): the top-level blocks around it are read again with its
 * opening delimiter (and, for a displayed one, the same delimiter starting any later line inside it)
 * standing in as plain text, so that part of the answer reads as it would without the equation.
 * Problems close together are read again together. The delimiters are put back as typed afterwards,
 * in text and in code alike (restore).
 */
function notTexFix(tree: MdNode, source: string, parse: Parse, depth: number, done: Done, reread: boolean): void {
  if (budget <= 0) return;
  const kids = tree.children ?? [];
  const firstBad = kids.findIndex((k, j) => !done.has(k) && findAllNotTex(k, source, [], j > 0 ? kids[j - 1] : undefined).length > 0);
  if (firstBad < 0) return;
  // Read again from the block before the first problem (its paragraph may continue into it) to the
  // end: without the equation, later lines may join earlier blocks, as plain Markdown reads them.
  let last = kids.length - 1;
  while (last > firstBad && done.has(kids[last])) last--;
  let first = firstBad > 0 && !done.has(kids[firstBad - 1]) ? firstBad - 1 : firstBad;
  // Link definitions right before it (no blank line between) are one block with it: read them again too,
  // or a following line indented 4 or more would read as code.
  while (first > 0 && kids[first - 1].type === 'definition' && !done.has(kids[first - 1]) && !/\n[ \t>]*\r?\n/.test(source.slice(endOf(kids[first - 1]), startOf(kids[first])))) first--;
  const from = source.lastIndexOf('\n', startOf(kids[first]) - 1) + 1;
  // To the end of the answer, when that is where it ends (a line of spaces in an open code block, say).
  const to = last === kids.length - 1 && tree.type === 'root' ? source.length : endOf(kids[last]);
  const edits: Edit[] = [];
  for (let k = first; k <= last; k++) {
    for (const { node, column, into, image } of findAllNotTex(kids[k], source, [], k > 0 ? kids[k - 1] : undefined)) {
      const own = startOf(node);
      if (image) {
        for (const m of source.slice(own, endOf(node)).matchAll(/\${2,}/g)) edits.push({ at: own + m.index!, len: m[0].length, text: SI.dollar.repeat(m[0].length) });
        continue;
      }
      const closeAt = into === undefined ? closesAtLineEnd(node, source, column) : -1;
      if (closeAt >= 0) {
        // `$$ … x = 1 $$`: closed by the `$$` ending a later line (as rc.2 read it). The `$$` goes on a line of its own.
        const lineStart = source.lastIndexOf('\n', own - 1) + 1;
        edits.push({ at: closeAt, len: 0, text: `\n${continuation(source.slice(lineStart, own))}` });
        continue;
      }
      if (into !== undefined) {
        // Each of its lines gets the item's indentation (or quote markers) in place of its own.
        const lineStart = source.lastIndexOf('\n', own - 1) + 1;
        const ownPrefix = source.slice(lineStart, own);
        for (let at = lineStart; at >= 0 && at < endOf(node); ) {
          const len = source.startsWith(ownPrefix, at) ? ownPrefix.length : 0;
          edits.push({ at, len, text: into });
          const next = source.indexOf('\n', at);
          at = next < 0 ? -1 : next + 1;
        }
        continue;
      }
      delimitersAsText(source, own, endOf(node), node.type === 'inlineMath', edits, true);
    }
  }
  const text = withEdits(source, from, to, edits);
  const sub = parse(text);
  finish(sub, text, parse, depth + 1, done, true, reread);
  const replaced = sub.children ?? [];
  replaced.forEach((n) => {
    done.add(n);
    shift(n, from); // where it is in the answer (near enough: only stand-ins are as long as what they replace)
  });
  kids.splice(first, last - first + 1, ...replaced);
}

/** Text with the delimiters read as plain text put back as typed. */
const asTyped = (v: string) =>
  v
    .replaceAll(SI.backslash + SI.open, '\\[')
    .replaceAll(SI.backslash + SI.close, '\\]')
    .replaceAll(SI.backslash + SI.paren, '\\(')
    .replaceAll(SI.backslash + SI.closeParen, '\\)')
    .replaceAll(SI.dollar, '$');

/** Does this text hold a stand-in? */
const hasStandIn = (v: string) => Object.values(SI).some((c) => v.includes(c));

/** Put the delimiters read as plain text back as typed, everywhere (text, code, anything with a value). */
function restore(node: MdNode): void {
  // Every text a node carries: its value, and an image's alt or title, a link's URL, a code block's language…
  const record = node as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const v = record[key];
    if (key !== 'type' && typeof v === 'string' && hasStandIn(v)) {
      record[key] = asTyped(v);
    }
  }
  node.children?.forEach(restore);
  const h = node.data?.hChildren as MdNode[] | undefined;
  h?.forEach(restore);
}

/** `$$ … $$` alone on a line inside a paragraph: a displayed equation (as rc.2 did), splitting the paragraph. */
function displayLoneMath(tree: MdNode, source: string, done: Done): void {
  for (const node of tree.children ?? []) {
    if (node.children && !done.has(node)) displayLoneMath(node, source, done);
  }
  const kids = tree.children ?? [];
  for (let i = kids.length - 1; i >= 0; i--) {
    const p = kids[i];
    if (done.has(p) || p.type !== 'paragraph' || !p.children?.length) continue;
    const parts: MdNode[] = [];
    let current: MdNode[] = [];
    const ch = p.children;
    let changed = false;
    // Which equations are alone on their line, decided before anything is split (one line break can
    // separate two of them).
    const aloneAt = ch.map((n, k) => {
      const before = ch[k - 1];
      const afterNode = ch[k + 1];
      return (
        n.type === 'inlineMath' &&
        ['$$', '\\['].includes(source.slice(startOf(n), startOf(n) + 2)) &&
        (!before || (before.type === 'text' && /(?:\n|\r)[ \t]*$/.test(before.value ?? ''))) &&
        (!afterNode || (afterNode.type === 'text' && /^[ \t]*(?:\r?\n|\r)/.test(afterNode.value ?? '')))
      );
    });
    for (let k = 0; k < ch.length; k++) {
      const n = ch[k];
      const afterNode = ch[k + 1];
      if (!aloneAt[k]) {
        current.push(n);
        continue;
      }
      changed = true;
      const last = current[current.length - 1];
      if (last?.type === 'text') last.value = (last.value ?? '').replace(/(?:\r?\n|\r)[ \t]*$/, '');
      if (current.some((c) => c.type !== 'text' || (c.value ?? '').trim())) parts.push({ type: 'paragraph', children: current });
      parts.push(displayMath(n.value ?? ''));
      current = [];
      if (afterNode?.type === 'text') afterNode.value = (afterNode.value ?? '').replace(/^[ \t]*(?:\r?\n|\r)/, '');
    }
    if (!changed) continue;
    if (current.some((c) => c.type !== 'text' || (c.value ?? '').trim())) parts.push({ type: 'paragraph', children: current });
    kids.splice(i, 1, ...parts);
  }
}

/** `$$ \frac{a}{b}` with more on later lines: the text after the opening `$$` is part of the equation (as rc.2 did). */
function metaIntoValue(node: MdNode, source: string, done: Done): void {
  if (done.has(node)) return;
  if (node.type === 'math' && node.meta && source.startsWith('$', startOf(node))) {
    // As typed (the parser reads this text with Markdown escapes applied, so it is taken from the answer).
    const line = source.slice(startOf(node), (source.indexOf('\n', startOf(node)) + 1 || source.length + 1) - 1);
    const typed = line.replace(/^\$+/, '').trim();
    const value = node.value ? `${typed}\n${node.value}` : typed;
    node.value = value;
    node.meta = null;
    const code = (node.data?.hChildren as MdNode[] | undefined)?.[0];
    if (code?.children?.[0]) code.children[0].value = value;
  }
  node.children?.forEach((c) => metaIntoValue(c, source, done));
}

/**
 * Plain Markdown reads a line right after `\[ … \]` or `$$ … $$` text as more of that paragraph, even
 * when it is indented by 4 or more spaces. A displayed equation ends the paragraph, which would make
 * such a line a code block. Those lines (up to the first blank line) are read as a paragraph instead,
 * so equations never create code where the answer has none.
 * Across a blank line, an indented line is code in plain Markdown too, unless a line of the equation
 * starts a list item (`- fees`), which stays open after the equation: then the lines after it are read
 * as plain Markdown reads them (also inside a quote or list item).
 * `box`: the quote or list item that `tree` is (TOP for the whole answer).
 */
function noCodeAfterMath(tree: MdNode, source: string, parse: Parse, done: Done, depth: number, reread: boolean, box: Box = TOP): void {
  const kids = tree.children ?? [];
  for (const k of kids) if (k.children && !done.has(k)) noCodeAfterMath(k, source, parse, done, depth, reread, boxOf(k, box, source));
  // Where the part read after a list item in an equation ends: before the next such part (read already),
  // so each block is read again at most once here.
  let end = kids.length;
  for (let i = kids.length - 1; i > 0; i--) {
    const code = kids[i];
    if (done.has(code)) continue;
    // The block before it ends with a displayed equation (also as the last thing in a quote or list item).
    const chain: MdNode[] = [kids[i - 1]];
    while (chain[chain.length - 1].children?.length) chain.push(chain[chain.length - 1].children!.at(-1)!);
    const before = chain[chain.length - 1];
    if (code.type !== 'code' || chain.some((n) => done.has(n)) || before.type !== 'math') continue;
    if (/^[ \t>]*(```|~~~)/.test(source.slice(source.lastIndexOf('\n', startOf(code) - 1) + 1, startOf(code) + 3))) continue; // fenced
    const gap = (source.slice(endOf(before), startOf(code)).match(/\n/g) ?? []).length;
    if (gap > 1) {
      // Code in plain Markdown too, unless a list item started inside the equation is still open.
      if (!reread || !LIST_LINE.test(source.slice(startOf(before), endOf(before)))) continue;
      let last = i;
      while (last + 1 < end && !done.has(kids[last + 1])) last++;
      end = i - 1;
      const replaced = readAfterEquation(kids[i - 1], before, code, endOf(kids[last]), box, source, parse, done, depth);
      if (!replaced) continue;
      replaced.forEach((n) => done.add(n));
      kids.splice(i, last - i + 1, ...replaced);
      continue;
    }
    const lines = (code.value ?? '').split('\n');
    const blank = lines.findIndex((l) => !l.trim());
    // As typed (tabs too), when the code block isn't inside a quote or list; else its text, re-indented.
    const typed = tree.type === 'root' ? source.slice(source.lastIndexOf('\n', startOf(code) - 1) + 1, endOf(code)).split('\n') : null;
    const headLines = typed ? typed.slice(0, blank < 0 ? typed.length : blank) : (blank < 0 ? lines : lines.slice(0, blank)).map((l) => `    ${l}`);
    const rest = blank < 0 ? [] : lines.slice(blank);
    // Read as plain Markdown reads them: lazy lines of a paragraph (after a placeholder line, removed again).
    const lineStart = source.lastIndexOf('\n', startOf(code) - 1) + 1;
    const replaced = readAfter(`x\n${headLines.join('\n')}`, parse, done, 50, lineStart - 2, (sub) => {
      const para = sub.children?.length === 1 && sub.children[0].type === 'paragraph' ? sub.children[0] : null;
      const lead = para?.children?.[0];
      if (!para || lead?.type !== 'text' || !lead.value?.startsWith('x\n')) return null;
      lead.value = lead.value.slice(2);
      if (!lead.value) para.children!.shift();
      return [para];
    });
    if (!replaced) continue;
    if (rest.some((l) => l.trim())) replaced.push({ type: 'code', value: rest.join('\n').replace(/^\n+|\n+$/g, '') });
    replaced.forEach((n) => done.add(n));
    if (chain.length === 1) {
      kids.splice(i, 1, ...replaced); // right after the equation
    } else {
      // Right after the equation, inside the same quote or list item (the rest stays where it is).
      const holder = chain[chain.length - 2];
      holder.children!.splice(holder.children!.indexOf(before) + 1, 0, ...replaced.filter((n) => n.type !== 'code'));
      kids.splice(i, 1, ...replaced.filter((n) => n.type === 'code'));
    }
  }
}

/** A line inside an equation that starts with a list marker (after any quote markers and indentation). */
const LIST_LINE = /\n[ \t>]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|\r?\n|\r?$)/;

/** A line of a block inside `box`, as it reads inside it: without its quote markers and the item's indentation. */
function insideBox(line: string, box: Box): string {
  const inner = unquote(line, box.depth);
  let col = 0;
  let k = 0;
  while (k < inner.length && col < box.column && (inner[k] === ' ' || inner[k] === '\t')) col = columnAfter(inner[k++], col);
  return ' '.repeat(Math.max(0, col - box.column)) + inner.slice(k); // a tab reaching past the item's text keeps the rest
}

/**
 * The lines from `first` (the block ending with `math`) to `end`, read as plain Markdown reads them:
 * `math` as text. Returns what then comes from `code` on (to replace `code` and the blocks after it, up
 * to `end`), or null when plain Markdown reads that part as this reading does.
 */
function readAfterEquation(first: MdNode, math: MdNode, code: MdNode, end: number, box: Box, source: string, parse: Parse, done: Done, depth: number): MdNode[] | null {
  const lines = withEquationAsText(first, math, end, box, source);
  const from = source.lastIndexOf('\n', startOf(first) - 1) + 1;
  const codeLine = (source.slice(from, startOf(code)).match(/\n/g) ?? []).length;
  const at = lines.slice(0, codeLine).reduce((n, l) => n + l.length + 1, 0);
  return readAfter(lines.join('\n'), parse, done, depth + 1, from, (sub) => {
    const picked = fromOffset(sub, at, true);
    return picked?.length ? picked : null;
  });
}

/** The lines from block `first` to offset `end`, as they read inside `box`, with `math` (in `first`) as plain text. */
function withEquationAsText(first: MdNode, math: MdNode, end: number, box: Box, source: string): string[] {
  const from = source.lastIndexOf('\n', startOf(first) - 1) + 1;
  const lines = withEdits(source, from, end, delimitersAsText(source, startOf(math), endOf(math), false)).split('\n');
  // The first line without the markers before it (the item's own `- `, say): spaces in their place.
  const prefix = source.slice(from, startOf(first));
  lines[0] = continuation(prefix) + lines[0].slice(prefix.length);
  return box === TOP ? lines : lines.map((l) => insideBox(l, box));
}


/**
 * The blocks from offset `at` on, where it falls inside a list (what the list item holds from there, then
 * what follows the list); null when it falls at the top level (`top`) or inside anything else.
 */
function fromOffset(node: MdNode, at: number, top: boolean): MdNode[] | null {
  const kids = node.children ?? [];
  const k = kids.findIndex((c) => endOf(c) > at);
  if (k < 0) return top ? null : [];
  if (startOf(kids[k]) >= at) return top ? null : kids.slice(k);
  if (kids[k].type !== 'list' && kids[k].type !== 'listItem') return null;
  const inner = fromOffset(kids[k], at, false);
  if (!inner) return null;
  const after = kids.slice(k + 1);
  // More items of the same list stay in a list.
  return [...inner, ...(node.type === 'list' && after.length ? [{ ...node, children: after }] : after)];
}

/**
 * Read a few lines on their own, and keep what `pick` takes from the result (equations alone on a line
 * shown displayed), moved by `from` to about where they are in the answer. Nothing in them is read again
 * after a list item in an equation (so this never repeats itself).
 */
function readAfter(text: string, parse: Parse, done: Done, depth: number, from: number, pick: (sub: MdNode) => MdNode[] | null): MdNode[] | null {
  if (budget <= 0) return null;
  const sub = parse(text);
  finish(sub, text, parse, depth, done, false, false);
  const picked = pick(sub);
  if (!picked) return null;
  const holder: MdNode = { type: 'root', children: picked };
  displayLoneMath(holder, text, done);
  holder.children!.forEach((n) => shift(n, from));
  return holder.children!;
}

function finish(tree: MdNode, source: string, parse: Parse, depth: number, done: Done, lone = true, reread = true): void {
  if (depth < 50) notTexFix(tree, source, parse, depth, done, reread);
  noCodeAfterMath(tree, source, parse, done, depth, reread);
  if (lone) displayLoneMath(tree, source, done);
  metaIntoValue(tree, source, done);
}

// ---------------------------------------------------------------------------
// The final check: code reads as plain Markdown reads it
// ---------------------------------------------------------------------------

/** Text that code can come from: a backtick, a `~~~` fence, a tab or 4 spaces (indented code). Without it there is no code to check. */
const CODE_MARK = /`|~~~|\t| {4}/;

/** An equation, as first read (before anything is read again): where it starts and ends, and whether it is inline. */
type Span = [start: number, end: number, inline: boolean];

/** The equations, as first read, in the order they come. */
function equationsIn(node: MdNode, out: Span[] = []): Span[] {
  if ((node.type === 'math' || node.type === 'inlineMath') && startOf(node) >= 0) out.push([startOf(node), endOf(node), node.type === 'inlineMath']);
  node.children?.forEach((c) => equationsIn(c, out));
  return out;
}

/** A line (after its indentation and quote markers) that plain Markdown may read as the start of a block of its own (a footnote too). */
const BLOCK_START = /^(?:(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)|#{1,6}(?:[ \t]|$)|```|~~~|<|(?:=+|-+)[ \t]*$|(?:[-*_][ \t]*){3,}$|\[\^[^\]]*\]:)|\|/;

/** A blank line, also inside quotes (`>` markers, each indented less than 4 spaces, and nothing else). */
const blankLine = (line: string) => /^(?: {0,3}>)*[ \t]*\r?$/.test(line);

/**
 * Can this equation change how plain Markdown reads the code in the answer?
 * - A displayed one can't when it is closed, has a blank line (or the start of a quote or list item)
 *   before it and after it, and none of its lines is blank or could start a block: then plain Markdown
 *   reads exactly its lines as one paragraph, and everything around it the same way.
 * - An inline one holds no backtick, so it can only hide the start or end of a link or image, raw HTML or
 *   an autolink (`[`, `]`, `<`, `www.`, `://`, `@`), changing how plain Markdown reads a backtick in its
 *   paragraph.
 * - Either can hide a footnote reference (`[^1]`), and so the footnote with any code in it.
 */
function mayChangeCode([start, end, inline]: Span, source: string): boolean {
  // A footnote reference inside it: plain Markdown shows that footnote (and the code in it).
  if (/\[\^/.test(source.slice(start, end))) return true;
  if (inline) {
    if (!/[<[\]@]|www\.|:\/\//i.test(source.slice(start, end))) return false;
    // Its paragraph: back to a blank line, and on to the next.
    let from = source.lastIndexOf('\n', start - 1);
    while (from > 0) {
      const prev = source.lastIndexOf('\n', from - 1);
      if (/^[ \t>]*\r?$/.test(source.slice(prev + 1, from))) break;
      from = prev;
    }
    const after = source.slice(end).search(/\n[ \t>]*\r?\n/);
    return source.slice(Math.max(from, 0), after < 0 ? source.length : end + after).includes('`');
  }
  const src = source.slice(start, end);
  // Never closed: read as plain Markdown reads it (notTexFix), unless a later line ends with `$$` (closesAtLineEnd).
  if (!closed(src) && /\n[^\n]*\$\$/.test(src)) return true;
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const depth = (source.slice(lineStart, start).match(/>/g) ?? []).length;
  for (const line of src.split('\n').slice(1)) {
    const lead = /^[ \t>]*/.exec(line)![0];
    const content = line.slice(lead.length).replace(/\r$/, '');
    // Blank, a block of its own, or a quote of its own (more quote markers than the equation's).
    if (!content || BLOCK_START.test(content) || (lead.match(/>/g) ?? []).length > depth) return true;
  }
  // The line before, unless a list item starts with the equation: plain Markdown reads the equation as more of its paragraph.
  if (lineStart > 0 && !/(?:[-+*]|\d{1,9}[.)])[ \t]*$/.test(source.slice(lineStart, start))) {
    if (!blankLine(source.slice(source.lastIndexOf('\n', lineStart - 2) + 1, lineStart - 1))) return true;
  }
  // The line after: plain Markdown reads it as more of the equation's paragraph.
  const lineEnd = source.indexOf('\n', end);
  if (lineEnd < 0) return false;
  const nextEnd = source.indexOf('\n', lineEnd + 1);
  return !blankLine(source.slice(lineEnd + 1, nextEnd < 0 ? source.length : nextEnd));
}

/** The answer with these equations' delimiters as plain text (stand-ins as long as what they replace). */
function equationsAsText(source: string, spans: Span[]): string {
  const edits: Edit[] = [];
  for (const [start, end, inline] of spans) delimitersAsText(source, start, end, inline, edits);
  return withEdits(source, 0, source.length, edits);
}

/**
 * The code a reader sees, in order, as the renderer shows it: in the answer, then in the footnotes (only
 * those referred to, in the order first referred to, each placed where it is first referred to), as
 * typed, with about where each is in the answer (Infinity: not known). Only a table row's first cells, as
 * many as its table has columns, are shown.
 */
function shownCode(tree: MdNode, typed: (v: string) => string): { value: string; at: number }[] {
  const notes = new Map<string, MdNode>();
  const collect = (n: MdNode) => {
    const id = String((n as { identifier?: string }).identifier).toUpperCase();
    if (n.type === 'footnoteDefinition' && !notes.has(id)) notes.set(id, n);
    n.children?.forEach(collect);
  };
  collect(tree);
  const order = new Map<string, number>();
  const out: { value: string; at: number }[] = [];
  let at: number | null = null; // inside a footnote: where it was first referred to
  const walk = (n: MdNode, columns = Infinity) => {
    if (n.type === 'footnoteDefinition') return;
    if (n.type === 'footnoteReference') {
      const id = String((n as { identifier?: string }).identifier).toUpperCase();
      if (!order.has(id)) order.set(id, at ?? (startOf(n) < 0 ? Infinity : startOf(n)));
    }
    // As the page shows it: a code block's text ends with a line break; a code span's line breaks are spaces.
    const value = typed(n.value ?? '');
    const shown = n.type === 'code' ? (value ? `${value}\n` : '') : value.replace(/\r?\n|\r/g, ' ');
    if (n.type === 'code' || n.type === 'inlineCode') out.push({ value: shown, at: at ?? (startOf(n) < 0 ? Infinity : startOf(n)) });
    const align = (n as { align?: unknown[] }).align;
    (n.children ?? []).slice(0, columns).forEach((c) => walk(c, n.type === 'table' && align ? align.length : Infinity));
  };
  walk(tree);
  for (const [id, ref] of order) {
    at = ref;
    notes.get(id)?.children?.forEach((c) => walk(c));
  }
  return out;
}

/**
 * The final check: the code shown must be the code plain Markdown shows (`plain` reads the answer with no
 * equations at all). The readings above keep equations typeset in the layouts that occur; if an answer
 * is laid out in a way they don't cover, the equation nearest before each difference (among those that
 * may change code) is shown as typed instead, and the answer read again, until the code matches: at
 * most 8 more readings, the last of them plain Markdown's own (every equation as typed).
 */
function codeAsPlain(tree: MdNode, source: string, whole: Parse, parse: Parse, plain: Parse, spans: Span[], typed: (v: string) => string): void {
  const plainTree = plain(source);
  const plainCode = shownCode(plainTree, (v) => v);
  const want = plainCode.map((c) => c.value);
  // Where blank lines are (paragraphs end there), and the candidates in the order they come.
  const blanks: number[] = [];
  for (const m of source.matchAll(/\n[ \t>]*\r?\n/g)) blanks.push(m.index!);
  const blankBetween = (a: number, b: number) => {
    let lo = 0;
    let hi = blanks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (blanks[mid] < a) lo = mid + 1;
      else hi = mid;
    }
    return lo < blanks.length && blanks[lo] < b;
  };
  const sorted = [...spans].sort((x, y) => x[0] - y[0]);
  const displays = sorted.filter((d) => !d[2]);
  const inlines = sorted.filter((d) => d[2]);
  /** How many of these start before `at`. */
  const countBefore = (list: Span[], at: number) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid][0] < at) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  let current = tree;
  let asText = new Set<Span>();
  for (let round = 0; ; round++) {
    const got = shownCode(current, typed);
    const differences = differencesAt(got, want, plainCode.map((c) => (Number.isFinite(c.at) ? c.at : source.length)), source.length);
    if (!differences.length) break;
    if (asText.size === spans.length || budget <= 0) {
      current = plainTree;
      break;
    }
    // For each difference, the equation nearest before it that can reach it (an inline one only within
    // its paragraph); after a few rounds, every one before the last difference; then every one.
    const nearest = (at: number) => {
      let display: Span | null = null;
      for (let k = countBefore(displays, at) - 1; k >= 0 && !display; k--) if (!asText.has(displays[k])) display = displays[k];
      let inline: Span | null = null;
      for (let k = countBefore(inlines, at) - 1; k >= 0 && !inline; k--) {
        const d = inlines[k];
        if (d[1] <= at && blankBetween(d[1], at)) break; // in an earlier paragraph (and so is every one before it)
        if (!asText.has(d)) inline = d;
      }
      return !inline || (display && display[0] > inline[0]) ? display : inline;
    };
    const next = new Set(asText);
    if (round < 3) {
      for (const at of differences) {
        const d = nearest(at);
        if (d) next.add(d);
      }
    }
    if (next.size === asText.size && round < 6) {
      const last = differences.reduce((x, y) => Math.max(x, y), 0);
      sorted.slice(0, countBefore(sorted, last)).forEach((d) => next.add(d));
    }
    asText = next.size === asText.size ? new Set(spans) : next;
    const text = equationsAsText(source, [...asText]);
    current = whole(text);
    finish(current, text, parse, 0, new WeakSet());
  }
  if (current !== tree) tree.children = current.children;
}

/**
 * Where the code shown (`got`) and plain Markdown's (`want`, starting at `wantAt`) differ: the start of
 * each code one has and the other hasn't, matched in order (a longest common subsequence). Code whose
 * position isn't known is placed at the next code both have. Empty when they are the same.
 */
function differencesAt(got: { value: string; at: number }[], want: string[], wantAt: number[], end: number): number[] {
  const n = got.length;
  const m = want.length;
  if (n === m && got.every((g, i) => g.value === want[i])) return [];
  // Too many to match up (thousands of code spans): only the first difference.
  if (n * m > 2_000_000) {
    let k = 0;
    while (k < n && k < m && got[k].value === want[k]) k++;
    return [Math.min(k < m ? wantAt[k] : end, k < n ? got[k].at : Infinity)];
  }
  const lcs = new Int32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * (m + 1) + j] = got[i].value === want[j] ? lcs[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(lcs[(i + 1) * (m + 1) + j], lcs[i * (m + 1) + j + 1]);
    }
  }
  const out: number[] = [];
  let pendingGot = false; // code shown that plain Markdown hasn't, at an unknown position
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && got[i].value === want[j]) {
      if (pendingGot) out.push(wantAt[j]);
      pendingGot = false;
      i++;
      j++;
    } else if (j < m && (i >= n || lcs[i * (m + 1) + j + 1] >= lcs[(i + 1) * (m + 1) + j])) {
      out.push(wantAt[j++]);
    } else {
      if (Number.isFinite(got[i].at)) out.push(got[i].at);
      else pendingGot = true;
      i++;
    }
  }
  if (pendingGot) out.push(end);
  return out;
}

/** The answer's link and footnote definitions, as lines that define the same labels. */
function definitionsIn(node: MdNode, links: Set<string> = new Set(), notes: Set<string> = new Set()): string[] {
  const label = (node as { label?: string }).label;
  if (node.type === 'definition' && label) links.add(`[${label}]: #`);
  if (node.type === 'footnoteDefinition' && label) notes.add(`[^${label}]: x`);
  node.children?.forEach((c) => definitionsIn(c, links, notes));
  return [...links, ...notes];
}

/**
 * A reader for parts of the answer read on their own that still knows the answer's link and footnote
 * definitions, so `[x][1]` and `[^1]` in such a part stay a link and a footnote. The definitions are read
 * first and left out of the result, and positions are those in the part.
 */
function withDefinitions(parse: Parse, definitions: string[]): Parse {
  if (!definitions.length) return parse;
  const prefix = `${definitions.join('\n')}\n\nx\n\n`;
  return (text) => {
    const sub = parse(prefix + text);
    sub.children = (sub.children ?? []).filter((n) => startOf(n) >= prefix.length);
    shift(sub, -prefix.length);
    return sub;
  };
}

/** The remark plugin: the syntax above, remark-math's tree building, and the reading after parsing. */
export function remarkTex(this: Processor) {
  // eslint-disable-next-line @typescript-eslint/no-this-alias
  const self = this;
  const data = self.data() as { micromarkExtensions?: Extension[]; fromMarkdownExtensions?: unknown[] };
  const syntax = texSyntax();
  const treeBuilding = mathFromMarkdown();
  (data.micromarkExtensions ??= []).push(...syntax);
  (data.fromMarkdownExtensions ??= []).push(treeBuilding);
  // Plain Markdown: the same reader (GitHub-flavoured, as the renderer uses it) without equations.
  const plain: Parse = (text) =>
    fromMarkdown(text, {
      extensions: (data.micromarkExtensions ?? []).filter((e) => !syntax.includes(e)),
      mdastExtensions: (data.fromMarkdownExtensions ?? []).filter((e) => e !== treeBuilding) as never,
    }) as unknown as MdNode;
  return (tree: unknown, file: { value?: unknown }) => {
    const root = tree as MdNode;
    // A byte-order mark at the start is not read (positions start after it).
    const source = String(file.value ?? '').replace(/^\uFEFF/, '');
    const equations = equationsIn(root);
    // Lines ending in a lone carriage return (one at the very end may be half of a line ending still
    // arriving), or no private-use characters left for stand-ins: nothing is read again, and the final
    // check alone keeps the code as plain Markdown reads it.
    const readAgain = !/\r(?!\n|$)/.test(source) && chooseStandIns(source);
    budget = readAgain ? 8 * source.length + 20_000 : 0;
    const whole: Parse = (text) => {
      budget -= text.length;
      return self.parse(text) as unknown as MdNode;
    };
    const parse = withDefinitions(whole, definitionsIn(root));
    if (readAgain) finish(root, source, parse, 0, new WeakSet());
    else {
      // Not read again: a displayed equation never closed would take in the rest of the answer, so then
      // the answer is shown as plain Markdown shows it. Otherwise only what needs no reading again is
      // done: equations alone on a line, text after an opening `$$` (lone carriage returns as line ends).
      const lines = source.replace(/\r\n?/g, (m) => (m.length === 2 ? m : '\n'));
      if (equations.some(([start, end, inline]) => !inline && !closed(lines.slice(start, end).replace(/\r\n/g, '\n')))) {
        root.children = plain(source).children;
        return;
      }
      displayLoneMath(root, lines, new WeakSet());
      metaIntoValue(root, lines, new WeakSet());
    }
    // What may change code: the equations as first read, and any that only appear once a part is read
    // again. If reading again was cut short (or skipped), every one of them is checked.
    const all = [...equations, ...revealedIn(root, source, new Set(equations.map((d) => d[0])))];
    const check = budget > 0 ? all.filter((d) => mayChangeCode(d, source)) : all;
    if (check.length && CODE_MARK.test(source)) codeAsPlain(root, source, whole, parse, plain, check, readAgain ? asTyped : (v) => v);
    if (readAgain) restore(root);
  };
}

/**
 * Equations in the tree that weren't there as first read (they appear once a part around them is read
 * again), placed about where they are in the answer; only those that start with a delimiter there.
 */
function revealedIn(node: MdNode, source: string, known: Set<number>, out: Span[] = []): Span[] {
  const start = startOf(node);
  const end = endOf(node);
  if ((node.type === 'math' || node.type === 'inlineMath') && start >= 0 && end <= source.length && !known.has(start)) {
    if (source[start] === '$' || (source[start] === '\\' && (source[start + 1] === '(' || source[start + 1] === '['))) out.push([start, end, node.type === 'inlineMath']);
  }
  node.children?.forEach((c) => revealedIn(c, source, known, out));
  return out;
}
