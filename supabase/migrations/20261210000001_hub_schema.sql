-- 180DC WashU Exec Hub: schema, access rules and server-side checks.
-- Every table has row-level security. Access comes only from people.auth_user_id = auth.uid()
-- on an active person with an access level, so a stray sign-up sees nothing.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.settings (
  id int primary key default 1 check (id = 1),
  excused_allowed int not null default 2 check (excused_allowed between 0 and 20),
  unexcused_flag int not null default 2 check (unexcused_flag between 1 and 20),
  rubric_url text check (rubric_url is null or rubric_url ~ '^https://'),
  updated_at timestamptz not null default now()
);
comment on column public.settings.excused_allowed is 'Excused absences each member gets per term (the club rule is 2).';
comment on column public.settings.unexcused_flag is 'Unexcused absences at which a member is flagged. Set by the board.';

create table public.terms (
  id text primary key check (id ~ '^(SP|FL)[0-9]{4}$'),
  name text not null,
  starts_on date not null,
  ends_on date not null check (ends_on > starts_on),
  is_current boolean not null default false
);
create unique index terms_one_current on public.terms (is_current) where is_current;

create table public.people (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(btrim(full_name)) between 1 and 120),
  email text unique check (email is null or (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  role_title text check (role_title is null or length(role_title) <= 80),
  access text check (access in ('admin', 'exec', 'pl')),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.people is 'Execs, PLs and advisors. access decides who can sign in; null means no sign-in.';

create table public.members (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(btrim(full_name)) between 1 and 120),
  email text unique check (email is null or (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  class_year int check (class_year is null or class_year between 2020 and 2040),
  joined_on date not null default current_date,
  status text not null default 'active' check (status in ('active', 'inactive', 'alumni')),
  wugo_id text check (wugo_id is null or length(wugo_id) <= 40),
  notes text check (notes is null or length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.members is 'The general roster used for attendance. Members never sign in.';

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  term_id text not null references public.terms (id) on update cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  details text check (details is null or length(details) <= 4000),
  owner_id uuid references public.people (id) on delete set null,
  co_owner_ids uuid[] not null default '{}',
  due_on date,
  category text not null default 'Operations' check (category in ('Recruiting', 'Projects', 'Events', 'Partners', 'Operations', 'Transition')),
  status text not null default 'todo' check (status in ('todo', 'doing', 'blocked', 'done')),
  link_url text check (link_url is null or link_url ~ '^https://'),
  completed_at timestamptz,
  created_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tasks_term_due on public.tasks (term_id, due_on);
create index tasks_owner on public.tasks (owner_id);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  term_id text not null references public.terms (id) on update cascade,
  client_name text not null check (length(btrim(client_name)) between 1 and 160),
  client_type text check (client_type in ('nonprofit', 'small business', 'startup', 'corporate', 'public sector', 'university')),
  summary text check (summary is null or length(summary) <= 4000),
  pl_id uuid references public.people (id) on delete set null,
  stage text not null default 'lead' check (stage in ('lead', 'contacted', 'scoping', 'sow_signed', 'active', 'midterm', 'final', 'closed', 'lost')),
  sow_status text not null default 'none' check (sow_status in ('none', 'draft', 'sent', 'signed')),
  sow_url text check (sow_url is null or sow_url ~ '^https://'),
  client_contact_name text check (client_contact_name is null or length(client_contact_name) <= 120),
  client_contact_email text check (client_contact_email is null or client_contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  deck_url text check (deck_url is null or deck_url ~ '^https://'),
  deck_path text check (deck_path is null or length(deck_path) <= 400),
  legacy boolean not null default false,
  notes text check (notes is null or length(notes) <= 4000),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on column public.projects.legacy is 'Past projects entered for the archive. Only an admin can set it; it skips the deck rule.';
create index projects_term on public.projects (term_id);
create index projects_pl on public.projects (pl_id);

create table public.project_members (
  project_id uuid not null references public.projects (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  primary key (project_id, member_id)
);
create index project_members_member on public.project_members (member_id);

create table public.project_checkins (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  week_of date not null default current_date,
  health text not null check (health in ('green', 'yellow', 'red')),
  body text not null check (length(btrim(body)) between 1 and 4000),
  blockers text check (blockers is null or length(blockers) <= 2000),
  author_id uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index project_checkins_project on public.project_checkins (project_id, week_of desc);

create table public.rubric_criteria (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('midterm', 'final')),
  label text not null check (length(btrim(label)) between 1 and 120),
  sort int not null default 0
);

create table public.project_scores (
  project_id uuid not null references public.projects (id) on delete cascade,
  criterion_id uuid not null references public.rubric_criteria (id) on delete cascade,
  score int not null check (score between 1 and 5),
  comment text check (comment is null or length(comment) <= 2000),
  scored_by uuid references public.people (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (project_id, criterion_id)
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  term_id text not null references public.terms (id) on update cascade,
  kind text not null default 'gbm' check (kind in ('gbm', 'training', 'social', 'presentation', 'other')),
  title text not null check (length(btrim(title)) between 1 and 160),
  starts_at timestamptz not null,
  location text check (location is null or length(location) <= 160),
  counts boolean not null default true,
  attendance_taken boolean not null default false,
  roster_size int check (roster_size is null or roster_size >= 0),
  historical_headcount int check (historical_headcount is null or historical_headcount >= 0),
  note text check (note is null or length(note) <= 500),
  checkin_code text unique check (checkin_code is null or checkin_code ~ '^[A-Z2-9]{6}$'),
  checkin_open boolean not null default false,
  checkin_attempts int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on column public.events.attendance_taken is 'Only events marked taken count toward attendance, so an unmarked event is never an absence.';
comment on column public.events.roster_size is 'Members expected at the event, frozen when attendance is marked taken.';
comment on column public.events.historical_headcount is 'Headcount for past events entered without per-person records.';
create index events_term_start on public.events (term_id, starts_at);

create table public.attendance (
  event_id uuid not null references public.events (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  status text not null check (status in ('present', 'excused', 'absent')),
  source text not null default 'exec' check (source in ('exec', 'self', 'import')),
  marked_by uuid references public.people (id) on delete set null,
  marked_at timestamptz not null default now(),
  primary key (event_id, member_id)
);
create index attendance_member on public.attendance (member_id);

-- Invite links live outside the API-exposed schema.
create schema if not exists hub_private;
revoke all on schema hub_private from public, anon, authenticated;
create table hub_private.invites (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id) on delete cascade,
  code_hash text not null unique,
  created_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Who is calling
-- ---------------------------------------------------------------------------

create or replace function public.hub_person_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.people p
  where p.auth_user_id = auth.uid() and p.active and p.access is not null
$$;

create or replace function public.hub_access() returns text
language sql stable security definer set search_path = '' as $$
  select p.access from public.people p
  where p.auth_user_id = auth.uid() and p.active and p.access is not null
$$;

create or replace function public.hub_is_exec() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.hub_access() in ('admin', 'exec'), false)
$$;

create or replace function public.hub_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.hub_access() = 'admin', false)
$$;

create or replace function public.hub_is_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.hub_access() is not null
$$;

create or replace function public.hub_leads_project(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects pr
    where pr.id = p_project and pr.pl_id is not null and pr.pl_id = public.hub_person_id()
  )
$$;

-- Server-side code (migrations, the hub-admin function) runs as one of these roles.
create or replace function public.hub_is_backend() returns boolean
language sql stable set search_path = '' as $$
  select current_user in ('postgres', 'service_role', 'supabase_admin')
$$;

create or replace function public.hub_me() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'id', p.id, 'full_name', p.full_name, 'email', p.email,
    'role_title', p.role_title, 'access', p.access
  )
  from public.people p
  where p.auth_user_id = auth.uid() and p.active and p.access is not null
$$;

-- Keep-alive for the free plan: a trivial query the scheduled job can call.
create or replace function public.hub_ping() returns text
language sql stable set search_path = '' as $$ select 'ok'::text $$;

-- ---------------------------------------------------------------------------
-- Triggers: timestamps, project rules, attendance snapshots
-- ---------------------------------------------------------------------------

create or replace function public.hub_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger settings_touch before update on public.settings for each row execute function public.hub_touch();
create trigger people_touch before update on public.people for each row execute function public.hub_touch();
create trigger members_touch before update on public.members for each row execute function public.hub_touch();
create trigger tasks_touch before update on public.tasks for each row execute function public.hub_touch();
create trigger projects_touch before update on public.projects for each row execute function public.hub_touch();
create trigger checkins_touch before update on public.project_checkins for each row execute function public.hub_touch();
create trigger events_touch before update on public.events for each row execute function public.hub_touch();

create or replace function public.hub_task_rules() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.created_by is null then
    new.created_by := public.hub_person_id();
  end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status is distinct from 'done') then
    new.completed_at := now();
  elsif new.status <> 'done' then
    new.completed_at := null;
  end if;
  new.co_owner_ids := array(select distinct x from unnest(coalesce(new.co_owner_ids, '{}')) x
                            where x is distinct from new.owner_id);
  return new;
end $$;
create trigger tasks_rules before insert or update on public.tasks for each row execute function public.hub_task_rules();

create or replace function public.hub_project_rules() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not public.hub_is_backend() and not public.hub_is_admin() then
    if tg_op = 'INSERT' and new.legacy then
      raise exception 'Only an admin can add archive projects.' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and new.legacy is distinct from old.legacy then
      raise exception 'Only an admin can change whether a project is archived.' using errcode = '42501';
    end if;
  end if;
  if new.deck_path is not null and split_part(new.deck_path, '/', 1) <> new.id::text then
    raise exception 'The deck file must be stored under this project.' using errcode = '22023';
  end if;
  if new.stage = 'closed' and not new.legacy
     and coalesce(nullif(btrim(new.deck_url), ''), nullif(btrim(new.deck_path), '')) is null then
    raise exception 'deck_required: Add the final deck before closing this project.' using errcode = '23514';
  end if;
  if new.stage = 'closed' and (tg_op = 'INSERT' or old.stage is distinct from 'closed') then
    new.closed_at := coalesce(new.closed_at, now());
  elsif new.stage <> 'closed' then
    new.closed_at := null;
  end if;
  return new;
end $$;
create trigger projects_rules before insert or update on public.projects for each row execute function public.hub_project_rules();

create or replace function public.hub_checkin_rules() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' and not public.hub_is_backend() then
    new.author_id := public.hub_person_id();
  elsif tg_op = 'UPDATE' then
    new.author_id := old.author_id;
    new.project_id := old.project_id;
  end if;
  return new;
end $$;
create trigger checkins_rules before insert or update on public.project_checkins for each row execute function public.hub_checkin_rules();

create or replace function public.hub_score_rules() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not public.hub_is_backend() then
    new.scored_by := public.hub_person_id();
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger scores_rules before insert or update on public.project_scores for each row execute function public.hub_score_rules();

create or replace function public.hub_attendance_rules() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not public.hub_is_backend() then
    new.marked_by := public.hub_person_id();
    if new.source = 'self' and (tg_op = 'INSERT' or old.source is distinct from 'self') then
      new.source := 'exec';
    end if;
  end if;
  new.marked_at := now();
  return new;
end $$;
create trigger attendance_rules before insert or update on public.attendance for each row execute function public.hub_attendance_rules();

-- Members expected at an event on p_day: members who are active (when attendance is finished) and had
-- joined by that date, plus anyone with a mark for the event, since a mark means they were a member then.
-- Takes the date as an argument so it also works for an event row that is still being inserted.
create or replace function public.hub_expected_count(p_event uuid, p_day date) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.members m
  where (m.status = 'active' and m.joined_on <= p_day)
     or exists (select 1 from public.attendance a where a.event_id = p_event and a.member_id = m.id)
$$;

create or replace function public.hub_event_rules() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.attendance_taken and (tg_op = 'INSERT' or not old.attendance_taken) and new.roster_size is null
     and new.historical_headcount is null then
    new.roster_size := public.hub_expected_count(new.id, (new.starts_at at time zone 'America/Chicago')::date);
  end if;
  if not new.attendance_taken and tg_op = 'UPDATE' and old.attendance_taken then
    new.roster_size := null;
  end if;
  if new.checkin_open and new.checkin_code is null then
    raise exception 'Set a check-in code before opening check-in.' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' and new.checkin_code is distinct from old.checkin_code then
    new.checkin_attempts := 0;
  end if;
  return new;
end $$;
create trigger events_rules before insert or update on public.events for each row execute function public.hub_event_rules();

-- ---------------------------------------------------------------------------
-- Views (run with the caller's rights, so table rules apply)
-- ---------------------------------------------------------------------------

create view public.event_turnout with (security_invoker = true) as
select
  e.id, e.term_id, e.kind, e.title, e.starts_at, e.location, e.counts, e.attendance_taken,
  e.historical_headcount, e.note, e.checkin_open,
  coalesce(e.historical_headcount, (select count(*) from public.attendance a where a.event_id = e.id and a.status = 'present'))::int as present_count,
  (select count(*) from public.attendance a where a.event_id = e.id and a.status = 'excused')::int as excused_count,
  (select count(*) from public.attendance a where a.event_id = e.id and a.source = 'self')::int as self_count,
  e.roster_size,
  case when e.historical_headcount is null and not e.attendance_taken
            and not exists (select 1 from public.attendance a where a.event_id = e.id)
       then true else false end as no_data
from public.events e;

create view public.member_attendance with (security_invoker = true) as
with cur as (select id from public.terms where is_current limit 1),
req as (
  select e.id, (e.starts_at at time zone 'America/Chicago')::date as day
  from public.events e, cur
  where e.term_id = cur.id and e.counts and e.attendance_taken and e.historical_headcount is null
),
s as (select excused_allowed, unexcused_flag from public.settings where id = 1)
select
  m.id as member_id, m.full_name, m.email, m.class_year, m.status, m.joined_on,
  count(r.id)::int as required,
  count(a.member_id) filter (where a.status = 'present')::int as present,
  count(a.member_id) filter (where a.status = 'excused')::int as excused,
  (count(r.id) - count(a.member_id) filter (where a.status in ('present', 'excused')))::int as unexcused,
  max(r.day) filter (where a.status = 'present') as last_present,
  coalesce((select excused_allowed from s), 2) as excused_allowed,
  (
    count(a.member_id) filter (where a.status = 'excused') > coalesce((select excused_allowed from s), 2)
    or (count(r.id) - count(a.member_id) filter (where a.status in ('present', 'excused'))) >= coalesce((select unexcused_flag from s), 2)
  ) as at_risk
from public.members m
left join req r on r.day >= m.joined_on
  or exists (select 1 from public.attendance x where x.event_id = r.id and x.member_id = m.id)
left join public.attendance a on a.event_id = r.id and a.member_id = m.id
where m.status = 'active'
group by m.id;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.settings enable row level security;
alter table public.terms enable row level security;
alter table public.people enable row level security;
alter table public.members enable row level security;
alter table public.tasks enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.project_checkins enable row level security;
alter table public.rubric_criteria enable row level security;
alter table public.project_scores enable row level security;
alter table public.events enable row level security;
alter table public.attendance enable row level security;
alter table hub_private.invites enable row level security;

-- Nothing for anonymous visitors, ever.
revoke all on all tables in schema public from anon;
revoke all on hub_private.invites from anon, authenticated;
-- Explicit table access for signed-in users and the server key. New Supabase projects no longer grant
-- this automatically; row-level security below still decides which rows each person can touch.
grant select, insert, update, delete on
  public.settings, public.terms, public.people, public.members, public.tasks, public.projects,
  public.project_members, public.project_checkins, public.rubric_criteria, public.project_scores,
  public.events, public.attendance
  to authenticated, service_role;
grant select on public.event_turnout, public.member_attendance to authenticated, service_role;

create policy settings_read on public.settings for select to authenticated using (public.hub_is_user());
create policy settings_admin on public.settings for update to authenticated using (public.hub_is_admin()) with check (public.hub_is_admin());

create policy terms_read on public.terms for select to authenticated using (public.hub_is_user());
create policy terms_write on public.terms for all to authenticated using (public.hub_is_admin()) with check (public.hub_is_admin());

create policy people_read on public.people for select to authenticated using (public.hub_is_user());
create policy people_admin_insert on public.people for insert to authenticated with check (public.hub_is_admin());
create policy people_admin_update on public.people for update to authenticated using (public.hub_is_admin()) with check (public.hub_is_admin());
create policy people_admin_delete on public.people for delete to authenticated using (public.hub_is_admin());

create policy members_exec on public.members for all to authenticated using (public.hub_is_exec()) with check (public.hub_is_exec());

create policy tasks_read on public.tasks for select to authenticated using (public.hub_is_user());
create policy tasks_exec_insert on public.tasks for insert to authenticated with check (public.hub_is_exec());
create policy tasks_exec_update on public.tasks for update to authenticated using (public.hub_is_exec()) with check (public.hub_is_exec());
create policy tasks_exec_delete on public.tasks for delete to authenticated using (public.hub_is_exec());

-- Execs see every project; a project lead sees only the projects they lead.
create policy projects_read on public.projects for select to authenticated
  using (public.hub_is_exec() or (pl_id is not null and pl_id = public.hub_person_id()));
create policy projects_exec_insert on public.projects for insert to authenticated with check (public.hub_is_exec());
create policy projects_exec_update on public.projects for update to authenticated using (public.hub_is_exec()) with check (public.hub_is_exec());
create policy projects_admin_delete on public.projects for delete to authenticated using (public.hub_is_admin());

create policy pm_read on public.project_members for select to authenticated using (public.hub_is_exec() or public.hub_leads_project(project_id));
create policy pm_exec_insert on public.project_members for insert to authenticated with check (public.hub_is_exec());
create policy pm_exec_delete on public.project_members for delete to authenticated using (public.hub_is_exec());

create policy checkins_read on public.project_checkins for select to authenticated
  using (public.hub_is_exec() or public.hub_leads_project(project_id));
create policy checkins_insert on public.project_checkins for insert to authenticated
  with check (public.hub_is_exec() or public.hub_leads_project(project_id));
create policy checkins_update on public.project_checkins for update to authenticated
  using (public.hub_is_exec() or author_id = public.hub_person_id())
  with check (public.hub_is_exec() or author_id = public.hub_person_id());
create policy checkins_delete on public.project_checkins for delete to authenticated
  using (public.hub_is_exec() or author_id = public.hub_person_id());

create policy rubric_read on public.rubric_criteria for select to authenticated using (public.hub_is_user());
create policy rubric_admin on public.rubric_criteria for all to authenticated using (public.hub_is_admin()) with check (public.hub_is_admin());

create policy scores_read on public.project_scores for select to authenticated using (public.hub_is_exec() or public.hub_leads_project(project_id));
create policy scores_exec_insert on public.project_scores for insert to authenticated with check (public.hub_is_exec());
create policy scores_exec_update on public.project_scores for update to authenticated using (public.hub_is_exec()) with check (public.hub_is_exec());
create policy scores_exec_delete on public.project_scores for delete to authenticated using (public.hub_is_exec());

create policy events_exec on public.events for all to authenticated using (public.hub_is_exec()) with check (public.hub_is_exec());
create policy attendance_exec on public.attendance for all to authenticated using (public.hub_is_exec()) with check (public.hub_is_exec());

-- ---------------------------------------------------------------------------
-- Functions the app calls
-- ---------------------------------------------------------------------------

-- A PL's view of their own team (names and emails only), or any team for execs.
create or replace function public.project_team(p_project uuid)
returns table (member_id uuid, full_name text, email text, class_year int)
language sql stable security definer set search_path = '' as $$
  select m.id, m.full_name, m.email, m.class_year
  from public.project_members pm join public.members m on m.id = pm.member_id
  where pm.project_id = p_project and (public.hub_is_exec() or public.hub_leads_project(p_project))
  order by m.full_name
$$;

-- PLs may update only the deck and SOW fields of projects they lead.
create or replace function public.pl_update_project(
  p_project uuid, p_deck_url text default null, p_deck_path text default null,
  p_sow_url text default null, p_sow_status text default null, p_clear_deck boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (public.hub_is_exec() or public.hub_leads_project(p_project)) then
    raise exception 'You can only update projects you lead.' using errcode = '42501';
  end if;
  update public.projects set
    deck_url = case when p_clear_deck then null when p_deck_url is not null then nullif(btrim(p_deck_url), '') else deck_url end,
    deck_path = case when p_clear_deck then null when p_deck_path is not null then nullif(btrim(p_deck_path), '') else deck_path end,
    sow_url = case when p_sow_url is not null then nullif(btrim(p_sow_url), '') else sow_url end,
    sow_status = coalesce(p_sow_status, sow_status)
  where id = p_project;
end $$;

-- Open or close self check-in for an event; opening makes a fresh 6-character code.
create or replace function public.event_set_checkin(p_event uuid, p_open boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_alpha constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  i int;
begin
  if not public.hub_is_exec() then
    raise exception 'Only execs can run check-in.' using errcode = '42501';
  end if;
  if p_open then
    loop
      v_code := '';
      for i in 1..6 loop
        v_code := v_code || substr(v_alpha, 1 + (get_byte(extensions.gen_random_bytes(1), 0) % 32), 1);
      end loop;
      exit when not exists (select 1 from public.events where checkin_code = v_code);
    end loop;
    update public.events set checkin_code = v_code, checkin_open = true where id = p_event;
    return v_code;
  else
    update public.events set checkin_open = false where id = p_event;
    return null;
  end if;
end $$;

-- Public self check-in at a GBM. Needs the code shown in the room and works only while an exec has
-- check-in open and within 6 hours of the start. The reply is the same whether or not the email is on
-- the roster, so it can't be used to test emails. It marks only "present", never overwrites an exec's
-- mark, and tags rows as self check-ins for an exec to confirm. Attempts are counted, not capped: a cap
-- would let anyone with the code shut check-in for the whole room, so the event page warns execs instead.
create or replace function public.check_in(p_code text, p_email text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.events%rowtype;
  v_member_id uuid;
begin
  select * into v_event from public.events
  where checkin_code = upper(btrim(coalesce(p_code, ''))) and checkin_open
    and now() between starts_at - interval '6 hours' and starts_at + interval '6 hours'
  for update;
  if not found then
    return json_build_object('ok', false, 'reason', 'closed');
  end if;

  update public.events set checkin_attempts = checkin_attempts + 1 where id = v_event.id;

  select id into v_member_id from public.members
  where email = lower(btrim(coalesce(p_email, ''))) and status = 'active';
  if v_member_id is not null then
    insert into public.attendance (event_id, member_id, status, source)
    values (v_event.id, v_member_id, 'present', 'self')
    on conflict (event_id, member_id) do nothing;
  end if;

  return json_build_object('ok', true, 'event', v_event.title);
end $$;

-- Invite links (called only by the hub-admin edge function with the service key).
-- Making a new link for someone cancels their older unused links.
create or replace function public.hub_invite_create(p_person uuid, p_code_hash text, p_created_by uuid)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare v_exp timestamptz;
begin
  delete from hub_private.invites where person_id = p_person and used_at is null;
  insert into hub_private.invites (person_id, code_hash, created_by)
  values (p_person, p_code_hash, p_created_by)
  returning expires_at into v_exp;
  return v_exp;
end $$;

create or replace function public.hub_invite_redeem(p_code_hash text)
returns table (person_id uuid, email text, auth_user_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with used as (
    update hub_private.invites i set used_at = now()
    where i.code_hash = p_code_hash and i.used_at is null and i.expires_at > now()
    returning i.person_id
  )
  select p.id, p.email, p.auth_user_id
  from used join public.people p on p.id = used.person_id
  where p.active and p.access is not null and p.email is not null;
end $$;

-- ---------------------------------------------------------------------------
-- Function permissions: nothing callable by anonymous visitors except check-in and ping.
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema public from public, anon;
grant execute on function public.check_in(text, text) to anon, authenticated;
grant execute on function public.hub_ping() to anon, authenticated;
grant execute on function
  public.hub_person_id(), public.hub_access(), public.hub_is_exec(), public.hub_is_admin(), public.hub_is_user(),
  public.hub_leads_project(uuid), public.hub_is_backend(), public.hub_me(), public.hub_expected_count(uuid, date),
  public.project_team(uuid), public.pl_update_project(uuid, text, text, text, text, boolean),
  public.event_set_checkin(uuid, boolean)
  to authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;
revoke execute on function public.hub_invite_create(uuid, text, uuid), public.hub_invite_redeem(text) from authenticated;
grant execute on function public.hub_invite_create(uuid, text, uuid), public.hub_invite_redeem(text) to service_role;
-- The server key (edge function, backups, tests) needs the helpers too: the table rules call them.
grant execute on all functions in schema public to service_role;

-- ---------------------------------------------------------------------------
-- Storage: final decks, private, at most 50 MB, PDF or PowerPoint.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('decks', 'decks', false, 52428800, array[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint'
])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.hub_deck_project(p_name text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return split_part(p_name, '/', 1)::uuid;
exception when others then
  return null;
end $$;
grant execute on function public.hub_deck_project(text) to authenticated;

create policy decks_read on storage.objects for select to authenticated
  using (bucket_id = 'decks' and (public.hub_is_exec() or public.hub_leads_project(public.hub_deck_project(name))));
create policy decks_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'decks' and (public.hub_is_exec() or public.hub_leads_project(public.hub_deck_project(name))));
create policy decks_delete on storage.objects for delete to authenticated
  using (bucket_id = 'decks' and public.hub_is_exec());

-- ---------------------------------------------------------------------------
-- Defaults
-- ---------------------------------------------------------------------------

insert into public.settings (id) values (1) on conflict do nothing;
insert into public.rubric_criteria (kind, label, sort) values
  ('midterm', 'Slide quality', 1), ('midterm', 'Depth of progress', 2), ('midterm', 'Presentation skills', 3),
  ('final', 'Slide quality', 1), ('final', 'Depth of analysis and recommendations', 2), ('final', 'Presentation skills', 3);
