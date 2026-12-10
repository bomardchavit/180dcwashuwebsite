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

- `vercel.json` sets headers for the Exec Hub (no caching of stale code, no search indexing) and the daily keep-alive cron.
- `.vercelignore` keeps the database, tests and tooling out of the deployed site.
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

## Exec Hub (`/hub/`)

A private web app for the exec board and project leads at **https://180dcwashu.com/hub/**, with three parts:

- **Projects**: one card per client with the team, project lead, SOW status, weekly check-ins, midterm and final rubric scores, and the final deck. A project can't be closed until its deck is uploaded or linked.
- **Tasks**: the semester plan, week by week, as tasks with owners and due dates (week, owner and board views).
- **Turnout**: GBM attendance per member, excused absences used out of 2, the turnout trend against last term, and a CSV export for WUGO. Members check themselves in at **/hub/checkin/** with the code shown on screen.

### How it's built

- `hub/`: the app itself, plain JavaScript modules with Preact and htm vendored in `hub/vendor/` (no build step).
- **Supabase** (Postgres, sign-in and file storage) holds the data. `supabase/migrations/` is the whole database: tables, row-level security, and the rules (for example, check-in codes and the deck-before-close rule are enforced in the database, not just the page). `hub/js/config.js` has the project's URL and publishable key, which are safe to publish because row-level security protects the data.
- `supabase/functions/hub-admin/` makes and redeems sign-in links.
- `api/hub-keepalive.js` (Vercel cron, daily) and `.github/workflows/hub-keepalive.yml` (every 3 days, backup) ping the database so the free plan never pauses it.

### Access

- **President (admin)**: everything, including People → Hub access, Settings and terms, and deleting projects.
- **Exec**: projects, tasks, turnout and the member roster; can't manage access or settings, or delete projects.
- **Project lead**: sees only the projects they lead, where they post weekly check-ins, update the SOW status and upload the deck. Tasks are read only, and Turnout and People are hidden.

To add someone: People → Hub access → Add person, then **Sign-in link**, and send the link to them yourself. Each link works once and lasts 7 days; on first use they set a password. A new link cancels the old one, so it's also how to reset a forgotten password. When someone leaves the board, edit them and untick **Active**: they lose access right away.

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

### Looking after it

- **Backups**: the free plan has none. At the end of each term, download People → Settings → Download backup (JSON) and keep it in the 180DC Drive. The backup holds every record but not uploaded deck files, so keep each final deck in the Drive too.
- **If the hub says it can't load**: the database may have been paused (this happens after 7 idle days if both keep-alives stop). Open the project in the Supabase dashboard and press **Restore**; it comes back in a few minutes with all its data. A paused project can be restored for 90 days.
- **Handing over**: the Supabase project and the Vercel project should belong to a club account, not one student. In Supabase, transfer the project to the new owner's organization (Project settings → General → Transfer project); in Vercel, transfer the project to the club's team. Then make the incoming president an admin in People → Hub access.
- **Database changes**: add a new file in `supabase/migrations/`, run the tests locally, then apply it to the live project with `npx supabase@2 db push`.

