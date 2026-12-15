import React, { ReactNode } from 'react';

export type ViewTransitionClassValue = 'auto' | 'none' | (string & {});

export type ViewTransitionClassPerType = {
  default: ViewTransitionClassValue;
  [transitionType: string]: ViewTransitionClassValue;
};

export type ViewTransitionClass = ViewTransitionClassValue | ViewTransitionClassPerType;

export interface ViewTransitionProps {
  children?: ReactNode;
  name?: string;
  enter?: ViewTransitionClass;
  exit?: ViewTransitionClass;
  share?: ViewTransitionClass;
  update?: ViewTransitionClass;
  default?: ViewTransitionClass;
  onEnter?: (instance: unknown, types: string[]) => void | (() => void);
  onExit?: (instance: unknown, types: string[]) => void | (() => void);
  onShare?: (instance: unknown, types: string[]) => void | (() => void);
  onUpdate?: (instance: unknown, types: string[]) => void | (() => void);
}

/**
 * Componente ViewTransition com tipagem segura e proteção de runtime:
 * 1. Quando React.ViewTransition está disponível (React 19 Canary em @ai-db/mobile), delega diretamente.
 * 2. Se ausente em ambiente legado, renderiza children sem lançar erro (degradação graciosa).
 */
export const ViewTransition: React.FC<ViewTransitionProps> = (props) => {
  const NativeVT = (React as any).ViewTransition;
  if (NativeVT) {
    return <NativeVT {...props} />;
  }

  return <>{props.children}</>;
};

export function addTransitionType(type: string): void {
  if (typeof (React as any).addTransitionType === 'function') {
    (React as any).addTransitionType(type);
  }
}

export function startTransition(scope: () => void): void {
  React.startTransition(scope);
}
