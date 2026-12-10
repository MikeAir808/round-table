/**
 * 1.5.0-rc.2 and rc.3: the shared answer renderer (src/components/Markdown.tsx).
 *   - Equations ($$…$$, \[…\], \(…\), and single-dollar TeX) are typeset with
 *     KaTeX instead of showing \times, \mathbf{} or $$ as typed.
 *   - rc.3: the Markdown parser itself reads these delimiters (src/lib/client/tex.ts),
 *     so code is never read as math, and code everywhere reads exactly as plain
 *     Markdown reads it (checked against plain Markdown, also on random documents).
 *   - Amounts of money are never mistaken for math.
 *   - A single tilde ("~$3.157bn", "about") is shown as typed; only ~~double~~
 *     tildes strike through.
 *   - Code, links, the no-raw-HTML rule and KaTeX's safe mode are kept, and
 *     half-written answers (while streaming) never break the page.
 * Rendered to HTML in Node exactly as React renders it in the browser; no
 * model is involved. The stored answer text is not touched by any of this.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../src/components/Markdown';

const html = (text: string, streaming = false) => renderToStaticMarkup(createElement(Markdown, { text, streaming }));
/** What a reader sees: the HTML without KaTeX's hidden TeX source (the <annotation> kept for screen readers and copying). */
const visible = (h: string) =>
  h
    .replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
const count = (h: string, needle: string) => h.split(needle).length - 1;

describe('equations are typeset, not shown as TeX', () => {
  it('a $$ block with \\mathbf and \\times', () => {
    const h = html('Position size:\n\n$$\n\\mathbf{N} = 2 \\times 1.5\n$$\n\nDone.');
    expect(h).toContain('class="katex-display"');
    expect(h).toContain('<math');
    expect(h).toContain('mathvariant="bold"');
    expect(h).toContain('×');
    expect(visible(h)).not.toMatch(/\\times|\\mathbf|\$\$/);
  });

  it('$$ … $$ alone on one line is a displayed equation', () => {
    const h = html('Before.\n\n$$ x = \\frac{a}{b} \\times 100 $$\n\nAfter.');
    expect(count(h, 'class="katex-display"')).toBe(1);
    expect(visible(h)).not.toMatch(/\\frac|\$\$/);
    expect(visible(h)).toMatch(/^Before\..*After\.$/);
  });

  it('\\[ … \\] over several lines, and on one line', () => {
    const h = html('\\[\n\\text{Margin} = \\frac{N}{L}\n\\]\n\nand\n\n\\[ R = 1 - p \\]');
    expect(count(h, 'class="katex-display"')).toBe(2);
    expect(visible(h)).not.toMatch(/\\\[|\\\]|\\frac|\\text/);
  });

  it('inline \\( … \\) and inline $$ … $$ stay in the sentence', () => {
    const h = html('The ratio \\(a^2 + b^2\\) and $$c^2$$ are inline.');
    expect(h).not.toContain('katex-display');
    expect(count(h, 'class="katex"')).toBe(2);
    expect(h.startsWith('<div class="prose-rt "><p>The ratio ')).toBe(true);
  });

  it('single-dollar math only when it is clearly TeX', () => {
    const h = html('Here $\\mathbf{v} \\times 2$ is math, but $x$ stays as typed.');
    expect(count(h, 'class="katex"')).toBe(1);
    expect(visible(h)).toContain('but $x$ stays as typed.');
  });

  it('an equation KaTeX cannot read is shown as typed, in the normal text colour', () => {
    const h = html('$$\n\\frac{1}{\n$$');
    expect(h).toContain('class="katex-error"');
    expect(h).toContain('style="color:inherit"');
    expect(visible(h)).toContain('\\frac{1}{');
  });

  it('screen readers get MathML; the visual layer is hidden from them', () => {
    const h = html('$$x^2$$');
    expect(h).toContain('<span class="katex-mathml"><math');
    expect(h).toContain('class="katex-html" aria-hidden="true"');
  });
});

describe('money is never math', () => {
  const MONEY = [
    'It costs $5 to $10.',
    'Between $1,000 and $2,000, or $3 and $4.',
    'Revenue of ~$3.157bn and ~$628M, with $50M in fees.',
    'SOL at $142.50; BTC at $61,200 ($1.2T market cap).',
    'Fees: $0.25 per trade and $15/month.',
    'Escaped \\$5 and \\$10 too.',
  ];
  for (const text of MONEY) {
    it(JSON.stringify(text), () => {
      const h = html(text);
      expect(h).not.toContain('katex');
      expect(visible(h)).toBe(text.replace(/\\\$/g, '$'));
    });
  }

  it('money and equations in the same answer', () => {
    const h = html('At ~$3.157bn the stake is $$0.05 \\times 3.157 = 0.158$$ bn, i.e. ~$158M.');
    expect(count(h, 'class="katex"')).toBe(1);
    expect(visible(h)).toMatch(/^At ~\$3\.157bn the stake is .* bn, i\.e\. ~\$158M\.$/);
  });
});

