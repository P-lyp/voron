import React, { useMemo, useState } from 'react';
import { ChatContentBlock, ChatMessageDTO } from '@ai-db/shared';
import { Check, ChevronDown, Copy, FileDown, Loader2 } from 'lucide-react';
import { VoronLogo } from '../VoronLogo.js';
import { ChatRichBlocks } from './ChatRichBlocks.js';
import {
  formatChatMessageForCopy,
  isReportableChatMessage,
  maskPrivacyCurrency,
} from '../../utils/chatBlocks.js';
import { triggerHaptic } from '../../utils/haptics.js';

const INLINE_TOKEN_REGEX = /(\*\*[^*]+\*\*|\*[^\s*](?:[^*\n]*[^\s*])?\*|`[^`]+`)/g;

function renderInlineMarkdown(line: string) {
  const parts = line.split(INLINE_TOKEN_REGEX);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-[#0f291e]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic text-[#0f291e]">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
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
  companyName?: string;
  userName?: string;
  userPrompt?: string;
}

/**
 * No Modo Avançada com bloco visual principal, separa a tese de abertura (acima do card)
 * dos achados analíticos curtos em bullets (exibidos discretamente logo abaixo do card),
 * mantendo a 1ª tela do celular limpa e focada nos números.
 */
function splitAdvancedContent(content: string): { thesis: string; insights: string[] } | null {
  const rawLines = content.split('\n');
  const firstBulletIdx = rawLines.findIndex((line) => {
    const t = line.trim();
    return t.startsWith('- ') || t.startsWith('* ');
  });
  if (firstBulletIdx <= 0) return null;

  const thesis = rawLines.slice(0, firstBulletIdx).join('\n').trim();
  if (!thesis) return null;

  const rest = rawLines.slice(firstBulletIdx);
  const insights: string[] = [];
  for (const line of rest) {
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith('- ') || t.startsWith('* ')) {
      insights.push(t.slice(2).trim());
    } else if (insights.length > 0 && !t.startsWith('#')) {
      insights[insights.length - 1] = `${insights[insights.length - 1]} ${t}`;
    } else {
      return null;
    }
  }

  if (insights.length === 0 || insights.length > 3) return null;
  return { thesis, insights };
}

export const ChatMessageBubble: React.FC<ChatMessageBubbleProps> = React.memo(({
  message,
  isPrivacyMode,
  isStreaming = false,
  statusLabel = null,
  companyName,
  userName,
  userPrompt,
}) => {
  const [copied, setCopied] = useState(false);
  const [criteriaOpen, setCriteriaOpen] = useState(false);
  const [pdfStatus, setPdfStatus] = useState<'idle' | 'generating' | 'shared' | 'downloaded' | 'error'>('idle');

  const { visualBlocks, criteriaBlock } = useMemo(() => {
    const all = message.blocks || [];
    let foundCriteria: Extract<ChatContentBlock, { type: 'criteria_footer' }> | null = null;
    const visuals: ChatContentBlock[] = [];
    for (const b of all) {
      if (b.type === 'criteria_footer') {
        foundCriteria = b;
      } else {
        visuals.push(b);
      }
    }
    return { visualBlocks: visuals, criteriaBlock: foundCriteria };
  }, [message.blocks]);

  const advancedSplit = useMemo(() => {
    if (
      message.role !== 'assistant' ||
      message.mode !== 'avancada' ||
      visualBlocks.length === 0 ||
      !message.content
    ) {
      return null;
    }
    return splitAdvancedContent(message.content);
  }, [message.role, message.mode, message.content, visualBlocks.length]);

  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[84%] rounded-[20px] rounded-br-md bg-[#0f3928] text-white px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-line break-words">
          {message.content}
        </div>
      </div>
    );
  }

  const hasVisualBlocks = visualBlocks.length > 0;
  const canCopy = Boolean(message.content || hasVisualBlocks);
  const canExportPdf = useMemo(() => isReportableChatMessage(message), [message]);

  const handleCopy = async () => {
    triggerHaptic(6);
    try {
      const payload = formatChatMessageForCopy(message, isPrivacyMode);
      if (!payload) return;
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // silencioso
    }
  };

  const handleExportPdf = async () => {
    if (pdfStatus === 'generating') return;
    triggerHaptic(8);
    setPdfStatus('generating');
    try {
      const { exportChatMessageToPdf } = await import('../../utils/pdfReport.js');
      const result = await exportChatMessageToPdf(message, {
        companyName,
        userName,
        userPrompt,
      });
      if (result === 'cancelled') {
        setPdfStatus('idle');
        return;
      }
      setPdfStatus(result);
      setTimeout(() => setPdfStatus('idle'), 2000);
    } catch {
      setPdfStatus('error');
      setTimeout(() => setPdfStatus('idle'), 2000);
    }
  };

  const criteriaButtonLabel = criteriaBlock?.meta
    ? `Critérios · ${criteriaBlock.meta.queriesCount} ${
        criteriaBlock.meta.queriesCount === 1 ? 'consulta' : 'consultas'
      }`
    : criteriaBlock?.title || 'Critérios';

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
          <MarkdownContent
            content={advancedSplit ? advancedSplit.thesis : message.content}
            isPrivacyMode={isPrivacyMode}
          />
        ) : isStreaming && !statusLabel && !hasVisualBlocks ? (
          <div className="inline-flex items-center gap-2 py-2 text-[12px] text-stone-500">
            <Loader2 className="w-3.5 h-3.5 text-[#0f3928] motion-safe:animate-spin shrink-0" />
            <span>Preparando resposta...</span>
          </div>
        ) : null}

        {hasVisualBlocks && (
          <ChatRichBlocks
            blocks={visualBlocks}
            isPrivacyMode={isPrivacyMode}
            hasLeadContent={Boolean(message.content)}
          />
        )}

        {/* Leitura Executiva posicionada logo abaixo do card (Modo Avançada — Regra 1 + 2 sem poluição) */}
        {advancedSplit && advancedSplit.insights.length > 0 && (
          <div className="mt-3 space-y-2 text-[13px] leading-[1.55] text-[#14261c] tabular-nums">
            {advancedSplit.insights.map((insight, idx) => (
              <p key={idx} className="break-words">
                {renderInlineMarkdown(maskPrivacyCurrency(insight, isPrivacyMode))}
              </p>
            ))}
          </div>
        )}

        {!isStreaming && canCopy && (
          <div className="mt-1.5">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleCopy}
                  aria-label="Copiar resposta"
                  className="min-h-[44px] px-2 -ml-2 rounded-xl text-[12px] font-medium text-stone-500 hover:text-[#0f3928] inline-flex items-center gap-1.5 active:scale-95 transition-[transform,color] cursor-pointer"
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

                {canExportPdf && (
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    disabled={pdfStatus === 'generating'}
                    aria-label="Exportar e compartilhar relatório em PDF"
                    className="min-h-[44px] px-2.5 rounded-xl text-[12px] font-medium text-stone-500 hover:text-[#0f3928] inline-flex items-center gap-1.5 active:scale-95 transition-[transform,color] cursor-pointer disabled:opacity-60"
                  >
                    {pdfStatus === 'generating' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin" />
                        <span>Gerando...</span>
                      </>
                    ) : pdfStatus === 'shared' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#0f3928]" />
                        <span className="text-[#0f3928]">Compartilhado</span>
                      </>
                    ) : pdfStatus === 'downloaded' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#0f3928]" />
                        <span className="text-[#0f3928]">PDF salvo</span>
                      </>
                    ) : pdfStatus === 'error' ? (
                      <>
                        <FileDown className="w-3.5 h-3.5 text-rose-700" />
                        <span className="text-rose-700">Tentar PDF</span>
                      </>
                    ) : (
                      <>
                        <FileDown className="w-3.5 h-3.5" />
                        <span>PDF</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {criteriaBlock ? (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(6);
                    setCriteriaOpen((prev) => !prev);
                  }}
                  aria-expanded={criteriaOpen}
                  className="min-h-[44px] px-2 -mr-2 rounded-xl text-[12px] font-semibold text-[#0f3928]/85 hover:text-[#0f3928] inline-flex items-center gap-1 active:scale-95 transition-[transform,color] tabular-nums cursor-pointer"
                >
                  <span>{criteriaButtonLabel}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-200 ${
                      criteriaOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              ) : message.mode === 'avancada' ? (
                <span className="text-[11px] font-semibold text-[#0f3928]/70 select-none">
                  Análise avançada
                </span>
              ) : null}
            </div>

            {criteriaBlock && criteriaOpen && (
              <div className="mt-1 rounded-2xl bg-stone-100/85 px-3.5 py-3 space-y-2.5">
                {criteriaBlock.items.map((item, idx) => (
                  <div key={idx} className="space-y-0.5">
                    <span className="block text-[11px] font-semibold text-stone-500">
                      {item.label}
                    </span>
                    <p className="text-[12px] text-[#14261c] leading-relaxed break-words">
                      {item.value}
                    </p>
                  </div>
                ))}
                {criteriaBlock.meta && (
                  <p className="text-[11px] text-stone-500 tabular-nums pt-0.5">
                    Atualizado agora · {criteriaBlock.meta.queriesCount}{' '}
                    {criteriaBlock.meta.queriesCount === 1 ? 'consulta' : 'consultas'} (
                    {criteriaBlock.meta.totalTimeMs >= 1000
                      ? `${(criteriaBlock.meta.totalTimeMs / 1000).toFixed(1).replace('.', ',')} s`
                      : `${criteriaBlock.meta.totalTimeMs} ms`}
                    )
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
ChatMessageBubble.displayName = 'ChatMessageBubble';
