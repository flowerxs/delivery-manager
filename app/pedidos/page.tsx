"use client";

import { useState } from "react";
import Link from "next/link";

const pedidos = [
  {
    numero: "001",
    cliente: "Cliente de ejemplo",
    zona: "Pocitos",
    hora: "12:30",
    estado: "Listo",
  },
  {
    numero: "002",
    cliente: "Cliente de ejemplo",
    zona: "Centro",
    hora: "12:45",
    estado: "Preparando",
  },
  {
    numero: "003",
    cliente: "Cliente de ejemplo",
    zona: "Cordón",
    hora: "13:00",
    estado: "En camino",
  },
];

export default function Pedidos() {
     const [nombreCliente, setNombreCliente] = useState("");
     const [telefono, setTelefono] = useState("");
     const [direccion, setDireccion] = useState("");
     const [zona, setZona] = useState("");
     const [estado, setEstado] = useState("Pendiente");
     const registrarPedido = () => {
  if (!nombreCliente || !telefono || !direccion || !zona) {
    alert("Por favor, completá todos los campos.");
    return;
  }

  alert("¡Pedido registrado correctamente!");
};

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
        <p className="text-sm text-[#56D6B0]">GESTIÓN DE DELIVERY</p>
        <h1 className="mt-2 text-3xl font-bold">Pedidos</h1>
        <p className="mt-2 text-slate-400">
          Consultá y organizá los pedidos del restaurante.
        </p>
      </header>
      <div className="mb-6 rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-6">
  <label className="mb-2 block text-sm text-slate-300">
    Nombre del cliente
  </label>

  <input
    type="text"
    value={nombreCliente}
    onChange={(e) => setNombreCliente(e.target.value)}
    placeholder="Ej. María Pérez"
    className="w-full rounded-lg border border-[#2b3b46] bg-[#101820] px-4 py-3 text-white outline-none focus:border-[#56D6B0]"
  />
</div>
<div className="mt-4">
  <label className="mb-2 block text-sm text-slate-300">
    Teléfono del cliente
  </label>

  <input
    type="tel"
    value={telefono}
    onChange={(e) => setTelefono(e.target.value)}
    placeholder="Ej. 099 123 456"
    className="w-full rounded-lg border border-[#2b3b46] bg-[#101820] px-4 py-3 text-white outline-none focus:border-[#56D6B0]"
  />
</div>
<div className="mt-4">
  <label className="mb-2 block text-sm text-slate-300">
    Dirección de entrega
  </label>

  <input
    type="text"
    value={direccion}
    onChange={(e) => setDireccion(e.target.value)}
    placeholder="Ej. Av. Brasil 1234"
    className="w-full rounded-lg border border-[#2b3b46] bg-[#101820] px-4 py-3 text-white outline-none focus:border-[#56D6B0]"
  />
</div>
<div className="mt-4">
  <label className="mb-2 block text-sm text-slate-300">
    Zona / Barrio
  </label>

  <input
    type="text"
    value={zona}
    onChange={(e) => setZona(e.target.value)}
    placeholder="Ej. Pocitos, Centro, Cordón"
    className="w-full rounded-lg border border-[#2b3b46] bg-[#101820] px-4 py-3 text-white outline-none focus:border-[#56D6B0]"
  />
</div>
<div className="mt-4">
  <label className="mb-2 block text-sm text-slate-300">
    Estado del pedido
  </label>

  <select
    value={estado}
    onChange={(e) => setEstado(e.target.value)}
    className="w-full rounded-lg border border-[#2b3b46] bg-[#101820] px-4 py-3 text-white outline-none focus:border-[#56D6B0]"
  >
    <option value="Pendiente">Pendiente</option>
    <option value="Preparando">Preparando</option>
    <option value="Listo">Listo</option>
    <option value="En camino">En camino</option>
    <option value="Entregado">Entregado</option>
  </select>
</div>
<button
  type="button"
  onClick={registrarPedido}
  className="mt-6 rounded-lg bg-[#56D6B0] px-6 py-3 font-semibold text-[#101820] hover:opacity-90"
>
  Registrar pedido
</button>



      <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-5">
          <p className="text-sm text-slate-400">Total de pedidos</p>
          <p className="mt-2 text-3xl font-bold">12</p>
        </div>

        <div className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-5">
          <p className="text-sm text-slate-400">En preparación</p>
          <p className="mt-2 text-3xl font-bold text-amber-300">3</p>
        </div>

        <div className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-5">
          <p className="text-sm text-slate-400">Listos para salir</p>
          <p className="mt-2 text-3xl font-bold text-[#56D6B0]">4</p>
        </div>
      </section>

      <section className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-6">
        <div className="mb-6">
          <h2 className="text-xl font-semibold">Listado de pedidos</h2>
          <p className="mt-1 text-sm text-slate-400">
            Información de ejemplo para comenzar.
          </p>
        </div>

        <div className="space-y-4">
          {pedidos.map((pedido) => (
            <div
              key={pedido.numero}
              className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2b3b46] pb-4 last:border-0"
            >
              <div>
                <p className="font-semibold">Pedido #{pedido.numero}</p>
                <p className="mt-1 text-sm text-slate-400">
                  {pedido.cliente} · {pedido.zona}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Ingresado a las {pedido.hora}
                </p>
              </div>

              <span className="rounded-full bg-[#263640] px-3 py-1 text-sm text-[#56D6B0]">
                {pedido.estado}
              </span>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}