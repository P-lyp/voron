import React, { useState } from 'react';
import { ChatContentBlock } from '@ai-db/shared';
import { formatCurrency, formatDate, formatSaldo, toSentenceCase } from '../../utils/formatters.js';
import { formatDocNumber, formatTableCellValue } from '../../utils/chatBlocks.js';
import { Check, ChevronDown, Copy, MessageCircle, Share2, ShieldCheck } from 'lucide-react';
import { triggerHaptic } from '../../utils/haptics.js';

const CODE_COL_KEY_REGEX = /^(?:CODPRD|CODCFO|CODIGOREDUZIDO|CODVEN|CODVEN1|NUMEROMOV|NUMERODOCUMENTO|DOC|CODIGO|IDMOV|IDLAN)$/i;
const CODE_COL_LABEL_REGEX = /^(?:c[oó]d\.?|c[oó]digo|doc|documento)$/i;

interface ChatRichBlocksProps {
  blocks: ChatContentBlock[];
  isPrivacyMode: boolean;
  hasLeadContent?: boolean;
}

const BADGE_TONE_CLASSES: Record<'emerald' | 'amber' | 'rose' | 'neutral', string> = {
  emerald: 'bg-emerald-50 text-emerald-800',
  amber: 'bg-amber-50 text-amber-900',
  rose: 'bg-rose-50 text-rose-800',
  neutral: 'bg-stone-100 text-stone-600',
};

