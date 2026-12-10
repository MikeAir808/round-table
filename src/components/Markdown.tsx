'use client';

import 'katex/dist/katex.min.css';
import { memo, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import { GFM_OPTIONS, remarkTex } from '@/lib/client/tex';

/**
 * GitHub-flavoured Markdown, with:
 *   - single tildes shown as typed ("~$3.2bn" means "about"); only ~~double~~ strikes through;
 *   - equations read by the parser itself (tex.ts): `$$…$$`, `\[…\]`, `\(…\)` and clearly-TeX `$…$`,
 *     never inside code, and never from amounts of money. The text itself is not changed.
 */
const REMARK = [[remarkGfm, GFM_OPTIONS], remarkTex] as const;

/**
 * KaTeX with its safe defaults: no \href, \url, \includegraphics or HTML
 * extensions (trust: false), bounded macro expansion, and a readable fallback.
 * An equation KaTeX can't parse is shown as its original text, in the normal
 * text colour, instead of an error.
 */
const REHYPE = [[rehypeKatex, { trust: false, strict: 'ignore', throwOnError: false, errorColor: 'inherit', output: 'htmlAndMathml', maxExpand: 1000 }]] as const;

const SCROLLERS = '.katex-display, pre, table';

/** Model output rendered as Markdown. Raw HTML is not rendered. The stored text is never changed. */
export const Markdown = memo(function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);

  // A displayed equation, code block or table wider than the answer scrolls sideways on its own.
  // Only then is it a keyboard stop (with a name), so it can be scrolled without a mouse.
  useEffect(() => {
    const root = ref.current;
    if (!root || !root.querySelector(SCROLLERS)) return;
    const mark = () => {
      for (const el of root.querySelectorAll<HTMLElement>(SCROLLERS)) {
        const wide = el.scrollWidth > el.clientWidth + 1;
        const kind = el.matches('pre') ? 'Code' : el.matches('table') ? 'Table' : 'Equation';
        if (wide && el.getAttribute('tabindex') !== '0') {
          el.tabIndex = 0;
          if (kind !== 'Table') el.setAttribute('role', 'group'); // a table keeps its own role
          el.setAttribute('aria-label', `${kind} (scrolls sideways)`);
          el.dataset.scrolls = '';
        } else if (!wide && el.dataset.scrolls !== undefined) {
          el.removeAttribute('tabindex');
          if (kind !== 'Table') el.removeAttribute('role');
          el.removeAttribute('aria-label');
          delete el.dataset.scrolls;
        }
      }
    };
    mark();
    let live = true;
    document.fonts?.ready.then(() => live && mark()); // equation widths change once KaTeX's fonts have loaded
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(mark) : null;
    ro?.observe(root);
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [text]);

  return (
    <div ref={ref} className={`prose-rt ${streaming ? 'caret' : ''}`}>
      <ReactMarkdown
        remarkPlugins={REMARK as unknown as Parameters<typeof ReactMarkdown>[0]['remarkPlugins']}
        rehypePlugins={REHYPE as unknown as Parameters<typeof ReactMarkdown>[0]['rehypePlugins']}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