describe('tildes', () => {
  it('several approximation amounts in one answer are shown as typed, never crossed out', () => {
    const text = [
      'BTC treasury: ~$3.157bn at cost, now ~$3.4bn.',
      'SOL exposure is ~$628M, roughly ~19% of the total, and fees run ~$2.1M a year.',
      '',
      '- Funding: ~0.01% per 8h',
      '- Drawdown limit: ~$50M (~1.5%)',
    ].join('\n');
    const h = html(text);
    expect(h).not.toContain('<del');
    expect(h).not.toContain('<s>');
    for (const amount of ['~$3.157bn', '~$3.4bn', '~$628M', '~19%', '~$2.1M', '~0.01%', '~$50M', '(~1.5%)']) expect(visible(h)).toContain(amount);
  });

  it('a single tilde pair around words is also shown as typed', () => {
    const h = html('This is ~not crossed out~ at all.');
    expect(h).not.toContain('<del');
    expect(visible(h)).toBe('This is ~not crossed out~ at all.');
  });

  it('double tildes still strike through, also next to approximation tildes', () => {
    const h = html('Target ~~$4bn~~ revised to ~$3.157bn.');
    expect(h).toContain('<del>$4bn</del>');
    expect(count(h, '<del>')).toBe(1);
    expect(visible(h)).toContain('~$3.157bn');
  });
});

describe('everything else is kept', () => {
  it('code blocks and inline code are shown exactly as written', () => {
    const text = 'Run:\n\n```python\nx = "$$ \\\\times $$" # ~approx~\nprint(f"${x}")\n```\n\nand `\\(not math\\)` and `$5 ~ $6`.';
    const h = html(text);
    expect(h).not.toContain('katex');
    expect(h).not.toContain('<del');
    expect(h).toContain('<pre><code class="language-python">x = &quot;$$ \\\\times $$&quot; # ~approx~\nprint(f&quot;${x}&quot;)\n</code></pre>');
    expect(h).toContain('<code>\\(not math\\)</code>');
    expect(h).toContain('<code>$5 ~ $6</code>');
  });

  it('indented code is kept', () => {
    const h = html('Example:\n\n    total = \\(a\\) + $$b$$\n');
    expect(h).toContain('<pre><code>total = \\(a\\) + $$b$$\n</code></pre>');
  });

  it('links open safely in a new tab', () => {
    const h = html('See [the docs](https://example.com/a?b=1) and $$x^2$$.');
    expect(h).toContain('<a href="https://example.com/a?b=1" target="_blank" rel="noreferrer noopener">the docs</a>');
  });

  it('raw HTML from a model is not rendered', () => {
    const h = html('Hello <script>alert(1)</script> <b onclick="x()">bold</b> <img src=x onerror=y>');
    expect(h).not.toMatch(/<script|<b[ >]|<img/); // no element is created; the text is shown escaped, as before
    expect(h).toContain('&lt;script&gt;');
  });

  it("KaTeX's safe mode: no links, images or HTML from inside an equation", () => {
    const h = html('$$\\href{javascript:alert(1)}{click} \\url{https://evil.example} \\includegraphics{x.png} \\htmlClass{x}{y}$$');
    // The TeX source stays only as the hidden annotation text; nothing from it becomes a link, image or class.
    const rendered = h.replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, '');
    expect(rendered).not.toMatch(/<a |href=|javascript:|<img|class="x"/);
  });

  it('tables, lists and headings still render', () => {
    const h = html('## Plan\n\n| Asset | Size |\n|---|---|\n| BTC | ~$3.157bn |\n\n1. one\n2. two');
    expect(h).toContain('<h2>Plan</h2>');
    expect(h).toContain('<td>~$3.157bn</td>');
    expect(h).toContain('<ol>');
  });
});

describe('answers still arriving (streaming)', () => {
  const FULL = [
    'The notional is \\(N = 2 \\times 1.5\\) bn at ~$3.157bn.',
    '',
    '\\[',
    '\\text{Margin} = \\frac{N}{L} = \\mathbf{0.75}',
    '\\]',
    '',
    '$$',
    'R = 1 - p^{2}',
    '$$',
    '',
    '```',
    'code $$ here',
    '```',
    'Done: ~~old~~ new, ~$628M.',
  ].join('\n');

  it('every partial version renders without an error, and never strikes through an approximation', () => {
    for (let n = 1; n <= FULL.length; n += 3) {
      const part = FULL.slice(0, n);
      const h = html(part, true);
      expect(h.startsWith('<div class="prose-rt caret">')).toBe(true);
      expect(h).not.toMatch(/<del>(?!old<\/del>)/);
    }
  });

  it('an unfinished inline equation is shown as typed until its closing delimiter arrives', () => {
    // (Markdown shows an escaped bracket without its backslash, as it always has.)
    expect(visible(html('The notional is \\(N = 2 \\times', true))).toBe('The notional is (N = 2 \\times');
    expect(html('The notional is \\(N = 2 \\times 1.5\\) bn', true)).toContain('class="katex"');
  });

  it('an unfinished displayed equation is shown as typed until its closing $$ arrives', () => {
    const partial = html('Before.\n\n$$\nR = 1 - \\frac{1}{', true);
    expect(partial).not.toContain('katex');
    expect(visible(partial)).toBe('Before. $$ R = 1 - \\frac{1}{');
    expect(html('Before.\n\n$$\nR = 1 - \\frac{1}{2}\n$$', true)).toContain('class="katex-display"');
  });

  it('a stray $$ in a finished answer does not turn the rest of the answer into an equation', () => {
    const h = html('Cost estimate:\n\n$$\n\nNext paragraph, at ~$5.\n\n- a list item');
    expect(h).not.toContain('katex');
    expect(h).toContain('<li>a list item</li>');
    expect(visible(h)).toContain('Next paragraph, at ~$5.');
  });

  it('the finished answer has all three equations typeset', () => {
    const h = html(FULL);
    expect(count(h, 'class="katex"')).toBe(3);
    expect(count(h, 'class="katex-display"')).toBe(2);
    expect(h).toContain('<del>old</del>');
    expect(visible(h)).toContain('~$628M');
    expect(h).toContain('<pre><code>code $$ here\n</code></pre>');
  });
});

