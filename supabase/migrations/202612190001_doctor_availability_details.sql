create or replace function public.doctor_create_availability(p_start timestamptz,p_end timestamptz,p_duration integer)
returns void language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null or public.current_role()<>'medecin' or not public.is_active_user() then raise exception 'unauthorized'; end if;
  if p_start is null or p_end is null or p_duration is null or p_start<=now() or p_end<=p_start
    or p_duration not between 10 and 240
    or (p_start at time zone 'Africa/Dakar')::date<>(p_end at time zone 'Africa/Dakar')::date
    or p_end-p_start<make_interval(mins=>p_duration) then raise exception 'invalid_range'; end if;
  perform 1 from public.doctors where id=auth.uid() for update;
  if not found then raise exception 'unauthorized'; end if;
  if exists(select 1 from public.availabilities where medecin_id=auth.uid() and status in ('actif','bloqué') and date_debut<p_end and date_fin>p_start) then raise exception 'overlapping_range'; end if;
  insert into public.availabilities(medecin_id,date_debut,date_fin,duree_creneau_min,status)
    values(auth.uid(),p_start,p_end,p_duration,'actif');
end $$;
revoke all on function public.doctor_create_availability(timestamptz,timestamptz,integer) from public,anon;
grant execute on function public.doctor_create_availability(timestamptz,timestamptz,integer) to authenticated;

-- Une modification ordinaire conserve les rendez-vous existants.
create or replace function public.doctor_edit_availability(
  p_id uuid,p_start timestamptz,p_end timestamptz,p_duration integer
) returns void language plpgsql security definer set search_path=public as $$
declare v public.availabilities%rowtype; s uuid; r record;
begin
  if auth.uid() is null or public.current_role()<>'medecin' or not public.is_active_user() then raise exception 'unauthorized'; end if;
  if p_start is null or p_end is null or p_start<=now() or p_end<=p_start or p_duration not between 10 and 240
    or (p_start at time zone 'Africa/Dakar')::date<>(p_end at time zone 'Africa/Dakar')::date
    or p_end-p_start<make_interval(mins=>p_duration) then raise exception 'invalid_range'; end if;
  select * into v from public.availabilities where id=p_id and medecin_id=auth.uid() for update;
  if not found or v.status<>'actif' then raise exception 'availability_not_found'; end if;
  select specialite_id into s from public.doctors where id=auth.uid();
  for r in select distinct date from public.appointments where specialite_id=s and date>=v.date_debut and date<v.date_fin and statut in ('confirmé','reprogrammé') order by date loop
    perform pg_advisory_xact_lock(hashtextextended(s::text||r.date::text,0));
    if mod(extract(epoch from (r.date-v.date_debut))::numeric,v.duree_creneau_min*60)=0 then raise exception 'availability_has_appointments'; end if;
  end loop;
  if exists(select 1 from public.availabilities where medecin_id=auth.uid() and id<>p_id and status in ('actif','bloqué') and date_debut<p_end and date_fin>p_start) then raise exception 'overlapping_range'; end if;
  update public.availabilities set date_debut=p_start,date_fin=p_end,duree_creneau_min=p_duration where id=p_id;
end $$;

-- Le blocage courant exige une plage sans rendez-vous. Un empêchement utilise le circuit avec motif.
create or replace function public.doctor_set_availability_open(p_id uuid,p_open boolean)
returns void language plpgsql security definer set search_path=public as $$
declare v public.availabilities%rowtype; s uuid; r record;
begin
  if auth.uid() is null or public.current_role()<>'medecin' or not public.is_active_user() then raise exception 'unauthorized'; end if;
  select * into v from public.availabilities where id=p_id and medecin_id=auth.uid() for update;
  if not found or v.date_fin<=now() or v.motif_empechement is not null or v.status not in ('actif','bloqué') then raise exception 'invalid_range'; end if;
  select specialite_id into s from public.doctors where id=auth.uid();
  for r in select distinct date from public.appointments where specialite_id=s and date>=v.date_debut and date<v.date_fin and statut in ('confirmé','reprogrammé') order by date loop
    perform pg_advisory_xact_lock(hashtextextended(s::text||r.date::text,0));
    if not p_open and mod(extract(epoch from (r.date-v.date_debut))::numeric,v.duree_creneau_min*60)=0 then raise exception 'availability_has_appointments'; end if;
  end loop;
  update public.availabilities set status=case when p_open then 'actif' else 'bloqué' end where id=p_id;
end $$;

-- Un créneau est isolé de sa plage pour que les autres horaires restent inchangés.
create or replace function public.doctor_set_slot_open(p_id uuid,p_start timestamptz,p_open boolean)
returns void language plpgsql security definer set search_path=public as $$
declare v public.availabilities%rowtype; s uuid; e timestamptz;
begin
  if auth.uid() is null or public.current_role()<>'medecin' or not public.is_active_user() then raise exception 'unauthorized'; end if;
  select * into v from public.availabilities where id=p_id and medecin_id=auth.uid() for update;
  if not found or v.motif_empechement is not null or v.status not in ('actif','bloqué') then raise exception 'invalid_range'; end if;
  e:=p_start+make_interval(mins=>v.duree_creneau_min);
  if p_start<=now() or p_start<v.date_debut or e>v.date_fin or mod(extract(epoch from (p_start-v.date_debut))::numeric,v.duree_creneau_min*60)<>0 then raise exception 'invalid_range'; end if;
  select specialite_id into s from public.doctors where id=auth.uid();
  perform pg_advisory_xact_lock(hashtextextended(s::text||p_start::text,0));
  if not p_open and exists(select 1 from public.appointments where specialite_id=s and date=p_start and statut in ('confirmé','reprogrammé')) then raise exception 'availability_has_appointments'; end if;
  if v.status=(case when p_open then 'actif' else 'bloqué' end) then return; end if;
  if v.date_debut<p_start then
    update public.availabilities set date_fin=p_start where id=p_id;
    insert into public.availabilities(medecin_id,date_debut,date_fin,duree_creneau_min,status) values(auth.uid(),p_start,e,v.duree_creneau_min,case when p_open then 'actif' else 'bloqué' end);
  else
    update public.availabilities set date_fin=e,status=case when p_open then 'actif' else 'bloqué' end where id=p_id;
  end if;
  if e<v.date_fin then
    insert into public.availabilities(medecin_id,date_debut,date_fin,duree_creneau_min,status) values(auth.uid(),e,v.date_fin,v.duree_creneau_min,v.status);
  end if;
end $$;
revoke all on function public.doctor_edit_availability(uuid,timestamptz,timestamptz,integer),public.doctor_set_availability_open(uuid,boolean),public.doctor_set_slot_open(uuid,timestamptz,boolean) from public,anon;
grant execute on function public.doctor_edit_availability(uuid,timestamptz,timestamptz,integer),public.doctor_set_availability_open(uuid,boolean),public.doctor_set_slot_open(uuid,timestamptz,boolean) to authenticated;

create or replace function public.doctor_remove_empty_availability(p_id uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  perform public.doctor_set_availability_open(p_id,false);
  delete from public.availabilities where id=p_id and medecin_id=auth.uid();
end $$;
revoke all on function public.doctor_remove_empty_availability(uuid) from public,anon;
grant execute on function public.doctor_remove_empty_availability(uuid) to authenticated;
