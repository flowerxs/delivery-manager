"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

export default function Mapa({ pedidoSeleccionado }: { pedidoSeleccionado: number | null }) {
  const mapaRef = useRef<HTMLDivElement | null>(null);
  const mapaInstanciaRef = useRef<import("leaflet").Map | null>(null);

  useEffect(() => {
    let mapa: import("leaflet").Map | undefined;
    let cancelado = false;

    const iniciarMapa = async () => {
      const L = await import("leaflet");

      if (cancelado || !mapaRef.current) return;

      mapa = L.map(mapaRef.current).setView(
        [-34.9011, -56.1645],
        12
      );
      mapaInstanciaRef.current = mapa;

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(mapa);

  // Pedido 001 - Pendiente
L.circleMarker([-34.9055, -56.1910], {
  radius: 10,
  color: "#FFB000",
  fillColor: "#FFB000",
  fillOpacity: 1,
  weight: 3,
})
  .addTo(mapa)
  .bindPopup("Pedido #001 - Pendiente");

// Pedido 002 - En preparación
L.circleMarker([-34.8995, -56.1780], {
  radius: 10,
  color: "#00B8FF",
  fillColor: "#00B8FF",
  fillOpacity: 1,
  weight: 3,
})
  .addTo(mapa)
  .bindPopup("Pedido #002 - En preparación");

// Pedido 003 - Entregado
L.circleMarker([-34.9135, -56.1510], {
  radius: 10,
  color: "#00E5A0",
  fillColor: "#00E5A0",
  fillOpacity: 1,
  weight: 3,
})
  .addTo(mapa)
  .bindPopup("Pedido #003 - Entregado");
  };

    void iniciarMapa();

    return () => {
      cancelado = true;
      mapa?.remove();
    };
  }, []);
 useEffect(() => {
    if (!mapaInstanciaRef.current || pedidoSeleccionado === null) return;

    const ubicaciones: Record<number, [number, number]> = {
      1: [-34.9055, -56.1910],
      2: [-34.8995, -56.1780],
      3: [-34.9135, -56.1510],
    };

    const ubicacion = ubicaciones[pedidoSeleccionado];

    if (ubicacion) {
      mapaInstanciaRef.current.setView(ubicacion, 14, {
        animate: true,
      });
    }
  }, [pedidoSeleccionado]);
  
  return (
    <div
      ref={mapaRef}
      className="h-[400px] w-full rounded-xl"
    />
  );
}