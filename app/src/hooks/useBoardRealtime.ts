import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

/** Canal del tablero de un negocio (ver migración 20261015090000_board-realtime.sql). */
export function boardChannel(organizationId: string): string {
  return `walk_ins:${organizationId}`;
}

const EVENT = "board_changed";
// Un pedido por QR toca varias filas seguidas (llegada, ticket, reserva): un solo refresco.
const COALESCE_MS = 150;

/**
 * Tablero en tiempo real: avisa (onChange) apenas cambia una atención o una
 * reserva del negocio. Devuelve si la conexión está viva; si no lo está, la
 * página sigue con su consulta periódica como respaldo.
 */
export function useBoardRealtime(organizationId: string | null | undefined, onChange: () => void): boolean {
  const [live, setLive] = useState(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!organizationId) return;
    let cancelled = false;
    let subscribedBefore = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const fire = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => onChangeRef.current(), COALESCE_MS);
    };

    // Canal público de Broadcast: la base avisa con realtime.send(..., private => false)
    // y el aviso solo dice qué tabla cambió; los datos se leen con RLS al refrescar.
    const channel = supabase
      .channel(boardChannel(organizationId))
      .on("broadcast", { event: EVENT }, fire)
      .subscribe((status) => {
        if (cancelled) return;
        if (status === "SUBSCRIBED") {
          setLive(true);
          // En una reconexión refrescamos por lo que pasó mientras tanto.
          if (subscribedBefore) fire();
          subscribedBefore = true;
        } else {
          setLive(false);
        }
      });

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
      setLive(false);
    };
  }, [organizationId]);

  return live;
}
