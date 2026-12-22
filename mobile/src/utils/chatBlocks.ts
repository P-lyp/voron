import { ChatContentBlock, ChatMessageDTO } from '@ai-db/shared';
import { formatCurrency, formatDate, formatSaldo } from './formatters.js';

const CURRENCY_TEXT_REGEX = /R\$\s*[\d.,]+/g;
const DIGITS_ONLY_REGEX = /^\d+$/;
const LEADING_ZEROS_REGEX = /^0+(?=\d)/;
const DELTA_PERCENT_KEY_REGEX = /(?:VARIACAO|ALTA|AUMENTO|CRESCIMENTO|DIFERENCA|REAJUSTE)/i;

const compactNumberFormatter = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatTableCellValue(
  col: { key: string; label: string; format?: 'currency' | 'number' | 'percent' | 'date' | 'text' },
  raw: unknown,
  isPrivacyMode: boolean
): string {
  if (raw === null || raw === undefined || raw === '') return '—';
  if (col.format === 'currency') {
    return formatCurrency(Number(raw || 0), isPrivacyMode);
  }
  if (col.format === 'percent') {
    const num = Number(raw);
    if (!Number.isFinite(num)) return String(raw);
    const absFormatted = compactNumberFormatter.format(Math.abs(num));
    if (num < 0) return `−${absFormatted}%`;
    if (num > 0 && (DELTA_PERCENT_KEY_REGEX.test(col.key) || DELTA_PERCENT_KEY_REGEX.test(col.label))) {
      return `+${absFormatted}%`;
    }
    return `${absFormatted}%`;
  }
  if (col.format === 'number') {
    const num = Number(raw);
    return Number.isFinite(num) ? compactNumberFormatter.format(num) : String(raw);
  }
  if (col.format === 'date') {
    return formatDate(String(raw));
  }
  return String(raw);
}

export function maskPrivacyCurrency(text: string, isPrivacyMode: boolean): string {
  if (!isPrivacyMode) return text;
  return text.replace(CURRENCY_TEXT_REGEX, 'R$ ••••••');
}

export function formatDocNumber(raw?: string | null): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (DIGITS_ONLY_REGEX.test(clean)) {
    return clean.replace(LEADING_ZEROS_REGEX, '');
  }
  return clean;
}

