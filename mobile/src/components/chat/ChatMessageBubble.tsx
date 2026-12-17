import React, { useState } from 'react';
import { ChatMessageDTO } from '@ai-db/shared';
import { Check, Copy, Loader2, Sparkles } from 'lucide-react';
import { VoronLogo } from '../VoronLogo.js';
import { ChatRichBlocks } from './ChatRichBlocks.js';

const INLINE_TOKEN_REGEX = /(\*\*.*?\*\*|`[^`]+`)/g;
const CURRENCY_TEXT_REGEX = /R\$\s*[\d.,]+/g;

function maskPrivacyCurrency(text: string, isPrivacyMode: boolean): string {
  if (!isPrivacyMode) return text;
  return text.replace(CURRENCY_TEXT_REGEX, 'R$ ••••••');
}

function renderInlineMarkdown(line: string) {
  const parts = line.split(INLINE_TOKEN_REGEX);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-bold text-[#0f291e]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded-md bg-stone-200/70 text-[#0f291e] font-mono text-[12px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

const MarkdownContent: React.FC<{ content: string; isPrivacyMode: boolean }> = ({
  content,
  isPrivacyMode,
}) => {
  const safeContent = maskPrivacyCurrency(content, isPrivacyMode);
  const lines = safeContent.split('\n');

  return (
    <div className="space-y-1.5 text-[14px] text-[#14261c] leading-[1.6] tabular-nums">
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1.5" />;
        }

        if (trimmed.startsWith('### ') || trimmed.startsWith('## ')) {
          const cleanHeading = trimmed.replace(/^#{2,3}\s+/, '');
          return (
            <h3 key={idx} className="text-[14px] font-bold text-[#0f291e] pt-1 leading-snug">
              {renderInlineMarkdown(cleanHeading)}
            </h3>
          );
        }

        const isBullet = trimmed.startsWith('- ') || trimmed.startsWith('* ');
        if (isBullet) {
          return (
            <div key={idx} className="flex items-start gap-2.5 pl-0.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0f3928] mt-[9px] shrink-0" />
              <div className="flex-1 min-w-0 break-words">
                {renderInlineMarkdown(trimmed.slice(2))}
              </div>
            </div>
          );
        }

        const numberedMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
        if (numberedMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="text-[13px] font-bold text-[#0f3928] shrink-0 mt-[1px]">
                {numberedMatch[1]}.
              </span>
              <div className="flex-1 min-w-0 break-words">
                {renderInlineMarkdown(numberedMatch[2])}
              </div>
            </div>
          );
        }

        return (
          <p key={idx} className="break-words">
            {renderInlineMarkdown(trimmed)}
          </p>
        );
      })}
    </div>
  );
};

interface ChatMessageBubbleProps {
  message: ChatMessageDTO;
  isPrivacyMode: boolean;
  isStreaming?: boolean;
  statusLabel?: string | null;
}

export const ChatMessageBubble: React.FC<ChatMessageBubbleProps> = React.memo(({
  message,
  isPrivacyMode,
  isStreaming = false,
  statusLabel = null,
}) => {
  const [copied, setCopied] = useState(false);

  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[84%] rounded-[20px] rounded-br-md bg-[#0f3928] text-white px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-line break-words">
          {message.content}
        </div>
      </div>
    );
  }

  const handleCopy = async () => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(6);
    }
    try {
      await navigator.clipboard.writeText(maskPrivacyCurrency(message.content, isPrivacyMode));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // silencioso
    }
  };

  return (
    <div className="flex items-start gap-2.5 w-full">
      <VoronLogo size="xs" className="mt-1 shrink-0" />

      <div className="flex-1 min-w-0">
        {isStreaming && statusLabel && (
          <div className="inline-flex items-center gap-2 text-[12px] font-medium text-emerald-900 bg-emerald-50/90 px-3 py-1.5 rounded-full mb-2">
            <Loader2 className="w-3.5 h-3.5 text-[#0f3928] motion-safe:animate-spin shrink-0" />
            <span>{statusLabel}</span>
          </div>
        )}

        {message.content ? (
          <MarkdownContent content={message.content} isPrivacyMode={isPrivacyMode} />
        ) : isStreaming && !statusLabel ? (
          <div className="inline-flex items-center gap-2 py-2 text-[12px] text-stone-500">
            <Loader2 className="w-3.5 h-3.5 text-[#0f3928] motion-safe:animate-spin shrink-0" />
            <span>Preparando resposta...</span>
          </div>
        ) : null}

        {message.blocks && message.blocks.length > 0 && (
          <ChatRichBlocks blocks={message.blocks} isPrivacyMode={isPrivacyMode} />
        )}

        {!isStreaming && message.content && (
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copiar resposta"
              className="min-h-[44px] px-2 -ml-2 rounded-xl text-[12px] font-medium text-stone-400 hover:text-[#0f3928] inline-flex items-center gap-1.5 active:scale-95 transition-[transform,color] cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#0f3928]" />
                  <span className="text-[#0f3928]">Copiado</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copiar</span>
                </>
              )}
            </button>

            {message.mode === 'avancada' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0f3928]/70 select-none">
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>Análise avançada</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
ChatMessageBubble.displayName = 'ChatMessageBubble';
