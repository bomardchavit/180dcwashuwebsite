# 180 Degrees Consulting WashU website

The 180 Degrees Consulting WashU website: plain HTML, CSS and a little JavaScript. No build step and no dependencies, so it can be hosted anywhere that serves static files.

## The design

Clean and modern, built around the club's own identity: the 180 DC globe logo, its dark green and bright green, and the *Plus Jakarta Sans* typeface. Pages use generous space, rounded photos of members and Saint Louis, and thin rules to organise content, with the bright green kept for buttons and highlights.

Motion stays quiet: headlines rise into place on load, the globe logo in the home hero floats gently and leans toward the pointer, sections and photos ease in as you reach them, the mission statement fills in as you read, and the numbers count up. Everything respects the visitor's reduced-motion setting, and the content stays fully visible if JavaScript is off or fails to load.

## Structure

```
index.html              Home
our-team/index.html     Our Team
services/index.html     Services (includes the contact form)
recruitment/index.html  Recruitment (timeline and FAQ)
assets/css/site.css     All styles: colours, type, layout, components, motion
assets/js/site.js       Smooth scrolling, header, menu, hero logo, reveals, counters,
                        people strip, capability index, timeline, FAQ, contact form
assets/images/          Photos and logos (logo-globe-large.webp is the hero globe)
```

## Preview locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Pages link to each other with relative paths, so use a local server rather than opening the files directly.

## Deploy

The site is hosted on **Vercel** at **https://180dcwashu.com**, connected to this GitHub repository: pushing to `main` updates the live site within a minute or two, and every other branch gets its own preview link. There is no build step.

- `vercel.json` sets headers for the 180 DC Hub (no caching of stale code, no search indexing) and the daily keep-alive cron.
- `.vercelignore` keeps the database, tests and tooling out of the deployed site.
- **Hub changes that touch the database go out in this order**: apply new files in `supabase/migrations/` to the Supabase project first (`npx supabase@2 db push`), then redeploy the sign-in link function if it changed (`npx supabase@2 functions deploy hub-admin --no-verify-jwt`), and only then push to `main`. The new page code expects the new database, so the other way round breaks the live hub until the migration runs.
- The `CNAME` file is left over from GitHub Pages; the domain's DNS points at Vercel.

## Editing content

- **Text**: edit the HTML directly.
- **Capabilities**: each capability is one `<li class="cap-card">` on the home page and one `<article class="cap">` (plus its link in the index) on the Services page. The animated diagrams are inline SVG inside each one.
- **Team members**: each person is one `<li class="person">` in `our-team/index.html` (and in the leadership strip on the home page). Copy an existing one, then change the photo, name, role and Calendly link.
- **Numbers on the home page**: each count animates up to the number in its `data-count` attribute, so change the attribute and the text together.
- **Logos**: client and employer logos are `<li class="logos__item">` cards and the `marquee` list; add or remove items as needed.
- **Images**: add files to `assets/images/` and reference them by name.
- **Colours and fonts**: the design tokens are at the top of `assets/css/site.css`. The typeface is *Plus Jakarta Sans* from Google Fonts.

## Contact form

A static site has no form backend, so the Services page form opens the visitor's email app with their message filled in. It is addressed to `washu@180dc.org`; change the form's `data-mailto` attribute to route it elsewhere, or point the form at a form service such as Formspree if you prefer.

## 180 DC Hub (`/hub/`)

A private web app for 180DC members, project leads and the exec board at **https://180dcwashu.com/hub/**. The board uses three parts:

