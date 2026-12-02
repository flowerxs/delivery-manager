"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SectionHeader from "../components/SectionHeader";
import VueltaCadete from "../components/VueltaCadete";
import AsignacionManual from "../components/AsignacionManual";
import MapaCadetes, { type UbicacionCadete } from "../components/MapaCadetes";
import MapaInteractivo, { type PuntoMapa } from "../components/MapaInteractivo";
import { createClient } from "../../utils/supabase/client";
import { useOperationalUpdates } from "../../utils/supabase/live-updates";

type PedidoRuta = {
  id: string;
  order_number: number;
  customer_name: string;
  customer_phone: string | null;
  delivery_address: string;
  delivery_latitude: number | null;
  delivery_longitude: number | null;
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
type TurnoActivo = { id: string; courier_id: string; shift_code: string; is_available: boolean };
type UltimaPosicion = { route_id: string; updated_at: string } | null;
type PosicionEnviada = { latitude: number; longitude: number; sentAt: number };
type PedidoConCoordenadas = PedidoRuta & {
  delivery_latitude: number;
  delivery_longitude: number;
};
type PedidoRecomendado = {
  order: PedidoConCoordenadas;
  recommendedCourierId: string | null;
  recommendedCourierName: string | null;
  additionalSeconds: number;
  additionalMeters: number;
};
type PropuestaCadete = {
  courierId: string;
  courierName: string;
  stops: PedidoConCoordenadas[];
  distanceMeters: number;
  durationSeconds: number;
  polyline: Array<{ latitude: number; longitude: number }>;
};
type PropuestaVuelta = {
  routes: PropuestaCadete[];
  unassigned?: PedidoConCoordenadas[];
  recommendations: PedidoRecomendado[];
  unreadyWithoutCoordinates: number;
};

const MISUSHI_MVD_COORDENADAS = { lat: -34.914198, lng: -56.1589803 };
const TURNOS_CADETE = [
  { value: "11:30-15:30", label: "11:30 a 15:30" },
  { value: "15:00-23:00", label: "15:00 a 23:00" },
  { value: "19:30-00:00", label: "19:30 a 00:00" },
];
const pedidoRutaSelect = "id, order_number, customer_name, customer_phone, delivery_address, delivery_latitude, delivery_longitude, zone, status";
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
  const [pedidosPendientes, setPedidosPendientes] = useState<PedidoRuta[]>([]);
  const [cadetes, setCadetes] = useState<Cadete[]>([]);
  const [turnosActivos, setTurnosActivos] = useState<TurnoActivo[]>([]);
  const [turnosElegidos, setTurnosElegidos] = useState<Record<string, string>>({});
  const [rutas, setRutas] = useState<Ruta[]>([]);
  const [ubicaciones, setUbicaciones] = useState<UbicacionCadete[]>([]);
  const [ultimaPosicion, setUltimaPosicion] = useState<UltimaPosicion>(null);
  const [propuestaVuelta, setPropuestaVuelta] = useState<PropuestaVuelta | null>(null);
  const [optimizando, setOptimizando] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [gpsActivo, setGpsActivo] = useState(false);
  const [gpsIniciando, setGpsIniciando] = useState(false);
  const [gpsDisponible, setGpsDisponible] = useState(true);
  const [gpsMensaje, setGpsMensaje] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [rutaGpsId, setRutaGpsId] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const gpsGeneracionRef = useRef(0);
  const envioGpsRef = useRef(false);
  const ultimaPosicionEnviadaRef = useRef<PosicionEnviada | null>(null);
  const usuarioIdRef = useRef<string | null>(null);
  const solicitudOptimizacionRef = useRef(0);

  const esOperaciones = rol === "admin" || rol === "operations";
  const esCadete = rol === "courier";
  const cadetesDisponibles = useMemo(
    () => cadetes.filter((cadete) => turnosActivos.some((s) => s.courier_id === cadete.id && s.is_available) && !rutas.some((ruta) => ruta.courier_id === cadete.id)),
    [cadetes, rutas, turnosActivos],
  );
  const firmaCadetes = cadetesDisponibles.map((cadete) => cadete.id).join(",");
  const hayVueltasPendientesDeAsignar = Boolean(
    propuestaVuelta?.routes.some((route) => route.stops.length > 0),
  );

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
      const [pedidos, pendientes, perfiles, rutasActivas, posiciones, turnos] = await Promise.all([
        supabase.from("orders").select(pedidoRutaSelect).eq("status", "ready").order("created_at", { ascending: true }),
        supabase.from("orders").select(pedidoRutaSelect).eq("status", "preparing").order("created_at", { ascending: true }),
        supabase.from("profiles").select("id, full_name").eq("role", "courier").order("full_name"),
        supabase.from("delivery_routes").select(rutaSelect).in("status", ["assigned", "on_route"]).order("created_at", { ascending: false }),
        supabase.from("courier_locations").select("courier_id, route_id, latitude, longitude, accuracy_meters, updated_at"),
        supabase.from("courier_shifts").select("id, courier_id, shift_code, is_available").is("ended_at", null),
      ]);
      const error = pedidos.error ?? pendientes.error ?? perfiles.error ?? rutasActivas.error ?? turnos.error;
      if (error) setMensaje(errorTexto(error, "No se pudieron cargar las rutas."));
      else {
        setPedidosListos((pedidos.data ?? []) as PedidoRuta[]);
        const idsListos = new Set((pedidos.data ?? []).map((p) => p.id));
        setPropuestaVuelta((actual) => actual?.routes.some((r) => r.stops.some((p) => !idsListos.has(p.id))) ? null : actual);
        setPedidosPendientes((pendientes.data ?? []) as PedidoRuta[]);
        setCadetes((perfiles.data ?? []) as Cadete[]);
        setRutas((rutasActivas.data ?? []) as unknown as Ruta[]);
        setTurnosActivos((turnos.data ?? []) as TurnoActivo[]);
        setMensaje("");
      }
      if (posiciones.error) {
        setGpsDisponible(false);
        setUbicaciones([]);
        setGpsMensaje(errorTexto(posiciones.error, "No se pudo actualizar la ubicación de los cadetes. Revisá la conexión y los permisos de ubicación en Supabase."));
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
        setGpsMensaje(errorTexto(posicionCadete.error, "No se pudo consultar el último envío de ubicación. Revisá la conexión y los permisos de ubicación en Supabase."));
      } else {
        setGpsDisponible(true);
        setUltimaPosicion((posicionCadete.data ?? null) as UltimaPosicion);
      }
    } else {
      setMensaje("Tu cuenta no tiene permisos para gestionar repartos.");
    }
    setCargando(false);
  }, []);

  useOperationalUpdates(cargarDatos, ["orders", "delivery_routes", "route_orders", "courier_shifts", "profiles", "courier_locations", "operating_shift_closures"]);

  useEffect(() => () => {
    gpsGeneracionRef.current += 1;
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    const idCadete = usuarioIdRef.current;
    if (idCadete) {
      void createClient().from("courier_locations").delete().eq("courier_id", idCadete);
    }
  }, []);

  useEffect(() => {
    if (!esCadete || cargando || !rutaGpsId || rutas.some((r) => r.id === rutaGpsId && r.status === "on_route")) return;
    const timer = window.setTimeout(() => {
      gpsGeneracionRef.current += 1;
      if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
      envioGpsRef.current = false;
      setGpsActivo(false);
      setGpsIniciando(false);
      setRutaGpsId(null);
      setUltimaPosicion(null);
      setGpsMensaje("La vuelta o el turno se cerró. Se detuvo el envío de ubicación.");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [esCadete, cargando, rutaGpsId, rutas]);

  const optimizarVuelta = useCallback(async () => {
    const solicitudId = ++solicitudOptimizacionRef.current;
    if (cadetesDisponibles.length < 3) {
      setOptimizando(false);
      setPropuestaVuelta(null);
      setMensaje("Se necesitan al menos 3 cadetes sin vueltas activas para calcular una distribución nueva.");
      return;
    }
    setOptimizando(true);
    setMensaje("");
    try {
      const { data: { session } } = await createClient().auth.getSession();
      const response = await fetch("/api/rutas/optimizar", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          courierIds: firmaCadetes.split(",").slice(0, 3),
        }),
      });
      const result = (await response.json()) as PropuestaVuelta & { error?: string };
      if (!response.ok) throw new Error(result.error || "No se pudo optimizar la vuelta.");
      if (solicitudId !== solicitudOptimizacionRef.current) return;
      setPropuestaVuelta(result);
      if ((result.unassigned?.length ?? 0) > 0) {
        setMensaje(`${result.unassigned?.length} pedidos quedaron en espera para la próxima vuelta porque no entraron en las rutas actuales.`);
      } else if (!pedidosListos.length) {
        setMensaje("No hay pedidos listos para armar vueltas. Ingresalos y marcá su estado como Listo.");
      } else setMensaje("");
    } catch (error) {
      if (solicitudId !== solicitudOptimizacionRef.current) return;
      setPropuestaVuelta(null);
      setMensaje(error instanceof Error ? error.message : "No se pudo optimizar la vuelta.");
    } finally {
      if (solicitudId === solicitudOptimizacionRef.current) setOptimizando(false);
    }
  }, [cadetesDisponibles.length, firmaCadetes, pedidosListos.length]);

  const idsIncluidosEnPropuesta = new Set([
    ...(propuestaVuelta?.routes.flatMap((route) => route.stops.map((pedido) => pedido.id)) ?? []),
    ...(propuestaVuelta?.unassigned?.map((pedido) => pedido.id) ?? []),
  ]);
  const pedidosNuevosDesdePropuesta = propuestaVuelta
    ? pedidosListos.filter((pedido) => !idsIncluidosEnPropuesta.has(pedido.id))
    : [];

  const asignarRuta = async (vuelta: { courierId: string; stops: PedidoRuta[] }, shiftCode?: string) => {
    if (!vuelta.stops.length) {
      setMensaje("Esta propuesta no tiene pedidos listos para asignar.");
      return;
    }
    const supabase = createClient();
    const { data: turnoActivo, error: errorTurno } = await supabase
      .from("courier_shifts")
      .select("id")
      .eq("courier_id", vuelta.courierId)
      .is("ended_at", null)
      .maybeSingle();
    if (errorTurno) {
      setMensaje(errorTexto(errorTurno, "No se pudo revisar el turno del cadete."));
      return;
    }
    let turnoId = turnoActivo?.id;
    if (!turnoActivo) {
      const { data: nuevoTurno, error: errorInicioTurno } = await supabase.rpc("begin_courier_shift", {
        p_courier_id: vuelta.courierId,
        p_shift_code: shiftCode ?? turnosElegidos[vuelta.courierId] ?? TURNOS_CADETE[0].value,
      });
      if (errorInicioTurno || !nuevoTurno) {
        setMensaje(errorTexto(errorInicioTurno, `No se pudo iniciar el turno de ${nombreCadete(vuelta.courierId)}. Revisá la sección Cadetes.`));
        return;
      }
      turnoId = nuevoTurno as string;
    }
    setOcupado(true);
    setMensaje("");
    const { error } = await supabase.rpc("assign_delivery_route", {
      p_courier_id: vuelta.courierId,
      p_order_ids: vuelta.stops.map((pedido) => pedido.id),
    });
    setOcupado(false);
    if (error) {
      setMensaje(errorTexto(error, turnoId && !turnoActivo
        ? `El turno de ${nombreCadete(vuelta.courierId)} se inició, pero no se pudo asignar la vuelta. Volvé a tocar Asignar para reintentar.`
        : "No se pudo asignar la vuelta."));
      return;
    }
    const rutasRestantes = propuestaVuelta?.routes.filter(
      (route) => route.courierId !== vuelta.courierId && route.stops.length > 0,
    ) ?? [];
    setPropuestaVuelta(
      propuestaVuelta && rutasRestantes.length > 0
        ? { ...propuestaVuelta, routes: rutasRestantes }
        : null,
    );
    setMensaje(`Vuelta asignada a ${nombreCadete(vuelta.courierId)}. Las demás propuestas siguen disponibles.`);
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
    const generacion = ++gpsGeneracionRef.current;
    envioGpsRef.current = false;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        if (generacion !== gpsGeneracionRef.current || envioGpsRef.current) return;
        const latitude = position.coords.latitude;
        const longitude = position.coords.longitude;
        const now = Date.now();
        const ultima = ultimaPosicionEnviadaRef.current;
        const seMovio = ultima ? distanciaMetros(ultima, latitude, longitude) >= 5 : true;
        if (ultima && now - ultima.sentAt < 5000) return;
        if (ultima && now - ultima.sentAt < 30000 && !seMovio) return;

        envioGpsRef.current = true;
        void (async () => {
          try {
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
            if (generacion !== gpsGeneracionRef.current) return;
            setGpsActivo(false);
            setGpsIniciando(false);
            setGpsMensaje(errorTexto(error, "No se pudo enviar la ubicación al local. Se reintentará con la próxima lectura del GPS."));
            return;
          }
          if (generacion !== gpsGeneracionRef.current) return;
          ultimaPosicionEnviadaRef.current = { latitude, longitude, sentAt: now };
          setGpsActivo(true);
          setGpsIniciando(false);
          setGpsMensaje("GPS activo: el local puede ver tu ubicación durante esta vuelta.");
          setUltimaPosicion({ route_id: routeId, updated_at: new Date().toISOString() });
          } catch {
            if (generacion === gpsGeneracionRef.current) {
              setGpsActivo(false);
              setGpsIniciando(false);
              setGpsMensaje("Se perdió la conexión. Se reintentará con la próxima lectura del GPS.");
            }
          } finally {
            if (generacion === gpsGeneracionRef.current) envioGpsRef.current = false;
          }
        })();
      },
      (error) => {
        if (generacion !== gpsGeneracionRef.current) return;
        if (error.code === error.PERMISSION_DENIED) {
          if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
          watchIdRef.current = null;
        }
        setGpsActivo(false);
        setGpsIniciando(false);
        setGpsMensaje(error.code === error.PERMISSION_DENIED
          ? "No se dio permiso de ubicación. Permitilo en el teléfono para que el local pueda ver el recorrido."
          : "Esperando una nueva señal GPS. Mantené la app visible y revisá que la ubicación precisa esté activada.");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  };

  const detenerCompartirUbicacion = async (routeId?: string) => {
    gpsGeneracionRef.current += 1;
    envioGpsRef.current = false;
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
  const puntosDeVuelta = (vuelta: PropuestaCadete): PuntoMapa[] => [
    {
      id: "misushi-mvd",
      lat: MISUSHI_MVD_COORDENADAS.lat,
      lng: MISUSHI_MVD_COORDENADAS.lng,
      titulo: "Salida y regreso · Misushi MVD",
      color: "#3A0F3D",
    },
    ...vuelta.stops.filter((pedido) => pedido.status !== "delivered").map((pedido, index) => ({
      id: pedido.id,
      lat: pedido.delivery_latitude,
      lng: pedido.delivery_longitude,
      titulo: `${index + 1}. Pedido #${String(pedido.order_number).padStart(3, "0")}`,
      numeroPedido: pedido.order_number,
      detalle: `${pedido.customer_name} · ${pedido.zone}`,
    })),
  ];

  if (esCadete) return (
    <VueltaCadete rutas={rutas} ocupado={ocupado} mensaje={mensaje}
      onIniciar={(ruta) => cambiarEstadoRuta(ruta, "on_route")}
      onFinalizar={(ruta) => cambiarEstadoRuta(ruta, "completed")}
      onEntregar={marcarEntregado}
      gps={(ruta) => <div className="mt-4 rounded-2xl border border-[#E8DCE7] p-4 text-sm">
        <p role="status">{gpsActivo && rutaGpsId === ruta.id ? "Ubicación compartida con el local" : "Compartí tu ubicación con el local durante la vuelta."}</p>
        {gpsMensaje && <p className="mt-2" role="status">{gpsMensaje}</p>}
        {ultimaPosicion?.route_id === ruta.id && <p className="mt-2">Último envío confirmado: {new Date(ultimaPosicion.updated_at).toLocaleTimeString("es-UY")}.</p>}
        <p className="mt-2">El seguimiento requiere mantener esta app visible. Al abrir otra app o bloquear el celular, el navegador puede pausar el GPS.</p>
        <button type="button" disabled={gpsIniciando || !gpsDisponible} className="mt-3 min-h-14 w-full rounded-xl border border-[#B794F4] px-4 py-3 font-semibold disabled:opacity-50"
          onClick={() => gpsActivo && rutaGpsId === ruta.id ? void detenerCompartirUbicacion(ruta.id) : iniciarCompartirUbicacion(ruta)}>
          {gpsIniciando ? "Esperando permiso…" : gpsActivo && rutaGpsId === ruta.id ? "Dejar de compartir ubicación" : "Compartir ubicación"}
        </button>
      </div>}
    />
  );

  return (
    <main className="min-h-screen bg-[#FAF7F1] px-4 py-5 pb-24 text-[#3A0F3D] sm:px-6 sm:pt-8 lg:pb-10 lg:px-10">
      <div className="mx-auto max-w-7xl">
      <SectionHeader eyebrow="Gestión de repartos" title="Rutas" description="Asigná las vueltas y consultá el estado de cada entrega." backLabel="Inicio" />

      {mensaje && <div role="status" className="mb-5 rounded-lg border border-[#E8DCE7] bg-[#FFFFFF] p-4 text-sm text-[#3A0F3D]">{mensaje}</div>}
      {cargando ? <p className="text-[#765E73]">Cargando repartos…</p> : (
        <div className="space-y-8">
          {esOperaciones && (
            <>
              <section className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-4 sm:p-6">
                <h2 className="text-xl font-semibold">Ubicación de los cadetes</h2>
                <p className="mt-1 text-sm text-[#765E73]">Se muestra la posición reciente de los cadetes que iniciaron una vuelta y activaron el GPS.</p>
                {!gpsDisponible && <p className="mt-3 rounded-lg bg-amber-950/50 p-3 text-sm text-amber-200">{gpsMensaje}</p>}
                {gpsDisponible && ubicaciones.length === 0 && <p className="mt-3 text-sm text-[#765E73]">Todavía no hay cadetes compartiendo su ubicación.</p>}
                <div className="mt-4 max-w-5xl overflow-hidden rounded-xl"><MapaCadetes ubicaciones={ubicaciones} nombres={nombresCadetes} /></div>
                <p className="mt-3 text-xs text-[#8A7788]">El mapa se actualiza automáticamente. Si un teléfono deja de enviar su posición durante más de dos minutos, su punto deja de mostrarse.</p>
              </section>

              <section className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-4 sm:p-6">
                <h2 className="text-xl font-semibold">Vuelta optimizada recomendada</h2>
                <p className="mt-2 rounded-xl bg-[#B794F4]/20 p-4 text-base font-medium">La app recomienda los recorridos. El personal decide qué vuelta asignar y puede armar una manual con un aviso si cambia la selección.</p>
                <p className="mt-1 text-sm text-[#765E73]">La app optimiza los pedidos que cargues y marques como listos entre 3 cadetes reales disponibles. También recomienda pedidos pendientes o en preparación que podrían sumarse con menos desvío. Los pedidos que no entren quedan en espera para la siguiente vuelta.</p>
                <div className="mt-4 rounded-lg border border-[#E8DCE7] bg-[#FAF7F1] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">Pedidos listos para incluir</h3>
                    <span className="rounded-full bg-[#FF8F7A]/30 px-3 py-1 text-sm font-semibold">{pedidosListos.length} listos</span>
                  </div>
                  {pedidosListos.length === 0 ? (
                    <p className="mt-2 text-sm text-[#765E73]">Cuando un pedido pase a Listo va a aparecer acá automáticamente.</p>
                  ) : (
                    <ul className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 sm:grid-cols-2">
                      {pedidosListos.map((pedido) => (
                        <li key={pedido.id} className="min-w-0 rounded-xl bg-[#FFFFFF] p-2 text-sm leading-tight sm:p-3 sm:text-sm">
                          <strong className="block">Pedido #{String(pedido.order_number).padStart(3, "0")} · {pedido.customer_name}</strong>
                          <p className="mt-1 break-words text-[#765E73]">{pedido.zone} · {pedido.delivery_address}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                  {pedidosNuevosDesdePropuesta.length > 0 && (
                    <p role="status" className="mt-3 rounded-md border border-[#FF8F7A] p-3 text-sm text-[#3A0F3D]">
                      {pedidosNuevosDesdePropuesta.length} {pedidosNuevosDesdePropuesta.length === 1 ? "pedido nuevo está" : "pedidos nuevos están"} listo{pedidosNuevosDesdePropuesta.length === 1 ? "" : "s"} desde la última propuesta. Queda{pedidosNuevosDesdePropuesta.length === 1 ? "" : "n"} sin incluir hasta que el personal elija “Recalcular propuestas”.
                    </p>
                  )}
                </div>
                <div className="mt-5">
                  <div className="flex flex-wrap items-center gap-3">
                    <button type="button" disabled={optimizando || cadetesDisponibles.length < 3} onClick={() => void optimizarVuelta()} className="rounded-lg border border-[#FF8F7A] px-5 py-3 font-semibold text-[#3A0F3D] disabled:cursor-not-allowed disabled:opacity-50">
                      {optimizando ? "Calculando vueltas…" : cadetesDisponibles.length < 3 ? "Se necesitan 3 cadetes libres" : propuestaVuelta ? "Recalcular propuestas" : "Calcular propuestas"}
                    </button>
                    <span className="text-sm text-[#765E73]">{cadetesDisponibles.length} cadetes sin vuelta activa · se usan 3</span>
                  </div>
                  {cadetesDisponibles.length < 3 && <p className="mt-3 text-sm text-[#765E73]">Hay menos de 3 cadetes reales libres. Cuando terminen las vueltas activas, vas a poder armar una distribución nueva.</p>}
                  {!pedidosListos.length && <p className="mt-3 text-sm text-[#765E73]">No hay pedidos listos para repartir. Ingresá tus pedidos y marcá como Listo los que ya puedan salir.</p>}

                  {propuestaVuelta && (
                    <div className="mt-5 space-y-6">
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 sm:gap-4">
                      {propuestaVuelta.routes.filter((route) => route.stops.length > 0).map((route, routeIndex) => (
                        <details key={route.courierId} className="group min-w-0 rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] p-2 sm:rounded-2xl sm:p-5">
                          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold leading-tight sm:text-base">Vuelta {routeIndex + 1} · {route.courierName}</h3>
                              <p className="mt-1 text-xs leading-tight text-[#765E73] sm:text-sm">{route.stops.length} pedidos · {(route.distanceMeters / 1000).toFixed(1)} km · {Math.round(route.durationSeconds / 60)} min</p>
                            </div>
                            <span className="grid h-9 w-9 place-items-center rounded-full bg-[#B794F4]/20 text-xl text-[#3A0F3D] group-open:rotate-180" aria-hidden="true">⌄</span>
                          </summary>
                          <div className="mt-4 border-t border-[#E8DCE7] pt-4">
                            {!turnosActivos.some((turno) => turno.courier_id === route.courierId) && (
                              <label className="mb-3 block max-w-sm">
                                <span className="mb-1 block text-sm font-medium">Elegí el turno de {route.courierName}</span>
                                <select
                                  value={turnosElegidos[route.courierId] ?? TURNOS_CADETE[0].value}
                                  onChange={(event) => setTurnosElegidos((actuales) => ({ ...actuales, [route.courierId]: event.target.value }))}
                                  className="min-h-12 w-full rounded-lg border border-[#E8DCE7] bg-white px-1 text-xs text-[#3A0F3D] sm:min-h-12 sm:px-3 sm:text-sm"
                                >
                                  {TURNOS_CADETE.map((turno) => <option key={turno.value} value={turno.value}>{turno.label}</option>)}
                                </select>
                                <span className="mt-1 block text-xs text-[#765E73]">Al asignar, se inicia este turno y se suma el costo de envío.</span>
                              </label>
                            )}
                            <button type="button" disabled={ocupado} onClick={() => void asignarRuta(route)} className="min-h-12 w-full rounded-lg bg-[#FF8F7A] px-1 py-2 text-sm font-semibold leading-tight text-[#3A0F3D] disabled:opacity-50 sm:w-auto sm:px-4 sm:py-3 sm:text-sm">
                              {ocupado ? "Asignando…" : turnosActivos.some((turno) => turno.courier_id === route.courierId) ? `Asignar a ${route.courierName}` : `Iniciar turno y asignar a ${route.courierName}`}
                            </button>
                          <div className="mt-4 overflow-hidden rounded-xl">
                            <MapaInteractivo
                              key={`${route.courierId}-${route.stops.map((pedido) => pedido.id).join("-")}`}
                              puntos={puntosDeVuelta(route)}
                              ruta={route.polyline}
                              altura="h-[150px] sm:h-[240px]"
                              ajustarAPuntos
                              etiqueta={`Vuelta de ${route.courierName} desde y hasta Misushi MVD`}
                            />
                          </div>
                          <ol className="mt-4 space-y-2">
                            {route.stops.map((pedido, index) => (
                              <li key={pedido.id} className="rounded-lg bg-[#FFFFFF] p-2 text-sm leading-tight sm:p-4 sm:text-sm">
                                <strong className="block">{index + 1}. Pedido #{String(pedido.order_number).padStart(3, "0")} · {pedido.customer_name}</strong>
                                <p className="mt-1 break-words text-[#765E73]">{pedido.zone} · {pedido.delivery_address}</p>
                              </li>
                            ))}
                          </ol>
                          </div>
                        </details>
                      ))}
                      </div>
                      {propuestaVuelta.routes.every((route) => route.stops.length === 0) && <p className="rounded-lg bg-[#FAF7F1] p-4 text-sm text-[#765E73]">No hay pedidos listos para distribuir entre las vueltas.</p>}

                      {(propuestaVuelta.unassigned?.length ?? 0) > 0 && (
                        <div>
                          <h3 className="font-semibold">Pedidos en espera para la próxima vuelta</h3>
                          <p className="mt-1 text-sm text-[#765E73]">Estos pedidos no se asignan ahora; siguen listos para considerarlos en la siguiente propuesta.</p>
                          <ul className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-2">
                            {(propuestaVuelta.unassigned ?? []).map((pedido) => (
                              <li key={pedido.id} className="min-w-0 rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] p-2 text-sm leading-tight sm:rounded-2xl sm:p-4 sm:text-sm">
                                <strong className="block">Pedido #{String(pedido.order_number).padStart(3, "0")} · {pedido.customer_name}</strong>
                                <p className="mt-1 break-words text-[#765E73]">{pedido.zone} · {pedido.delivery_address}</p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div>
                        <h3 className="font-semibold">Pedidos de cocina que conviene sumar</h3>
                        <p className="mt-1 text-sm text-[#765E73]">Incluye pedidos pendientes y en preparación. La app estima el desvío adicional; quedan fuera de la vuelta hasta que estén listos.</p>
                        {propuestaVuelta.recommendations.length > 0 ? (
                          <ol className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-2">
                            {propuestaVuelta.recommendations.map(({ order, recommendedCourierId, recommendedCourierName, additionalSeconds, additionalMeters }) => (
                              <li key={order.id} className="min-w-0 rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] p-2 text-sm leading-tight sm:rounded-2xl sm:p-4 sm:text-sm">
                                <strong className="block">Pedido #{String(order.order_number).padStart(3, "0")} · {order.customer_name}</strong>
                                <p className="mt-1 break-words text-[#765E73]">{order.zone} · {order.delivery_address}</p>
                                <p className="mt-2 text-xs text-[#3A0F3D] sm:text-xs">Sumarlo a {recommendedCourierName ?? (recommendedCourierId ? nombreCadete(recommendedCourierId) : "la distribución")}: +{Math.round(additionalSeconds / 60)} min · +{(additionalMeters / 1000).toFixed(1)} km</p>
                              </li>
                            ))}
                          </ol>
                        ) : <p className="mt-3 text-sm text-[#765E73]">No hay pedidos pendientes o en preparación para recomendar.</p>}
                        {propuestaVuelta.unreadyWithoutCoordinates > 0 && <p className="mt-3 text-xs text-amber-300">{propuestaVuelta.unreadyWithoutCoordinates} pedidos no tienen ubicación exacta y no se pudieron comparar. Volvé a seleccionar sus direcciones.</p>}
                      </div>
                      <p className="text-xs text-[#8A7788]">Recorridos por OpenRouteService (HeiGIT) · Datos del mapa © OpenStreetMap contributors.</p>
                    </div>
                  )}
                </div>
              </section>
            </>
          )}

          <section>
            {esOperaciones && <div className="mb-6"><AsignacionManual pedidos={pedidosListos} cadetes={cadetesDisponibles} propuestas={propuestaVuelta?.routes ?? []} ocupado={ocupado} onAsignar={async (courierId, ids, shiftCode) => {
              await asignarRuta({ courierId, stops: ids.flatMap((id) => { const p = pedidosListos.find((pedido) => pedido.id === id); return p ? [p] : []; }) }, shiftCode);
            }} /></div>}
            <h2 className="mb-4 text-xl font-semibold">{esCadete ? "Mis vueltas" : "Vueltas activas"}</h2>
            {rutas.length === 0 ? <div className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-5 text-[#765E73]">{esCadete ? "Todavía no tenés vueltas asignadas." : "Todavía no hay vueltas asignadas."}</div> : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 sm:gap-5 xl:grid-cols-2">
                {rutas.map((ruta) => {
                  const pedidosRuta = [...(ruta.route_orders ?? [])].sort((a, b) => a.stop_number - b.stop_number).map((item) => item.orders).filter((pedido): pedido is PedidoRuta => Boolean(pedido));
                  const todosEntregados = pedidosRuta.length > 0 && pedidosRuta.every((pedido) => pedido.status === "delivered");
                  const compartiendoEstaRuta = gpsActivo && rutaGpsId === ruta.id;
                  return (
                    <article key={ruta.id} className="min-w-0 rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-2 sm:rounded-2xl sm:p-6">
                      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg font-semibold">{esOperaciones ? `Cadete: ${nombreCadete(ruta.courier_id)}` : "Tu vuelta"}</h3><span className="rounded-full bg-[#FAF7F1] px-3 py-1 text-sm text-[#3A0F3D]">{estadoLegible(ruta.status)}</span></div>
                      <ol className="mt-4 space-y-3">
                        {pedidosRuta.map((pedido, index) => <li key={pedido.id} className="rounded-lg bg-[#FAF7F1] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{index + 1}. Pedido #{String(pedido.order_number).padStart(3, "0")}</strong><span className="text-xs text-[#765E73]">{textoEstadoPedido(pedido.status)}</span></div><p className="mt-2 text-sm text-[#5E475B]">{pedido.customer_name} · {pedido.zone}</p><p className="mt-1 text-sm text-[#765E73]">{pedido.delivery_address}</p>{pedido.customer_phone && <a className="mt-2 inline-block text-sm text-[#3A0F3D] underline" href={`tel:${pedido.customer_phone}`}>{pedido.customer_phone}</a>}{esCadete && ruta.status === "on_route" && pedido.status !== "delivered" && <button type="button" disabled={ocupado} onClick={() => void marcarEntregado(pedido)} className="mt-3 block w-full rounded-lg border border-[#FF8F7A] px-4 py-3 font-medium text-[#3A0F3D] disabled:opacity-50">Marcar entregado</button>}</li>)}
                      </ol>
                      {esCadete && ruta.status === "assigned" && <button type="button" disabled={ocupado} onClick={() => void cambiarEstadoRuta(ruta, "on_route")} className="mt-4 w-full rounded-lg bg-[#FF8F7A] px-4 py-3 font-semibold text-[#3A0F3D] disabled:opacity-50">{ocupado ? "Actualizando…" : "Iniciar vuelta"}</button>}
                      {esCadete && ruta.status === "on_route" && (
                        <div className="mt-4 rounded-lg border border-[#E8DCE7] bg-[#FAF7F1] p-4">
                          <p className="text-sm text-[#5E475B]">El teléfono de la empresa compartirá su ubicación con el local mientras dure esta vuelta.</p>
                          {gpsMensaje && <p role="status" className="mt-3 text-sm text-[#5E475B]">{gpsMensaje}</p>}
                          {ultimaPosicion && ultimaPosicion.route_id === ruta.id && !compartiendoEstaRuta && <p className="mt-2 text-xs text-[#8A7788]">Último punto enviado: {new Date(ultimaPosicion.updated_at).toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit" })}.</p>}
                          {!compartiendoEstaRuta ? (
                            <button type="button" disabled={gpsIniciando || !gpsDisponible} onClick={() => iniciarCompartirUbicacion(ruta)} className="mt-3 w-full rounded-lg bg-[#FF8F7A] px-4 py-3 font-semibold text-[#3A0F3D] disabled:opacity-50">{gpsIniciando ? "Esperando permiso del teléfono…" : "Compartir ubicación con el local"}</button>
                          ) : (
                            <button type="button" disabled={gpsIniciando} onClick={() => void detenerCompartirUbicacion(ruta.id)} className="mt-3 w-full rounded-lg border border-amber-300 px-4 py-3 font-medium text-amber-200 disabled:opacity-50">Dejar de compartir ubicación</button>
                          )}
                        </div>
                      )}
                      {esCadete && ruta.status === "on_route" && todosEntregados && <button type="button" disabled={ocupado} onClick={() => void cambiarEstadoRuta(ruta, "completed")} className="mt-4 w-full rounded-lg bg-[#FF8F7A] px-4 py-3 font-semibold text-[#3A0F3D] disabled:opacity-50">Finalizar vuelta</button>}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
      <p className="mt-8 text-xs text-[#8A7788]">Las rutas y ubicaciones se actualizan automáticamente.</p>
      </div>
    </main>
  );
}
