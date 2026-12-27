import Mapa from "../components/Mapa";
import SectionHeader from "../components/SectionHeader";

export default function PruebaMapa() {
  return (
    <main className="min-h-screen bg-[#FAF7F1] px-4 py-5 pb-24 text-[#3A0F3D] sm:px-6 sm:pt-8 md:pb-10 lg:px-10">
      <div className="mx-auto max-w-7xl">
        <SectionHeader
          eyebrow="Vista de mapa"
          title="Mapa de pedidos"
          description="Consultá la ubicación de los pedidos y el estado de cada entrega."
        />

        <div className="overflow-hidden rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-4 shadow-[0_12px_36px_-28px_rgba(58,15,61,0.5)]">
          <Mapa pedidoSeleccionado={null} />
        </div>

        <div className="mt-4 flex flex-wrap gap-6 rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-4 text-[#3A0F3D] shadow-[0_12px_36px_-28px_rgba(58,15,61,0.5)]">
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full bg-[#FF8F7A]" />
            <span>Pendiente</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full bg-[#B794F4]" />
            <span>En preparación</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full bg-[#B794F4]" />
            <span>Entregado</span>
          </div>
        </div>
      </div>
    </main>
  );
}
