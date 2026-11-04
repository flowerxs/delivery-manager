"use client";

import { useState } from "react";
import Link from "next/link";
import Mapa from "../components/Mapa";

export default function Rutas() {
    const [pedidoSeleccionado, setPedidoSeleccionado] = useState<number | null>(null);
  return (
    <main className="min-h-screen bg-[#101820] p-6 text-white md:p-10">
      <header className="mb-8">
        <Link
  href="/"
  className="mb-6 inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-400 transition-all hover:bg-[#1D2A35] hover:text-[#56D6B0]"
>
  <span>←</span>
  Volver al inicio
</Link>
        <p className="text-sm font-medium text-[#00B8FF]">
          GESTIÓN DE REPARTOS
        </p>

        <h1 className="mt-2 text-3xl font-bold">
          Rutas
        </h1>

        <p className="mt-2 text-slate-400">
          Visualizá los pedidos y organizá los recorridos de los cadetes.
        </p>
      </header>

      {/* Panel de pedidos y mapa */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[320px_1fr]">

        {/* Panel lateral */}
        <aside className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-5">
          <h2 className="text-lg font-semibold">
            Pedidos
          </h2>

          <p className="mt-1 text-sm text-slate-400">
            Seguimiento de entregas
          </p>
 {/* Pedido 001 */}
          <div
            onClick={() => setPedidoSeleccionado(1)}
            className={`mt-6 cursor-pointer rounded-lg border p-4 transition-all ${
             pedidoSeleccionado === 1
  ? "border-[#FFB000] bg-[#FFB000]/25 shadow-[0_0_20px_rgba(255,176,0,0.35)] scale-[1.03] ring-1 ring-[#FFB000]/50"
  : "border-[#FFB000]/30 bg-[#FFB000]/10 hover:bg-[#FFB000]/15"

    
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold">Pedido #001</span>
              <span className="text-xs text-[#FFB000]">Pendiente</span>
            </div>
            <p className="mt-2 text-sm text-slate-400">Pocitos</p>
          </div>

           {/* Pedido 002 */}
          <div
            onClick={() => setPedidoSeleccionado(2)}
            className={`mt-3 cursor-pointer rounded-lg border p-4 transition-all ${
            pedidoSeleccionado === 2
  ? "border-[#00B8FF] bg-[#00B8FF]/25 shadow-[0_0_20px_rgba(0,184,255,0.35)] scale-[1.03] ring-1 ring-[#00B8FF]/50"
  : "border-[#00B8FF]/30 bg-[#00B8FF]/10 hover:bg-[#00B8FF]/15"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold">Pedido #002</span>
              <span className="text-xs text-[#00B8FF]">Preparando</span>
            </div>
            <p className="mt-2 text-sm text-slate-400">Centro</p>
          </div>


             {/* Pedido 003 */}
          <div
            onClick={() => setPedidoSeleccionado(3)}
            className={`mt-3 cursor-pointer rounded-lg border p-4 transition-all ${
             pedidoSeleccionado === 3
  ? "border-[#00E5A0] bg-[#00E5A0]/25 shadow-[0_0_20px_rgba(0,229,160,0.35)] scale-[1.03] ring-1 ring-[#00E5A0]/50"
  : "border-[#00E5A0]/30 bg-[#00E5A0]/10 hover:bg-[#00E5A0]/15"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold">Pedido #003</span>
              <span className="text-xs text-[#00E5A0]">Entregado</span>
            </div>
            <p className="mt-2 text-sm text-slate-400">Cordón</p>
          </div>

        </aside>

        {/* Mapa principal */}
        <section className="min-w-0 rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-4">
          <div className="mb-5">
            <h2 className="text-lg font-semibold">Mapa de repartos</h2>
            <p className="mt-1 text-sm text-slate-400">
              Ubicación de los pedidos en Montevideo.
            </p>
          </div>

          <Mapa pedidoSeleccionado={pedidoSeleccionado} />


        </section>

      </div>
    </main>
  );
}