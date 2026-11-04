import Mapa from "./components/Mapa";
import Link from "next/link";

export default function Home() {
  return (
    <div className="min-h-screen bg-[#101820] text-white">
      {/* Menú lateral */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-[#2b3b46] bg-[#17232d] p-6 md:flex">
        <h1 className="text-xl font-bold tracking-wide">
          Delivery <span className="text-[#56D6B0]">Manager</span>
        </h1>

        <p className="mb-8 mt-2 text-xs text-slate-400">
          GESTIÓN DE DELIVERY
        </p>

        <nav className="space-y-2">
          <Link
  href="/"
  className="block rounded-lg bg-[#25443f] px-4 py-3 font-medium text-[#56D6B0]"
>
  Dashboard
</Link>
          <Link
  href="/pedidos"
  className="block rounded-lg px-4 py-3 text-slate-300 hover:bg-[#263640]"
>
  Pedidos
</Link>
         <Link
  href="/cadetes"
  className="block rounded-lg px-4 py-3 text-slate-300 hover:bg-[#263640]"
>
  Cadetes
</Link>
  <Link
  href="/rutas"
  className="block rounded-lg px-4 py-3 text-slate-300 hover:bg-[#263640]"
>
  Rutas
</Link>
<Link
  href="/configuracion"
  className="block rounded-lg px-4 py-3 text-slate-300 hover:bg-[#263640]"
>
  Configuración
</Link>
        </nav>

        <div className="mt-auto border-t border-[#2b3b46] pt-5">
          <p className="text-sm font-medium">Panel de administración</p>
          <p className="mt-1 text-xs text-slate-400">Versión inicial</p>
        </div>
      </aside>

      {/* Contenido principal */}
      <main className="min-w-0 p-6 md:ml-64 md:p-10">
        <header className="mb-10">
          <p className="text-sm text-[#56D6B0]">PANEL PRINCIPAL</p>
          <h2 className="mt-2 text-3xl font-bold">Dashboard</h2>
          <p className="mt-2 text-slate-400">
            Resumen de pedidos y operaciones del delivery.
          </p>
        </header>

        {/* Indicadores */}
        <section className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
          <div className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-6">
            <p className="text-sm text-slate-400">Pedidos de hoy</p>
            <p className="mt-3 text-4xl font-bold">12</p>
            <p className="mt-2 text-xs text-slate-500">Total registrado</p>
          </div>

          <div className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-6">
            <p className="text-sm text-slate-400">Pedidos listos</p>
            <p className="mt-3 text-4xl font-bold text-[#56D6B0]">4</p>
            <p className="mt-2 text-xs text-slate-500">Esperando cadete</p>
          </div>

          <div className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-6">
            <p className="text-sm text-slate-400">Cadetes disponibles</p>
            <p className="mt-3 text-4xl font-bold text-[#75A9FF]">3</p>
            <p className="mt-2 text-xs text-slate-500">Listos para salir</p>
          </div>
        </section>

 {/* Mapa de pedidos */}
        <section className="mt-8 rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-6">
          <div className="mb-5">
            <h3 className="text-lg font-semibold">Mapa de pedidos</h3>
            <p className="mt-1 text-sm text-slate-400">
              Ubicación y estado de los pedidos.
            </p>
          </div>

          <Mapa pedidoSeleccionado={null} />
        </section>

        {/* Pedidos recientes */}
        <section className="mt-8 rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-6">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold">Pedidos recientes</h3>
              <p className="mt-1 text-sm text-slate-400">
                Seguimiento de los últimos pedidos.
              </p>
            </div>
            <span className="rounded-lg bg-[#263640] px-3 py-2 text-xs text-slate-300">
              Datos de ejemplo
            </span>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#2b3b46] pb-4">
              <div>
                <p className="font-medium">Pedido #001</p>
                <p className="mt-1 text-sm text-slate-400">Pocitos</p>
              </div>
              <span className="rounded-full bg-[#25443f] px-3 py-1 text-xs text-[#56D6B0]">
                Listo
              </span>
            </div>

            <div className="flex items-center justify-between border-b border-[#2b3b46] pb-4">
              <div>
                <p className="font-medium">Pedido #002</p>
                <p className="mt-1 text-sm text-slate-400">Centro</p>
              </div>
              <span className="rounded-full bg-[#493d27] px-3 py-1 text-xs text-amber-300">
                Preparando
              </span>
            </div>

            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium">Pedido #003</p>
                <p className="mt-1 text-sm text-slate-400">Cordón</p>
              </div>
              <span className="rounded-full bg-[#263b55] px-3 py-1 text-xs text-[#75A9FF]">
                En camino
              </span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}