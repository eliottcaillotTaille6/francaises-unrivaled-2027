// Mise à jour : matchs Unrivaled des clubs des Françaises → feuille de match (contrôlée avec le score) → match complet.
//   node scripts/update.mjs                                    saison de config/site.json
//   node scripts/update.mjs --season 2026 --out /tmp/x.json    essai sur une autre saison, sans toucher au site
import fs from 'node:fs';
import { schedule, boxscore, tipoff, fullGame, SITE } from './lib/unrivaled.mjs';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const site = JSON.parse(fs.readFileSync('config/site.json', 'utf8'));
const season = arg('--season') ?? site.season;
const OUT = arg('--out') ?? 'data/games.json';
const players = JSON.parse(fs.readFileSync('data/players.json', 'utf8')).filter((p) => p.active !== false);
const clubs = new Set(players.map((p) => p.club));
const store = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { games: [] };
const known = new Map(store.games.map((g) => [g.id, g]));
const VIDEO_DAYS = 14;   // au-delà, on ne cherche plus le match complet
const missing = [], errors = [];

const list = await schedule(season);
// une page vide ou à moitié lue ne doit jamais effacer le site
if (list.length < 50) throw new Error(`calendrier : ${list.length} matchs lus seulement (format de la page changé ?), données gardées`);

const games = [];
for (const c of list.filter((g) => clubs.has(g.home.name) || clubs.has(g.away.name))) {
  const prev = known.get(c.id);
  const g = { ...c, competition: c.phase, tipoff_utc: c.tipoff_utc ?? (prev?.date === c.date ? prev.tipoff_utc : null),
    links: { game: `${SITE}/game/${c.id}` }, lines: {}, validated: false, youtube: prev?.youtube ?? null };
  try {
    if (g.played) {
      g.links.pbp = `${SITE}/game/${c.id}/play-by-play`;
      if (!g.tipoff_utc) g.tipoff_utc = await tipoff(c.id, c.date);
      const same = prev?.validated && prev.home.score === g.home.score && prev.away.score === g.away.score;
      const ours = players.filter((p) => p.club === g.home.name || p.club === g.away.name);
      // les corrections de stats tombent dans les heures qui suivent : feuille relue pendant 2 jours
      const fresh = Date.now() - Date.parse(`${g.date}T12:00:00Z`) < 3 * 86400e3;
      if (same && !fresh && ours.every((p) => prev.lines[p.id])) Object.assign(g, { lines: prev.lines, validated: true });
      else {
        const box = await boxscore(c.id);
        const [away, home] = box ?? [];
        const ok = box && [[away, g.away], [home, g.home]].every(([t, s]) => t.points === s.score && t.total === s.score);
        if (ok) {
          for (const p of players) for (const [t, side] of [[away, 'away'], [home, 'home']]) {
            const l = t.players.find((x) => x.slug === p.unrivaled_slug);
            if (l) g.lines[p.id] = { player_id: p.id, team: g[side].name, side, jersey: l.number, starter: l.starter, status: l.stats ? 'played' : 'dnp', stats: l.stats };
          }
          for (const p of ours) if (!g.lines[p.id]) {
            const side = p.club === g.home.name ? 'home' : 'away';
            g.lines[p.id] = { player_id: p.id, team: p.club, side, status: 'absent', stats: null };
          }
          g.validated = true;
        } else {
          if (prev?.validated) Object.assign(g, { lines: prev.lines, validated: true });
          missing.push(`- ${g.date} ${g.away.name} – ${g.home.name} (${g.away.score}-${g.home.score}) : ${box ? `feuille ${away.points}-${home.points}` : 'pas encore de feuille'}`);
        }
      }
      const age = (Date.now() - Date.parse(`${g.date}T12:00:00Z`)) / 86400e3;
      if (!g.youtube && (age < VIDEO_DAYS || arg('--season'))) g.youtube = await fullGame(c.id);
    }
  } catch (e) {
    errors.push(`${g.date} ${g.away.name} – ${g.home.name} : ${e.message}`);
    if (prev) { games.push({ ...prev, date: g.date }); continue; }
  }
  games.push(g);
}

const key = (g) => g.tipoff_utc ?? `${g.date}T23:59:59Z`;
games.sort((a, b) => key(a).localeCompare(key(b)) || a.id.localeCompare(b.id));
fs.writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString(), season, games }, null, 1) + '\n');
if (OUT === 'data/games.json') fs.writeFileSync('data/missing-games.md', `# Matchs joués non publiés\n\n${missing.join('\n') || 'Aucun.'}\n`);
const played = games.flatMap((g) => Object.values(g.lines)).filter((l) => l.status === 'played').length;
console.log(`${games.length} matchs · ${games.filter((g) => g.played).length} joués · ${games.filter((g) => g.validated).length} validés · ${played} lignes de stats · ${games.filter((g) => g.youtube).length} vidéos · non publiés : ${missing.length} · erreurs : ${errors.length}`);
for (const e of [...missing, ...errors]) console.log(`  ! ${e}`);
