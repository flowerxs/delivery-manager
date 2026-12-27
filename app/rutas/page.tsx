"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AsignarConPago from "../components/AsignarConPago";
import { inferredPayments, paymentPayload, type PaymentMethod } from "../../utils/order-payments";
import VueltaCadete from "../components/VueltaCadete";
import CerrarVuelta from "../components/CerrarVuelta";
import DespachoMapa from "../components/DespachoMapa";
import MapaCadetes, { type UbicacionCadete } from "../components/MapaCadetes";
import MapaInteractivo, { type PuntoMapa } from "../components/MapaInteractivo";
import { createClient } from "../../utils/supabase/client";
import { useOperationalUpdates } from "../../utils/supabase/live-updates";
import { couriersForDispatch } from "../../utils/dispatch-couriers";
import { withDelysoftNumbers } from "../../utils/order-numbers";
import { MAX_TRIP_ORDERS } from "../../utils/trip-groups";
import { retainCurrentTrips, type ActiveTripContext } from "../../utils/current-trip-groups";

function borrarPunto(sesion: { id: string; ruta: string; cadete: string }) {
  return createClient().from("courier_locations").delete()
    .eq("courier_id", sesion.cadete).eq("route_id", sesion.ruta).eq("tracking_session", sesion.id)
    .then(({ error }) => ({ error }));
}

type PedidoRuta = {
  id: string;
  order_number: number;
  customer_name: string;
  customer_phone: string | null;
  delivery_notes?: string | null;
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
  color?: string;
  label?: string;
  feasible?: boolean;
  courierId: string | null;
  courierName: string;
  stops: PedidoConCoordenadas[];
  distanceMeters: number;
  durationSeconds: number;
  polyline: Array<{ latitude: number; longitude: number }>;
  existingOrderIds?: string[];
};
type PropuestaVuelta = {
  stale?: boolean;
  routes: PropuestaCadete[];
  unassigned?: PedidoRuta[];
  readyWithoutCoordinates?: number;
  recommendations: PedidoRecomendado[];
  unreadyWithoutCoordinates: number;
  planningOnly?: boolean;
};