describe('what is stored and copied is the original text', () => {
  it('the renderer is given the stored text itself; nothing rewrites it first', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync('src/components/Markdown.tsx', 'utf8');
    expect(src).toMatch(/\{text\}\s*<\/ReactMarkdown>/);
    expect(fs.existsSync('src/lib/client/mathText.ts')).toBe(false); // rc.2's text rewriting is gone
  });

  it('Copy copies the stored answer, not the rendered page', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync('src/components/b/Answer.tsx', 'utf8');
    expect(src).toMatch(/navigator\.clipboard\.writeText\(message\.content\)/);
    expect(src).toMatch(/<Markdown text=\{message\.content\}/);
  });
});

// ---------------------------------------------------------------------------
// 1.5.0-rc.3: code anywhere in the Markdown reads exactly as plain Markdown reads it
// ---------------------------------------------------------------------------

/** The text of every code block and code span, as a reader sees it. */
const codeTexts = (h: string) =>
  [...h.matchAll(/<code[^>]*>([\s\S]*?)<\/code>/g)].map((m) =>
    m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&'),
  );
/** The reference: the code that plain Markdown (GitHub-flavoured, no math, nothing converted) shows for the same text. */
const plainCode = (text: string) => codeTexts(renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [[remarkGfm, { singleTilde: false }]] }, text)));

describe('code is never changed, wherever it is (rc.3)', () => {
  // [what the model wrote, the code a reader must see, equations outside the code]
  const CASES: [string, string, string[], number][] = [
    ['a fenced block inside a quote (the reported case)', '> ```\n> \\(x^2\\)\n> ```', ['\\(x^2\\)\n'], 0],
    ['a ~~~ block inside a quote, next to an equation outside it', '> ~~~\n> $a^2$ and \\[b^2\\] and $$c$$\n> ~~~\n\nOutside: \\(y^2\\)', ['$a^2$ and \\[b^2\\] and $$c$$\n'], 1],
    ['a fenced block inside a list item', '- Step one:\n\n  ```\n  total = \\(x\\) * $a_1$\n  ```\n\n- Step two: \\(w\\)', ['total = \\(x\\) * $a_1$\n'], 1],
    ['a fenced block in a list inside a quote', '> - quoted list\n>\n>   ```\n>   \\(x\\) $$y$$\n>   ```\n>\n>   and \\(z\\)', ['\\(x\\) $$y$$\n'], 1],
    ['a list inside a quote inside a list', '- outer\n\n  > - inner\n  >\n  >   ```\n  >   \\(k^2\\)\n  >   ```', ['\\(k^2\\)\n'], 0],
    ['a fence inside a longer fence', '````md\n```\n\\(x\\)\n$$y$$\n```\n````\n\nafter \\(u\\)', ['```\n\\(x\\)\n$$y$$\n```\n'], 1],
    ['indented code inside a quote', '> Example:\n>\n>     \\(x^2\\) and $a^2$\n\nafter \\(y\\)', ['\\(x^2\\) and $a^2$\n'], 1],
    ['indented code inside a list item', '- item\n\n      \\(x\\) indented code in a list\n\nend \\(v\\)', ['\\(x\\) indented code in a list\n'], 1],
    ['a code span over two lines, complete equation on its first line', 'Type `\\(x\\) and\nthen $a^2$` here, and \\(y\\) is math.', ['\\(x\\) and then $a^2$'], 1],
    ['a code span over two lines, equation split across them', 'Use `\\(x\n\\)` here and \\(y\\)', ['\\(x \\)'], 1],
    ['a double-backtick span with a backtick and math inside, over two lines', 'A ``span with ` and \\(x\\)\nover $a^2$ lines`` then \\(z\\)', ['span with ` and \\(x\\) over $a^2$ lines'], 1],
    ['a code span over two lines inside a quote', '> Quote `\\[a\\]\n> $b^2$` end \\(c\\)', ['\\[a\\] $b^2$'], 1],
    ['a code span over two lines inside a list item', '- item `\\(p\\)\n  $q^2$` end', ['\\(p\\) $q^2$'], 0],
    ['code spans in a table, next to an equation', '| code | math |\n|---|---|\n| `\\(x\\)` | \\(y\\) |\n| `$a^2$` | ~$5 |', ['\\(x\\)', '$a^2$'], 1],
    ['code after a $$ that is never closed', 'Cost:\n\n$$\nx = 1\n\n```\n\\(y\\)\n```\n\nand \\(z\\)', ['\\(y\\)\n'], 1],
    ['code after a quoted $$ that is never closed', '> $$\n> x\n\n```\n\\(q\\)\n```', ['\\(q\\)\n'], 0],
  ];
  for (const [name, text, code, equations] of CASES) {
    it(name, () => {
      const h = html(text);
      expect(codeTexts(h)).toEqual(code);
      expect(count(h, 'class="katex"')).toBe(equations);
      // No equation is ever typeset inside code.
      for (const c of h.match(/<code[^>]*>[\s\S]*?<\/code>/g) ?? []) expect(c).not.toContain('katex');
    });
  }

  it('in every case, the code reads exactly as plain Markdown reads it', () => {
    for (const [, text, code] of CASES) {
      expect(plainCode(text), text).toEqual(code); // the expectations above are plain Markdown's own reading
      expect(codeTexts(html(text)), text).toEqual(plainCode(text));
    }
  });

  it('equations, money, tildes and links around code still work', () => {
    const text = [
      '> ```',
      '> \\(x^2\\) ~$3.157bn ~~kept~~',
      '> ```',
      '',
      'Sizing: \\(N = 2 \\times 1.5\\), about ~$3.157bn and ~$628M, not ~~$4bn~~. See [notes](https://example.com).',
      '',
      '    indented $$z$$',
    ].join('\n');
    const h = html(text);
    expect(codeTexts(h)).toEqual(['\\(x^2\\) ~$3.157bn ~~kept~~\n', 'indented $$z$$\n']);
    expect(count(h, 'class="katex"')).toBe(1);
    expect(h.match(/<del>[^<]*<\/del>/g)).toEqual(['<del>$4bn</del>']);
    expect(visible(h)).toContain('about ~$3.157bn and ~$628M');
    expect(h).toContain('<a href="https://example.com" target="_blank" rel="noreferrer noopener">notes</a>');
  });

  it('while an answer is arriving, code is never changed in any partial version', () => {
    const FULL = [
      'Intro \\(a\\).',
      '',
      '> ```',
      '> \\(x^2\\) and $b^2$',
      '> ```',
      '',
      '- item `\\(p\\)',
      '  $q^2$` end',
      '',
      '>     \\(indented\\)',
      '',
      '$$',
      'R = 1',
      '$$',
    ].join('\n');
    for (let n = 1; n <= FULL.length; n++) {
      const h = html(FULL.slice(0, n), true);
      for (const c of h.match(/<code[^>]*>[\s\S]*?<\/code>/g) ?? []) {
        expect(c, `after ${n} characters`).not.toContain('katex');
        expect(c, `after ${n} characters`).not.toMatch(/\$\$(?!$)/); // the code here never contains $$
      }
    }
    const h = html(FULL);
    expect(codeTexts(h)).toEqual(['\\(x^2\\) and $b^2$\n', '\\(p\\) $q^2$', '\\(indented\\)\n']);
    expect(count(h, 'class="katex"')).toBe(2);
  });
});

