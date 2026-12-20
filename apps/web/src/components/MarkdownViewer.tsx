'use client';

import React from 'react';

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-sandstone-200/80 text-forest-900 font-mono text-[11px] border border-clay/60"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key++} className="font-bold text-forest-950">
          {renderInline(token.slice(2, -2))}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key++} className="italic text-forest-900">
          {renderInline(token.slice(1, -1))}
        </em>
      );
    } else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (m) {
        const [, label, href] = m;
        const isSafeUrl = href.startsWith('https://') || href.startsWith('http://') || href.startsWith('/');
        if (isSafeUrl) {
          nodes.push(
            <a
              key={key++}
              href={href}
              target={href.startsWith('http') ? '_blank' : undefined}
              rel={href.startsWith('http') ? 'noopener noreferrer' : undefined}
              className="text-terracotta-700 underline underline-offset-2 hover:text-terracotta-800 font-semibold"
            >
              {label}
            </a>
          );
        } else {
          nodes.push(<span key={key++} className="font-semibold text-forest-900">{label}</span>);
        }
      }
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export default function MarkdownViewer({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      elements.push(
        <div key={key++} className="my-3 rounded-xl overflow-hidden border border-stone-800">
          {lang && (
            <div className="bg-stone-900 text-stone-400 px-3 py-1 text-[10px] font-mono uppercase tracking-wider border-b border-stone-800">
              {lang}
            </div>
          )}
          <pre className="bg-stone-950 text-stone-100 p-3.5 font-mono text-[11px] leading-relaxed overflow-x-auto">
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      elements.push(<hr key={key++} className="my-5 border-clay/80" />);
      i++;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      if (level === 1) {
        elements.push(
          <h1 key={key++} className="text-xl font-bold text-forest-950 mt-4 mb-2 pb-2 border-b border-clay">
            {renderInline(text)}
          </h1>
        );
      } else if (level === 2) {
        elements.push(
          <h2 key={key++} className="text-base font-bold text-forest-900 mt-5 mb-2 pb-1 border-b border-clay/60">
            {renderInline(text)}
          </h2>
        );
      } else if (level === 3) {
        elements.push(
          <h3 key={key++} className="text-sm font-bold text-forest-900 mt-4 mb-1.5">
            {renderInline(text)}
          </h3>
        );
      } else {
        elements.push(
          <h4 key={key++} className="text-xs font-bold uppercase tracking-wider text-forest-800 mt-3 mb-1">
            {renderInline(text)}
          </h4>
        );
      }
      i++;
      continue;
    }

    // Blockquote / GitHub Callout
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      const alertMatch = /^\[!(NOTE|IMPORTANT|WARNING|TIP|CAUTION)\]\s*/i.exec(quoteLines[0] || '');
      const alertType = alertMatch ? alertMatch[1].toUpperCase() : null;
      if (alertMatch) {
        quoteLines[0] = quoteLines[0].slice(alertMatch[0].length);
      }
      const cleaned = quoteLines.filter(Boolean);
      const boxCls =
        alertType === 'WARNING' || alertType === 'CAUTION'
          ? 'bg-amber-50 border-amber-400 text-amber-950'
          : alertType === 'IMPORTANT'
            ? 'bg-cyan-50 border-cyan-500 text-cyan-950'
            : 'bg-sandstone-100 border-terracotta-500 text-forest-900';

      elements.push(
        <blockquote key={key++} className={`my-3 pl-4 pr-3 py-2.5 border-l-4 rounded-r-xl text-xs space-y-1 ${boxCls}`}>
          {alertType && (
            <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">{alertType}</div>
          )}
          {cleaned.map((ql, idx) => (
            <p key={idx} className="leading-relaxed">
              {renderInline(ql)}
            </p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Markdown Table
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|?[\s:|-]+\|/.test(lines[i + 1].trim())) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseRow(trimmed);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }

      elements.push(
        <div key={key++} className="my-3 overflow-x-auto rounded-xl border border-clay">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-sandstone-200/70 text-forest-900 font-bold">
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx} className="px-3 py-2 border-b border-clay whitespace-nowrap">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-clay/50 bg-white">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-sandstone-50">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-forest-900 align-top">
                      {renderInline(row[cIdx] || '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i++;
      }
      elements.push(
        <ul key={key++} className="my-2 list-disc pl-5 space-y-1 text-xs text-forest-900">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      elements.push(
        <ol key={key++} className="my-2 list-decimal pl-5 space-y-1 text-xs text-forest-900">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('>') &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('|') &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^(-{3,}|\*{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    elements.push(
      <p key={key++} className="my-2 text-xs text-forest-900 leading-relaxed">
        {renderInline(paraLines.join(' '))}
      </p>
    );
  }

  return <div className="space-y-1">{elements}</div>;
}
