-- Les échanges du cabinet relient un administrateur à un patient ou à un médecin.
create or replace function public.send_cabinet_message(p_content text,p_peer_id uuid default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_role text; v_peer uuid; v_id uuid;
begin
  if auth.uid() is null or not public.is_active_user() or length(trim(coalesce(p_content,''))) not between 1 and 4000 then
    raise exception 'invalid_message';
  end if;
  v_role:=public.current_role()::text;
  if v_role in ('patient','medecin') then
    select r.user_id into v_peer from public.user_roles r join public.profiles p on p.id=r.user_id
      where r.role='administrateur' and p.status='actif' order by r.user_id limit 1;
  elsif v_role='administrateur' then
    select r.user_id into v_peer from public.user_roles r join public.profiles p on p.id=r.user_id
      where r.user_id=p_peer_id and r.role in ('patient','medecin') and p.status='actif';
  else raise exception 'invalid_recipient'; end if;
  if v_peer is null then raise exception 'invalid_recipient'; end if;
  insert into public.messages(expediteur_id,destinataire_id,contenu)
    values(auth.uid(),v_peer,trim(p_content)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.cabinet_messages()
returns table(id uuid,sender_id uuid,recipient_id uuid,content text,sent_at timestamptz,
  peer_id uuid,peer_name text,peer_role text,mine boolean)
language plpgsql stable security definer set search_path=public as $$
declare v_role text;
begin
  if auth.uid() is null or not public.is_active_user() then raise exception 'unauthorized'; end if;
  v_role:=public.current_role()::text;
  return query
    select m.id,m.expediteur_id,m.destinataire_id,m.contenu,m.date,
      case when m.expediteur_id=auth.uid() then m.destinataire_id else m.expediteur_id end,
      case when v_role='administrateur' then trim(concat(p.prenom,' ',p.nom)) else 'Cabinet Ya Salam' end,
      r.role::text,m.expediteur_id=auth.uid()
    from public.messages m
    join public.user_roles rs on rs.user_id=m.expediteur_id
    join public.user_roles rd on rd.user_id=m.destinataire_id
    join public.profiles p on p.id=case when rs.role='administrateur' then m.destinataire_id else m.expediteur_id end
    join public.user_roles r on r.user_id=p.id
    where ((rs.role='administrateur' and rd.role in ('patient','medecin'))
        or (rd.role='administrateur' and rs.role in ('patient','medecin')))
      and (v_role='administrateur' or m.expediteur_id=auth.uid() or m.destinataire_id=auth.uid()
        or (v_role in ('patient','medecin') and p.id=auth.uid()))
    order by m.date,m.id;
end $$;

-- Les administrateurs reçoivent les événements des échanges avec le cabinet.
drop policy if exists cabinet_messages_admin_read on public.messages;
create policy cabinet_messages_admin_read on public.messages for select to authenticated
  using(public.current_role()='administrateur' and public.is_active_user());
revoke all on function public.send_cabinet_message(text,uuid),public.cabinet_messages() from public,anon;
grant execute on function public.send_cabinet_message(text,uuid),public.cabinet_messages() to authenticated;
-- L'ancien formulaire ne doit plus adresser les messages au médecin ou au patient.
create or replace function public.send_appointment_message(p_appointment_id uuid,p_content text)
returns uuid language plpgsql security definer set search_path=public as $$
begin
  if public.current_role()<>'patient' or not exists(select 1 from public.appointments where id=p_appointment_id and patient_id=auth.uid()) then
    raise exception 'unauthorized';
  end if;
  return public.send_cabinet_message(p_content,null);
end $$;
create or replace function public.cabinet_message_contacts()
returns table(id uuid,name text,role text) language plpgsql stable security definer set search_path=public as $$
begin
  if auth.uid() is null or public.current_role()<>'administrateur' or not public.is_active_user() then raise exception 'unauthorized'; end if;
  return query select p.id,trim(concat(p.prenom,' ',p.nom)),r.role::text
    from public.profiles p join public.user_roles r on r.user_id=p.id
    where r.role in ('patient','medecin') and p.status='actif' order by p.nom,p.prenom;
end $$;
revoke all on function public.cabinet_message_contacts() from public,anon;
grant execute on function public.cabinet_message_contacts() to authenticated;
