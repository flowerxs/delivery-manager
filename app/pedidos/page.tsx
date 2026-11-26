"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "../../utils/supabase/client";

type EstadoPedido = "Pendiente" | "Preparando" | "Listo" | "En camino" | "Entregado";

type Pedido = {
  id: string;
  numero: string;
  cliente: string;
  telefono: string;
  direccion: string;
  zona: string;
  hora: string;
  estado: EstadoPedido;
};

type PedidoDeBase = {
  id: string;
  order_number: number;
  customer_name: string;
  customer_phone: string | null;
  delivery_address: string;
  zone: string;
  status: string;
  created_at: string;
};

const estadoDeBase: Record<string, EstadoPedido> = {
  pending: "Pendiente",
  preparing: "Preparando",
  ready: "Listo",
  assigned: "Listo",
  on_route: "En camino",
  delivered: "Entregado",
};

const estadoParaBase: Record<EstadoPedido, string> = {
  Pendiente: "pending",
  Preparando: "preparing",
  Listo: "ready",
  "En camino": "on_route",
  Entregado: "delivered",
};

function convertirPedido(fila: PedidoDeBase): Pedido {
  return {
    id: fila.id,
    numero: String(fila.order_number).padStart(3, "0"),
    cliente: fila.customer_name,
    telefono: fila.customer_phone ?? "",
    direccion: fila.delivery_address,
    zona: fila.zone,
    hora: new Date(fila.created_at).toLocaleTimeString("es-UY", {
      hour: "2-digit",
      minute: "2-digit",
    }),
    estado: estadoDeBase[fila.status] ?? "Pendiente",
  };
}

