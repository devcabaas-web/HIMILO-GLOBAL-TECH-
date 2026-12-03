import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
}

const KEYWORD_REGEX =
  /\b(import|from|export|default|const|let|var|function|async|await|return|if|else|for|while|switch|case|break|try|catch|throw|new|class|interface|type|extends|implements|SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|PRIMARY|KEY|REFERENCES|NOT|NULL|TRUE|FALSE|true|false|null|undefined)\b/g;

export const CodeHighlighter: React.FC<{ code: string; language?: string }> = ({
  code,
  language,
}) => {
  const lines = code.split('\n');
  return (
    <pre className="p-4 overflow-x-auto text-xs font-mono leading-relaxed text-[#E2E8E5] bg-[#040605]">
      <code>
        {lines.map((line, lineIdx) => {
          const isComment =
            line.trimStart().startsWith('//') ||
            line.trimStart().startsWith('#') ||
            line.trimStart().startsWith('--');
          if (isComment) {
            return (
              <div key={lineIdx} className="text-[#6E7A74] min-h-[1.25rem]">
                {line || ' '}
              </div>
            );
          }

          const parts: React.ReactNode[] = [];
          let lastIndex = 0;
          KEYWORD_REGEX.lastIndex = 0;
          let match: RegExpExecArray | null;
          while ((match = KEYWORD_REGEX.exec(line)) !== null) {
            if (match.index > lastIndex) {
              parts.push(line.slice(lastIndex, match.index));
            }
            parts.push(
              <span key={`${lineIdx}-${match.index}`} className="text-emerald-400 font-semibold">
                {match[0]}
              </span>,
            );
            lastIndex = match.index + match[0].length;
          }
          if (lastIndex < line.length) {
            parts.push(line.slice(lastIndex));
          }

          return (
            <div key={lineIdx} className="min-h-[1.25rem] whitespace-pre">
              {parts.length > 0 ? parts : ' '}
            </div>
          );
        })}
      </code>
      {language && <span className="sr-only">{language}</span>}
    </pre>
  );
};

const CodeBlock: React.FC<{ language: string; code: string }> = ({
  language,
  code,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="my-3 rounded-xl border border-white/10 overflow-hidden bg-[#040605]">
      <div className="px-3.5 py-2 bg-[#0B0E0D] border-b border-white/[0.08] flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-semibold text-emerald-400 uppercase tracking-wider">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-[11px] font-display font-semibold text-[#A1ABA6] hover:text-white px-2 py-1 rounded-lg hover:bg-white/[0.06] cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <CodeHighlighter code={code} language={language} />
    </div>
  );
};

function renderInlineSegments(text: string): React.ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
      return (
        <code
          key={i}
          className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.08] font-mono text-[0.85em] text-emerald-300"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length >= 4) {
      return (
        <strong key={i} className="font-display font-bold text-[#F4F6F5]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
}) => {
  const blocks: Array<
    | { type: 'code'; language: string; code: string }
    | { type: 'text'; body: string }
  > = [];

  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      blocks.push({ type: 'text', body: content.slice(lastIndex, match.index) });
    }
    blocks.push({
      type: 'code',
      language: match[1] || 'plaintext',
      code: match[2].replace(/\n$/, ''),
    });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < content.length) {
    blocks.push({ type: 'text', body: content.slice(lastIndex) });
  }

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-[#D8DFDC] break-words">
      {blocks.map((block, bIdx) => {
        if (block.type === 'code') {
          return (
            <CodeBlock
              key={bIdx}
              language={block.language}
              code={block.code}
            />
          );
        }

        const lines = block.body.split('\n');
        return (
          <div key={bIdx} className="space-y-1.5">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={lIdx} className="h-1" />;
              if (trimmed.startsWith('### ')) {
                return (
                  <h4
                    key={lIdx}
                    className="font-display text-sm font-bold text-[#F4F6F5] pt-2"
                  >
                    {renderInlineSegments(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h3
                    key={lIdx}
                    className="font-display text-base font-bold text-[#F4F6F5] pt-2"
                  >
                    {renderInlineSegments(trimmed.slice(3))}
                  </h3>
                );
              }
              if (trimmed.startsWith('# ')) {
                return (
                  <h2
                    key={lIdx}
                    className="font-display text-lg font-extrabold text-emerald-400 pt-2"
                  >
                    {renderInlineSegments(trimmed.slice(2))}
                  </h2>
                );
              }
              if (/^[-*]\s+/.test(trimmed)) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pl-2">
                    <span className="text-emerald-400 font-bold mt-0.5">•</span>
                    <span className="flex-1">
                      {renderInlineSegments(trimmed.replace(/^[-*]\s+/, ''))}
                    </span>
                  </div>
                );
              }
              if (/^\d+\.\s+/.test(trimmed)) {
                const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
                if (numMatch) {
                  return (
                    <div key={lIdx} className="flex items-start gap-2 pl-2">
                      <span className="font-mono text-xs text-emerald-400 font-semibold mt-0.5">
                        {numMatch[1]}
                      </span>
                      <span className="flex-1">
                        {renderInlineSegments(numMatch[2])}
                      </span>
                    </div>
                  );
                }
              }
              return <p key={lIdx}>{renderInlineSegments(line)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
};
