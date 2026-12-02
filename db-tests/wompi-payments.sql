-- ============================================================
-- Pagos en línea de la suscripción (Wompi): el server aplica cada
-- transacción una sola vez, valida el monto, y ni el negocio ni soporte
-- pueden fabricar o confirmar un pago en línea. Transacción revertida.
-- Usuarios: ...0001 dueño de A, ...000a soporte.
-- ============================================================
\set QUIET on
begin;
set local role postgres;
insert into public.organizations (id, name, slug, business_type, timezone, status, subscription_expires_at) values
  ('11111111-aaaa-0000-0000-000000000001', 'Barbería A', 'barberia-a-wompi', 'barbershop', 'America/Bogota', 'suspended', now() - interval '3 days');
insert into public.organization_members (organization_id, user_id, role) values
  ('11111111-aaaa-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'owner');
insert into public.support_staff (user_id, role) values ('00000000-0000-0000-0000-00000000000a', 'admin') on conflict do nothing;
insert into public.subscription_payments (id, organization_id, submitted_by, provider, reference, months, amount_in_cents, amount, note) values
  ('77777777-0000-0000-0000-000000000001', '11111111-aaaa-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'wompi', 'RIA-1', 1, 17850000, 178500, 'Mensualidad (1 mes)'),
  ('77777777-0000-0000-0000-000000000002', '11111111-aaaa-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'wompi', 'RIA-2', 12, 178500000, 1785000, 'Plan anual (12 meses)'),
  ('77777777-0000-0000-0000-000000000003', '11111111-aaaa-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'wompi', 'RIA-3', 1, 17850000, 178500, 'Mensualidad (1 mes)'),
  ('77777777-0000-0000-0000-000000000004', '11111111-aaaa-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'wompi', 'RIA-4', 1, 17850000, 178500, 'Mensualidad (1 mes)');

do $$ declare r jsonb; again jsonb; v_status text; v_expires timestamptz; begin
  r := public.apply_online_subscription_payment('RIA-1', 'tx-1', 'APPROVED', 17850000);
  select status, subscription_expires_at into v_status, v_expires from public.organizations where id = '11111111-aaaa-0000-0000-000000000001';
  if r ->> 'result' <> 'confirmed' or v_status <> 'active' then raise exception 'FAIL: pago aprobado no reactivó (%, %)', r, v_status; end if;
  if v_expires < now() + interval '29 days' or v_expires > now() + interval '31 days' then
    raise exception 'FAIL: un mes vencido debe contar desde hoy (%)', v_expires;
  end if;
  again := public.apply_online_subscription_payment('RIA-1', 'tx-1', 'APPROVED', 17850000);
  if again ->> 'result' <> 'already_processed' then raise exception 'FAIL: el reintento de Wompi volvió a aplicar el pago (%)', again; end if;
  if (select subscription_expires_at from public.organizations where id = '11111111-aaaa-0000-0000-000000000001') <> v_expires then
    raise exception 'FAIL: el reintento extendió el vencimiento otra vez';
  end if;
  if (r ->> 'receipt_number') is null or (select receipt_number from public.subscription_payments where reference = 'RIA-1') <> (r ->> 'receipt_number')::bigint then
    raise exception 'FAIL: el pago confirmado no recibió número de comprobante (%)', r;
  end if;
  if (select receipt_number from public.subscription_payments where reference = 'RIA-1') is distinct from (r ->> 'receipt_number')::bigint then
    raise exception 'FAIL: el reintento cambió el número de comprobante';
  end if;
  raise notice 'OK: el pago aprobado reactiva y suma un mes, una sola vez';
end $$;

do $$ declare before timestamptz; r jsonb; begin
  select subscription_expires_at into before from public.organizations where id = '11111111-aaaa-0000-0000-000000000001';
  r := public.apply_online_subscription_payment('RIA-2', 'tx-2', 'APPROVED', 100000);
  if r ->> 'result' <> 'amount_mismatch' then raise exception 'FAIL: monto distinto no detectado (%)', r; end if;
  if (select status from public.subscription_payments where reference = 'RIA-2') <> 'rejected' then raise exception 'FAIL: monto distinto debería quedar rechazado'; end if;
  if (select subscription_expires_at from public.organizations where id = '11111111-aaaa-0000-0000-000000000001') <> before then
    raise exception 'FAIL: un monto distinto extendió el vencimiento';
  end if;
  raise notice 'OK: un monto distinto al firmado no activa nada';
end $$;

do $$ declare r jsonb; begin
  r := public.apply_online_subscription_payment('RIA-3', 'tx-3', 'DECLINED', 17850000);
  if r ->> 'result' <> 'rejected' or (select provider_status from public.subscription_payments where reference = 'RIA-3') <> 'DECLINED' then
    raise exception 'FAIL: pago rechazado mal registrado (%)', r;
  end if;
  if public.apply_online_subscription_payment('RIA-nada', 'tx', 'APPROVED', 1) ->> 'result' <> 'not_found' then
    raise exception 'FAIL: referencia desconocida';
  end if;
  if (select receipt_number from public.subscription_payments where reference in ('RIA-2', 'RIA-3') and receipt_number is not null limit 1) is not null then
    raise exception 'FAIL: un pago no confirmado recibió número de comprobante';
  end if;
  raise notice 'OK: rechazados y referencias desconocidas no tocan la suscripción';
end $$;

-- El dueño no puede crear pagos en línea ni pagos ya confirmados.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  begin
    insert into public.subscription_payments (organization_id, submitted_by, provider, reference, months, amount_in_cents)
      values ('11111111-aaaa-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'wompi', 'RIA-falso', 12, 100);
    raise exception 'FAIL: el negocio creó un pago en línea';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.subscription_payments (organization_id, submitted_by, receipt_storage_path, status)
      values ('11111111-aaaa-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'x/y.png', 'confirmed');
    raise exception 'FAIL: el negocio creó un pago ya confirmado';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.subscription_payments (organization_id, submitted_by, receipt_storage_path, receipt_number)
      values ('11111111-aaaa-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'x/y.png', 999);
    raise exception 'FAIL: el negocio se reservó un número de comprobante';
  exception when insufficient_privilege then null; end;
  insert into public.subscription_payments (organization_id, submitted_by, receipt_storage_path)
    values ('11111111-aaaa-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'x/y.png');
  begin
    perform public.apply_online_subscription_payment('RIA-4', 'tx-4', 'APPROVED', 17850000);
    raise exception 'FAIL: un usuario de la app aplicó un pago en línea';
  exception when insufficient_privilege then null; end;
  raise notice 'OK: el negocio solo reporta pagos manuales pendientes';
end $$;

-- Soporte no confirma pagos en línea a mano.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  begin
    update public.subscription_payments set status = 'confirmed' where reference = 'RIA-4';
    raise exception 'FAIL: soporte confirmó a mano un pago en línea';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  raise notice 'OK: los pagos en línea solo los confirma Wompi';
end $$;

rollback;