export default function Pedidos() {
  const [nombreCliente, setNombreCliente] = useState("");
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [telefono, setTelefono] = useState("");
  const [direccion, setDireccion] = useState("");
  const [zona, setZona] = useState("");
  const [estado, setEstado] = useState<EstadoPedido>("Pendiente");
  const [listaPedidos, setListaPedidos] = useState<Pedido[]>([]);
  const [rolUsuario, setRolUsuario] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [pedidoActualizando, setPedidoActualizando] = useState<string | null>(null);
  const [mensajeError, setMensajeError] = useState("");

  const totalPedidos = listaPedidos.length;
  const pedidosEnPreparacion = listaPedidos.filter(
    (pedido) => pedido.estado === "Preparando",
  ).length;
  const pedidosListos = listaPedidos.filter(
    (pedido) => pedido.estado === "Listo",
  ).length;
  const puedeGestionarPedidos =
    rolUsuario === "admin" || rolUsuario === "operations";

  useEffect(() => {
    let activo = true;
    const supabase = createClient();

    const cargarRol = async () => {
      const { data: authData } = await supabase.auth.getUser();
      if (!activo || !authData.user) return;

      const { data: perfil } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", authData.user.id)
        .maybeSingle();

      if (activo) setRolUsuario(perfil?.role ?? null);
    };

    const cargarPedidos = async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("id, order_number, customer_name, customer_phone, delivery_address, zone, status, created_at")
        .order("created_at", { ascending: false });

      if (!activo) return;

      if (error) {
        const detalle =
          process.env.NODE_ENV === "development" ? ` Detalle: ${error.message}` : "";
        setMensajeError(
          `No se pudieron cargar los pedidos. Revisá la conexión e intentá actualizar.${detalle}`,
        );
        setCargando(false);
        return;
      }

      setListaPedidos(((data ?? []) as PedidoDeBase[]).map(convertirPedido));
      setMensajeError("");
      setCargando(false);
    };

    void cargarRol();
    void cargarPedidos();

    const canal = supabase
      .channel("pedidos-en-vivo")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders" },
        () => void cargarPedidos(),
      )
      .subscribe();

    const intervalo = window.setInterval(() => void cargarPedidos(), 15000);
    const alVolverALaPestana = () => {
      if (document.visibilityState === "visible") void cargarPedidos();
    };
    document.addEventListener("visibilitychange", alVolverALaPestana);

    return () => {
      activo = false;
      window.clearInterval(intervalo);
      document.removeEventListener("visibilitychange", alVolverALaPestana);
      void supabase.removeChannel(canal);
    };
  }, []);

  const registrarPedido = async () => {
    if (
      !nombreCliente.trim() ||
      !telefono.trim() ||
      !direccion.trim() ||
      !zona.trim()
    ) {
      alert("Por favor, completá todos los campos.");
      return;
    }

    setGuardando(true);
    setMensajeError("");
    const supabase = createClient();
    const { data, error } = await supabase
      .from("orders")
      .insert({
        customer_name: nombreCliente.trim(),
        customer_phone: telefono.trim(),
        delivery_address: direccion.trim(),
        zone: zona.trim(),
        status: estadoParaBase[estado],
      })
      .select(
        "id, order_number, customer_name, customer_phone, delivery_address, zone, status, created_at",
      )
      .single();

    setGuardando(false);

    if (error || !data) {
      setMensajeError(
        "No se pudo guardar el pedido. Revisá la conexión e intentá de nuevo.",
      );
      return;
    }

    setListaPedidos((pedidosActuales) => [
      convertirPedido(data as PedidoDeBase),
      ...pedidosActuales,
    ]);
    setNombreCliente("");
    setTelefono("");
    setDireccion("");
    setZona("");
    setEstado("Pendiente");
    setMostrarFormulario(false);
    alert("¡Pedido registrado correctamente!");
  };

  const marcarPedidoListo = async (idPedido: string) => {
    setPedidoActualizando(idPedido);
    setMensajeError("");
    const supabase = createClient();
    const { error } = await supabase
      .from("orders")
      .update({ status: "ready" })
      .eq("id", idPedido);

    setPedidoActualizando(null);

    if (error) {
      const detalle =
        process.env.NODE_ENV === "development" ? ` Detalle: ${error.message}` : "";
      setMensajeError(`No se pudo actualizar el pedido. Intentá de nuevo.${detalle}`);
      return;
    }

    setListaPedidos((pedidosActuales) =>
      pedidosActuales.map((pedido) =>
        pedido.id === idPedido ? { ...pedido, estado: "Listo" } : pedido,
      ),
    );
  };

  return (
    <main className="min-h-screen bg-[#101820] p-6 text-white md:p-10">
      <header className="mb-8">
        <p className="text-sm text-[#56D6B0]">GESTIÓN DE DELIVERY</p>
      <div className="mt-2 flex items-center gap-3">
  <Link
    href="/"
    title="Dashboard"
    aria-label="Volver al Dashboard"
    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#263640] text-slate-400 transition-all duration-200 hover:bg-[#30434F] hover:text-[#56D6B0]"
  >
    <span className="text-xl">←</span>
  </Link>

  <h1 className="text-3xl font-bold">Pedidos</h1>
</div>

        <p className="mt-2 text-slate-400">
          Consultá y organizá los pedidos del restaurante.
        </p>
      </header>
      {puedeGestionarPedidos && (
        <button
          type="button"
          onClick={() => setMostrarFormulario(true)}
          className="mb-6 rounded-lg bg-[#56D6B0] px-6 py-3 font-semibold text-[#101820] hover:opacity-90"
        >
          + Ingresar pedido
        </button>
      )}

      {mostrarFormulario && puedeGestionarPedidos && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-formulario-pedido"
            className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-6"
          >
            <div className="mb-6 flex items-center justify-between">
              <h2 id="titulo-formulario-pedido" className="text-xl font-semibold">
                Ingresar pedido
              </h2>
              <button
                type="button"
                onClick={() => setMostrarFormulario(false)}
                aria-label="Cerrar formulario"
                className="rounded-lg px-3 py-1 text-2xl text-slate-300 hover:bg-[#263640] hover:text-white"
              >
                ×
              </button>
            </div>

            <div>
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
                onChange={(e) => setEstado(e.target.value as EstadoPedido)}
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
              disabled={guardando}
              className="mt-6 rounded-lg bg-[#56D6B0] px-6 py-3 font-semibold text-[#101820] hover:opacity-90"
            >
              {guardando ? "Guardando…" : "Registrar pedido"}
            </button>
          </div>
        </div>
      )}



      <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-5">
          <p className="text-sm text-slate-400">Total de pedidos</p>
          <p className="mt-2 text-3xl font-bold">{totalPedidos}</p>
        </div>

        <div className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-5">
          <p className="text-sm text-slate-400">En preparación</p>
          <p className="mt-2 text-3xl font-bold text-amber-300">{pedidosEnPreparacion}</p>
        </div>

        <div className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-5">
          <p className="text-sm text-slate-400">Listos para salir</p>
          <p className="mt-2 text-3xl font-bold text-[#56D6B0]">{pedidosListos}</p>
        </div>
      </section>

      <section className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-6">
        <div className="mb-6">
          <h2 className="text-xl font-semibold">Listado de pedidos</h2>
          <p className="mt-1 text-sm text-slate-400">
            Pedidos compartidos entre los dispositivos del equipo.
          </p>
        </div>

        <div className="space-y-4">
          {mensajeError && (
            <p role="alert" className="rounded-lg border border-red-900 bg-red-950/50 p-4 text-sm text-red-200">
              {mensajeError}
            </p>
          )}
          {cargando && <p className="text-sm text-slate-400">Cargando pedidos…</p>}
          {!cargando && listaPedidos.length === 0 && !mensajeError && (
            <p className="text-sm text-slate-400">Todavía no hay pedidos registrados.</p>
          )}
          {listaPedidos.map((pedido) => (
            <div
              key={pedido.id}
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

              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded-full bg-[#263640] px-3 py-1 text-sm text-[#56D6B0]">
                  {pedido.estado}
                </span>
                {puedeGestionarPedidos &&
                  (pedido.estado === "Pendiente" || pedido.estado === "Preparando") && (
                  <button
                    type="button"
                    onClick={() => marcarPedidoListo(pedido.id)}
                    disabled={pedidoActualizando === pedido.id}
                    className="rounded-lg bg-[#56D6B0] px-4 py-2 text-sm font-semibold text-[#101820] hover:opacity-90"
                  >
                    {pedidoActualizando === pedido.id ? "Actualizando…" : "Marcar listo para salir"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
