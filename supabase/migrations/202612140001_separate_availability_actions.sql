-- Sépare les changements ordinaires d'horaires des empêchements qui peuvent affecter
-- des rendez-vous déjà réservés. Les RPC verrouillent les mêmes créneaux que la réservation.

create or replace function public.doctor_toggle_availability(p_availability_id uuid,p_active boolean)
returns void language plpgsql security definer set search_path=public as $$
declare v_av public.availabilities%rowtype; v_specialty uuid; v_slot record;
begin
  if auth.uid() is null or public.current_role()<>'medecin' or not public.is_active_user() then raise exception 'unauthorized'; end if;
  select * into v_av from public.availabilities where id=p_availability_id and medecin_id=auth.uid() for update;
  if not found then raise exception 'availability_not_found'; end if;
  if p_active and v_av.status<>'bloqué' then raise exception 'availability_not_blocked'; end if;
  if not p_active and v_av.status<>'actif' then raise exception 'availability_not_open'; end if;
  select specialite_id into v_specialty from public.doctors where id=auth.uid();
  for v_slot in select generate_series(v_av.date_debut,v_av.date_fin-make_interval(mins=>v_av.duree_creneau_min),make_interval(mins=>v_av.duree_creneau_min)) starts_at order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(v_specialty::text||v_slot.starts_at::text,0));
  end loop;
  if not p_active and exists(select 1 from public.appointments a where a.specialite_id=v_specialty and a.date>=v_av.date_debut and a.date+make_interval(mins=>v_av.duree_creneau_min)<=v_av.date_fin and mod(extract(epoch from(a.date-v_av.date_debut))::integer,v_av.duree_creneau_min*60)=0 and a.statut in ('demandé','confirmé','reprogrammé')) then
    raise exception 'availability_has_appointments';
  end if;
  update public.availabilities set status=case when p_active then 'actif' else 'bloqué' end,motif_empechement=null where id=p_availability_id;
  insert into public.audit_log(actor_id,action,entity,entity_id,details) values(auth.uid(),case when p_active then 'réactivation disponibilité' else 'blocage planifié disponibilité' end,'disponibilite',p_availability_id::text,jsonb_build_object('statut',case when p_active then 'actif' else 'bloqué' end));
end $$;

create or replace function public.doctor_declare_availability_impediment(p_availability_id uuid,p_retire boolean,p_reason text)
returns void language plpgsql security definer set search_path=public as $$
declare v_av public.availabilities%rowtype; v_specialty uuid; v_slot record;
begin
  if auth.uid() is null or public.current_role()<>'medecin' or not public.is_active_user() then raise exception 'unauthorized'; end if;
  if coalesce(length(trim(p_reason)),0)<3 then raise exception 'impediment_reason_required'; end if;
  select * into v_av from public.availabilities where id=p_availability_id and medecin_id=auth.uid() for update;
  if not found then raise exception 'availability_not_found'; end if;
  select specialite_id into v_specialty from public.doctors where id=auth.uid();
  for v_slot in select generate_series(v_av.date_debut,v_av.date_fin-make_interval(mins=>v_av.duree_creneau_min),make_interval(mins=>v_av.duree_creneau_min)) starts_at order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(v_specialty::text||v_slot.starts_at::text,0));
  end loop;
  update public.availabilities set status=case when p_retire then 'libéré' else 'bloqué' end,motif_empechement=trim(p_reason) where id=p_availability_id;
  insert into public.audit_log(actor_id,action,entity,entity_id,details) values(auth.uid(),'empêchement disponibilité','disponibilite',p_availability_id::text,jsonb_build_object('statut',case when p_retire then 'libéré' else 'bloqué' end,'motif',trim(p_reason)));
end $$;

revoke all on function public.doctor_toggle_availability(uuid,boolean) from public,anon;
revoke all on function public.doctor_declare_availability_impediment(uuid,boolean,text) from public,anon;
grant execute on function public.doctor_toggle_availability(uuid,boolean) to authenticated;
grant execute on function public.doctor_declare_availability_impediment(uuid,boolean,text) to authenticated;

