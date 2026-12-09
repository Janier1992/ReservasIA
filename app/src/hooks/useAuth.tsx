import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseClient";
import { env } from "@/lib/env";

interface AuthUser {
  id: string;
  email: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  signUp: (email: string, password: string, fullName: string) => Promise<{ requireEmailVerification: boolean }>;
  verifyEmailCode: (email: string, otp: string) => Promise<void>;
  resendVerificationEmail: (email: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  /** Verifica el código de recuperación; deja una sesión temporal para poder cambiar la contraseña. */
  exchangeResetCode: (email: string, code: string) => Promise<void>;
  /** Guarda la contraseña nueva del usuario de la sesión de recuperación y la cierra. */
  resetPassword: (newPassword: string) => Promise<void>;
  refreshUser: () => Promise<void>;
  /** Proveedores de OAuth habilitados en el backend (ej. ["google", "github"]). */
  getOAuthProviders: () => Promise<string[]>;
  /** Redirige al proveedor; la pestaña navega fuera, no hay nada que esperar después. */
  signInWithOAuth: (provider: string) => Promise<void>;
  /** Pide un código de acceso sin contraseña por email ("magic code"). */
  sendLoginCode: (email: string) => Promise<void>;
  /** Verifica el código pedido con sendLoginCode y crea la sesión. */
  signInWithLoginCode: (email: string, otp: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Devuelve data o lanza el error de Supabase como Error con su mensaje. */
function unwrap<R extends { data: unknown; error: { message?: string } | null }>(result: R): R["data"] {
  if (result.error) throw new Error(result.error.message ?? "Ocurrió un error inesperado.");
  return result.data;
}

function toAuthUser(user: User | null | undefined): AuthUser | null {
  return user ? { id: user.id, email: user.email ?? "" } : null;
}

/** Proveedores externos habilitados, según la configuración pública de Supabase Auth. */
async function fetchOAuthProviders(): Promise<string[]> {
  try {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: env.SUPABASE_ANON_KEY } });
    if (!res.ok) return [];
    const settings = (await res.json()) as { external?: Record<string, boolean> };
    return Object.entries(settings.external ?? {})
      .filter(([provider, enabled]) => enabled && provider !== "email" && provider !== "phone" && provider !== "anonymous_users")
      .map(([provider]) => provider);
  } catch {
    return [];
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  async function hydrate() {
    // getSession lee la sesión guardada (sin red); la valida y renueva el cliente cuando hace falta.
    const { data } = await supabase.auth.getSession();
    setUser(toAuthUser(data.session?.user));
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await hydrate();
      if (!cancelled) setLoading(false);
    })();
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(toAuthUser(session?.user));
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, []);

  const value: AuthContextValue = {
    user,
    loading,
    signUp: async (email, password, fullName) => {
      const result = unwrap(
        await supabase.auth.signUp({
          email,
          password,
          options: { data: { name: fullName }, emailRedirectTo: `${window.location.origin}/login` }
        })
      );
      // Con la confirmación de correo activada, Supabase no devuelve sesión hasta verificar el código.
      if (result.session) setUser(toAuthUser(result.user));
      return { requireEmailVerification: !result.session };
    },
    verifyEmailCode: async (email, otp) => {
      const result = unwrap(await supabase.auth.verifyOtp({ email, token: otp.trim(), type: "email" }));
      setUser(toAuthUser(result.user));
    },
    resendVerificationEmail: async (email) => {
      unwrap(await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: `${window.location.origin}/login` } }));
    },
    signIn: async (email, password) => {
      const result = unwrap(await supabase.auth.signInWithPassword({ email, password }));
      setUser(toAuthUser(result.user));
    },
    signOut: async () => {
      await supabase.auth.signOut();
      setUser(null);
    },
    sendPasswordReset: async (email) => {
      unwrap(await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` }));
    },
    exchangeResetCode: async (email, code) => {
      unwrap(await supabase.auth.verifyOtp({ email, token: code.trim(), type: "recovery" }));
    },
    resetPassword: async (newPassword) => {
      unwrap(await supabase.auth.updateUser({ password: newPassword }));
      // Como antes: después de cambiarla se entra de nuevo con la contraseña nueva.
      await supabase.auth.signOut();
      setUser(null);
    },
    refreshUser: hydrate,
    getOAuthProviders: fetchOAuthProviders,
    signInWithOAuth: async (provider) => {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: provider as Parameters<typeof supabase.auth.signInWithOAuth>[0]["provider"],
        options: { redirectTo: `${window.location.origin}/dashboard` }
      });
      if (error) throw new Error(error.message ?? "No se pudo iniciar sesión.");
    },
    sendLoginCode: async (email) => {
      unwrap(await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } }));
    },
    signInWithLoginCode: async (email, otp) => {
      const result = unwrap(await supabase.auth.verifyOtp({ email, token: otp.trim(), type: "email" }));
      setUser(toAuthUser(result.user));
    }
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth debe usarse dentro de <AuthProvider>");
  return ctx;
}
