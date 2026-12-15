/**
 * Dispara feedback tátil suave (Apple HIG / Material Design 3) quando suportado pelo dispositivo.
 */
export function triggerHaptic(pattern: number | number[] = 6): void {
  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate?.(pattern);
    } catch {
      // Silencioso em dispositivos/navegadores sem suporte
    }
  }
}
