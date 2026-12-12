create table public.scanner_incubators (
  id uuid primary key default gen_random_uuid(),
  hatchery_id uuid not null references public.hatcheries(id),
  barcode text not null check (length(barcode) between 1 and 120 and barcode = btrim(barcode)),
  number text not null check (length(btrim(number)) between 1 and 120),
  machine_type text not null check (length(btrim(machine_type)) between 1 and 120),
  max_oac integer not null check (max_oac between 1 and 1000000),
  slot_count integer not null check (slot_count between 1 and 128),
  loading_type text not null check (loading_type in ('single', 'multi')),
  availability text not null default 'available' check (availability in ('available', 'cleaning')),
  unique (barcode)
);
create unique index scanner_incubator_number on public.scanner_incubators(hatchery_id, lower(btrim(number)));

create table public.scanner_incubator_cycles (
  id uuid primary key default gen_random_uuid(),
  incubator_id uuid not null references public.scanner_incubators(id),
  doc_id uuid not null references public.incubation_docs(id),
  status text not null default 'loading' check (status in ('loading', 'incubating', 'transferring', 'closed')),
  started_at timestamptz,
  started_date date,
  started_by uuid references auth.users(id),
  date_mirage date,
  date_transfert date,
  date_eclosion date,
  unique (incubator_id, doc_id),
  unique (id, incubator_id)
);

create table public.scanner_incubator_positions (
  load_id uuid primary key references public.scanner_chariot_loads(id),
  cycle_id uuid not null,
  incubator_id uuid not null,
  slot text not null,
  oac integer not null check (oac > 0),
  placed_at timestamptz not null default now(),
  placed_by uuid not null references auth.users(id),
  released_at timestamptz,
  foreign key (cycle_id, incubator_id) references public.scanner_incubator_cycles(id, incubator_id)
);
create unique index scanner_incubator_slot_occupied
  on public.scanner_incubator_positions(incubator_id, slot) where released_at is null;
create index scanner_incubator_cycle_positions on public.scanner_incubator_positions(cycle_id);

alter table public.scanner_incubators enable row level security;
alter table public.scanner_incubator_cycles enable row level security;
alter table public.scanner_incubator_positions enable row level security;
revoke all on public.scanner_incubators, public.scanner_incubator_cycles, public.scanner_incubator_positions
  from anon, authenticated;
grant select, insert, update on public.scanner_incubators, public.scanner_incubator_cycles,
  public.scanner_incubator_positions to service_role;
grant update (closed_at) on public.scanner_chariot_loads to service_role;
grant update (date_incubation, date_mirage, date_transfert, date_eclosion) on public.incubation_docs to service_role;

-- Keep the equipment namespaces disjoint, including concurrent first-time registrations.
create function public.scanner_unique_equipment_barcode() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.barcode is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.hatchery_id::text || ':' || new.barcode, 0));
  if tg_table_name = 'scanner_incubators' and exists (
    select 1 from public.scanner_chariots where hatchery_id=new.hatchery_id and barcode=new.barcode
  ) or tg_table_name = 'scanner_chariots' and exists (
    select 1 from public.scanner_incubators where hatchery_id=new.hatchery_id and barcode=new.barcode
  ) then raise exception 'Ce code-barres est déjà attribué à un autre équipement.'; end if;
  return new;
end;
$$;
revoke all on function public.scanner_unique_equipment_barcode() from public, anon, authenticated;
create trigger scanner_incubator_barcode before insert or update of barcode on public.scanner_incubators
  for each row execute function public.scanner_unique_equipment_barcode();
create trigger scanner_chariot_barcode before insert or update of barcode on public.scanner_chariots
  for each row execute function public.scanner_unique_equipment_barcode();

create function public.scanner_incubator_slots(p_type text, p_count integer)
returns text[] language sql immutable set search_path = '' as $$
  select case when lower(btrim(p_type))='biostreamer' and p_count=12 then
    array['MG1','MG2','CG1','CG2','VG1','VG2','VD1','VD2','CD1','CD2','MD1','MD2']
  else array(select 'P' || n from generate_series(1,p_count) n) end;
$$;

create function public.scanner_incubator_machine_numbers(p_hatchery uuid)
returns text[] language sql stable set search_path = '' as $$
  select coalesce(array_agg(code order by code),array[]::text[]) from (
    select distinct btrim(l.inc_machine) as code
    from public.incubation_lignes l join public.incubation_docs d on d.id=l.doc_id
    where d.hatchery_id=p_hatchery and nullif(btrim(l.inc_machine),'') is not null
      and not exists(select 1 from public.scanner_incubators m
        where m.hatchery_id=p_hatchery and lower(btrim(m.number))=lower(btrim(l.inc_machine)))
  ) numbers;
