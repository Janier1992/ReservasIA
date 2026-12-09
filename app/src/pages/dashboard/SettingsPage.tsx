import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, ExternalLink, Plus, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { useOrganization } from "@/hooks/useOrganization";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CURRENCY_OPTIONS } from "@/lib/currency";
import { PushNotificationsCard } from "@/components/PushNotificationsCard";
import { SubscriptionCard } from "@/components/SubscriptionCard";
import { Skeleton } from "@/components/ui/skeleton";
import { QueryErrorState } from "@/components/QueryErrorState";
import { isNonNegativeNumber, isPositiveInteger, isValidEmail, isValidMapsUrl } from "@/lib/validation";
import { businessMapsUrl } from "@/lib/location";
import type { BusinessHourPeriod, BusinessProfile } from "@/types/domain";

const DAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

export function SettingsPage() {
  const { currentOrganizationId, currentRole } = useOrganization();
  const queryClient = useQueryClient();
  const readOnly = currentRole === "staff";
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const [hours, setHours] = useState<BusinessHourPeriod[]>([]);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [copySourceDay, setCopySourceDay] = useState<number | null>(null);
  const [copyTargetDays, setCopyTargetDays] = useState<Set<number>>(new Set());

  const {
    data: profileData,
    isError: profileError,
    refetch: refetchProfile
  } = useQuery({
    queryKey: ["business-profile", currentOrganizationId],
    enabled: !!currentOrganizationId,
    queryFn: async () => {
      const { data, error } = await supabase.from("business_profiles").select("*").eq("organization_id", currentOrganizationId).single();
      if (error) throw error;
      return data as BusinessProfile;
    }
  });

  const { data: hoursData } = useQuery({
    queryKey: ["business-hours", currentOrganizationId],
    enabled: !!currentOrganizationId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("business_hour_periods")
        .select("*")
        .eq("organization_id", currentOrganizationId)
        .order("day_of_week", { ascending: true });
      if (error) throw error;
      return data as BusinessHourPeriod[];
    }
  });

  useEffect(() => setProfile(profileData ?? null), [profileData]);
  const hasLocationFields = Boolean(profileData && "maps_url" in profileData);
  // Lo guardado (no lo que se está escribiendo): es lo que ya ven los
  // clientes, y así un texto a medio escribir nunca termina en un enlace.
  const savedMapsUrl = profileData ? businessMapsUrl(profileData) : null;
  useEffect(() => setHours(hoursData ?? []), [hoursData]);

  async function saveProfile() {
    if (!profile) return;
    if (profile.email?.trim() && !isValidEmail(profile.email)) {
      toast.error("Ingresá un correo de contacto válido.");
      return;
    }
    if (profile.maps_url?.trim() && !isValidMapsUrl(profile.maps_url)) {
      toast.error("El enlace del mapa tiene que empezar con https:// (copialo desde Compartir en Google Maps).");
      return;
    }
    if (
      !isPositiveInteger(profile.reservation_duration_minutes) ||
      !isPositiveInteger(profile.slot_interval_minutes) ||
      !isNonNegativeNumber(profile.advance_booking_hours) ||
      !isPositiveInteger(profile.max_booking_days) ||
      !isNonNegativeNumber(profile.reminder_hours_before) ||
      (profile.capacity_total !== null && !isPositiveInteger(profile.capacity_total))
    ) {
      toast.error("Revisá los campos numéricos: deben ser números válidos mayores a 0.");
      return;
    }
    if (profile.deposit_enabled) {
      if (!profile.nequi_phone?.trim()) {
        toast.error("Ingresá el número de Nequi del negocio para poder pedir anticipos.");
        return;
      }
      if (!profile.deposit_percentage || profile.deposit_percentage <= 0 || profile.deposit_percentage > 100) {
        toast.error("El porcentaje del anticipo debe ser un número entre 1 y 100.");
        return;
      }
    }
    const { error } = await supabase
      .from("business_profiles")
      .update({
        name: profile.name,
        tagline: profile.tagline?.trim() || null,
        description: profile.description,
        address: profile.address?.trim() || null,
        // Indicaciones y enlace del mapa solo si la base ya tiene esas columnas
        // (migración 20261029090000): si no, guardar fallaría por completo.
        ...(hasLocationFields
          ? { address_details: profile.address_details?.trim() || null, maps_url: profile.maps_url?.trim() || null }
          : {}),
        phone: profile.phone,
        email: profile.email,
        website: profile.website,
        currency: profile.currency,
        capacity_total: profile.capacity_total,
        reservation_duration_minutes: profile.reservation_duration_minutes,
        slot_interval_minutes: profile.slot_interval_minutes,
        advance_booking_hours: profile.advance_booking_hours,
        max_booking_days: profile.max_booking_days,
        reminder_hours_before: profile.reminder_hours_before,
        cancellation_policy: profile.cancellation_policy,
        special_instructions: profile.special_instructions,
        nequi_phone: profile.nequi_phone,
        deposit_enabled: profile.deposit_enabled,
        deposit_mandatory: profile.deposit_mandatory,
        deposit_percentage: profile.deposit_percentage
      })
      .eq("organization_id", currentOrganizationId);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Configuración guardada.");
    queryClient.invalidateQueries({ queryKey: ["business-profile", currentOrganizationId] });
  }

  async function handleLogoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // permite volver a elegir el mismo archivo si hace falta reintentar
    if (!file || !currentOrganizationId) return;

    if (!file.type.startsWith("image/")) {
      toast.error("El logo debe ser una imagen.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("La imagen no puede superar 2 MB.");
      return;
    }

    setUploadingLogo(true);
    // Key fijo por organización (sin extensión): cada subida reemplaza la
    // anterior en vez de ir acumulando archivos huérfanos en el bucket.
    const logos = supabase.storage.from("business-logos");
    const logoKey = `${currentOrganizationId}/logo`;
    const { error: uploadError } = await logos.upload(logoKey, file, { upsert: true, contentType: file.type });

    if (uploadError) {
      toast.error(uploadError.message ?? "No se pudo subir el logo.");
      setUploadingLogo(false);
      return;
    }
    // La URL pública es siempre la misma: el ?v= hace que el navegador muestre el logo nuevo.
    const logoUrl = `${logos.getPublicUrl(logoKey).data.publicUrl}?v=${Date.now()}`;

    const { error: updateError } = await supabase
      .from("business_profiles")
      .update({ logo_url: logoUrl })
      .eq("organization_id", currentOrganizationId);

    setUploadingLogo(false);
    if (updateError) {
      toast.error(updateError.message);
      return;
    }

    setProfile((prev) => (prev ? { ...prev, logo_url: logoUrl } : prev));
    queryClient.invalidateQueries({ queryKey: ["business-profile", currentOrganizationId] });
    queryClient.invalidateQueries({ queryKey: ["business-branding", currentOrganizationId] });
    toast.success("Logo actualizado.");
  }

  // Los IDs de bloques horarios nuevos (todavía no guardados) se marcan con
  // este prefijo para distinguirlos de un UUID real al armar el
  // insert/update/delete en saveHours — un día puede tener varios bloques
  // horarios (mañana y tarde, con cierre por almuerzo), así que ya no
  // alcanza con actualizar cada fila por id: hay que poder agregar y
  // quitar filas también.
  function newPeriodId() {
    return `new:${crypto.randomUUID()}`;
  }
  function isNewPeriod(id: string) {
    return id.startsWith("new:");
  }

  function setDayOpen(dayOfWeek: number, open: boolean) {
    setHours((prev) => {
      const others = prev.filter((h) => h.day_of_week !== dayOfWeek);
      if (open) {
        return [
          ...others,
          { id: newPeriodId(), organization_id: currentOrganizationId ?? "", day_of_week: dayOfWeek, is_closed: false, opening_time: "09:00", closing_time: "18:00" }
        ];
      }
      // Cerrar el día colapsa todos sus bloques horarios en uno solo
      // marcado is_closed — reutiliza el id del primero que encuentre para
      // que sea un UPDATE en vez de un DELETE+INSERT innecesario.
      const existing = prev.find((h) => h.day_of_week === dayOfWeek);
      return [
        ...others,
        existing
          ? { ...existing, is_closed: true, opening_time: null, closing_time: null }
          : { id: newPeriodId(), organization_id: currentOrganizationId ?? "", day_of_week: dayOfWeek, is_closed: true, opening_time: null, closing_time: null }
      ];
    });
  }

  function addPeriod(dayOfWeek: number) {
    setHours((prev) => [
      ...prev,
      { id: newPeriodId(), organization_id: currentOrganizationId ?? "", day_of_week: dayOfWeek, is_closed: false, opening_time: "09:00", closing_time: "18:00" }
    ]);
  }

  function removePeriod(id: string) {
    setHours((prev) => prev.filter((h) => h.id !== id));
  }

  function updatePeriod(id: string, patch: Partial<Pick<BusinessHourPeriod, "opening_time" | "closing_time">>) {
    setHours((prev) => prev.map((h) => (h.id === id ? { ...h, ...patch } : h)));
  }

  async function saveHours() {
    if (!currentOrganizationId) return;

    for (const h of hours) {
      if (!h.is_closed && (!h.opening_time || !h.closing_time || h.closing_time <= h.opening_time)) {
        toast.error(`Revisá el horario de ${DAY_NAMES[h.day_of_week]}: la hora de cierre debe ser posterior a la de apertura.`);
        return;
      }
    }

    const originalById = new Map((hoursData ?? []).map((h) => [h.id, h]));
    const currentIds = new Set(hours.map((h) => h.id));

    const toDelete = (hoursData ?? []).filter((h) => !currentIds.has(h.id));
    const toInsert = hours.filter((h) => isNewPeriod(h.id));
    const toUpdate = hours.filter((h) => !isNewPeriod(h.id) && originalById.has(h.id));

    for (const h of toDelete) {
      await supabase.from("business_hour_periods").delete().eq("id", h.id);
    }
    for (const h of toUpdate) {
      await supabase
        .from("business_hour_periods")
        .update({ is_closed: h.is_closed, opening_time: h.is_closed ? null : h.opening_time, closing_time: h.is_closed ? null : h.closing_time })
        .eq("id", h.id);
    }
    if (toInsert.length > 0) {
      const { error } = await supabase.from("business_hour_periods").insert(
        toInsert.map((h) => ({
          organization_id: currentOrganizationId,
          day_of_week: h.day_of_week,
          is_closed: h.is_closed,
          opening_time: h.is_closed ? null : h.opening_time,
          closing_time: h.is_closed ? null : h.closing_time
        }))
      );
      if (error) {
        toast.error(error.message);
        return;
      }
    }

    toast.success("Horarios actualizados.");
    queryClient.invalidateQueries({ queryKey: ["business-hours", currentOrganizationId] });
  }

  function toggleCopyTargetDay(dayOfWeek: number) {
    setCopyTargetDays((prev) => {
      const next = new Set(prev);
      if (next.has(dayOfWeek)) next.delete(dayOfWeek);
      else next.add(dayOfWeek);
      return next;
    });
  }

  function applyCopyToTargetDays() {
    if (copySourceDay === null) return;
    const sourcePeriods = hours.filter((h) => h.day_of_week === copySourceDay);

    setHours((prev) => {
      const kept = prev.filter((h) => !copyTargetDays.has(h.day_of_week));
      const cloned = [...copyTargetDays].flatMap((dow) => sourcePeriods.map((p) => ({ ...p, id: newPeriodId(), day_of_week: dow })));
      return [...kept, ...cloned];
    });
    toast.success(`Horario de ${DAY_NAMES[copySourceDay]} copiado a ${copyTargetDays.size} día(s). No olvides guardar.`);
    setCopySourceDay(null);
    setCopyTargetDays(new Set());
  }

  if (profileError) {
    return <QueryErrorState onRetry={() => refetchProfile()} message="No se pudo cargar la configuración del negocio." />;
  }

  if (!profile) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-80 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold">Configuración del negocio</h1>
        <p className="text-sm text-muted-foreground">Datos operativos que usa el motor de disponibilidad y el agente.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Información general</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
              {profile.logo_url ? (
                <img src={profile.logo_url} alt={profile.name} className="h-full w-full object-cover" />
              ) : (
                <span className="text-center text-[10px] leading-tight text-muted-foreground">Sin logo</span>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="logo-upload">Logo del negocio</Label>
              <input
                id="logo-upload"
                type="file"
                accept="image/*"
                disabled={readOnly || uploadingLogo}
                onChange={handleLogoChange}
                className="block text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-primary-foreground file:hover:opacity-90 disabled:opacity-60"
              />
              <p className="text-xs text-muted-foreground">
                Reemplaza el ícono y el nombre "ReservasIA" del menú por el logo y el nombre de tu negocio. PNG o JPG,
                máx. 2&nbsp;MB.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Nombre</Label>
              <Input disabled={readOnly} value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Teléfono</Label>
              <Input disabled={readOnly} value={profile.phone ?? ""} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Correo de contacto</Label>
            <Input
              type="email"
              disabled={readOnly}
              value={profile.email ?? ""}
              onChange={(e) => setProfile({ ...profile, email: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              Correo público del negocio (ej: para que te contacten clientes). Es distinto del correo con el que iniciás sesión.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label>Moneda</Label>
            <Select
              disabled={readOnly}
              value={profile.currency}
              onValueChange={(currency) => setProfile({ ...profile, currency })}
            >
              <SelectTrigger className="w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CURRENCY_OPTIONS.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Moneda en la que se muestran y guardan los precios de tus servicios.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="settings-tagline">Eslogan</Label>
            <Input
              id="settings-tagline"
              disabled={readOnly}
              maxLength={90}
              placeholder="Ej: El sabor que te hace volver"
              value={profile.tagline ?? ""}
              onChange={(e) => setProfile({ ...profile, tagline: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">Frase corta que aparece debajo del nombre y el logo en los correos que reciben tus clientes.</p>
          </div>
          <div className="space-y-1.5">
            <Label>Descripción</Label>
            <Textarea
              disabled={readOnly}
              value={profile.description ?? ""}
              onChange={(e) => setProfile({ ...profile, description: e.target.value })}
            />
          </div>
          <div className="space-y-3 rounded-lg border border-border p-4">
            <div>
              <p className="text-sm font-medium">Ubicación</p>
              <p className="text-xs text-muted-foreground">
                El agente la comparte cuando un cliente pregunta cómo llegar y al confirmarle una reserva. También sale en tu página de
                reservas y en el correo de confirmación.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="settings-address">Dirección</Label>
              <Input
                id="settings-address"
                disabled={readOnly}
                placeholder="Ej: Calle 10 # 43-12, El Poblado, Medellín"
                value={profile.address ?? ""}
                onChange={(e) => setProfile({ ...profile, address: e.target.value })}
              />
            </div>
            {hasLocationFields ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="settings-address-details">Indicaciones para llegar</Label>
                  <Input
                    id="settings-address-details"
                    disabled={readOnly}
                    maxLength={200}
                    placeholder="Ej: Local 3, segundo piso, frente al parque"
                    value={profile.address_details ?? ""}
                    onChange={(e) => setProfile({ ...profile, address_details: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="settings-maps-url">Enlace de Google Maps (opcional)</Label>
                  <Input
                    id="settings-maps-url"
                    type="url"
                    inputMode="url"
                    disabled={readOnly}
                    maxLength={500}
                    placeholder="https://maps.app.goo.gl/..."
                    value={profile.maps_url ?? ""}
                    onChange={(e) => setProfile({ ...profile, maps_url: e.target.value })}
                  />
                  <p className="text-xs text-muted-foreground">
                    En Google Maps buscá tu negocio, tocá <strong>Compartir</strong> y <strong>Copiar enlace</strong>. Así el cliente llega al punto exacto.
                    Si lo dejás vacío, se usa una búsqueda con la dirección.
                  </p>
                </div>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                Las indicaciones y el enlace de Google Maps se activan cuando se aplique la actualización de la base de datos.
              </p>
            )}
            {savedMapsUrl && (
              <a
                href={savedMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
              >
                <ExternalLink className="h-4 w-4" /> Ver en el mapa lo que ve el cliente (lo guardado)
              </a>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Política de cancelación</Label>
            <Textarea
              disabled={readOnly}
              value={profile.cancellation_policy ?? ""}
              onChange={(e) => setProfile({ ...profile, cancellation_policy: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1.5">
              <Label>Duración por defecto (min)</Label>
              <Input
                type="number"
                disabled={readOnly}
                value={profile.reservation_duration_minutes}
                onChange={(e) => setProfile({ ...profile, reservation_duration_minutes: Number(e.target.value) })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Intervalo de slots (min)</Label>
              <Input
                type="number"
                disabled={readOnly}
                value={profile.slot_interval_minutes}
                onChange={(e) => setProfile({ ...profile, slot_interval_minutes: Number(e.target.value) })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Anticipación mínima (horas)</Label>
              <Input
                type="number"
                disabled={readOnly}
                value={profile.advance_booking_hours}
                onChange={(e) => setProfile({ ...profile, advance_booking_hours: Number(e.target.value) })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Máximo días a futuro</Label>
              <Input
                type="number"
                disabled={readOnly}
                value={profile.max_booking_days}
                onChange={(e) => setProfile({ ...profile, max_booking_days: Number(e.target.value) })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Recordatorio automático (horas antes)</Label>
              <Input
                type="number"
                min={0}
                disabled={readOnly}
                value={profile.reminder_hours_before}
                onChange={(e) => setProfile({ ...profile, reminder_hours_before: Number(e.target.value) })}
              />
              <p className="text-xs text-muted-foreground">0 desactiva el recordatorio.</p>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Capacidad total (dejalo vacío si usás recursos individuales)</Label>
            <Input
              type="number"
              disabled={readOnly}
              value={profile.capacity_total ?? ""}
              onChange={(e) => setProfile({ ...profile, capacity_total: e.target.value ? Number(e.target.value) : null })}
            />
          </div>
          {!readOnly && <Button onClick={saveProfile}>Guardar</Button>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Pagos con Nequi</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Si lo activás, el agente puede pedirle al cliente un anticipo por Nequi antes de confirmar una reserva. El cliente manda la foto del
            comprobante por el mismo chat, y alguien del negocio confirma el pago desde el Inbox: el agente nunca confirma un pago por su cuenta.
          </p>
          <div className="flex items-center gap-3 rounded-md border border-border p-3">
            <Switch
              disabled={readOnly}
              checked={profile.deposit_enabled}
              onCheckedChange={(checked) => setProfile({ ...profile, deposit_enabled: checked })}
            />
            <span className="text-sm font-medium">Pedir anticipo por Nequi</span>
          </div>
          {profile.deposit_enabled && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Número de Nequi</Label>
                  <Input
                    disabled={readOnly}
                    value={profile.nequi_phone ?? ""}
                    placeholder="3001234567"
                    onChange={(e) => setProfile({ ...profile, nequi_phone: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Porcentaje del anticipo</Label>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    disabled={readOnly}
                    value={profile.deposit_percentage ?? ""}
                    onChange={(e) => setProfile({ ...profile, deposit_percentage: e.target.value ? Number(e.target.value) : null })}
                  />
                </div>
              </div>
              <div className="flex items-center gap-3 rounded-md border border-border p-3">
                <Switch
                  disabled={readOnly}
                  checked={profile.deposit_mandatory}
                  onCheckedChange={(checked) => setProfile({ ...profile, deposit_mandatory: checked })}
                />
                <div>
                  <span className="text-sm font-medium">Anticipo obligatorio</span>
                  <p className="text-xs text-muted-foreground">
                    Si lo apagás, el cliente puede elegir entre pagar el anticipo por Nequi o pagar todo en el sitio.
                  </p>
                </div>
              </div>
            </div>
          )}
          {!readOnly && <Button onClick={saveProfile}>Guardar</Button>}
        </CardContent>
      </Card>

      {currentOrganizationId && <SubscriptionCard organizationId={currentOrganizationId} />}

      {currentOrganizationId && <PushNotificationsCard organizationId={currentOrganizationId} />}

      <Card>
        <CardHeader>
          <CardTitle>Horarios</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Podés agregar más de un bloque horario por día (ej. mañana y tarde, con cierre por almuerzo).
          </p>
          {DAY_NAMES.map((dayName, dayOfWeek) => {
            const dayPeriods = hours
              .filter((h) => h.day_of_week === dayOfWeek)
              .sort((a, b) => (a.opening_time ?? "").localeCompare(b.opening_time ?? ""));
            const openPeriods = dayPeriods.filter((p) => !p.is_closed);
            const isOpen = openPeriods.length > 0;

            return (
              <div key={dayOfWeek} className="space-y-2 rounded-md border border-border p-2">
                <div className="flex items-center gap-3">
                  <span className="w-24 text-sm font-medium">{dayName}</span>
                  <Switch disabled={readOnly} checked={isOpen} onCheckedChange={(checked) => setDayOpen(dayOfWeek, checked)} />
                  {!isOpen && <span className="text-sm text-muted-foreground">Cerrado</span>}
                  {!readOnly && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-auto"
                      onClick={() => {
                        setCopySourceDay(dayOfWeek);
                        setCopyTargetDays(new Set());
                      }}
                      title={`Copiar el horario de ${dayName} a otros días`}
                      aria-label={`Copiar el horario de ${dayName} a otros días`}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                {isOpen && (
                  <div className="ml-0 space-y-2 sm:ml-24">
                    {openPeriods.map((period) => (
                      <div key={period.id} className="flex items-center gap-2">
                        <Input
                          type="time"
                          className="w-28"
                          disabled={readOnly}
                          value={period.opening_time?.slice(0, 5) ?? ""}
                          onChange={(e) => updatePeriod(period.id, { opening_time: e.target.value })}
                        />
                        <span className="text-sm text-muted-foreground">a</span>
                        <Input
                          type="time"
                          className="w-28"
                          disabled={readOnly}
                          value={period.closing_time?.slice(0, 5) ?? ""}
                          onChange={(e) => updatePeriod(period.id, { closing_time: e.target.value })}
                        />
                        {!readOnly && openPeriods.length > 1 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => removePeriod(period.id)}
                            title="Quitar este bloque horario"
                            aria-label="Quitar este bloque horario"
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        )}
                      </div>
                    ))}
                    {!readOnly && (
                      <Button variant="outline" size="sm" onClick={() => addPeriod(dayOfWeek)}>
                        <Plus className="h-4 w-4" /> Agregar horario
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {!readOnly && <Button onClick={saveHours}>Guardar horarios</Button>}
        </CardContent>
      </Card>

      <Dialog open={copySourceDay !== null} onOpenChange={(open) => !open && setCopySourceDay(null)}>
        <DialogContent>
          {copySourceDay !== null &&
            (() => {
              const sourcePeriods = hours
                .filter((h) => h.day_of_week === copySourceDay)
                .sort((a, b) => (a.opening_time ?? "").localeCompare(b.opening_time ?? ""));
              const sourceOpenPeriods = sourcePeriods.filter((p) => !p.is_closed);
              return (
                <>
                  <DialogHeader>
                    <DialogTitle>Copiar horario de {DAY_NAMES[copySourceDay]}</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      {sourceOpenPeriods.length === 0
                        ? "Cerrado"
                        : sourceOpenPeriods.map((p) => `${p.opening_time?.slice(0, 5)} a ${p.closing_time?.slice(0, 5)}`).join(", ")}
                      . Elegí a qué días aplicarlo:
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {DAY_NAMES.map(
                        (dayName, dayOfWeek) =>
                          dayOfWeek !== copySourceDay && (
                            <label key={dayOfWeek} className="flex items-center gap-2 rounded-md border border-border p-2 text-sm">
                              <input type="checkbox" checked={copyTargetDays.has(dayOfWeek)} onChange={() => toggleCopyTargetDay(dayOfWeek)} />
                              {dayName}
                            </label>
                          )
                      )}
                    </div>
                    <Button onClick={applyCopyToTargetDays} disabled={copyTargetDays.size === 0}>
                      Aplicar a {copyTargetDays.size || ""} día(s)
                    </Button>
                  </div>
                </>
              );
            })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}