function formatBlockForCopy(block: ChatContentBlock, isPrivacyMode: boolean): string | null {
  if (block.type === 'criteria_footer') {
    return null;
  }

  if (block.type === 'registration_link') {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const url = origin ? `${origin}/cadastro/${block.companySlug}` : `/cadastro/${block.companySlug}`;
    return `Link de auto-cadastro (${block.companyName}): ${url}`;
  }

  if (block.type === 'kpi_summary') {
    const primaryText =
      block.isCurrency !== false
        ? formatCurrency(block.primaryValue, isPrivacyMode)
        : block.primaryValue.toLocaleString('pt-BR');
    const lines = [block.title, `• ${block.primaryLabel}: ${primaryText}`];
    if (block.secondaryMetrics && block.secondaryMetrics.length > 0) {
      for (const m of block.secondaryMetrics) {
        const val =
          m.isCurrency && typeof m.value === 'number'
            ? formatCurrency(m.value, isPrivacyMode)
            : typeof m.value === 'number'
              ? m.value.toLocaleString('pt-BR')
              : formatDate(String(m.value));
        lines.push(`• ${m.label}: ${val}`);
      }
    }
    return lines.join('\n');
  }

  if (block.type === 'record_list') {
    const lines = [block.title];
    block.items.forEach((item, idx) => {
      const prefix = block.ranked ? `${idx + 1}.` : '•';
      const meta: string[] = [];
      if (item.docCode) meta.push(`#${formatDocNumber(item.docCode)}`);
      if (item.date) meta.push(`${item.dateLabel ? `${item.dateLabel} ` : ''}${formatDate(item.date)}`);
      if (item.secondary) meta.push(item.secondary);
      if (item.badge) meta.push(item.badge.label);

      const formattedVal =
        item.valueFormat === 'number'
          ? item.value.toLocaleString('pt-BR')
          : formatCurrency(item.value, isPrivacyMode);
      const signedVal =
        !isPrivacyMode && item.valueTone === 'negative'
          ? `-${formattedVal}`
          : !isPrivacyMode && item.valueTone === 'positive'
            ? `+${formattedVal}`
            : formattedVal;

      const metaSuffix = meta.length > 0 ? ` (${meta.join(' · ')})` : '';
      const shareSuffix =
        typeof item.sharePercent === 'number' &&
        Number.isFinite(item.sharePercent) &&
        item.sharePercent > 0
          ? ` (${item.sharePercent.toLocaleString('pt-BR', {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            })}%)`
          : '';
      lines.push(`${prefix} ${item.primary}${metaSuffix} — ${signedVal}${shareSuffix}`);
    });
    if (block.footer) {
      const footerVal =
        block.footer.isCurrency !== false
          ? formatCurrency(block.footer.value, isPrivacyMode)
          : block.footer.value.toLocaleString('pt-BR');
      lines.push(`${block.footer.label}: ${footerVal}`);
    }
    return lines.join('\n');
  }

  if (block.type === 'chart_bar') {
    const lines = [block.title];
    block.items.forEach((item, idx) => {
      const formattedVal =
        block.valueFormat === 'currency'
          ? formatCurrency(item.value, isPrivacyMode)
          : item.value.toLocaleString('pt-BR');
      const hintSuffix = item.hint ? ` (${maskPrivacyCurrency(item.hint, isPrivacyMode)})` : '';
      lines.push(`${idx + 1}. ${item.label} — ${formattedVal}${hintSuffix}`);
    });
    return lines.join('\n');
  }

  if (block.type === 'product_list') {
    const lines = [block.title || 'Produtos'];
    const showFisico = block.itensConfig?.exibirSaldoFisico !== false;
    const showFiscal = Boolean(block.itensConfig?.exibirSaldoFiscal);
    for (const item of block.items) {
      const saldo1 = item.saldoFisico ?? item.saldo;
      const saldoParts: string[] = [];
      if (showFisico) {
        saldoParts.push(`${showFiscal ? 'Fís: ' : ''}${formatSaldo(saldo1)} ${item.unidade}`);
      }
      if (showFiscal) {
        saldoParts.push(`Fisc: ${formatSaldo(item.saldoFiscal ?? 0)}`);
      }
      const stockInfo = saldoParts.length > 0 ? ` · Estoque: ${saldoParts.join(' | ')}` : '';
      lines.push(
        `• [${item.codigo}] ${item.nome} — ${formatCurrency(item.preco, isPrivacyMode)}${stockInfo}`
      );
    }
    return lines.join('\n');
  }

  if (block.type === 'customer_list') {
    const lines = [block.title || 'Clientes'];
    for (const cli of block.customers) {
      const extras = [
        cli.cpfCnpj,
        cli.cidade ? `${cli.cidade}${cli.uf ? `/${cli.uf}` : ''}` : '',
        cli.telefone,
      ].filter(Boolean);
      const extraSuffix = extras.length > 0 ? ` — ${extras.join(' · ')}` : '';
      lines.push(`• [${cli.codcfo}] ${cli.nome}${extraSuffix}`);
    }
    return lines.join('\n');
  }

  if (block.type === 'table') {
    const lines = [block.title || 'Resultados'];
    for (const row of block.rows) {
      const cells = block.columns.map((col) => {
        const formatted = formatTableCellValue(col, row[col.key], isPrivacyMode);
        return `${col.label}: ${formatted}`;
      });
      lines.push(`• ${cells.join(' | ')}`);
    }
    return lines.join('\n');
  }

  return null;
}

/**
 * Serializa a mensagem completa da IA (síntese textual + blocos visuais)
 * em texto limpo pronto para colar no WhatsApp ou e-mail.
 */
export function formatChatMessageForCopy(
  message: ChatMessageDTO,
  isPrivacyMode: boolean
): string {
  const sections: string[] = [];
  const baseText = maskPrivacyCurrency((message.content || '').trim(), isPrivacyMode);
  if (baseText) {
    sections.push(baseText);
  }

  if (message.blocks && message.blocks.length > 0) {
    for (const block of message.blocks) {
      const serialized = formatBlockForCopy(block, isPrivacyMode);
      if (serialized) {
        sections.push(serialized);
      }
    }
  }

  return sections.join('\n\n').trim();
}

