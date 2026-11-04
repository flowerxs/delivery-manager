import Mapa from "../components/Mapa";

export default function PruebaMapa() {
  return (
    <main className="min-h-screen bg-[#101820] p-6">
      <h1 className="mb-6 text-2xl font-bold text-white">
        Mapa de pedidos
      </h1>

      <div className="rounded-xl bg-[#1D2A35] p-4">
       <Mapa pedidoSeleccionado={null} />
       
      </div>
            <div className="mt-4 flex flex-wrap gap-6 rounded-xl bg-[#1D2A35] p-4 text-white">
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full bg-[#FFB000]"></span>
          <span>Pendiente</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full bg-[#00B8FF]"></span>
          <span>En preparación</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full bg-[#00E5A0]"></span>
          <span>Entregado</span>
        </div>
      </div>
    </main>
  );
}