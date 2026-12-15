import React, { useState, useEffect } from 'react';
import {
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  ArrowLeft,
  ShieldCheck,
  ArrowRight,
} from 'lucide-react';
import { supabase } from '../services/supabase.js';
import { VoronLogo } from '../components/VoronLogo.js';
import { triggerHaptic } from '../utils/haptics.js';

interface ResetPasswordScreenProps {
  onComplete: () => void;
}

export const ResetPasswordScreen: React.FC<ResetPasswordScreenProps> = ({ onComplete }) => {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [hasRecoverySession, setHasRecoverySession] = useState<boolean | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDone, setIsDone] = useState(false);

  useEffect(() => {
    let active = true;

    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        if (active) {
          setHasRecoverySession(Boolean(session));
        }
      })
      .catch(() => {
        if (active) setHasRecoverySession(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY' || (event === 'SIGNED_IN' && session)) {
        setHasRecoverySession(true);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    triggerHaptic(8);

    if (password.length < 6) {
      setErrorMsg('A nova senha precisa ter no mínimo 6 caracteres.');
      return;
    }

    if (password !== confirmPassword) {
      setErrorMsg('As senhas digitadas não conferem.');
      return;
    }

    setIsSubmitting(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setErrorMsg(error.message || 'Não foi possível atualizar sua senha.');
        return;
      }
      setIsDone(true);
      triggerHaptic(15);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro inesperado ao redefinir a senha.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-stone-200/50 flex justify-center font-sans">
      <div className="w-full max-w-md min-h-screen bg-[#f9f9fa] flex flex-col justify-between shadow-2xl relative px-6 py-8">
        <div className="pt-6 space-y-6">
          <div className="flex items-center justify-between">
            <VoronLogo size="md" showWordmark={true} />
            <div className="flex items-center space-x-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-900 border border-emerald-600/15">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
              <span>Redefinição</span>
            </div>
          </div>

          <div>
            <h1 className="text-2xl font-black text-[#0f291e] tracking-tight">
              {isDone ? 'Senha atualizada' : 'Definir nova senha'}
            </h1>
            <p className="text-xs text-stone-500 mt-1 leading-relaxed">
              {isDone
                ? 'Sua nova senha foi salva com segurança. Você já pode acessar o aplicativo.'
                : 'Escolha uma nova senha de acesso para a sua conta Voron.'}
            </p>
          </div>

          {errorMsg && (
            <div className="p-3.5 bg-rose-50 border border-rose-200/80 rounded-xl flex items-start space-x-2.5 text-xs text-rose-800 animate-fade-in">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="flex-1 font-medium">{errorMsg}</div>
            </div>
          )}

          {isDone ? (
            <div className="space-y-4 animate-fade-in">
              <div className="p-4 bg-emerald-50 border border-emerald-200/80 rounded-2xl flex items-start space-x-3 text-xs text-emerald-950">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">
                  Redefinição concluída. Toque abaixo para entrar no Voron com a sua conta.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  onComplete();
                }}
                className="w-full py-3 px-4 bg-[#0f3928] text-white text-xs font-bold rounded-xl hover:bg-[#154c36] active:scale-[0.98] transition-all flex items-center justify-center space-x-2 shadow-sm min-h-[48px] cursor-pointer"
              >
                <span>Ir para o aplicativo</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          ) : hasRecoverySession === false ? (
            <div className="space-y-4 animate-fade-in">
              <div className="p-4 bg-amber-50 border border-amber-200/90 rounded-2xl space-y-2 text-xs text-amber-950">
                <div className="flex items-center space-x-2 font-bold text-amber-900">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Link expirado ou inválido</span>
                </div>
                <p className="leading-relaxed">
                  Abra novamente o link de redefinição enviado para o seu e-mail ou solicite um novo na tela de login.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(6);
                  onComplete();
                }}
                className="w-full py-3 px-4 bg-[#0f3928] text-white text-xs font-bold rounded-xl hover:bg-[#154c36] active:scale-[0.98] transition-all flex items-center justify-center space-x-2 shadow-sm min-h-[48px] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Voltar para o login</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="reset-new-password"
                  className="text-[11px] font-bold text-stone-700 uppercase tracking-wider"
                >
                  Nova Senha
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-stone-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="reset-new-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    required
                    minLength={6}
                    autoFocus
                    autoComplete="new-password"
                    className="w-full pl-10 pr-12 py-3 bg-white border border-stone-200 rounded-xl text-xs text-stone-900 placeholder-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0f3928] focus:border-transparent min-h-[48px] transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    className="absolute inset-y-0 right-0 w-11 flex items-center justify-center text-stone-400 hover:text-stone-600 active:scale-95 transition-transform cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="reset-confirm-password"
                  className="text-[11px] font-bold text-stone-700 uppercase tracking-wider"
                >
                  Confirmar Nova Senha
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-stone-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="reset-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repita a nova senha"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    className="w-full pl-10 pr-4 py-3 bg-white border border-stone-200 rounded-xl text-xs text-stone-900 placeholder-stone-400 focus:outline-none focus:ring-2 focus:ring-[#0f3928] focus:border-transparent min-h-[48px] transition-all"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting || hasRecoverySession === null}
                className="w-full py-3 px-4 bg-[#0f3928] text-white text-xs font-bold rounded-xl hover:bg-[#154c36] active:scale-[0.98] transition-all flex items-center justify-center space-x-2 shadow-sm min-h-[48px] cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? (
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    <span>Salvar nova senha</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        <div className="pt-6 border-t border-stone-200 text-center">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(6);
              onComplete();
            }}
            className="inline-flex items-center space-x-1.5 text-xs font-semibold text-stone-500 hover:text-stone-800 transition-colors cursor-pointer py-2 px-3 rounded-lg min-h-[44px]"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-stone-400" />
            <span>Voltar para o login</span>
          </button>
        </div>
      </div>
    </div>
  );
};