describe('found by the independent review of rc.3 (code must read as plain Markdown reads it)', () => {
  const CASES: [string, string, number][] = [
    // [name, text, equations typeset]
    ['an unmatched $$ earlier in the paragraph does not pull a code span into an equation', 'Prices: $$ means mid-range. Type `\\(x\\)` for inline math, e.g. \\(y\\).', 1],
    ['the same with $…$ TeX', 'Tier $$ and `code` vs $a^2$ ok', 1],
    ['a $$ at the start of a line inside a two-line code span stays as written (no backslashes)', 'Print the PID with `echo\n$$` in bash.', 0],
    ['the same inside a quote', '> Print the PID with `echo\n> $$` in bash.', 0],
    ['a displayed equation does not turn the next, indented line into a code block', 'Energy:\n\n$$E = mc^2$$\n    where \\(m\\) is `mass`', 2],
    ['the same with \\[ … \\]', 'Energy:\n\n\\[ E = mc^2 \\]\n    where \\(m\\) is `mass`', 2],
    ['more than 20 unclosed $$ blocks, then a code block', `${Array.from({ length: 21 }, () => '> $$').join('\n\n')}\n\n $$\n\`\`\`\n\\(x\\)\n\`\`\``, 0],
    ['a shorter closing run does not close a $$$ block', '$$$\n```\n\\(y\\)\n```\n$$', 0],
  ];
  for (const [name, text, equations] of CASES) {
    it(name, () => {
      const h = html(text);
      expect(codeTexts(h)).toEqual(plainCode(text));
      expect(codeTexts(h).length).toBeGreaterThan(0);
      expect(count(h, 'class="katex"')).toBe(equations);
    });
  }

  it('a stray $$ at the start of a line is shown as typed, and the TeX after it is still typeset', () => {
    const h = html('$$: about $x^2$ more');
    expect(visible(h)).toMatch(/^\$\$: about .* more$/);
    expect(count(h, 'class="katex"')).toBe(1);
  });

  it("a $$ … $$ over two lines with a backtick in it is not an equation: the code reads as plain Markdown reads it", () => {
    const text = 'x $$ y\n`\\(k\\)` z \\(w\\) $$ q';
    expect(codeTexts(html(text))).toEqual(['\\(k\\)']);
    expect(codeTexts(html(text))).toEqual(plainCode(text));
  });
});

