import { BranchOptionDTO } from '@ai-db/shared';

export const BRANCH_COLORS = [
  '#0f3928', // esmeralda profundo (Filial 1)
  '#0d9488', // teal (Filial 2)
  '#2563eb', // azul (Filial 3)
  '#d97706', // âmbar
  '#7c3aed', // violeta
  '#64748b', // slate
] as const;

export function buildBranchColorMap(branches?: BranchOptionDTO[] | null): Map<number, string> {
  const map = new Map<number, string>();
  if (!Array.isArray(branches) || branches.length === 0) return map;

  const sorted = [...branches].sort((a, b) => a.codfilial - b.codfilial);
  sorted.forEach((branch, index) => {
    map.set(branch.codfilial, BRANCH_COLORS[index % BRANCH_COLORS.length]);
  });
  return map;
}

export function getBranchColor(
  codfilial?: number | null,
  colorMap?: Map<number, string>
): string {
  if (codfilial !== undefined && codfilial !== null && colorMap?.has(codfilial)) {
    return colorMap.get(codfilial)!;
  }
  if (codfilial !== undefined && codfilial !== null && codfilial > 0) {
    return BRANCH_COLORS[(codfilial - 1) % BRANCH_COLORS.length];
  }
  return BRANCH_COLORS[0];
}
