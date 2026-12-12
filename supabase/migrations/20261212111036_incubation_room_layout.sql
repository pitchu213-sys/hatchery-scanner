create table public.scanner_incubation_room_layouts (
  hatchery_id uuid primary key references public.hatcheries(id),
  revision integer not null default 1,
  columns integer not null check (columns between 1 and 20),
  rows integer not null check (rows between 1 and 20),
  tiles jsonb not null check (jsonb_typeof(tiles)='array'),
  updated_by uuid not null references auth.users(id)
);

alter table public.scanner_incubation_room_layouts enable row level security;
revoke all on public.scanner_incubation_room_layouts from anon,authenticated;
grant select,insert,update on public.scanner_incubation_room_layouts to service_role;

create function public.scanner_incubation_room(p_hatchery uuid)
returns jsonb language sql stable set search_path = '' as $$
  with cycles as (
    select c.incubator_id,
      bool_or(c.status='loading') as loading,
      bool_or(c.status='incubating') as incubating,
      bool_or(c.status='transferring') as transferring,
      array_agg(distinct c.started_date order by c.started_date)
        filter(where c.started_date is not null) as start_dates
    from public.scanner_incubator_cycles c join public.scanner_incubators i on i.id=c.incubator_id
    where i.hatchery_id=p_hatchery and c.status<>'closed'
    group by c.incubator_id
  ), loads as (
    select p.incubator_id,count(*) as carts,sum(p.oac) as oac
    from public.scanner_incubator_positions p join public.scanner_incubators i on i.id=p.incubator_id
    where i.hatchery_id=p_hatchery and p.released_at is null
    group by p.incubator_id
  ), machines as (
    select i.id,i.barcode,i.number,i.machine_type,i.max_oac,i.slot_count,
      coalesce(l.carts,0) as carts,coalesce(l.oac,0) as oac,
      coalesce(c.start_dates,array[]::date[]) as start_dates,
      case when i.availability='cleaning' then 'cleaning'
        when c.transferring then 'transferring' when c.loading then 'loading'
        when c.incubating then 'incubating' else 'available' end as status,
      coalesce(c.loading or c.incubating or c.transferring,false) as active
    from public.scanner_incubators i left join cycles c on c.incubator_id=i.id
    left join loads l on l.incubator_id=i.id where i.hatchery_id=p_hatchery
  )
  select jsonb_build_object(
    'layout', (select jsonb_build_object('revision',revision,'columns',columns,'rows',rows,'tiles',tiles)
      from public.scanner_incubation_room_layouts where hatchery_id=p_hatchery),
    'machines', coalesce(jsonb_agg(to_jsonb(machines) order by number,id),'[]'::jsonb),
    'count',count(*),'oac',coalesce(sum(oac),0),
    'available',count(*) filter(where status='available'),
    'active',count(*) filter(where active)
  ) from machines;
$$;

create function public.scanner_save_incubation_room(
  p_hatchery uuid,p_actor uuid,p_revision integer,p_columns integer,p_rows integer,p_tiles jsonb
) returns integer language plpgsql set search_path = '' as $$
declare
  revision_now integer;
begin
  if not exists(select 1 from public.profiles
      where user_id=p_actor and role='super_admin' and (hatchery_id is null or hatchery_id=p_hatchery)) then
    raise exception 'Vous ne pouvez pas modifier le plan de cette salle.' using errcode='42501';
  end if;
  if p_columns is null or p_columns not between 1 and 20 or p_rows is null or p_rows not between 1 and 20
    or jsonb_typeof(p_tiles) is distinct from 'array' then
    raise exception 'Dimensions de la salle invalides.';
  end if;
  if jsonb_array_length(p_tiles)>p_columns*p_rows then raise exception 'Trop d’emplacements.'; end if;
  if exists(
    select 1 from jsonb_to_recordset(p_tiles) t(x integer,y integer,kind text,machine_id uuid)
    where x is null or x not between 1 and p_columns or y is null or y not between 1 and p_rows
      or kind is null or kind not in ('aisle','door','incubator')
      or (kind='incubator' and not exists(select 1 from public.scanner_incubators
        where id=t.machine_id and hatchery_id=p_hatchery))
      or (kind<>'incubator' and machine_id is not null)
  ) then raise exception 'Emplacement ou incubateur invalide.'; end if;
  if exists(select 1 from jsonb_to_recordset(p_tiles) t(x integer,y integer) group by x,y having count(*)>1)
    or exists(select 1 from jsonb_to_recordset(p_tiles) t(machine_id uuid)
      where machine_id is not null group by machine_id having count(*)>1) then
    raise exception 'Un emplacement ou incubateur est répété.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('scanner-room:'||p_hatchery::text,0));
  select revision into revision_now from public.scanner_incubation_room_layouts where hatchery_id=p_hatchery;
  if coalesce(revision_now,0) is distinct from p_revision then
    raise exception 'Le plan a changé. Actualisez avant de modifier.' using errcode='40001';
  end if;
  insert into public.scanner_incubation_room_layouts(hatchery_id,columns,rows,tiles,updated_by)
  values(p_hatchery,p_columns,p_rows,p_tiles,p_actor)
  on conflict(hatchery_id) do update set columns=excluded.columns,rows=excluded.rows,
    tiles=excluded.tiles,updated_by=excluded.updated_by,
    revision=public.scanner_incubation_room_layouts.revision+1
  returning revision into revision_now;
  return revision_now;
end;
$$;

revoke all on function public.scanner_incubation_room(uuid),
  public.scanner_save_incubation_room(uuid,uuid,integer,integer,integer,jsonb) from public,anon,authenticated;
grant execute on function public.scanner_incubation_room(uuid),
  public.scanner_save_incubation_room(uuid,uuid,integer,integer,integer,jsonb) to service_role;
