-- 180DC Hub: re-adjustable profile photos and the first-login welcome.
-- A photo is now two files: the square everyone sees (avatar_path) and the original it was cut from
-- (avatar_src_path, at most 1600px), plus where the frame sat on it (avatar_crop), so people can move or
-- zoom their photo again later without re-uploading. people.onboarded_at records that someone finished or
-- skipped the welcome steps shown after their first sign-in.
-- A person's original can show more than they chose to share (a friend, the background), so it lives under
-- its own prefix, people-src/<person id>/, that only its owner can read. Alumni originals stay under
-- alumni/<id>/, which only the alumni editors can read anyway.

-- { "x": 0..1, "y": 0..1, "zoom": 1..8, "rot": 0|90|180|270 } and nothing else.
create or replace function public.hub_crop_ok(c jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  if c is null then return true; end if;
  if jsonb_typeof(c) <> 'object' then return false; end if;
  if exists (select 1 from jsonb_object_keys(c) k where k not in ('x', 'y', 'zoom', 'rot')) then return false; end if;
  if not (c ? 'x' and c ? 'y' and c ? 'zoom' and c ? 'rot') then return false; end if;
  if jsonb_typeof(c -> 'x') <> 'number' or jsonb_typeof(c -> 'y') <> 'number'
    or jsonb_typeof(c -> 'zoom') <> 'number' or jsonb_typeof(c -> 'rot') <> 'number' then
    return false;
  end if;
  return (c ->> 'x')::numeric between 0 and 1
    and (c ->> 'y')::numeric between 0 and 1
    and (c ->> 'zoom')::numeric between 1 and 8
    and (c ->> 'rot')::numeric in (0, 90, 180, 270);
end $$;

alter table public.people
  add column onboarded_at timestamptz,
  add column avatar_src_path text,
  add column avatar_crop jsonb;
alter table public.people
  add constraint people_avatar_src_own check (
    avatar_src_path is null or avatar_src_path ~ ('^people-src/' || id::text || '/[A-Za-z0-9._-]{1,80}$')),
  add constraint people_avatar_crop_ok check (public.hub_crop_ok(avatar_crop));
comment on column public.people.onboarded_at is 'When this person finished or skipped the welcome steps after first signing in.';
-- People who have already signed in aren't new: only accounts that sign in for the first time from now on get the welcome.
update public.people p set onboarded_at = now()
  from auth.users u
  where u.id = p.auth_user_id and u.last_sign_in_at is not null and p.onboarded_at is null;

alter table public.alumni
  add column avatar_src_path text,
  add column avatar_crop jsonb;
alter table public.alumni
  add constraint alumni_avatar_src_own check (
    avatar_src_path is null or avatar_src_path ~ ('^alumni/' || id::text || '/[A-Za-z0-9._-]{1,80}$')),
  add constraint alumni_avatar_crop_ok check (public.hub_crop_ok(avatar_crop));

create or replace function public.hub_me() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'id', p.id, 'full_name', p.full_name, 'email', p.email,
    'role_title', p.role_title, 'access', p.access, 'member_id', p.member_id,
    'avatar_path', p.avatar_path, 'avatar_src_path', p.avatar_src_path, 'avatar_crop', p.avatar_crop,
    'theme', p.theme, 'sees_alumni', public.hub_sees_alumni(), 'onboarded', p.onboarded_at is not null
  )
  from public.people p
  where p.auth_user_id = auth.uid() and p.active and p.access is not null
$$;

-- Same as before, plus avatar_src_path, avatar_crop (null clears) and onboarded (true marks the welcome done;
-- it is never cleared from here, so replaying the welcome from Account changes nothing on the server).
create or replace function public.hub_update_my_profile(p jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := public.hub_person_id();
  v_tags text[];
begin
  if v_id is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Nothing to save.' using errcode = '22023';
  end if;
  if p ? 'interests' then
    if jsonb_typeof(p -> 'interests') <> 'array' then
      raise exception 'Interests must be a list.' using errcode = '22023';
    end if;
    select coalesce(array_agg(btrim(t) order by o), '{}') into v_tags
    from jsonb_array_elements_text(p -> 'interests') with ordinality as x(t, o)
    where btrim(t) <> '';
  end if;
  if p ? 'avatar_crop' and jsonb_typeof(p -> 'avatar_crop') not in ('object', 'null') then
    raise exception 'That photo position is not valid.' using errcode = '22023';
  end if;
  update public.people set
    avatar_path = case when p ? 'avatar_path' then nullif(btrim(p ->> 'avatar_path'), '') else avatar_path end,
    avatar_src_path = case when p ? 'avatar_src_path' then nullif(btrim(p ->> 'avatar_src_path'), '') else avatar_src_path end,
    avatar_crop = case when p ? 'avatar_crop' then nullif(p -> 'avatar_crop', 'null'::jsonb) else avatar_crop end,
    pronouns = case when p ? 'pronouns' then nullif(btrim(p ->> 'pronouns'), '') else pronouns end,
    headline = case when p ? 'headline' then nullif(btrim(p ->> 'headline'), '') else headline end,
    bio = case when p ? 'bio' then nullif(btrim(p ->> 'bio'), '') else bio end,
    major = case when p ? 'major' then nullif(btrim(p ->> 'major'), '') else major end,
    class_year = case when p ? 'class_year' then nullif(btrim(p ->> 'class_year'), '')::int else class_year end,
    hometown = case when p ? 'hometown' then nullif(btrim(p ->> 'hometown'), '') else hometown end,
    linkedin_url = case when p ? 'linkedin_url' then nullif(btrim(p ->> 'linkedin_url'), '') else linkedin_url end,
    interests = case when p ? 'interests' then v_tags else interests end,
    theme = case when p ? 'theme' then coalesce(nullif(btrim(p ->> 'theme'), ''), 'green') else theme end,
    onboarded_at = case when p -> 'onboarded' = 'true'::jsonb then coalesce(onboarded_at, now()) else onboarded_at end
  where id = v_id;
  return (select row_to_json(d) from public.hub_directory() d where d.id = v_id);
end $$;

-- Originals: only their owner reads, uploads or deletes them (not even the president can open one).
create policy avatars_src_read on storage.objects for select to authenticated using (
  bucket_id = 'avatars' and public.hub_avatar_owner(name, 'people-src') = public.hub_person_id()
);
create policy avatars_src_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'avatars' and public.hub_avatar_owner(name, 'people-src') = public.hub_person_id()
);
create policy avatars_src_delete on storage.objects for delete to authenticated using (
  bucket_id = 'avatars' and public.hub_avatar_owner(name, 'people-src') = public.hub_person_id()
);

revoke execute on function public.hub_crop_ok(jsonb) from public, anon;
grant execute on function public.hub_crop_ok(jsonb) to authenticated, service_role;
