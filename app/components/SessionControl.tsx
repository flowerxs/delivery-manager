"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "../../utils/supabase/client";
import ThemeToggle from "./ThemeToggle";
import { requestManualRefresh } from "../../utils/supabase/manual-refresh";
import EnviosPosDelysoft from "./EnviosPosDelysoft";
import UbicacionPedidosDelysoft from "./UbicacionPedidosDelysoft";
import {isSupervisionPath,mayRunOperationalWorkers} from "../../utils/supervision-access";
import ConexionDelysoft from "./ConexionDelysoft";
import AppVersionUpdate from "./AppVersionUpdate";

export default function SessionControl({children}:{children:ReactNode}) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [esCadete, setEsCadete] = useState(false);
  const [personalId, setPersonalId] = useState<string | null>(null);
  const [profileUserId,setProfileUserId]=useState<string|null>(null);
  const [profileRole,setProfileRole]=useState<string|null>(null);
  const [profileError,setProfileError]=useState(false);
  const [actualizando, setActualizando] = useState(false);
  const [resultadoActualizacion, setResultadoActualizacion] = useState("");

  async function actualizar() {
    setActualizando(true);
    setResultadoActualizacion("");
    try {
      if (await requestManualRefresh()) setResultadoActualizacion("Datos actualizados.");
    } catch (e) {
      setResultadoActualizacion(e instanceof Error ? e.message : "No se pudo actualizar. Intentá de nuevo.");
    } finally { setActualizando(false); }
  }

  useEffect(() => {
    let vigente = true;
    if (!user) return;
    createClient().from("profiles").select("role").eq("id", user.id).maybeSingle().then(({ data,error }) => {
      if (!vigente) return;
      setProfileUserId(user.id);setProfileRole(data?.role??null);setProfileError(Boolean(error)||!data?.role);
      const courier = data?.role === "courier";
      setEsCadete(courier);
      setPersonalId(["admin", "operations"].includes(data?.role ?? "") ? user.id : null);
      if(data?.role==="supervisor"&&!isSupervisionPath(pathname)&&pathname!=="/login")router.replace("/supervision");
      if (courier && pathname === "/") router.replace("/rutas");
    });
    return () => { vigente = false; };
  }, [user, pathname, router]);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => setUser(data.user));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  async function signOut() {
    const supabase = createClient();
    if (esCadete && !isSupervisionPath(pathname)) {
      const { error } = await supabase.rpc("check_out_courier");
      if (error) window.alert("No se pudo avisar al local que dejaste de estar disponible. Avisale al personal; tu sesión se cerrará igualmente.");
    }
    await supabase.auth.signOut({scope:"local"});
    router.replace("/login");
    router.refresh();
  }

  if(pathname==="/login")return <><div className="fixed right-4 top-4 z-50"><ThemeToggle /></div>{children}</>;
  if(!user||profileUserId!==user.id)return <div className="p-6" role="status">Comprobando acceso… <Link className="underline" href="/login">Iniciar sesión</Link></div>;
  if(profileError)return <div className="p-6" role="alert">No se pudo comprobar tu acceso. <Link className="underline" href="/login">Volver a ingresar</Link></div>;
  if(profileRole==="supervisor"&&!isSupervisionPath(pathname))return <div className="p-6" role="status">Abriendo supervisión…</div>;
  const supervision=isSupervisionPath(pathname)||profileRole==="supervisor";
  const username = user.email?.split("@")[0] ?? "Usuario";

  const sections = supervision ? [{href:"/supervision",label:"Supervisión"}] : esCadete ? [
    { href: "/rutas", label: "Mi vuelta" },
  ] : [
    { href: "/", label: "Inicio" },
    { href: "/pedidos", label: "Pedidos" },
    { href: "/cadetes", label: "Cadetes" },
    { href: "/rutas", label: "Rutas" },
  ];

  return (
    <>
      <header className="app-toolbar w-full border-b border-[#E8DCE7] bg-[#FFFFFF] text-sm text-[#5E475B]">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
          <div className="min-w-0 text-[#3A0F3D]">
            <strong className="tracking-wide">RONDA{supervision?" · Supervisión":""}</strong>
            <span className="ml-2 hidden text-xs font-normal text-[#765E73] sm:inline">{supervision?"Solo lectura":"Cada entrega en su lugar."}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={actualizando} aria-busy={actualizando} onClick={() => void actualizar()}
              className="min-h-12 rounded-xl border border-[#D6C6D8] bg-[#F3EAF3] px-3 py-2 text-sm font-semibold text-[#3A0F3D]"
              title="Consultar los datos actuales sin cerrar formularios ni recalcular vueltas">{actualizando ? "Actualizando…" : "↻ Actualizar"}</button>
            <ThemeToggle />
            <span className="hidden max-w-28 truncate text-xs sm:inline">{username}</span>
            <button
              onClick={signOut}
              className="rounded-full border border-[#D6C6D8] px-3 py-2 text-xs font-semibold text-[#3A0F3D] transition hover:bg-[#F3EAF3] sm:text-sm"
            >
              <span className="sm:hidden">Salir</span>
              <span className="hidden sm:inline">Cerrar sesión</span>
            </button>
          </div>
        </div>
        {resultadoActualizacion && <p role="status" className="mx-auto max-w-7xl px-4 pb-2 text-sm">{resultadoActualizacion}</p>}
      </header>
      {process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_LOCAL_SANDBOX === "1" && <p role="status" className="border-b border-[#B794F4] bg-[#F3EAF3] px-4 py-3 text-center text-sm font-semibold text-[#3A0F3D]">PRUEBA LOCAL · Pedidos, vueltas y cobros de prueba.</p>}
      {personalId === user.id && mayRunOperationalWorkers(profileRole,pathname) && <><AppVersionUpdate /><ConexionDelysoft key={user.id} userId={user.id} /><EnviosPosDelysoft key={"pos-" + user.id} /><UbicacionPedidosDelysoft key={"location-"+user.id} userId={user.id} /></>}

      <nav
        aria-label="Navegación principal"
        className={`app-bottom-nav fixed inset-x-0 bottom-0 z-[1100] border-t border-[#E8DCE7] bg-[#FFFFFF] pb-[max(env(safe-area-inset-bottom),0.35rem)] pt-1.5 shadow-[0_-8px_30px_-18px_rgba(58,15,61,0.35)] ${esCadete ? "" : "xl:hidden"}`}
      >
        <div className="mx-auto flex max-w-lg items-stretch justify-around px-2">
          {sections.map(({ href, label }) => {
            const active = pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`relative flex min-h-14 min-w-0 flex-1 flex-row items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold transition ${active ? "bg-[#F3EAF3] text-[#3A0F3D]" : "text-[#765E73] hover:bg-[#FAF7F1] hover:text-[#3A0F3D]"}`}
              >
                <SectionIcon name={label} className="h-4 w-4 shrink-0 sm:h-[18px] sm:w-[18px]" />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
      {children}
    </>
  );
}

function SectionIcon({ name, className }: { name: string; className: string }) {
  const common = {
    "aria-hidden": true as const,
    className,
    fill: "none",
    stroke: "currentColor",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    strokeWidth: 1.8,
    viewBox: "0 0 24 24",
  };

  if (name === "Inicio") {
    return <svg {...common}><path d="m3 10 9-7 9 7" /><path d="M5 9v11h14V9M9 20v-6h6v6" /></svg>;
  }
  if (name === "Pedidos") {
    return <svg {...common}><path d="M8 4H6a2 2 0 0 0-2 2v14h16V6a2 2 0 0 0-2-2h-2" /><rect x="8" y="2.5" width="8" height="4" rx="1.5" /><path d="M8 11h8M8 15h8" /></svg>;
  }
  if (name === "Cadetes") {
    return <svg {...common}><circle cx="9" cy="8" r="3" /><path d="M3.5 20v-1.5A4.5 4.5 0 0 1 8 14h2a4.5 4.5 0 0 1 4.5 4.5V20M16 5.5a3 3 0 0 1 0 5.8M17 14h1a3 3 0 0 1 3 3v3" /></svg>;
  }
  return <svg {...common}><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="6" r="2.5" /><path d="M8.5 18H12a3 3 0 0 0 3-3v-3a3 3 0 0 1 3-3" /></svg>;
}
