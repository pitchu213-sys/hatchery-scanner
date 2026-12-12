-- Apply to the Supabase project shared by Hatchery App and Hatchery Scanner.
create table public.scanner_chariots (
  id uuid primary key default gen_random_uuid(),
  hatchery_id uuid not null references public.hatcheries(id),
  number text not null check (length(number) between 1 and 120 and number = btrim(number)),
  barcode text check (length(barcode) between 1 and 120 and barcode = btrim(barcode)),
  unique (hatchery_id, number),
  unique (hatchery_id, barcode)
);

create table public.scanner_chariot_loads (
  id uuid primary key default gen_random_uuid(),
  chariot_id uuid not null references public.scanner_chariots(id),
  closed_at timestamptz
);

create unique index scanner_chariot_active_load
  on public.scanner_chariot_loads (chariot_id) where closed_at is null;

create table public.scanner_allocations (
  id uuid primary key,
  load_id uuid not null references public.scanner_chariot_loads(id),
  triage_id uuid not null references public.triages(id),
  created_by uuid not null references auth.users(id)
);

create index scanner_allocations_by_triage on public.scanner_allocations (triage_id);
create index scanner_allocations_by_load on public.scanner_allocations (load_id);

create table public.scanner_allocation_plateaux (
  allocation_id uuid not null references public.scanner_allocations(id),
  position integer not null check (position between 1 and 32),
  quantity integer not null check (quantity between 1 and 150),
  primary key (allocation_id, position)
);

alter table public.scanner_chariots enable row level security;
alter table public.scanner_chariot_loads enable row level security;
alter table public.scanner_allocations enable row level security;
alter table public.scanner_allocation_plateaux enable row level security;

revoke all on public.scanner_chariots, public.scanner_chariot_loads,
  public.scanner_allocations, public.scanner_allocation_plateaux from anon, authenticated;
grant select, insert on public.scanner_chariots, public.scanner_chariot_loads,
  public.scanner_allocations, public.scanner_allocation_plateaux to service_role;
grant update (barcode) on public.scanner_chariots to service_role;

create function public.scanner_save_triage(
  p_hatchery_id uuid, p_lot_id uuid, p_actor uuid, p_bon text, p_date date,
  p_mouvement text, p_responsable text, p_casse integer, p_jete integer
) returns uuid language plpgsql set search_path = '' as $$
declare
  reception public.lots%rowtype;
  existing_id uuid;
  received integer;
begin
  select * into reception from public.lots
    where id = p_lot_id and hatchery_id = p_hatchery_id for update;
  if not found or reception.closed_at is not null then
    raise exception 'Réception introuvable ou clôturée.';
  end if;

  select id into existing_id from public.triages where lot_id = p_lot_id
    order by id limit 1;
  if found then return existing_id; end if;

  received := coalesce(reception.oeufs_entiers, reception.accepted_qty, 0);
  if p_date is null or p_date < reception.reception_date
    or nullif(btrim(p_bon), '') is null or nullif(btrim(p_responsable), '') is null
    or p_casse is null or p_jete is null or p_casse < 0 or p_jete < 0
    or p_casse::bigint + p_jete > received then
    raise exception 'Vérifiez les informations du triage et les quantités.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_hatchery_id::text || ':' || p_bon, 0));
  if exists (select 1 from public.triages t join public.lots l on l.id = t.lot_id
      where l.hatchery_id = p_hatchery_id and t.bon_triage = p_bon) then
    raise exception 'Ce numéro de bon de triage est déjà utilisé.';
  end if;

  insert into public.triages (lot_id, entered_by, bon_triage, triage_date,
    bon_mouvement, responsable, qte_triee, incube, casse, jete, gros, cons,
    ecart, eggs_sorted, eggs_rejected)
  values (p_lot_id, p_actor, p_bon, p_date, p_mouvement, p_responsable,
    received, received - p_casse - p_jete, p_casse, p_jete, 0, 0,
    0, received, p_casse + p_jete)
  returning id into existing_id;
  return existing_id;
end;
$$;

create function public.scanner_allocate_chariot(
  p_hatchery_id uuid, p_lot_id uuid, p_actor uuid, p_chariot_id uuid,
  p_request_id uuid, p_plateaux jsonb
) returns uuid language plpgsql set search_path = '' as $$
declare
  target_triage public.triages%rowtype;
  target_load uuid;
  allocated bigint;
  requested bigint;
  existing public.scanner_allocations%rowtype;
  existing_chariot uuid;
  existing_plateaux jsonb;