const RegistrationLinkCard: React.FC<{
  companySlug: string;
  companyName: string;
  modo: 'direto' | 'pre_aprovacao';
}> = ({ companySlug, companyName, modo }) => {
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const registrationUrl = `${origin}/cadastro/${companySlug}`;
  const whatsappMessage = `Olá! Para agilizarmos seu atendimento na *${companyName}*, acesse o link seguro abaixo para preencher seu cadastro:\n\n${registrationUrl}\n\nLeva menos de 1 minuto.`;

  const handleCopy = async () => {
    triggerHaptic(8);
    try {
      await navigator.clipboard.writeText(registrationUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // fallback silencioso
    }
  };

  const handleWhatsApp = () => {
    triggerHaptic(8);
    window.open(`https://wa.me/?text=${encodeURIComponent(whatsappMessage)}`, '_blank');
  };

  return (
    <div className="bg-white rounded-2xl p-4 space-y-3 animate-block-enter">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-[13px] font-bold text-[#0f291e] leading-snug">
            Link de auto-cadastro de clientes
          </h4>
          <p className="text-[12px] text-stone-500 mt-0.5 leading-snug">
            {modo === 'direto'
              ? 'Gravação direta no sistema após o preenchimento.'
              : 'Entra na fila de aprovação em Explorar › Clientes.'}
          </p>
        </div>
        <div className="w-8 h-8 rounded-xl bg-emerald-50 text-[#0f3928] flex items-center justify-center shrink-0">
          <Share2 className="w-4 h-4" />
        </div>
      </div>

      <div className="px-3 py-2.5 rounded-xl bg-stone-100/90 text-[12px] font-mono text-stone-700 break-all select-all">
        {registrationUrl}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={handleCopy}
          className={`min-h-[44px] px-3 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-[transform,background-color,color,width] cursor-pointer ${
            copied
              ? 'bg-emerald-100 text-[#0f3928]'
              : 'bg-stone-100 hover:bg-stone-200/80 text-stone-800'
          }`}
        >
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          <span>{copied ? 'Copiado' : 'Copiar link'}</span>
        </button>

        <button
          type="button"
          onClick={handleWhatsApp}
          className="min-h-[44px] px-3 rounded-xl bg-[#0f3928] hover:bg-[#144733] text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-[transform,background-color,color,width] cursor-pointer"
        >
          <MessageCircle className="w-4 h-4" />
          <span>WhatsApp</span>
        </button>
      </div>
    </div>
  );
};

const CriteriaFooterCard: React.FC<{
  title?: string;
  items: Array<{ label: string; value: string }>;
  meta?: { queriesCount: number; totalTimeMs: number; truncated?: boolean };
}> = ({ title = 'Critérios do cálculo', items, meta }) => {
  const [expanded, setExpanded] = useState(false);

  const metaSummary = meta
    ? `${meta.queriesCount} ${meta.queriesCount === 1 ? 'consulta' : 'consultas'} · ${meta.totalTimeMs} ms`
    : null;

  return (
    <div className="rounded-2xl bg-stone-100/80 overflow-hidden animate-block-enter">
      <button
        type="button"
        onClick={() => {
          triggerHaptic(6);
          setExpanded((prev) => !prev);
        }}
        aria-expanded={expanded}
        className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-stone-200/55 active:scale-[0.99] transition-[transform,background-color] cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="w-4 h-4 text-[#0f3928] shrink-0" />
          <span className="text-[12px] font-semibold text-[#0f291e] leading-snug">{title}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {metaSummary && (
            <span className="text-[11px] font-medium text-stone-500 tabular-nums">
              {metaSummary}
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-stone-500 transition-transform duration-200 ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </div>
      </button>

      {expanded && (
        <div className="px-3.5 pb-3.5 pt-1 space-y-2.5">
          {items.map((item, idx) => (
            <div key={idx} className="space-y-0.5">
              <span className="block text-[11px] font-semibold text-stone-500">{item.label}</span>
              <p className="text-[12px] text-[#14261c] leading-relaxed break-words">{item.value}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const ChatRichBlocks: React.FC<ChatRichBlocksProps> = React.memo(({
  blocks,
  isPrivacyMode,
  hasLeadContent = true,
}) => {
  if (!blocks || blocks.length === 0) return null;

  return (
    <div className={`${hasLeadContent ? 'mt-3' : 'mt-1'} space-y-2.5`}>
      {blocks.map((block, index) => {
        if (block.type === 'kpi_summary') {
          const primaryText =
            block.isCurrency !== false
              ? formatCurrency(block.primaryValue, isPrivacyMode)
              : block.primaryValue.toLocaleString('pt-BR');

          return (
            <div key={index} className="bg-emerald-50/75 rounded-2xl p-4 space-y-3 animate-block-enter">
              <div>
                <p className="text-[12px] font-semibold text-emerald-900/80">{block.title}</p>
                <p className="text-[24px] font-extrabold text-[#0f291e] tracking-tight tabular-nums leading-tight mt-1">
                  {primaryText}
                </p>
                <p className="text-[11px] font-medium text-emerald-900/70 mt-0.5">
                  {block.primaryLabel}
                </p>
              </div>

              {block.secondaryMetrics && block.secondaryMetrics.length > 0 && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 pt-2.5 border-t border-emerald-900/10">
                  {block.secondaryMetrics.map((metric, mIdx) => {
                    const formatted =
                      metric.isCurrency && typeof metric.value === 'number'
                        ? formatCurrency(metric.value, isPrivacyMode)
                        : typeof metric.value === 'number'
                        ? metric.value.toLocaleString('pt-BR')
                        : formatDate(String(metric.value));

                    return (
                      <div key={mIdx} className="min-w-0">
                        <span className="block text-[11px] text-stone-600">{metric.label}</span>
                        <span className="block text-[13px] font-bold text-[#0f291e] tabular-nums mt-0.5">
                          {formatted}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        }

        if (block.type === 'chart_bar') {
          const maxVal = Math.max(...block.items.map((i) => Math.abs(i.value)), 1);

          return (
            <div key={index} className="bg-white rounded-2xl p-4 space-y-3 animate-block-enter">
              <div>
                <h4 className="text-[13px] font-bold text-[#0f291e] leading-snug">{block.title}</h4>
                {block.subtitle && (
                  <p className="text-[11px] text-stone-500 mt-0.5">{block.subtitle}</p>
                )}
              </div>

              <div className="space-y-3">
                {block.items.map((item, iIdx) => {
                  const pct = Math.max(6, Math.round((Math.abs(item.value) / maxVal) * 100));
                  const formattedValue =
                    block.valueFormat === 'currency'
                      ? formatCurrency(item.value, isPrivacyMode)
                      : item.value.toLocaleString('pt-BR');

                  return (
                    <div key={iIdx} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[12px] font-semibold text-[#14261c] leading-snug break-words">
                          {toSentenceCase(item.label)}
                        </span>
                        <span className="text-[12px] font-bold text-[#0f291e] tabular-nums shrink-0">
                          {formattedValue}
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-stone-100 overflow-hidden">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full rounded-full transition-[transform,background-color,color,width] duration-500 ${
                            iIdx === 0 ? 'bg-[#0f3928]' : 'bg-emerald-700/65'
                          }`}
                        />
                      </div>
                      {item.hint && (
                        <span className="block text-[11px] text-stone-500 tabular-nums">
                          {item.hint}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        }

        if (block.type === 'product_list') {
          const showFisico = block.itensConfig?.exibirSaldoFisico !== false;
          const showFiscal = Boolean(block.itensConfig?.exibirSaldoFiscal);

          return (
            <div key={index} className="bg-white rounded-2xl overflow-hidden animate-block-enter">
              {block.title && (
                <div className="px-4 pt-3.5 pb-2">
                  <h4 className="text-[13px] font-bold text-[#0f291e]">{block.title}</h4>
                </div>
              )}
              <div className="divide-y divide-stone-100">
                {block.items.map((item) => {
                  const saldo1 = item.saldoFisico ?? item.saldo;
                  const saldo2 = item.saldoFiscal ?? 0;

                  return (
                    <div key={item.codigo} className="px-4 py-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono font-semibold text-stone-600 bg-stone-100 px-2 py-0.5 rounded-md">
                          {item.codigo}
                        </span>
                        <span className="text-[11px] font-medium text-stone-500">
                          {item.unidade || 'UN'}
                        </span>
                      </div>

                      <p className="text-[13px] font-semibold text-[#14261c] leading-snug break-words">
                        {item.nome}
                      </p>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[14px] font-bold text-[#0f3928] tabular-nums">
                          {formatCurrency(item.preco, isPrivacyMode)}
                        </span>

                        <div className="flex items-center gap-1.5 flex-wrap justify-end">
                          {showFisico && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold tabular-nums ${
                                saldo1 > 0
                                  ? 'bg-emerald-50 text-emerald-900'
                                  : saldo1 < 0
                                  ? 'bg-rose-50 text-rose-800'
                                  : 'bg-stone-100 text-stone-600'
                              }`}
                            >
                              {showFiscal ? 'Fís: ' : ''}
                              {formatSaldo(saldo1)} {item.unidade}
                            </span>
                          )}
                          {showFiscal && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold tabular-nums ${
                                saldo2 > 0
                                  ? 'bg-sky-50 text-sky-900'
                                  : saldo2 < 0
                                  ? 'bg-rose-50 text-rose-800'
                                  : 'bg-stone-100 text-stone-600'
                              }`}
                            >
                              Fisc: {formatSaldo(saldo2)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        }

        if (block.type === 'customer_list') {
          return (
            <div key={index} className="bg-white rounded-2xl overflow-hidden animate-block-enter">
              {block.title && (
                <div className="px-4 pt-3.5 pb-2">
                  <h4 className="text-[13px] font-bold text-[#0f291e]">{block.title}</h4>
                </div>
              )}
              <div className="divide-y divide-stone-100">
                {block.customers.map((cli) => {
                  const phoneClean = cli.telefone ? cli.telefone.replace(/\D/g, '') : '';
                  const whatsappUrl = phoneClean
                    ? `https://wa.me/55${phoneClean}?text=${encodeURIComponent(
                        `Olá ${cli.nome}, tudo bem?`
                      )}`
                    : null;

                  return (
                    <div
                      key={cli.codcfo}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[11px] font-mono font-bold text-[#0f3928] bg-emerald-50 px-2 py-0.5 rounded-md">
                            {cli.codcfo}
                          </span>
                          <span className="text-[13px] font-semibold text-[#14261c] break-words leading-snug">
                            {cli.nome}
                          </span>
                        </div>
                        <div className="text-[11px] text-stone-500 flex items-center gap-1.5 flex-wrap tabular-nums">
                          {cli.cpfCnpj && <span>{cli.cpfCnpj}</span>}
                          {cli.cidade && (
                            <span>
                              • {cli.cidade}
                              {cli.uf ? `/${cli.uf}` : ''}
                            </span>
                          )}
                        </div>
                      </div>

                      {whatsappUrl && (
                        <a
                          href={whatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Conversar no WhatsApp com ${cli.nome}`}
                          className="w-11 h-11 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-[#0f3928] flex items-center justify-center shrink-0 active:scale-95 transition-[transform,background-color,color,width]"
                        >
                          <MessageCircle className="w-5 h-5" />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        }

        if (block.type === 'record_list') {
          const countLabel =
            block.totalCount && block.totalCount > block.items.length
              ? `${block.items.length} de ${block.totalCount}`
              : block.items.length > 1
                ? `${block.items.length} itens`
                : null;

          return (
            <div key={index} className="bg-white rounded-2xl overflow-hidden animate-block-enter">
              <div className="px-4 pt-3.5 pb-2.5 flex items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-[13px] font-bold text-[#0f291e] leading-snug">
                    {block.title}
                  </h4>
                  {block.subtitle && (
                    <p className="text-[11px] text-stone-500 mt-0.5 leading-snug">
                      {block.subtitle}
                    </p>
                  )}
                </div>
                {countLabel && (
                  <span className="text-[11px] font-medium text-stone-400 tabular-nums shrink-0">
                    {countLabel}
                  </span>
                )}
              </div>

              <div className="divide-y divide-stone-100">
                {block.items.map((item, rIdx) => {
                  const shortDoc = item.docCode ? formatDocNumber(item.docCode) : '';
                  const formattedDate = item.date ? formatDate(item.date) : '';
                  const formattedValue =
                    item.valueFormat === 'number'
                      ? item.value.toLocaleString('pt-BR')
                      : formatCurrency(item.value, isPrivacyMode);
                  const displayValue =
                    !isPrivacyMode && item.valueTone === 'negative'
                      ? `−${formattedValue}`
                      : !isPrivacyMode && item.valueTone === 'positive'
                        ? `+${formattedValue}`
                        : formattedValue;
                  const valueColorClass =
                    item.valueTone === 'negative'
                      ? 'text-rose-700'
                      : item.valueTone === 'positive'
                        ? 'text-[#0f3928]'
                        : 'text-[#0f291e]';

                  const metaItems: Array<{ key: string; content: React.ReactNode }> = [];
                  if (shortDoc) {
                    metaItems.push({
                      key: 'doc',
                      content: <span className="font-medium text-stone-500">#{shortDoc}</span>,
                    });
                  }
                  if (formattedDate) {
                    metaItems.push({
                      key: 'date',
                      content: (
                        <span>
                          {item.dateLabel ? `${item.dateLabel} ` : ''}
                          {formattedDate}
                        </span>
                      ),
                    });
                  }
                  if (item.secondary) {
                    metaItems.push({
                      key: 'sec',
                      content: <span className="break-words">{item.secondary}</span>,
                    });
                  }

                  return (
                    <div
                      key={item.id ?? `${rIdx}-${shortDoc || item.primary}`}
                      className="px-4 py-3 flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 flex-1 min-w-0">
                        {block.ranked && (
                          <span
                            className={`w-4 pt-[2px] text-[12px] font-bold tabular-nums shrink-0 ${
                              rIdx === 0 ? 'text-[#0f3928]' : 'text-stone-400'
                            }`}
                          >
                            {rIdx + 1}
                          </span>
                        )}

                        <div className="flex-1 min-w-0 space-y-1">
                          <p className="text-[13px] font-semibold text-[#14261c] leading-snug break-words">
                            {item.primary}
                          </p>

                          {(metaItems.length > 0 || item.badge) && (
                            <div className="flex items-center gap-x-1.5 gap-y-1 flex-wrap text-[11px] text-stone-500 tabular-nums leading-snug">
                              {metaItems.map((meta, mIdx) => (
                                <React.Fragment key={meta.key}>
                                  {mIdx > 0 && <span className="text-stone-300">·</span>}
                                  {meta.content}
                                </React.Fragment>
                              ))}

                              {item.badge && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold leading-none ${
                                    BADGE_TONE_CLASSES[item.badge.tone]
                                  }`}
                                >
                                  {item.badge.label}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0 pt-[1px] space-y-0.5">
                        <span
                          className={`block text-[13.5px] font-bold tabular-nums whitespace-nowrap leading-snug ${valueColorClass}`}
                        >
                          {displayValue}
                        </span>
                        {typeof item.sharePercent === 'number' &&
                          Number.isFinite(item.sharePercent) &&
                          item.sharePercent > 0 && (
                            <span className="block text-[11px] font-medium text-stone-500 tabular-nums whitespace-nowrap leading-snug">
                              {item.sharePercent.toLocaleString('pt-BR', {
                                minimumFractionDigits: 1,
                                maximumFractionDigits: 1,
                              })}
                              %
                            </span>
                          )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {block.footer && (
                <div className="px-4 py-2.5 bg-stone-50/85 border-t border-stone-100 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-stone-500">
                    {block.footer.label}
                  </span>
                  <span className="text-[13px] font-extrabold text-[#0f291e] tabular-nums whitespace-nowrap">
                    {block.footer.isCurrency !== false
                      ? formatCurrency(block.footer.value, isPrivacyMode)
                      : block.footer.value.toLocaleString('pt-BR')}
                  </span>
                </div>
              )}
            </div>
          );
        }

        if (block.type === 'table') {
          const codeCol =
            block.columns.length >= 2
              ? block.columns.find(
                  (col) => CODE_COL_KEY_REGEX.test(col.key) || CODE_COL_LABEL_REGEX.test(col.label.trim())
                )
              : undefined;

          const primaryCol =
            block.columns.find(
              (col) => col !== codeCol && (col.format === 'text' || !col.format)
            ) ||
            block.columns.find((col) => col !== codeCol && col.format === 'date');

          const metricCols = block.columns.filter((col) => col !== primaryCol && col !== codeCol);
          const countLabel =
            block.rows.length > 1 ? `${block.rows.length} itens` : block.rows.length === 1 ? '1 item' : null;

          return (
            <div key={index} className="bg-white rounded-2xl overflow-hidden animate-block-enter">
              {(block.title || countLabel) && (
                <div className="px-4 pt-3.5 pb-2.5 flex items-baseline justify-between gap-2">
                  <h4 className="text-[13px] font-bold text-[#0f291e] leading-snug">
                    {block.title || 'Resultado da análise'}
                  </h4>
                  {countLabel && (
                    <span className="text-[11px] font-medium text-stone-400 tabular-nums shrink-0">
                      {countLabel}
                    </span>
                  )}
                </div>
              )}

              <div className="divide-y divide-stone-100">
                {block.rows.map((row, rIdx) => {
                  const rawTitle = primaryCol ? row[primaryCol.key] : undefined;
                  const titleText =
                    primaryCol && rawTitle !== null && rawTitle !== undefined && rawTitle !== ''
                      ? formatTableCellValue(primaryCol, rawTitle, isPrivacyMode)
                      : null;
                  const rawCode = codeCol ? row[codeCol.key] : undefined;
                  const codeText =
                    rawCode !== null && rawCode !== undefined && String(rawCode).trim() !== ''
                      ? String(rawCode).trim()
                      : null;

                  // Caso compacto: 1 título + 1 métrica (renderização limpa em linha única)
                  if (titleText && metricCols.length === 1) {
                    const onlyMetric = metricCols[0];
                    const formattedVal = formatTableCellValue(onlyMetric, row[onlyMetric.key], isPrivacyMode);
                    const isNeg =
                      (onlyMetric.format === 'percent' || onlyMetric.format === 'currency' || onlyMetric.format === 'number') &&
                      Number(row[onlyMetric.key]) < 0;

                    return (
                      <div key={rIdx} className="px-4 py-3 flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0 space-y-0.5">
                          <p className="text-[13px] font-semibold text-[#14261c] leading-snug break-words">
                            {titleText}
                          </p>
                          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-stone-500 tabular-nums">
                            {codeText && <span>Cód. {codeText}</span>}
                            {codeText && <span className="text-stone-300">·</span>}
                            <span>{onlyMetric.label}</span>
                          </div>
                        </div>
                        <span
                          className={`text-[13.5px] font-bold tabular-nums whitespace-nowrap shrink-0 pt-[1px] ${
                            isNeg ? 'text-rose-700' : 'text-[#0f291e]'
                          }`}
                        >
                          {formattedVal}
                        </span>
                      </div>
                    );
                  }

                  const gridCols = titleText || codeText ? metricCols : block.columns;

                  return (
                    <div key={rIdx} className="px-4 py-3.5 space-y-2.5">
                      {(titleText || codeText) && (
                        <div className="space-y-0.5">
                          {titleText ? (
                            <>
                              <p className="text-[13px] font-semibold text-[#14261c] leading-snug break-words">
                                {titleText}
                              </p>
                              {codeText && (
                                <span className="block text-[11px] text-stone-500 tabular-nums">
                                  Cód. {codeText}
                                </span>
                              )}
                            </>
                          ) : (
                            <p className="text-[13px] font-semibold text-[#14261c] tabular-nums leading-snug break-words">
                              Cód. {codeText}
                            </p>
                          )}
                        </div>
                      )}

                      {gridCols.length > 0 && (
                        <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                          {gridCols.map((col) => {
                            const rawVal = row[col.key];
                            const formatted = formatTableCellValue(col, rawVal, isPrivacyMode);
                            const isLongText =
                              (col.format === 'text' || !col.format) && formatted.length > 26;
                            const numVal = Number(rawVal);
                            const isNegative =
                              (col.format === 'percent' || col.format === 'currency' || col.format === 'number') &&
                              Number.isFinite(numVal) &&
                              numVal < 0;

                            return (
                              <div
                                key={col.key}
                                className={`min-w-0 ${isLongText ? 'col-span-2' : ''}`}
                              >
                                <span className="block text-[11px] text-stone-500 leading-tight">
                                  {col.label}
                                </span>
                                <span
                                  className={`block text-[13px] font-bold tabular-nums leading-snug mt-0.5 break-words ${
                                    isNegative ? 'text-rose-700' : 'text-[#0f291e]'
                                  }`}
                                >
                                  {formatted}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        }

        if (block.type === 'registration_link') {
          return (
            <RegistrationLinkCard
              key={index}
              companySlug={block.companySlug}
              companyName={block.companyName}
              modo={block.modo}
            />
          );
        }

        if (block.type === 'criteria_footer') {
          return (
            <CriteriaFooterCard
              key={index}
              title={block.title}
              items={block.items}
              meta={block.meta}
            />
          );
        }

        return null;
      })}
    </div>
  );
});
ChatRichBlocks.displayName = 'ChatRichBlocks';
