"use client";

import MapaInteractivo, { type PuntoMapa } from "./MapaInteractivo";

const puntosPedidos: PuntoMapa[] = [
  {
    id: "1",
    lat: -34.9055,
    lng: -56.191,
    titulo: "Pedido #001 · Pendiente",
    color: "#F04438",
  },
  {
    id: "2",
    lat: -34.8995,
    lng: -56.178,
    titulo: "Pedido #002 · En preparación",
    color: "#B794F4",
  },
  {
    id: "3",
    lat: -34.9135,
    lng: -56.151,
    titulo: "Pedido #003 · Entregado",
    color: "#B794F4",
  },
];

export default function Mapa({ pedidoSeleccionado }: { pedidoSeleccionado: number | null }) {
  return (
    <MapaInteractivo
      puntos={puntosPedidos}
      altura="h-[400px]"
      centrarEnId={pedidoSeleccionado === null ? null : String(pedidoSeleccionado)}
      etiqueta="Mapa de pedidos"
    />
  );
}
