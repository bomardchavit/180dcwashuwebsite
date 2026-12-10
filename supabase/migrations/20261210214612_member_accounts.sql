-- 180DC Hub: member accounts, account types and the shared timeline.
-- Adds two account types for the general roster (new_member, member), links an account to its roster row,
-- and gives every account a timeline filtered to what that type should see. Members never read the
-- underlying tables: they get their own data only through the functions at the end.

-- ---------------------------------------------------------------------------
-- Account types
-- ---------------------------------------------------------------------------

alter table public.people drop constraint people_access_check;
alter table public.people add constraint people_access_check
  check (access in ('admin', 'exec', 'pl', 'member', 'new_member'));
alter table public.people add column member_id uuid unique references public.members (id) on delete set null;
alter table public.people add constraint people_member_link
  check (access not in ('member', 'new_member') or member_id is not null);
comment on column public.people.member_id is
  'The roster row for this account. Member and new member accounts must have one; board accounts may.';

-- ---------------------------------------------------------------------------
-- Who sees what on the timeline
-- ---------------------------------------------------------------------------

alter table public.tasks add column audience text not null default 'board'
  check (audience in ('everyone', 'new_members', 'pls', 'board'));
alter table public.events add column audience text not null default 'everyone'
  check (audience in ('everyone', 'new_members', 'pls', 'board'));
comment on column public.tasks.audience is 'Who sees this task on the timeline. board = the exec task board only.';
comment on column public.events.audience is 'Who sees this event on the timeline.';

-- ---------------------------------------------------------------------------
-- Who is calling
-- ---------------------------------------------------------------------------

-- Board accounts: president, execs and project leads.
create or replace function public.hub_is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.hub_access() in ('admin', 'exec', 'pl'), false)
$$;

-- The caller's roster row, if their account is linked to one.
create or replace function public.hub_my_member_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.member_id from public.people p
  where p.auth_user_id = auth.uid() and p.active and p.access is not null
$$;

create or replace function public.hub_me() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'id', p.id, 'full_name', p.full_name, 'email', p.email,
    'role_title', p.role_title, 'access', p.access, 'member_id', p.member_id
  )
  from public.people p
  where p.auth_user_id = auth.uid() and p.active and p.access is not null
$$;

-- ---------------------------------------------------------------------------
-- Access rules that change for member accounts
-- ---------------------------------------------------------------------------

-- Execs see every account. Project leads see board accounts and active people without sign-in who aren't
-- linked to the roster (they can own tasks), but never member accounts, current or former; members see the
-- active board so they know who to ask. Everyone sees their own.
drop policy people_read on public.people;
create policy people_read on public.people for select to authenticated using (
  public.hub_is_exec()
  or (public.hub_is_staff() and (access in ('admin', 'exec', 'pl') or (access is null and active and member_id is null)))
  or (public.hub_is_user() and active and access in ('admin', 'exec', 'pl'))
  or (public.hub_is_user() and id = public.hub_person_id())
);

-- The exec task board is for the board. Members see chosen tasks only on the timeline.
drop policy tasks_read on public.tasks;
create policy tasks_read on public.tasks for select to authenticated using (public.hub_is_staff());