/** A small seeded random generator, so every run checks the same documents. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const STARTS = ['', '', '', '> ', '>     ', '- ', '  ', '    ', '\t', '1. ', '> - ', '   ', '- > ', '      ', '+ ', '-     ', '<div '];
const BITS = [
  'words', 'and more', '`\\(x^2\\)`', '`a', 'b`', '``x ` y``', '\\(a_1\\)', '\\[b^2\\]', '$c^2$', '$5', '~$3.1bn', '~~old~~',
  '```', '~~~', '```py', '\\[', '\\]', '\\frac{a}{b}', '| a | b |', '|---|---|', '#', '\\$5', '\\\\', '`', '\\(', '\\)', '$\\times$',
];
const DOLLARS = ['$$', '$$x^2$$', '$$ y $$', '$$$', 'x = 1 $$'];
function documentOf(next: () => number, bits: string[]) {
  const pick = <T,>(xs: T[]) => xs[Math.floor(next() * xs.length)];
  const lines: string[] = [];
  for (let i = 0, n = 1 + Math.floor(next() * 12); i < n; i++) {
    if (next() < 0.2) lines.push('');
    else lines.push(pick(STARTS) + Array.from({ length: 1 + Math.floor(next() * 5) }, () => pick(bits)).join(next() < 0.7 ? ' ' : ''));
  }
  return lines.join('\n');
}

describe('random documents: conversions never change what code shows (seeded, the same every run)', () => {
  it('without $$: every code block and span reads exactly as plain Markdown reads it (400 documents)', { timeout: 60_000 }, () => {
    const next = random(1);
    for (let k = 0; k < 400; k++) {
      const text = documentOf(next, BITS);
      expect(codeTexts(html(text)), JSON.stringify(text)).toEqual(plainCode(text));
    }
  });

  it('with $$ anywhere: every code block and span reads exactly as plain Markdown reads it (400 documents)', { timeout: 60_000 }, () => {
    const next = random(2);
    for (let k = 0; k < 400; k++) {
      const text = documentOf(next, [...BITS, ...DOLLARS, ...DOLLARS]);
      expect(codeTexts(html(text)), JSON.stringify(text)).toEqual(plainCode(text));
    }
  });

  it('while an answer arrives: every growing part of 20 documents reads its code exactly as plain Markdown does', { timeout: 120_000 }, () => {
    const next = random(3);
    for (let k = 0; k < 20; k++) {
      const doc = Array.from({ length: 3 }, () => documentOf(next, [...BITS, ...DOLLARS])).join('\n\n');
      for (let n = 1; n <= doc.length; n += 1 + Math.floor(next() * 8)) {
        const part = doc.slice(0, n);
        expect(codeTexts(html(part, true)), JSON.stringify(part)).toEqual(plainCode(part));
      }
    }
  });
});

/** A displayed equation inside quotes and list items, laid out every which way, with lines after it (code, quotes, lists…). */
const BOXES: [string, string][] = [['', ''], ['  ', '  '], ['   ', '   '], ['> ', '> '], ['>', '>'], ['- ', '  '], ['1. ', '   '], ['> - ', '>   '], ['- > ', '  > '], ['-   ', '    '], ['10. ', '    '], ['> > ', '> > ']];
const OPENERS: Record<string, string[]> = { '$$': ['$$', 'y $$', '$$$'], '\\[': ['\\]', 'y \\]'], '$$ x': ['$$'], '$$$': ['$$$', '$$'] };
const INSIDE = ['a = b', 'P = a', '- b', '+ b', '1. b', '2. b', '#', '---', '<e>', '- <e>', '\\frac{a}{b}', 'x^2', '`t`', '|a|b|', '', '', '>', '~~~', '$$', '\\['];
const AFTER = ['words', 'continued', '    code', '      code', '        code', '\tcode', '`span`', '+', '2. x', '- item', '<e>', '> quoted', '>     q', '```', '$$', '\\[', '\\]', 'x $$', ''];
const INDENTS = ['', '', '', ' ', '  ', '   ', '    ', '      '];
function displayDocumentOf(next: () => number) {
  const pick = <T,>(xs: T[]) => xs[Math.floor(next() * xs.length)];
  const lines: string[] = [];
  if (next() < 0.3) lines.push(pick(['Intro', '- item', '> quote', '1. Step', 'Text with `code`']), ...(next() < 0.5 ? [''] : []));
  const [first, more] = pick(BOXES);
  const open = pick(Object.keys(OPENERS));
  lines.push(first + pick(INDENTS.slice(0, 4)) + open);
  for (let b = 0, n = Math.floor(next() * 5); b < n; b++) {
    const line = pick(INSIDE);
    lines.push(line === '' ? (next() < 0.5 ? more.trimEnd() : '') : more + pick(INDENTS) + line);
  }
  if (next() < 0.85) lines.push(more + pick(INDENTS.slice(0, 4)) + pick(OPENERS[open]));
  for (let a = 0, n = Math.floor(next() * 5); a < n; a++) {
    const line = pick(AFTER);
    lines.push(line === '' ? '' : (next() < 0.5 ? more : pick(['', '> ', '  ', '>', '    '])) + line);
  }
  return lines.join('\n');
}

