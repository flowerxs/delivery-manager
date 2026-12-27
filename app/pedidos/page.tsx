"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import OperationalPagination from "../components/OperationalPagination";
import { subscribeDelysoftReview, delysoftReviewSnapshot, emptyDelysoftReview } from "../../utils/delysoft-review";
import SectionHeader from "../components/SectionHeader";
import ConexionDelysoftDemo from "../components/ConexionDelysoftDemo";
import VerificarDireccionDelysoft from "../components/VerificarDireccionDelysoft";
import GestionarPedido from "../components/GestionarPedido";
import { createClient } from "../../utils/supabase/client";
import { registerManualRefresh } from "../../utils/supabase/manual-refresh";

type EstadoPedido = "Pendiente" | "Preparando" | "Listo" | "Asignado" | "En camino" | "Entregado";

type Pedido = {
  id: string;
  retira: boolean;
  eliminado: boolean;
  verificarDireccion: boolean;
  direccionDudosa: boolean;
  reingresado: boolean;
  revisarCaja: boolean;
  numero: string;
  cliente: string;
  telefono: string;
  direccion: string;
  zona: string;
  zonaId: string | null;
  costoEnvio: number | null;
  hora: string;
  estado: EstadoPedido;
};

type PedidoDeBase = {
  id: string;
  order_number: number;
  delysoft_order_number?: number | null;
  customer_name: string;
  customer_phone: string | null;
  delivery_address: string;
  delivery_latitude: number | null;
  delivery_longitude: number | null;
  zone: string;
  delivery_zone_id: string | null;
  delysoft_address_pending?: boolean;
  delysoft_cashbox_review?: boolean;
  delysoft_order_imports?: { reentered_at: string | null }[];
  delivery_fee: number | string | null;
  status: string;
  created_at: string;
  fulfillment_type?: "delivery" | "pickup";
  deleted_at?: string | null;
};

type SugerenciaDireccion = {
  placeId: string;
  label: string;
  detail: string;
};

type BusquedaDirecciones = {
  sessionId: string;
  searchId: string;
  suggestions: SugerenciaDireccion[];
};

const estadoDeBase: Record<string, EstadoPedido> = {
  pending: "Pendiente",
  preparing: "Preparando",
  ready: "Listo",
  assigned: "Asignado",
  on_route: "En camino",
  delivered: "Entregado",
};

function convertirPedido(fila: PedidoDeBase): Pedido {
  return {
    id: fila.id,
    retira: fila.fulfillment_type === "pickup",
    eliminado: Boolean(fila.deleted_at),
    revisarCaja: fila.delysoft_cashbox_review === true,
    reingresado: fila.delysoft_order_imports?.some(importacion => importacion.reentered_at !== null) ?? false,
    direccionDudosa: fila.delysoft_address_pending === true,
    verificarDireccion: fila.fulfillment_type !== "pickup" && !fila.deleted_at && fila.delysoft_order_number != null && (fila.delivery_latitude == null || fila.delivery_longitude == null || fila.delivery_fee == null),
    numero: String(fila.delysoft_order_number ?? fila.order_number).padStart(3, "0"),
    cliente: fila.customer_name,
    telefono: fila.customer_phone ?? "",
    direccion: fila.delivery_address,
    zona: fila.zone,
    zonaId: fila.delivery_zone_id,
    costoEnvio: fila.delivery_fee === null ? null : Number(fila.delivery_fee),
    hora: new Date(fila.created_at).toLocaleTimeString("es-UY", {
      hour: "2-digit",
      minute: "2-digit",
    }),
    estado: estadoDeBase[fila.status] ?? "Pendiente",
  };
}

