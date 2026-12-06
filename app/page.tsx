"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import DashboardOperaciones from "./components/DashboardOperaciones";

export default function Home() {
  const [menuCerrado, setMenuCerrado] = useState(false);
  useEffect(() => {
    try {
      // Restore this device's layout preference after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMenuCerrado(localStorage.getItem("ronda-menu-cerrado") === "true");
    } catch { /* The menu still works when storage is unavailable. */ }
  }, []);
  function alternarMenu() {
    const next = !menuCerrado;
    setMenuCerrado(next);
    try { localStorage.setItem("ronda-menu-cerrado", String(next)); } catch { /* Optional preference. */ }
  }
  return (
    <div className="flex min-h-screen items-start bg-[#FAF7F1] text-[#3A0F3D]">
      <aside id="menu-despacho" className={`operations-sidebar sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-[#3A0F3D] bg-[#3A0F3D] p-6 text-[#FAF7F1] ${menuCerrado ? "" : "xl:flex"}`}>
        <h1 className="text-xl font-bold tracking-wide text-[#FAF7F1]">RONDA</h1>
        <p className="mt-1 text-xs text-[#E8DCE7]">Cada entrega en su lugar.</p>
        <p className="mb-8 mt-2 text-xs text-[#E8DCE7]">GESTIÓN DE DELIVERY</p>
        <nav className="space-y-2">
          <Link href="/" className="block rounded-xl bg-[#B794F4] px-4 py-3 font-semibold text-[#3A0F3D] shadow-sm">Inicio</Link>
          <Link href="/pedidos" className="block rounded-xl px-4 py-3 text-[#FAF7F1] transition hover:bg-white/10">Pedidos</Link>
          <Link href="/cadetes" className="block rounded-xl px-4 py-3 text-[#FAF7F1] transition hover:bg-white/10">Cadetes</Link>
          <Link href="/rutas" className="block rounded-xl px-4 py-3 text-[#FAF7F1] transition hover:bg-white/10">Rutas</Link>
        </nav>
        <Link href="/pedidos" className="mt-auto rounded-full bg-[#FF8F7A] px-4 py-3 text-center font-semibold text-[#3A0F3D] shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">+ Ingresar pedido</Link>
      </aside>

      <main className="operations-main min-w-0 flex-1 p-4 pb-24 sm:p-6 sm:pb-24 xl:p-8">
        <header className="operations-titlebar mb-4 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3"><button type="button" onClick={alternarMenu} aria-expanded={!menuCerrado} aria-controls="menu-despacho" className="hidden min-h-12 items-center gap-2 rounded-xl border border-[#D6C6D8] bg-[#FFFFFF] px-3 text-sm font-semibold xl:inline-flex"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" />{menuCerrado ? <path d="m12 9 3 3-3 3" /> : <path d="m16 9-3 3 3 3" />}</svg>{menuCerrado ? "Mostrar menú" : "Ocultar menú"}</button><h1 className="text-2xl font-bold">Despacho</h1></div><Link href="/pedidos" className="inline-flex min-h-12 items-center rounded-xl bg-[#FF8F7A] px-5 py-3 font-bold text-[#3A0F3D]">+ Pedido</Link></header>

        <DashboardOperaciones />
      </main>
    </div>
  );
}
