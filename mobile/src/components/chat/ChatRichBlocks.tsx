import React, { useState } from 'react';
import { ChatContentBlock } from '@ai-db/shared';
import { formatCurrency, formatDate, formatSaldo, toSentenceCase } from '../../utils/formatters.js';
import { Check, Copy, MessageCircle, Share2 } from 'lucide-react';

interface ChatRichBlocksProps {
  blocks: ChatContentBlock[];
  isPrivacyMode: boolean;
}

const RegistrationLinkCard: React.FC<{
  companySlug: string;
  companyName: string;
  modo: 'direto' | 'pre_aprovacao';
}> = ({ companySlug, companyName, modo }) => {
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const registrationUrl = `${origin}/cadastro/${companySlug}`;
  const whatsappMessage = `Olá! Para agilizarmos seu atendimento na *${companyName}*, acesse o link seguro abaixo para preencher seu cadastro:\n\n${registrationUrl}\n\nLeva menos de 1 minuto.`;

  const triggerHaptic = () => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(8);
    }
  };

  const handleCopy = async () => {
    triggerHaptic();
    try {
      await navigator.clipboard.writeText(registrationUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // fallback silencioso
    }
  };

  const handleWhatsApp = () => {
    triggerHaptic();
    window.open(`https://wa.me/?text=${encodeURIComponent(whatsappMessage)}`, '_blank');
  };

  return (
    <div className="bg-white rounded-2xl p-4 space-y-3">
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

export const ChatRichBlocks: React.FC<ChatRichBlocksProps> = React.memo(({ blocks, isPrivacyMode }) => {
  if (!blocks || blocks.length === 0) return null;

  return (
    <div className="mt-3 space-y-2.5">
      {blocks.map((block, index) => {
        if (block.type === 'kpi_summary') {
          const primaryText =
            block.isCurrency !== false
              ? formatCurrency(block.primaryValue, isPrivacyMode)
              : block.primaryValue.toLocaleString('pt-BR');

          return (
            <div key={index} className="bg-emerald-50/75 rounded-2xl p-4 space-y-3">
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
            <div key={index} className="bg-white rounded-2xl p-4 space-y-3">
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
            <div key={index} className="bg-white rounded-2xl overflow-hidden">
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
            <div key={index} className="bg-white rounded-2xl overflow-hidden">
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

        if (block.type === 'table') {
          return (
            <div key={index} className="bg-white rounded-2xl overflow-hidden">
              {block.title && (
                <div className="px-4 pt-3.5 pb-2">
                  <h4 className="text-[13px] font-bold text-[#0f291e]">{block.title}</h4>
                </div>
              )}
              <div className="overflow-x-auto no-scrollbar">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-stone-50 text-[11px] font-semibold text-stone-500">
                      {block.columns.map((col) => (
                        <th
                          key={col.key}
                          className={`px-3.5 py-2 whitespace-nowrap ${
                            col.format === 'currency' || col.format === 'number' ? 'text-right' : ''
                          }`}
                        >
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-[12px] text-[#14261c]">
                    {block.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {block.columns.map((col) => {
                          const raw = row[col.key];
                          let formatted = raw === null || raw === undefined ? '—' : String(raw);
                          if (col.format === 'currency') {
                            formatted = formatCurrency(Number(raw || 0), isPrivacyMode);
                          } else if (col.format === 'number') {
                            formatted = Number(raw || 0).toLocaleString('pt-BR');
                          } else if (col.format === 'date') {
                            formatted = formatDate(String(raw || ''));
                          }
                          return (
                            <td
                              key={col.key}
                              className={`px-3.5 py-2.5 leading-snug ${
                                col.format === 'currency' || col.format === 'number'
                                  ? 'text-right font-semibold tabular-nums whitespace-nowrap'
                                  : col.format === 'date'
                                  ? 'tabular-nums whitespace-nowrap text-stone-600'
                                  : 'max-w-[170px] break-words'
                              }`}
                            >
                              {formatted}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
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

        return null;
      })}
    </div>
  );
});
ChatRichBlocks.displayName = 'ChatRichBlocks';