const MISUSHI_MVD_COORDENADAS = { lat: -34.914198, lng: -56.1589803 };
const pedidoRutaSelect = "*";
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
  const mapaDespachoRef = useRef<HTMLDivElement>(null);
  const [enfoque, setEnfoque] = useState<{ id: string; version: number } | null>(null);
  const pedidoEnfocado = [...pedidosListos, ...pedidosPendientes].find((pedido) => pedido.id === enfoque?.id) ?? null;
  function verRecomendadoEnMapa(pedido: PedidoRuta) {
    setEnfoque((actual) => ({ id: pedido.id, version: (actual?.version ?? 0) + 1 }));
    mapaDespachoRef.current?.focus({ preventScroll: true });
    mapaDespachoRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }
  const [cadetes, setCadetes] = useState<Cadete[]>([]);
  const [turnosActivos, setTurnosActivos] = useState<TurnoActivo[]>([]);
  const [asignacionPago, setAsignacionPago] = useState<{courierId: string | null; stops: PedidoRuta[]} | null>(null);
  const [rutas, setRutas] = useState<Ruta[]>([]);
  const [ubicaciones, setUbicaciones] = useState<UbicacionCadete[]>([]);
  const [ultimaPosicion, setUltimaPosicion] = useState<UltimaPosicion>(null);
  const [propuestaVuelta, setPropuestaVuelta] = useState<PropuestaVuelta | null>(null);
  const [optimizando, setOptimizando] = useState(false);
  const [errorOptimizacion, setErrorOptimizacion] = useState("");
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
  const seguimiento = useRef<{ id: string; ruta: string; cadete: string } | null>(null);
  const solicitudOptimizacionRef = useRef(0);
  const primerCalculoRef = useRef(false);
  const asignandoRutaRef = useRef(false);
  const calculandoPlanRef = useRef(false);
  const firmaPlanDatosRef = useRef("");
  const contextoPlanRef = useRef<{ ready: PedidoRuta[]; active: ActiveTripContext[] }>({ ready: [], active: [] });

  const esOperaciones = rol === "admin" || rol === "operations";
  const esCadete = rol === "courier";
  const cadetesDisponibles = useMemo(
    () => cadetes.filter((cadete) => turnosActivos.some((s) => s.courier_id === cadete.id && s.is_available) && !rutas.some((ruta) => ruta.courier_id === cadete.id)),
    [cadetes, rutas, turnosActivos],
  );
  const cadetesDespacho = useMemo(() => couriersForDispatch(cadetes, turnosActivos.filter((s) => s.is_available).map((s) => s.courier_id), rutas), [cadetes, turnosActivos, rutas]);
  const firmaCadetes = cadetesDespacho.filter((c) => (c.vuelta?.cantidad ?? 0) < MAX_TRIP_ORDERS).map((cadete) => cadete.id).join(",");

  const cargarDatos = useCallback(async () => {
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) {
      setMensaje("No se encontró una sesión activa. Volvé a ingresar.");
      setCargando(false);
      return false;
    }
    setUsuarioId(auth.user.id);


    const { data: perfil, error: errorPerfil } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", auth.user.id)
      .maybeSingle();
    if (errorPerfil) {
      setMensaje(errorTexto(errorPerfil, "No se pudo identificar tu tipo de usuario."));
      setCargando(false);
      return false;
    }

    const rolActual = perfil?.role ?? null;
    setRol(rolActual);
    let correcto = true;

    if (rolActual === "admin" || rolActual === "operations") {
      const [pedidos, pendientes, perfiles, rutasActivas, posiciones, turnos] = await Promise.all([
        supabase.from("orders").select(pedidoRutaSelect).eq("status", "ready").eq("fulfillment_type", "delivery").is("deleted_at", null).order("created_at", { ascending: true }),
        supabase.from("orders").select(pedidoRutaSelect).in("status", ["pending", "preparing"]).eq("fulfillment_type", "delivery").is("deleted_at", null).order("created_at", { ascending: true }),
        supabase.from("profiles").select("id, full_name").eq("role", "courier").order("full_name"),
        supabase.from("delivery_routes").select(rutaSelect).in("status", ["assigned", "on_route"]).order("created_at", { ascending: false }),
        supabase.from("courier_locations").select("courier_id, route_id, latitude, longitude, accuracy_meters, updated_at"),
        supabase.from("courier_shifts").select("id, courier_id, shift_code, is_available").is("ended_at", null),
      ]);
      const error = pedidos.error ?? pendientes.error ?? perfiles.error ?? rutasActivas.error ?? turnos.error;
      if (error || posiciones.error) correcto = false;
      if (error) setMensaje(errorTexto(error, "No se pudieron cargar las rutas."));
      else {
        const listos = withDelysoftNumbers((pedidos.data ?? []) as PedidoRuta[]);
        const activas = (rutasActivas.data ?? []) as unknown as Ruta[];
        const active = activas.filter((route) => route.status === "assigned").map((route) => ({ courierId: route.courier_id, orderIds: route.route_orders.flatMap((stop) => stop.orders ? [stop.orders.id] : []) }));
        contextoPlanRef.current = { ready: listos, active };
        const firma = JSON.stringify([pedidos.data, pendientes.data, perfiles.data, rutasActivas.data, turnos.data]);
        if (firmaPlanDatosRef.current && firmaPlanDatosRef.current !== firma) {
          setPropuestaVuelta((actual) => actual ? { ...actual, routes: retainCurrentTrips(actual.routes, listos, active), unassigned: actual.unassigned?.filter((p) => listos.some((o) => o.id === p.id)), recommendations: [], stale: true } : actual);
        }
        firmaPlanDatosRef.current = firma;
        setPedidosListos(listos);
        setPedidosPendientes(withDelysoftNumbers((pendientes.data ?? []) as PedidoRuta[]));
        setCadetes((perfiles.data ?? []) as Cadete[]);
        setRutas(withDelysoftNumbers((rutasActivas.data ?? []) as unknown as Ruta[]));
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
      if (rutasCadete.error || posicionCadete.error) correcto = false;
      if (!rutasCadete.error) {
        setRutas(withDelysoftNumbers((rutasCadete.data ?? []) as unknown as Ruta[]));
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
      correcto = false;
    }
    setCargando(false);
    return correcto;
  }, []);

  useOperationalUpdates(cargarDatos, ["orders", "delivery_routes", "route_orders", "courier_shifts", "profiles", "courier_locations", "operating_shift_closures"]);

  useEffect(() => () => {
    gpsGeneracionRef.current += 1;
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    const sesion = seguimiento.current;
    seguimiento.current = null;
    if (sesion) void borrarPunto(sesion);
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
      const sesion = seguimiento.current;
      seguimiento.current = null;
      if (sesion) void borrarPunto(sesion);
      setGpsMensaje("La vuelta o el turno se cerró. Se detuvo el envío de ubicación.");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [esCadete, cargando, rutaGpsId, rutas]);

  const optimizarVuelta = useCallback(async () => {
    if (calculandoPlanRef.current) return;
    calculandoPlanRef.current = true;
    primerCalculoRef.current = true;
    const solicitudId = ++solicitudOptimizacionRef.current;
    const firmaInicial = firmaPlanDatosRef.current;
    setOptimizando(true);
    setErrorOptimizacion("");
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
          courierIds: firmaCadetes ? firmaCadetes.split(",").slice(0, 40) : [],
        }),
      });
      const result = (await response.json()) as PropuestaVuelta & { error?: string };
      if (!response.ok) throw new Error(result.error || "No se pudo optimizar la vuelta.");
      if (solicitudId !== solicitudOptimizacionRef.current) return;
      const stale = firmaInicial !== firmaPlanDatosRef.current;
      const context = contextoPlanRef.current;
      setPropuestaVuelta({ ...result, routes: retainCurrentTrips(result.routes, context.ready, context.active), stale, recommendations: stale ? [] : result.recommendations });
      if ((result.unassigned?.length ?? 0) > 0) {
        setMensaje(`${result.unassigned?.length} pedidos quedaron en espera para la próxima vuelta porque no entraron en las rutas actuales.`);
      } else if (!result.routes.some((route) => route.stops.length)) {
        setMensaje("No hay pedidos listos ni vueltas en el local para proponer un recorrido.");
      } else setMensaje("");
    } catch (error) {
      if (solicitudId !== solicitudOptimizacionRef.current) return;
      setPropuestaVuelta((actual) => actual ? { ...actual, stale: true, recommendations: [] } : actual);
      const texto = error instanceof Error ? error.message : "No se pudo optimizar la vuelta.";
      setMensaje(texto); setErrorOptimizacion(texto);
    } finally {
      if (solicitudId === solicitudOptimizacionRef.current) setOptimizando(false);
      calculandoPlanRef.current = false;
    }
  }, [firmaCadetes]);

  useEffect(() => {
    if (!esOperaciones || cargando || pedidosListos.length === 0 || primerCalculoRef.current) return;
    const timer = setTimeout(() => { if (!primerCalculoRef.current) void optimizarVuelta(); }, 0);
    return () => clearTimeout(timer);
  }, [esOperaciones, cargando, pedidosListos.length, optimizarVuelta]);

  const idsIncluidosEnPropuesta = new Set([
    ...(propuestaVuelta?.routes.flatMap((route) => route.stops.map((pedido) => pedido.id)) ?? []),
    ...(propuestaVuelta?.unassigned?.map((pedido) => pedido.id) ?? []),
  ]);
  const pedidosNuevosDesdePropuesta = propuestaVuelta
    ? pedidosListos.filter((pedido) => !idsIncluidosEnPropuesta.has(pedido.id))
    : [];

  const asignarRuta = async (vuelta: { courierId: string | null; stops: PedidoRuta[] }, pagos: Record<string, PaymentMethod>): Promise<string | null> => {
    if (asignandoRutaRef.current) return "Ya se está asignando una vuelta.";
    asignandoRutaRef.current = true;
    let assigned = false;
    try {
    if (!vuelta.courierId) {
      setMensaje("Elegí un cadete disponible antes de asignar esta propuesta.");
      return "Revisá los pedidos y la disponibilidad del cadete.";
    }
    if (!vuelta.stops.length) {
      setMensaje("Esta propuesta no tiene pedidos listos para asignar.");
      return "Revisá los pedidos y la disponibilidad del cadete.";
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
      return "Revisá los pedidos y la disponibilidad del cadete.";
    }
    if (!turnoActivo) {
      setMensaje("El cadete debe ingresar a su turno y marcarse disponible antes de recibir pedidos.");
      return "Revisá los pedidos y la disponibilidad del cadete.";
    }
    setOcupado(true);
    setMensaje("");
    const { error } = await supabase.rpc("assign_delivery_route_with_delysoft", {
      p_courier_id: vuelta.courierId,
      p_order_ids: vuelta.stops.map((pedido) => pedido.id),
      p_payment_methods: paymentPayload(vuelta.stops.map(p => p.id), pagos),
    });
    setOcupado(false);
    if (error) {
      const problem = error.code === "PGRST202" || error.code === "42P01" ? "Falta habilitar el registro de pagos. Avisá al administrador." : "No se pudo asignar la vuelta. Actualizá e intentá otra vez.";
      setMensaje(problem);
      return problem;
    }
    assigned = true;
    setAsignacionPago(null);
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
    window.dispatchEvent(new Event("operaciones:actualizar"));
    return null;
    } catch {
      const problem = assigned ? "Vuelta asignada. Tocá Actualizar para ver los datos nuevos." : "No se pudo asignar. Intentá otra vez.";
      setMensaje(problem);
      return assigned ? null : problem;
    } finally { asignandoRutaRef.current = false; setOcupado(false); }
  };

  function prepararAsignacion(vuelta: {courierId: string | null; stops: PedidoRuta[]}) {
    const automatic = inferredPayments(vuelta.stops);
    if (vuelta.stops.length && vuelta.stops.every(order => automatic[order.id])) void asignarRuta(vuelta, automatic);
    else setAsignacionPago(vuelta);
  }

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
    const sesion = { id: crypto.randomUUID(), ruta: routeId, cadete: idCadete };
    seguimiento.current = sesion;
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
            tracking_session: sesion.id,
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
          if (generacion !== gpsGeneracionRef.current) { await borrarPunto(sesion); return; }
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
          gpsGeneracionRef.current += 1;
          seguimiento.current = null;
          setRutaGpsId(null);
          void borrarPunto(sesion);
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
    const sesion = seguimiento.current;
    if (!sesion || (routeId && sesion.ruta !== routeId)) return;
    seguimiento.current = null;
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

    const { error } = await borrarPunto(sesion);
    if (seguimiento.current) return;
    if (error) setGpsMensaje(errorTexto(error, "Se detuvo el GPS, pero no se pudo borrar el último punto guardado."));
    else {
      setUltimaPosicion(null);
      setGpsMensaje("Dejaste de compartir tu ubicación con el local.");
    }
  };

  const cambiarEstadoRuta = async (ruta: Ruta, estado: "on_route" | "completed") => {
    setOcupado(true);
    try {
      const { data, error } = await createClient().from("delivery_routes").update({ status: estado })
        .eq("id", ruta.id).eq("courier_id", ruta.courier_id)
        .eq("status", estado === "completed" ? "on_route" : "assigned").select("id").maybeSingle();
      if (error) { setMensaje(errorTexto(error, "No se pudo actualizar la vuelta.")); return; }
      if (data && estado === "completed" && esCadete) await detenerCompartirUbicacion(ruta.id);
      await cargarDatos();
      if (!data) setMensaje("La vuelta cambió en otro dispositivo o ya no está disponible. Revisá su estado.");
    } catch {
      setMensaje("No se pudo confirmar el estado de la vuelta. Actualizá la pantalla.");
    } finally { setOcupado(false); }
  };

  const marcarEntregado = async (pedido: PedidoRuta) => {
    setOcupado(true);
    try {
      const { data, error } = await createClient().from("orders").update({ status: "delivered" })
        .eq("id", pedido.id).eq("status", pedido.status).in("status", ["assigned", "on_route"])
        .is("deleted_at", null).select("id").maybeSingle();
      if (error) { setMensaje(errorTexto(error, "No se pudo marcar el pedido como entregado.")); return; }
      await cargarDatos();
      if (!data) setMensaje("El pedido cambió en otro dispositivo o ya no está disponible. Revisá su estado.");
    } catch {
      setMensaje("No se pudo confirmar la entrega. Actualizá la pantalla.");
    } finally { setOcupado(false); }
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
      color: vuelta.feasible ? vuelta.color : "#667085",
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
        <button type="button" disabled={rutaGpsId !== ruta.id && (gpsIniciando || !gpsDisponible)} className="mt-3 min-h-14 w-full rounded-xl border border-[#B794F4] px-4 py-3 font-semibold disabled:opacity-50"
          onClick={() => rutaGpsId === ruta.id ? void detenerCompartirUbicacion(ruta.id) : iniciarCompartirUbicacion(ruta)}>
          {rutaGpsId === ruta.id ? (gpsIniciando ? "Cancelar ubicación" : "Dejar de compartir ubicación") : "Compartir ubicación"}
        </button>
      </div>}
    />
  );

  return (
    <main className="operations-main min-h-screen bg-[#FAF7F1] px-4 py-5 pb-24 text-[#3A0F3D] sm:px-6 sm:pt-8 lg:pb-10 lg:px-10">
      <div className="mx-auto max-w-7xl">
      <h1 className="mb-4 text-2xl font-bold">Despacho</h1>

      {mensaje && <div role="status" className="mb-5 rounded-lg border border-[#E8DCE7] bg-[#FFFFFF] p-4 text-sm text-[#3A0F3D]">{mensaje}</div>}
      {cargando ? <p className="text-[#765E73]">Cargando repartos…</p> : (
        <div className="space-y-8">
          {esOperaciones && (
            <>
              <div ref={mapaDespachoRef} tabIndex={-1} aria-label="Mapa del despacho" className="scroll-mt-4 focus-visible:outline-2 focus-visible:outline-[#B794F4]">
                <DespachoMapa pedidos={pedidosListos} pedidosEnCocina={pedidosPendientes} cadetes={cadetesDespacho} propuestas={propuestaVuelta?.routes ?? []} onAsignado={cargarDatos} pedidoEnfocado={pedidoEnfocado} enfoqueVersion={enfoque?.version} onCerrarEnfoque={() => setEnfoque(null)} onCalcular={() => void optimizarVuelta()} calculando={optimizando} planCalculado={Boolean(propuestaVuelta)} sinUbicacion={pedidosListos.filter((p) => !Number.isFinite(p.delivery_latitude) || !Number.isFinite(p.delivery_longitude)).length} planDesactualizado={propuestaVuelta?.stale} errorCalculo={errorOptimizacion} />
              </div>
              <details className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] px-4 pb-4">
                <summary className="flex min-h-14 cursor-pointer items-center font-semibold">Cadetes en camino ({ubicaciones.length})</summary>
                {!gpsDisponible && <p className="mt-3 rounded-lg bg-amber-950/50 p-3 text-sm text-amber-200">{gpsMensaje}</p>}
                {gpsDisponible && ubicaciones.length === 0 && <p className="mt-3 text-sm text-[#765E73]">Todavía no hay cadetes compartiendo su ubicación.</p>}
                <div className="mt-4 max-w-5xl overflow-hidden rounded-xl"><MapaCadetes ubicaciones={ubicaciones} nombres={nombresCadetes} /></div>
              </details>

              <details className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] px-4 pb-4">
                <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-3 font-semibold">Vueltas recomendadas <span className="text-sm">{pedidosNuevosDesdePropuesta.length ? `${pedidosNuevosDesdePropuesta.length} pedidos nuevos · ` : ""}⌄</span></summary>
                <div className="mt-5">
                  <div className="flex flex-wrap items-center gap-3">
                    <button type="button" disabled={optimizando} onClick={() => void optimizarVuelta()} className="rounded-lg border border-[#FF8F7A] px-5 py-3 font-semibold text-[#3A0F3D] disabled:cursor-not-allowed disabled:opacity-50">
                      {optimizando ? "Calculando vueltas…" : propuestaVuelta ? "Recalcular propuestas" : "Calcular propuestas"}
                    </button>
                    <span className="text-sm text-[#765E73]">{cadetesDisponibles.length ? `${cadetesDisponibles.length} cadetes libres` : "Propuesta sin asignar"}</span>
                  </div>
                  {propuestaVuelta?.planningOnly && <p className="mt-3 text-sm text-[#765E73]">Podés ver el recorrido y las recomendaciones ahora. Elegí un cadete disponible para asignarlos.</p>}
                  {!pedidosListos.length && <p className="mt-3 text-sm text-[#765E73]">No hay pedidos listos para repartir. Ingresá tus pedidos y marcá como Listo los que ya puedan salir.</p>}

                  {propuestaVuelta && (
                    <div className="mt-5 space-y-6">
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 sm:gap-4">
                      {propuestaVuelta.routes.filter((route) => route.stops.length > 0).map((route, routeIndex) => (
                        <details key={route.courierId ?? `sin-asignar-${routeIndex}`} className="group min-w-0 rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] p-2 sm:rounded-2xl sm:p-5">
                          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
                            <div>
                              <h3 className="flex items-center gap-2 text-sm font-semibold leading-tight sm:text-base"><span aria-hidden="true" className="inline-block h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: route.feasible ? route.color : "#667085" }} />{route.label ?? `Vuelta ${routeIndex + 1}`} · {route.courierName}{route.feasible === false && route.stops.length > 0 ? " · Por completar o revisar" : ""}</h3>
                              <p className="mt-1 text-xs leading-tight text-[#765E73] sm:text-sm">{route.stops.length} pedidos · {(route.distanceMeters / 1000).toFixed(1)} km · {Math.round(route.durationSeconds / 60)} min</p>
                            </div>
                            <span className="grid h-9 w-9 place-items-center rounded-full bg-[#B794F4]/20 text-xl text-[#3A0F3D] group-open:rotate-180" aria-hidden="true">⌄</span>
                          </summary>
                          <div className="mt-4 border-t border-[#E8DCE7] pt-4">
                            {route.existingOrderIds?.length ? <p className="text-sm text-[#765E73]">Recorrido recomendado de la vuelta que está en el local. Los pedidos asignados siguen con este cadete; podés sumar pedidos desde el mapa.</p> : route.courierId ? <button type="button" disabled={ocupado || !cadetesDisponibles.some((c) => c.id === route.courierId)} onClick={() => prepararAsignacion(route)} className="min-h-12 w-full rounded-lg bg-[#FF8F7A] px-4 py-3 text-sm font-semibold text-[var(--ronda-plum)] disabled:opacity-50 sm:w-auto">
                              {ocupado ? "Asignando…" : `Asignar a ${route.courierName}`}
                            </button> : <p className="text-sm text-[#765E73]">Recorrido sugerido sin asignar. Elegí un cadete disponible en el mapa para preparar la salida.</p>}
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
                      {propuestaVuelta.routes.every((route) => route.stops.length === 0) && <p className="rounded-lg bg-[#FAF7F1] p-4 text-sm text-[#765E73]">Todavía no se completa una vuelta de 3–4 pedidos listos. Quedan en espera.</p>}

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
                              <li key={order.id} className="min-w-0 overflow-hidden rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] text-sm leading-tight sm:rounded-2xl sm:text-sm">
                                <button type="button" onClick={() => verRecomendadoEnMapa(order)} aria-label={`Ver pedido ${order.order_number} en el mapa`} className="block min-h-14 w-full p-3 text-left hover:bg-[#B794F4]/10 focus-visible:outline-2 focus-visible:outline-[#B794F4] sm:p-4">
                                <strong className="block">Pedido #{String(order.order_number).padStart(3, "0")} · {order.customer_name}</strong>
                                <p className="mt-1 break-words text-[#765E73]">{order.zone} · {order.delivery_address}</p>
                                <p className="mt-2 text-xs text-[#3A0F3D] sm:text-xs">Sumarlo a {recommendedCourierName ?? (recommendedCourierId ? nombreCadete(recommendedCourierId) : "la distribución")}: +{Math.round(additionalSeconds / 60)} min · +{(additionalMeters / 1000).toFixed(1)} km</p>
                                <span className="mt-3 inline-flex items-center gap-2 text-sm font-semibold">Ver en mapa ↗</span>
                                </button>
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
              </details>
            </>
          )}

          <section>
            <h2 className="mb-4 text-xl font-semibold">{esCadete ? "Mis vueltas" : "Vueltas activas"}</h2>
            {rutas.length === 0 ? <div className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-5 text-[#765E73]">{esCadete ? "Todavía no tenés vueltas asignadas." : "Todavía no hay vueltas asignadas."}</div> : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 sm:gap-5 xl:grid-cols-2">
                {rutas.map((ruta) => {
                  const pedidosRuta = [...(ruta.route_orders ?? [])].sort((a, b) => a.stop_number - b.stop_number).map((item) => item.orders).filter((pedido): pedido is PedidoRuta => Boolean(pedido));
                  const todosEntregados = pedidosRuta.length > 0 && pedidosRuta.every((pedido) => pedido.status === "delivered");
                  const compartiendoEstaRuta = rutaGpsId === ruta.id;
                  return (
                    <article key={ruta.id} className="min-w-0 rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-2 sm:rounded-2xl sm:p-6">
                      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg font-semibold">{esOperaciones ? `Cadete: ${nombreCadete(ruta.courier_id)}` : "Tu vuelta"}</h3><span className="rounded-full bg-[#FAF7F1] px-3 py-1 text-sm text-[#3A0F3D]">{estadoLegible(ruta.status)}</span></div>
                      <ol className="mt-4 space-y-3">
                        {pedidosRuta.map((pedido, index) => <li key={pedido.id} className="rounded-lg bg-[#FAF7F1] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{index + 1}. Pedido #{String(pedido.order_number).padStart(3, "0")}</strong><span className="text-xs text-[#765E73]">{textoEstadoPedido(pedido.status)}</span></div><p className="mt-2 text-sm text-[#5E475B]">{pedido.customer_name} · {pedido.zone}</p><p className="mt-1 text-sm text-[#765E73]">{pedido.delivery_address}</p>{pedido.customer_phone && <a className="mt-2 inline-block text-sm text-[#3A0F3D] underline" href={`tel:${pedido.customer_phone}`}>{pedido.customer_phone}</a>}{esCadete && ruta.status === "on_route" && pedido.status !== "delivered" && <button type="button" disabled={ocupado} onClick={() => void marcarEntregado(pedido)} className="mt-3 block w-full rounded-lg border border-[#FF8F7A] px-4 py-3 font-medium text-[#3A0F3D] disabled:opacity-50">Marcar entregado</button>}</li>)}
                      </ol>
                      {esOperaciones && <CerrarVuelta rutaId={ruta.id} cadete={nombreCadete(ruta.courier_id)} pendientes={pedidosRuta.filter((p) => p.status !== "delivered").length} pedidosIds={pedidosRuta.map((p) => p.id)} onCambio={cargarDatos} />}
                      {esCadete && ruta.status === "assigned" && <button type="button" disabled={ocupado} onClick={() => void cambiarEstadoRuta(ruta, "on_route")} className="mt-4 w-full rounded-lg bg-[#FF8F7A] px-4 py-3 font-semibold text-[#3A0F3D] disabled:opacity-50">{ocupado ? "Actualizando…" : "Iniciar vuelta"}</button>}
                      {esCadete && ruta.status === "on_route" && (
                        <div className="mt-4 rounded-lg border border-[#E8DCE7] bg-[#FAF7F1] p-4">
                          <p className="text-sm text-[#5E475B]">El teléfono de la empresa compartirá su ubicación con el local mientras dure esta vuelta.</p>
                          {gpsMensaje && <p role="status" className="mt-3 text-sm text-[#5E475B]">{gpsMensaje}</p>}
                          {ultimaPosicion && ultimaPosicion.route_id === ruta.id && !compartiendoEstaRuta && <p className="mt-2 text-xs text-[#8A7788]">Último punto enviado: {new Date(ultimaPosicion.updated_at).toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit" })}.</p>}
                          {!compartiendoEstaRuta ? (
                            <button type="button" disabled={gpsIniciando || !gpsDisponible} onClick={() => iniciarCompartirUbicacion(ruta)} className="mt-3 w-full rounded-lg bg-[#FF8F7A] px-4 py-3 font-semibold text-[#3A0F3D] disabled:opacity-50">{gpsIniciando ? "Esperando permiso del teléfono…" : "Compartir ubicación con el local"}</button>
                          ) : (
                            <button type="button" onClick={() => void detenerCompartirUbicacion(ruta.id)} className="mt-3 w-full rounded-lg border border-amber-300 px-4 py-3 font-medium text-amber-200 disabled:opacity-50">Dejar de compartir ubicación</button>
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
      {asignacionPago && <AsignarConPago orders={asignacionPago.stops} courierName={nombreCadete(asignacionPago.courierId ?? "")} onCancel={() => setAsignacionPago(null)} onConfirm={pagos => asignarRuta(asignacionPago, pagos)} />}
    </main>
  );
}
