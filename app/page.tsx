import Link from "next/link";
import DashboardOperaciones from "./components/DashboardOperaciones";
import SectionHeader from "./components/SectionHeader";

export default function Home() {
  return (
    <div className="min-h-screen bg-[#FAF7F1] text-[#3A0F3D]">
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-[#3A0F3D] bg-[#3A0F3D] p-6 text-[#FAF7F1] lg:flex">
        <h1 className="text-xl font-bold tracking-wide text-[#FAF7F1]">RONDA</h1>
        <p className="mt-1 text-xs text-[#E8DCE7]">Cada entrega en su lugar.</p>
        <p className="mb-8 mt-2 text-xs text-[#E8DCE7]">GESTIÓN DE DELIVERY</p>
        <nav className="space-y-2">
          <Link href="/" className="block rounded-xl bg-[#B794F4] px-4 py-3 font-semibold text-[#3A0F3D] shadow-sm">Inicio</Link>
          <Link href="/pedidos" className="block rounded-xl px-4 py-3 text-[#FAF7F1] transition hover:bg-white/10">Pedidos</Link>
          <Link href="/cadetes" className="block rounded-xl px-4 py-3 text-[#FAF7F1] transition hover:bg-white/10">Cadetes</Link>
          <Link href="/rutas" className="block rounded-xl px-4 py-3 text-[#FAF7F1] transition hover:bg-white/10">Rutas</Link>
          <Link href="/configuracion" className="block rounded-xl px-4 py-3 text-[#FAF7F1] transition hover:bg-white/10">Configuración</Link>
        </nav>
        <Link href="/pedidos" className="mt-auto rounded-full bg-[#FF8F7A] px-4 py-3 text-center font-semibold text-[#3A0F3D] shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">+ Ingresar pedido</Link>
      </aside>

      <main className="min-w-0 p-4 pb-24 lg:ml-64 lg:p-10">
        <SectionHeader
          backLabel={null}
          eyebrow="Panel principal"
          title="Inicio"
          description="Pedidos listos, mapa y sugerencias para organizar el reparto."
          aside={<Link href="/pedidos" className="rounded-full bg-[#FF8F7A] px-5 py-3 font-semibold text-[#3A0F3D] shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">+ Ingresar pedido</Link>}
        />

        <DashboardOperaciones />
      </main>
    </div>
  );
}
