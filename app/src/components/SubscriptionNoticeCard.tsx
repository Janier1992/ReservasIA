import { useState } from "react";
import { toast } from "sonner";
import { Mail } from "lucide-react";
import { functionsClient } from "@/lib/functionsClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface NoticeSummary {
  dry_run: boolean;
  recipients: { name: string; email: string }[];
  skipped_paid: string[];
  skipped_no_email: string[];
  sent?: number;
  failed?: string[];
}

/** Mañana en Bogotá, como AAAA-MM-DD. */
function tomorrowInBogota(): string {
  const tomorrow = new Date(Date.now() + 86_400_000);
  return tomorrow.toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
}

/**
 * Aviso por correo a todos los negocios de que, desde una fecha, el servicio
 * exige la suscripción al día (functions/send-subscription-notice.ts).
 * Primero muestra a quién le llegaría; el envío pide confirmación.
 */
export function SubscriptionNoticeCard() {
  const [effectiveDate, setEffectiveDate] = useState(tomorrowInBogota);
  const [preview, setPreview] = useState<NoticeSummary | null>(null);
  const [loading, setLoading] = useState(false);

  async function run(dryRun: boolean) {
    setLoading(true);
    try {
      const result = await functionsClient.post<NoticeSummary>("send-subscription-notice", { effective_date: effectiveDate, dry_run: dryRun });
      setPreview(result);
      if (!dryRun) {
        const failed = result.failed?.length ?? 0;
        if (failed) toast.error(`Se enviaron ${result.sent} avisos; fallaron ${failed}: ${result.failed!.join(", ")}`);
        else toast.success(`Aviso enviado a ${result.sent} negocios.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo preparar el aviso.");
    } finally {
      setLoading(false);
    }
  }

  function send() {
    if (!preview) return;
    if (!window.confirm(`¿Enviar el aviso de cobro a ${preview.recipients.length} negocios? No se puede deshacer.`)) return;
    void run(false);
  }

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center gap-2">
        <Mail className="h-4 w-4 text-primary" />
        <h2 className="font-semibold">Aviso de cobro de suscripción</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        Correo a cada negocio: desde la fecha elegida el servicio exige la suscripción al día, con los planes y cómo pagar en línea. No
        les llega a los que ya pagaron más allá de esa fecha.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="notice-date">Cobro desde</Label>
          <Input
            id="notice-date"
            type="date"
            value={effectiveDate}
            onChange={(e) => {
              setEffectiveDate(e.target.value);
              setPreview(null);
            }}
          />
        </div>
        <Button variant="outline" disabled={loading || !effectiveDate} onClick={() => run(true)}>
          Ver destinatarios
        </Button>
        {preview?.dry_run && preview.recipients.length > 0 && (
          <Button disabled={loading} onClick={send}>
            {loading ? "Enviando…" : `Enviar a ${preview.recipients.length} negocios`}
          </Button>
        )}
      </div>
      {preview && (
        <div className="space-y-1 text-sm">
          <p className="font-medium">
            {preview.dry_run ? `Le llegaría a ${preview.recipients.length}:` : `Enviado a ${preview.sent ?? 0} de ${preview.recipients.length}:`}
          </p>
          <ul className="list-inside list-disc text-muted-foreground">
            {preview.recipients.map((r) => (
              <li key={r.email + r.name}>
                {r.name} — {r.email}
              </li>
            ))}
          </ul>
          {preview.skipped_paid.length > 0 && <p className="text-muted-foreground">Ya pagaron (no se avisa): {preview.skipped_paid.join(", ")}.</p>}
          {preview.skipped_no_email.length > 0 && (
            <p className="text-destructive">Sin correo en el perfil (no se avisa): {preview.skipped_no_email.join(", ")}.</p>
          )}
        </div>
      )}
    </div>
  );
}
