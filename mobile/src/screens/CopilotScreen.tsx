import React, { useState, useRef, useEffect, useMemo } from 'react';
import { ArrowUp, ArrowUpRight, LayoutGrid, Mic, MicOff, Sparkles, Square, Zap } from 'lucide-react';
import { BranchOptionDTO, ChatMessageDTO, CopilotMode, RolePermissions, UserRole } from '@ai-db/shared';
import { streamChatMessage } from '../services/api.js';
import { VoronLogo } from '../components/VoronLogo.js';
import { ChatMessageBubble } from '../components/chat/ChatMessageBubble.js';
import { BranchSelectorTrigger } from '../components/BranchSelectorTrigger.js';
import { buildBranchColorMap } from '../utils/branchColors.js';
import {
  AdvancedAnalysesCatalog,
  AdvancedAnalysesSheet,
  getAuthorizedAnalysisPresets,
} from '../components/chat/AdvancedAnalysesSheet.js';
import { triggerHaptic } from '../utils/haptics.js';
import { formatMessageForHistory } from '../utils/chatBlocks.js';
import { isDemoMode } from '../demo/demoMode.js';

const STORAGE_KEY = 'ai_db_copilot_messages_v2';
const SUGGESTIONS_KEY = 'ai_db_copilot_suggestions_v2';
const DEMO_STORAGE_KEY = 'ai_db_demo_copilot_messages_v1';
const DEMO_SUGGESTIONS_KEY = 'ai_db_demo_copilot_suggestions_v1';

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionInstance) | null {
  if (typeof window === 'undefined') return null;
  const w = window as any;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

interface CopilotScreenProps {
  companyId?: string;
  companyName?: string;
  userName?: string;
  userRole?: UserRole;
  rolePermissions?: RolePermissions;
  canSeeCaixa?: boolean;
  canUseAdvancedMode?: boolean;
  isPrivacyMode?: boolean;
  hasAutoCadastro?: boolean;
  resetSignal?: number;
  onHasMessagesChange?: (hasMessages: boolean) => void;
  selectedFilial?: number | null;
  activeBranchLabel?: string | null;
  availableFiliais?: BranchOptionDTO[];
  canSwitchBranch?: boolean;
  onOpenBranchSelector?: () => void;
}

export const CopilotScreen: React.FC<CopilotScreenProps> = ({
  companyId = 'empresa-piloto-001',
  companyName,
  userName,
  userRole = 'diretor',
  rolePermissions,
  canSeeCaixa = true,
  canUseAdvancedMode,
  isPrivacyMode = false,
  hasAutoCadastro = false,
  resetSignal = 0,
  onHasMessagesChange,
  selectedFilial = null,
  activeBranchLabel = null,
  availableFiliais,
  canSwitchBranch = false,
  onOpenBranchSelector,
}) => {
  const isDemo = isDemoMode();
  const storageEngine =
    typeof window !== 'undefined' ? (isDemo ? sessionStorage : localStorage) : null;
  const activeStorageKey = isDemo ? DEMO_STORAGE_KEY : STORAGE_KEY;
  const activeSuggestionsKey = isDemo ? DEMO_SUGGESTIONS_KEY : SUGGESTIONS_KEY;

  const allowAdvancedMode =
    canUseAdvancedMode !== undefined ? canUseAdvancedMode && userRole !== 'vendedor' : userRole !== 'vendedor';
  const [copilotMode, setCopilotMode] = useState<CopilotMode>('direta');
  const effectiveMode: CopilotMode = allowAdvancedMode ? copilotMode : 'direta';
  const [messages, setMessages] = useState<ChatMessageDTO[]>(() => {
    try {
      const stored = storageEngine?.getItem(activeStorageKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch {
      // ignora erro de leitura
    }
    return [];
  });

  const [suggestedQuestions, setSuggestedQuestions] = useState<string[]>(() => {
    try {
      const stored = storageEngine?.getItem(activeSuggestionsKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch {
      // ignora erro de leitura
    }
    return [];
  });

  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [isCatalogOpen, setIsCatalogOpen] = useState(false);

  const authorizedCatalog = useMemo(
    () =>
      getAuthorizedAnalysisPresets({
        userRole,
        rolePermissions,
        canSeeCaixa,
      }),
    [userRole, rolePermissions, canSeeCaixa]
  );

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const prevResetSignalRef = useRef<number>(resetSignal);

  const hasSpeechSupport = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);
  const branchColorMap = useMemo(
    () => buildBranchColorMap(availableFiliais || []),
    [availableFiliais]
  );

  const firstName = useMemo(() => {
    const clean = (userName || '').trim();
    if (!clean) return '';
    return clean.split(/\s+/)[0];
  }, [userName]);

  const starterPrompts = useMemo(() => {
    if (userRole === 'vendedor') {
      const base = [
        'Como foram minhas vendas hoje?',
        'Quais meus orçamentos em aberto?',
        'Quais produtos estão com estoque zerado?',
      ];
      if (hasAutoCadastro) {
        base.push('Gerar link de auto-cadastro de cliente');
      }
      return base;
    }

    if (effectiveMode === 'avancada') {
      return [
        'Em qual dia da semana vendemos mais este mês?',
        'Quais produtos são mais vendidos juntos nos últimos 90 dias?',
        'Quais clientes recorrentes não compram há mais de 60 dias?',
        'Qual a média de itens por venda neste mês?',
      ];
    }

    const base = [
      'Quanto faturamos hoje em vendas?',
      ...(canSwitchBranch && selectedFilial === null
        ? ['Compare o faturamento das filiais este mês']
        : ['Qual mês vendeu mais este ano?']),
      'Quanto entrou e saiu por forma de pagamento hoje?',
      'Quais contas vencem esta semana?',
    ];
    if (hasAutoCadastro) {
      base.push('Gerar link de auto-cadastro de cliente');
    }
    return base;
  }, [userRole, hasAutoCadastro, effectiveMode, canSwitchBranch, selectedFilial]);

  useEffect(() => {
    if (!allowAdvancedMode && copilotMode !== 'direta') {
      setCopilotMode('direta');
    }
  }, [allowAdvancedMode, copilotMode]);

  const handleChangeMode = (nextMode: CopilotMode) => {
    if (!allowAdvancedMode || isSending || nextMode === effectiveMode) return;
    triggerHaptic(8);
    setCopilotMode(nextMode);
  };

  // Notifica o Header se há mensagens para habilitar "Nova conversa"
  useEffect(() => {
    onHasMessagesChange?.(messages.length > 0);
  }, [messages.length, onHasMessagesChange]);

  // Persiste chat único localmente apenas quando o streaming termina (evita JSON.stringify a cada chunk SSE)
  useEffect(() => {
    if (isSending) return;
    try {
      const trimmed = messages.slice(-30);
      storageEngine?.setItem(activeStorageKey, JSON.stringify(trimmed));
    } catch {
      // ignora quota de storage
    }
  }, [messages, isSending, storageEngine, activeStorageKey]);

  useEffect(() => {
    try {
      storageEngine?.setItem(activeSuggestionsKey, JSON.stringify(suggestedQuestions));
    } catch {
      // ignora
    }
  }, [suggestedQuestions, storageEngine, activeSuggestionsKey]);

  // Limpa a conversa quando o usuário toca em "Nova conversa" no Header
  useEffect(() => {
    if (resetSignal !== prevResetSignalRef.current) {
      prevResetSignalRef.current = resetSignal;
      abortControllerRef.current?.abort();
      recognitionRef.current?.stop();
      setIsListening(false);
      setIsSending(false);
      setStreamingMsgId(null);
      setStatusLabel(null);
      setMessages([]);
      setSuggestedQuestions([]);
      setInput('');
      setVoiceError(null);
      try {
        storageEngine?.removeItem(activeStorageKey);
        storageEngine?.removeItem(activeSuggestionsKey);
      } catch {}
    }
  }, [resetSignal, storageEngine, activeStorageKey, activeSuggestionsKey]);

  // Cleanup ao desmontar
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      recognitionRef.current?.stop();
    };
  }, []);

  // Auto-ajusta altura do textarea até 4 linhas
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [input]);

  // Rola apenas o container interno do chat (sem nunca deslocar window/Header)
  useEffect(() => {
    const el = messagesContainerRef.current;
    if (!el || messages.length === 0) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: isSending ? 'auto' : 'smooth',
    });
  }, [messages, statusLabel, isSending]);

  const handleStopGeneration = () => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(8);
    }
    abortControllerRef.current?.abort();
  };

  const handleToggleVoice = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(10);
    }
    setVoiceError(null);

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    try {
      const recognition = new Ctor();
      recognition.lang = 'pt-BR';
      recognition.interimResults = true;
      recognition.continuous = false;

      const baseText = input.trim();

      recognition.onresult = (event: any) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0]?.transcript || '';
        }
        const combined = baseText ? `${baseText} ${transcript.trim()}` : transcript.trim();
        setInput(combined);
      };

      recognition.onerror = (event: any) => {
        setIsListening(false);
        if (event?.error === 'not-allowed') {
          setVoiceError('Permita o acesso ao microfone no navegador para ditar sua pergunta.');
        } else if (event?.error !== 'aborted' && event?.error !== 'no-speech') {
          setVoiceError('Não foi possível captar o áudio. Tente novamente.');
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      setIsListening(true);
      recognition.start();
    } catch {
      setIsListening(false);
      setVoiceError('Ditado por voz indisponível neste dispositivo.');
    }
  };

  const handleSend = async (textToSend?: string) => {
    const text = (textToSend ?? input).trim();
    if (!text || isSending) return;

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
    }
    setVoiceError(null);

    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(8);
    }

    const nowIso = new Date().toISOString();
    const userMsg: ChatMessageDTO = {
      id: `usr_${Date.now()}`,
      role: 'user',
      content: text,
      mode: effectiveMode,
      createdAt: nowIso,
    };
    const assistantId = `ast_${Date.now() + 1}`;
    const placeholderAssistant: ChatMessageDTO = {
      id: assistantId,
      role: 'assistant',
      content: '',
      mode: effectiveMode,
      createdAt: nowIso,
    };

    const recentHistory = messages.slice(-6).map((m) => ({
      role: m.role,
      content: formatMessageForHistory(m),
    }));

    setMessages((prev) => [...prev, userMsg, placeholderAssistant]);
    setInput('');
    setIsSending(true);
    setStreamingMsgId(assistantId);
    setStatusLabel(
      effectiveMode === 'avancada' ? 'Preparando análise avançada...' : 'Analisando sua pergunta...'
    );
    setSuggestedQuestions([]);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      await streamChatMessage(
        text,
        companyId,
        recentHistory,
        (event) => {
          if (event.type === 'status') {
            setStatusLabel(event.label);
          } else if (event.type === 'delta') {
            setStatusLabel(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: `${m.content}${event.text}` } : m
              )
            );
          } else if (event.type === 'blocks') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      blocks: event.blocks.length > 0 ? event.blocks : undefined,
                      tableData: event.blocks.length > 0 ? event.tableData : undefined,
                    }
                  : m
              )
            );
          } else if (event.type === 'suggestions') {
            setSuggestedQuestions(event.suggestedQuestions);
          } else if (event.type === 'done') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, toolsUsed: event.toolsUsed, mode: event.mode ?? m.mode }
                  : m
              )
            );
          } else if (event.type === 'error') {
            setStatusLabel(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: m.content || `Não foi possível consultar o sistema: ${event.message}`,
                    }
                  : m
              )
            );
          }
        },
        controller.signal,
        effectiveMode,
        selectedFilial
      );
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId && !m.content.trim()
              ? { ...m, content: 'Consulta interrompida.' }
              : m
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: `Não foi possível consultar o sistema: ${err?.message || 'erro inesperado.'}`,
                }
              : m
          )
        );
      }
    } finally {
      abortControllerRef.current = null;
      setIsSending(false);
      setStreamingMsgId(null);
      setStatusLabel(null);
    }
  };

  const isEmpty = messages.length === 0;

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full max-w-md w-full mx-auto">
      {/* Seletor contextual de filial sincronizado com o Painel (apenas multi-filial com permissão) */}
      {canSwitchBranch && onOpenBranchSelector && (
        <div className="shrink-0 px-4 pt-2 pb-1.5 border-b border-stone-200/60 bg-[#f7f7f5]">
          <BranchSelectorTrigger
            activeBranchLabel={activeBranchLabel || 'Todas as filiais'}
            selectedFilial={selectedFilial}
            branchCount={(availableFiliais || []).length}
            branchColorMap={branchColorMap}
            onClick={onOpenBranchSelector}
          />
        </div>
      )}

      {/* Área principal rolável: Empty State limpo ou Feed de Mensagens */}
      <div
        ref={messagesContainerRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-3 pb-2 no-scrollbar"
      >
        {isEmpty ? (
          <div className="min-h-full flex flex-col justify-between py-4 space-y-8">
            {/* Saudação direta, limpa e sem ruído visual */}
            <div className="pt-4 space-y-3">
              <VoronLogo size="md" />
              <h1 className="text-[24px] font-extrabold text-[#0f291e] tracking-tight leading-[1.2]">
                {firstName ? `Olá, ${firstName}.` : 'Olá.'}
                <br />
                Como posso ajudar?
              </h1>
              <p className="text-[14px] text-stone-600 leading-relaxed max-w-[34ch]">
                {effectiveMode === 'avancada'
                  ? 'Escolha uma análise executiva pronta ou faça qualquer pergunta livre sobre o negócio.'
                  : 'Pergunte sobre vendas, estoque, clientes ou financeiro do seu sistema.'}
              </p>
            </div>

            {/* Sugestões iniciais: Catálogo executivo por categoria (Avançada) ou atalhos rápidos (Direta) */}
            {effectiveMode === 'avancada' && authorizedCatalog.presets.length > 0 ? (
              <AdvancedAnalysesCatalog
                presets={authorizedCatalog.presets}
                categories={authorizedCatalog.categories}
                allowCost={authorizedCatalog.allowCost}
                onSelectPreset={(prompt) => handleSend(prompt)}
              />
            ) : (
              <div className="space-y-2 pb-1">
                {starterPrompts.map((prompt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSend(prompt)}
                    className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-white hover:bg-emerald-50/60 text-left text-[13px] font-semibold text-[#14261c] flex items-center justify-between gap-3 active:scale-[0.99] transition-[transform,background-color,color,opacity] cursor-pointer"
                  >
                    <span className="leading-snug">{prompt}</span>
                    <ArrowUpRight className="w-4 h-4 text-stone-400 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5 pb-2">
            {messages.map((msg, idx) => {
              let userPrompt: string | undefined;
              if (msg.role === 'assistant') {
                for (let i = idx - 1; i >= 0; i--) {
                  if (messages[i].role === 'user') {
                    userPrompt = messages[i].content;
                    break;
                  }
                }
              }
              return (
                <ChatMessageBubble
                  key={msg.id}
                  message={msg}
                  isPrivacyMode={isPrivacyMode}
                  isStreaming={isSending && streamingMsgId === msg.id}
                  statusLabel={streamingMsgId === msg.id ? statusLabel : null}
                  companyName={companyName}
                  userName={userName}
                  userPrompt={userPrompt}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Área fixa inferior: Sugestões contextuais + Barra de entrada */}
      <div className="shrink-0 px-3 pt-1.5 pb-2 bg-[#f7f7f5]">
        {!isEmpty && !isSending && suggestedQuestions.length > 0 && (
          <div
            className={`pb-2 flex items-center gap-2 ${
              effectiveMode === 'avancada' || suggestedQuestions.length <= 2
                ? 'flex-wrap'
                : 'overflow-x-auto no-scrollbar'
            }`}
          >
            {suggestedQuestions.map((q, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => handleSend(q)}
                className={`${
                  effectiveMode === 'avancada' || suggestedQuestions.length <= 2
                    ? 'max-w-full text-left'
                    : 'shrink-0'
                } min-h-[44px] px-3.5 py-2 rounded-full bg-white hover:bg-emerald-50/70 text-[12px] font-semibold text-[#14261c] leading-snug active:scale-95 transition-[transform,background-color,color,opacity] cursor-pointer`}
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {voiceError && (
          <p className="text-[11px] font-medium text-rose-700 px-2 pb-1.5">{voiceError}</p>
        )}

        {allowAdvancedMode ? (
          <div
            className={`bg-white rounded-[26px] border px-3.5 pt-2 pb-1.5 transition-[border-color,box-shadow] ${
              effectiveMode === 'avancada'
                ? 'border-[#0f3928]/45 ring-2 ring-emerald-900/[0.06]'
                : 'border-stone-200/90 focus-within:border-[#0f3928]'
            }`}
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                isListening
                  ? 'Ouvindo sua pergunta...'
                  : effectiveMode === 'avancada'
                    ? 'Ex.: Em qual dia da semana o produto X mais vende?'
                    : 'Pergunte qualquer coisa ao sistema...'
              }
              disabled={isSending}
              aria-label="Pergunte ao Voron AI"
              className="w-full resize-none bg-transparent px-1 py-1.5 text-[15px] leading-snug text-[#14261c] placeholder:text-stone-400 focus:outline-none max-h-28 disabled:opacity-60"
            />

            <div className="mt-1 flex items-center justify-between gap-2">
              {/* Seletor de Modo (renderizado exclusivamente para cargos autorizados) */}
              <div
                role="radiogroup"
                aria-label="Modo de consulta do Voron AI"
                className="inline-flex items-center p-0.5 rounded-full bg-stone-100/90"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={effectiveMode === 'direta'}
                  disabled={isSending}
                  onClick={() => handleChangeMode('direta')}
                  className={`min-h-[44px] px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-[transform,background-color,color] cursor-pointer disabled:opacity-60 ${
                    effectiveMode === 'direta'
                      ? 'bg-white text-[#0f291e]'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5 shrink-0" />
                  <span>Direta</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={effectiveMode === 'avancada'}
                  disabled={isSending}
                  onClick={() => handleChangeMode('avancada')}
                  className={`min-h-[44px] px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-[transform,background-color,color] cursor-pointer disabled:opacity-60 ${
                    effectiveMode === 'avancada'
                      ? 'bg-[#0f3928] text-white'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>Avançada</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {/* Atalho do Catálogo de Análises Executivas (disponível durante conversas no modo Avançada) */}
                {effectiveMode === 'avancada' &&
                  !isEmpty &&
                  !isSending &&
                  authorizedCatalog.presets.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(8);
                        setIsCatalogOpen(true);
                      }}
                      aria-label="Abrir análises executivas prontas"
                      title="Análises executivas"
                      className="w-11 h-11 rounded-full bg-emerald-50 hover:bg-emerald-100/90 text-[#0f3928] flex items-center justify-center shrink-0 active:scale-95 transition-[transform,background-color,color] cursor-pointer"
                    >
                      <LayoutGrid className="w-[18px] h-[18px]" />
                    </button>
                  )}

                {/* Botão de Microfone (Ditado pt-BR via Web Speech API) */}
                {hasSpeechSupport && !isSending && (
                  <button
                    type="button"
                    onClick={handleToggleVoice}
                    aria-label={isListening ? 'Parar gravação de voz' : 'Falar pergunta pelo microfone'}
                    title={isListening ? 'Parar gravação' : 'Falar pergunta'}
                    className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 active:scale-95 transition-[transform,background-color,color,opacity] cursor-pointer ${
                      isListening
                        ? 'bg-rose-100 text-rose-700 ring-2 ring-rose-400/50'
                        : 'text-stone-500 hover:bg-stone-100 hover:text-[#0f3928]'
                    }`}
                  >
                    {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                  </button>
                )}

                {/* Botão Enviar / Parar */}
                {isSending ? (
                  <button
                    type="button"
                    onClick={handleStopGeneration}
                    aria-label="Interromper resposta"
                    title="Interromper resposta"
                    className="w-11 h-11 rounded-full bg-stone-800 text-white flex items-center justify-center shrink-0 active:scale-95 transition-[transform,background-color,color,opacity] cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSend()}
                    disabled={!input.trim()}
                    aria-label="Enviar mensagem"
                    className="w-11 h-11 rounded-full bg-[#0f3928] text-white flex items-center justify-center shrink-0 disabled:bg-stone-200 disabled:text-stone-400 active:scale-95 transition-[transform,background-color,color,opacity] cursor-pointer"
                  >
                    <ArrowUp className="w-5 h-5 stroke-[2.4]" />
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-[24px] border border-stone-200/90 pl-4 pr-1.5 py-1.5 flex items-end gap-1.5 focus-within:border-[#0f3928] transition-colors">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                isListening ? 'Ouvindo sua pergunta...' : 'Pergunte qualquer coisa ao sistema...'
              }
              disabled={isSending}
              aria-label="Pergunte ao Voron AI"
              className="flex-1 resize-none bg-transparent py-2.5 text-[15px] leading-snug text-[#14261c] placeholder:text-stone-400 focus:outline-none max-h-28 disabled:opacity-60"
            />

            {/* Botão de Microfone (Ditado pt-BR via Web Speech API) */}
            {hasSpeechSupport && !isSending && (
              <button
                type="button"
                onClick={handleToggleVoice}
                aria-label={isListening ? 'Parar gravação de voz' : 'Falar pergunta pelo microfone'}
                title={isListening ? 'Parar gravação' : 'Falar pergunta'}
                className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 active:scale-95 transition-[transform,background-color,color,opacity] cursor-pointer ${
                  isListening
                    ? 'bg-rose-100 text-rose-700 ring-2 ring-rose-400/50'
                    : 'text-stone-500 hover:bg-stone-100 hover:text-[#0f3928]'
                }`}
              >
                {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>
            )}

            {/* Botão Enviar / Parar */}
            {isSending ? (
              <button
                type="button"
                onClick={handleStopGeneration}
                aria-label="Interromper resposta"
                title="Interromper resposta"
                className="w-11 h-11 rounded-full bg-stone-800 text-white flex items-center justify-center shrink-0 active:scale-95 transition-[transform,background-color,color,opacity] cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleSend()}
                disabled={!input.trim()}
                aria-label="Enviar mensagem"
                className="w-11 h-11 rounded-full bg-[#0f3928] text-white flex items-center justify-center shrink-0 disabled:bg-stone-200 disabled:text-stone-400 active:scale-95 transition-[transform,background-color,color,opacity] cursor-pointer"
              >
                <ArrowUp className="w-5 h-5 stroke-[2.4]" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bottom Sheet de Análises Executivas Prontas (Modo Avançada) */}
      <AdvancedAnalysesSheet
        isOpen={isCatalogOpen}
        presets={authorizedCatalog.presets}
        categories={authorizedCatalog.categories}
        allowCost={authorizedCatalog.allowCost}
        onClose={() => setIsCatalogOpen(false)}
        onSelectPreset={(prompt) => handleSend(prompt)}
      />
    </div>
  );
};
