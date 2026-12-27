"use client";

import { useRef, useState, type FormEvent } from "react";
import { createClient } from "../../utils/supabase/client";

export default function EditarPerfilCadete({ cadeteId, nombre, nombreVisible, onGuardado }: {
  cadeteId: string;
  nombre: string | null;
  nombreVisible: string | null;
  onGuardado: () => Promise<unknown>;
}) {
  const [abierto, setAbierto] = useState(false);
  const [borrador, setBorrador] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");
  const esperado = useRef<string | null>(null);
  const enviando = useRef(false);

  function abrir() {
    esperado.current = nombre;
    setBorrador(nombreVisible ?? "");
    setError("");
    setAbierto(true);
  }

  async function guardar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!borrador.trim() || enviando.current) return;
    enviando.current = true;
    setGuardando(true);
    setError("");
    try {
      const { error: fallo } = await createClient().rpc("update_courier_display_name", {
        p_courier_id: cadeteId,
        p_expected_name: esperado.current,
        p_full_name: borrador.trim(),
      });
      if (fallo) {
        if (fallo.code === "PGRST202" || fallo.code === "42883") {
          throw new Error("La edición de perfiles todavía no está habilitada.");
        }
        throw new Error(fallo.message);
      }
      setAbierto(false);
      window.dispatchEvent(new Event("operaciones:actualizar"));
      await onGuardado();
    } catch (fallo) {
      setError(fallo instanceof Error ? fallo.message : "No se pudo guardar el perfil.");
    } finally {
      enviando.current = false;
      setGuardando(false);
    }
  }

  if (!abierto) return <button type="button" className="mt-2 min-h-11 rounded-lg px-2 text-sm font-semibold underline underline-offset-4"
    aria-label={`Editar perfil de ${nombreVisible || "cadete"}`} onClick={abrir}>Editar perfil</button>;

  return <form className="mt-3 space-y-2 rounded-xl border border-[#D6C6D8] p-3" onSubmit={guardar}>
    <label className="block text-sm font-semibold">
      Nombre visible
      <input value={borrador} onChange={event => setBorrador(event.target.value)} maxLength={80} required disabled={guardando}
        className="mt-1 block min-h-11 w-full rounded-lg border border-[#D6C6D8] bg-white px-3" />
    </label>
    {error && <p role="alert" className="text-sm">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={guardando || !borrador.trim()} className="min-h-11 rounded-lg bg-[#FF8F7A] px-3 font-semibold text-[#3A0F3D] disabled:opacity-50">{guardando ? "Guardando…" : "Guardar"}</button>
      <button type="button" disabled={guardando} onClick={() => setAbierto(false)} className="min-h-11 rounded-lg border border-[#D6C6D8] px-3">Cancelar</button>
    </div>
  </form>;
}
