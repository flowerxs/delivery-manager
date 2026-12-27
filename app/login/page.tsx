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

      const destination=new URL(window.location.href).searchParams.get("next");
      window.location.assign(destination==="/supervision"?destination:"/");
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
    <main className="flex min-h-screen items-center justify-center bg-[#FAF7F1] px-5 py-10 text-[#3A0F3D]">
      <section className="w-full max-w-md rounded-[2rem] border border-[#E8DCE7] bg-[#FFFFFF] p-7 shadow-[0_24px_70px_-35px_rgba(58,15,61,0.55)] sm:p-9">
        <p className="text-xs font-bold uppercase tracking-[0.24em] text-[#FF8F7A]">
          RONDA
        </p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight">Iniciar sesión</h1>
        <p className="mt-2 text-sm text-[#765E73]">
          Cada entrega en su lugar. Ingresá con tu usuario y PIN.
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
              className="mt-2 w-full rounded-xl border border-[#D6C6D8] bg-[#FAF7F1] px-4 py-3 text-[#3A0F3D] outline-none focus:border-[#FF8F7A]"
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
              className="mt-2 w-full rounded-xl border border-[#D6C6D8] bg-[#FAF7F1] px-4 py-3 text-[#3A0F3D] outline-none focus:border-[#FF8F7A]"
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
            className="w-full rounded-full bg-[#FF8F7A] px-4 py-3 font-semibold text-[#3A0F3D] shadow-sm transition hover:-translate-y-0.5 hover:shadow-md disabled:cursor-wait disabled:opacity-60"
          >
            {loading ? "Ingresando…" : "Ingresar"}
          </button>
        </form>
      </section>
    </main>
  );
}
