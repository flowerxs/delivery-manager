"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import DelysoftCashboxNotice from "./DelysoftCashboxNotice";
import {SERVICE_RESUME_KEY} from "../../utils/app-version";
import { requestManualRefresh } from "../../utils/supabase/manual-refresh";

export default function ModoServicio({ children }: { children: (activo: boolean) => ReactNode }) {
  const [activo, setActivo] = useState(false);
  const [actualizando, setActualizando] = useState(false);
  const [aviso, setAviso] = useState("");
  const raiz = useRef<HTMLDivElement>(null);
  const abrir = useRef<HTMLButtonElement>(null);
  const salir = useRef<HTMLButtonElement>(null);
  const fullscreenPropio = useRef(false);
  const activoRef = useRef(false);
  const tituloId = useId();
  const cerrar = useCallback(() => {
    activoRef.current = false;
    setActivo(false);
    if (document.fullscreenElement === raiz.current) void document.exitFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    let resume=false;
    try { resume=sessionStorage.getItem(SERVICE_RESUME_KEY)===window.location.pathname; } catch {}
    if(!resume)return;
    // Restore the workspace; native fullscreen requires a new user gesture.
    const frame=requestAnimationFrame(()=>{try{sessionStorage.removeItem(SERVICE_RESUME_KEY);}catch{}activoRef.current=true;setActivo(true);});
    return()=>cancelAnimationFrame(frame);
  },[]);

  useEffect(() => {
    if (!activo || !raiz.current) return;
    const root = raiz.current;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = "hidden";
    const siblings: { element: HTMLElement; inert: boolean }[] = [];
    let branch: HTMLElement = root;
    while (branch.parentElement) {
      for (const sibling of Array.from(branch.parentElement.children)) {
        if (sibling !== branch && sibling instanceof HTMLElement) {
          siblings.push({ element: sibling, inert: sibling.inert });
          sibling.inert = true;
        }
      }
      branch = branch.parentElement;
      if (branch === document.body) break;
    }
    salir.current?.focus({ preventScroll: true });
    const keydown = (event: KeyboardEvent) => {
      // Assignment confirmations own their Escape and Tab keys while open.
      if (root.querySelector("dialog[open]")) return;
      if (event.key === "Escape") { event.preventDefault(); cerrar(); }
      if (event.key !== "Tab") return;
      const controls = Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]'))
        .filter(e => e.getClientRects().length > 0 && !e.closest('[inert]'));
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
        event.preventDefault(); first?.focus();
      }
    };
    const fullscreenChange = () => {
      if (document.fullscreenElement === root) fullscreenPropio.current = true;
      else if (fullscreenPropio.current) { fullscreenPropio.current = false; setActivo(false); }
    };
    document.addEventListener("keydown", keydown);
    document.addEventListener("fullscreenchange", fullscreenChange);
    return () => {
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("fullscreenchange", fullscreenChange);
      document.body.style.overflow = previousOverflow;
      siblings.forEach(({ element, inert }) => { element.inert = inert; });
      if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => {});
      fullscreenPropio.current = false;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [activo, cerrar]);

  function iniciar() {
    setAviso(""); activoRef.current = true; setActivo(true);
    // Fullscreen is optional on iPad/iPhone; the fixed workspace remains usable.
    if (!document.fullscreenElement && raiz.current?.requestFullscreen) {
      void raiz.current.requestFullscreen().then(() => {
        if (!activoRef.current && document.fullscreenElement === raiz.current) {
          void document.exitFullscreen().catch(() => {});
        } else fullscreenPropio.current = document.fullscreenElement === raiz.current;
      }).catch(() => {});
    }
  }
  async function actualizar() {
    if (actualizando) return;
    setActualizando(true); setAviso("");
    try { await requestManualRefresh(); }
    catch (error) { setAviso(error instanceof Error ? error.message : "No se pudo actualizar. Intentá otra vez."); }
    finally { setActualizando(false); }
  }

  return <div ref={raiz} className={activo ? "service-mode is-active" : "service-mode"} role={activo ? "dialog" : undefined} aria-modal={activo || undefined} aria-labelledby={activo ? tituloId : undefined}>
    <div className="service-mode-launch"><button ref={abrir} type="button" className="service-mode-open" onClick={iniciar}><span aria-hidden="true">⛶</span> Modo servicio</button></div>
    <header className="service-mode-header">
      <h2 id={tituloId}>Modo servicio</h2>
      <div><button type="button" disabled={actualizando} onClick={() => void actualizar()}>{actualizando ? "Actualizando…" : "↻ Actualizar"}</button><button ref={salir} type="button" onClick={cerrar} className="service-mode-exit">Salir <span aria-hidden="true">×</span></button></div>
    </header>
    {activo && <DelysoftCashboxNotice />}
    {activo && aviso && <p className="service-mode-error" role="alert">{aviso}</p>}
    <div className="service-mode-content">{children(activo)}</div>
  </div>;
}
