"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { DispatchCourier } from "../../utils/dispatch-couriers";

export default function AsignarPedidoTarjeta({ number, cadetes, disabled, onAssign }: {
  number: number; cadetes: DispatchCourier[]; disabled: boolean; onAssign: (courierId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useEffect(() => {
    const element = dialog.current;
    if (open) element?.showModal();
    else element?.close();
    return () => element?.close();
  }, [open]);
  return <>
    <button type="button" className="service-card-assign" disabled={disabled} onClick={() => setOpen(true)} aria-label={`Asignar pedido ${number} a un cadete`}>Asignar</button>
    <dialog ref={dialog} className="service-courier-dialog" aria-labelledby={title} onCancel={event => { event.preventDefault(); setOpen(false); }}>
      <header><h2 id={title}>Asignar #{String(number).padStart(3, "0")}</h2><button type="button" autoFocus aria-label="Cerrar selección de cadete" onClick={() => setOpen(false)}>×</button></header>
      <div className="service-card-couriers">
        {!cadetes.length && <p role="status">No hay cadetes disponibles en el local.</p>}
        {cadetes.map(c => <button type="button" key={c.id} disabled={disabled} onClick={() => { if (disabled) return; dialog.current?.close(); setOpen(false); onAssign(c.id); }}>
          <strong>{c.full_name || "Cadete"}</strong><small>{c.vuelta ? `Sumar a su vuelta · ${c.vuelta.cantidad} pedidos` : "Disponible"}</small>
        </button>)}
      </div>
    </dialog>
  </>;
}
