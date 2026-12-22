import { ChatContentBlock, ChatMessageDTO } from '@ai-db/shared';
import { formatCurrency, formatDate, formatSaldo, toSentenceCase } from './formatters.js';
import { formatDocNumber, formatTableCellValue } from './chatBlocks.js';

export type PdfExportResult = 'shared' | 'downloaded' | 'cancelled';

export interface PdfReportContext {
  companyName?: string;
  userName?: string;
  userPrompt?: string;
}

type RGB = [number, number, number];

const COLORS = {
  forestPrimary: [15, 57, 40] as RGB, // #0f3928
  deepForest: [15, 41, 30] as RGB, // #0f291e
  bodyInk: [20, 38, 28] as RGB, // #14261c
  mutedStone: [120, 113, 108] as RGB, // #78716c
  emeraldTint: [236, 253, 245] as RGB, // #ecfdf5
  emeraldBar: [4, 120, 87] as RGB, // #047857
  warmSurface: [247, 247, 245] as RGB, // #f7f7f5
  trackStone: [245, 245, 244] as RGB, // #f5f5f4
  hairline: [231, 229, 228] as RGB, // #e7e5e4
  alertRose: [190, 18, 60] as RGB, // #be123c
  amberInk: [146, 64, 14] as RGB, // #92400e
  white: [255, 255, 255] as RGB,
};

const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const MARGIN_X = 15;
const MARGIN_TOP = 15;
const MARGIN_BOTTOM = 18;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const MAX_Y = PAGE_HEIGHT - MARGIN_BOTTOM;

const WIN_ANSI_ALLOWED_REGEX =
  /[^\t\n\r\x20-\x7E\xA0-\xFF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u201A\u201E\u2020\u2021\u2022\u2030\u2039\u203A\u20AC\u2122]/g;

const INLINE_MARKDOWN_REGEX = /(\*\*[^*]+\*\*|\*[^\s*](?:[^*\n]*[^\s*])?\*|`[^`]+`)/g;

const percentFormatter = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

let cachedLogoDataUrl: string | null | undefined;

/**
 * Normaliza textos para compatibilidade total com fontes nativas WinAnsi do jsPDF,
 * preservando acentuação pt-BR e removendo símbolos/emojis que quebram a renderização.
 */
function sanitizePdfText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/[\u00A0\u202F]/g, ' ')
    .replace(/\u2212/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2260/g, '!=')
    .replace(/\u2026/g, '...')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(WIN_ANSI_ALLOWED_REGEX, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function stripInlineMarkdown(text: string): string {
  return sanitizePdfText(
    text
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^\s*](?:[^*\n]*[^\s*])?)\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
  );
}

interface TextSegment {
  text: string;
  bold: boolean;
}

function parseInlineBoldSegments(line: string): TextSegment[] {
  const parts = line.split(INLINE_MARKDOWN_REGEX);
  const segments: TextSegment[] = [];

  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const cleaned = sanitizeKeepEdgeSpaces(part.slice(2, -2));
      if (cleaned) segments.push({ text: cleaned, bold: true });
    } else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      const cleaned = sanitizeKeepEdgeSpaces(part.slice(1, -1));
      if (cleaned) segments.push({ text: cleaned, bold: false });
    } else if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      const cleaned = sanitizeKeepEdgeSpaces(part.slice(1, -1));
      if (cleaned) segments.push({ text: cleaned, bold: true });
    } else {
      const cleaned = sanitizeKeepEdgeSpaces(part);
      if (cleaned) segments.push({ text: cleaned, bold: false });
    }
  }

  return segments;
}

function sanitizeKeepEdgeSpaces(raw: string): string {
  return raw
    .replace(/[\u00A0\u202F]/g, ' ')
    .replace(/\u2212/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2260/g, '!=')
    .replace(/\u2026/g, '...')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(WIN_ANSI_ALLOWED_REGEX, '')
    .replace(/[ \t]+/g, ' ');
}

function formatDateTimePtBr(iso?: string): string {
  const parsed = iso ? new Date(iso) : new Date();
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} ${hour}:${minute}`;
}

function extractIsoDatePart(iso?: string): string {
  const parsed = iso ? new Date(iso) : new Date();
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function slugifyFilePart(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) return 'relatorio';
  return slug.slice(0, 42).replace(/-+$/g, '') || 'relatorio';
}

