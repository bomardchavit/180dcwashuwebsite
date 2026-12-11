-- 180DC Hub: profiles, profile photos, the member directory and the alumni list.
-- Everyone signed in can read everyone's profile through hub_directory() (emails only for execs), and
-- edits only their own profile through hub_update_my_profile(). The people table's own read rules don't
-- change. The alumni list is for the president and the people the president ticks (people.sees_alumni, for
-- the senior advisors); they can see it and keep it up to date.

-- ---------------------------------------------------------------------------
-- Profile fields
-- ---------------------------------------------------------------------------

create or replace function public.hub_tags_ok(p text[]) returns boolean
language sql immutable set search_path = '' as $$
  select p is not null and coalesce(array_length(p, 1), 0) <= 8
    and not exists (select 1 from unnest(p) t where t is null or length(btrim(t)) not between 1 and 30)
$$;

alter table public.people
  add column avatar_path text,
  add column pronouns text check (pronouns is null or length(pronouns) <= 40),
  add column headline text check (headline is null or length(headline) <= 120),
  add column bio text check (bio is null or length(bio) <= 600),
  add column major text check (major is null or length(major) <= 120),
  add column class_year int check (class_year is null or class_year between 2020 and 2040),
  add column hometown text check (hometown is null or length(hometown) <= 80),
  add column linkedin_url text check (linkedin_url is null or (length(linkedin_url) <= 200
    and linkedin_url ~ '^https://([a-z]{2,3}\.)?linkedin\.com/[A-Za-z0-9_/%.~-]*$')),
  add column interests text[] not null default '{}' check (public.hub_tags_ok(interests)),
  add column theme text not null default 'green' check (theme in ('green', 'forest', 'sky', 'plum', 'sun', 'slate')),
  add column sees_alumni boolean not null default false;
-- A photo path always points into the person's own folder, so nobody can show someone else's file as theirs.
alter table public.people add constraint people_avatar_own check (
  avatar_path is null or avatar_path ~ ('^people/' || id::text || '/[A-Za-z0-9._-]{1,80}$'));
comment on column public.people.sees_alumni is 'Can see and edit the alumni list (the senior advisors). The president always can.';

-- ---------------------------------------------------------------------------
-- Who can see the alumni list
-- ---------------------------------------------------------------------------

create or replace function public.hub_sees_alumni() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.hub_is_admin() or exists (
    select 1 from public.people p
    where p.auth_user_id = auth.uid() and p.active and p.access is not null and p.sees_alumni
  )
$$;

create or replace function public.hub_me() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'id', p.id, 'full_name', p.full_name, 'email', p.email,
    'role_title', p.role_title, 'access', p.access, 'member_id', p.member_id,
    'avatar_path', p.avatar_path, 'theme', p.theme, 'sees_alumni', public.hub_sees_alumni()
  )
  from public.people p
  where p.auth_user_id = auth.uid() and p.active and p.access is not null
$$;

-- ---------------------------------------------------------------------------
-- The directory and your own profile
-- ---------------------------------------------------------------------------

-- Every active account's public profile. Emails go only to execs (and to you for your own row).
-- Only what people put on their own profile: the roster's class year stays with the board.
create or replace function public.hub_directory()
returns table (
  id uuid, full_name text, role_title text, access text, email text, avatar_path text, pronouns text,
  headline text, bio text, major text, class_year int, hometown text, linkedin_url text, interests text[],
  theme text, is_me boolean
)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.role_title, p.access,
    case when public.hub_is_exec() or p.id = public.hub_person_id() then p.email end,
    p.avatar_path, p.pronouns, p.headline, p.bio, p.major, p.class_year, p.hometown,
    p.linkedin_url, p.interests, p.theme, p.id = public.hub_person_id()
  from public.people p
  where public.hub_is_user() and p.active and p.access is not null
  order by p.full_name
$$;

-- Edit the caller's own profile. Only keys present in p change; an empty string clears a field.
-- Name, email, role, access, roster link and alumni access stay with the president.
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
  update public.people set
    avatar_path = case when p ? 'avatar_path' then nullif(btrim(p ->> 'avatar_path'), '') else avatar_path end,
    pronouns = case when p ? 'pronouns' then nullif(btrim(p ->> 'pronouns'), '') else pronouns end,
    headline = case when p ? 'headline' then nullif(btrim(p ->> 'headline'), '') else headline end,
    bio = case when p ? 'bio' then nullif(btrim(p ->> 'bio'), '') else bio end,
    major = case when p ? 'major' then nullif(btrim(p ->> 'major'), '') else major end,
    class_year = case when p ? 'class_year' then nullif(btrim(p ->> 'class_year'), '')::int else class_year end,
    hometown = case when p ? 'hometown' then nullif(btrim(p ->> 'hometown'), '') else hometown end,
    linkedin_url = case when p ? 'linkedin_url' then nullif(btrim(p ->> 'linkedin_url'), '') else linkedin_url end,
    interests = case when p ? 'interests' then v_tags else interests end,
    theme = case when p ? 'theme' then coalesce(nullif(btrim(p ->> 'theme'), ''), 'green') else theme end
  where id = v_id;
  return (select row_to_json(d) from public.hub_directory() d where d.id = v_id);
