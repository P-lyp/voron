import React, { useState, useRef, useCallback, useEffect } from 'react';

export interface UseSwipeDownOptions {
  onClose: () => void;
  threshold?: number;
  resistance?: boolean;
}

/**
 * Hook para adicionar gesto de puxar/arrastar para baixo para fechar (Pull-Down-to-Close / Swipe-to-Dismiss)
 * em Bottom Sheets e Modais no mobile e desktop, seguindo Apple HIG e Material Design 3.
 *
 * Utiliza manipulação direta do DOM via `requestAnimationFrame` para garantir 60fps/120fps sem engasgos
 * de re-renderização no React durante o arrasto.
 */
export function useSwipeDownToClose({
  onClose,
  threshold = 75,
  resistance = true,
}: UseSwipeDownOptions) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isClosing, setIsClosing] = useState(false);

  const startYRef = useRef(0);
  const currentYRef = useRef(0);
  const startTimeRef = useRef(0);
  const isDraggingRef = useRef(false);
  const isClosingRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);
  const closeTimeoutRef = useRef<any>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Cleanup de timers e animações
  useEffect(() => {
    return () => {
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
      }
      if (closeTimeoutRef.current) {
        clearTimeout(closeTimeoutRef.current);
      }
    };
  }, []);

  const triggerHaptic = useCallback((pattern: number | number[] = 6) => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate?.(pattern);
      } catch {
        // Ignora caso não haja suporte
      }
    }
  }, []);

  /**
   * Dispara a animação nativa suave de fechamento (Slide Down + Fade Backdrop)
   * antes de invocar o callback `onClose()`.
   */
  const closeWithAnimation = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    setIsClosing(true);
    triggerHaptic(6);

    const sheet = sheetRef.current;
    const backdrop = backdropRef.current;

    if (sheet) {
      sheet.style.animation = 'none';
      sheet.style.transition = 'transform 240ms cubic-bezier(0.32, 0.72, 0, 1), opacity 200ms ease-out';
      sheet.style.transform = 'translate3d(0, 100%, 0)';
      sheet.style.opacity = '0.35';
    }

    if (backdrop) {
      backdrop.style.transition = 'opacity 220ms ease-out';
      backdrop.style.opacity = '0';
    }

    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
    }

    closeTimeoutRef.current = setTimeout(() => {
      onCloseRef.current();
      isClosingRef.current = false;
      setIsClosing(false);
    }, 240);
  }, [triggerHaptic]);

  const updatePosition = useCallback(
    (deltaY: number) => {
      const sheet = sheetRef.current;
      if (!sheet) return;

      let targetY = deltaY;
      if (targetY < 0) {
        targetY = resistance ? targetY * 0.25 : 0;
      }

      sheet.style.transform = `translate3d(0, ${Math.max(resistance ? -40 : 0, targetY)}px, 0)`;

      const backdrop = backdropRef.current;
      if (backdrop && targetY > 0) {
        const opacityProgress = Math.max(0.2, 1 - (targetY / 420) * 0.75);
        backdrop.style.opacity = String(opacityProgress);
      }
    },
    [resistance]
  );

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (isClosingRef.current) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, input, select, textarea, [data-no-drag]')) {
      return;
    }

    const touch = e.touches[0];
    startYRef.current = touch.clientY;
    currentYRef.current = touch.clientY;
    startTimeRef.current = Date.now();
    isDraggingRef.current = true;
    setIsDragging(true);

    const sheet = sheetRef.current;
    if (sheet) {
      sheet.style.animation = 'none';
      sheet.style.transition = 'none';
      sheet.style.willChange = 'transform';
    }
    const backdrop = backdropRef.current;
    if (backdrop) {
      backdrop.style.transition = 'none';
    }
  }, []);

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!isDraggingRef.current || isClosingRef.current) return;
      const touch = e.touches[0];
      currentYRef.current = touch.clientY;
      const deltaY = currentYRef.current - startYRef.current;

      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
      }
      rafIdRef.current = requestAnimationFrame(() => {
        updatePosition(deltaY);
      });
    },
    [updatePosition]
  );

  const handleTouchEnd = useCallback(() => {
    if (!isDraggingRef.current || isClosingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);

    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
    }

    const deltaY = currentYRef.current - startYRef.current;
    const elapsed = Date.now() - startTimeRef.current;
    const velocity = deltaY / Math.max(elapsed, 1);

    const shouldClose = deltaY >= threshold || (deltaY > 30 && velocity > 0.45);

    if (shouldClose) {
      closeWithAnimation();
    } else {
      const sheet = sheetRef.current;
      if (sheet) {
        sheet.style.transition = 'transform 260ms cubic-bezier(0.16, 1, 0.3, 1)';
        sheet.style.transform = 'translate3d(0, 0, 0)';
      }
      const backdrop = backdropRef.current;
      if (backdrop) {
        backdrop.style.transition = 'opacity 220ms ease-out';
        backdrop.style.opacity = '1';
      }
    }
  }, [threshold, closeWithAnimation]);

  const handleTouchCancel = useCallback(() => {
    if (!isDraggingRef.current || isClosingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);

    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
    }

    const sheet = sheetRef.current;
    if (sheet) {
      sheet.style.transition = 'transform 260ms cubic-bezier(0.16, 1, 0.3, 1)';
      sheet.style.transform = 'translate3d(0, 0, 0)';
    }
    const backdrop = backdropRef.current;
    if (backdrop) {
      backdrop.style.transition = 'opacity 220ms ease-out';
      backdrop.style.opacity = '1';
    }
  }, []);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (isClosingRef.current || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('button, input, select, textarea, [data-no-drag]')) {
        return;
      }

      startYRef.current = e.clientY;
      currentYRef.current = e.clientY;
      startTimeRef.current = Date.now();
      isDraggingRef.current = true;
      setIsDragging(true);

      const sheet = sheetRef.current;
      if (sheet) {
        sheet.style.animation = 'none';
        sheet.style.transition = 'none';
        sheet.style.willChange = 'transform';
      }
      const backdrop = backdropRef.current;
      if (backdrop) {
        backdrop.style.transition = 'none';
      }

      const onMouseMove = (moveEvent: MouseEvent) => {
        if (!isDraggingRef.current || isClosingRef.current) return;
        currentYRef.current = moveEvent.clientY;
        const deltaY = currentYRef.current - startYRef.current;

        if (rafIdRef.current) {
          cancelAnimationFrame(rafIdRef.current);
        }
        rafIdRef.current = requestAnimationFrame(() => {
          updatePosition(deltaY);
        });
      };

      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);

        if (!isDraggingRef.current || isClosingRef.current) return;
        isDraggingRef.current = false;
        setIsDragging(false);

        if (rafIdRef.current) {
          cancelAnimationFrame(rafIdRef.current);
        }

        const deltaY = currentYRef.current - startYRef.current;
        const elapsed = Date.now() - startTimeRef.current;
        const velocity = deltaY / Math.max(elapsed, 1);

        const shouldClose = deltaY >= threshold || (deltaY > 30 && velocity > 0.45);

        if (shouldClose) {
          closeWithAnimation();
        } else {
          const sheet = sheetRef.current;
          if (sheet) {
            sheet.style.transition = 'transform 260ms cubic-bezier(0.16, 1, 0.3, 1)';
            sheet.style.transform = 'translate3d(0, 0, 0)';
          }
          const backdrop = backdropRef.current;
          if (backdrop) {
            backdrop.style.transition = 'opacity 220ms ease-out';
            backdrop.style.opacity = '1';
          }
        }
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [updatePosition, threshold, closeWithAnimation]
  );

  return {
    sheetRef,
    backdropRef,
    isDragging,
    isClosing,
    closeWithAnimation,
    dragHandleProps: {
      onTouchStart: handleTouchStart,
      onTouchMove: handleTouchMove,
      onTouchEnd: handleTouchEnd,
      onTouchCancel: handleTouchCancel,
      onMouseDown: handleMouseDown,
    },
    sheetStyle: {
      willChange: 'transform',
    },
  };
}

