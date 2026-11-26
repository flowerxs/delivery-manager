"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

export type UbicacionCadete = {
  courier_id: string;
  route_id: string;
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
  updated_at: string;
};

export default function MapaCadetes({
  ubicaciones,
  nombres,
}: {
  ubicaciones: UbicacionCadete[];
  nombres: Record<string, string>;
}) {
  const mapaRef = useRef<HTMLDivElement | null>(null);
  const mapaInstanciaRef = useRef<import("leaflet").Map | null>(null);
  const marcadoresRef = useRef<import("leaflet").LayerGroup | null>(null);
  const centroInicialRef = useRef(false);

  useEffect(() => {
    let cancelado = false;
    let mapa: import("leaflet").Map | undefined;

    const iniciarMapa = async () => {
      const L = await import("leaflet");
      if (cancelado || !mapaRef.current) return;

      mapa = L.map(mapaRef.current).setView([-34.9011, -56.1645], 12);
      mapaInstanciaRef.current = mapa;
      marcadoresRef.current = L.layerGroup().addTo(mapa);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(mapa);
    };

    void iniciarMapa();
    return () => {
      cancelado = true;
      mapa?.remove();
      mapaInstanciaRef.current = null;
      marcadoresRef.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelado = false;

    const actualizarMarcadores = async () => {
      const L = await import("leaflet");
      const mapa = mapaInstanciaRef.current;
      const grupo = marcadoresRef.current;
      if (cancelado || !mapa || !grupo) return;

      grupo.clearLayers();
      for (const ubicacion of ubicaciones) {
        const marcador = L.circleMarker(
          [ubicacion.latitude, ubicacion.longitude],
          {
            radius: 9,
            color: "#101820",
            fillColor: "#56D6B0",
            fillOpacity: 1,
            weight: 3,
          },
        ).addTo(grupo);

        const popup = L.DomUtil.create("div");
        const nombre = L.DomUtil.create("strong", "", popup);
        nombre.textContent = nombres[ubicacion.courier_id] ?? "Cadete";
        const hora = L.DomUtil.create("div", "", popup);
        hora.textContent = `Actualizado ${new Date(ubicacion.updated_at).toLocaleTimeString("es-UY", {
          hour: "2-digit",
          minute: "2-digit",
        })}`;
        marcador.bindPopup(popup);
      }

      if (!centroInicialRef.current && ubicaciones.length > 0) {
        const puntos = ubicaciones.map(
          (ubicacion) => [ubicacion.latitude, ubicacion.longitude] as [number, number],
        );
        mapa.fitBounds(L.latLngBounds(puntos).pad(0.2), { maxZoom: 15 });
        centroInicialRef.current = true;
      }
    };

    void actualizarMarcadores();
    return () => {
      cancelado = true;
    };
  }, [ubicaciones, nombres]);

  return <div ref={mapaRef} className="h-[360px] w-full rounded-xl" aria-label="Mapa con la ubicación de los cadetes" />;
}
