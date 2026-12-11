// Turnout: GBM attendance scoreboard, per-member record, and taking attendance at an event.
import { html, useState, useMemo, useEffect, useRef } from "../../vendor/preact-htm.module.js";
import * as api from "../api.js";
import { useApp, useData, setQuery, navigate, useTitle } from "../state.js";
import { Drawer, Modal, Empty, Loading, Banner, Seg, toast, toastError, confirmDialog, useBusy } from "../ui.js";
import { Icon } from "../icons.js";
import { TurnoutChart } from "../charts.js";
import { CountUp } from "../motion.js";
import { EVENT_KINDS, EVENT_KIND_LABEL, ATT_STATUS, AUDIENCES } from "../domain.js";
import { HUB_URL } from "../config.js";
import { todayISO, fmtShort, fmtTs, fmtTime, pct, chicagoToISO, tsToChicagoParts, tsDayISO, toCSV, downloadText, copyText, normName, normEmail, parseCSV, byKey } from "../util.js";

function shortLabel(title) {
  const gbm = title.match(/^GBM\s*\d+/i);
  if (gbm) return gbm[0].toUpperCase().replace(/\s+/, " ");
  if (/midterm|midpoint/i.test(title)) return "Midterms";
  if (/final/i.test(title)) return "Finals";
  return title.split(/[\s:,]+/).slice(0, 2).join(" ").slice(0, 12);
}
function prevTerm(terms, term) {
  if (!term) return null;
  return [...terms].filter((t) => t.starts_on < term.starts_on).sort(byKey("starts_on", -1))[0] || null;
}
function hasData(e) { return !e.no_data && e.present_count != null && (e.attendance_taken || e.historical_headcount != null); }

