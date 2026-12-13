-- Profile writes are intentionally revoked from authenticated sessions. Expose one
-- narrowly scoped RPC that can update only the signed-in user's own profile.
create or replace function public.update_current_profile(
  p_nom text,
  p_prenom text,
  p_date_naissance date default null,
  p_sexe text default null,
  p_groupe_sanguin text default null,
  p_antecedents text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_role public.app_role;
  v_nom text := nullif(trim(coalesce(p_nom, '')), '');
  v_prenom text := nullif(trim(coalesce(p_prenom, '')), '');
begin
  if v_user_id is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if v_nom is null or v_prenom is null then
    raise exception 'name_required' using errcode = '22023';
  end if;

  select role into v_role
  from public.user_roles
  where user_id = v_user_id;
  if not found then
    raise exception 'profile_role_missing' using errcode = '42501';
  end if;

  update public.profiles
  set nom = v_nom, prenom = v_prenom
  where id = v_user_id;
  if not found then
    raise exception 'profile_missing' using errcode = 'P0002';
  end if;

  if v_role = 'patient' then
    update public.patients
    set date_naissance = p_date_naissance,
        sexe = nullif(trim(coalesce(p_sexe, '')), ''),
        groupe_sanguin = nullif(trim(coalesce(p_groupe_sanguin, '')), ''),
        antecedents = coalesce(p_antecedents, '')
    where id = v_user_id;
    if not found then
      raise exception 'patient_profile_missing' using errcode = 'P0002';
    end if;
  end if;
end;
$$;

revoke all on function public.update_current_profile(text, text, date, text, text, text) from public;
grant execute on function public.update_current_profile(text, text, date, text, text, text) to authenticated;
