"use client";

import { useState, type FormEvent } from "react";
import { createClient } from "../../utils/supabase/client";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const supabase = createClient();
      const normalizedUsername = username.trim().toLowerCase();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: `${normalizedUsername}@delivery-manager.invalid`,
        password: `DM-${normalizedUsername}-${pin}!`,
      });

      if (signInError) {
        setError(
          process.env.NODE_ENV === "development"
            ? `No se pudo iniciar sesión. Detalle: ${signInError.message}`
            : "No se pudo iniciar sesión. Revisá el usuario y el PIN.",
        );
        return;
      }

      window.location.assign("/");
    } catch (error) {
      const detalle = error instanceof Error ? error.message : "Error desconocido";
      setError(
        process.env.NODE_ENV === "development"
          ? `No se pudo completar el ingreso. Detalle: ${detalle}`
          : "No se pudo iniciar sesión. Revisá tu conexión e intentá de nuevo.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#101820] px-5 text-white">
      <section className="w-full max-w-md rounded-2xl border border-[#2b3b46] bg-[#1D2A35] p-8 shadow-xl">
        <p className="text-sm font-semibold tracking-wide text-[#56D6B0]">
          DELIVERY MANAGER
        </p>
        <h1 className="mt-3 text-2xl font-bold">Iniciar sesión</h1>
        <p className="mt-2 text-sm text-slate-400">
          Ingresá con tu usuario y PIN.
        </p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-5">
          <label className="block text-sm font-medium">
            Usuario
            <input
              type="text"
              autoComplete="username"
              minLength={3}
              maxLength={32}
              pattern="[A-Za-z0-9._-]+"
              title="Usá letras, números, punto, guion o guion bajo."
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="mt-2 w-full rounded-lg border border-[#40515d] bg-[#101820] px-4 py-3 text-white outline-none focus:border-[#56D6B0]"
            />
          </label>

          <label className="block text-sm font-medium">
            PIN (4 números)
            <input
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              minLength={4}
              maxLength={4}
              pattern="[0-9]{4}"
              title="El PIN debe tener exactamente 4 números."
              required
              value={pin}
              onChange={(event) =>
                setPin(event.target.value.replace(/\D/g, "").slice(0, 4))
              }
              className="mt-2 w-full rounded-lg border border-[#40515d] bg-[#101820] px-4 py-3 text-white outline-none focus:border-[#56D6B0]"
            />
          </label>

          {error && (
            <p role="alert" className="rounded-lg bg-red-950/60 p-3 text-sm text-red-200">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-[#56D6B0] px-4 py-3 font-semibold text-[#101820] hover:bg-[#6ce2bf] disabled:cursor-wait disabled:opacity-60"
          >
            {loading ? "Ingresando…" : "Ingresar"}
          </button>
        </form>
      </section>
    </main>
  );
}
