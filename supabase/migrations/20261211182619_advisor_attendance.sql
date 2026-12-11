-- Senior advisors don't count toward GBM attendance.
--
-- A senior advisor is a member account (not admin, exec or pl) whose role is "Senior Advisor" (or "Sr. Advisor"),
-- the same rule as isAdvisor in hub/js/domain.js. They stay active on the roster, but they're never expected at a
-- GBM: they're left out of the attendance record and the at-risk list, and absent or excused marks on them are
-- ignored. When they come and are marked present, they count as an attendee: in the present count, the WUGO list,
-- and that event's roster size.
--
-- events.roster_size is still frozen with everyone when attendance is finished. event_turnout takes out the advisors
-- who were on the roster then (a mark, or joined by the event day) but weren't marked present when it's read, so
-- marking an advisor present (or taking it back) after attendance is finished, or giving someone the role later,
-- keeps the numbers right without a recount. Their roster status isn't checked: advisors stay active while they're
-- advisors, so a later switch to alumni doesn't put them back in an old event's count.

create or replace function public.hub_is_advisor(p_access text, p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_access, '') not in ('admin', 'exec', 'pl')
     and coalesce(p_role, '') ~* '\y(senior|sr\.?)\s+advis[oe]r\y'
$$;

-- Roster ids of the senior advisors the caller can see (the board sees them all).
create or replace function public.hub_advisor_member_ids() returns setof uuid
language sql stable security invoker set search_path = '' as $$
  select p.member_id from public.people p
  where p.member_id is not null and public.hub_is_advisor(p.access, p.role_title)
$$;

create or replace view public.event_turnout with (security_invoker = true) as
with adv as (select id from public.hub_advisor_member_ids() v(id))
select
  e.id, e.term_id, e.kind, e.title, e.starts_at, e.location, e.counts, e.attendance_taken,
  e.historical_headcount, e.note, e.checkin_open,
  coalesce(e.historical_headcount, (select count(*) from public.attendance a where a.event_id = e.id and a.status = 'present'))::int as present_count,
  (select count(*) from public.attendance a where a.event_id = e.id and a.status = 'excused'
     and a.member_id not in (select id from adv))::int as excused_count,
  (select count(*) from public.attendance a where a.event_id = e.id and a.source = 'self')::int as self_count,
  case when e.roster_size is not null and e.historical_headcount is null
       then greatest(0, e.roster_size - (
         select count(*) from public.members m
         where m.id in (select id from adv)
           and not exists (select 1 from public.attendance a where a.event_id = e.id and a.member_id = m.id and a.status = 'present')
           and (exists (select 1 from public.attendance a where a.event_id = e.id and a.member_id = m.id)
                or m.joined_on <= (e.starts_at at time zone 'America/Chicago')::date)
       ))::int
       else e.roster_size end as roster_size,
  case when e.historical_headcount is null and not e.attendance_taken
            and not exists (select 1 from public.attendance a where a.event_id = e.id)
       then true else false end as no_data
from public.events e;

create or replace view public.member_attendance with (security_invoker = true) as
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
  and not exists (select 1 from public.hub_advisor_member_ids() v(id) where v.id = m.id)
group by m.id;

-- The timeline as before, except that a senior advisor only sees their present marks: no absences.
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
  v_advisor boolean;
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
  v_advisor := exists (select 1 from public.hub_advisor_member_ids() v(id) where v.id = v_member);

  return query
  select 'event'::text, e.id, e.title, null::text, e.starts_at, (e.starts_at at time zone 'America/Chicago')::date,
    e.kind, e.location, e.counts, e.audience,
    case when v_member is null then null::text
      when v_advisor then
        (select a.status from public.attendance a where a.event_id = e.id and a.member_id = v_member and a.status = 'present')
      else coalesce(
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

revoke execute on function public.hub_is_advisor(text, text), public.hub_advisor_member_ids() from public, anon;
grant execute on function public.hub_is_advisor(text, text), public.hub_advisor_member_ids() to authenticated, service_role;