begin
  perform 1 from public.lots
    where id = p_lot_id and hatchery_id = p_hatchery_id and closed_at is null for update;
  if not found then raise exception 'Réception introuvable ou clôturée.'; end if;

  select * into target_triage from public.triages
    where lot_id = p_lot_id order by id limit 1 for update;
  if not found then raise exception 'Enregistrez d’abord le triage.'; end if;
  if (select count(*) from public.triages where lot_id = p_lot_id) <> 1 then
    raise exception 'Plusieurs triages existent pour cette réception.';
  end if;

  perform 1 from public.scanner_chariots
    where id = p_chariot_id and hatchery_id = p_hatchery_id for update;
  if not found then raise exception 'Chariot introuvable.'; end if;

  select * into existing from public.scanner_allocations where id = p_request_id;
  if found then
    select chariot_id into existing_chariot from public.scanner_chariot_loads where id = existing.load_id;
    select jsonb_object_agg(position, quantity) into existing_plateaux
      from public.scanner_allocation_plateaux where allocation_id = existing.id;
    if existing.triage_id = target_triage.id and existing_chariot = p_chariot_id
      and existing_plateaux = p_plateaux then return p_request_id; end if;
    raise exception 'Cette demande d’affectation a déjà été utilisée.';
  end if;

  if jsonb_typeof(p_plateaux) is distinct from 'object' or p_plateaux = '{}'::jsonb then
    raise exception 'Indiquez les plateaux à charger.';
  end if;
  if exists (select 1 from jsonb_each(p_plateaux) p
    where p.key !~ '^([1-9]|[12][0-9]|3[0-2])$'
      or jsonb_typeof(p.value) <> 'number' or p.value::text !~ '^[1-9][0-9]{0,2}$') then
    raise exception 'Répartition par plateau invalide.';
  end if;
  select sum(value::integer) into requested from jsonb_each(p_plateaux);
  select coalesce(sum(p.quantity), 0) into allocated
    from public.scanner_allocations a join public.scanner_allocation_plateaux p on p.allocation_id = a.id
    where a.triage_id = target_triage.id;
  if exists (select 1 from public.incubation_lignes where triage_id = target_triage.id and doc_id is not null) then
    raise exception 'Des œufs de ce triage sont déjà rattachés à un bon d’incubation.';
  end if;
  if requested + allocated > coalesce(target_triage.incube, 0) then
    raise exception 'La quantité dépasse le reste à affecter.';
  end if;

  select id into target_load from public.scanner_chariot_loads
    where chariot_id = p_chariot_id and closed_at is null;
  if not found then
    insert into public.scanner_chariot_loads (chariot_id) values (p_chariot_id)
      returning id into target_load;
  end if;

  if exists (
    select 1 from jsonb_each(p_plateaux) proposed
    left join lateral (
      select coalesce(sum(p.quantity), 0) as quantity, count(distinct a.triage_id) as reception_count,
        coalesce(bool_or(a.triage_id = target_triage.id), false) as same_reception
      from public.scanner_allocations a join public.scanner_allocation_plateaux p on p.allocation_id = a.id
      where a.load_id = target_load and p.position = proposed.key::integer
    ) occupied on true
    where proposed.value::integer + occupied.quantity > 150
      or (occupied.reception_count >= 2 and not occupied.same_reception)
  ) then
    raise exception 'Un plateau a atteint sa capacité ou contient déjà deux réceptions. Rechargez le chariot.';
  end if;

  insert into public.scanner_allocations (id, load_id, triage_id, created_by)
    values (p_request_id, target_load, target_triage.id, p_actor);
  insert into public.scanner_allocation_plateaux (allocation_id, position, quantity)
    select p_request_id, key::integer, value::integer from jsonb_each(p_plateaux);
  return p_request_id;
end;
$$;

revoke all on function public.scanner_save_triage(uuid, uuid, uuid, text, date, text, text, integer, integer)
  from public, anon, authenticated;
revoke all on function public.scanner_allocate_chariot(uuid, uuid, uuid, uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.scanner_save_triage(uuid, uuid, uuid, text, date, text, text, integer, integer)
  to service_role;
grant execute on function public.scanner_allocate_chariot(uuid, uuid, uuid, uuid, uuid, jsonb)
  to service_role;
