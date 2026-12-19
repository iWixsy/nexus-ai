import React from 'react';

/**
 * Safe structured markdown renderer (zero dangerouslySetInnerHTML).
 * Supports headings (#, ##, ###), bullet lists (-, *), code blocks (```), and paragraphs.
 */
export function SafeMarkdown({ markdown }: { markdown: string }) {
  const lines = markdown.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];

  let idx = 0;
  while (idx < lines.length) {
    const line = lines[idx] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      idx += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      idx += 1;
      while (idx < lines.length && !(lines[idx] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[idx] ?? '');
        idx += 1;
      }
      idx += 1;
      blocks.push(
        <pre
          key={`code-${idx}`}
          className="overflow-x-auto rounded-lg border border-white/[0.08] bg-[#09090b] p-3 font-mono text-xs text-zinc-200"
        >
          {codeLines.join('\n')}
        </pre>,
      );
      continue;
    }

    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h4 key={`h3-${idx}`} className="pt-2 text-sm font-semibold text-white/95">
          {trimmed.slice(4)}
        </h4>,
      );
      idx += 1;
      continue;
    }

    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h3 key={`h2-${idx}`} className="pt-2.5 text-base font-semibold text-white">
          {trimmed.slice(3)}
        </h3>,
      );
      idx += 1;
      continue;
    }

    if (trimmed.startsWith('# ')) {
      blocks.push(
        <h2 key={`h1-${idx}`} className="text-lg font-bold tracking-tight text-white">
          {trimmed.slice(2)}
        </h2>,
      );
      idx += 1;
      continue;
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      const items: string[] = [];
      while (idx < lines.length) {
        const current = (lines[idx] ?? '').trim();
        if (current.startsWith('- ') || current.startsWith('* ')) {
          items.push(current.slice(2));
          idx += 1;
        } else {
          break;
        }
      }
      blocks.push(
        <ul key={`ul-${idx}`} className="list-disc space-y-1.5 pl-5 text-sm text-zinc-300">
          {items.map((item, itemIdx) => (
            <li key={itemIdx}>{renderInlineBold(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    blocks.push(
      <p key={`p-${idx}`} className="text-sm leading-relaxed text-zinc-300">
        {renderInlineBold(trimmed)}
      </p>,
    );
    idx += 1;
  }

  return <div className="space-y-2.5">{blocks}</div>;
}

function renderInlineBold(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={i}
          className="rounded border border-white/[0.08] bg-[#1e222b] px-1.5 py-0.5 font-mono text-xs text-amber-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}