$$;

create function public.scanner_incubator_state(p_hatchery uuid, p_barcode text)
returns jsonb language sql stable set search_path = '' as $$
  with machine as (
    select * from public.scanner_incubators where hatchery_id=p_hatchery and barcode=p_barcode
  ), cycles as (
    select c.*, d.doc_number::text as doc_number
    from public.scanner_incubator_cycles c join machine m on m.id=c.incubator_id
    join public.incubation_docs d on d.id=c.doc_id where c.status <> 'closed'
  ), positions as (
    select p.*, cart.number, cart.plateau_count, cart.plateau_capacity,
      coalesce((select jsonb_agg(to_jsonb(entries) order by entries.position, entries.reception_date)
        from (
          select pt.position, l.id as lot_id, l.bon_reception_no as reception, l.reception_date,
            coalesce(nullif(btrim(l.code_rotation),''),nullif(btrim(l.rotation_code),''),l.bon_reception_no) as lot,
            sum(pt.quantity) as quantity
          from public.scanner_allocations a
          join public.scanner_allocation_plateaux pt on pt.allocation_id=a.id
          join public.triages t on t.id=a.triage_id join public.lots l on l.id=t.lot_id
          where a.load_id=p.load_id group by pt.position,l.id
        ) entries), '[]'::jsonb) as contents
    from public.scanner_incubator_positions p join cycles c on c.id=p.cycle_id
    join public.scanner_chariot_loads load on load.id=p.load_id
    join public.scanner_chariots cart on cart.id=load.chariot_id
    where p.released_at is null
  ), plans as (
    select distinct d.id,d.doc_number::text as doc_number,d.date_incubation
    from machine m join public.incubation_docs d on d.hatchery_id=m.hatchery_id
    join public.incubation_lignes l on l.doc_id=d.id and lower(btrim(l.inc_machine))=lower(btrim(m.number))
    where not exists (select 1 from public.scanner_incubator_cycles c
      where c.incubator_id=m.id and c.doc_id=d.id and c.status<>'loading')
      and (exists(select 1 from cycles c where c.doc_id=d.id and c.status='loading')
        or exists (
          select 1 from public.scanner_chariots cart
          join public.scanner_chariot_loads cl on cl.chariot_id=cart.id
          where cart.hatchery_id=m.hatchery_id and lower(btrim(cart.number))=lower(btrim(l.n_chariot))
            and cl.closed_at is null and cl.incubation_confirmed_at is null
        ))
  )
  select jsonb_build_object('machine',to_jsonb(m),
    'slots', public.scanner_incubator_slots(m.machine_type,m.slot_count),
    'cycles',coalesce((select jsonb_agg(to_jsonb(c) order by c.started_at desc nulls first) from cycles c),'[]'::jsonb),
    'positions',coalesce((select jsonb_agg(to_jsonb(p) order by p.slot) from positions p),'[]'::jsonb),
    'plans',coalesce((select jsonb_agg(to_jsonb(p) order by p.date_incubation desc) from plans p),'[]'::jsonb))
  from machine m;
$$;

create function public.scanner_incubator_load(
  p_hatchery uuid,p_barcode text,p_cart_barcode text,p_doc uuid,p_slot text,p_actor uuid
) returns void language plpgsql set search_path = '' as $$
declare
  machine public.scanner_incubators%rowtype;
  load public.scanner_chariot_loads%rowtype;
  cycle public.scanner_incubator_cycles%rowtype;
  previous public.scanner_incubator_positions%rowtype;
  cart_number text;
  new_oac bigint;
  occupied_oac bigint;
  occupied_count integer;
