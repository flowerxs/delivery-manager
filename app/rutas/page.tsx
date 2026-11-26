"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import MapaCadetes, { type UbicacionCadete } from "../components/MapaCadetes";
import { createClient } from "../../utils/supabase/client";

type PedidoRuta = {
  id: string;
  order_number: number;
  customer_name: string;
  customer_phone: string | null;
  delivery_address: string;
  zone: string;
  status: string;
};

type PedidoEnRuta = { stop_number: number; orders: PedidoRuta | null };
type Ruta = {
  id: string;
  courier_id: string;
  status: string;
  created_at: string;
  route_orders: PedidoEnRuta[];
};
type Cadete = { id: string; full_name: string | null };
type UltimaPosicion = { route_id: string; updated_at: string } | null;
type PosicionEnviada = { latitude: number; longitude: number; sentAt: number };

const pedidoRutaSelect = "id, order_number, customer_name, customer_phone, delivery_address, zone, status";
const rutaSelect = `id, courier_id, status, created_at, route_orders(stop_number, orders(${pedidoRutaSelect}))`;

function errorTexto(error: { message: string } | null, fallback: string) {
  return error && process.env.NODE_ENV === "development"
    ? `${fallback} Detalle: ${error.message}`
    : fallback;
}

function estadoLegible(estado: string) {
  const nombres: Record<string, string> = {
    assigned: "Asignada",
    on_route: "En camino",
    completed: "Completada",
    ready: "Lista",
    delivered: "Entregada",
  };
  return nombres[estado] ?? estado;
}

