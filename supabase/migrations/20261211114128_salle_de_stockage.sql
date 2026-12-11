alter table public.scanner_chariot_loads
  add column incubation_doc_id uuid references public.incubation_docs(id),
  add column incubation_confirmed_at timestamptz,
  add column incubation_confirmed_by uuid references auth.users(id),
  add constraint scanner_load_incubation_confirmation check (
    (incubation_doc_id is null and incubation_confirmed_at is null and incubation_confirmed_by is null)
    or (incubation_doc_id is not null and incubation_confirmed_at is not null and incubation_confirmed_by is not null)
  );

create unique index scanner_incubation_confirmation_once
  on public.scanner_chariot_loads (chariot_id, incubation_doc_id)
  where incubation_doc_id is not null;

-- Serialization with confirmation also protects an allocation submitted from a previously opened screen.
create function public.scanner_require_stock_load() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.scanner_chariot_loads
    where id = new.load_id and closed_at is null and incubation_confirmed_at is null for update;
  if not found then raise exception 'Ce chariot n’est plus disponible au stockage.'; end if;
  return new;
end;
$$;

revoke all on function public.scanner_require_stock_load() from public, anon, authenticated;
create trigger scanner_allocation_requires_stock
  before insert on public.scanner_allocations
  for each row execute function public.scanner_require_stock_load();

create function public.scanner_read_storage(p_hatchery_id uuid, p_barcode text default null)
returns jsonb language sql stable set search_path = '' as $$
  with plateaux as (
    select load.id as load_id, cart.number, lots.id as lot_id,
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
    group by load.id, cart.number, lots.id, p.position
  ), chariots as (
    select load_id, number, sum(quantity) as quantity, min(reception_date) as oldest_reception,
      array_agg(distinct lot order by lot) as lots,
      jsonb_agg(
        jsonb_build_object('position', position, 'lot_id', lot_id, 'lot', lot, 'quantity', quantity,
          'reception', reception, 'reception_date', reception_date)
        order by position, reception_date, lot_id
      ) as contents
    from plateaux
    group by load_id, number
  )
  select jsonb_build_object(
    'hatchery', (select company_name from public.hatcheries where id = p_hatchery_id),
    'count', count(*),
    'quantity', coalesce(sum(quantity), 0),
    'chariots', coalesce(jsonb_agg(to_jsonb(chariots) order by oldest_reception, number, load_id), '[]'::jsonb)
  ) from chariots;
$$;

-- A plan must match the number and every triage quantity of the physical load.
create function public.scanner_storage_plans(p_hatchery_id uuid, p_load_id uuid)
returns table(id uuid, doc_number text, date_incubation date, machine text)
language sql stable set search_path = '' as $$
  with cart as (
    select c.id, c.number
    from public.scanner_chariot_loads l
    join public.scanner_chariots c on c.id = l.chariot_id
    where l.id = p_load_id and c.hatchery_id = p_hatchery_id
      and l.closed_at is null and l.incubation_confirmed_at is null
  ), assigned as (
    select a.triage_id, sum(p.quantity) as quantity
    from public.scanner_allocations a
    join public.scanner_allocation_plateaux p on p.allocation_id = a.id
    where a.load_id = p_load_id and exists (select 1 from cart)
    group by a.triage_id
  ), planned as (
    select d.id, d.doc_number, d.date_incubation, lines.triage_id,
      sum(lines.oac_pris) as quantity,
      string_agg(distinct nullif(btrim(lines.inc_machine), ''), ', ') as machines
    from cart
    join public.incubation_lignes lines on lower(btrim(lines.n_chariot)) = lower(cart.number)
    join public.incubation_docs d on d.id = lines.doc_id and d.hatchery_id = p_hatchery_id
    where not exists (
      select 1 from public.scanner_chariot_loads prior
      where prior.chariot_id = cart.id and prior.incubation_doc_id = d.id
    )
    group by d.id, lines.triage_id
  )
  select p.id, p.doc_number::text, p.date_incubation,
    string_agg(distinct p.machines, ', ' order by p.machines)
  from planned p
  left join assigned a on a.triage_id = p.triage_id
  group by p.id, p.doc_number, p.date_incubation
  having count(*) = (select count(*) from assigned)
    and bool_and(a.quantity is not null and a.quantity = p.quantity)
  order by p.date_incubation, p.doc_number;
$$;

create function public.scanner_confirm_incubation(
  p_hatchery_id uuid, p_load_id uuid, p_doc_id uuid, p_actor uuid
) returns void language plpgsql set search_path = '' as $$
declare
  selected_load public.scanner_chariot_loads%rowtype;
begin
  select l.* into selected_load from public.scanner_chariot_loads l
  join public.scanner_chariots c on c.id = l.chariot_id
  where l.id = p_load_id and c.hatchery_id = p_hatchery_id and l.closed_at is null for update of l;
  if not found then raise exception 'Chariot introuvable.'; end if;
  if selected_load.incubation_doc_id = p_doc_id then return; end if;
  if selected_load.incubation_confirmed_at is not null then
    raise exception 'Ce chariot est déjà en incubation.';
  end if;

  perform 1 from public.incubation_docs where id = p_doc_id and hatchery_id = p_hatchery_id for share;
  if not found or not exists (
    select 1 from public.scanner_storage_plans(p_hatchery_id, p_load_id) where id = p_doc_id
  ) then
    raise exception 'Le bon d’incubation ne correspond plus au contenu du chariot.';
  end if;

  update public.scanner_chariot_loads
  set incubation_doc_id = p_doc_id, incubation_confirmed_at = now(), incubation_confirmed_by = p_actor
  where id = p_load_id;
end;
$$;

grant update (incubation_doc_id, incubation_confirmed_at, incubation_confirmed_by)
  on public.scanner_chariot_loads to service_role;
revoke all on function public.scanner_read_storage(uuid, text) from public, anon, authenticated;
revoke all on function public.scanner_storage_plans(uuid, uuid) from public, anon, authenticated;
revoke all on function public.scanner_confirm_incubation(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.scanner_read_storage(uuid, text) to service_role;
grant execute on function public.scanner_storage_plans(uuid, uuid) to service_role;
grant execute on function public.scanner_confirm_incubation(uuid, uuid, uuid, uuid) to service_role;