function deriveReportTitle(message: ChatMessageDTO): string {
  const blocks = message.blocks || [];
  const primaryTypes = [
    'record_list',
    'table',
    'chart_bar',
    'kpi_summary',
    'product_list',
    'customer_list',
  ] as const;

  for (const type of primaryTypes) {
    const found = blocks.find((b) => b.type === type && 'title' in b && b.title?.trim());
    if (found && 'title' in found && found.title) {
      return stripInlineMarkdown(found.title);
    }
  }

  return 'Relatório Executivo Voron';
}

function formatPdfCurrency(value: number): string {
  return sanitizePdfText(formatCurrency(value, false));
}

function formatPdfNumber(value: number): string {
  return sanitizePdfText(value.toLocaleString('pt-BR'));
}

async function loadVoronLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl !== undefined) {
    return cachedLogoDataUrl;
  }

  if (
    typeof window === 'undefined' ||
    typeof fetch !== 'function' ||
    typeof FileReader === 'undefined'
  ) {
    cachedLogoDataUrl = null;
    return null;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 700);

  try {
    const res = await fetch('/apple-touch-icon.png', {
      signal: controller.signal,
      cache: 'force-cache',
    });
    if (!res.ok) {
      cachedLogoDataUrl = null;
      return null;
    }
    const blob = await res.blob();
    if (!blob.type.includes('png')) {
      cachedLogoDataUrl = null;
      return null;
    }
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    cachedLogoDataUrl = dataUrl;
    return dataUrl;
  } catch {
    cachedLogoDataUrl = null;
    return null;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function buildChatReportPdf(
  message: ChatMessageDTO,
  context: PdfReportContext = {}
): Promise<{ blob: Blob; fileName: string; title: string }> {
  const [{ jsPDF }, autoTableMod, logoDataUrl] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    loadVoronLogoDataUrl(),
  ]);

  const autoTable =
    (autoTableMod as { default?: (...args: any[]) => any; autoTable?: (...args: any[]) => any })
      .default ?? (autoTableMod as { autoTable?: (...args: any[]) => any }).autoTable;

  if (typeof autoTable !== 'function') {
    throw new Error('Falha ao inicializar gerador de tabelas do PDF.');
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const title = deriveReportTitle(message);
  const companyName = sanitizePdfText(context.companyName || '');
  const userName = sanitizePdfText(context.userName || '');
  const userPrompt = sanitizePdfText(context.userPrompt || '');
  const issuedAtText = formatDateTimePtBr(message.createdAt);
  const datePart = extractIsoDatePart(message.createdAt);
  const fileName = `voron-${slugifyFilePart(title)}-${datePart}.pdf`;

  doc.setProperties({
    title,
    subject: userPrompt || title,
    author: companyName ? `${companyName} — Voron` : 'Voron Inteligência Executiva',
    creator: 'Voron',
  });

  let y = MARGIN_TOP;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > MAX_Y) {
      doc.addPage();
      y = MARGIN_TOP;
    }
  };

  const drawSectionHeading = (heading: string, subtitle?: string, countLabel?: string) => {
    const cleanHeading = stripInlineMarkdown(heading);
    const cleanSubtitle = subtitle ? stripInlineMarkdown(subtitle) : '';
    const extraHeight = cleanSubtitle ? 4.5 : 0;
    ensureSpace(14 + extraHeight);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...COLORS.deepForest);
    doc.text(cleanHeading, MARGIN_X, y + 3.5);

    if (countLabel) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...COLORS.mutedStone);
      doc.text(sanitizePdfText(countLabel), PAGE_WIDTH - MARGIN_X, y + 3.5, { align: 'right' });
    }

    y += 5;

    if (cleanSubtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...COLORS.mutedStone);
      const subLines = doc.splitTextToSize(cleanSubtitle, CONTENT_WIDTH);
      doc.text(subLines, MARGIN_X, y + 2.5);
      y += subLines.length * 3.6 + 1;
    }

    y += 1.5;
  };

  const drawRichInlineLine = (
    rawLine: string,
    startX: number,
    maxWidth: number,
    fontSize: number,
    lineHeight: number,
    baseColor: RGB = COLORS.bodyInk
  ) => {
    const segments = parseInlineBoldSegments(rawLine);
    if (segments.length === 0) return;

    doc.setFontSize(fontSize);
    doc.setTextColor(...baseColor);

    // Expande em tokens mantendo espaços para quebra natural de linha
    const tokens: Array<{ text: string; bold: boolean }> = [];
    for (const seg of segments) {
      const pieces = seg.text.split(/(\s+)/);
      for (const p of pieces) {
        if (p) tokens.push({ text: p, bold: seg.bold });
      }
    }

    const lines: Array<Array<{ text: string; bold: boolean }>> = [];
    let currentLine: Array<{ text: string; bold: boolean }> = [];
    let currentWidth = 0;

    for (const tok of tokens) {
      const isSpace = /^\s+$/.test(tok.text);
      if (isSpace && currentLine.length === 0) continue;

      doc.setFont('helvetica', tok.bold ? 'bold' : 'normal');
      const tokenWidth = doc.getTextWidth(tok.text);

      if (currentLine.length > 0 && currentWidth + tokenWidth > maxWidth && !isSpace) {
        // Remove espaço no fim da linha anterior
        while (
          currentLine.length > 0 &&
          /^\s+$/.test(currentLine[currentLine.length - 1].text)
        ) {
          currentLine.pop();
        }
        lines.push(currentLine);
        currentLine = [tok];
        currentWidth = tokenWidth;
      } else {
        currentLine.push(tok);
        currentWidth += tokenWidth;
      }
    }

    if (currentLine.length > 0) {
      while (
        currentLine.length > 0 &&
        /^\s+$/.test(currentLine[currentLine.length - 1].text)
      ) {
        currentLine.pop();
      }
      if (currentLine.length > 0) lines.push(currentLine);
    }

    for (const lineTokens of lines) {
      ensureSpace(lineHeight + 1);
      let cursorX = startX;
      for (const tok of lineTokens) {
        doc.setFont('helvetica', tok.bold ? 'bold' : 'normal');
        doc.setTextColor(...(tok.bold ? COLORS.deepForest : baseColor));
        doc.text(tok.text, cursorX, y + fontSize * 0.35);
        cursorX += doc.getTextWidth(tok.text);
      }
      y += lineHeight;
    }
  };

  // ==========================================
  // 1. Faixa Superior & Cabeçalho Institucional
  // ==========================================
  doc.setFillColor(...COLORS.forestPrimary);
  doc.rect(0, 0, PAGE_WIDTH, 2.2, 'F');

  const headerTopY = 10;
  const logoSize = 9;

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', MARGIN_X, headerTopY, logoSize, logoSize);
    } catch {
      doc.setFillColor(...COLORS.forestPrimary);
      doc.roundedRect(MARGIN_X, headerTopY, logoSize, logoSize, 2, 2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(...COLORS.white);
      doc.text('V', MARGIN_X + logoSize / 2, headerTopY + 6.4, { align: 'center' });
    }
  } else {
    doc.setFillColor(...COLORS.forestPrimary);
    doc.roundedRect(MARGIN_X, headerTopY, logoSize, logoSize, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...COLORS.white);
    doc.text('V', MARGIN_X + logoSize / 2, headerTopY + 6.4, { align: 'center' });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(...COLORS.deepForest);
  doc.text('VORON', MARGIN_X + logoSize + 3, headerTopY + 4.3);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.setTextColor(...COLORS.forestPrimary);
  doc.text('RELATÓRIO EXECUTIVO', MARGIN_X + logoSize + 3, headerTopY + 7.9);

  // Lado direito do cabeçalho
  const rightMetaParts: string[] = [];
  if (userName) rightMetaParts.push(`Emitido por ${userName}`);
  if (message.mode === 'avancada') rightMetaParts.push('Análise avançada');

  if (companyName) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...COLORS.deepForest);
    doc.text(companyName, PAGE_WIDTH - MARGIN_X, headerTopY + 3.4, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(...COLORS.mutedStone);
    doc.text(issuedAtText, PAGE_WIDTH - MARGIN_X, headerTopY + 6.9, { align: 'right' });
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.mutedStone);
    doc.text(issuedAtText, PAGE_WIDTH - MARGIN_X, headerTopY + 4.3, { align: 'right' });
  }

  if (rightMetaParts.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...COLORS.mutedStone);
    doc.text(rightMetaParts.join(' · '), PAGE_WIDTH - MARGIN_X, headerTopY + 10.2, {
      align: 'right',
    });
  }

  const dividerY = headerTopY + (rightMetaParts.length > 0 ? 13 : 11.5);
  doc.setDrawColor(...COLORS.hairline);
  doc.setLineWidth(0.3);
  doc.line(MARGIN_X, dividerY, PAGE_WIDTH - MARGIN_X, dividerY);

  y = dividerY + 7;

  // ==========================================
  // 2. Título do Relatório & Pergunta do Usuário
  // ==========================================
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(...COLORS.deepForest);
  const titleLines = doc.splitTextToSize(title, CONTENT_WIDTH);
  doc.text(titleLines, MARGIN_X, y);
  y += titleLines.length * 5.8;

  if (userPrompt) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLORS.mutedStone);
    const promptLines = doc.splitTextToSize(`Consulta: "${userPrompt}"`, CONTENT_WIDTH);
    doc.text(promptLines, MARGIN_X, y + 0.5);
    y += promptLines.length * 3.9 + 2;
  } else {
    y += 1.5;
  }

  // ==========================================
  // 3. Síntese Executiva (message.content)
  // ==========================================
  const contentText = (message.content || '').trim();
  if (contentText) {
    y += 1;
    const rawLines = contentText.split('\n');
    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        y += 2;
        continue;
      }

      if (trimmed.startsWith('### ') || trimmed.startsWith('## ')) {
        ensureSpace(7);
        const headingText = stripInlineMarkdown(trimmed.replace(/^#{2,3}\s+/, ''));
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.8);
        doc.setTextColor(...COLORS.deepForest);
        const hLines = doc.splitTextToSize(headingText, CONTENT_WIDTH);
        doc.text(hLines, MARGIN_X, y + 3.2);
        y += hLines.length * 4.5 + 1.2;
        continue;
      }

      const isBullet = trimmed.startsWith('- ') || trimmed.startsWith('* ');
      if (isBullet) {
        ensureSpace(5.5);
        doc.setFillColor(...COLORS.forestPrimary);
        doc.circle(MARGIN_X + 1.4, y + 2.2, 0.75, 'F');
        drawRichInlineLine(trimmed.slice(2), MARGIN_X + 4.2, CONTENT_WIDTH - 4.2, 9.1, 4.4);
        y += 0.8;
        continue;
      }

      const numberedMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
      if (numberedMatch) {
        ensureSpace(5.5);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(...COLORS.forestPrimary);
        doc.text(`${numberedMatch[1]}.`, MARGIN_X, y + 3.15);
        drawRichInlineLine(numberedMatch[2], MARGIN_X + 5.2, CONTENT_WIDTH - 5.2, 9.1, 4.4);
        y += 0.8;
        continue;
      }

      drawRichInlineLine(trimmed, MARGIN_X, CONTENT_WIDTH, 9.3, 4.6);
      y += 1.2;
    }

    y += 3;
  }

  // ==========================================
  // 4. Blocos Estruturados (sempre com valores reais)
  // ==========================================
  const allBlocks = message.blocks || [];
  const criteriaBlocks: Array<Extract<ChatContentBlock, { type: 'criteria_footer' }>> = [];
  const mainBlocks: ChatContentBlock[] = [];

  for (const b of allBlocks) {
    if (b.type === 'criteria_footer') {
      criteriaBlocks.push(b);
    } else if (b.type !== 'registration_link') {
      mainBlocks.push(b);
    }
  }

  const runAutoTable = (options: Record<string, any>) => {
    autoTable(doc, {
      ...options,
      startY: y,
      margin: { left: MARGIN_X, right: MARGIN_X, top: MARGIN_TOP, bottom: MARGIN_BOTTOM },
      styles: {
        font: 'helvetica',
        fontSize: 8.2,
        cellPadding: { top: 2.3, right: 2.2, bottom: 2.3, left: 2.2 },
        textColor: COLORS.bodyInk,
        lineColor: COLORS.hairline,
        lineWidth: 0.15,
        overflow: 'linebreak',
        ...(options.styles || {}),
      },
      headStyles: {
        fillColor: COLORS.forestPrimary,
        textColor: COLORS.white,
        fontStyle: 'bold',
        fontSize: 7.9,
        cellPadding: { top: 2.6, right: 2.2, bottom: 2.6, left: 2.2 },
        ...(options.headStyles || {}),
      },
      alternateRowStyles: {
        fillColor: [250, 250, 249],
        ...(options.alternateRowStyles || {}),
      },
      footStyles: {
        fillColor: COLORS.warmSurface,
        textColor: COLORS.deepForest,
        fontStyle: 'bold',
        fontSize: 8.3,
        lineColor: COLORS.hairline,
        lineWidth: 0.2,
        ...(options.footStyles || {}),
      },
    });
    const lastY = (doc as any).lastAutoTable?.finalY;
    y = (typeof lastY === 'number' ? lastY : y) + 6;
  };

  for (const block of mainBlocks) {
    if (block.type === 'kpi_summary') {
      const metrics = block.secondaryMetrics || [];
      const cols = metrics.length >= 3 ? 3 : 2;
      const rows = Math.ceil(metrics.length / cols);
      const boxHeight = 22 + (rows > 0 ? 5 + rows * 10.5 : 0);
      ensureSpace(boxHeight + 4);

      doc.setFillColor(...COLORS.emeraldTint);
      doc.setDrawColor(209, 250, 229);
      doc.setLineWidth(0.25);
      doc.roundedRect(MARGIN_X, y, CONTENT_WIDTH, boxHeight, 3, 3, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(...COLORS.forestPrimary);
      doc.text(stripInlineMarkdown(block.title), MARGIN_X + 5, y + 6);

      const primaryText =
        block.isCurrency !== false
          ? formatPdfCurrency(block.primaryValue)
          : formatPdfNumber(block.primaryValue);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(17);
      doc.setTextColor(...COLORS.deepForest);
      doc.text(primaryText, MARGIN_X + 5, y + 13.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(...COLORS.mutedStone);
      doc.text(stripInlineMarkdown(block.primaryLabel), MARGIN_X + 5, y + 17.8);

      if (metrics.length > 0) {
        const lineY = y + 21;
        doc.setDrawColor(167, 243, 208);
        doc.setLineWidth(0.2);
        doc.line(MARGIN_X + 5, lineY, PAGE_WIDTH - MARGIN_X - 5, lineY);

        const colW = (CONTENT_WIDTH - 10) / cols;
        metrics.forEach((m, idx) => {
          const colIdx = idx % cols;
          const rowIdx = Math.floor(idx / cols);
          const mx = MARGIN_X + 5 + colIdx * colW;
          const my = lineY + 4.5 + rowIdx * 10.5;

          const valText =
            m.isCurrency && typeof m.value === 'number'
              ? formatPdfCurrency(m.value)
              : typeof m.value === 'number'
                ? formatPdfNumber(m.value)
                : sanitizePdfText(formatDate(String(m.value)));

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.2);
          doc.setTextColor(...COLORS.mutedStone);
          doc.text(stripInlineMarkdown(m.label), mx, my);

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.5);
          doc.setTextColor(...COLORS.deepForest);
          const clippedVal = doc.splitTextToSize(valText, colW - 3)[0] || valText;
          doc.text(clippedVal, mx, my + 4.2);
        });
      }

      y += boxHeight + 6;
      continue;
    }

    if (block.type === 'record_list' && block.items.length > 0) {
      const countLabel =
        block.totalCount && block.totalCount > block.items.length
          ? `${block.items.length} de ${block.totalCount}`
          : block.items.length > 1
            ? `${block.items.length} registros`
            : '1 registro';

      drawSectionHeading(block.title, block.subtitle, countLabel);

      const hasRank = Boolean(block.ranked);
      const hasDoc = block.items.some((i) => Boolean(i.docCode));
      const hasDate = block.items.some((i) => Boolean(i.date));
      const hasBadge = block.items.some((i) => Boolean(i.badge));
      const hasShare = block.items.some(
        (i) => typeof i.sharePercent === 'number' && Number.isFinite(i.sharePercent) && i.sharePercent > 0
      );

      const headRow: string[] = [];
      const colStyles: Record<number, Record<string, any>> = {};
      let cIdx = 0;

      if (hasRank) {
        headRow.push('#');
        colStyles[cIdx++] = { halign: 'center', cellWidth: 9 };
      }
      if (hasDoc) {
        headRow.push('Doc.');
        colStyles[cIdx++] = { cellWidth: 18 };
      }
      if (hasDate) {
        headRow.push('Data');
        colStyles[cIdx++] = { cellWidth: 21 };
      }
      const descIdx = cIdx;
      headRow.push('Descrição');
      colStyles[cIdx++] = { cellWidth: 'auto' };
      if (hasBadge) {
        headRow.push('Status');
        colStyles[cIdx++] = { halign: 'center', cellWidth: 22 };
      }
      if (hasShare) {
        headRow.push('Part.');
        colStyles[cIdx++] = { halign: 'right', cellWidth: 15 };
      }
      const valueIdx = cIdx;
      headRow.push('Valor');
      colStyles[cIdx++] = { halign: 'right', cellWidth: 27, fontStyle: 'bold' };

      const bodyRows = block.items.map((item, idx) => {
        const row: string[] = [];
        if (hasRank) row.push(String(idx + 1));
        if (hasDoc) row.push(item.docCode ? `#${sanitizePdfText(formatDocNumber(item.docCode))}` : '—');
        if (hasDate) {
          const dt = item.date ? formatDate(item.date) : '';
          row.push(dt ? sanitizePdfText(item.dateLabel ? `${item.dateLabel} ${dt}` : dt) : '—');
        }
        const desc = item.secondary
          ? `${sanitizePdfText(item.primary)}\n${sanitizePdfText(item.secondary)}`
          : sanitizePdfText(item.primary);
        row.push(desc);
        if (hasBadge) row.push(item.badge ? sanitizePdfText(item.badge.label) : '—');
        if (hasShare) {
          row.push(
            typeof item.sharePercent === 'number' &&
              Number.isFinite(item.sharePercent) &&
              item.sharePercent > 0
              ? `${sanitizePdfText(percentFormatter.format(item.sharePercent))}%`
              : '—'
          );
        }
        const baseVal =
          item.valueFormat === 'number' ? formatPdfNumber(item.value) : formatPdfCurrency(item.value);
        const signedVal =
          item.valueTone === 'negative'
            ? `-${baseVal}`
            : item.valueTone === 'positive'
              ? `+${baseVal}`
              : baseVal;
        row.push(signedVal);
        return row;
      });

      const footRows = block.footer
        ? [
            [
              {
                content: sanitizePdfText(block.footer.label),
                colSpan: headRow.length - 1,
                styles: { halign: 'right' as const },
              },
              {
                content:
                  block.footer.isCurrency !== false
                    ? formatPdfCurrency(block.footer.value)
                    : formatPdfNumber(block.footer.value),
                styles: { halign: 'right' as const },
              },
            ],
          ]
        : undefined;

      runAutoTable({
        head: [headRow],
        body: bodyRows,
        foot: footRows,
        columnStyles: colStyles,
        didParseCell: (data: any) => {
          if (data.section === 'body') {
            const item = block.items[data.row.index];
            if (!item) return;

            if (data.column.index === valueIdx) {
              if (item.valueTone === 'negative') {
                data.cell.styles.textColor = COLORS.alertRose;
              } else if (item.valueTone === 'positive') {
                data.cell.styles.textColor = COLORS.forestPrimary;
              } else {
                data.cell.styles.textColor = COLORS.deepForest;
              }
            }

            if (hasBadge && item.badge && data.column.index === descIdx + 1) {
              if (item.badge.tone === 'emerald') {
                data.cell.styles.textColor = COLORS.forestPrimary;
              } else if (item.badge.tone === 'amber') {
                data.cell.styles.textColor = COLORS.amberInk;
              } else if (item.badge.tone === 'rose') {
                data.cell.styles.textColor = COLORS.alertRose;
              } else {
                data.cell.styles.textColor = COLORS.mutedStone;
              }
              data.cell.styles.fontStyle = 'bold';
            }
          }
        },
      });
      continue;
    }

    if (block.type === 'chart_bar' && block.items.length > 0) {
      drawSectionHeading(
        block.title,
        block.subtitle,
        block.items.length > 1 ? `${block.items.length} itens` : undefined
      );

      const maxVal = Math.max(...block.items.map((i) => Math.abs(i.value)), 1);
      const trackHeight = 3.2;

      block.items.forEach((item, idx) => {
        const cleanLabel = stripInlineMarkdown(toSentenceCase(item.label));
        const formattedVal =
          block.valueFormat === 'currency'
            ? formatPdfCurrency(item.value)
            : formatPdfNumber(item.value);
        const cleanHint = item.hint ? sanitizePdfText(item.hint) : '';

        const valWidth = 34;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        const labelLines = doc.splitTextToSize(cleanLabel, CONTENT_WIDTH - valWidth);
        const itemHeight = labelLines.length * 3.8 + trackHeight + (cleanHint ? 4.2 : 1.5) + 2.8;
        ensureSpace(itemHeight);

        doc.setTextColor(...COLORS.bodyInk);
        doc.text(labelLines, MARGIN_X, y + 3);

        doc.setTextColor(...COLORS.deepForest);
        doc.text(formattedVal, PAGE_WIDTH - MARGIN_X, y + 3, { align: 'right' });

        y += labelLines.length * 3.8 + 0.8;

        const ratio = Math.max(0.03, Math.min(1, Math.abs(item.value) / maxVal));
        const fillWidth = CONTENT_WIDTH * ratio;

        doc.setFillColor(...COLORS.trackStone);
        doc.roundedRect(MARGIN_X, y, CONTENT_WIDTH, trackHeight, 1.5, 1.5, 'F');

        doc.setFillColor(...(idx === 0 ? COLORS.forestPrimary : COLORS.emeraldBar));
        doc.roundedRect(MARGIN_X, y, fillWidth, trackHeight, 1.5, 1.5, 'F');

        y += trackHeight + 1.5;

        if (cleanHint) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.4);
          doc.setTextColor(...COLORS.mutedStone);
          const hintLines = doc.splitTextToSize(cleanHint, CONTENT_WIDTH);
          doc.text(hintLines, MARGIN_X, y + 2);
          y += hintLines.length * 3.3 + 0.5;
        }

        y += 2.2;
      });

      y += 2.5;
      continue;
    }

    if (block.type === 'table' && block.rows.length > 0) {
      drawSectionHeading(
        block.title || 'Resultado da análise',
        undefined,
        block.rows.length > 1 ? `${block.rows.length} registros` : '1 registro'
      );

      const headRow = block.columns.map((c) => sanitizePdfText(c.label));
      const colStyles: Record<number, Record<string, any>> = {};
      block.columns.forEach((col, cIdx) => {
        if (col.format === 'currency' || col.format === 'number' || col.format === 'percent') {
          colStyles[cIdx] = { halign: 'right' };
        }
      });

      const bodyRows = block.rows.map((row) =>
        block.columns.map((col) => sanitizePdfText(formatTableCellValue(col, row[col.key], false)))
      );

      runAutoTable({
        head: [headRow],
        body: bodyRows,
        columnStyles: colStyles,
        styles: {
          fontSize: block.columns.length >= 6 ? 7.2 : 8,
          cellPadding: { top: 2.1, right: 1.8, bottom: 2.1, left: 1.8 },
        },
        headStyles: {
          fontSize: block.columns.length >= 6 ? 7.1 : 7.8,
          cellPadding: { top: 2.4, right: 1.8, bottom: 2.4, left: 1.8 },
        },
        didParseCell: (data: any) => {
          if (data.section === 'body') {
            const col = block.columns[data.column.index];
            const rawRow = block.rows[data.row.index];
            if (
              col &&
              rawRow &&
              (col.format === 'percent' || col.format === 'currency' || col.format === 'number')
            ) {
              const numVal = Number(rawRow[col.key]);
              if (Number.isFinite(numVal) && numVal < 0) {
                data.cell.styles.textColor = COLORS.alertRose;
                data.cell.styles.fontStyle = 'bold';
              }
            }
          }
        },
      });
      continue;
    }

    if (block.type === 'product_list' && block.items.length > 0) {
      drawSectionHeading(
        block.title || 'Produtos',
        undefined,
        block.items.length > 1 ? `${block.items.length} produtos` : '1 produto'
      );

      const showFisico = block.itensConfig?.exibirSaldoFisico !== false;
      const showFiscal = Boolean(block.itensConfig?.exibirSaldoFiscal);

      const headRow = ['Código', 'Produto', 'Un.', 'Preço'];
      const colStyles: Record<number, Record<string, any>> = {
        0: { cellWidth: 22 },
        1: { cellWidth: 'auto' },
        2: { halign: 'center', cellWidth: 12 },
        3: { halign: 'right', cellWidth: 26, fontStyle: 'bold' },
      };
      let nextIdx = 4;
      if (showFisico) {
        headRow.push('Saldo Físico');
        colStyles[nextIdx++] = { halign: 'right', cellWidth: 22 };
      }
      if (showFiscal) {
        headRow.push('Saldo Fiscal');
        colStyles[nextIdx++] = { halign: 'right', cellWidth: 22 };
      }

      const bodyRows = block.items.map((item) => {
        const row = [
          sanitizePdfText(item.codigo),
          sanitizePdfText(item.nome),
          sanitizePdfText(item.unidade || 'UN'),
          formatPdfCurrency(item.preco),
        ];
        if (showFisico) row.push(sanitizePdfText(formatSaldo(item.saldoFisico ?? item.saldo)));
        if (showFiscal) row.push(sanitizePdfText(formatSaldo(item.saldoFiscal ?? 0)));
        return row;
      });

      runAutoTable({
        head: [headRow],
        body: bodyRows,
        columnStyles: colStyles,
      });
      continue;
    }

    if (block.type === 'customer_list' && block.customers.length > 0) {
      drawSectionHeading(
        block.title || 'Clientes',
        undefined,
        block.customers.length > 1 ? `${block.customers.length} clientes` : '1 cliente'
      );

      const headRow = ['Código', 'Cliente', 'CPF/CNPJ', 'Cidade/UF', 'Telefone'];
      const bodyRows = block.customers.map((cli) => [
        sanitizePdfText(cli.codcfo),
        sanitizePdfText(cli.nome),
        sanitizePdfText(cli.cpfCnpj || '—'),
        sanitizePdfText(cli.cidade ? `${cli.cidade}${cli.uf ? `/${cli.uf}` : ''}` : '—'),
        sanitizePdfText(cli.telefone || '—'),
      ]);

      runAutoTable({
        head: [headRow],
        body: bodyRows,
        columnStyles: {
          0: { cellWidth: 19 },
          1: { cellWidth: 'auto' },
          2: { cellWidth: 32 },
          3: { cellWidth: 30 },
          4: { cellWidth: 27 },
        },
      });
      continue;
    }
  }

  // ==========================================
  // 5. Critérios de Auditoria (ao final)
  // ==========================================
  for (const criteria of criteriaBlocks) {
    const innerWidth = CONTENT_WIDTH - 10;
    let totalHeight = 9;

    const preparedItems = criteria.items.map((item) => {
      const label = sanitizePdfText(item.label);
      const val = sanitizePdfText(item.value);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      const valLines = doc.splitTextToSize(val, innerWidth);
      totalHeight += 3.5 + valLines.length * 3.4 + 1.8;
      return { label, valLines };
    });

    const metaLine = criteria.meta
      ? `Atualizado na geração · ${criteria.meta.queriesCount} ${
          criteria.meta.queriesCount === 1 ? 'consulta' : 'consultas'
        } (${
          criteria.meta.totalTimeMs >= 1000
            ? `${(criteria.meta.totalTimeMs / 1000).toFixed(1).replace('.', ',')} s`
            : `${criteria.meta.totalTimeMs} ms`
        })`
      : '';

    if (metaLine) {
      totalHeight += 4.5;
    }

    ensureSpace(totalHeight + 3);

    doc.setFillColor(...COLORS.warmSurface);
    doc.setDrawColor(...COLORS.hairline);
    doc.setLineWidth(0.2);
    doc.roundedRect(MARGIN_X, y, CONTENT_WIDTH, totalHeight, 2.5, 2.5, 'FD');

    let cy = y + 5.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...COLORS.deepForest);
    doc.text(sanitizePdfText(criteria.title || 'Critérios do cálculo'), MARGIN_X + 5, cy);
    cy += 4.5;

    for (const item of preparedItems) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...COLORS.mutedStone);
      doc.text(item.label, MARGIN_X + 5, cy);
      cy += 3.3;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.setTextColor(...COLORS.bodyInk);
      doc.text(item.valLines, MARGIN_X + 5, cy);
      cy += item.valLines.length * 3.4 + 1.8;
    }

    if (metaLine) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      doc.setTextColor(...COLORS.mutedStone);
      doc.text(metaLine, MARGIN_X + 5, cy + 1);
    }

    y += totalHeight + 5;
  }

  // ==========================================
  // 6. Rodapé Institucional em Todas as Páginas
  // ==========================================
  const totalPages = doc.getNumberOfPages();
  const leftFooterText = companyName
    ? `Voron · Inteligência Executiva · ${companyName}`
    : 'Voron · Inteligência Executiva';

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    const footerLineY = PAGE_HEIGHT - 12;
    doc.setDrawColor(...COLORS.hairline);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X, footerLineY, PAGE_WIDTH - MARGIN_X, footerLineY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(...COLORS.mutedStone);
    doc.text(leftFooterText, MARGIN_X, footerLineY + 4.5);
    doc.text(`Página ${p} de ${totalPages}`, PAGE_WIDTH - MARGIN_X, footerLineY + 4.5, {
      align: 'right',
    });
  }

  const blob = doc.output('blob');
  return { blob, fileName, title };
}

function downloadPdfBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

/**
 * Gera o relatório PDF da resposta da IA com os valores reais e prioriza a folha
 * nativa de compartilhamento (WhatsApp, e-mail, etc.), com fallback automático para download.
 */
export async function exportChatMessageToPdf(
  message: ChatMessageDTO,
  context: PdfReportContext = {}
): Promise<PdfExportResult> {
  const { blob, fileName, title } = await buildChatReportPdf(message, context);
  const file = new File([blob], fileName, { type: 'application/pdf' });

  const canNativeShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] });

  if (canNativeShare) {
    try {
      const shareText = context.companyName ? `${title} — ${context.companyName}` : title;
      await navigator.share({
        title,
        text: shareText,
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return 'cancelled';
      }
      // Fallback silencioso para download caso o gesto expire ou o SO recuse o share
    }
  }

  downloadPdfBlob(blob, fileName);
  return 'downloaded';
}
