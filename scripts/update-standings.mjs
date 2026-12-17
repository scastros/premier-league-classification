#!/usr/bin/env node
/**
 * Scheduled (not live) Premier League standings updater — two interchangeable
 * data providers, chosen by which secret exists:
 *
 *   FIVEDOLLAR_FOOTBALL_API_KEY  -> 5DollarFootballAPI (free tier allows
 *                                   commercial display with footer credit)
 *   FOOTBALL_DATA_TOKEN          -> football-data.org (free tier is
 *                                   non-commercial only)
 *
 * If both are set, 5DollarFootballAPI wins (it is the monetization-safe
 * one). Run by GitHub Actions once a day (see
 * .github/workflows/update-table.yml). The page itself never calls either
 * API, so visitors never see live/in-play results and no key is exposed
 * in the browser.
 *
 * Usage:
 *   FIVEDOLLAR_FOOTBALL_API_KEY=xxxx node scripts/update-standings.mjs
 *   FOOTBALL_DATA_TOKEN=xxxx         node scripts/update-standings.mjs
 *   node scripts/update-standings.mjs --input tests/sample-standings.json
 *   node scripts/update-standings.mjs --input tests/sample-5dollar-standings.json
 *
 * Exit codes: 0 = ok (changed or unchanged), 1 = failed, old file kept.
 * Any payload that does not validate as a complete, arithmetically
 * consistent 20-club table is rejected and yesterday's table stays up.
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outPath = join(root, "standings.json");

// Premier League league id from the 5DollarFootballAPI coverage page.
const FIVEDOLLAR_URL =
  "https://api.5dollarfootballapi.com/v1/standings?league=4160026622&type=total";
const FOOTBALL_DATA_URL =
  "https://api.football-data.org/v4/competitions/PL/standings";

// Badge colours + short codes, keyed by normalised club name so both
// providers (one sends TLAs, the other only names) render identically.
const CLUBS = {
  "man utd": ["MUN", "#da291c"],
  "arsenal": ["ARS", "#ef0107"], "arsenal fc": ["ARS", "#ef0107"],
  "manchester city": ["MCI", "#6cabdd"], "man city": ["MCI", "#6cabdd"],
  "brighton & hove albion": ["BHA", "#0057b8"], "brighton": ["BHA", "#0057b8"],
  "liverpool": ["LIV", "#c8102e"], "liverpool fc": ["LIV", "#c8102e"],
  "brentford": ["BRE", "#e30613"], "brentford fc": ["BRE", "#e30613"],
  "leeds united": ["LEE", "#b8860b"], "leeds": ["LEE", "#b8860b"],
  "chelsea": ["CHE", "#034694"], "chelsea fc": ["CHE", "#034694"],
  "aston villa": ["AVL", "#670e36"],
  "newcastle united": ["NEW", "#241f20"], "newcastle": ["NEW", "#241f20"],
  "bournemouth": ["BOU", "#da291c"], "afc bournemouth": ["BOU", "#da291c"],
  "hull city": ["HUL", "#f5a800"], "hull": ["HUL", "#f5a800"],
  "tottenham hotspur": ["TOT", "#132257"], "tottenham": ["TOT", "#132257"],
  "everton": ["EVE", "#003399"], "everton fc": ["EVE", "#003399"],
  "nottingham forest": ["NFO", "#dd0000"], "nottm forest": ["NFO", "#dd0000"],
  "coventry city": ["COV", "#59b7e3"], "coventry": ["COV", "#59b7e3"],
  "fulham": ["FUL", "#444444"], "fulham fc": ["FUL", "#444444"],
  "sunderland": ["SUN", "#eb172b"], "sunderland afc": ["SUN", "#eb172b"],
  "ipswich town": ["IPS", "#3a64a3"], "ipswich": ["IPS", "#3a64a3"],
  "manchester united": ["MUN", "#da291c"], "man united": ["MUN", "#da291c"],
  "crystal palace": ["CRY", "#1b458f"],
  "west ham united": ["WHU", "#7a263a"], "west ham": ["WHU", "#7a263a"],
  "wolverhampton wanderers": ["WOL", "#b8860b"], "wolves": ["WOL", "#b8860b"],
  "burnley": ["BUR", "#6c1d45"], "leicester city": ["LEI", "#003090"],
  "southampton": ["SOU", "#d71920"], "sheffield united": ["SHU", "#ee2737"],
  "luton town": ["LUT", "#f78f1e"], "middlesbrough": ["MID", "#e11b22"],
  "west bromwich albion": ["WBA", "#122f67"], "norwich city": ["NOR", "#00a650"],
  "watford": ["WAT", "#b8860b"], "stoke city": ["STK", "#e03a3e"],
};

function fail(message) {
  console.error(`update-standings: ${message}`);
  console.error("Keeping the previous standings.json unchanged.");
  process.exit(1);
}

function normalise(name) {
  return String(name || "").trim().toLowerCase();
}

function clubStyle(name, tla) {
  const known = CLUBS[normalise(name)];
  if (known) return { code: known[0], colour: known[1] };
  const code = tla || normalise(name).replace(/[^a-záéíóúñ]/gi, "").slice(0, 3).toUpperCase() || "?";
  return { code, colour: "#44546a" };
}

// First numeric value among alias field names (providers differ, and the
// 5DollarFootballAPI docs only exemplify the corner-table shape, so the
// total-table parser accepts the plausible spellings and validation
// below rejects anything that does not add up).
function num(row, aliases) {
  // Accept numbers and numeric strings, at the top level or nested under
  // a stats/total/all object (the provider's total-table shape is not
  // exemplified in its docs, only the corner table is).
  const scopes = [row, row?.stats, row?.total, row?.all, row?.overall];
  for (const scope of scopes) {
    for (const key of aliases) {
      const value = scope?.[key];
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
        return Number(value);
      }
    }
  }
  return undefined;
}

function validate(teams) {
  if (!Array.isArray(teams) || teams.length !== 20) {
    fail(`expected a 20-team table, got ${Array.isArray(teams) ? teams.length : "none"}.`);
  }
  const positions = new Set();
  for (const team of teams) {
    if (!team.name || [team.position, team.played, team.won, team.drawn,
      team.lost, team.goalsFor, team.goalsAgainst, team.points]
      .some((n) => typeof n !== "number" || !Number.isFinite(n))) {
      fail(`incomplete row for ${team.name || team.code || "unknown club"}.`);
    }
    if (positions.has(team.position) || team.position < 1 || team.position > 20) {
      fail(`bad or duplicated position ${team.position} (${team.name}).`);
    }
    positions.add(team.position);
    if (team.won + team.drawn + team.lost !== team.played) {
      fail(`played does not equal W+D+L for ${team.name}.`);
    }
    if (team.won * 3 + team.drawn !== team.points) {
      fail(`points do not equal 3*W+D for ${team.name}.`);
    }
    if (team.goalDifference !== team.goalsFor - team.goalsAgainst) {
      fail(`goal difference does not equal GF-GA for ${team.name}.`);
    }
  }
  return teams.sort((a, b) => a.position - b.position);
}

function fromFootballData(payload) {
  const total = (payload.standings || []).find((s) => s.type === "TOTAL") || payload.standings?.[0];
  const table = total?.table;
  if (!Array.isArray(table)) fail("football-data.org payload has no standings table.");
  const teams = table.map((row) => {
    const name = row.team?.shortName || row.team?.name;
    const { code, colour } = clubStyle(name, row.team?.tla);
    return {
      position: row.position, name, code, colour,
      played: row.playedGames, won: row.won, drawn: row.draw, lost: row.lost,
      goalsFor: row.goalsFor, goalsAgainst: row.goalsAgainst,
      goalDifference: row.goalDifference, points: row.points,
      form: (row.form || "").replace(/,/g, ""),
    };
  });
  return {
    teams: validate(teams),
    matchday: payload.season?.currentMatchday ?? null,
    season: payload.season?.startDate
      ? `${payload.season.startDate.slice(0, 4)}–${String(Number(payload.season.startDate.slice(0, 4)) + 1).slice(2)}`
      : "2026–27",
    source: "football-data.org",
    sourceLabel: "football-data.org",
    sourceUrl: "https://www.football-data.org/",
    attribution: "Football data by football-data.org",
  };
}

function fromFiveDollar(payload) {
  const data = payload?.data;
  const table = data?.table;
  if (payload?.success !== 1 || !Array.isArray(table)) {
    fail("5DollarFootballAPI payload has no standings table (check the key, plan and league id).");
  }
  const teams = table.map((row) => {
    const name = row.team?.name || row.name;
    const { code, colour } = clubStyle(name, row.team?.short_name || row.team?.tla);
    const goalsFor = num(row, ["goals_for", "goalsFor", "gf", "scored", "total_for"]);
    const goalsAgainst = num(row, ["goals_against", "goalsAgainst", "ga", "conceded", "total_against"]);
    const gd = num(row, ["goal_difference", "goalDifference", "goal_diff", "gd", "difference", "diff"]);
    return {
      position: num(row, ["position", "rank", "pos"]),
      name, code, colour,
      played: num(row, ["played", "played_games", "playedGames", "matches", "matches_played", "p"]),
      won: num(row, ["won", "wins", "win", "w"]),
      drawn: num(row, ["drawn", "draws", "draw", "d"]),
      lost: num(row, ["lost", "losses", "lose", "l"]),
      goalsFor, goalsAgainst,
      goalDifference: gd ?? (typeof goalsFor === "number" && typeof goalsAgainst === "number"
        ? goalsFor - goalsAgainst : undefined),
      points: num(row, ["points", "pts"]),
      form: String(row.form || "").replace(/[^WDL]/gi, "").toUpperCase(),
    };
  });
  const incomplete = teams.find((t) => [t.position, t.played, t.won, t.drawn,
    t.lost, t.goalsFor, t.goalsAgainst, t.points].some((n) => typeof n !== "number"));
  if (incomplete) {
    console.error("Provider row shape (first row): " + JSON.stringify(table[0]).slice(0, 800));
  }
  // Season arrives as e.g. "26/27"; render as "2026–27".
  const rawSeason = String(data.season || "");
  const seasonMatch = rawSeason.match(/^(\d{2})\/(\d{2})$/);
  return {
    teams: validate(teams),
    // Provider "round" proved unreliable (23 while clubs had played 15-17);
    // only trust it when it matches games played, else derive from played.
    matchday: (() => { const maxPlayed = Math.max(...teams.map((t) => t.played || 0));
      return typeof data.round === "number" && Math.abs(data.round - maxPlayed) <= 1
        ? data.round : maxPlayed || null; })(),
    season: seasonMatch ? `20${seasonMatch[1]}–${seasonMatch[2]}` : "2026–27",
    source: "5DollarFootballAPI",
    sourceLabel: "5DollarFootballAPI",
    sourceUrl: "https://5dollarfootballapi.com",
    // Exact credit wording the free tier requires in a visible footer.
    attribution: "Football data by 5DollarFootballAPI",
  };
}

async function loadPayload() {
  const inputIndex = process.argv.indexOf("--input");
  if (inputIndex !== -1) {
    const path = process.argv[inputIndex + 1];
    if (!path) fail("--input needs a file path");
    const payload = JSON.parse(await readFile(path, "utf8"));
    // Detect the provider from the payload shape, for offline tests.
    return payload?.data?.table ? fromFiveDollar(payload) : fromFootballData(payload);
  }

  const fiveDollarKey = process.env.FIVEDOLLAR_FOOTBALL_API_KEY;
  if (fiveDollarKey) {
    const response = await fetch(FIVEDOLLAR_URL, {
      headers: { Authorization: `Bearer ${fiveDollarKey}`, Accept: "application/json" },
      redirect: "follow", // league-id merges answer 301 to the surviving id
    });
    if (!response.ok) {
      fail(`5DollarFootballAPI returned HTTP ${response.status}. Check the key and free-tier limits.`);
    }
    return fromFiveDollar(await response.json());
  }

  const token = process.env.FOOTBALL_DATA_TOKEN;
  if (!token) {
    fail("No data key set. Add FIVEDOLLAR_FOOTBALL_API_KEY (monetization-safe) " +
      "or FOOTBALL_DATA_TOKEN as a GitHub Actions secret (see README.md).");
  }
  const response = await fetch(FOOTBALL_DATA_URL, {
    headers: { "X-Auth-Token": token, Accept: "application/json" },
  });
  if (!response.ok) {
    fail(`football-data.org returned HTTP ${response.status}. Check the token and free-tier limits.`);
  }
  return fromFootballData(await response.json());
}


// --- Club pages: keep the static (crawler-visible) text in sync -------
// Club pages refresh themselves in the browser from standings.json, but
// search engines and no-JS visitors read the baked-in summary and meta
// description. Rewrite those from the same validated table on every run
// so they never drift from the scheduled snapshot.
function ordinal(n) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

async function syncClubPages(teams) {
  const { readdir } = await import("node:fs/promises");
  let slugs = [];
  try { slugs = await readdir(join(root, "club")); } catch { return 0; }
  let changed = 0;
  for (const slug of slugs) {
    const path = join(root, "club", slug, "index.html");
    let html;
    try { html = await readFile(path, "utf8"); } catch { continue; }
    const code = html.match(/x\.code==="([A-Z]+)"/)?.[1];
    const name = html.match(/<h1>([^<]+)<\/h1>/)?.[1];
    const t = teams.find((team) => team.code === code);
    if (!t || !name) continue;
    const gd = t.goalDifference > 0 ? "+" + t.goalDifference : String(t.goalDifference);
    const meta = `What position is ${name} in the Premier League? ${name} are ${ordinal(t.position)} with ${t.points} points from ${t.played} games. Updated daily, snapshot not live.`;
    const en = `${name} are <strong>${ordinal(t.position)}</strong> in the Premier League with <strong>${t.points} points</strong> from ${t.played} games (${t.won} won, ${t.drawn} drawn, ${t.lost} lost; goal difference ${gd}).`;
    const es = `El ${name} va <strong>${t.position}º</strong> en Premier League con <strong>${t.points} puntos</strong> en ${t.played} partidos (${t.won} ganados, ${t.drawn} empatados, ${t.lost} perdidos; diferencia de goles ${gd}). ¿Cómo van? Así van.`;
    const row = `<td>${t.played}</td><td>${t.won}</td><td>${t.drawn}</td><td>${t.lost}</td><td>${t.goalsFor}</td><td>${t.goalsAgainst}</td><td>${gd}</td><td><strong>${t.points}</strong></td>`;
    const next = html
      .replace(/(<meta name="description" content=")[^"]*(")/, `$1${meta}$2`)
      .replace(/(<p class="pos" id="pos">)[^<]*(<\/p>)/, `$1${t.position}$2`)
      .replace(/(<p id="summary-en">)[\s\S]*?(<\/p>)/, `$1${en}$2`)
      .replace(/(<p lang="es" id="summary-es">)[\s\S]*?(<\/p>)/, `$1${es}$2`)
      .replace(/(<tr id="row">)[\s\S]*?(<\/tr>)/, `$1${row}$2`);
    if (next !== html) { await writeFile(path, next); changed += 1; }
  }
  return changed;
}


// --- Main pages: keep baked-in table/hero/date in sync ----------------
// Same reason as club pages: crawlers/no-JS read the static rows.
function clubSlug(n){return n.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');}
function zoneClass(pos){return pos<=4?'z-ucl':pos===5?'z-uel':pos===6?'z-uecl':pos>=18?'z-rel':'';}
async function syncMainPages(teams, matchday, sourceLabel, sourceUrl, attribution, updatedAt){
  const leader=teams[0], second=teams[1], bottom=teams[19];
  const gap=leader.points-second.points;
  const attack=[...teams].sort((a,b)=>b.goalsFor-a.goalsFor)[0];
  const dateStr=new Date(updatedAt).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Madrid'});
  const rows=teams.map(t=>{
    const gd=t.goalDifference>0?'+'+t.goalDifference:String(t.goalDifference);
    const gdCls=t.goalDifference>0?'gd-pos':t.goalDifference<0?'gd-neg':'';
    const form=(t.form||'').split('').map(f=>`<i class="${f}" title="${f==='W'?'Win':f==='D'?'Draw':'Loss'}">${f}</i>`).join('');
    return `        <tr class="${zoneClass(t.position)}" data-pos="${t.position}" data-name="${t.name.toLowerCase()}"><td class="pos">${t.position}</td><td class="team"><div class="team-in"><span class="badge" style="background:${t.colour}">${t.code}</span><span class="tname"><a href="/club/${clubSlug(t.name)}/" style="color:inherit;text-decoration:none">${t.name}</a></span></div></td><td>${t.played}</td><td class="col-w">${t.won}</td><td class="col-d">${t.drawn}</td><td class="col-l">${t.lost}</td><td class="col-gf">${t.goalsFor}</td><td class="col-ga">${t.goalsAgainst}</td><td class="${gdCls}">${gd}</td><td class="col-form"><span class="form">${form}</span></td><td class="pts">${t.points}</td></tr>`;
  }).join('\n');
  const lede=gap>0?`${leader.name} lead the table — ${gap} point${gap===1?'':'s'} clear at the top.`:`${leader.name} lead the table, level on points with ${second.name}.`;
  let changed=0;
  for(const lang of ['','en','es','fr','de','it','pt']){
    const path=lang?join(root,lang,'index.html'):join(root,'index.html');
    let html; try{html=await readFile(path,'utf8');}catch{continue;}
    const next=html
      .replace(/(<tbody id="rows">)[\s\S]*?(<\/tbody>)/,`$1\n${rows}\n      $2`)
      .replace(/(<span id="lede-leader">)[^<]*(<\/span>)/,`$1${lede}$2`)
      .replace(/(<div class="v" id="stat-leader">)[^<]*(<\/div>)/,`$1${leader.name}$2`)
      .replace(/(<div class="s" id="stat-leader-sub">)[^<]*(<\/div>)/,`$1${leader.points} pts from ${leader.played}$2`)
      .replace(/(<div class="v" id="stat-gap">)[^<]*(<\/div>)/,`$1${gap} pts$2`)
      .replace(/(<div class="s" id="stat-gap-sub">)[^<]*(<\/div>)/,`$1${second.name}, ${second.points} pts$2`)
      .replace(/(<div class="v" id="stat-attack">)[^<]*(<\/div>)/,`$1${attack.goalsFor} goals$2`)
      .replace(/(<div class="s" id="stat-attack-sub">)[^<]*(<\/div>)/,`$1${attack.name} · GD ${attack.goalDifference>0?'+':''}${attack.goalDifference}$2`)
      .replace(/(<div class="v" id="stat-bottom">)[^<]*(<\/div>)/,`$1${bottom.name}$2`)
      .replace(/(<div class="s" id="stat-bottom-sub">)[^<]*(<\/div>)/,`$1${bottom.points} pts${bottom.won===0?' · still winless':''}$2`)
      .replace(/(<strong id="updated-date">)[^<]*(<\/strong>)/,`$1${dateStr}$2`)
      .replace(/(<span id="matchday">)[^<]*(<\/span>)/,`$1${matchday??''}$2`)
      .replace(/<a id="source-link" href="[^"]*">[^<]*<\/a>/,`<a id="source-link" href="${sourceUrl}">${sourceLabel}</a>`)
      .replace(/<span id="attribution-wrap" hidden><a id="attribution-link" href="[^"]*">[^<]*<\/a>/,`<span id="attribution-wrap"><a id="attribution-link" href="${sourceUrl}">${attribution}</a>`)
      .replace(/<span id="initial-source-note">[\s\S]*?<\/span>/,'');
    if(next!==html){await writeFile(path,next);changed++;}
  }
  return changed;
}

const { teams, matchday, season, source, sourceLabel, sourceUrl, attribution } = await loadPayload();

let previous = null;
try { previous = JSON.parse(await readFile(outPath, "utf8")); } catch { /* first run */ }

if (previous && JSON.stringify(previous.teams) === JSON.stringify(teams)
  && previous.source === source) {
  const synced = await syncClubPages(teams);
  const syncedMain = await syncMainPages(teams, matchday, sourceLabel, sourceUrl, attribution, previous.updatedAt || new Date().toISOString());
  console.log(`Standings unchanged (${source}); standings.json left as-is, ${synced} club page(s), ${syncedMain} main page(s) re-synced.`);
  process.exit(0);
}

const data = {
  competition: "Premier League",
  season,
  matchday,
  updatedAt: new Date().toISOString(),
  updateMode: "scheduled-daily-not-live",
  source,
  sourceUrl,
  attribution,
  teams,
};

await writeFile(outPath, JSON.stringify(data, null, 2) + "\n");
const syncedPages = await syncClubPages(teams);
const syncedMainPages = await syncMainPages(teams, matchday, sourceLabel, sourceUrl, attribution, data.updatedAt);
console.log(`Updated standings.json from ${source}: ${teams[0].name} top on ${teams[0].points} pts, ${teams[19].name} bottom on ${teams[19].points} pts; ${syncedPages} club page(s), ${syncedMainPages} main page(s) re-synced.`);