begin
  select * into machine from public.scanner_incubators
    where hatchery_id=p_hatchery and barcode=p_barcode for update;
  if not found then raise exception 'Incubateur introuvable.'; end if;

  select cl.* into load from public.scanner_chariot_loads cl join public.scanner_chariots c on c.id=cl.chariot_id
    where c.barcode=p_cart_barcode and c.hatchery_id=p_hatchery and cl.closed_at is null for update of cl;
  if not found then raise exception 'Chariot absent du stockage.'; end if;
  select * into previous from public.scanner_incubator_positions where load_id=load.id;
  if found then
    if previous.incubator_id=machine.id and previous.slot=p_slot and load.incubation_doc_id=p_doc then return; end if;
    raise exception 'Ce chariot est déjà affecté à un incubateur.';
  end if;
  if load.incubation_confirmed_at is not null then raise exception 'Chariot absent du stockage.'; end if;
  if machine.availability <> 'available' or exists(select 1 from public.scanner_incubator_cycles
      where incubator_id=machine.id and status='transferring') then
    raise exception 'Incubateur indisponible.';
  end if;
  if p_slot is null or not (p_slot=any(public.scanner_incubator_slots(machine.machine_type,machine.slot_count))) then
    raise exception 'Emplacement invalide.';
  end if;
  if exists(select 1 from public.scanner_incubator_positions
      where incubator_id=machine.id and slot=p_slot and released_at is null) then
    raise exception 'Cet emplacement est occupé.';
  end if;

  select * into cycle from public.scanner_incubator_cycles where incubator_id=machine.id and doc_id=p_doc;
  if found and cycle.status<>'loading' then raise exception 'Ce cycle ne peut plus être chargé.'; end if;
  if machine.loading_type='single' and exists(select 1 from public.scanner_incubator_cycles
      where incubator_id=machine.id and status<>'closed' and doc_id<>p_doc) then
    raise exception 'Un autre cycle est déjà ouvert dans cet incubateur Single Stage.';
  end if;

  select number into cart_number from public.scanner_chariots where id=load.chariot_id;
  perform 1 from public.incubation_docs where id=p_doc and hatchery_id=p_hatchery for share;
  if not found or not exists(select 1 from public.scanner_storage_plans(p_hatchery,load.id) where id=p_doc)
    or exists(select 1 from public.incubation_lignes
      where doc_id=p_doc and lower(btrim(n_chariot))=lower(btrim(cart_number))
        and lower(btrim(inc_machine)) is distinct from lower(btrim(machine.number))) then
    raise exception 'Le contenu ou l’incubateur ne correspond pas au bon.';
  end if;
  select coalesce(sum(p.quantity),0) into new_oac from public.scanner_allocations a
    join public.scanner_allocation_plateaux p on p.allocation_id=a.id where a.load_id=load.id;
  select count(*),coalesce(sum(oac),0) into occupied_count,occupied_oac
    from public.scanner_incubator_positions where incubator_id=machine.id and released_at is null;
  if new_oac<=0 or occupied_count>=machine.slot_count or new_oac+occupied_oac>machine.max_oac then
    raise exception 'La capacité de l’incubateur serait dépassée.';
  end if;

  if cycle.id is null then
    insert into public.scanner_incubator_cycles(incubator_id,doc_id)
      values(machine.id,p_doc) returning * into cycle;
  end if;
  insert into public.scanner_incubator_positions(load_id,cycle_id,incubator_id,slot,oac,placed_by)
    values(load.id,cycle.id,machine.id,p_slot,new_oac,p_actor);
  update public.scanner_chariot_loads set incubation_doc_id=p_doc,
    incubation_confirmed_at=now(),incubation_confirmed_by=p_actor where id=load.id;
end;
$$;

create function public.scanner_incubator_transition(
  p_hatchery uuid,p_barcode text,p_cycle uuid,p_action text,p_partial boolean,p_zone text,p_actor uuid
) returns void language plpgsql set search_path = '' as $$
declare
  machine public.scanner_incubators%rowtype;
  cycle public.scanner_incubator_cycles%rowtype;
  eggs bigint;
  carts integer;
  actual_started timestamptz;
  day_zero date;