// ---------------------------------------------------------------------------
export function TurnoutPage({ route }) {
  const ctx = useApp();
  useTitle("Turnout");
  const view = route.query.get("chart") || "chart";
  const riskOnly = route.query.get("risk") === "1";
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const term = ctx.term;
  const past = prevTerm(ctx.terms, term);
  const now = new Date().toISOString();

  const { data, error, reload } = useData(async () => {
    const [events, members] = await Promise.all([api.eventTurnout(), api.memberAttendance()]);
    return { events, members };
  }, []);

  const termEvents = useMemo(() => (data && term ? data.events.filter((e) => e.term_id === term.id) : []), [data, term]);
  const counted = termEvents.filter((e) => e.counts && hasData(e));
  const lastNow = counted[counted.length - 1];
  const pastCounted = data && past ? data.events.filter((e) => e.term_id === past.id && e.counts && hasData(e)) : [];
  const lastShown = lastNow || pastCounted[pastCounted.length - 1];
  const rates = counted.filter((e) => e.roster_size).map((e) => e.present_count / e.roster_size);
  const avgRate = rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 100) : null;
  const pastRates = pastCounted.filter((e) => e.roster_size).map((e) => e.present_count / e.roster_size);
  const pastAvg = pastRates.length ? Math.round((pastRates.reduce((a, b) => a + b, 0) / pastRates.length) * 100) : null;
  const members = data ? data.members : [];
  const atRisk = members.filter((m) => m.at_risk);
  const selfToReview = termEvents.reduce((a, e) => a + (e.self_count || 0), 0);
  const allowed = (ctx.settings && ctx.settings.excused_allowed) ?? 2;
  const flagAt = (ctx.settings && ctx.settings.unexcused_flag) ?? 2;

  const points = useMemo(() => {
    if (!data) return [];
    const pts = [];
    // Last term's counted events, including ones with no record (drawn as a gap, not a zero).
    const pastAll = past ? data.events.filter((e) => e.term_id === past.id && e.counts && e.starts_at <= now) : [];
    for (const e of pastAll) pts.push({ key: e.id, label: e.title, short: shortLabel(e.title), sub: fmtShort(tsDayISO(e.starts_at)), value: hasData(e) ? e.present_count : null, total: e.roster_size, series: "past", note: e.note || (hasData(e) ? null : "No attendance recorded") });
    for (const e of termEvents.filter((x) => x.counts && x.starts_at <= now)) {
      pts.push({ key: e.id, label: e.title, short: shortLabel(e.title), sub: fmtShort(tsDayISO(e.starts_at)), value: hasData(e) ? e.present_count : null, total: e.roster_size, series: "now", note: hasData(e) ? e.note : "Attendance not marked yet" });
    }
    return pts;
  }, [data]);

  const shownMembers = members
    .filter((m) => !riskOnly || m.at_risk)
    .filter((m) => !search || m.full_name.toLowerCase().includes(search.toLowerCase()) || (m.email || "").includes(search.toLowerCase()));

  const exportMembers = () => {
    const rows = [["Name", "Email", "Class year", "GBMs required", "Present", "Excused", "Unexcused", "Last present", "Flagged"]];
    for (const m of members) rows.push([m.full_name, m.email || "", m.class_year || "", m.required, m.present, m.excused, m.unexcused, m.last_present || "", m.at_risk ? "yes" : "no"]);
    downloadText(`180dc-attendance-${term ? term.id : "term"}-${todayISO()}.csv`, toCSV(rows));
  };

  if (error && !data) return html`<${Banner} tone="bad">Couldn't load turnout. <button class="btn btn--sm btn--ghost" onClick=${reload}>Try again</button><//>`;
  if (!data) return html`<${Loading} label="Loading turnout" />`;

  const nextEvent = termEvents.find((e) => e.starts_at > now);
  const toMark = termEvents.filter((e) => e.counts && e.starts_at <= now && !e.attendance_taken && e.historical_headcount == null);

  return html`<div>
    <div class="page-head">
      <div><h1>Turnout</h1><p>${term ? term.name : ""} · GBM attendance for WUGO and funding. Members get ${allowed} excused absence${allowed === 1 ? "" : "s"}.</p></div>
      <div class="page-head__actions">
        <button class="btn btn--ghost" type="button" onClick=${exportMembers}><${Icon} name="download" />Export CSV</button>
        <button class="btn btn--dark" type="button" onClick=${() => setCreating(true)}><${Icon} name="plus" />New event</button>
      </div>
    </div>

    ${toMark.length ? html`<div style="margin-bottom:16px"><${Banner} tone="warn">
      ${toMark.length === 1 ? html`<a href=${"#/turnout/event/" + toMark[0].id}>${toMark[0].title}</a> still needs attendance marked.` : html`${toMark.length} past events still need attendance marked: ${toMark.map((e, i) => html`${i ? ", " : ""}<a href=${"#/turnout/event/" + e.id}>${shortLabel(e.title)}</a>`)}.`}
      Until it's marked, an event doesn't count toward anyone's record.<//></div>` : null}

    <div class="grid grid--4" style="margin-bottom:16px">
      <div class="card stat">
        <div class="stat__label">${lastNow ? "Last GBM" : "Last GBM (last term)"}</div>
        <div class="stat__value num">${lastShown ? html`<${CountUp} value=${lastShown.present_count} />${lastShown.roster_size ? html`<span class="muted" style="font-size:1rem;font-weight:600"> of ${lastShown.roster_size}</span>` : null}` : "–"}</div>
        <div class="stat__sub">${lastShown ? `${shortLabel(lastShown.title)}, ${fmtShort(tsDayISO(lastShown.starts_at))}${lastShown.roster_size ? ` · ${pct(lastShown.present_count, lastShown.roster_size)}%` : ""}` : "No GBMs marked yet"}</div>
      </div>
      <div class="card stat">
        <div class="stat__label">Average turnout</div>
        <div class="stat__value num">${avgRate != null ? html`<${CountUp} value=${avgRate} suffix="%" />` : "–"}</div>
        <div class="stat__sub">${avgRate != null ? `${counted.length} event${counted.length === 1 ? "" : "s"} this term` : "This term, once GBMs are marked"}${pastAvg != null ? ` · ${pastAvg}% last term` : ""}</div>
      </div>
      <div class="card stat">
        <div class="stat__label">Flagged members</div>
        <div class="stat__value num" style=${atRisk.length ? "color:var(--bad)" : ""}><${CountUp} value=${atRisk.length} /></div>
        <div class="stat__sub">${flagAt}+ unexcused, or over ${allowed} excused${atRisk.length ? html` · <a href="#/turnout?risk=1">See who</a>` : ""}</div>
      </div>
      <div class="card stat">
        <div class="stat__label">Next event</div>
        <div class="stat__value" style="font-size:1.25rem;margin-top:8px">${nextEvent ? html`<a href=${"#/turnout/event/" + nextEvent.id} style="color:inherit">${nextEvent.title}</a>` : "–"}</div>
        <div class="stat__sub">${nextEvent ? fmtTs(nextEvent.starts_at) : "Nothing scheduled"}${selfToReview ? ` · ${selfToReview} self check-in${selfToReview === 1 ? "" : "s"} to review` : ""}</div>
      </div>
    </div>

    <section class="card" style="margin-bottom:16px" aria-labelledby="to-trend">
      <div class="card__head"><h2 id="to-trend">Turnout by event</h2>
        <${Seg} label="Show as" value=${view} options=${[{ value: "chart", label: "Chart" }, { value: "table", label: "Table" }]} onChange=${(v) => setQuery({ chart: v === "chart" ? null : v })} /></div>
      <div class="card__body">
        ${!points.length ? html`<p class="small muted">No events with attendance yet.</p>` : view === "chart"
          ? html`<${TurnoutChart} points=${points} title="Members present at each counted event, last term and this term" />`
          : html`<div class="table-wrap"><table class="table"><thead><tr><th>Event</th><th>Date</th><th>Term</th><th class="num">Present</th><th class="num">Roster</th><th class="num">Rate</th></tr></thead>
              <tbody>${points.map((p) => html`<tr key=${p.key}><td>${p.label}${p.note ? html`<div class="xs muted">${p.note}</div>` : null}</td><td>${p.sub}</td><td>${p.series === "now" ? "This term" : "Last term"}</td>
                <td class="num">${p.value ?? "–"}</td><td class="num">${p.total ?? "–"}</td><td class="num">${p.value != null && p.total ? pct(p.value, p.total) + "%" : "–"}</td></tr>`)}</tbody></table></div>`}
      </div>
    </section>

    <div class="grid grid--home">
      <section class="card" aria-labelledby="to-members">
        <div class="card__head"><h2 id="to-members">Members</h2><span class="small muted">${members.length} active</span></div>
        <div class="card__body">
          <div class="filters" style="margin-bottom:10px">
            <label class="sr-only" for="tm-q">Search members</label>
            <input class="input input--sm" id="tm-q" type="search" placeholder="Search members" value=${search} onInput=${(e) => setSearch(e.currentTarget.value)} />
            <label class="check"><input type="checkbox" checked=${riskOnly} onChange=${(e) => setQuery({ risk: e.currentTarget.checked ? "1" : null })} />Flagged only</label>
          </div>
          ${!members.length ? html`<${Empty} title="No members on the roster" action=${html`<a class="btn btn--ghost" href="#/people?tab=members">Add or import members</a>`}>Import the roster to start tracking attendance.<//>`
            : html`<div class="table-wrap"><table class="table">
              <thead><tr><th>Name</th><th class="num">Attended</th><th>Excused</th><th class="num">Unexcused</th><th>Last there</th><th>Status</th></tr></thead>
              <tbody>${shownMembers.map((m) => html`<tr key=${m.member_id}>
                <td><strong>${m.full_name}</strong>${m.class_year ? html`<span class="xs muted"> '${String(m.class_year).slice(2)}</span>` : null}</td>
                <td class="num">${m.required ? `${m.present} of ${m.required}` : "–"}</td>
                <td><span class="dots" role="img" aria-label=${`${m.excused} of ${allowed} excused absences used`}>
                  ${Array.from({ length: Math.max(allowed, m.excused) }, (_, i) => html`<i key=${i} class=${i < m.excused ? (i >= allowed ? "over" : "on") : ""}></i>`)}
                </span> <span class="xs muted num">${m.excused}/${allowed}</span></td>
                <td class="num" style=${m.unexcused >= flagAt ? "color:var(--bad);font-weight:700" : ""}>${m.unexcused}</td>
                <td class="small">${m.last_present ? fmtShort(m.last_present) : html`<span class="muted">–</span>`}</td>
                <td>${m.at_risk ? html`<span class="pill pill--bad"><${Icon} name="alert" />Flagged</span>` : m.required ? html`<span class="pill pill--good"><${Icon} name="check" />OK</span>` : html`<span class="pill">No GBMs yet</span>`}</td>
              </tr>`)}</tbody></table></div>
              ${!shownMembers.length ? html`<p class="small muted" style="padding:12px">No members match.</p>` : null}`}
        </div>
      </section>

      <section class="card" aria-labelledby="to-events">
        <div class="card__head"><h2 id="to-events">${term ? term.name : ""} events</h2></div>
        <div class="card__body">
          ${!termEvents.length ? html`<p class="small muted">No events yet.</p>` : html`<ul style="list-style:none;margin:0;padding:0">
            ${termEvents.map((e) => {
              const isPast = e.starts_at <= now;
              return html`<li key=${e.id} style="padding:10px 0;border-bottom:1px solid var(--line)">
                <a href=${"#/turnout/event/" + e.id} class="row" style="text-decoration:none;color:inherit;flex-wrap:nowrap;align-items:flex-start">
                  <div style="min-width:0;flex:1"><strong class="small">${e.title}</strong>
                    <div class="xs muted">${fmtTs(e.starts_at)}${e.counts ? "" : " · doesn't count"}</div></div>
                  ${e.checkin_open ? html`<span class="pill pill--info"><${Icon} name="qr" />Check-in open</span>`
                    : hasData(e) ? html`<span class="pill pill--good num">${e.present_count}${e.roster_size ? `/${e.roster_size}` : ""}</span>`
                    : isPast && e.counts ? html`<span class="pill pill--warn">Mark attendance</span>` : html`<span class="pill">${isPast ? "Done" : "Upcoming"}</span>`}
                </a></li>`;
            })}
          </ul>`}
        </div>
      </section>
    </div>

    ${creating ? html`<${EventDrawer} event=${{ term_id: term && term.id }} onClose=${() => setCreating(false)} onSaved=${(e) => { setCreating(false); navigate("/turnout/event/" + e.id); }} />` : null}
  </div>`;
}

// ---------------------------------------------------------------------------
export function EventPage({ id }) {
  const ctx = useApp();
  const [editing, setEditing] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [search, setSearch] = useState("");
  const [busy, run] = useBusy();
  const { data, error, reload, setData } = useData(async () => {
    const [event, members, att, advisors] = await Promise.all([api.getEvent(id), api.listMembers(), api.listAttendance(id), api.advisorMemberIds()]);
    return { event, allMembers: members, att, advisors };
  }, [id]);
  useTitle(data && data.event ? data.event.title : "Event");

  if (error && !data) return html`<${Banner} tone="bad">Couldn't load this event. <button class="btn btn--sm btn--ghost" onClick=${reload}>Try again</button><//>`;
  if (!data) return html`<${Loading} label="Loading event" />`;
  const e = data.event;
  if (!e) return html`<${Empty} title="Event not found" action=${html`<a class="btn btn--ghost" href="#/turnout">Back to turnout</a>`}>It may have been deleted.<//>`;

  const byMember = Object.fromEntries(data.att.map((a) => [a.member_id, a]));
  // Who's listed: active members who had joined by the event date, plus anyone already marked for it (a mark
  // means they were a member then, even if they've since left). Senior advisors are listed so they can be marked
  // present, but they only count on the roster when they came; their other marks are ignored.
  const eventDay = tsDayISO(e.starts_at);
  const isAdv = (memberId) => data.advisors.has(memberId);
  const counted = (a) => !isAdv(a.member_id) || a.status === "present";
  const listed = data.allMembers.filter((m) => byMember[m.id] || (m.status === "active" && (!m.joined_on || m.joined_on <= eventDay)));
  const roster = listed.filter((m) => !isAdv(m.id) || (byMember[m.id] && byMember[m.id].status === "present"));
  const advisorsListed = listed.length - roster.length;
  const counts = { present: 0, excused: 0, absent: 0 };
  for (const a of data.att) if (counted(a)) counts[a.status]++;
  // The frozen roster size counts everyone; take out the advisors who were on the roster then and didn't come,
  // whatever their roster status is now (the same rule as the Turnout page).
  const advisorsOut = data.allMembers.filter((m) => isAdv(m.id) && !(byMember[m.id] && byMember[m.id].status === "present")
    && (byMember[m.id] || !m.joined_on || m.joined_on <= eventDay)).length;
  const rosterSize = e.roster_size == null ? null : Math.max(0, e.roster_size - advisorsOut);
  const unmarked = roster.filter((m) => !byMember[m.id]);
  const selfRows = data.att.filter((a) => a.source === "self");
  const historical = e.historical_headcount != null;
  const setEvent = (ev) => setData((d) => ({ ...d, event: ev }));
  const mergeAtt = (rows, removedIds = []) => setData((d) => {
    const keep = d.att.filter((a) => !removedIds.includes(a.member_id) && !rows.some((r) => r.member_id === a.member_id));
    return { ...d, att: [...keep, ...rows] };
  });

  const mark = async (member, status) => {
    const cur = byMember[member.id];
    const prev = data.att;
    try {
      if (cur && cur.status === status) {
        mergeAtt([], [member.id]);
        await api.clearAttendance(e.id, [member.id]);
      } else {
        mergeAtt([{ event_id: e.id, member_id: member.id, status, source: "exec" }]);
        const saved = await api.setAttendance(e.id, [{ member_id: member.id, status }]);
        mergeAtt(saved);
      }
    } catch (err) {
      setData((d) => ({ ...d, att: prev }));
      toastError(err);
    }
  };
  const markRest = async (status) => {
    if (!unmarked.length) return;
    const ok = await confirmDialog({ title: `Mark ${unmarked.length} unmarked member${unmarked.length === 1 ? "" : "s"} ${status}?`, body: "Members you've already marked stay as they are.", confirmLabel: `Mark ${status}` });
    if (!ok) return;
    const saved = await run(() => api.setAttendance(e.id, unmarked.map((m) => ({ member_id: m.id, status }))), `Marked ${unmarked.length} ${status}.`);
    if (saved) mergeAtt(saved);
  };
  const confirmSelf = async () => {
    const saved = await run(() => api.setAttendance(e.id, selfRows.map((a) => ({ member_id: a.member_id, status: a.status }))), "Self check-ins confirmed.");
    if (saved) mergeAtt(saved);
  };
  const setTaken = async (taken) => {
    if (taken && unmarked.length) {
      const ok = await confirmDialog({ title: "Finish attendance?", body: `${unmarked.length} member${unmarked.length === 1 ? " is" : "s are"} still unmarked and will count as absent.`, confirmLabel: "Finish and count it" });
      if (!ok) return;
    }
    const saved = await run(() => api.saveEvent({ id: e.id, attendance_taken: taken, ...(taken ? { checkin_open: false } : {}) }), taken ? "Attendance finished. It now counts toward everyone's record." : "Attendance reopened.");
    if (saved) setEvent(saved);
  };
  // WUGO wants the people who came, so the file lists attendees only (one row each).
  const attendees = roster.filter((m) => byMember[m.id] && byMember[m.id].status === "present").sort(byKey("full_name"));
  const exportWugo = () => {
    const rows = [["Name", "Email", "WUGO ID"]];
    for (const m of attendees) rows.push([m.full_name, m.email || "", m.wugo_id || ""]);
    downloadText(`attendees-${eventDay}-${e.title.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}.csv`, toCSV(rows));
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `Delete ${e.title}?`, body: "Its attendance records are deleted too. This can't be undone.", confirmLabel: "Delete event", danger: true }))) return;
    const ok = await run(() => api.deleteEvent(e.id), "Event deleted.");
    if (ok) navigate("/turnout");
  };

  const shown = listed.filter((m) => !search || m.full_name.toLowerCase().includes(search.toLowerCase()) || (m.email || "").includes(search.toLowerCase()));

  return html`<div>
    <a href="#/turnout" class="row small" style="gap:4px;margin-bottom:10px;text-decoration:none"><${Icon} name="arrowLeft" size=${14} />Turnout</a>
    <div class="page-head">
      <div><h1>${e.title}</h1><p>${fmtTs(e.starts_at)}${e.location ? ` · ${e.location}` : ""} · ${EVENT_KIND_LABEL[e.kind]}${e.counts ? "" : " · doesn't count toward attendance"}</p></div>
      <div class="page-head__actions">
        <button class="btn btn--ghost" type="button" onClick=${() => setEditing(true)}><${Icon} name="edit" />Edit</button>
        <button class="btn btn--ghost" type="button" disabled=${!attendees.length} onClick=${exportWugo}><${Icon} name="download" />Attendees for WUGO</button>
        ${e.attendance_taken
          ? html`<button class="btn btn--ghost" type="button" disabled=${busy} onClick=${() => setTaken(false)}>Reopen attendance</button>`
          : !historical ? html`<button class="btn btn--dark" type="button" disabled=${busy} onClick=${() => setTaken(true)}><${Icon} name="check" />Finish attendance</button>` : null}
      </div>
    </div>

    ${historical ? html`<div style="margin-bottom:16px"><${Banner} tone="info">Headcount only: ${e.historical_headcount}${e.roster_size ? ` of ${e.roster_size}` : ""} attended. This event was entered without per-person records.${e.note ? ` ${e.note}` : ""}<//></div>` : null}
    ${e.attendance_taken && !historical ? html`<div style="margin-bottom:16px"><${Banner} tone="good">Attendance is finished${rosterSize ? ` (${counts.present} of ${rosterSize} present)` : ""}. You can still change marks; reopen to treat unmarked members as not yet marked.<//></div>` : null}

    <div class="grid grid--4" style="margin-bottom:16px">
      <div class="card stat"><div class="stat__label">Present</div><div class="stat__value num" style="color:var(--good)"><${CountUp} value=${counts.present} /></div><div class="stat__sub">${roster.length ? pct(counts.present, roster.length) + "% of the roster" : ""}</div></div>
      <div class="card stat"><div class="stat__label">Excused</div><div class="stat__value num"><${CountUp} value=${counts.excused} /></div></div>
      <div class="card stat"><div class="stat__label">Absent</div><div class="stat__value num"><${CountUp} value=${counts.absent + (e.attendance_taken ? unmarked.length : 0)} /></div><div class="stat__sub">${e.attendance_taken && unmarked.length ? `${unmarked.length} unmarked counted absent` : ""}</div></div>
      <div class="card stat"><div class="stat__label">Unmarked</div><div class="stat__value num"><${CountUp} value=${e.attendance_taken ? 0 : unmarked.length} /></div><div class="stat__sub">${selfRows.length ? `${selfRows.length} checked themselves in` : ""}</div></div>
    </div>

    <div class="pdetail">
      <section class="card" aria-labelledby="ev-roster">
        <div class="card__head"><h2 id="ev-roster">Roster</h2><span class="small muted">${roster.length} member${roster.length === 1 ? "" : "s"}${advisorsListed ? `, plus ${advisorsListed} senior advisor${advisorsListed === 1 ? " who only counts" : "s who only count"} if they come` : ""}</span></div>
        <div class="card__body">
          ${selfRows.length ? html`<div style="margin-bottom:12px"><${Banner} tone="info">${selfRows.length} member${selfRows.length === 1 ? "" : "s"} checked in with the room code (marked "Self" below). Check them against the room before WUGO.
            <div style="margin-top:8px"><button class="btn btn--sm btn--ghost" type="button" disabled=${busy} onClick=${confirmSelf}><${Icon} name="check" />Confirm all self check-ins</button></div><//></div>` : null}
          <div class="filters" style="margin-bottom:8px">
            <label class="sr-only" for="ev-q">Search roster</label>
            <input class="input input--sm" id="ev-q" type="search" placeholder="Search roster" value=${search} onInput=${(ev) => setSearch(ev.currentTarget.value)} />
            <button class="btn btn--ghost btn--sm" type="button" onClick=${() => setPasting(true)}><${Icon} name="list" />Paste a list</button>
            ${unmarked.length && !e.attendance_taken ? html`<button class="btn btn--quiet btn--sm" type="button" disabled=${busy} onClick=${() => markRest("present")}>Rest present</button>
              ${e.checkin_open ? null : html`<button class="btn btn--quiet btn--sm" type="button" disabled=${busy} onClick=${() => markRest("absent")}>Rest absent</button>`}` : null}
          </div>
          ${!listed.length ? html`<${Empty} title="No members on the roster" action=${html`<a class="btn btn--ghost" href="#/people?tab=members">Add members</a>`}>Add the roster before taking attendance.<//>`
            : html`<table class="att-grid"><tbody>
              ${shown.map((m) => {
                const a = byMember[m.id];
                return html`<tr key=${m.id}>
                  <td><strong class="small">${m.full_name}</strong>${m.status !== "active" ? html` <span class="pill">Inactive</span>` : null}${isAdv(m.id) ? html` <span class="pill pill--green">Senior advisor</span>` : null}${a && a.source === "self" ? html` <span class="pill pill--info">Self</span>` : null}
                    ${!a && e.attendance_taken && !isAdv(m.id) ? html` <span class="pill">Counted absent</span>` : null}
                    <div class="xs muted">${m.email || ""}</div></td>
                  <td style="text-align:right"><div class="att-toggle" role="group" aria-label=${`Attendance for ${m.full_name}`}>
                    ${ATT_STATUS.map((s) => html`<button key=${s.value} type="button" class=${s.cls} aria-pressed=${String(!!a && a.status === s.value)} onClick=${() => mark(m, s.value)}
                      aria-label=${s.label}><span class="att-long" aria-hidden="true">${s.label}</span><span class="att-letter" aria-hidden="true">${s.short}</span></button>`)}
                  </div></td>
                </tr>`;
              })}
            </tbody></table>
            ${!shown.length ? html`<p class="small muted" style="padding:10px">No members match.</p>` : null}`}
        </div>
      </section>

      <div class="stack">
        <${CheckinPanel} event=${e} rosterSize=${roster.length} onChange=${setEvent} onRefresh=${reload} />
        <section class="card"><div class="card__head"><h2>WUGO</h2></div><div class="card__body small">
          <p>After the event, download the attendee list (${attendees.length} present: name, email and WUGO ID) and add them to the event's attendance in WUGO. Funding depends on WUGO attendance, so do it the same night.</p>
          <button class="btn btn--ghost btn--sm" type="button" style="margin-top:10px" disabled=${!attendees.length} onClick=${exportWugo}><${Icon} name="download" />Download attendees CSV</button>
        </div></section>
        ${ctx.isExec ? html`<button class="btn btn--quiet btn--sm" type="button" style="justify-self:start;color:var(--bad)" onClick=${remove} disabled=${busy}><${Icon} name="trash" />Delete this event</button>` : null}
      </div>
    </div>

    ${editing ? html`<${EventDrawer} event=${e} onClose=${() => setEditing(false)} onSaved=${(ev) => { setEditing(false); setEvent(ev); }} />` : null}
    ${pasting ? html`<${PasteModal} members=${listed} onClose=${() => setPasting(false)}
      onApply=${async (ids) => {
        const saved = await run(() => api.setAttendance(e.id, ids.map((member_id) => ({ member_id, status: "present" }))), `Marked ${ids.length} present.`);
        if (saved) { mergeAtt(saved); setPasting(false); }
      }} />` : null}
  </div>`;
}

function CheckinPanel({ event: e, rosterSize = 0, onChange, onRefresh }) {
  const [busy, run] = useBusy();
  const qrRef = useRef(null);
  const link = e.checkin_code ? `${HUB_URL}checkin/?code=${e.checkin_code}` : "";
  const start = new Date(e.starts_at).getTime();
  const nowMs = Date.now();
  const inWindow = nowMs >= start - 6 * 3600e3 && nowMs <= start + 6 * 3600e3;

  useEffect(() => {
    if (!e.checkin_open || !link || !qrRef.current || !window.qrcode) return;
    try {
      const qr = window.qrcode(0, "M");
      qr.addData(link);
      qr.make();
      qrRef.current.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      const svg = qrRef.current.querySelector("svg");
      if (svg) { svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "QR code for the check-in page"); }
    } catch { /* the code and link still work */ }
  }, [e.checkin_open, link]);

  const toggle = async (open) => {
    const code = await run(() => api.setCheckin(e.id, open), open ? "Check-in is open." : "Check-in closed.");
    if (code !== false) onChange({ ...e, checkin_open: open, checkin_code: open ? code : e.checkin_code });
  };

  return html`<section class="card" aria-labelledby="ev-checkin"><div class="card__head"><h2 id="ev-checkin">Self check-in</h2>
    ${e.checkin_open ? html`<span class="pill pill--info">Open</span>` : null}</div>
    <div class="card__body">
      ${e.checkin_open ? html`
        <p class="small muted">Put this on the screen. Members enter the code and their email at the link.</p>
        <div class="checkin-code num" style="margin:10px 0" aria-label=${"Check-in code " + e.checkin_code.split("").join(" ")}>${e.checkin_code}</div>
        <div class="qr" ref=${qrRef}></div>
        <div class="linkbox" style="margin-top:12px"><code>${link}</code>
          <button class="btn btn--ghost btn--sm" type="button" onClick=${async () => toast((await copyText(link)) ? "Link copied." : "Couldn't copy. Select the link instead.")}><${Icon} name="copy" />Copy</button></div>
        ${!inWindow ? html`<p class="small" style="margin-top:10px;color:var(--warn)">Check-in only accepts entries within 6 hours of the start time.</p>` : null}
        ${e.checkin_attempts > 2 * rosterSize + 20 ? html`<div style="margin-top:10px"><${Banner} tone="warn">${e.checkin_attempts} check-in attempts so far for ${rosterSize} members. Someone may be entering other people's emails, so check the Self marks against the room before you finish.<//></div>` : null}
        <div class="row" style="margin-top:12px">
          <button class="btn btn--dark btn--sm" type="button" disabled=${busy} onClick=${() => toggle(false)}>Close check-in</button>
          <button class="btn btn--quiet btn--sm" type="button" onClick=${onRefresh}><${Icon} name="refresh" />Refresh list</button>
        </div>`
      : html`
        <p class="small muted">Opening check-in makes a new 6-letter code for the room. It works within 6 hours of the start time, marks members present, and never changes a mark you've made.</p>
        <button class="btn btn--dark btn--sm" type="button" style="margin-top:12px" disabled=${busy || e.attendance_taken} onClick=${() => toggle(true)}><${Icon} name="qr" />Open check-in</button>
        ${e.attendance_taken ? html`<p class="xs muted" style="margin-top:8px">Reopen attendance to run check-in again.</p>` : null}`}
    </div></section>`;
}

