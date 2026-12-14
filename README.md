# Premier League Classification — free site with scheduled table updates

A stylish single-page Premier League table that publishes for €0 and refreshes
itself **on a schedule — not live**. Once a day, in the morning, a free
GitHub Actions job fetches the finished standings, validates them, and
commits a new `standings.json` only if something changed. Cloudflare Pages
then redeploys automatically. Visitors never see in-play results, and no
API token is ever exposed in the browser.

## How it works

```
GitHub Actions (daily cron, free)
  └─ scripts/update-standings.mjs   (provider = whichever secret exists)
       ├─ FIVEDOLLAR_FOOTBALL_API_KEY -> api.5dollarfootballapi.com/v1/standings
       │    (La Liga id 1810150156; free tier allows commercial display
       │     with the "Football data by 5DollarFootballAPI" footer credit)
       ├─ FOOTBALL_DATA_TOKEN -> api.football-data.org/v4/competitions/PD/standings
       │    (free tier is NON-COMMERCIAL only — fine for a free launch,
       │     not for ads/affiliates)
       ├─ validates: 20 clubs, positions 1-20, P = W+D+L, Pts = 3W+D, GD = GF-GA
       └─ writes standings.json only if the table changed
            └─ bot commit → Cloudflare Pages auto-deploy → your site
index.html
  ├─ renders standings.json (hero stats, table, filters, search,
  │  and the footer credit for whichever provider supplied the data)
  └─ falls back to an embedded snapshot if the JSON cannot load
```

If the data source is down or returns nonsense, the job fails and
yesterday's table stays published — never a half-broken page.

## One-time setup (~15 minutes, all free)

1. **GitHub repo** — create a free account/repo and upload the *contents*
   of this folder, so `index.html` and `.github/workflows/update-table.yml`
   sit at the repo root — not inside a `premier-league-site/` subfolder (GitHub
   Actions only finds workflows at the root, and Cloudflare serves the
   root `index.html`). The supplied `premier-league-site.zip` already has the
   contents at its top level. On a tablet, if the file picker will not
   preserve the `.github/` folder, use **Add file → Create new file**,
   type `.github/workflows/update-table.yml` as the file name (the slashes
   create the folders), and paste that file's contents; upload the rest
   normally.
2. **Data key — pick ONE provider** (both secrets set = 5DollarFootballAPI
   wins, since it is the monetization-safe one):
   - **Monetizing (recommended):** register free at
     <https://5dollarfootballapi.com> (no card; free tier covers the Premier League,
     60 requests/hour — we need one a day; commercial display allowed with
     the footer credit the page already renders). Save the key as repo
     secret `FIVEDOLLAR_FOOTBALL_API_KEY`.
   - **Free launch only:** register free at <https://www.football-data.org/>
     and save the token as repo secret `FOOTBALL_DATA_TOKEN`. Its free tier
     is non-commercial, so switch providers (or get their permission)
     before adding ads or affiliate links.
   Either way: repo → **Settings → Secrets and variables → Actions →
   New repository secret**, paste the key. Never put it in the code.
3. **Cloudflare Pages** — free account → **Workers & Pages → Create →
   Pages → Connect to Git**, pick the repo. Build command: *none*.
   Build output directory: `/` (repo root). Deploy — you're live at
   `your-project.pages.dev` with HTTPS.
4. **Test the schedule** — repo → **Actions → Scheduled Premier League table
   update → Run workflow**. A green run that commits `standings.json`
   (or reports "unchanged") means the mechanism works.

> **Quick preview without GitHub (optional):** Cloudflare Pages also
> accepts a direct zip upload (**Workers & Pages → Create application →
> Drag and drop your files**). Use the separate
> `premier-league-site-direct-upload.zip`, which contains only `index.html` and
> `standings.json` at its top level. A direct-upload project can never
> switch to Git integration later, so treat it as a throwaway preview
> under a different project name — the scheduled updates need the
> Git-connected project above.

## Changing the schedule

Edit the `cron` line in `.github/workflows/update-table.yml`.
GitHub cron is UTC; Madrid is UTC+1 (winter) / UTC+2 (summer), and runs
can start a few minutes late at busy times.

| Rhythm | Cron (UTC) | Madrid time |
| --- | --- | --- |
| Daily (default) | `17 7 * * *` | ~08:17 winter / 09:17 summer |
| After each matchday | `17 7 * * 2` | Tuesday mornings |
| Twice a day | `17 7,22 * * *` | morning + late evening |

Note: GitHub disables scheduled workflows in public repos after 60 days
without repository activity — the bot's own commits count as activity,
and you can re-enable it in the Actions tab if it ever pauses.

## Monetization notes

- Cloudflare Pages' free plan allows commercial use; GitHub Pages and
  Vercel Hobby do not — that's why this setup uses Cloudflare for hosting
  and GitHub only for the scheduled job.
- Data rights: football-data.org's free tier is non-commercial only.
  5DollarFootballAPI's terms allow commercial display on the free tier
  with a visible linked "Football data by 5DollarFootballAPI" credit —
  the footer renders that automatically when it supplies the data.
  Re-check either provider's terms before earning; terms change.
- Don't use official club crests/photos or the Premier League logo commercially.
  This page uses coloured initials and an "unofficial fan page" disclaimer.
- A custom domain (~€10/year) is the only likely cost, and it's what
  AdSense and serious affiliate programs expect.

## Local test

```bash
node scripts/update-standings.mjs --input tests/sample-standings.json
node scripts/update-standings.mjs --input tests/sample-5dollar-standings.json
# -> both provider shapes parse and validate against the shipped snapshot

FIVEDOLLAR_FOOTBALL_API_KEY=xxxx node scripts/update-standings.mjs
# -> fetches the real table and rewrites standings.json if it changed
#    (first manual run is the real test of a new key: if anything looks
#     off, validation rejects it and the previous table stays published)
```
