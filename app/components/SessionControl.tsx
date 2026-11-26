"use client";

import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "../../utils/supabase/client";

export default function SessionControl() {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [rol, setRol] = useState<string | null>(null);
  const [menuAbierto, setMenuAbierto] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    let activo = true;

    const cargarRol = async (id: string) => {
      const { data } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", id)
        .maybeSingle();
      if (activo) setRol(data?.role ?? null);
    };

    supabase.auth.getUser().then(({ data }) => {
      if (!activo) return;
      setUser(data.user);
      if (data.user) void cargarRol(data.user.id);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      const usuarioActual = session?.user ?? null;
      setUser(usuarioActual);
      if (usuarioActual) {
        window.setTimeout(() => void cargarRol(usuarioActual.id), 0);
      } else {
        setRol(null);
        setMenuAbierto(false);
      }
    });

    return () => {
      activo = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function signOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    setMenuAbierto(false);
    router.replace("/login");
    router.refresh();
  }

  if (!user) return null;
  const username = user.email?.split("@")[0] ?? "Usuario";
  const esCadete = rol === "courier";
  const enlaces = esCadete
    ? [{ href: "/rutas", label: "Mis vueltas" }]
    : rol === "admin" || rol === "operations"
      ? [
          { href: "/", label: "Dashboard" },
          { href: "/pedidos", label: "Pedidos" },
          { href: "/rutas", label: "Rutas" },
        ]
      : [];

  return (
    <header className="sticky top-0 z-50 border-b border-[#2b3b46] bg-[#17232d] text-sm text-slate-300">
      <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
        {enlaces.length > 0 ? (
          <button
            type="button"
            aria-expanded={menuAbierto}
            aria-controls="menu-navegacion-movil"
            onClick={() => setMenuAbierto((abierto) => !abierto)}
            className="inline-flex items-center gap-2 rounded-lg border border-[#40515d] px-3 py-2 hover:bg-[#263640] md:hidden"
          >
            <span aria-hidden="true">☰</span>
            <span>Menú</span>
          </button>
        ) : <span />}

        <div className="flex items-center gap-3">
          <span className="max-w-[40vw] truncate sm:max-w-[60vw]">{username}</span>
          <button
            onClick={signOut}
            className="rounded-lg border border-[#40515d] px-3 py-2 hover:bg-[#263640]"
          >
            Cerrar sesión
          </button>
        </div>
      </div>

      {menuAbierto && enlaces.length > 0 && (
        <nav id="menu-navegacion-movil" aria-label="Navegación principal" className="border-t border-[#2b3b46] px-4 py-3 md:hidden">
          <ul className="grid gap-2">
            {enlaces.map((enlace) => {
              const activo = pathname === enlace.href || (enlace.href !== "/" && pathname.startsWith(enlace.href));
              return (
                <li key={enlace.href}>
                  <Link
                    href={enlace.href}
                    aria-current={activo ? "page" : undefined}
                    onClick={() => setMenuAbierto(false)}
                    className={`block rounded-lg px-4 py-3 font-medium ${activo ? "bg-[#25443f] text-[#56D6B0]" : "text-slate-200 hover:bg-[#263640]"}`}
                  >
                    {enlace.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </header>
  );
}