begin
  select * into machine from public.scanner_incubators
    where hatchery_id=p_hatchery and barcode=p_barcode for update;
  if not found then raise exception 'Incubateur introuvable.'; end if;
  if p_action in ('available','cleaning') then
    if exists(select 1 from public.scanner_incubator_cycles where incubator_id=machine.id and status<>'closed') then
      raise exception 'Terminez les cycles actifs avant de modifier la disponibilité.';
    end if;
    update public.scanner_incubators set availability=p_action where id=machine.id;
    return;
  end if;
  select * into cycle from public.scanner_incubator_cycles where id=p_cycle and incubator_id=machine.id for update;
  if not found then raise exception 'Cycle introuvable.'; end if;
  if p_action='start' then
    if cycle.started_at is not null then return; end if;
    if cycle.status<>'loading' or machine.availability<>'available' then raise exception 'Cycle indisponible.'; end if;
    select count(*),coalesce(sum(oac),0) into carts,eggs from public.scanner_incubator_positions
      where cycle_id=cycle.id and released_at is null;
    if carts=0 then raise exception 'Chargez au moins un chariot.'; end if;
    perform 1 from public.incubation_docs where id=cycle.doc_id for update;
    if exists (
      with planned as (
        select lower(btrim(n_chariot)) as cart, triage_id, sum(oac_pris) as quantity
        from public.incubation_lignes where doc_id=cycle.doc_id
          and lower(btrim(inc_machine))=lower(btrim(machine.number))
        group by lower(btrim(n_chariot)),triage_id
      ), actual as (
        select lower(btrim(c.number)) as cart, a.triage_id, sum(pt.quantity) as quantity
        from public.scanner_incubator_positions p
        join public.scanner_chariot_loads cl on cl.id=p.load_id
        join public.scanner_chariots c on c.id=cl.chariot_id
        join public.scanner_allocations a on a.load_id=cl.id
        join public.scanner_allocation_plateaux pt on pt.allocation_id=a.id
        where p.cycle_id=cycle.id and p.released_at is null
        group by lower(btrim(c.number)),a.triage_id
      )
      select 1 from planned full join actual using(cart,triage_id)
      where planned.quantity is distinct from actual.quantity
    ) then raise exception 'Chargez tous les chariots prévus pour cet incubateur ou corrigez le bon dans Hatchery App.'; end if;
    if (carts<machine.slot_count or eggs<machine.max_oac) and p_partial is distinct from true then
      raise exception 'Confirmez le démarrage avec une charge partielle.';
    end if;
    if not exists(select 1 from pg_catalog.pg_timezone_names where name=p_zone) then
      raise exception 'Fuseau horaire invalide.';
    end if;
    actual_started := now();
    day_zero := (actual_started at time zone p_zone)::date;
    update public.scanner_incubator_cycles set status='incubating',started_at=actual_started,started_date=day_zero,started_by=p_actor,
      date_mirage=day_zero+10,date_transfert=day_zero+18,date_eclosion=day_zero+21 where id=cycle.id;
    -- The shared App header is only authoritative at this granularity for a single machine.
    if not exists(select 1 from public.incubation_lignes where doc_id=cycle.doc_id
        and lower(btrim(inc_machine)) is distinct from lower(btrim(machine.number))) then
      update public.incubation_docs set date_incubation=day_zero,date_mirage=day_zero+10,
        date_transfert=day_zero+18,date_eclosion=day_zero+21 where id=cycle.doc_id;
    end if;
  elsif p_action='transfer' then
    if cycle.status='transferring' then return; end if;
    if cycle.status<>'incubating' then raise exception 'Le cycle doit être en incubation.'; end if;
    update public.scanner_incubator_cycles set status='transferring' where id=cycle.id;
  elsif p_action='finish' then
    if cycle.status='closed' then return; end if;
    if cycle.status<>'transferring' then raise exception 'Le transfert doit être commencé.'; end if;
    update public.scanner_chariot_loads set closed_at=now() where id in (
      select load_id from public.scanner_incubator_positions where cycle_id=cycle.id and released_at is null
    );
    update public.scanner_incubator_positions set released_at=now() where cycle_id=cycle.id and released_at is null;
    update public.scanner_incubator_cycles set status='closed' where id=cycle.id;
    if not exists(select 1 from public.scanner_incubator_cycles where incubator_id=machine.id and status<>'closed') then
      update public.scanner_incubators set availability='cleaning' where id=machine.id;
    end if;
  else raise exception 'Action inconnue.';
  end if;
end;
$$;

-- Older preview builds must also record a physical slot before removing stock.
create or replace function public.scanner_confirm_incubation(
  p_hatchery_id uuid,p_load_id uuid,p_doc_id uuid,p_actor uuid
) returns void language plpgsql set search_path = '' as $$
begin
  raise exception 'Scannez d’abord l’incubateur et choisissez un emplacement.';
end;
$$;

revoke all on function public.scanner_incubator_slots(text,integer),
  public.scanner_incubator_machine_numbers(uuid),
  public.scanner_incubator_state(uuid,text),public.scanner_incubator_load(uuid,text,text,uuid,text,uuid),
  public.scanner_incubator_transition(uuid,text,uuid,text,boolean,text,uuid) from public,anon,authenticated;
grant execute on function public.scanner_incubator_slots(text,integer),
  public.scanner_incubator_machine_numbers(uuid),
  public.scanner_incubator_state(uuid,text),public.scanner_incubator_load(uuid,text,text,uuid,text,uuid),
  public.scanner_incubator_transition(uuid,text,uuid,text,boolean,text,uuid) to service_role;
