alter table public.scanner_chariots
  add column plateau_count integer not null default 32 check (plateau_count between 1 and 128),
  add column plateau_capacity integer not null default 150 check (plateau_capacity between 1 and 1000);

alter table public.scanner_allocation_plateaux
  drop constraint scanner_allocation_plateaux_position_check,
  drop constraint scanner_allocation_plateaux_quantity_check,
  add constraint scanner_allocation_plateaux_position_check check (position between 1 and 128),
  add constraint scanner_allocation_plateaux_quantity_check check (quantity between 1 and 1000);

create or replace function public.scanner_allocate_chariot(
  p_hatchery_id uuid, p_lot_id uuid, p_actor uuid, p_chariot_id uuid,
  p_request_id uuid, p_plateaux jsonb
) returns uuid language plpgsql set search_path = '' as $$
declare
  target_triage public.triages%rowtype;
  target_load uuid;
  tray_count integer;
  tray_capacity integer;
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

  select c.plateau_count, c.plateau_capacity into tray_count, tray_capacity from public.scanner_chariots c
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
    where p.key !~ '^[1-9][0-9]{0,2}$'
      or jsonb_typeof(p.value) <> 'number' or p.value::text !~ '^[1-9][0-9]{0,3}$') then
    raise exception 'Répartition par plateau invalide.';
  end if;
  if exists (select 1 from jsonb_each(p_plateaux)
    where key::integer > tray_count or value::integer > tray_capacity) then
    raise exception 'La répartition dépasse le nombre de plateaux ou leur capacité.';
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
    where proposed.value::integer + occupied.quantity > tray_capacity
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

create or replace function public.scanner_read_storage(p_hatchery_id uuid, p_barcode text default null)
returns jsonb language sql stable set search_path = '' as $$
  with plateaux as (
    select load.id as load_id, cart.number, cart.plateau_count, cart.plateau_capacity, lots.id as lot_id,
      coalesce(nullif(btrim(lots.code_rotation), ''), nullif(btrim(lots.rotation_code), ''), lots.bon_reception_no) as lot,
      lots.bon_reception_no as reception, lots.reception_date,
      p.position, sum(p.quantity) as quantity
    from public.scanner_chariot_loads load
    join public.scanner_chariots cart on cart.id = load.chariot_id
    join public.scanner_allocations a on a.load_id = load.id
    join public.scanner_allocation_plateaux p on p.allocation_id = a.id
    join public.triages t on t.id = a.triage_id
    join public.lots lots on lots.id = t.lot_id and lots.hatchery_id = cart.hatchery_id
    where cart.hatchery_id = p_hatchery_id
      and load.closed_at is null and load.incubation_confirmed_at is null
      and (p_barcode is null or cart.barcode = p_barcode)
    group by load.id, cart.number, cart.plateau_count, cart.plateau_capacity, lots.id, p.position
  ), chariots as (
    select load_id, number, plateau_count, plateau_capacity, sum(quantity) as quantity, min(reception_date) as oldest_reception,
      array_agg(distinct lot order by lot) as lots,
      jsonb_agg(
        jsonb_build_object('position', position, 'lot_id', lot_id, 'lot', lot, 'quantity', quantity,
          'reception', reception, 'reception_date', reception_date)
        order by position, reception_date, lot_id
      ) as contents
    from plateaux
    group by load_id, number, plateau_count, plateau_capacity
  )
  select jsonb_build_object(
    'hatchery', (select company_name from public.hatcheries where id = p_hatchery_id),
    'count', count(*),
    'quantity', coalesce(sum(quantity), 0),
    'chariots', coalesce(jsonb_agg(to_jsonb(chariots) order by oldest_reception, number, load_id), '[]'::jsonb)
  ) from chariots;
$$;