function PasteModal({ members, onClose, onApply }) {
  const [text, setText] = useState("");
  const result = useMemo(() => {
    const byEmail = new Map(members.filter((m) => m.email).map((m) => [m.email, m]));
    const byName = new Map(members.map((m) => [normName(m.full_name), m]));
    const matched = new Map();
    const missed = [];
    for (const raw of text.split(/[\n;]+/)) {
      const line = raw.trim();
      if (!line) continue;
      const email = (line.match(/[^\s,<>"]+@[^\s,<>"]+/) || [])[0];
      let m = email ? byEmail.get(normEmail(email)) : null;
      if (!m) {
        const name = normName(line.replace(/[^\s,<>"]+@[^\s,<>"]+/, ""));
        m = byName.get(name) || null;
        if (!m && name) {
          const hits = members.filter((x) => normName(x.full_name).startsWith(name + " ") || normName(x.full_name) === name);
          if (hits.length === 1) m = hits[0];
        }
      }
      if (m) matched.set(m.id, m); else missed.push(line);
    }
    return { matched: [...matched.values()], missed };
  }, [text, members]);
  return html`<${Modal} title="Mark a list present" onClose=${onClose} labelId="paste-title">
    <p class="small muted">Paste names or emails, one per line, from a sign-in sheet, Google Form or Zoom list.</p>
    <label class="sr-only" for="paste-text">Names or emails</label>
    <textarea class="textarea" id="paste-text" style="margin-top:10px;min-height:140px" value=${text} onInput=${(e) => setText(e.currentTarget.value)} data-autofocus></textarea>
    ${text.trim() ? html`<p class="small" style="margin-top:10px"><strong>${result.matched.length}</strong> matched${result.missed.length ? html`, <strong style="color:var(--bad)">${result.missed.length}</strong> not found` : ""}.</p>
      ${result.missed.length ? html`<p class="xs muted" style="margin-top:4px">Not found: ${result.missed.slice(0, 8).join("; ")}${result.missed.length > 8 ? "…" : ""}</p>` : null}` : null}
    <div class="form-actions">
      <button class="btn btn--ghost" type="button" onClick=${onClose}>Cancel</button>
      <button class="btn btn--dark" type="button" disabled=${!result.matched.length} onClick=${() => onApply(result.matched.map((m) => m.id))}>Mark ${result.matched.length || ""} present</button>
    </div>
  <//>`;
}