end $$;

-- ---------------------------------------------------------------------------
-- Alumni
-- ---------------------------------------------------------------------------

create table public.alumni (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(btrim(full_name)) between 1 and 120),
  status text not null default 'graduated' check (status in ('graduated', 'former')),
  class_year int check (class_year is null or class_year between 2015 and 2040),
  roles text check (roles is null or length(roles) <= 300),
  last_term text check (last_term is null or last_term ~ '^(SP|FL)[0-9]{4}$'),
  company text check (company is null or length(company) <= 120),
  job_title text check (job_title is null or length(job_title) <= 120),
  city text check (city is null or length(city) <= 80),
  industry text check (industry is null or length(industry) <= 60),
  linkedin_url text check (linkedin_url is null or (length(linkedin_url) <= 200
    and linkedin_url ~ '^https://([a-z]{2,3}\.)?linkedin\.com/[A-Za-z0-9_/%.~-]*$')),
  email text check (email is null or (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  avatar_path text,
  notes text check (notes is null or length(notes) <= 1000),
  source text check (source is null or length(source) <= 300),
  verified boolean not null default false,
  created_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint alumni_avatar_own check (avatar_path is null or avatar_path ~ ('^alumni/' || id::text || '/[A-Za-z0-9._-]{1,80}$'))
);
comment on table public.alumni is 'Past members for networking. verified = false marks a draft someone still needs to check.';
create index alumni_name on public.alumni (full_name);

create or replace function public.hub_alumni_rules() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' and not public.hub_is_backend() then
    new.created_by := public.hub_person_id();
  end if;
  -- Backend updates pass, so deleting a person can still clear created_by (on delete set null).
  if tg_op = 'UPDATE' and not public.hub_is_backend() then
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger alumni_rules before insert or update on public.alumni for each row execute function public.hub_alumni_rules();

alter table public.alumni enable row level security;
revoke all on public.alumni from anon;
grant select, insert, update, delete on public.alumni to authenticated, service_role;
create policy alumni_read on public.alumni for select to authenticated using (public.hub_sees_alumni());
create policy alumni_insert on public.alumni for insert to authenticated with check (public.hub_sees_alumni());
create policy alumni_update on public.alumni for update to authenticated using (public.hub_sees_alumni()) with check (public.hub_sees_alumni());
create policy alumni_delete on public.alumni for delete to authenticated using (public.hub_sees_alumni());

-- ---------------------------------------------------------------------------
-- Storage: profile photos, private, at most 2 MB, WebP, JPEG or PNG.
-- people/<person id>/<file> for accounts, alumni/<alumni id>/<file> for alumni.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- people/<uuid>/<file> or alumni/<uuid>/<file>: the id in the path, or null for any other shape.
create or replace function public.hub_avatar_owner(p_name text, p_kind text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  if p_name !~ ('^' || p_kind || '/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$') then
    return null;
  end if;
  return split_part(p_name, '/', 2)::uuid;
exception when others then
  return null;
end $$;
grant execute on function public.hub_avatar_owner(text, text) to authenticated;

create policy avatars_read on storage.objects for select to authenticated using (
  bucket_id = 'avatars' and (
    (public.hub_avatar_owner(name, 'people') is not null and public.hub_is_user())
    or (public.hub_avatar_owner(name, 'alumni') is not null and public.hub_sees_alumni())
  )
);
create policy avatars_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'avatars' and (
    public.hub_avatar_owner(name, 'people') = public.hub_person_id()
    or (public.hub_avatar_owner(name, 'alumni') is not null and public.hub_sees_alumni())
  )
);
create policy avatars_delete on storage.objects for delete to authenticated using (
  bucket_id = 'avatars' and (
    public.hub_avatar_owner(name, 'people') = public.hub_person_id()
    or (public.hub_avatar_owner(name, 'people') is not null and public.hub_is_admin())
    or (public.hub_avatar_owner(name, 'alumni') is not null and public.hub_sees_alumni())
  )
);

-- ---------------------------------------------------------------------------
-- Roster join dates use St. Louis time. The database clock is UTC, so a member added after 6 pm (7 pm during
-- daylight time) got the next day and wasn't expected at that evening's GBM.
-- ---------------------------------------------------------------------------

alter table public.members alter column joined_on set default ((now() at time zone 'America/Chicago')::date);

-- ---------------------------------------------------------------------------
-- Function access
-- ---------------------------------------------------------------------------

revoke execute on function public.hub_tags_ok(text[]), public.hub_sees_alumni(), public.hub_directory(),
  public.hub_update_my_profile(jsonb), public.hub_alumni_rules() from public, anon;
grant execute on function public.hub_tags_ok(text[]), public.hub_sees_alumni(), public.hub_directory(),
  public.hub_update_my_profile(jsonb) to authenticated;
revoke execute on function public.hub_alumni_rules() from authenticated;
grant execute on all functions in schema public to service_role;