- **Projects**: one card per client with the team, project lead, SOW status, weekly check-ins, midterm and final rubric scores, and the final deck. A project can't be closed until its deck is uploaded or linked.
- **Tasks**: the semester plan, week by week, as tasks with owners and due dates (week, owner and board views).
- **Turnout**: GBM attendance per member, excused absences used out of 2, the turnout trend against last term, and a CSV export for WUGO. Members check themselves in at **/hub/checkin/** with the code shown on screen.

Everyone also gets a **Timeline**: the term's GBMs, events and key dates, filtered by account type. Each event has a "Who sees it on the timeline" setting (Everyone, the default, New members or Project leads). Each task has "Show on the timeline": No (the default, board only) or Yes for everyone, new members or PLs; a task needs a due date to show. Members see their own attendance and their project on Home. At the top of the Timeline, a **Term at a glance** chart puts every GBM, presentation, event and milestone on one line per kind across the term; pick a dot to jump to it in the list.

Everyone also has a **profile** and the **Directory**. Under Account, each person adds a photo, pronouns, a headline, major, class year, hometown, LinkedIn, a short bio, interests and a banner color. Photos open in a cropper: drag to move, pinch, scroll or use the slider to zoom, turn in 90° steps, and see the result at every size it's shown. The hub keeps the original (readable only by its owner) next to the square it shows, so **Adjust** can reframe a photo later without uploading it again. The Directory is a grid of big photo tiles (or initials on the person's banner color), split into the board and PLs, the senior advisors and the members, with search and one-tap filters for the interests people share most. Emails show only to the board (and to you on your own profile).

The first time someone signs in, a short **welcome** walks them through adding a photo, a few profile details and interests, then shows what's in the menu for their role. **Skip for now** ends it, it doesn't come back once finished or skipped, and Account → **Replay the welcome** opens it again. Account → **Animations** turns the hub's motion off for that browser; it's also off whenever the device asks for reduced motion.

The **Alumni** tab in the Directory is a shared list of past members: their roles at 180 DC and where they are now (job, company, city, LinkedIn, email). Only the president and the people the president ticks under People → Hub access (**Can see and edit the alumni list**, meant for the senior advisors) can open it, and they keep it up to date together. Rows marked **Draft** (the first list, pulled from old Drive rosters, and anything added by CSV import) still need someone to check them. CSV import matches people by email, then name, and uses at most one row per person, so importing the same file twice changes nothing. Someone needs a hub account before they can be ticked.

**Senior advisors** are past board members with a member account. To mark one, open them under People → Hub access → Member accounts and set **Role** to `Senior Advisor`. The Directory then lists them in their own section, shows "Senior Advisor · Alumni" under their name, and tags them in the Member accounts table. Their access stays a member's. They're also left out of GBM attendance: they aren't expected at GBMs, don't appear on Turnout's member list or at-risk list, and get no attendance record on their own Home. On an event page they're listed with a "Senior advisor" tag so you can mark them present when they come; then they count as attendees, in the WUGO list too. Setting or clearing the role also updates the counts of GBMs that are already finished. **Give hub accounts** clears the role of someone who had no sign-in, so set Role after giving them an account. Don't mark them alumni on the Member roster: a roster status other than active switches their account off.

### How it's built

- `hub/`: the app itself, plain JavaScript modules with Preact and htm vendored in `hub/vendor/` (no build step).
- **Supabase** (Postgres, sign-in and file storage) holds the data. `supabase/migrations/` is the whole database: tables, row-level security, and the rules (for example, check-in codes and the deck-before-close rule are enforced in the database, not just the page). `hub/js/config.js` has the project's URL and publishable key, which are safe to publish because row-level security protects the data.
- `supabase/functions/hub-admin/` makes (one at a time or in bulk) and redeems sign-in links, and sends the "set or reset your password" email (`supabase/templates/recovery.html`).
- `api/hub-keepalive.js` (Vercel cron, daily) and `.github/workflows/hub-keepalive.yml` (every 3 days, backup) ping the database so the free plan never pauses it.

### Access

- **President (admin)**: everything, including People → Hub access, Settings and terms, and deleting projects.
- **Exec**: projects, tasks, turnout and the member roster; can't manage access or settings, or delete projects.
- **Project lead**: sees only the projects they lead, where they post weekly check-ins, update the SOW status and upload the deck. Tasks are read only, and Turnout and People are hidden. Sees the timeline with PL items.
- **Member**: Home (their GBM attendance and excused absences, their project with its PL and teammates' names, and the board's contacts), the Timeline and the Directory. Can't see the task board, the roster, anyone else's attendance, other projects or check-in codes.
- **New member**: the same as a member, plus new-member items (welcome, training, socials) on the timeline and a Getting started card on Home.

To add a board member or PL: People → Hub access → Add person, then **Sign-in link**, and send the link to them yourself. Each link works once and lasts 7 days; on first use they set a password. A new link cancels the old one, so it's also how to reset a forgotten password. When someone leaves the board, edit them and untick **Active**: they lose access right away.

**Forgot password, or first sign-in by email**: anyone with active hub access can click **Forgot your password or signing in for the first time?** on the sign-in page, enter their WashU email, and get a one-time link that lets them choose a password. The page answers the same whether or not the email is in the hub. It doesn't send a second email within 5 minutes while the first link is unused (that would cancel it), Supabase itself sends at most one per person per minute, and it never moves a login to a new email: if an exec changed someone's email, send them a sign-in link instead. It only works once the email sender below is set up.

To give members accounts: People → Member roster → **Give hub accounts**, pick New member or Member and who gets one, then **Make links**. You get a CSV (name, first name, email, link) to send with a mail merge, or copy each person's message. Member accounts follow the roster: changing a member's name or email there updates their account (after an email change they keep signing in with the old email until you send them a new sign-in link), and setting them inactive or alumni turns it off (setting them active again turns it back on). When you give accounts, existing member accounts stay as they are (change a type, or switch one off, under Hub access) and board accounts keep their access; a former board member whose account is off gets a member account in its place if you tick them. When new members finish their first semester, use **Make new members full members** under People → Hub access → Member accounts.

### Run it locally

Needs Docker and Node. Create `supabase/functions/.env.local` containing `HUB_URL=http://localhost:8000/hub/` so local sign-in links point at your machine.

```bash
npx supabase@2 start
npx supabase@2 db reset
npx supabase@2 functions serve --env-file supabase/functions/.env.local
python3 -m http.server 8000
```

Then open http://localhost:8000/hub/. The local seed and test accounts live in `supabase/seed_private/`, which is not committed. To run the access-rule tests:

```bash
(cd tests && npm install)
set -a; eval "$(npx supabase@2 status -o env)"; set +a; node tests/hub_rls.test.mjs
```

### Setting up a new Supabase project

Only needed if the hub ever moves to a new database (the live one is already set up).

1. Create a project in Supabase, then link it and load the schema: `npx supabase@2 link --project-ref <ref>` and `npx supabase@2 db push`.
2. Deploy the sign-in link function: `npx supabase@2 functions deploy hub-admin --no-verify-jwt`. It uses the project's secret key automatically.
3. Put the project's URL and publishable key in `hub/js/config.js` (`PROD`) and `api/hub-keepalive.js`.
4. Load the semester plan, terms and people: `node supabase/seed_private/build_seed.mjs > supabase/seed_private/seed.sql` (the seed folder is kept off GitHub, so get it from the president), then run that file in the Supabase SQL editor and add exec emails there too. Keep the output inside `supabase/seed_private/` so it's never committed.
5. Make the president's first sign-in link. Pick a long random code (for example `openssl rand -hex 24`), run this in the SQL editor with the president's email and the code, then open `https://180dcwashu.com/hub/#invite=<code>` and set a password. After that, everything is done in the hub.

   ```sql
   select public.hub_invite_create(
     (select id from public.people where email = '<president email>'),
     encode(extensions.digest('<code>', 'sha256'), 'hex'), null);
   ```

### Password emails (one-time setup)

Supabase's built-in email only reaches the Supabase team, so the hub needs its own sender before **Forgot your password?** can email anyone. In the Supabase dashboard for the live project:

1. **Authentication → Sign In / Providers**: turn off **Allow new users to sign up** (hub accounts are only made by the hub, and open sign-ups would let anyone make the project send email).
2. **Authentication → URL Configuration**: set **Site URL** to `https://180dcwashu.com/hub/` and add `https://180dcwashu.com/hub/` under **Redirect URLs**.
3. **Authentication → Emails → SMTP Settings**: turn on custom SMTP with a sender the club owns (for example Resend with the 180dcwashu.com domain, or a Google account with an app password). Sender name: `180 DC Hub`.
4. **Authentication → Emails → Reset Password**: subject `Set your 180 DC Hub password`, and paste the body of `supabase/templates/recovery.html` (everything after the comment).
5. **Authentication → Rate Limits**: raise **emails sent per hour** to about 100, so a whole-club announcement doesn't hit the limit.
6. Test it before announcing it: request a link for your own email on the live sign-in page, open it, and set a password. If no email comes, search Edge Functions → hub-admin → Logs for `send_reset`. A second request within 5 minutes sends nothing and logs nothing, so wait before trying again.

### Looking after it

- **Backups**: the free plan has none. At the end of each term, download People → Settings → Download backup (JSON) and keep it in the 180DC Drive. The backup holds every record, including the alumni list, but not uploaded files (final decks and profile photos), so keep each final deck in the Drive too.
- **If the hub says it can't load**: the database may have been paused (this happens after 7 idle days if both keep-alives stop). Open the project in the Supabase dashboard and press **Restore**; it comes back in a few minutes with all its data. A paused project can be restored for 90 days.
- **Handing over**: the Supabase project and the Vercel project should belong to a club account, not one student. In Supabase, transfer the project to the new owner's organization (Project settings → General → Transfer project); in Vercel, transfer the project to the club's team. Then make the incoming president an admin in People → Hub access.
- **Database changes**: add a new file in `supabase/migrations/`, run the tests locally, then apply it to the live project with `npx supabase@2 db push`.