export function EventDrawer({ event, onClose, onSaved }) {
  const ctx = useApp();
  const isNew = !event.id;
  const parts = tsToChicagoParts(event.starts_at);
  const [f, setF] = useState({
    title: event.title || "", kind: event.kind || "gbm", term_id: event.term_id || (ctx.term && ctx.term.id) || "",
    day: parts.day || todayISO(), time: parts.time || "19:00", location: event.location || "",
    counts: event.counts ?? true, note: event.note || "", audience: event.audience || "everyone",
    historical_headcount: event.historical_headcount ?? "", roster_size: event.roster_size ?? "",
  });
  const [err, setErr] = useState(null);
  const [busy, run] = useBusy();
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });
  const int = (v) => (v === "" || v == null ? null : Math.max(0, parseInt(v, 10)));

  const save = async (ev) => {
    ev && ev.preventDefault();
    setErr(null);
    if (!f.title.trim()) { setErr("Give the event a title."); return; }
    if (!f.day) { setErr("Pick a date."); return; }
    const head = int(f.historical_headcount);
    const row = {
      ...(isNew ? {} : { id: event.id }),
      title: f.title.trim(), kind: f.kind, term_id: f.term_id, starts_at: chicagoToISO(f.day, f.time || "19:00"),
      location: f.location.trim() || null, counts: !!f.counts, note: f.note.trim() || null, audience: f.audience,
      historical_headcount: head, ...(head != null ? { roster_size: int(f.roster_size), attendance_taken: true } : {}),
    };
    const saved = await run(() => api.saveEvent(row), isNew ? "Event added." : "Event saved.");
    if (saved) onSaved(saved);
  };

  return html`<${Drawer} title=${isNew ? "New event" : "Edit event"} onClose=${onClose}
    footer=${html`<button class="btn btn--ghost" type="button" onClick=${onClose}>Cancel</button>
      <button class="btn btn--dark" type="submit" form="event-form" disabled=${busy}>${busy ? "Saving…" : isNew ? "Add event" : "Save"}</button>`}>
    <form id="event-form" onSubmit=${save} novalidate>
      <div class="field"><label for="e-title">Title</label><input class="input" id="e-title" data-autofocus placeholder="GBM 5: Case workshop" value=${f.title} onInput=${set("title")} maxlength="160" /></div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="e-day">Date</label><input class="input" id="e-day" type="date" value=${f.day} onInput=${set("day")} /></div>
        <div class="field"><label for="e-time">Start (Central)</label><input class="input" id="e-time" type="time" value=${f.time} onInput=${set("time")} /></div>
      </div>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label for="e-kind">Kind</label><select class="select" id="e-kind" value=${f.kind}
          onChange=${(e) => { const kind = e.currentTarget.value; setF({ ...f, kind, counts: kind === "gbm" || kind === "presentation" ? true : f.counts }); }}>
          ${EVENT_KINDS.map((k) => html`<option value=${k.value}>${k.label}</option>`)}</select></div>
        <div class="field"><label for="e-term">Term</label><select class="select" id="e-term" value=${f.term_id} onChange=${set("term_id")}>
          ${ctx.terms.map((t) => html`<option value=${t.id}>${t.name}</option>`)}</select></div>
      </div>
      <div class="field"><label for="e-loc">Location</label><input class="input" id="e-loc" placeholder="Simon 113" value=${f.location} onInput=${set("location")} maxlength="160" /></div>
      <label class="check" style="margin-top:14px"><input type="checkbox" checked=${f.counts} onChange=${(e) => setF({ ...f, counts: e.currentTarget.checked })} />Counts toward attendance (GBMs and presentations)</label>
      <div class="field"><label for="e-aud">Who sees it on the timeline</label>
        <select class="select" id="e-aud" value=${f.audience} onChange=${set("audience")}>
          ${AUDIENCES.filter((a) => a.value !== "board" || f.audience === "board").map((a) => html`<option value=${a.value}>${a.label}: ${a.hint}</option>`)}</select></div>
      <div class="field"><label for="e-note">Note (board only)</label><input class="input" id="e-note" value=${f.note} onInput=${set("note")} maxlength="500" /></div>
      <details style="margin-top:16px"><summary class="small" style="cursor:pointer;font-weight:650">Past event without per-person records</summary>
        <p class="xs muted" style="margin:8px 0">For old events where you only have a headcount. Leave blank for normal events.</p>
        <div class="field-row">
          <div class="field"><label for="e-head">Headcount</label><input class="input" id="e-head" type="number" min="0" value=${f.historical_headcount} onInput=${set("historical_headcount")} /></div>
          <div class="field"><label for="e-roster">Roster size then</label><input class="input" id="e-roster" type="number" min="0" value=${f.roster_size} onInput=${set("roster_size")} /></div>
        </div>
      </details>
      ${err ? html`<p class="error-text" role="alert" style="margin-top:12px">${err}</p>` : null}
    </form>
  <//>`;
}
