"use client";

import { useMemo } from "react";
import MapaInteractivo, { type PuntoMapa } from "./MapaInteractivo";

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
  const puntos = useMemo<PuntoMapa[]>(
    () =>
      ubicaciones.map((ubicacion) => ({
        id: `${ubicacion.courier_id}-${ubicacion.route_id}`,
        lat: ubicacion.latitude,
        lng: ubicacion.longitude,
        titulo: nombres[ubicacion.courier_id] ?? "Cadete",
        detalle: `Actualizado ${new Date(ubicacion.updated_at).toLocaleTimeString("es-UY", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })}`,
      })),
    [nombres, ubicaciones],
  );

  return (
    <MapaInteractivo
      puntos={puntos}
      altura="h-[220px] sm:h-[240px]"
      ajustarAPuntos
      etiqueta="Mapa con la ubicación de los cadetes"
    />
  );
}
