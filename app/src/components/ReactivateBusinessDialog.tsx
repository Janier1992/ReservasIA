import { useState } from "react";
import { toast } from "sonner";
import { insforge } from "@/lib/insforgeClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  GRACE_PRESET_DAYS,
  bogotaDatePlusDays,
  formatGraceDate,
  graceDateError,
  reactivationExpiresAt
} from "@/lib/gracePeriod";
import { cn } from "@/lib/utils";
import type { Organization } from "@/types/domain";

type Choice = { kind: "preset"; days: number } | { kind: "custom" };

/**
 * Reactivar un negocio suspendido dándole un plazo de gracia para pagar:
 * 1, 2 o 3 días, o una fecha puntual. Cambia el estado y el vencimiento
 * (lo único que soporte puede tocar de organizations) y deja una nota de
 * soporte. Si no paga en el plazo, el server lo vuelve a suspender solo y
 * le manda los recordatorios de siempre.
 */
export function ReactivateBusinessDialog({
  org,
  authorUserId,
  open,
  onOpenChange,
  onDone
}: {
  org: Organization;
  authorUserId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [choice, setChoice] = useState<Choice>({ kind: "preset", days: 3 });
  const [customDate, setCustomDate] = useState(() => bogotaDatePlusDays(7));
  const [saving, setSaving] = useState(false);

  const graceDate = choice.kind === "preset" ? bogotaDatePlusDays(choice.days) : customDate;
  const error = graceDateError(graceDate);
  const expiresAt = error ? null : reactivationExpiresAt(graceDate, org.subscription_expires_at);
  const keepsPaidPeriod = !!expiresAt && !!org.subscription_expires_at && expiresAt.getTime() === new Date(org.subscription_expires_at).getTime();

  async function reactivate() {
    if (!expiresAt) return;
    setSaving(true);
    const { error: updateError } = await insforge.database
      .from("organizations")
      .update({ status: "active", subscription_expires_at: expiresAt.toISOString() })
      .eq("id", org.id);
    if (updateError) {
      setSaving(false);
      toast.error(updateError.message);
      return;
    }
    // Queda registrado quién dio el plazo y hasta cuándo.
    if (authorUserId) {
      await insforge.database.from("support_notes").insert([
        {
          organization_id: org.id,
          author_user_id: authorUserId,
          note: keepsPaidPeriod
            ? `Reactivado. Conserva su vencimiento pagado (${formatGraceDate(expiresAt)}).`
            : `Reactivado con plazo de gracia para pagar hasta el ${formatGraceDate(expiresAt)}, 11:59 p. m.`
        }
      ]);
    }
    setSaving(false);
    toast.success(`Negocio reactivado hasta el ${formatGraceDate(expiresAt)}.`);
    onOpenChange(false);
    onDone();
  }

  const option = (selected: boolean) =>
    cn(
      "rounded-md border px-3 py-2 text-sm font-medium transition-colors",
      selected ? "border-primary bg-primary/5 text-foreground" : "border-border text-muted-foreground hover:bg-muted/50"
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reactivar negocio</DialogTitle>
          <DialogDescription>
            Dale un plazo para ponerse al día. Si no paga antes de que termine, se vuelve a suspender solo y le llega el aviso por correo.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Plazo de gracia">
            {GRACE_PRESET_DAYS.map((days) => (
              <button
                key={days}
                type="button"
                role="radio"
                aria-checked={choice.kind === "preset" && choice.days === days}
                className={option(choice.kind === "preset" && choice.days === days)}
                onClick={() => setChoice({ kind: "preset", days })}
              >
                {days === 1 ? "1 día" : `${days} días`}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={choice.kind === "custom"}
              className={option(choice.kind === "custom")}
              onClick={() => setChoice({ kind: "custom" })}
            >
              Otra fecha
            </button>
          </div>

          {choice.kind === "custom" && (
            <Input
              type="date"
              aria-label="Fecha límite para pagar"
              value={customDate}
              min={bogotaDatePlusDays(0)}
              max={bogotaDatePlusDays(30)}
              onChange={(e) => setCustomDate(e.target.value)}
            />
          )}

          <div className="rounded-md bg-muted/50 p-3 text-sm">
            {error ? (
              <span className="text-destructive">{error}</span>
            ) : keepsPaidPeriod ? (
              <>
                Ya tiene pago un vencimiento posterior: queda activo hasta el <strong>{formatGraceDate(expiresAt!)}</strong>, sin acortarlo.
              </>
            ) : (
              <>
                Queda activo hasta el <strong>{formatGraceDate(expiresAt!)}</strong> a las 11:59 p. m. para que pague.
              </>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={reactivate} disabled={saving || !!error}>
              {saving ? "Reactivando…" : "Reactivar"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
