"use client";

import { useEffect, useRef, useState } from "react";
import type { Layer, Map as LeafletMap } from "leaflet";
import { attachOrderDrag } from "../../utils/map-order-drag";

type Coordenada = { lat: number; lng: number };
export type PuntoMapa = Coordenada & {
  id: string;
  titulo: string;
  detalle?: string;
  color?: string;
  numeroPedido?: number;
  seleccionado?: boolean;
  soloVista?: boolean;
  discreto?: boolean;
  destacado?: boolean;
  grupo?: string;
};

const CENTRO_MONTEVIDEO = { lat: -34.9011, lng: -56.1645 };
const RUTA_VACIA: Array<{ latitude: number; longitude: number }> = [];

export default function MapaInteractivo({
  puntos,
  ruta = RUTA_VACIA,
  altura,
  centroInicial = CENTRO_MONTEVIDEO,
  zoomInicial = 12,
  centrarEnId,
  enfoqueVersion = 0,
  ajustarAPuntos = false,
  etiqueta = "Mapa",
  onPuntoClick,
  onPedidoArrastre,
}: {
  puntos: PuntoMapa[];
  ruta?: Array<{ latitude: number; longitude: number }>;
  altura: string;
  centroInicial?: Coordenada;
  zoomInicial?: number;
  centrarEnId?: string | null;
  enfoqueVersion?: number;
  ajustarAPuntos?: boolean;
  etiqueta?: string;
  onPuntoClick?: (id: string) => void;
  onPedidoArrastre?: (id: string, fase: "inicio" | "mover" | "soltar" | "cancelar", x: number, y: number) => void;
}) {
  const elementoRef = useRef<HTMLDivElement | null>(null);
  const mapaRef = useRef<LeafletMap | null>(null);
  const capasRef = useRef<Layer[]>([]);
  const firmaAjusteRef = useRef("");
  const firmaFocoRef = useRef("");
  const [mapaListo, setMapaListo] = useState(false);
  const clickRef = useRef(onPuntoClick);
  const arrastreRef = useRef(onPedidoArrastre);
  useEffect(() => { arrastreRef.current = onPedidoArrastre; }, [onPedidoArrastre]);
  const arrastrable = Boolean(onPedidoArrastre);
  useEffect(() => { clickRef.current = onPuntoClick; }, [onPuntoClick]);
  const seleccionable = Boolean(onPuntoClick);

  useEffect(() => {
    let cancelado = false;
    void import("leaflet").then((leaflet) => {
      if (cancelado || !elementoRef.current) return;

      const mapa = leaflet.map(elementoRef.current, { zoomControl: true })
        .setView([centroInicial.lat, centroInicial.lng], zoomInicial);
      leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(mapa);
      mapaRef.current = mapa;
      setMapaListo(true);
    }).catch(() => {
      if (!cancelado) setMapaListo(false);
    });

    return () => {
      cancelado = true;
      capasRef.current.forEach((capa) => capa.remove());
      capasRef.current = [];
      mapaRef.current?.remove();
      mapaRef.current = null;
    };
  }, [centroInicial.lat, centroInicial.lng, zoomInicial]);

  useEffect(() => {
    const mapa = mapaRef.current;
    const elemento = elementoRef.current;
    if (!mapa || !elemento || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (elemento.clientWidth > 0 && elemento.clientHeight > 0) mapa.invalidateSize({ pan: false });
    });
    observer.observe(elemento);
    return () => observer.disconnect();
  }, [mapaListo]);

  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapaListo || !mapa) return;

    let cancelado = false;
    const limpiezas: Array<() => void> = [];
    void import("leaflet").then((leaflet) => {
      if (cancelado) return;
      capasRef.current.forEach((capa) => capa.remove());
      capasRef.current = [];

      if (ruta.length > 1) {
        capasRef.current.push(leaflet.polyline(
          ruta.map(({ latitude, longitude }) => [latitude, longitude] as [number, number]),
          { color: "#3A0F3D", opacity: 0.95, weight: 5 },
        ).addTo(mapa));
      }

      for (const punto of puntos) {
        if (seleccionable && !punto.soloVista && punto.numeroPedido !== undefined) {
          const boton = document.createElement("button");
          boton.type = "button";
          boton.className = `dispatch-map-button${punto.seleccionado ? " is-selected" : ""}${punto.destacado ? " is-focused" : ""}`;
          boton.textContent = `#${String(punto.numeroPedido).padStart(3, "0")}`;
          if (punto.color) { boton.style.backgroundColor = punto.color; boton.style.color = "#FFFFFF"; }
          if (punto.grupo) {
            const grupo = document.createElement("small"); grupo.className = "dispatch-map-group-label"; grupo.textContent = punto.grupo;
            boton.prepend(grupo);
          }
          boton.setAttribute("aria-label", `${punto.seleccionado ? "Quitar" : "Seleccionar"} ${punto.titulo}${punto.grupo ? `, ${punto.grupo}` : ""}`);
          boton.setAttribute("aria-pressed", String(Boolean(punto.seleccionado)));
          boton.title = punto.detalle ?? punto.titulo;
          leaflet.DomEvent.disableClickPropagation(boton);
          boton.addEventListener("click", () => clickRef.current?.(punto.id));
          if (arrastrable) {
            boton.style.touchAction = "none";
            boton.style.cursor = "grab";
            limpiezas.push(attachOrderDrag(boton, (fase, x, y) => arrastreRef.current?.(punto.id, fase, x, y)));
          }
          const icono = leaflet.divIcon({ html: boton, className: "dispatch-map-marker", iconSize: [52, 48], iconAnchor: [26, 24] });
          capasRef.current.push(leaflet.marker([punto.lat, punto.lng], { icon: icono, keyboard: false }).addTo(mapa));
          continue;
        }
        const popup = document.createElement("div");
        const titulo = document.createElement("strong");
        titulo.textContent = punto.titulo;
        popup.appendChild(titulo);
        if (punto.detalle) {
          const detalle = document.createElement("div");
          detalle.textContent = punto.detalle;
          popup.appendChild(detalle);
        }
        const marcador = leaflet.circleMarker([punto.lat, punto.lng], {
          radius: punto.discreto ? 6 : punto.destacado ? 18 : 13,
          color: "#FFFFFF",
          weight: punto.discreto ? 1.5 : 4,
          fillColor: punto.color ?? "#F04438",
          fillOpacity: punto.discreto ? 0.65 : 1,
          className: "pedido-mapa-marker",
        }).addTo(mapa).bindPopup(popup);
        if (punto.numeroPedido !== undefined && !punto.discreto) {
          const etiquetaPedido = document.createElement("strong");
          etiquetaPedido.textContent = `#${String(punto.numeroPedido).padStart(3, "0")}`;
          marcador.bindTooltip(etiquetaPedido, {
            permanent: true,
            direction: "top",
            offset: [0, -15],
            className: "pedido-numero-mapa",
            opacity: 1,
          });
        }
        capasRef.current.push(marcador);
        if (punto.destacado && `${punto.id}:${punto.lat}:${punto.lng}:${enfoqueVersion}` !== firmaFocoRef.current) marcador.openPopup();
      }

      const firmaAjuste = puntos.map((punto) => `${punto.id}:${punto.lat}:${punto.lng}`).sort().join("|");
      if (ajustarAPuntos && puntos.length > 0 && firmaAjuste !== firmaAjusteRef.current) {
        const ubicaciones = [
          ...puntos.map((punto) => [punto.lat, punto.lng] as [number, number]),
          ...ruta.map(({ latitude, longitude }) => [latitude, longitude] as [number, number]),
        ];
        mapa.fitBounds(leaflet.latLngBounds(ubicaciones), { padding: [40, 40], maxZoom: 15 });
        firmaAjusteRef.current = firmaAjuste;
      }

      if (centrarEnId) {
        const punto = puntos.find((item) => item.id === centrarEnId);
        const firma = punto ? `${punto.id}:${punto.lat}:${punto.lng}:${enfoqueVersion}` : "";
        if (punto && firma !== firmaFocoRef.current) {
          mapa.setView([punto.lat, punto.lng], Math.max(mapa.getZoom(), 15));
          firmaFocoRef.current = firma;
        }
      } else firmaFocoRef.current = "";
    });
    return () => { cancelado = true; limpiezas.forEach((limpiar) => limpiar()); };
  }, [ajustarAPuntos, arrastrable, centrarEnId, enfoqueVersion, mapaListo, puntos, ruta, seleccionable]);

  return (
    <div
      ref={elementoRef}
      className={`${altura} w-full rounded-xl bg-[#e8e4d9]`}
      aria-label={etiqueta}
      role="region"
    />
  );
}