function AvisoSesion() {
  return <div role="alert" className="mb-4 rounded-xl border border-[#FF8F7A] bg-[#FFFFFF] p-4 text-[#3A0F3D]">
    <p>Tu sesión terminó. Ingresá con la cuenta del local en otra pestaña y después volvé acá. Lo que escribiste sigue en este formulario.</p>
    <a href="/login" target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-12 items-center rounded-xl bg-[#FF8F7A] px-4 font-semibold">Volver a iniciar sesión ↗</a>
  </div>;
}

export default function Pedidos() {
  const pedidosParaRevisar = useSyncExternalStore(subscribeDelysoftReview, delysoftReviewSnapshot, emptyDelysoftReview);
  const [nombreCliente, setNombreCliente] = useState("");
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [telefono, setTelefono] = useState("");
  const [direccion, setDireccion] = useState("");
  const [apartamento, setApartamento] = useState("");
  const [direccionVerificada, setDireccionVerificada] = useState(false);
  const [coordenadasEntrega, setCoordenadasEntrega] = useState<{ latitude: number; longitude: number } | null>(null);
  const [busquedaDirecciones, setBusquedaDirecciones] = useState<BusquedaDirecciones | null>(null);
  const [sugerenciasDireccion, setSugerenciasDireccion] = useState<SugerenciaDireccion[]>([]);
  const [buscandoDireccion, setBuscandoDireccion] = useState(false);
  const [cotizandoDireccion, setCotizandoDireccion] = useState(false);
  const [mensajeDireccion, setMensajeDireccion] = useState("");
  const [zona, setZona] = useState("");
  const [zonaId, setZonaId] = useState<string | null>(null);
  const [costoEnvio, setCostoEnvio] = useState<number | null>(null);
  const [listaPedidos, setListaPedidos] = useState<Pedido[]>([]);
  const [pagina, setPagina] = useState(0);
  const [mostrarEliminados, setMostrarEliminados] = useState(false);
  const [rolUsuario, setRolUsuario] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [pedidoActualizando, setPedidoActualizando] = useState<string | null>(null);
  const cambiandoEstado = useRef(false);
  const [mensajeError, setMensajeError] = useState("");
  const [requiereSesion, setRequiereSesion] = useState(false);

  async function tokenDeSesion() {
    const { data: { session }, error } = await createClient().auth.getSession();
    if (error || !session?.access_token) {
      setRequiereSesion(true);
      throw new Error("Tu sesión terminó. Volvé a ingresar para continuar con este pedido.");
    }
    return session.access_token;
  }

  const [totales, setTotales] = useState({ activos: 0, revisionCaja: 0, eliminados: 0, preparando: 0, listos: 0 });
  const totalPedidos = totales.activos;
  const pedidosEnPreparacion = totales.preparando;
  const pedidosListos = totales.listos;
  const porPagina = 4;
  const totalPaginas = Math.max(1, Math.ceil((mostrarEliminados ? totales.eliminados : totalPedidos + totales.revisionCaja) / porPagina));
  const paginaActual = Math.min(pagina, totalPaginas - 1);
  const pedidosEnPagina = listaPedidos;
  const puedeGestionarPedidos =
    rolUsuario === "admin" || rolUsuario === "operations";

  useEffect(() => {
    let activo = true;
    const supabase = createClient();

    const cargarRol = async () => {
      const { data: authData } = await supabase.auth.getUser();
      if (!activo) return;
      if (!authData.user) {
        setRolUsuario(null);
        setRequiereSesion(true);
        return;
      }
      setRequiereSesion(false);

      const { data: perfil } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", authData.user.id)
        .maybeSingle();

      if (activo) setRolUsuario(perfil?.role ?? null);
    };

    let revision = 0;
    const cargarPedidos = async () => {
      const actual = ++revision;
      const { data: { session } } = await supabase.auth.getSession();
      if (!activo || actual !== revision) return;
      if (!session?.access_token) {
        setRequiereSesion(true);
        setCargando(false);
        setListaPedidos([]);
        setTotales({ activos: 0, revisionCaja: 0, eliminados: 0, preparando: 0, listos: 0 });
        return false;
      }
      const desde = pagina * porPagina;
      const consulta = supabase.from("orders").select("id,order_number,delysoft_order_number,customer_name,customer_phone,delivery_address,delivery_latitude,delivery_longitude,zone,delivery_zone_id,delivery_fee,status,created_at,fulfillment_type,deleted_at,delysoft_address_pending,delysoft_cashbox_review,delysoft_order_imports(reentered_at)");
      const contar = () => supabase.from("orders").select("id", { count: "exact", head: true }).is("delysoft_hold_at", null);
      const [filas, activos, eliminados, preparando, listos, revisionCaja] = await Promise.all([
        (mostrarEliminados ? consulta.not("deleted_at", "is", null).is("delysoft_hold_at", null) : consulta.or("deleted_at.is.null,delysoft_cashbox_review.eq.true"))
          .order("created_at", { ascending: false }).order("id", { ascending: false })
          .range(desde, desde + porPagina - 1),
        contar().is("deleted_at", null),
        contar().not("deleted_at", "is", null),
        contar().is("deleted_at", null).eq("status", "preparing"),
        contar().is("deleted_at", null).eq("status", "ready").eq("fulfillment_type", "delivery"),
        supabase.from("orders").select("id", { count: "exact", head: true }).eq("delysoft_cashbox_review", true),
      ]);
      if (!activo || actual !== revision) return false;
      const data = filas.data;
      const error = filas.error ?? activos.error ?? eliminados.error ?? preparando.error ?? listos.error ?? revisionCaja.error;
      const cantidad = mostrarEliminados ? eliminados.count : (activos.count ?? 0) + (revisionCaja.count ?? 0);
      if (cantidad !== null && pagina > 0 && desde >= cantidad) {
        setPagina(Math.max(0, Math.ceil(cantidad / porPagina) - 1));
        return false;
      }

      if (error) {
        if (error.code === "42501") {
          setMensajeError("La cuenta actual no tiene permiso para consultar pedidos. Si ingresaste como personal del local, hay que revisar los permisos de Supabase.");
          setCargando(false);
          return false;
        }
        const detalle =
          process.env.NODE_ENV === "development" ? ` Detalle: ${error.message}` : "";
        setMensajeError(
          `No se pudieron cargar los pedidos. Revisá la conexión e intentá actualizar.${detalle}`,
        );
        setCargando(false);
        return false;
      }

      setTotales({ activos: activos.count ?? 0, revisionCaja: revisionCaja.count ?? 0, eliminados: eliminados.count ?? 0, preparando: preparando.count ?? 0, listos: listos.count ?? 0 });
      setListaPedidos(((data ?? []) as PedidoDeBase[]).map(convertirPedido));
      setMensajeError("");
      setCargando(false);
      return true;
    };

    setListaPedidos([]);
    setCargando(true);
    void cargarRol();
    void cargarPedidos();
    let ultimoUsuario: string | null | undefined;
    const { data: cambiosSesion } = supabase.auth.onAuthStateChange((_event, session) => {
      const idUsuario = session?.user.id ?? null;
      if (idUsuario === ultimoUsuario) return;
      ultimoUsuario = idUsuario;
      // Run outside the auth callback so Supabase can release its session lock.
      window.setTimeout(() => { if (activo) { void cargarRol(); void cargarPedidos(); } }, 0);
    });

    const canal = supabase
      .channel("pedidos-en-vivo")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders" },
        () => void cargarPedidos(),
      )
      .subscribe();

    const actualizarManualmente = () => { void cargarRol(); void cargarPedidos(); };
    const unregister = registerManualRefresh(async () => {
      await cargarRol();
      return cargarPedidos();
    });
    window.addEventListener("operaciones:actualizar", actualizarManualmente);

    return () => {
      activo = false;
      unregister();
      cambiosSesion.subscription.unsubscribe();
      window.removeEventListener("operaciones:actualizar", actualizarManualmente);
      void supabase.removeChannel(canal);
    };
  }, [pagina, mostrarEliminados]);

  useEffect(() => {
    if (!mostrarFormulario || direccionVerificada || direccion.trim().length < 3) {
      return;
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setBuscandoDireccion(true);
      setMensajeDireccion("");
      try {
        const accessToken = await tokenDeSesion();
        const response = await fetch("/api/misushi-address", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ action: "resolve", query: direccion.trim() }),
          signal: controller.signal,
        });
        const result = (await response.json()) as BusquedaDirecciones & {
          error?: string; resolved?: boolean; latitude?: number; longitude?: number;
          zone?: { id: string; name: string; fee: number };
        };
        if (!response.ok) throw new Error(result.error || "No se pudo buscar la dirección.");
        if (controller.signal.aborted) return;
        if (result.resolved && result.zone && Number.isFinite(result.latitude) && Number.isFinite(result.longitude)) {
          setCoordenadasEntrega({ latitude: result.latitude!, longitude: result.longitude! });
          setZona(result.zone.name); setZonaId(result.zone.id); setCostoEnvio(result.zone.fee);
          setDireccionVerificada(true); setSugerenciasDireccion([]); setBusquedaDirecciones(null);
          setMensajeDireccion(`Dirección ubicada · Zona ${result.zone.name} · $U ${result.zone.fee}`);
          return;
        }
        setBusquedaDirecciones(result);
        setSugerenciasDireccion(result.suggestions);
        setMensajeDireccion("No se pudo elegir una ubicación con puerta y zona válidas. Revisá las opciones.");
      } catch (error) {
        if (controller.signal.aborted) return;
        setSugerenciasDireccion([]);
        setMensajeDireccion(
          error instanceof Error ? error.message : "No se pudo buscar la dirección.",
        );
      } finally {
        if (!controller.signal.aborted) setBuscandoDireccion(false);
      }
    }, 350);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [direccion, direccionVerificada, mostrarFormulario]);

  const seleccionarDireccion = async (sugerencia: SugerenciaDireccion) => {
    if (!busquedaDirecciones) return;
    setCotizandoDireccion(true);
    setMensajeDireccion("");
    try {
      const accessToken = await tokenDeSesion();
      const response = await fetch("/api/misushi-address", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          action: "quote",
          sessionId: busquedaDirecciones.sessionId,
          searchId: busquedaDirecciones.searchId,
          placeId: sugerencia.placeId,
        }),
      });
      const result = (await response.json()) as {
        address?: string;
        latitude?: number;
        longitude?: number;
        quoteable?: boolean;
        zone?: { id: string; name: string; fee: number } | null;
        error?: string;
      };
      if (!response.ok || !result.address) {
        throw new Error(result.error || "No se pudo verificar esa dirección.");
      }
      if (!Number.isFinite(result.latitude) || !Number.isFinite(result.longitude)) {
        throw new Error("Misushi no devolvió coordenadas precisas para esa dirección.");
      }

      setDireccion(result.address);
      setDireccionVerificada(true);
      setCoordenadasEntrega({
        latitude: result.latitude as number,
        longitude: result.longitude as number,
      });
      setSugerenciasDireccion([]);
      if (result.quoteable && result.zone) {
        setZona(result.zone.name);
        setZonaId(result.zone.id);
        setCostoEnvio(result.zone.fee);
        setMensajeDireccion(`Zona ${result.zone.name} · $U ${result.zone.fee}`);
      } else {
        setZona("");
        setZonaId(null);
        setCostoEnvio(null);
        setMensajeDireccion(
          "Misushi no encontró una zona de envío habilitada para este punto. Elegí otra dirección dentro de la cobertura.",
        );
      }
    } catch (error) {
      setMensajeDireccion(
        error instanceof Error ? error.message : "No se pudo verificar esa dirección.",
      );
    } finally {
      setCotizandoDireccion(false);
    }
  };

  const registrarPedido = async () => {
    try {
      await tokenDeSesion();
    } catch (error) {
      setMensajeDireccion(error instanceof Error ? error.message : "Volvé a iniciar sesión.");
      return;
    }
    if (!puedeGestionarPedidos) {
      setMensajeDireccion("Solo el personal del local puede registrar pedidos.");
      return;
    }
    if (
      !nombreCliente.trim() ||
      !telefono.trim() ||
      !direccion.trim() ||
      !zona.trim()
    ) {
      alert("Por favor, completá todos los campos.");
      return;
    }

    if (!direccionVerificada) {
      setMensajeDireccion("Buscá la dirección y elegí una sugerencia de Misushi.");
      return;
    }

    if (!coordenadasEntrega) {
      setMensajeDireccion("Volvé a seleccionar la dirección para guardar su ubicación exacta.");
      return;
    }

    if (!zona.trim()) {
      setMensajeDireccion("Completá la zona o el barrio antes de registrar el pedido.");
      return;
    }

    if (!zonaId || costoEnvio === null) {
      setMensajeDireccion("Elegí una dirección dentro de una zona de envío habilitada por Misushi para guardar su tarifa.");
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
        delivery_address: apartamento.trim()
          ? `${direccion.trim()} · Apto. ${apartamento.trim()}`
          : direccion.trim(),
        delivery_latitude: coordenadasEntrega.latitude,
        delivery_longitude: coordenadasEntrega.longitude,
        zone: zona.trim(),
        delivery_zone_id: zonaId,
        delivery_fee: costoEnvio,
        status: "preparing",
      })
      .select(
        "id, order_number, customer_name, customer_phone, delivery_address, delivery_latitude, delivery_longitude, zone, delivery_zone_id, delivery_fee, status, created_at",
      )
      .single();

    setGuardando(false);

    if (error || !data) {
      setMensajeError(
        "No se pudo guardar el pedido. Revisá la conexión e intentá de nuevo.",
      );
      return;
    }

    setPagina(0);
    setMostrarEliminados(false);
    window.dispatchEvent(new Event("operaciones:actualizar"));
    setNombreCliente("");
    setTelefono("");
    setDireccion("");
    setApartamento("");
    setDireccionVerificada(false);
    setCoordenadasEntrega(null);
    setBusquedaDirecciones(null);
    setSugerenciasDireccion([]);
    setMensajeDireccion("");
    setZona("");
    setZonaId(null);
    setCostoEnvio(null);
    setMostrarFormulario(false);
    alert("¡Pedido registrado correctamente!");
  };

  const cambiarEstadoCocina = async (idPedido: string, destino: "ready" | "preparing") => {
    if (!puedeGestionarPedidos || cambiandoEstado.current) return;
    cambiandoEstado.current = true;
    setPedidoActualizando(idPedido);
    setMensajeError("");
    try {
      const { data, error } = await createClient()
        .from("orders")
        .update({ status: destino })
        .eq("id", idPedido)
        .is("deleted_at", null)
        .in("status", destino === "preparing" ? ["ready"] : ["pending", "preparing"])
        .select("id")
        .maybeSingle();
      if (error) throw new Error("No se pudo actualizar el pedido. Intentá de nuevo.");
      if (!data) {
        window.dispatchEvent(new Event("operaciones:actualizar"));
        throw new Error("El pedido cambió en otro dispositivo o ya fue asignado. Revisá su estado.");
      }
      setListaPedidos((pedidosActuales) => pedidosActuales.map((pedido) =>
        pedido.id === idPedido ? { ...pedido, estado: destino === "ready" ? "Listo" : "Preparando" } : pedido,
      ));
      window.dispatchEvent(new Event("operaciones:actualizar"));
    } catch (error) {
      setMensajeError(error instanceof Error ? error.message : "No se pudo actualizar el pedido. Intentá de nuevo.");
    } finally {
      cambiandoEstado.current = false;
      setPedidoActualizando(null);
    }
  };

  return (
    <main className="operations-main min-h-screen bg-[#FAF7F1] px-4 py-5 pb-24 text-[#3A0F3D] sm:px-6 sm:pt-8 lg:pb-10 lg:px-10">
      <div className="mx-auto max-w-7xl">
      <SectionHeader eyebrow="Gestión de pedidos" title="Pedidos" description="Consultá y organizá los pedidos del restaurante." />
      {requiereSesion && !mostrarFormulario && <AvisoSesion />}
      {puedeGestionarPedidos && <ConexionDelysoftDemo />}
      {puedeGestionarPedidos && (
        <button
          type="button"
          onClick={() => setMostrarFormulario(true)}
          className="mb-6 rounded-lg bg-[#FF8F7A] px-6 py-3 font-semibold text-[#3A0F3D] hover:opacity-90"
        >
          + Ingresar pedido
        </button>
      )}

      {mostrarFormulario && puedeGestionarPedidos && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-formulario-pedido"
            className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-6"
          >
            <div className="mb-6 flex items-center justify-between">
              <h2 id="titulo-formulario-pedido" className="text-xl font-semibold">
                Ingresar pedido
              </h2>
              <button
                type="button"
                onClick={() => setMostrarFormulario(false)}
                aria-label="Cerrar formulario"
                className="rounded-lg px-3 py-1 text-2xl text-[#5E475B] hover:bg-[#F3EAF3] hover:text-[#3A0F3D]"
              >
                ×
              </button>
            </div>
            <p className="mb-4 text-sm text-[#765E73]">Al registrarlo, el pedido pasa automáticamente a cocina. Cuando esté listo, marcá “Listo para salir”.</p>
            {requiereSesion && <AvisoSesion />}

            <div>
              <label className="mb-2 block text-sm text-[#5E475B]">
                Nombre del cliente
              </label>
              <input
                type="text"
                value={nombreCliente}
                onChange={(e) => setNombreCliente(e.target.value)}
                placeholder="Ej. María Pérez"
                className="w-full rounded-lg border border-[#E8DCE7] bg-[#FAF7F1] px-4 py-3 text-[#3A0F3D] outline-none focus:border-[#FF8F7A]"
              />
            </div>

            <div className="mt-4">
              <label className="mb-2 block text-sm text-[#5E475B]">
                Teléfono del cliente
              </label>
              <input
                type="tel"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="Ej. 099 123 456"
                className="w-full rounded-lg border border-[#E8DCE7] bg-[#FAF7F1] px-4 py-3 text-[#3A0F3D] outline-none focus:border-[#FF8F7A]"
              />
            </div>

            <div className="mt-4">
              <label className="mb-2 block text-sm text-[#5E475B]">
                Dirección de entrega
              </label>
              <input
                type="text"
                value={direccion}
                onChange={(e) => {
                  setDireccion(e.target.value);
                  setDireccionVerificada(false);
                  setCoordenadasEntrega(null);
                  setCostoEnvio(null);
                  setBusquedaDirecciones(null);
                  setSugerenciasDireccion([]);
                  setBuscandoDireccion(false);
                  setZona("");
                  setZonaId(null);
                  setMensajeDireccion("");
                }}
                disabled={cotizandoDireccion}
                autoComplete="off"
                placeholder="Buscá calle, número o lugar"
                className="w-full rounded-lg border border-[#E8DCE7] bg-[#FAF7F1] px-4 py-3 text-[#3A0F3D] outline-none focus:border-[#FF8F7A]"
              />
              {(buscandoDireccion || sugerenciasDireccion.length > 0) && (
                <div className="mt-2 overflow-hidden rounded-lg border border-[#E8DCE7] bg-[#FAF7F1]">
                  <p className="border-b border-[#E8DCE7] px-4 py-2 text-xs text-[#765E73]">
                    {buscandoDireccion ? "Buscando en Google…" : "Resultados de Google"}
                  </p>
                  {sugerenciasDireccion.map((sugerencia) => (
                    <button
                      key={sugerencia.placeId}
                      type="button"
                      disabled={cotizandoDireccion}
                      onClick={() => void seleccionarDireccion(sugerencia)}
                      className="block w-full border-b border-[#E8DCE7] px-4 py-3 text-left last:border-0 hover:bg-[#FFFFFF] disabled:opacity-50"
                    >
                      <span className="block text-sm font-medium text-[#3A0F3D]">{sugerencia.label}</span>
                      <span className="mt-1 block text-xs text-[#765E73]">{sugerencia.detail}</span>
                    </button>
                  ))}
                </div>
              )}
              {cotizandoDireccion && (
                <p className="mt-2 text-sm text-[#765E73]">Verificando dirección y zona…</p>
              )}
              {mensajeDireccion && (
                <p role="status" className="mt-2 text-sm text-[#3A0F3D]">{mensajeDireccion}</p>
              )}
            </div>

            <div className="mt-4">
              <label className="mb-2 block text-sm text-[#5E475B]">
                Apartamento (opcional)
              </label>
              <input
                id="apartamento-pedido"
                aria-label="Apartamento (opcional)"
                type="text"
                value={apartamento}
                onChange={(e) => setApartamento(e.target.value)}
                maxLength={40}
                autoComplete="address-line2"
                placeholder="Ej. 302, 4B o planta baja"
                className="min-h-12 w-full rounded-lg border border-[#E8DCE7] bg-[#FAF7F1] px-4 py-3 text-[#3A0F3D] outline-none focus:border-[#FF8F7A]"
              />
            </div>

            <div className="mt-4">
              <label className="mb-2 block text-sm text-[#5E475B]">
                Zona / Barrio
              </label>
              <input
                type="text"
                value={zona}
                readOnly={Boolean(zonaId)}
                onChange={(e) => setZona(e.target.value)}
                placeholder="Elegí una dirección de una zona habilitada"
                className="w-full rounded-lg border border-[#E8DCE7] bg-[#FAF7F1] px-4 py-3 text-[#3A0F3D] outline-none focus:border-[#FF8F7A] read-only:font-semibold"
              />
              {zonaId && costoEnvio !== null && <p className="mt-2 text-sm font-medium text-[#3A0F3D]">Zona vinculada a Misushi · envío $U {costoEnvio.toLocaleString("es-UY")}</p>}
            </div>

            <button
              type="button"
              onClick={registrarPedido}
              disabled={guardando}
              className="mt-6 rounded-lg bg-[#FF8F7A] px-6 py-3 font-semibold text-[#3A0F3D] hover:opacity-90"
            >
              {guardando ? "Guardando…" : "Registrar pedido"}
            </button>
          </div>
        </div>
      )}



      <section aria-label="Resumen de pedidos" className="shift-summary mb-6 grid grid-cols-3 gap-2 sm:gap-4">
        <div className="min-w-0 rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-2.5 sm:p-5">
          <p className="text-sm leading-tight text-[#765E73] sm:text-sm">Total de pedidos</p>
          <p className="mt-2 text-2xl font-bold sm:text-3xl">{totalPedidos}</p>
        </div>

        <div className="min-w-0 rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-2.5 sm:p-5">
          <p className="text-sm leading-tight text-[#765E73] sm:text-sm">En preparación</p>
          <p className="mt-2 text-2xl font-bold text-amber-300 sm:text-3xl">{pedidosEnPreparacion}</p>
        </div>

        <div className="min-w-0 rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-2.5 sm:p-5">
          <p className="text-sm leading-tight text-[#765E73] sm:text-sm">Listos para salir</p>
          <p className="mt-2 text-2xl font-bold text-[#3A0F3D] sm:text-3xl">{pedidosListos}</p>
        </div>
      </section>

      <section className="orders-panel rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-3 sm:p-6">
        <div className="mb-4 sm:mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold sm:text-xl">{mostrarEliminados ? "Pedidos eliminados" : "Listado de pedidos"}</h2>{puedeGestionarPedidos && <button type="button" onClick={() => { setPagina(0); setMostrarEliminados(!mostrarEliminados); }} className="min-h-12 rounded-xl border border-[#D6C6D8] px-3 text-sm font-semibold">{mostrarEliminados ? "Ver pedidos activos" : `Eliminados (${totales.eliminados})`}</button>}</div>
          <p className="mt-1 text-sm text-[#765E73] sm:text-sm">
            Pedidos compartidos entre los dispositivos del equipo.
          </p>
        </div>

        <OperationalPagination label="Páginas de pedidos" page={paginaActual} total={totalPaginas} onChange={setPagina} />
        <div className="orders-list grid grid-cols-1 gap-4 md:grid-cols-2 sm:flex sm:flex-col sm:gap-4">
          {mensajeError && (
            <p role="alert" className="col-span-full rounded-lg border border-red-900 bg-red-950/50 p-3 text-xs text-red-200 sm:p-4 sm:text-sm">
              {mensajeError}
            </p>
          )}
          {cargando && <p className="col-span-full text-xs text-[#765E73] sm:text-sm">Cargando pedidos…</p>}
          {!cargando && listaPedidos.length === 0 && !mensajeError && (
            <p className="col-span-full text-xs text-[#765E73] sm:text-sm">{mostrarEliminados ? "No hay pedidos eliminados." : "Todavía no hay pedidos registrados."}</p>
          )}
          {pedidosEnPagina.map((pedido) => (
            <div
              key={pedido.id}
              className="order-row flex min-w-0 flex-col items-start justify-between gap-2 rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] p-2.5 sm:flex-row sm:items-center sm:gap-4 sm:rounded-none sm:border-0 sm:border-b sm:bg-transparent sm:px-0 sm:pb-4 sm:last:border-0"
            >
              <div>
                <p className="text-xs font-semibold sm:text-base">Pedido #{pedido.numero}</p>
                {pedido.revisarCaja && <p className="text-sm font-semibold" role="status">Para revisar · Caja de Delysoft sin confirmar</p>}
                {pedido.reingresado && <p className="text-xs font-semibold text-[#765E73]">Reingresó de espera en Delysoft</p>}
                {pedidosParaRevisar.includes(Number(pedido.numero)) && <p role="status" className="mt-1 text-sm font-semibold">Cambió después de asignarlo. Revisá la comanda en Delysoft.</p>}
                <p className="mt-1 break-words text-sm leading-tight text-[#765E73] sm:text-sm">
                  {pedido.cliente} · {pedido.zona}
                </p>
                <p className="mt-1 text-sm font-medium leading-tight text-[#3A0F3D] sm:text-sm">
                  {pedido.retira ? "Retira en el local · Sin envío" : `Envío: ${pedido.costoEnvio === null ? "sin cotización" : `$U ${pedido.costoEnvio.toLocaleString("es-UY")}`}`}
                </p>
                <p className="order-row-time mt-1 text-sm text-[#8A7788] sm:text-xs">
                  Ingresado a las {pedido.hora}
                </p>
              </div>

              <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:gap-3">
                {puedeGestionarPedidos && !pedido.eliminado && pedido.verificarDireccion && !["Asignado", "En camino", "Entregado"].includes(pedido.estado) && <VerificarDireccionDelysoft id={pedido.id} address={pedido.direccion} number={pedido.numero} dudosa={pedido.direccionDudosa} />}
                <span className="rounded-full bg-[#F3EAF3] px-2 py-1 text-sm text-[#3A0F3D] sm:px-3 sm:text-sm">
                  {pedido.eliminado ? "Eliminado" : pedido.estado === "Listo" && pedido.retira ? "Listo para retirar" : pedido.estado}
                </span>
                {puedeGestionarPedidos && !pedido.eliminado &&
                  (pedido.estado === "Pendiente" || pedido.estado === "Preparando") && (
                  <button
                    type="button"
                    onClick={() => void cambiarEstadoCocina(pedido.id, "ready")}
                    disabled={pedidoActualizando !== null}
                    className="min-h-12 rounded-lg bg-[#FF8F7A] px-2 py-1.5 text-sm font-semibold leading-tight text-[#3A0F3D] hover:opacity-90 sm:px-4 sm:py-2 sm:text-sm"
                  >
                    {pedidoActualizando === pedido.id ? "Actualizando…" : pedido.retira ? "Marcar listo para retirar" : "Marcar listo para salir"}
                  </button>
                )}
                {puedeGestionarPedidos && !pedido.eliminado && pedido.estado === "Listo" && (
                  <button
                    type="button"
                    onClick={() => void cambiarEstadoCocina(pedido.id, "preparing")}
                    disabled={pedidoActualizando !== null}
                    aria-label={`Volver a cocina el pedido ${pedido.numero}`}
                    className="min-h-12 rounded-xl border border-[#D6C6D8] px-3 text-sm font-semibold text-[#3A0F3D] disabled:opacity-50"
                  >
                    {pedidoActualizando === pedido.id ? "Actualizando…" : "↶ Volver a cocina"}
                  </button>
                )}
                {puedeGestionarPedidos && !pedido.revisarCaja && <GestionarPedido id={pedido.id} numero={pedido.numero} retira={pedido.retira} eliminado={pedido.eliminado} bloqueado={["Asignado", "En camino", "Entregado"].includes(pedido.estado)} />}
              </div>
            </div>
          ))}
        </div>
      </section>
      </div>
    </main>
  );
}