export interface UseSwipeRightOptions {
  onClose: () => void;
  threshold?: number;
}

/**
 * Hook para adicionar gesto de puxar/arrastar para a direita para fechar (Swipe-Right-to-Dismiss)
 * em Drawers laterais (Side Drawers), seguindo Apple HIG e Material Design 3.
 */
export function useSwipeRightToClose({
  onClose,
  threshold = 75,
}: UseSwipeRightOptions) {
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isClosing, setIsClosing] = useState(false);

  const startXRef = useRef(0);
  const currentXRef = useRef(0);
  const startTimeRef = useRef(0);
  const isDraggingRef = useRef(false);
  const isClosingRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);
  const closeTimeoutRef = useRef<any>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    return () => {
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
      }
      if (closeTimeoutRef.current) {
        clearTimeout(closeTimeoutRef.current);
      }
    };
  }, []);

  const triggerHaptic = useCallback((pattern: number | number[] = 6) => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate?.(pattern);
      } catch {
        // Ignora caso não haja suporte
      }
    }
  }, []);

  /**
   * Dispara a animação nativa suave de fechamento (Slide Right + Fade Backdrop)
   * antes de invocar o callback `onClose()`.
   */
  const closeWithAnimation = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    setIsClosing(true);
    triggerHaptic(6);

    const drawer = drawerRef.current;
    const backdrop = backdropRef.current;

    if (drawer) {
      drawer.style.animation = 'none';
      drawer.style.transition = 'transform 240ms cubic-bezier(0.32, 0.72, 0, 1), opacity 200ms ease-out';
      drawer.style.transform = 'translate3d(100%, 0, 0)';
      drawer.style.opacity = '0.35';
    }

    if (backdrop) {
      backdrop.style.transition = 'opacity 220ms ease-out';
      backdrop.style.opacity = '0';
    }

    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
    }

    closeTimeoutRef.current = setTimeout(() => {
      onCloseRef.current();
      isClosingRef.current = false;
      setIsClosing(false);
    }, 240);
  }, [triggerHaptic]);

  const updatePosition = useCallback((deltaX: number) => {
    const drawer = drawerRef.current;
    if (!drawer) return;

    let targetX = deltaX;
    if (targetX < 0) {
      targetX = targetX * 0.25;
    }

    drawer.style.transform = `translate3d(${Math.max(-30, targetX)}px, 0, 0)`;

    const backdrop = backdropRef.current;
    if (backdrop && targetX > 0) {
      const opacityProgress = Math.max(0.2, 1 - (targetX / 360) * 0.75);
      backdrop.style.opacity = String(opacityProgress);
    }
  }, []);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (isClosingRef.current) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, input, select, textarea, [data-no-drag]')) {
      return;
    }

    const touch = e.touches[0];
    startXRef.current = touch.clientX;
    currentXRef.current = touch.clientX;
    startTimeRef.current = Date.now();
    isDraggingRef.current = true;
    setIsDragging(true);

    const drawer = drawerRef.current;
    if (drawer) {
      drawer.style.animation = 'none';
      drawer.style.transition = 'none';
      drawer.style.willChange = 'transform';
    }
    const backdrop = backdropRef.current;
    if (backdrop) {
      backdrop.style.transition = 'none';
    }
  }, []);

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!isDraggingRef.current || isClosingRef.current) return;
      const touch = e.touches[0];
      currentXRef.current = touch.clientX;
      const deltaX = currentXRef.current - startXRef.current;

      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
      }
      rafIdRef.current = requestAnimationFrame(() => {
        updatePosition(deltaX);
      });
    },
    [updatePosition]
  );

  const handleTouchEnd = useCallback(() => {
    if (!isDraggingRef.current || isClosingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);

    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
    }

    const deltaX = currentXRef.current - startXRef.current;
    const elapsed = Date.now() - startTimeRef.current;
    const velocity = deltaX / Math.max(elapsed, 1);

    const shouldClose = deltaX >= threshold || (deltaX > 30 && velocity > 0.45);

    if (shouldClose) {
      closeWithAnimation();
    } else {
      const drawer = drawerRef.current;
      if (drawer) {
        drawer.style.transition = 'transform 260ms cubic-bezier(0.16, 1, 0.3, 1)';
        drawer.style.transform = 'translate3d(0, 0, 0)';
      }
      const backdrop = backdropRef.current;
      if (backdrop) {
        backdrop.style.transition = 'opacity 220ms ease-out';
        backdrop.style.opacity = '1';
      }
    }
  }, [threshold, closeWithAnimation]);

  const handleTouchCancel = useCallback(() => {
    if (!isDraggingRef.current || isClosingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);

    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
    }

    const drawer = drawerRef.current;
    if (drawer) {
      drawer.style.transition = 'transform 260ms cubic-bezier(0.16, 1, 0.3, 1)';
      drawer.style.transform = 'translate3d(0, 0, 0)';
    }
    const backdrop = backdropRef.current;
    if (backdrop) {
      backdrop.style.transition = 'opacity 220ms ease-out';
      backdrop.style.opacity = '1';
    }
  }, []);

  return {
    drawerRef,
    backdropRef,
    isDragging,
    isClosing,
    closeWithAnimation,
    dragProps: {
      onTouchStart: handleTouchStart,
      onTouchMove: handleTouchMove,
      onTouchEnd: handleTouchEnd,
      onTouchCancel: handleTouchCancel,
    },
    drawerStyle: {
      willChange: 'transform',
    },
  };
}