-- Renvoie le nombre de rendez-vous présents sur les créneaux où la perte de cette
-- disponibilité pourrait créer un excédent, et non le seul nombre d'excédents.
create or replace function public.doctor_availability_impediment_impact(p_availability_id uuid)
returns integer language plpgsql stable security definer set search_path=public as $$
declare v_av public.availabilities%rowtype; v_specialty uuid; v_total integer:=0; v_row record; v_capacity integer; v_booked integer;
begin
  if auth.uid() is null or public.current_role()<>'medecin' or not public.is_active_user() then raise exception 'unauthorized'; end if;
  select * into v_av from public.availabilities where id=p_availability_id and medecin_id=auth.uid();
  if not found then raise exception 'availability_not_found'; end if;
  select specialite_id into v_specialty from public.doctors where id=auth.uid();
  for v_row in select distinct a.date starts_at from public.appointments a
    where a.specialite_id=v_specialty and a.date between v_av.date_debut and v_av.date_fin
      and a.date+make_interval(mins=>v_av.duree_creneau_min)<=v_av.date_fin and a.statut in ('confirmé','reprogrammé')
      and mod(extract(epoch from(a.date-v_av.date_debut))::integer,v_av.duree_creneau_min*60)=0 loop
    select count(distinct d.id)::integer into v_capacity from public.doctors d join public.availabilities av on av.medecin_id=d.id
      where d.specialite_id=v_specialty and av.status='actif' and d.id<>auth.uid()
        and exists(select 1 from generate_series(av.date_debut,av.date_fin-make_interval(mins=>av.duree_creneau_min),make_interval(mins=>av.duree_creneau_min)) slot(starts_at) where slot.starts_at=v_row.starts_at);
    select count(*)::integer into v_booked from public.appointments a where a.specialite_id=v_specialty and a.date=v_row.starts_at and a.statut in ('confirmé','reprogrammé');
    if v_booked>v_capacity then v_total:=v_total+v_booked; end if;
  end loop;
  return v_total;
end $$;
revoke all on function public.doctor_availability_impediment_impact(uuid) from public,anon;
grant execute on function public.doctor_availability_impediment_impact(uuid) to authenticated;

-- Désactive l'ancien point d'entrée qui permettait de mélanger blocage et empêchement.
revoke all on function public.doctor_change_availability(uuid,text,boolean,text) from public,anon,authenticated;
revoke all on function public.doctor_change_availability(uuid,text,boolean) from public,anon,authenticated;
-- Renomme le choix d'empêchement : la suppression reste une déclaration d'empêchement,
-- tandis que le menu ordinaire propose seulement bloquer/libérer/supprimer sans motif.
create or replace function public.doctor_declare_availability_impediment(p_availability_id uuid,p_retire boolean,p_reason text)
returns void language plpgsql security definer set search_path=public as $$
declare v_av public.availabilities%rowtype; v_specialty uuid; v_slot record;
begin
  if auth.uid() is null or public.current_role()<>'medecin' or not public.is_active_user() then raise exception 'unauthorized'; end if;
  if coalesce(length(trim(p_reason)),0)<3 then raise exception 'impediment_reason_required'; end if;
  select * into v_av from public.availabilities where id=p_availability_id and medecin_id=auth.uid() for update;
  if not found then raise exception 'availability_not_found'; end if;
  select specialite_id into v_specialty from public.doctors where id=auth.uid();
  for v_slot in select generate_series(v_av.date_debut,v_av.date_fin-make_interval(mins=>v_av.duree_creneau_min),make_interval(mins=>v_av.duree_creneau_min)) starts_at order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(v_specialty::text||v_slot.starts_at::text,0));
  end loop;
  update public.availabilities set status=case when p_retire then 'libéré' else 'bloqué' end,motif_empechement=trim(p_reason) where id=p_availability_id;
  insert into public.audit_log(actor_id,action,entity,entity_id,details) values(auth.uid(),'empêchement disponibilité','disponibilite',p_availability_id::text,jsonb_build_object('action',case when p_retire then 'supprimer' else 'bloquer' end,'statut',case when p_retire then 'supprimée' else 'bloqué' end,'motif',trim(p_reason)));
end $$;
revoke all on function public.doctor_declare_availability_impediment(uuid,boolean,text) from public,anon;
grant execute on function public.doctor_declare_availability_impediment(uuid,boolean,text) to authenticated;
