// Lecture de unrivaled.basketball (pages publiques ; robots.txt n'interdit ni /schedule ni /game).
//   /schedule?season=AAAA            tous les matchs de la saison : équipes, horaire (heure de New York) puis score
//   /players?season=AAAA             effectifs : nom, équipe, poste, taille
//   /game/<id>                       horaire d'un match déjà joué
//   /game/<id>/box-score             feuille de match
//   /game/<id>/videos/full-game      match complet (YouTube)
import { fetchText } from './http.mjs';

export const SITE = 'https://www.unrivaled.basketball';

const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const text = (h) => decode(h.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const noScript = (h) => h.replace(/<script\b[\s\S]*?<\/script>/g, '');

/** « 2027-01-08 », « 8:30 PM » (heure de New York) → instant UTC ISO. */
export function easternToUtc(ymd, clock) {
  const [, h, m, ap] = /^(\d+):(\d\d) (AM|PM)$/.exec(clock);
  const guess = Date.parse(`${ymd}T${String((Number(h) % 12) + (ap === 'PM' ? 12 : 0)).padStart(2, '0')}:${m}:00Z`);
  const wall = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short', timeStyle: 'medium' });
  const at = (t) => Date.parse(`${wall.format(new Date(t)).replace(' ', 'T')}Z`);
  let t = guess;
  for (let i = 0; i < 2; i++) t += guess - at(t);
  return new Date(t).toISOString();
}

/** Calendrier : un bloc par soirée, chaque match porte un libellé « A vs B, 8:30 PM ET » ou « A 72, B 56, final. … ». */
export function parseSchedule(html) {
  const games = [];
  for (const [article] of noScript(html).matchAll(/<article\b[\s\S]*?<\/article>/g)) {
    const date = /dateTime="(\d{4}-\d\d-\d\d)"/i.exec(article)?.[1];
    if (!date) continue;
    const kicker = text(/__kicker">([\s\S]*?)<\/span>/.exec(article)?.[1] ?? '');
    const title = text(/__name">([\s\S]*?)<\/h3>/.exec(article)?.[1] ?? '');
    const place = [...article.matchAll(/__venuePlace"[^>]*><svg[\s\S]*?<\/svg>([^<]+)<\/span>(?:<span[^>]*>([\s\S]*?)<\/span>)?/g)].map((m) => [m[1], m[2] ? text(m[2]) : ''])[0] ?? ['', ''];
    const playoffs = /playoffs/i.test(kicker);
    // tournée : le titre est celui de l'étape, la salle est à côté ; à Miami, le titre est la salle
    const venue = !/, [A-Z]{2}$/.test(place[1]) ? [/arena|center|garden|dome/i.test(title) ? title : '', text(place[0])] : [text(place[0]), place[1]];
    for (const [, id, rest] of article.matchAll(/<a\b[^>]*__(?:gameLink|flexMatchup)"([^>]*)>/g).map((m) => [m[0], /\/game\/([a-z0-9]+)/.exec(m[1])?.[1], decode(/aria-label="([^"]*)"/.exec(m[1])?.[1] ?? '')])) {
      if (!id) continue;
      const base = { id, date, phase: playoffs ? 'PO' : 'REG', round: playoffs ? title : '', venue: venue.filter(Boolean).join(', '),
        played: false, tipoff_utc: null };
      const fin = /^(.+?) (\d+), (.+?) (\d+), final\b/i.exec(rest);
      const vs = /^(.+?) vs\.? (.+?)(?:, (.*))?$/.exec(rest);
      const live = /^(.+?) (\d+), (.+?) (\d+)\b/.exec(rest);
      if (fin) games.push({ ...base, played: true, away: { name: fin[1], score: Number(fin[2]) }, home: { name: fin[3], score: Number(fin[4]) } });
      else if (vs) {
        const clock = /(\d+:\d\d [AP]M) ET/.exec(vs[3] ?? '')?.[1];
        games.push({ ...base, tipoff_utc: clock ? easternToUtc(date, clock) : null, away: { name: vs[1], score: null }, home: { name: vs[2], score: null } });
      } else if (live) games.push({ ...base, away: { name: live[1], score: null }, home: { name: live[3], score: null } });
      else throw new Error(`calendrier : libellé inconnu « ${rest} »`);
    }
  }
  // garde-fou : chaque match cité par la page doit avoir été lu
  const ids = new Set([...noScript(html).matchAll(/href="\/game\/([a-z0-9]+)/g)].map((m) => m[1]));
  const lost = [...ids].filter((id) => !games.some((g) => g.id === id));
  if (lost.length) throw new Error(`calendrier : ${lost.length} matchs non lus (${lost.slice(0, 3).join(', ')}), format de la page changé ?`);
  return games;
}

const COLS = ['min', 'pts', 'fg', 'tp', 'ft', 'reb', 'oreb', 'dreb', 'ast', 'stl', 'blk', 'to', 'pf', 'pm'];
const HEAD = 'PLAYERS MIN PTS FG 3PT FT REB OREB DREB AST STL BLK TO PF +/-';

/** Feuille de match : une table par équipe, l'équipe visiteuse d'abord (même ordre que le calendrier). */
export function parseBox(html) {
  const tables = [...noScript(html).matchAll(/<table\b[\s\S]*?<\/table>/g)].map((m) => m[0]).filter((t) => t.includes('PLAYERS'));
  if (tables.length !== 2) return null;
  return tables.map((t) => {
    if (text(/<thead>([\s\S]*?)<\/thead>/.exec(t)[1]) !== HEAD) throw new Error('feuille de match : colonnes changées');
    const players = [];
    let total = null;
    for (const [, row] of t.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
      if (cells[0] === 'TEAM') total = Number(cells[2]);
      const slug = /href="\/player\/([^"]+)"/.exec(row)?.[1];
      if (!slug) continue;
      const p = { slug, name: text(/href="\/player\/[^"]+"[^>]*>([\s\S]*?)<\/a>/.exec(row)?.[1] ?? '').replace(/^S /, '').replace(/\s*#\s*\d*$/, ''), number: /#\s*(\d+)$/.exec(cells[0])?.[1] ?? '', starter: /^S /.test(cells[0]), stats: null };
      if (cells.length === COLS.length + 1) {
        const v = Object.fromEntries(COLS.map((k, i) => [k, cells[i + 1]]));
        const made = (s) => s.split('-').map(Number);
        const [fgm, fga] = made(v.fg), [tpm, tpa] = made(v.tp), [ftm, fta] = made(v.ft);
        const n = (k) => Number(v[k]);
        p.stats = { min: n('min'), pts: n('pts'), fgm, fga, tpm, tpa, ftm, fta, oreb: n('oreb'), dreb: n('dreb'), reb: n('reb'),
          ast: n('ast'), stl: n('stl'), blk: n('blk'), to: n('to'), pf: n('pf') };
        if (Object.values(p.stats).some((x) => !Number.isFinite(x))) throw new Error(`feuille de match : ligne illisible (${slug})`);
      }
      players.push(p);
    }
    return { players, total, points: players.reduce((a, p) => a + (p.stats?.pts ?? 0), 0) };
  });
}

const POSITIONS = { G: 'Guard', W: 'Wing', F: 'Forward', C: 'Center' };

/** Effectifs de la saison : une ligne par joueuse. */
export function parsePlayers(html) {
  const out = [];
  for (const [, row] of noScript(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const slug = /href="\/player\/([^"]+)"/.exec(row)?.[1];
    if (!slug) continue;
    const [name, club, position, height] = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
    const h = /^(\d+)-(\d+)$/.exec(height ?? '');
    out.push({ slug, name, club, position: POSITIONS[position] ?? '', height_cm: h ? Math.round((Number(h[1]) * 12 + Number(h[2])) * 2.54) : null });
  }
  return out;
}
export const roster = async (season) => parsePlayers(await fetchText(`${SITE}/players?season=${season}`, { ttl: 0 }));

export const schedule = async (season) => parseSchedule(await fetchText(`${SITE}/schedule?season=${season}`, { ttl: 0 }));
export const boxscore = async (id) => parseBox(await fetchText(`${SITE}/game/${id}/box-score`, { ttl: 0 }));

/** Horaire d'un match déjà joué (le calendrier n'affiche plus que le score). */
export async function tipoff(id, date) {
  const clock = /(\d+:\d\d [AP]M) ET/.exec(text(noScript(await fetchText(`${SITE}/game/${id}`, { ttl: 0 }))))?.[1];
  return clock ? easternToUtc(date, clock) : null;
}

/** Match complet publié par la ligue sur YouTube, tel que sa page le propose ; null s'il n'est pas encore en ligne. */
export async function fullGame(id) {
  let html;
  try { html = noScript(await fetchText(`${SITE}/game/${id}/videos/full-game`, { ttl: 0 })); } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
  for (const m of html.matchAll(/<lite-youtube[^>]*videoid="([\w-]{11})"[\s\S]*?<h2[^>]*>([\s\S]*?)<\/h2>/g)) {
    const title = text(m[2]);
    if (/^full game\b/i.test(title)) return { url: `https://www.youtube.com/watch?v=${m[1]}`, kind: 'full', title, channel: 'Unrivaled' };
  }
  return null;
}