-- Leading a project needs a board account. Without this, a member account left as a project's pl_id (a PL who
-- stepped down, or a wrong pick) would keep project-lead rights on that project.
create or replace function public.hub_leads_project(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.hub_is_staff() and exists (
    select 1 from public.projects pr
    where pr.id = p_project and pr.pl_id is not null and pr.pl_id = public.hub_person_id()
  )
$$;
drop policy projects_read on public.projects;
create policy projects_read on public.projects for select to authenticated
  using (public.hub_is_exec() or (public.hub_is_staff() and pl_id is not null and pl_id = public.hub_person_id()));
drop policy checkins_update on public.project_checkins;
create policy checkins_update on public.project_checkins for update to authenticated
  using (public.hub_is_exec() or (public.hub_is_staff() and author_id = public.hub_person_id()))
  with check (public.hub_is_exec() or (public.hub_is_staff() and author_id = public.hub_person_id()));
drop policy checkins_delete on public.project_checkins;
create policy checkins_delete on public.project_checkins for delete to authenticated
  using (public.hub_is_exec() or (public.hub_is_staff() and author_id = public.hub_person_id()));

-- ---------------------------------------------------------------------------
-- Keep member accounts in step with the roster
-- ---------------------------------------------------------------------------

-- Execs edit the roster but can't write accounts, so this runs with the owner's rights. It only ever
-- touches member and new member accounts: a board account linked to a roster row is never changed here.
create or replace function public.hub_member_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.full_name is distinct from old.full_name or new.email is distinct from old.email then
      -- Only a row with a member account syncs, so only then can a new email clash with another account.
      if new.email is distinct from old.email and new.email is not null
         and exists (select 1 from public.people p where p.member_id = new.id and p.access in ('member', 'new_member'))
         and exists (select 1 from public.people p where p.email = new.email and p.member_id is distinct from new.id)
      then
        raise exception 'Another hub account already uses %. Ask the president to sort it out under People, Hub access.', new.email
          using errcode = 'P0001';
      end if;
      update public.people p set full_name = new.full_name, email = new.email
      where p.member_id = new.id and p.access in ('member', 'new_member');
    end if;
    -- Only a change of roster status turns an account on or off, so re-saving or re-importing a row
    -- doesn't undo the president switching one account off.
    if new.status is distinct from old.status then
      update public.people p set active = (new.status = 'active')
      where p.member_id = new.id and p.access in ('member', 'new_member');
    end if;
    return new;
  end if;
  -- DELETE: member accounts lose sign-in and are switched off; board accounts just lose the link.
  update public.people p
  set access = case when p.access in ('member', 'new_member') then null else p.access end,
      active = case when p.access in ('member', 'new_member') then false else p.active end,
      member_id = null
  where p.member_id = old.id;
  return old;
end $$;
create trigger members_sync after update on public.members for each row execute function public.hub_member_sync();
create trigger members_unlink before delete on public.members for each row execute function public.hub_member_sync();

-- ---------------------------------------------------------------------------
-- What members read (only through these functions)
-- ---------------------------------------------------------------------------

-- The term's events and dated tasks that the caller's account type should see, with only public fields:
-- never check-in codes, notes, owners or task status. New members see everyone + new member items,
-- members see everyone items, PLs see everyone + PL items. Execs see all but board-only tasks by default
-- and can preview another type with p_as (member, new_member, pl) or see everything with 'board'.
-- my_status is the caller's own mark on an event, or 'absent' once attendance is finished for an event
-- that counts and they had joined by then (the same rule as the attendance record).
create or replace function public.hub_timeline(p_term text, p_as text default null)
returns table (
  item_type text, id uuid, title text, details text, starts_at timestamptz, day date,
  kind text, location text, counts boolean, audience text, my_status text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_access text := public.hub_access();
  v_member uuid := public.hub_my_member_id();
  v_joined date;
  v_aud text[];
begin
  if v_access is null then
    return;
  end if;
  v_aud := case case when v_access in ('admin', 'exec') then coalesce(p_as, 'staff') else v_access end
    when 'new_member' then array['everyone', 'new_members']
    when 'member' then array['everyone']
    when 'pl' then array['everyone', 'pls']
    when 'board' then array['everyone', 'new_members', 'pls', 'board']
    else array['everyone', 'new_members', 'pls']
  end;
  select m.joined_on into v_joined from public.members m where m.id = v_member;

  return query
  select 'event'::text, e.id, e.title, null::text, e.starts_at, (e.starts_at at time zone 'America/Chicago')::date,
    e.kind, e.location, e.counts, e.audience,
    case when v_member is null then null::text else coalesce(
      (select a.status from public.attendance a where a.event_id = e.id and a.member_id = v_member),
      case when e.counts and e.attendance_taken and e.historical_headcount is null
                and v_joined <= (e.starts_at at time zone 'America/Chicago')::date then 'absent' end
    ) end
  from public.events e
  where e.term_id = p_term and e.audience = any (v_aud)
  union all
  select 'task'::text, t.id, t.title, t.details, null::timestamptz, t.due_on,
    t.category, null::text, null::boolean, t.audience, null::text
  from public.tasks t
  where t.term_id = p_term and t.due_on is not null and t.audience = any (v_aud)
  order by 6, 5 nulls last, 3;
end $$;

-- The caller's own attendance record this term (null if their account isn't linked to the roster).
create or replace function public.hub_my_attendance() returns json
language sql stable security definer set search_path = '' as $$
  select row_to_json(x) from public.member_attendance x where x.member_id = public.hub_my_member_id()
$$;

-- Projects the caller is on the team for: what they need to work, without internal notes, check-ins,
-- scores or client contacts.
create or replace function public.hub_my_projects()
returns table (
  id uuid, term_id text, client_name text, client_type text, summary text, stage text,
  pl_name text, pl_email text, team text[]
)
language sql stable security definer set search_path = '' as $$
  select pr.id, pr.term_id, pr.client_name, pr.client_type, pr.summary, pr.stage,
    case when pl.active then pl.full_name end, case when pl.active then pl.email end,
    array(select m2.full_name from public.project_members pm2 join public.members m2 on m2.id = pm2.member_id
          where pm2.project_id = pr.id order by m2.full_name)
  from public.project_members pm
  join public.projects pr on pr.id = pm.project_id
  left join public.people pl on pl.id = pr.pl_id
  where pm.member_id = public.hub_my_member_id() and pr.stage <> 'lost'
  order by pr.created_at desc
$$;

-- ---------------------------------------------------------------------------
-- Giving roster members accounts (president only; runs with the caller's rights)
-- ---------------------------------------------------------------------------

-- For each active roster member with an email: create a member or new member account; or leave an existing
-- member account as it is; or turn a row with no sign-in, or a former board member's switched-off account,
-- into a member account; or, for someone still on the board, just link their roster row and leave their access alone.
-- Returns how many accounts were created or changed.
create or replace function public.hub_member_accounts(p_members uuid[], p_access text) returns int
language plpgsql security invoker set search_path = '' as $$
declare
  m record;
  v_person public.people%rowtype;
  v_count int := 0;
begin
  if not public.hub_is_admin() then
    raise exception 'Only the president can give hub accounts.' using errcode = '42501';
  end if;
  if p_access is null or p_access not in ('member', 'new_member') then
    raise exception 'Pick New member or Member.' using errcode = '22023';
  end if;
  for m in
    select * from public.members where id = any (p_members) and status = 'active' and email is not null
  loop
    select * into v_person from public.people where member_id = m.id;
    if not found then
      select * into v_person from public.people where email = m.email;
    end if;
    if not found then
      insert into public.people (full_name, email, access, member_id) values (m.full_name, m.email, p_access, m.id);
      v_count := v_count + 1;
    elsif v_person.member_id is not null and v_person.member_id <> m.id then
      null; -- that email's account belongs to another roster row
    elsif v_person.access in ('member', 'new_member') then
      null; -- already has a member account, on or off; its type and on/off are changed under Hub access
    elsif v_person.access is null or not v_person.active then
      -- No sign-in yet, or a former board member whose account was switched off: make it a member account.
      update public.people
      set access = p_access, active = true, member_id = m.id, role_title = null
      where id = v_person.id;
      v_count := v_count + 1;
    elsif v_person.member_id is null then
      update public.people set member_id = m.id where id = v_person.id;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end $$;

-- Roster counts are for the board. Run with the caller's rights so row-level security applies: execs (and
-- the event trigger acting for them) count the roster; member accounts calling it directly get 0.
alter function public.hub_expected_count(uuid, date) security invoker;

comment on table public.members is 'The member roster. Members can have a hub account: a people row with access member or new_member and member_id set to their roster row.';
comment on table public.people is 'Hub accounts: the board (admin, exec), project leads (pl), members and new members (linked to the roster by member_id), and people without sign-in.';

-- ---------------------------------------------------------------------------
-- Function permissions
-- ---------------------------------------------------------------------------

revoke execute on function
  public.hub_is_staff(), public.hub_my_member_id(), public.hub_member_sync(),
  public.hub_timeline(text, text), public.hub_my_attendance(), public.hub_my_projects(),
  public.hub_member_accounts(uuid[], text)
  from public, anon;
grant execute on function
  public.hub_is_staff(), public.hub_my_member_id(), public.hub_timeline(text, text),
  public.hub_my_attendance(), public.hub_my_projects(), public.hub_member_accounts(uuid[], text)
  to authenticated;
grant execute on all functions in schema public to service_role;
