"use client";

import { useEffect, useRef, useState } from "react";
import type { Layer, Map as LeafletMap } from "leaflet";

type Coordenada = { lat: number; lng: number };
export type PuntoMapa = Coordenada & {
  id: string;
  titulo: string;
  detalle?: string;
  color?: string;
  numeroPedido?: number;
};

const CENTRO_MONTEVIDEO = { lat: -34.9011, lng: -56.1645 };

export default function MapaInteractivo({
  puntos,
  ruta = [],
  altura,
  centroInicial = CENTRO_MONTEVIDEO,
  zoomInicial = 12,
  centrarEnId,
  ajustarAPuntos = false,
  etiqueta = "Mapa",
}: {
  puntos: PuntoMapa[];
  ruta?: Array<{ latitude: number; longitude: number }>;
  altura: string;
  centroInicial?: Coordenada;
  zoomInicial?: number;
  centrarEnId?: string | null;
  ajustarAPuntos?: boolean;
  etiqueta?: string;
}) {
  const elementoRef = useRef<HTMLDivElement | null>(null);
  const mapaRef = useRef<LeafletMap | null>(null);
  const capasRef = useRef<Layer[]>([]);
  const firmaAjusteRef = useRef("");
  const [mapaListo, setMapaListo] = useState(false);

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

    void import("leaflet").then((leaflet) => {
      capasRef.current.forEach((capa) => capa.remove());
      capasRef.current = [];

      if (ruta.length > 1) {
        capasRef.current.push(leaflet.polyline(
          ruta.map(({ latitude, longitude }) => [latitude, longitude] as [number, number]),
          { color: "#3A0F3D", opacity: 0.95, weight: 5 },
        ).addTo(mapa));
      }

      for (const punto of puntos) {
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
          radius: 13,
          color: "#FFFFFF",
          weight: 4,
          fillColor: punto.color ?? "#F04438",
          fillOpacity: 1,
          className: "pedido-mapa-marker",
        }).addTo(mapa).bindPopup(popup);
        if (punto.numeroPedido !== undefined) {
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
      }

      const firmaAjuste = puntos.map((punto) => `${punto.id}:${punto.lat}:${punto.lng}`).join("|");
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
        if (punto) mapa.setView([punto.lat, punto.lng], 14);
      }
    });
  }, [ajustarAPuntos, centrarEnId, mapaListo, puntos, ruta]);

  return (
    <div
      ref={elementoRef}
      className={`${altura} w-full rounded-xl bg-[#e8e4d9]`}
      aria-label={etiqueta}
      role="region"
    />
  );
}
