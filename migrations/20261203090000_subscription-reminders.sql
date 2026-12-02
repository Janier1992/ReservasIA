-- ============================================================
-- Recordatorios automáticos de la suscripción por correo.
--
-- El server (services/subscription/subscriptionReminders.ts) avisa a cada
-- negocio 5 días antes del vencimiento, 1 día antes y cuando la cuenta
-- queda suspendida. Esta tabla registra qué aviso ya salió para cada
-- vencimiento, así cada uno se manda una sola vez aunque la tarea corra
-- cada hora. Cuando el negocio paga, cambia el vencimiento (period_end) y
-- el ciclo de avisos empieza de nuevo.
-- ============================================================

create table if not exists public.subscription_reminders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('expiring_5d', 'expiring_1d', 'suspended')),
  period_end timestamptz not null,
  sent_at timestamptz not null default now(),
  constraint uq_subscription_reminders unique (organization_id, kind, period_end)
);

alter table public.subscription_reminders enable row level security;
-- Sin políticas: nadie de la app la lee ni escribe; solo la función de abajo.

-- Reserva el aviso: true si todavía no se había mandado (y queda
-- registrado), false si ya salió. Solo el server.
create or replace function public.claim_subscription_reminder(p_organization_id uuid, p_kind text, p_period_end timestamptz)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_id uuid;
begin
  if not public.is_backend_caller() then
    raise exception 'Solo el server registra recordatorios de suscripción' using errcode = '42501';
  end if;
  insert into public.subscription_reminders (organization_id, kind, period_end)
  values (p_organization_id, p_kind, p_period_end)
  on conflict on constraint uq_subscription_reminders do nothing
  returning id into v_id;
  return v_id is not null;
end;
$$;

revoke all on function public.claim_subscription_reminder(uuid, text, timestamptz) from public;
grant execute on function public.claim_subscription_reminder(uuid, text, timestamptz) to authenticated;