function distanciaMetros(a: PosicionEnviada, latitude: number, longitude: number) {
  const radioTierra = 6371000;
  const rad = (grados: number) => grados * Math.PI / 180;
  const dLat = rad(latitude - a.latitude);
  const dLon = rad(longitude - a.longitude);
  const lat1 = rad(a.latitude);
  const lat2 = rad(latitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * radioTierra * Math.asin(Math.sqrt(h));
}

export default function Rutas() {
  const [usuarioId, setUsuarioId] = useState<string | null>(null);
  const [rol, setRol] = useState<string | null>(null);
  const [pedidosListos, setPedidosListos] = useState<PedidoRuta[]>([]);
  const [cadetes, setCadetes] = useState<Cadete[]>([]);
  const [rutas, setRutas] = useState<Ruta[]>([]);
  const [ubicaciones, setUbicaciones] = useState<UbicacionCadete[]>([]);
  const [ultimaPosicion, setUltimaPosicion] = useState<UltimaPosicion>(null);
  const [seleccionados, setSeleccionados] = useState<string[]>([]);
  const [cadeteElegido, setCadeteElegido] = useState("");
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [gpsActivo, setGpsActivo] = useState(false);
  const [gpsIniciando, setGpsIniciando] = useState(false);
  const [gpsDisponible, setGpsDisponible] = useState(true);
  const [gpsMensaje, setGpsMensaje] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [rutaGpsId, setRutaGpsId] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const ultimaPosicionEnviadaRef = useRef<PosicionEnviada | null>(null);
  const usuarioIdRef = useRef<string | null>(null);

  const esOperaciones = rol === "admin" || rol === "operations";
  const esCadete = rol === "courier";

  const cargarDatos = useCallback(async () => {
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) {
      setMensaje("No se encontró una sesión activa. Volvé a ingresar.");
      setCargando(false);
      return;
    }
    setUsuarioId(auth.user.id);
    usuarioIdRef.current = auth.user.id;

    const { data: perfil, error: errorPerfil } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", auth.user.id)
      .maybeSingle();
    if (errorPerfil) {
      setMensaje(errorTexto(errorPerfil, "No se pudo identificar tu tipo de usuario."));
      setCargando(false);
      return;
    }

    const rolActual = perfil?.role ?? null;
    setRol(rolActual);

    if (rolActual === "admin" || rolActual === "operations") {
      const [pedidos, perfiles, rutasActivas, posiciones] = await Promise.all([
        supabase.from("orders").select(pedidoRutaSelect).eq("status", "ready").order("created_at", { ascending: true }),
        supabase.from("profiles").select("id, full_name").eq("role", "courier").order("full_name"),
        supabase.from("delivery_routes").select(rutaSelect).in("status", ["assigned", "on_route"]).order("created_at", { ascending: false }),
        supabase.from("courier_locations").select("courier_id, route_id, latitude, longitude, accuracy_meters, updated_at"),
      ]);
      const error = pedidos.error ?? perfiles.error ?? rutasActivas.error;
      if (error) setMensaje(errorTexto(error, "No se pudieron cargar las rutas."));
      else {
        setPedidosListos((pedidos.data ?? []) as PedidoRuta[]);
        setCadetes((perfiles.data ?? []) as Cadete[]);
        setRutas((rutasActivas.data ?? []) as unknown as Ruta[]);
        setMensaje("");
      }
      if (posiciones.error) {
        setGpsDisponible(false);
        setUbicaciones([]);
        setGpsMensaje("Todavía falta preparar la tabla de ubicaciones en Supabase.");
      } else {
        setGpsDisponible(true);
        setUbicaciones((posiciones.data ?? []) as UbicacionCadete[]);
        setGpsMensaje("");
      }
    } else if (rolActual === "courier") {
      const [rutasCadete, posicionCadete] = await Promise.all([
        supabase.from("delivery_routes").select(rutaSelect).eq("courier_id", auth.user.id).in("status", ["assigned", "on_route"]).order("created_at", { ascending: false }),
        supabase.from("courier_locations").select("route_id, updated_at").eq("courier_id", auth.user.id).maybeSingle(),
      ]);
      if (rutasCadete.error) setMensaje(errorTexto(rutasCadete.error, "No se pudieron cargar tus repartos."));
      else {
        setRutas((rutasCadete.data ?? []) as unknown as Ruta[]);
        setMensaje("");
      }
      if (posicionCadete.error) {
        setGpsDisponible(false);
        setGpsMensaje("Todavía falta preparar la tabla de ubicaciones en Supabase.");
      } else {
        setGpsDisponible(true);
        setUltimaPosicion((posicionCadete.data ?? null) as UltimaPosicion);
      }
    } else {
      setMensaje("Tu cuenta no tiene permisos para gestionar repartos.");
    }
    setCargando(false);
  }, []);

  useEffect(() => {
    void cargarDatos();
    const timer = window.setInterval(() => void cargarDatos(), 10000);
    const refrescarAlVolver = () => {
      if (document.visibilityState === "visible") void cargarDatos();
    };
    document.addEventListener("visibilitychange", refrescarAlVolver);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refrescarAlVolver);
    };
  }, [cargarDatos]);

  useEffect(() => () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    const idCadete = usuarioIdRef.current;
    if (idCadete) {
      void createClient().from("courier_locations").delete().eq("courier_id", idCadete);
    }
  }, []);

  const alternarPedido = (id: string) => {
    setSeleccionados((actuales) => actuales.includes(id)
      ? actuales.filter((pedidoId) => pedidoId !== id)
      : [...actuales, id]);
  };

  const asignarRuta = async () => {
    if (!cadeteElegido || seleccionados.length === 0) {
      setMensaje("Elegí un cadete y al menos un pedido listo.");
      return;
    }
    setOcupado(true);
    setMensaje("");
    const { error } = await createClient().rpc("assign_delivery_route", {
      p_courier_id: cadeteElegido,
      p_order_ids: seleccionados,
    });
    setOcupado(false);
    if (error) {
      setMensaje(errorTexto(error, "No se pudo asignar la vuelta."));
      return;
    }
    setSeleccionados([]);
    setCadeteElegido("");
    setMensaje("Vuelta asignada. El cadete ya puede verla desde su celular.");
    await cargarDatos();
  };

  const iniciarCompartirUbicacion = (ruta: Ruta) => {
    if (!gpsDisponible) {
      setGpsMensaje("Todavía falta preparar la tabla de ubicaciones en Supabase.");
      return;
    }
    if (!usuarioId) {
      setGpsMensaje("No se pudo identificar tu sesión. Volvé a ingresar.");
      return;
    }
    if (!window.isSecureContext) {
      setGpsMensaje("Para usar el GPS en el celular, abrí la app desde una dirección segura que empiece con https://.");
      return;
    }
    if (!navigator.geolocation) {
      setGpsMensaje("Este teléfono o navegador no permite compartir la ubicación.");
      return;
    }

    setGpsIniciando(true);
    setGpsMensaje("El teléfono te va a pedir permiso para compartir la ubicación durante esta vuelta.");
    setRutaGpsId(ruta.id);
    ultimaPosicionEnviadaRef.current = null;

    if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
    const supabase = createClient();
    const idCadete = usuarioId;
    const routeId = ruta.id;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const latitude = position.coords.latitude;
        const longitude = position.coords.longitude;
        const now = Date.now();
        const ultima = ultimaPosicionEnviadaRef.current;
        const seMovio = ultima ? distanciaMetros(ultima, latitude, longitude) >= 25 : true;
        if (ultima && now - ultima.sentAt < 30000 && !seMovio) return;

        ultimaPosicionEnviadaRef.current = { latitude, longitude, sentAt: now };
        void (async () => {
          const { error } = await supabase.from("courier_locations").upsert({
            courier_id: idCadete,
            route_id: routeId,
            latitude,
            longitude,
            accuracy_meters: position.coords.accuracy,
            heading_degrees: position.coords.heading,
            speed_meters_per_second: position.coords.speed,
            updated_at: new Date().toISOString(),
          }, { onConflict: "courier_id" });
          if (error) {
            if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
            setGpsActivo(false);
            setGpsIniciando(false);
            setGpsMensaje(errorTexto(error, "No se pudo enviar la ubicación al local."));
            return;
          }
          setGpsActivo(true);
          setGpsIniciando(false);
          setGpsMensaje("GPS activo: el local puede ver tu ubicación durante esta vuelta.");
          setUltimaPosicion({ route_id: routeId, updated_at: new Date().toISOString() });
        })();
      },
      (error) => {
        if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
        setGpsActivo(false);
        setGpsIniciando(false);
        setGpsMensaje(error.code === error.PERMISSION_DENIED
          ? "No se dio permiso de ubicación. Permitilo en el teléfono para que el local pueda ver el recorrido."
          : "El teléfono no pudo obtener la ubicación. Revisá que el GPS esté encendido e intentá de nuevo.");
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
    );
  };

  const detenerCompartirUbicacion = async (routeId?: string) => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setGpsActivo(false);
    setGpsIniciando(false);
    setRutaGpsId(null);
    ultimaPosicionEnviadaRef.current = null;

    if (!usuarioId) return;
    const supabase = createClient();
    let consulta = supabase.from("courier_locations").delete().eq("courier_id", usuarioId);
    if (routeId) consulta = consulta.eq("route_id", routeId);
    const { error } = await consulta;
    if (error) setGpsMensaje(errorTexto(error, "Se detuvo el GPS, pero no se pudo borrar el último punto guardado."));
    else {
      setUltimaPosicion(null);
      setGpsMensaje("Dejaste de compartir tu ubicación con el local.");
    }
  };

  const cambiarEstadoRuta = async (ruta: Ruta, estado: "on_route" | "completed") => {
    setOcupado(true);
    if (estado === "completed" && esCadete) await detenerCompartirUbicacion(ruta.id);
    const { error } = await createClient().from("delivery_routes").update({ status: estado }).eq("id", ruta.id);
    setOcupado(false);
    if (error) {
      setMensaje(errorTexto(error, "No se pudo actualizar la vuelta."));
      return;
    }
    await cargarDatos();
  };

  const marcarEntregado = async (pedido: PedidoRuta) => {
    setOcupado(true);
    const { error } = await createClient().from("orders").update({ status: "delivered" }).eq("id", pedido.id);
    setOcupado(false);
    if (error) {
      setMensaje(errorTexto(error, "No se pudo marcar el pedido como entregado."));
      return;
    }
    await cargarDatos();
  };

  const nombreCadete = (id: string) => cadetes.find((cadete) => cadete.id === id)?.full_name ?? "Cadete";
  const nombresCadetes = Object.fromEntries(cadetes.map((cadete) => [cadete.id, cadete.full_name || "Cadete"]));
  const textoEstadoPedido = (estado: string) => estado === "delivered" ? "Entregado" : "Pendiente de entrega";

  return (
    <main className="min-h-screen bg-[#101820] p-4 text-white sm:p-6 md:p-10">
      <header className="mb-8">
        <Link href="/" className="mb-6 inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-[#1D2A35] hover:text-[#56D6B0]">
          <span>←</span> Volver al inicio
        </Link>
        <p className="text-sm font-medium text-[#00B8FF]">GESTIÓN DE REPARTOS</p>
        <h1 className="mt-2 text-3xl font-bold">Rutas</h1>
        <p className="mt-2 text-slate-400">Asigná las vueltas y consultá el estado de cada entrega.</p>
      </header>

      {mensaje && <div role="status" className="mb-5 rounded-lg border border-[#2b3b46] bg-[#1D2A35] p-4 text-sm text-slate-200">{mensaje}</div>}
      {cargando ? <p className="text-slate-400">Cargando repartos…</p> : (
        <div className="space-y-8">
          {esOperaciones && (
            <>
              <section className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-4 sm:p-6">
                <h2 className="text-xl font-semibold">Ubicación de los cadetes</h2>
                <p className="mt-1 text-sm text-slate-400">Se muestra la posición reciente de los cadetes que iniciaron una vuelta y activaron el GPS.</p>
                {!gpsDisponible && <p className="mt-3 rounded-lg bg-amber-950/50 p-3 text-sm text-amber-200">{gpsMensaje}</p>}
                {gpsDisponible && ubicaciones.length === 0 && <p className="mt-3 text-sm text-slate-400">Todavía no hay cadetes compartiendo su ubicación.</p>}
                <div className="mt-4 overflow-hidden rounded-xl"><MapaCadetes ubicaciones={ubicaciones} nombres={nombresCadetes} /></div>
                <p className="mt-3 text-xs text-slate-500">El mapa se actualiza automáticamente. Si un teléfono deja de enviar su posición durante más de dos minutos, su punto deja de mostrarse.</p>
              </section>

              <section className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-4 sm:p-6">
                <h2 className="text-xl font-semibold">Asignar una vuelta</h2>
                <p className="mt-1 text-sm text-slate-400">Seleccioná los pedidos listos y el cadete que los llevará.</p>
                <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_280px]">
                  <div className="space-y-3">
                    {pedidosListos.length === 0 ? <p className="rounded-lg bg-[#101820] p-4 text-sm text-slate-400">No hay pedidos listos para asignar.</p> : pedidosListos.map((pedido) => (
                      <label key={pedido.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-[#2b3b46] bg-[#101820] p-4 hover:border-[#56D6B0]">
                        <input type="checkbox" className="mt-1 h-4 w-4 accent-[#56D6B0]" checked={seleccionados.includes(pedido.id)} onChange={() => alternarPedido(pedido.id)} />
                        <span className="min-w-0"><span className="block font-semibold">Pedido #{String(pedido.order_number).padStart(3, "0")} · {pedido.customer_name}</span><span className="mt-1 block text-sm text-slate-400">{pedido.zone} · {pedido.delivery_address}</span></span>
                      </label>
                    ))}
                  </div>
                  <div className="space-y-3">
                    <label htmlFor="cadete" className="block text-sm font-medium">Cadete</label>
                    <select id="cadete" value={cadeteElegido} onChange={(event) => setCadeteElegido(event.target.value)} className="w-full rounded-lg border border-[#40515c] bg-[#101820] p-3 text-white">
                      <option value="">Elegí un cadete</option>
                      {cadetes.map((cadete) => <option key={cadete.id} value={cadete.id}>{cadete.full_name || "Cadete"}</option>)}
                    </select>
                    <button type="button" disabled={ocupado || !cadetes.length || !pedidosListos.length} onClick={() => void asignarRuta()} className="w-full rounded-lg bg-[#56D6B0] px-4 py-3 font-semibold text-[#101820] disabled:cursor-not-allowed disabled:opacity-50">{ocupado ? "Asignando…" : `Asignar ${seleccionados.length ? `(${seleccionados.length})` : "vuelta"}`}</button>
                    {cadetes.length === 0 && <p className="text-xs text-amber-300">No aparecen cadetes. Revisá que sus perfiles tengan el rol “courier”.</p>}
                  </div>
                </div>
              </section>
            </>
          )}

          <section>
            <h2 className="mb-4 text-xl font-semibold">{esCadete ? "Mis vueltas" : "Vueltas activas"}</h2>
            {rutas.length === 0 ? <div className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-5 text-slate-400">{esCadete ? "Todavía no tenés vueltas asignadas." : "Todavía no hay vueltas asignadas."}</div> : (
              <div className="grid gap-5 xl:grid-cols-2">
                {rutas.map((ruta) => {
                  const pedidosRuta = [...(ruta.route_orders ?? [])].sort((a, b) => a.stop_number - b.stop_number).map((item) => item.orders).filter((pedido): pedido is PedidoRuta => Boolean(pedido));
                  const todosEntregados = pedidosRuta.length > 0 && pedidosRuta.every((pedido) => pedido.status === "delivered");
                  const compartiendoEstaRuta = gpsActivo && rutaGpsId === ruta.id;
                  return (
                    <article key={ruta.id} className="rounded-xl border border-[#2b3b46] bg-[#1D2A35] p-4 sm:p-6">
                      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg font-semibold">{esOperaciones ? `Cadete: ${nombreCadete(ruta.courier_id)}` : "Tu vuelta"}</h3><span className="rounded-full bg-[#101820] px-3 py-1 text-sm text-[#56D6B0]">{estadoLegible(ruta.status)}</span></div>
                      <ol className="mt-4 space-y-3">
                        {pedidosRuta.map((pedido, index) => <li key={pedido.id} className="rounded-lg bg-[#101820] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{index + 1}. Pedido #{String(pedido.order_number).padStart(3, "0")}</strong><span className="text-xs text-slate-400">{textoEstadoPedido(pedido.status)}</span></div><p className="mt-2 text-sm text-slate-300">{pedido.customer_name} · {pedido.zone}</p><p className="mt-1 text-sm text-slate-400">{pedido.delivery_address}</p>{pedido.customer_phone && <a className="mt-2 inline-block text-sm text-[#56D6B0] underline" href={`tel:${pedido.customer_phone}`}>{pedido.customer_phone}</a>}{esCadete && ruta.status === "on_route" && pedido.status !== "delivered" && <button type="button" disabled={ocupado} onClick={() => void marcarEntregado(pedido)} className="mt-3 block w-full rounded-lg border border-[#56D6B0] px-4 py-3 font-medium text-[#56D6B0] disabled:opacity-50">Marcar entregado</button>}</li>)}
                      </ol>
                      {esCadete && ruta.status === "assigned" && <button type="button" disabled={ocupado} onClick={() => void cambiarEstadoRuta(ruta, "on_route")} className="mt-4 w-full rounded-lg bg-[#56D6B0] px-4 py-3 font-semibold text-[#101820] disabled:opacity-50">{ocupado ? "Actualizando…" : "Iniciar vuelta"}</button>}
                      {esCadete && ruta.status === "on_route" && (
                        <div className="mt-4 rounded-lg border border-[#2b3b46] bg-[#101820] p-4">
                          <p className="text-sm text-slate-300">El teléfono de la empresa compartirá su ubicación con el local mientras dure esta vuelta.</p>
                          {gpsMensaje && <p role="status" className="mt-3 text-sm text-slate-300">{gpsMensaje}</p>}
                          {ultimaPosicion && ultimaPosicion.route_id === ruta.id && !compartiendoEstaRuta && <p className="mt-2 text-xs text-slate-500">Último punto enviado: {new Date(ultimaPosicion.updated_at).toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit" })}.</p>}
                          {!compartiendoEstaRuta ? (
                            <button type="button" disabled={gpsIniciando || !gpsDisponible} onClick={() => iniciarCompartirUbicacion(ruta)} className="mt-3 w-full rounded-lg bg-[#56D6B0] px-4 py-3 font-semibold text-[#101820] disabled:opacity-50">{gpsIniciando ? "Esperando permiso del teléfono…" : "Compartir ubicación con el local"}</button>
                          ) : (
                            <button type="button" disabled={gpsIniciando} onClick={() => void detenerCompartirUbicacion(ruta.id)} className="mt-3 w-full rounded-lg border border-amber-300 px-4 py-3 font-medium text-amber-200 disabled:opacity-50">Dejar de compartir ubicación</button>
                          )}
                        </div>
                      )}
                      {esCadete && ruta.status === "on_route" && todosEntregados && <button type="button" disabled={ocupado} onClick={() => void cambiarEstadoRuta(ruta, "completed")} className="mt-4 w-full rounded-lg bg-[#56D6B0] px-4 py-3 font-semibold text-[#101820] disabled:opacity-50">Finalizar vuelta</button>}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
      <p className="mt-8 text-xs text-slate-500">Las rutas y ubicaciones se actualizan automáticamente.</p>
    </main>
  );
}