describe('random documents: displayed equations inside quotes and list items never change code (rc.3, seeded)', () => {
  it('every code block and span reads exactly as plain Markdown reads it (600 documents)', { timeout: 120_000 }, () => {
    const next = random(4);
    for (let k = 0; k < 600; k++) {
      const text = displayDocumentOf(next);
      const h = html(text);
      expect(codeTexts(h), JSON.stringify(text)).toEqual(plainCode(text));
      expect(h, JSON.stringify(text)).not.toMatch(/[\uE000-\uF8FF]/);
    }
  });

  it('while an answer arrives: every growing part of 30 of them too', { timeout: 120_000 }, () => {
    const next = random(5);
    for (let k = 0; k < 30; k++) {
      const doc = displayDocumentOf(next);
      for (let n = 1; n <= doc.length; n++) {
        const part = doc.slice(0, n);
        expect(codeTexts(html(part, true)), JSON.stringify(part)).toEqual(plainCode(part));
      }
    }
  });
});

describe('which delimiters are equations (as rc.2), now read by the parser', () => {
  // [what the model wrote, equations typeset, of them displayed, what a reader sees (without the equations' own text), or null]
  const CASES: [string, number, number, string | null][] = [
    ['Notional: \\[ N = 2 \\times 1.5 \\]', 1, 0, null],
    ['\\[\n\\frac{N}{L}\n\\]\nafter', 1, 1, null],
    ['$$ E = mc^2 $$', 1, 1, null],
    ['TeX $\\mathbf{v} = 3$ but not $5 and $6, nor $x$.', 1, 0, null],
    ['$$a$$ and $$b$$ inline', 2, 0, null],
    ['\\$5 escaped and \\\\(not math\\\\)', 0, 0, '$5 escaped and \\(not math\\)'],
    ['arr\\[0\\] index', 0, 0, 'arr[0] index'],
    ['Streaming \\( x = ', 0, 0, 'Streaming ( x ='],
    ['\\[ x = 1', 0, 0, '\\[ x = 1'],
    ['- item with \\(a^2\\)\n  - nested $$b$$', 2, 0, null],
    ['$$\nx = 1', 0, 0, '$$ x = 1'],
    ['\\[ 42 \\]', 1, 1, null],
    ['\\[x\\] and more', 0, 0, '[x] and more'],
    ['Text:\n\\[ a^2 \\]\nMore', 1, 1, null],
  ];
  for (const [text, equations, displayed, seen] of CASES) {
    it(JSON.stringify(text), () => {
      const h = html(text);
      expect(count(h, 'class="katex"')).toBe(equations);
      expect(count(h, 'class="katex-display"')).toBe(displayed);
      if (seen !== null) expect(visible(h)).toBe(seen);
    });
  }

  it('a displayed equation over several lines keeps lines that start with - or +', () => {
    const h = html('\\[\nP = a\n- b\n+ c\n\\]');
    expect(count(h, 'class="katex-display"')).toBe(1);
    expect(h).not.toContain('<li>');
  });

  it('text after the opening $$ on its line is part of the equation, as typed', () => {
    const h = html('$$ \\frac{a}{b} \\{x\\}\n+ c\n$$');
    expect(count(h, 'class="katex-display"')).toBe(1);
    expect(h).toContain('\\frac{a}{b} \\{x\\}\n+ c</annotation>'); // \{ kept: Markdown escapes are not applied
  });

  it('an equation never holds a backtick, a code fence, or an indented line after a blank one: then it is read as plain Markdown', () => {
    expect(count(html('$$\nx\n\ny\n$$'), 'class="katex-display"')).toBe(1); // a blank line is fine (as rc.2)
    expect(count(html('\\[\nx\n\ny\n\\]'), 'class="katex-display"')).toBe(1);
    expect(codeTexts(html('$$\nx\n\n    code\n$$'))).toEqual(plainCode('$$\nx\n\n    code\n$$'));
    expect(codeTexts(html('\\[\na `b` c\n\\]'))).toEqual(['b']);
    expect(codeTexts(html('$$\n```\ncode\n```\n$$'))).toEqual(['code\n']);
    expect(codeTexts(html('\\[\n- ~~~\ncode\n\\]'))).toEqual(plainCode('\\[\n- ~~~\ncode\n\\]'));
  });

  it('a displayed equation right after a list item or quote line is read inside it, so later lines stay where plain Markdown puts them', () => {
    for (const text of [
      '1. Compute the margin:\n\\[\nM = \\frac{N}{L}\n\\]\n\n    and then this',
      '1. Compute the margin:\n$$\nM = \\frac{N}{L}\n$$\n\n    and then this',
      '> - quoted item:\n> \\[\n> x^2\n> \\]\n>\n>     more',
    ]) {
      const h = html(text);
      expect(codeTexts(h), text).toEqual(plainCode(text)); // no code: the indented line is more of the item
      expect(count(h, 'class="katex-display"'), text).toBe(1);
    }
  });

  it('found by the third review: equations stay typeset as in rc.2, and code still reads as plain Markdown reads it', () => {
    // [text, equations, displayed]
    const CASES: [string, number, number][] = [
      ['$$\nP = a\n- b\n$$\n\n    Note: b is the fee.', 1, 1], // a line starting with an operator; the indented note is not code
      ['\\[\nP = a\n+ b\n\\]\n\n    Note: b is the fee.', 1, 1],
      ['$$\nP = a\n- b\n$$\n\n      code here', 1, 1], // indented far enough: code, as in plain Markdown
      ['$$\na\n$$\n    $$b$$', 2, 2],
      ['\\[\na\n\\]\n    \\[b^2\\]', 2, 2],
      ['\\[ a = 1 \\]\n\\[ b = 2 \\]\n\\[ c = 3 \\]', 3, 3],
      ['$$a = 1$$\n$$b = 2$$\n$$c = 3$$', 3, 3],
      ['We get\n$$a = 1$$\n$$b = 2$$\nso', 2, 2],
      ['$$\nx = 1 $$', 1, 1], // closed by `$$` at the end of its last line, as rc.2 read it
      ['$$ x = 1\ny = 2 $$', 1, 1],
      ['$$\nx = \\frac{1}{2} $$\n\nwhere', 1, 1],
      ['$$\n\nx = 1\n\n$$', 1, 1], // blank lines inside, as rc.2
      ['\\[\n\nx = 1\n\n\\]', 1, 1],
    ];
    for (const [text, equations, displayed] of CASES) {
      const h = html(text);
      expect(count(h, 'class="katex"'), text).toBe(equations);
      expect(count(h, 'class="katex-display"'), text).toBe(displayed);
      expect(codeTexts(h), text).toEqual(plainCode(text));
    }
    // The characters used while reading again never show, also not in an image's description or title.
    for (const text of ['![a\n$$\nb](u.png)', '![a\n\\[\nb](u.png)', '![x](u.png "t\n$$\nz")']) expect(html(text), text).not.toMatch(/[\uE000-\uF8FF]/);
  });

  it('a displayed equation that cuts into a paragraph with an open backtick is not one (the code span reads as written)', () => {
    const text = 'Run `echo\n\\[\nx\n\\]` now';
    expect(codeTexts(html(text))).toEqual(plainCode(text));
  });

  it('found by the fourth review: indented and quoted displays, and list items started inside an equation in a quote or list', () => {
    // [text, the code plain Markdown shows, equations typeset (all displayed)]
    const CASES: [string, string[], number][] = [
      // Indented 4 or more from where the quote's or list item's text starts, after a blank line: code.
      ['  $$\n    a = b\n\n    c = d\n  $$', ['c = d\n'], 0],
      ['  \\[\n    a = b\n\n    c = d\n  \\]', ['c = d\n'], 0],
      ['> $$\n> a = b\n>\n>     c = d\n> $$', ['c = d\n'], 0],
      ['> - $$\n>   a\n>\n>       c\n>   $$', ['c\n'], 0],
      ['- > $$\n  > a\n  >\n  >     c\n  > $$', ['c\n'], 0],
      ['- $$\n  a\n\n      c\n  $$', ['c\n'], 0],
      // Indented less than that: not code, and the equation stays typeset.
      ['- a\n\n  $$\n  x\n\n    c\n  $$', [], 1],
      // `- b` inside an equation starts a list item in plain Markdown, which keeps the indented line after the blank one.
      ['1. Step\n\n   $$\n   P = a\n   - b\n   $$\n\n       indented more', [], 1],
      ['- Fee:\n\n  $$\n  P = a\n  - b\n  $$\n\n      Note: b is the fee.', [], 1],
      ['> $$\n> a\n> - b\n> $$\n>\n>     d', [], 1],
      ['$$\n- b\n\n  c\n  $$\n\n    d', [], 1],
      // Rarer layouts, which the final check catches: the equation is then shown as typed.
      ['$$\n- <e>\n  $$\n  ```', [], 0],
      ['>~\n\\[\n- \\]\n>     b', ['b\n'], 0],
      ['> \\[\n> x^2\n> \\]\ncontinued\n>     indented', [], 0],
      ['\\[\n\\]\n+\n      $', [], 0],
      // A line of spaces at the end of an open code block is kept.
      ['\\[\n```\\]\n ', [' \n'], 0],
      // The same layouts without code after them keep the equation typeset.
      ['> \\[\n> x^2\n> \\]\ncontinued', [], 1],
      ['- Fee:\n$$\nP = a\n- b\n$$', [], 1],
      ['Energy is `E`:\n$$\nE = mc^2\n$$\nwhere `m` is mass', ['E', 'm'], 1],
    ];
    for (const [text, code, equations] of CASES) {
      const h = html(text);
      expect(plainCode(text), text).toEqual(code); // what plain Markdown shows
      expect(codeTexts(h), text).toEqual(code);
      expect(count(h, 'class="katex"'), text).toBe(equations);
      expect(count(h, 'class="katex-display"'), text).toBe(equations);
      expect(h, text).not.toMatch(/[\uE000-\uF8FF]/);
    }
  });

  it('found by the fifth review: links, raw HTML, autolinks and footnotes next to equations; line endings; tabs; private-use characters', () => {
    // [text, equations typeset]: the code always reads as plain Markdown reads it, footnotes included.
    const CASES: [string, number][] = [
      // An inline equation that would hide the start of raw HTML, a link or an autolink, whose rest has backticks.
      ['\\(x^2 <a title="\\) `y` ">', 0],
      ['$x^2 [a$](u "`t`")', 0],
      ['$x^2 www.x.com/$`b`', 0],
      ['$a^2 <!--$ `x` -->', 0],
      ['$$x <a title="$$ `y` ">', 0],
      ['Where \\(x^2 < 1\\) holds, run `check` first.', 1], // `<` alone changes nothing: still typeset
      // An escaped backslash before `[` (a real link) is not an equation delimiter.
      ['\\\\[x](u "`y`")\n\nText\n$$\na\n$$\nmore', 1],
      // A footnote: its definition inside an equation, or its reference after a re-read line.
      ['$$\na\n[^1]: b\n$$\n\n    code', 0],
      ['Energy:\n\n$$\nE = mc^2\n$$\n    where m is mass[^1]\n\n[^1]: See `notes`.', 1],
      // Windows line endings.
      ['$$\r\na\r\n---\r\n    b\r\n$$', 0],
      ['- $$\r\n  a\r\n  ---\r\n      b\r\n  $$', 0],
      // A tab after a quote marker: not code, so the equation stays typeset.
      ['> $$\n> a\n>\n>\tc\n> $$', 1],
      // An answer that already holds private-use characters is read the same way.
      ['\uE000\n\n$$\n```\ncode\n```\n$$', 0],
      ['\uE000 icon\n\nCost:\n\n$$\nx = 1\n\nNext paragraph with `code`.\n\n- a list item', 0],
      // Found by the sixth review: an equation that only appears once the display around it is read again;
      // a link definition with an indented line after it; `WWW.`; lone carriage returns; a byte-order mark.
      ['$$\n$x^2 [a$](u "`t`")\n$$', 0],
      ['$$\n\\(x^2 <a title="\\) `y` ">', 0],
      ['[1]: https://example.com\n    see the docs\n\n$$\nx = 1', 0],
      ['[1]: https://example.com\n    see the docs\n\n![chart $$](c.png)', 0],
      ['$x^2 WWW.x.com/$`b`', 0],
      ['Run `npm test` first.\r\r$$\rx = `1`\r$$', 0],
      ['\uFEFF[^1]: `a`\n\n- x\n\n  $$\n  y\n  $$', 1],
      ['Before\r\n$$ x^2 $$\r\nafter `c`', 1],
      ['> \\[\n> www.x.com/ " \\] "`t`" \\[b^2\\]\n> \\]\n', 1],
      // Found by the seventh review: a code block and a code span with the same text are told apart;
      // lone carriage returns (an unclosed equation there shows the answer as plain Markdown).
      ['>~\n\\[\n- \\]\n>     npm test\n\nRun $x^2 [it$](u "`npm test`") now.', 0],
      ['>~\n\\[\n- \\]\n>     npm test\n\nRun $x^2 [it$](u "`npm test\n`")\\ now.', 0], // a code span over two lines shows a space
      ['Total $x^2 [a$](u "`npm test`")\r\n- $$\r\n\r\n      npm test\r', 0],
      ['$$ \\frac{a}{b}\r+ c\r$$', 1],
      ['Cost:\r\r$$\r\rNext paragraph, at ~$5.\r\r- a list item `x`', 0],
      ['a `b`\r\n\r\n$$\r\nx = 1\r', 0],
      // Found by the final fuzzing: a line indented 4 or more holding only `>` is not a blank quote line.
      [' $$ x\n$$\n    >\n $$', 0],
    ];
    for (const [text, equations] of CASES) {
      const h = html(text);
      expect(codeTexts(h), JSON.stringify(text)).toEqual(plainCode(text));
      expect(count(h, 'class="katex"'), JSON.stringify(text)).toBe(equations);
      // No stand-in shows: only private-use characters the answer itself has.
      for (const c of h.match(/[\uE000-\uF8FF]/g) ?? []) expect(text, JSON.stringify(text)).toContain(c);
    }
    // Lone carriage returns: the text after an opening `$$` is part of the equation; an unclosed one leaves the list.
    expect(visible(html('$$ \\frac{a}{b}\r+ c\r$$'))).toContain('a b');
    expect(html('Cost:\r\r$$\r\rNext paragraph, at ~$5.\r\r- a list item `x`')).toContain('<li>');
    // A link reference after a re-read line still links, and the footnote is still shown.
    const h = html('Energy:\n\n$$\nE = mc^2\n$$\n    where m is [mass][1][^2]\n\n[1]: https://example.com\n[^2]: See `notes`.');
    expect(h).toContain('href="https://example.com"');
    expect(h).toContain('href="#user-content-fn-2"');
    expect(codeTexts(h)).toEqual(['notes']);
  });

  it('unusual layouts stay quick: a list item in each equation, sixteen times; a cascade of unclosed equations; many inline equations to check', () => {
    for (const text of ['$$\na\n+\nb\n$$\n\n    print(x)\n\n'.repeat(16), '- >  $$$\n  >    x^2\n  > $$\n  continued\n  > words\n  >       code\n    \\['.repeat(80), '$x^2 [a$](u "`t`") '.repeat(1500)]) {
      const started = performance.now();
      const h = html(text);
      expect(performance.now() - started, JSON.stringify(text.slice(0, 40))).toBeLessThan(5_000);
      expect(codeTexts(h)).toEqual(plainCode(text));
    }
  });

  it('when the final check steps in, only the equations that change code are shown as typed', () => {
    // Each quoted equation is followed by a line outside the quote and an indented quoted line: plain Markdown
    // keeps that line in the quote's paragraph (no code). The equations between them change nothing and stay typeset.
    const text = '> \\[\n> x^2\n> \\]\ncontinued\n>     indented\n\n$$\na = b\n$$\n\nText `c`.\n\n'.repeat(3);
    const h = html(text);
    expect(codeTexts(h)).toEqual(plainCode(text));
    expect(codeTexts(h)).toEqual(['c', 'c', 'c']);
    expect(count(h, 'class="katex-display"')).toBe(3);
  });
});