function summarizeBlockForHistory(block: ChatContentBlock): string | null {
  if (block.type === 'criteria_footer' || block.type === 'registration_link') {
    return null;
  }

  if (block.type === 'record_list') {
    const items = block.items
      .slice(0, 8)
      .map((item, idx) => {
        const doc = item.docCode ? `doc=${item.docCode}` : '';
        const dt = item.date ? `data=${item.date}` : '';
        const sec = item.secondary ? item.secondary : '';
        const badge = item.badge ? item.badge.label : '';
        const meta = [doc, dt, sec, badge].filter(Boolean).join(', ');
        const val =
          item.valueFormat === 'number'
            ? item.value.toLocaleString('pt-BR')
            : `R$ ${item.value.toFixed(2)}`;
        return `${idx + 1}) ${item.primary}${meta ? ` (${meta})` : ''}: ${val}`;
      })
      .join('; ');
    return `${block.title}: ${items}`;
  }

  if (block.type === 'kpi_summary') {
    const primary =
      block.isCurrency !== false ? `R$ ${block.primaryValue.toFixed(2)}` : String(block.primaryValue);
    const sec = (block.secondaryMetrics || [])
      .map((m) =>
        `${m.label}=${m.isCurrency && typeof m.value === 'number' ? `R$ ${m.value.toFixed(2)}` : m.value}`
      )
      .join(', ');
    return `${block.title}: ${block.primaryLabel}=${primary}${sec ? ` (${sec})` : ''}`;
  }

  if (block.type === 'chart_bar') {
    const items = block.items
      .slice(0, 8)
      .map((item, idx) => {
        const val =
          block.valueFormat === 'currency' ? `R$ ${item.value.toFixed(2)}` : String(item.value);
        return `${idx + 1}) ${item.label}: ${val}${item.hint ? ` (${item.hint})` : ''}`;
      })
      .join('; ');
    return `${block.title}: ${items}`;
  }

  if (block.type === 'product_list') {
    const items = block.items
      .slice(0, 6)
      .map((p) => `[${p.codigo}] ${p.nome}: R$ ${p.preco.toFixed(2)}, saldo=${p.saldoFisico ?? p.saldo}`)
      .join('; ');
    return `${block.title || 'Produtos'}: ${items}`;
  }

  if (block.type === 'customer_list') {
    const items = block.customers
      .slice(0, 6)
      .map((c) => `[${c.codcfo}] ${c.nome}${c.cidade ? ` (${c.cidade})` : ''}`)
      .join('; ');
    return `${block.title || 'Clientes'}: ${items}`;
  }

  if (block.type === 'table') {
    const rows = block.rows
      .slice(0, 6)
      .map((row, idx) => {
        const cols = block.columns
          .map((c) => `${c.label}=${formatTableCellValue(c, row[c.key], false)}`)
          .join(', ');
        return `${idx + 1}) ${cols}`;
      })
      .join('; ');
    return `${block.title || 'Tabela'}: ${rows}`;
  }

  return null;
}

/**
 * Monta o conteúdo da mensagem enviado no histórico recente para a IA,
 * preservando códigos e registros exibidos apenas nos blocos visuais
 * para garantir precisão em perguntas de acompanhamento.
 */
export function formatMessageForHistory(message: ChatMessageDTO): string {
  const base = (message.content || '').trim();
  if (message.role !== 'assistant' || !message.blocks || message.blocks.length === 0) {
    return base;
  }

  const summaries = message.blocks
    .map(summarizeBlockForHistory)
    .filter((s): s is string => Boolean(s));

  if (summaries.length === 0) {
    return base;
  }

  const blockContext = `[Dados exibidos na interface: ${summaries.join(' | ')}]`;
  return base ? `${base}\n${blockContext}` : blockContext;
}

/**
 * Indica se a resposta da IA contém blocos estruturados adequados
 * para exportação em relatório executivo PDF.
 */
export function isReportableChatMessage(message: ChatMessageDTO): boolean {
  if (message.role !== 'assistant' || !Array.isArray(message.blocks) || message.blocks.length === 0) {
    return false;
  }

  return message.blocks.some((block) => {
    if (block.type === 'kpi_summary') return true;
    if (block.type === 'record_list') return block.items.length > 0;
    if (block.type === 'chart_bar') return block.items.length > 0;
    if (block.type === 'table') return block.rows.length > 0;
    if (block.type === 'product_list') return block.items.length > 0;
    if (block.type === 'customer_list') return block.customers.length > 0;
    return false;
  });
}
