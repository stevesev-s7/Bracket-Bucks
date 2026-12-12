// NFL Playoffs — Bracket Bucks
// Standalone game (no draws: NFL playoff games always have a winner).
// Shares the leagues / owners / wins tables with the other games; NFL leagues are
// identified by settings.sport === "nfl" and every query below is scoped to that.
import React, { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "./lib/supabase";

// ─── CONSTANTS ────────────────────────────────────────────────────────────────

const DEFAULT_ROUND_VALUES = {
  "Wild Card": 0.5,
  "Divisional": 1.0,
  "Conference Championship": 1.5,
  "Super Bowl": 2.0,
};

const ROUND_DEFS = [
  { id: "Wild Card", short: "WC" },
  { id: "Divisional", short: "DIV" },
  { id: "Conference Championship", short: "CONF" },
  { id: "Super Bowl", short: "SB" },
];

function getRounds(settings) {
  const rv = (settings && settings.round_values) || {};
  return ROUND_DEFS.map(r => ({ ...r, dmg: rv[r.id] != null ? Number(rv[r.id]) : DEFAULT_ROUND_VALUES[r.id] }));
}

// ESPN scoreboard only accepts single dates, so each season lists its playoff game days.
const SEASONS = {
  2026: {
    label: "2026–27 season (live)",
    days: ["20270116", "20270117", "20270118", "20270123", "20270124", "20270131", "20270214"],
    dates: { "Wild Card": "Jan 16–18, 2027", "Divisional": "Jan 23–24, 2027", "Conference Championship": "Jan 31, 2027", "Super Bowl": "Feb 14, 2027" },
  },
  2025: {
    label: "2025–26 season (replay for practice)",
    days: ["20260110", "20260111", "20260112", "20260117", "20260118", "20260125", "20260208"],
    dates: { "Wild Card": "Jan 10–12, 2026", "Divisional": "Jan 17–18, 2026", "Conference Championship": "Jan 25, 2026", "Super Bowl": "Feb 8, 2026" },
  },
};

const TEAM_LIST = {
  "AFC East": ["Buffalo Bills", "Miami Dolphins", "New England Patriots", "New York Jets"],
  "AFC North": ["Baltimore Ravens", "Cincinnati Bengals", "Cleveland Browns", "Pittsburgh Steelers"],
  "AFC South": ["Houston Texans", "Indianapolis Colts", "Jacksonville Jaguars", "Tennessee Titans"],
  "AFC West": ["Denver Broncos", "Kansas City Chiefs", "Las Vegas Raiders", "Los Angeles Chargers"],
  "NFC East": ["Dallas Cowboys", "New York Giants", "Philadelphia Eagles", "Washington Commanders"],
  "NFC North": ["Chicago Bears", "Detroit Lions", "Green Bay Packers", "Minnesota Vikings"],
  "NFC South": ["Atlanta Falcons", "Carolina Panthers", "New Orleans Saints", "Tampa Bay Buccaneers"],
  "NFC West": ["Arizona Cardinals", "Los Angeles Rams", "San Francisco 49ers", "Seattle Seahawks"],
};
const DIVISIONS = Object.keys(TEAM_LIST);
const NFL_TEAMS = DIVISIONS.flatMap(d => TEAM_LIST[d].map(name => ({ name, division: d, conf: d.slice(0, 3) })));
const TEAM_BY_NAME = {};
NFL_TEAMS.forEach(t => { TEAM_BY_NAME[t.name] = t; });

const OWNER_COLORS = ["#e74c3c", "#3498db", "#2ecc71", "#f39c12", "#9b59b6", "#1abc9c", "#e67e22", "#e91e63"];
const DIV_COLORS = { "AFC East": "#e74c3c", "AFC North": "#e67e22", "AFC South": "#f1c40f", "AFC West": "#2ecc71", "NFC East": "#3498db", "NFC North": "#9b59b6", "NFC South": "#1abc9c", "NFC West": "#e91e63" };

const S = {
  card: { background: "#111827", border: "1px solid #1a2440", borderRadius: 12, padding: "18px 20px", marginBottom: 16 },
  btn: (bg = "#12263f", color = "#4da3ff") => ({ background: bg, color, border: "none", borderRadius: 8, padding: "9px 18px", cursor: "pointer", fontWeight: 700, fontFamily: "inherit", fontSize: 13 }),
  input: { background: "#0b1220", color: "#e8ecf6", border: "1px solid #1a2440", borderRadius: 8, padding: "9px 12px", fontFamily: "inherit", fontSize: 14, width: "100%", boxSizing: "border-box" },
};
const TH = { padding: "9px 12px", textAlign: "left", color: "#6677aa", fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, borderBottom: "1px solid #1a2440", whiteSpace: "nowrap" };
const TD = { padding: "9px 12px", verticalAlign: "middle" };

const money = n => (n < 0 ? "-$" : "$") + Math.abs(n).toFixed(2);
function genCode() {
  const c = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += c[Math.floor(Math.random() * c.length)];
  return s;
}

// ─── ESPN ─────────────────────────────────────────────────────────────────────

function roundFromEvent(e) {
  const comp = e.competitions && e.competitions[0];
  const note = comp && comp.notes && comp.notes[0] && comp.notes[0].headline;
  const h = String(note || e.name || "").toLowerCase();
  if (h.includes("super bowl")) return "Super Bowl";
  if (h.includes("wild card")) return "Wild Card";
  if (h.includes("divisional")) return "Divisional";
  if (h.includes("championship")) return "Conference Championship";
  return null;
}

function todayStr() {
  const d = new Date();
  return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
}

async function fetchGames(season) {
  const cfg = SEASONS[season] || SEASONS[2026];
  const today = todayStr();
  const days = cfg.days.filter(d => d <= today);
  const results = await Promise.all(days.map(async day => {
    try {
      const r = await fetch("https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=" + day);
      if (!r.ok) return [];
      const j = await r.json();
      return (j.events || []).map(e => {
        const c = e.competitions[0];
        const round = roundFromEvent(e);
        if (!round || (e.season && e.season.type !== 3)) return null;
        return {
          id: String(e.id),
          date: e.date,
          day,
          round,
          completed: !!c.status.type.completed,
          state: c.status.type.state, // pre | in | post
          detail: c.status.type.shortDetail,
          teams: c.competitors.map(x => ({ name: x.team.displayName, score: x.score, winner: !!x.winner, home: x.homeAway === "home" })),
        };
      }).filter(Boolean);
    } catch (err) { return []; }
  }));
  return results.flat().sort((a, b) => new Date(a.date) - new Date(b.date));
}

// Returns { [teamName]: { seed (1-7 or null), w, l, t, conf, division } }
async function fetchStandings(season) {
  try {
    const r = await fetch("https://site.api.espn.com/apis/v2/sports/football/nfl/standings?season=" + season + "&level=3");
    if (!r.ok) return {};
    const j = await r.json();
    const out = {};
    (function walk(n) {
      if (n.standings && n.standings.entries) {
        n.standings.entries.forEach(e => {
          const st = {};
          e.stats.forEach(s => { st[s.name] = s.displayValue; });
          const seed = parseInt(st.playoffSeed, 10);
          out[e.team.displayName] = {
            seed: seed >= 1 && seed <= 7 ? seed : null,
            w: st.wins, l: st.losses, t: st.ties && st.ties !== "0" ? st.ties : null,
          };
        });
      }
      (n.children || []).forEach(walk);
    })(j);
    return out;
  } catch (err) { return {}; }
}

// ─── SCORING ──────────────────────────────────────────────────────────────────
// A win by a team of seed s in a round worth d pays d × s from EACH other owner.
function calcStats(owners, wins, seedOf, rounds) {
  const n = owners.length;
  const others = Math.max(n - 1, 0);
  return owners.map(owner => {
    const roundWins = rounds.map(r => wins.filter(w => w.owner_id === owner.id && w.round_id === r.id));
    const roundEarned = rounds.map((r, i) => roundWins[i].reduce((s, w) => s + r.dmg * (seedOf[w.team_name] || 1) * others, 0));
    const roundCost = rounds.map(r => wins.filter(w => w.owner_id !== owner.id && w.round_id === r.id)
      .reduce((s, w) => s + r.dmg * (seedOf[w.team_name] || 1), 0));
    const totalEarned = roundEarned.reduce((a, b) => a + b, 0);
    const totalCost = roundCost.reduce((a, b) => a + b, 0);
    return { ...owner, winCounts: roundWins.map(x => x.length), roundEarned, roundCost, totalEarned, totalCost, net: totalEarned - totalCost };
  }).sort((a, b) => b.net - a.net);
}

function eliminatedSet(games, standings) {
  const out = new Set();
  games.filter(g => g.completed).forEach(g => {
    if (g.teams.some(t => t.winner)) g.teams.filter(t => !t.winner).forEach(t => out.add(t.name));
  });
  // Once the playoffs have started, anyone without a 1–7 seed is out.
  if (games.length) {
    Object.keys(standings).forEach(name => { if (!standings[name].seed) out.add(name); });
  }
  return out;
}

// ─── SMALL UI ─────────────────────────────────────────────────────────────────

function SeedBadge({ seed }) {
  if (!seed) return null;
  return <span style={{ background: "#12263f", color: "#4da3ff", borderRadius: 6, padding: "1px 6px", fontSize: 11, fontWeight: 800, marginRight: 6 }}>#{seed}</span>;
}
function TeamName({ name, seed, out }) {
  return (
    <span style={{ opacity: out ? 0.55 : 1 }}>
      <SeedBadge seed={seed} />
      <span style={{ textDecoration: out ? "line-through" : "none" }}>{name}</span>
      {out ? <span style={{ color: "#e74c3c", marginLeft: 4, fontWeight: 800 }}>✗</span> : null}
    </span>
  );
}
function Wrap({ children }) { return <div style={{ overflowX: "auto" }}>{children}</div>; }
function Empty({ text }) { return <div style={{ color: "#6677aa", padding: "24px 8px", textAlign: "center" }}>{text}</div>; }
function Title({ children }) { return <div style={{ fontFamily: "Bebas Neue, sans-serif", letterSpacing: 2, fontSize: "1.3rem", color: "#e8ecf6", marginBottom: 12 }}>{children}</div>; }

// ─── TABS ─────────────────────────────────────────────────────────────────────

function Leaderboard({ stats, rounds, seedOf, out }) {
  if (!stats.length) return <Empty text="No owners yet — join the league to get started." />;
  return (
    <div style={S.card}>
      <Title>🏆 Leaderboard</Title>
      <Wrap>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead><tr>
            <th style={TH}>#</th><th style={TH}>Owner</th><th style={TH}>Teams</th>
            {rounds.map(r => <th key={r.id} style={TH}>{r.short}</th>)}
            <th style={TH}>Earned</th><th style={TH}>Owes</th><th style={TH}>Net</th>
          </tr></thead>
          <tbody>
            {stats.map((o, i) => (
              <tr key={o.id} style={{ borderBottom: "1px solid #1a2440" }}>
                <td style={TD}>{i + 1}</td>
                <td style={{ ...TD, fontWeight: 700, color: o.color }}>{o.name}</td>
                <td style={{ ...TD, fontSize: 12 }}>
                  {(o.teams || []).filter(t => t && t.name).map(t => (
                    <div key={t.name}><TeamName name={t.name} seed={seedOf[t.name]} out={out.has(t.name)} /></div>
                  ))}
                </td>
                {o.winCounts.map((c, k) => <td key={k} style={TD}>{c}</td>)}
                <td style={{ ...TD, color: "#2ecc71" }}>{money(o.totalEarned)}</td>
                <td style={{ ...TD, color: "#e74c3c" }}>{money(o.totalCost)}</td>
                <td style={{ ...TD, fontWeight: 800, color: o.net >= 0 ? "#2ecc71" : "#e74c3c" }}>{money(o.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Wrap>
    </div>
  );
}

function WinTracker({ owners, wins, games, seedOf, rounds, out, isAdmin, onDelete, syncLog }) {
  const gameDate = {};
  games.forEach(g => { gameDate[g.id] = new Date(g.date).getTime(); });
  const key = w => (w.espn_game_id && gameDate[w.espn_game_id]) || new Date(w.created_at || 0).getTime();
  const sorted = [...wins].sort((a, b) => key(b) - key(a));
  const ownerOf = id => owners.find(o => o.id === id);
  return (
    <div style={S.card}>
      <Title>📋 Win Tracker</Title>
      {!sorted.length ? <Empty text="No wins yet. Wins are logged automatically as games finish." /> : (
        <Wrap>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead><tr><th style={TH}>Round</th><th style={TH}>Team</th><th style={TH}>Owner</th><th style={TH}>Each opponent pays</th>{isAdmin && <th style={TH}></th>}</tr></thead>
            <tbody>
              {sorted.map(w => {
                const o = ownerOf(w.owner_id);
                const r = rounds.find(x => x.id === w.round_id);
                return (
                  <tr key={w.id} style={{ borderBottom: "1px solid #1a2440" }}>
                    <td style={TD}>{r ? r.short : w.round_id}</td>
                    <td style={TD}><TeamName name={w.team_name} seed={seedOf[w.team_name]} out={out.has(w.team_name)} /></td>
                    <td style={{ ...TD, color: o ? o.color : "#aab", fontWeight: 700 }}>{o ? o.name : "—"}</td>
                    <td style={TD}>{r ? money(r.dmg * (seedOf[w.team_name] || 1)) : "—"}</td>
                    {isAdmin && <td style={TD}><button style={S.btn("#3a1212", "#e74c3c")} onClick={() => onDelete(w.id)}>Delete</button></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Wrap>
      )}
      {isAdmin && syncLog.length > 0 && (
        <div style={{ marginTop: 16, fontSize: 12, color: "#6677aa" }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Auto-sync log (admin only)</div>
          {syncLog.map((l, i) => <div key={i}>{l.time} — {l.msg}</div>)}
        </div>
      )}
    </div>
  );
}

function ScheduleTab({ owners, games, season }) {
  const cfg = SEASONS[season] || SEASONS[2026];
  const ownerOfTeam = name => owners.find(o => (o.teams || []).some(t => t && t.name === name));
  const upcoming = games.filter(g => !g.completed);
  const done = [...games.filter(g => g.completed)].reverse();
  const row = g => (
    <tr key={g.id} style={{ borderBottom: "1px solid #1a2440" }}>
      <td style={TD}>{g.round}</td>
      <td style={TD}>{new Date(g.date).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
      <td style={TD}>
        {g.teams.map(t => {
          const ow = ownerOfTeam(t.name);
          return (
            <div key={t.name} style={{ fontWeight: t.winner ? 800 : 400 }}>
              {t.name} {g.state !== "pre" ? <b>{t.score}</b> : null}
              {ow ? <span style={{ color: ow.color, marginLeft: 6, fontSize: 12 }}>({ow.name})</span> : null}
              {t.winner ? " ✓" : ""}
            </div>
          );
        })}
      </td>
      <td style={TD}>{g.state === "in" ? <span style={{ color: "#2ecc71", fontWeight: 800 }}>LIVE · {g.detail}</span> : g.completed ? "Final" : g.detail}</td>
    </tr>
  );
  return (
    <div style={S.card}>
      <Title>📅 Schedule</Title>
      <div style={{ fontSize: 12, color: "#6677aa", marginBottom: 10 }}>
        {Object.keys(cfg.dates).map(k => k + ": " + cfg.dates[k]).join(" · ")}
      </div>
      {!games.length ? <Empty text="Games appear here as ESPN publishes the playoff schedule." /> : (
        <Wrap>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead><tr><th style={TH}>Round</th><th style={TH}>Kickoff</th><th style={TH}>Game</th><th style={TH}>Status</th></tr></thead>
            <tbody>
              {upcoming.map(row)}
              {upcoming.length > 0 && done.length > 0 && <tr><td colSpan={4} style={{ ...TD, color: "#6677aa", fontSize: 11, letterSpacing: 1 }}>COMPLETED</td></tr>}
              {done.map(row)}
            </tbody>
          </table>
        </Wrap>
      )}
    </div>
  );
}

function DivisionsTab({ owners, standings, out }) {
  const ownerOfTeam = name => owners.find(o => (o.teams || []).some(t => t && t.name === name));
  return (
    <div>
      <Title>🏈 Divisions</Title>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
        {DIVISIONS.map(d => (
          <div key={d} style={{ ...S.card, marginBottom: 0, borderTop: "3px solid " + DIV_COLORS[d] }}>
            <div style={{ fontWeight: 800, color: DIV_COLORS[d], marginBottom: 8 }}>{d}</div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <tbody>
                {[...TEAM_LIST[d]].sort((a, b) => ((standings[a] && standings[a].seed) || 99) - ((standings[b] && standings[b].seed) || 99)).map(name => {
                  const st = standings[name] || {};
                  const ow = ownerOfTeam(name);
                  return (
                    <tr key={name} style={{ borderBottom: "1px solid #1a2440" }}>
                      <td style={TD}><TeamName name={name} seed={st.seed} out={out.has(name)} /></td>
                      <td style={{ ...TD, color: "#aab" }}>{st.w != null ? st.w + "-" + st.l + (st.t ? "-" + st.t : "") : ""}</td>
                      <td style={{ ...TD, color: ow ? ow.color : "#556", fontSize: 12 }}>{ow ? ow.name : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}

function RosterTab({ owners, seedOf, out, slots }) {
  if (!owners.length) return <Empty text="No owners yet." />;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
      {owners.map(o => (
        <div key={o.id} style={{ ...S.card, marginBottom: 0, borderTop: "3px solid " + o.color }}>
          <div style={{ fontWeight: 800, color: o.color, marginBottom: 8 }}>{o.name}</div>
          {Array.from({ length: Math.max(slots, ...owners.map(o => (o.teams || []).length)) }).map((_, i) => {
            const t = (o.teams || [])[i];
            return (
              <div key={i} style={{ padding: "5px 0", borderBottom: "1px solid #1a2440", fontSize: 14 }}>
                {t && t.name ? <TeamName name={t.name} seed={seedOf[t.name]} out={out.has(t.name)} /> : <span style={{ color: "#445" }}>— open —</span>}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function PayoutsTab({ rounds, owners }) {
  const n = owners.length;
  return (
    <div style={S.card}>
      <Title>💰 Payouts</Title>
      <p style={{ color: "#aab", fontSize: 14, marginTop: 0 }}>
        When your team wins, <b>every other owner pays you</b> the round value × your team's playoff seed.
        A 7-seed pays seven times what a 1-seed does, so upsets are worth more.
        {n > 1 ? " With " + n + " owners, one win collects from " + (n - 1) + " opponents." : ""}
      </p>
      <Wrap>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead><tr><th style={TH}>Round</th><th style={TH}>Value</th>{[1, 2, 3, 4, 5, 6, 7].map(s => <th key={s} style={TH}>Seed {s}</th>)}</tr></thead>
          <tbody>
            {rounds.map(r => (
              <tr key={r.id} style={{ borderBottom: "1px solid #1a2440" }}>
                <td style={{ ...TD, fontWeight: 700 }}>{r.id}</td>
                <td style={TD}>{money(r.dmg)}</td>
                {[1, 2, 3, 4, 5, 6, 7].map(s => <td key={s} style={TD}>{money(r.dmg * s)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </Wrap>
      <p style={{ color: "#6677aa", fontSize: 12 }}>Amounts are what each opponent pays per win. The #1 seed in each conference has a first-round bye, so it cannot win a Wild Card game.</p>
    </div>
  );
}

function HowToPlay({ season }) {
  const cfg = SEASONS[season] || SEASONS[2026];
  return (
    <div style={S.card}>
      <Title>📖 How to play</Title>
      <ol style={{ color: "#c8d0e6", lineHeight: 1.7, fontSize: 14, paddingLeft: 20 }}>
        <li>Join a league with its invite code. Once the regular season ends and the seeds are final, the admin opens the draft. Owners take turns in a snake draft of the 14 playoff teams, split as evenly as possible (later picks get the extra team).</li>
        <li>7 teams per conference make the playoffs. The #1 seed in each conference gets a first-round bye, so it cannot win a Wild Card game.</li>
        <li>Every playoff win pays the owner: round value × the team's seed, collected from each other owner.</li>
        <li>Four rounds: Wild Card ({cfg.dates["Wild Card"]}), Divisional ({cfg.dates["Divisional"]}), Conference Championships ({cfg.dates["Conference Championship"]}), Super Bowl ({cfg.dates["Super Bowl"]}).</li>
        <li>Wins are pulled from ESPN automatically. There are no draws: playoff games always have a winner.</li>
      </ol>
    </div>
  );
}

function DraftTab({ owners, isAdmin, authUser, standings, out, onPick, draftOpen, playoffTeams }) {
  const picked = new Set(owners.flatMap(o => (o.teams || []).filter(t => t && t.name).map(t => t.name)));
  const total = picked.size;
  const sorted = [...owners].sort((a, b) => a.num - b.num);
  const n = sorted.length;
  const goal = playoffTeams.length;
  const complete = goal > 0 && total >= goal;
  const round = n ? Math.floor(total / n) : 0;
  const pos = n ? total % n : 0;
  const picker = n ? sorted[round % 2 === 0 ? pos : n - 1 - pos] : null;
  const me = (authUser && ((authUser.user_metadata && authUser.user_metadata.name) || authUser.email) || "").toLowerCase().trim();
  const myTurn = picker && picker.name.toLowerCase().trim() === me;
  const canPick = draftOpen && !complete && picker && (isAdmin || myTurn);
  const base = n ? Math.floor(goal / n) : 0;
  const extra = n ? goal % n : 0;
  const board = conf => playoffTeams.filter(t => t.conf === conf).sort((a, b) => a.seed - b.seed);
  return (
    <div style={S.card}>
      <Title>📝 Draft</Title>
      {!goal ? <Empty text="The 14 playoff teams appear here once ESPN publishes the playoff standings." /> : (
        <div>
          {!draftOpen && (
            <div style={{ background: "#2a2110", color: "#f1c40f", borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 12 }}>
              The draft is not open yet. This board shows the current playoff picture, which can still change until the regular season ends. The admin opens the draft once the seeds are final.
            </div>
          )}
          {n > 0 && (
            <div style={{ color: "#8a96b8", fontSize: 12, marginBottom: 8 }}>
              {goal} playoff teams across {n} owner{n === 1 ? "" : "s"}:{" "}
              {extra === 0 ? base + " teams each." : extra + " owner" + (extra === 1 ? "" : "s") + " get " + (base + 1) + " teams (the " + (base % 2 === 0 ? "first " : "last ") + extra + " in the draft order) and " + (n - extra) + " get " + base + "."}
            </div>
          )}
          {!n ? <Empty text="No owners yet." /> : complete ? (
            <div style={{ color: "#2ecc71", fontWeight: 700, marginBottom: 12 }}>Draft complete.</div>
          ) : draftOpen ? (
            <div style={{ marginBottom: 12, fontSize: 15 }}>
              Pick {total + 1} of {goal} — on the clock: <b style={{ color: picker.color }}>{picker.name}</b>
              {!canPick && <span style={{ color: "#6677aa" }}> (waiting for their pick)</span>}
            </div>
          ) : null}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
            {["AFC", "NFC"].map(conf => (
              <div key={conf}>
                <div style={{ color: "#4da3ff", fontWeight: 800, fontSize: 12, letterSpacing: 1, marginBottom: 6 }}>{conf} PLAYOFF TEAMS</div>
                {board(conf).map(t => {
                  const taken = picked.has(t.name);
                  const owner = owners.find(o => (o.teams || []).some(x => x && x.name === t.name));
                  return (
                    <button key={t.name} disabled={taken || !canPick}
                      onClick={() => onPick(t.name)}
                      style={{ ...S.btn(taken ? "#0b1220" : "#12263f", taken ? "#445" : "#e8ecf6"), display: "block", width: "100%", textAlign: "left", marginBottom: 4, opacity: taken || !canPick ? 0.6 : 1, cursor: taken || !canPick ? "default" : "pointer" }}>
                      <SeedBadge seed={t.seed} />{t.name}{t.seed === 1 ? <span style={{ color: "#8a96b8", fontSize: 11, marginLeft: 6 }}>(bye)</span> : null}
                      {taken && owner ? <span style={{ float: "right", color: owner.color }}>{owner.name}</span> : null}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── AUTH ─────────────────────────────────────────────────────────────────────

function AuthBox({ notify }) {
  const [mode, setMode] = useState("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      if (mode === "up") {
        const { error } = await supabase.auth.signUp({ email, password, options: { data: { name: name.trim() || email.split("@")[0] } } });
        if (error) notify(error.message, "error"); else notify("Account created. Check your email if confirmation is required.");
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) notify(error.message, "error");
      }
    } finally { setBusy(false); }
  }
  return (
    <div style={{ ...S.card, maxWidth: 380, margin: "0 auto 16px" }}>
      <Title>{mode === "in" ? "Sign in" : "Create account"}</Title>
      {mode === "up" && <input style={{ ...S.input, marginBottom: 8 }} placeholder="Your name (shown to the league)" value={name} onChange={e => setName(e.target.value)} />}
      <input style={{ ...S.input, marginBottom: 8 }} placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
      <input style={{ ...S.input, marginBottom: 12 }} type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} />
      <button style={S.btn()} disabled={busy} onClick={submit}>{mode === "in" ? "Sign in" : "Sign up"}</button>
      <button style={{ ...S.btn("transparent", "#6677aa"), marginLeft: 8 }} onClick={() => setMode(mode === "in" ? "up" : "in")}>
        {mode === "in" ? "Need an account?" : "Have an account?"}
      </button>
    </div>
  );
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────

export default function NFLApp() {
  const [authUser, setAuthUser] = useState(null);
  const [leagueCode, setLeagueCode] = useState(() => { try { return localStorage.getItem("nfl_active_league") || ""; } catch (e) { return ""; } });
  const [myLeagues, setMyLeagues] = useState(() => { try { return JSON.parse(localStorage.getItem("nfl_my_leagues") || "[]"); } catch (e) { return []; } });
  const [league, setLeague] = useState(null);
  const [owners, setOwners] = useState([]);
  const [wins, setWins] = useState([]);
  const [games, setGames] = useState([]);
  const [standings, setStandings] = useState({});
  const [tab, setTab] = useState("leaderboard");
  const [toast, setToast] = useState(null);
  const [syncLog, setSyncLog] = useState([]);
  const [joinCode, setJoinCode] = useState("");
  const [newName, setNewName] = useState("");
  const [newSeason, setNewSeason] = useState(2026);
  const [loading, setLoading] = useState(false);
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [pay, setPay] = useState(null); // payments row for this account (or null)
  const [venmoName, setVenmoName] = useState("");
  const [createPin, setCreatePin] = useState("");
  const syncing = useRef(false);

  const settings = (league && league.settings) || {};
  const season = settings.season || 2026;
  const rounds = getRounds(settings);
  const isAdmin = adminUnlocked;

  const notify = useCallback((msg, type) => {
    setToast({ msg, type: type || "ok" });
    setTimeout(() => setToast(null), 3500);
  }, []);

  // auth
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setAuthUser((data.session && data.session.user) || null));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => { const u = (s && s.user) || null; setAuthUser(u); if (!u) { setAdminUnlocked(false); setCreatePin(""); } });
    return () => subscription.unsubscribe();
  }, []);

  const loadData = useCallback(async () => {
    if (!leagueCode) return;
    const [lg, ow, wn] = await Promise.all([
      supabase.from("leagues").select("*").eq("code", leagueCode).single(),
      supabase.from("owners").select("*").eq("league_code", leagueCode).order("num"),
      supabase.from("wins").select("*").eq("league_code", leagueCode),
    ]);
    if (lg.data && lg.data.settings && lg.data.settings.sport === "nfl") {
      setLeague(lg.data);
      setOwners(ow.data || []);
      setWins(wn.data || []);
    } else {
      setLeague(null);
    }
  }, [leagueCode]);

  useEffect(() => { setLoading(true); loadData().finally(() => setLoading(false)); }, [loadData]);

  // keep owners (draft) fresh
  useEffect(() => {
    if (!leagueCode) return;
    const t = setInterval(loadData, 5000);
    return () => clearInterval(t);
  }, [leagueCode, loadData]);

  // standings + games
  const refreshEspn = useCallback(async () => {
    const [g, st] = await Promise.all([fetchGames(season), fetchStandings(season)]);
    setGames(g);
    setStandings(st);
    return g;
  }, [season]);

  // auto-sync wins for this league only
  const syncWins = useCallback(async () => {
    if (!leagueCode || !league || syncing.current) return;
    syncing.current = true;
    try {
      const g = await refreshEspn();
      const done = g.filter(x => x.completed);
      if (!done.length) return;
      const [{ data: ow }, { data: wn }] = await Promise.all([
        supabase.from("owners").select("*").eq("league_code", leagueCode).order("num"),
        supabase.from("wins").select("*").eq("league_code", leagueCode),
      ]);
      let added = 0;
      for (const game of done) {
        const winner = game.teams.find(t => t.winner);
        if (!winner) continue;
        if ((wn || []).some(w => String(w.espn_game_id) === game.id)) continue;
        for (const o of ow || []) {
          const idx = (o.teams || []).findIndex(t => t && t.name === winner.name);
          if (idx < 0) continue;
          const { error } = await supabase.from("wins").insert({
            league_code: leagueCode, owner_id: o.id, round_id: game.round,
            team_index: idx, team_name: winner.name, espn_game_id: game.id,
          });
          if (!error) {
            added++;
            // If two browsers synced at once, keep only the oldest row for this game
            const { data: dup } = await supabase.from("wins").select("id").eq("league_code", leagueCode).eq("espn_game_id", game.id).order("id");
            if (dup && dup.length > 1) {
              for (const d of dup.slice(1)) await supabase.from("wins").delete().eq("id", d.id);
            }
          }
        }
      }
      if (added) {
        setSyncLog(p => [{ time: new Date().toLocaleTimeString(), msg: "Logged " + added + " new win(s)" }, ...p.slice(0, 19)]);
        loadData();
      }
    } catch (e) {
      setSyncLog(p => [{ time: new Date().toLocaleTimeString(), msg: "Sync error: " + e.message }, ...p.slice(0, 19)]);
    } finally { syncing.current = false; }
  }, [leagueCode, league, refreshEspn, loadData]);

  useEffect(() => {
    if (!league) return;
    syncWins();
    const t = setInterval(syncWins, 60000);
    return () => clearInterval(t);
    // eslint-disable-next-line
  }, [league && league.code, season]);

  const seedOf = {};
  Object.keys(standings).forEach(n => { if (standings[n].seed) seedOf[n] = standings[n].seed; });
  const out = eliminatedSet(games, standings);
  const stats = calcStats(owners, wins, seedOf, rounds);
  const draftOpen = !!settings.draft_open;
  const playoffTeams = NFL_TEAMS.filter(t => seedOf[t.name]).map(t => ({ name: t.name, conf: t.conf, division: t.division, seed: seedOf[t.name] }));

  // ── league-creation payment (Venmo, approved manually by the admin)
  // Rows are namespaced "nfl:<email>" so they never mix with other games' approvals.
  const payKey = authUser && authUser.email ? "nfl:" + authUser.email.toLowerCase().trim() : null;
  const loadPay = useCallback(async () => {
    if (!payKey) { setPay(null); return; }
    const { data } = await supabase.from("payments").select("*").eq("email", payKey).order("id", { ascending: false }).limit(1);
    setPay((data && data[0]) || null);
  }, [payKey]);
  useEffect(() => { loadPay(); }, [loadPay]);
  async function requestAccess() {
    if (!payKey) { notify("Sign in first.", "error"); return; }
    if (!venmoName.trim()) { notify("Enter your Venmo username.", "error"); return; }
    const { error } = await supabase.from("payments").insert({ email: payKey, status: "pending", venmo_username: venmoName.trim() });
    if (error) notify("Could not submit: " + error.message, "error"); else { notify("Request sent. The admin will approve it once they see your payment."); loadPay(); }
  }
  const canCreate = (authUser && adminUnlocked) || (pay && pay.status === "approved");

  // Admin unlock: the PIN is verified on the server (it is not stored in this code).
  async function tryUnlock() {
    const { data, error } = await supabase.rpc("nfl_admin_unlock", { p_pin: pinInput });
    if (error || data !== true) { notify("Wrong PIN", "error"); return; }
    setCreatePin(pinInput);
    setAdminUnlocked(true);
    setPinInput("");
  }

  // ── league actions
  function remember(code, name) {
    const next = [{ code, name }, ...myLeagues.filter(l => l.code !== code)];
    setMyLeagues(next);
    try { localStorage.setItem("nfl_my_leagues", JSON.stringify(next)); } catch (e) { /* ignore */ }
  }
  function switchLeague(code) {
    setLeagueCode(code);
    try { localStorage.setItem("nfl_active_league", code); } catch (e) { /* ignore */ }
  }
  async function addSelfAsOwner(code) {
    if (!authUser) return;
    const name = (authUser.user_metadata && authUser.user_metadata.name) || authUser.email;
    const { data: existing } = await supabase.from("owners").select("id,name").eq("league_code", code);
    if ((existing || []).some(o => o.name.toLowerCase().trim() === name.toLowerCase().trim())) return;
    await supabase.from("owners").insert({
      league_code: code, name, color: OWNER_COLORS[(existing || []).length % OWNER_COLORS.length],
      num: (existing || []).length + 1, teams: [], user_id: authUser.id,
    });
  }
  async function joinLeague() {
    if (!authUser) { notify("Sign in first.", "error"); return; }
    const code = joinCode.trim().toUpperCase();
    const { data } = await supabase.from("leagues").select("*").eq("code", code).single();
    if (!data || !data.settings || data.settings.sport !== "nfl") { notify("No NFL league found with that code.", "error"); return; }
    await addSelfAsOwner(code);
    remember(code, data.name);
    switchLeague(code);
    setJoinCode("");
    notify("Joined " + data.name);
  }
  async function createLeague() {
    if (!authUser) { notify("Sign in first.", "error"); return; }
    if (!canCreate) { notify("League creation needs an approved payment.", "error"); return; }
    if (!newName.trim()) return;
    if (adminUnlocked && !createPin) { notify("Enter the approval PIN.", "error"); return; }
    // Created on the server: needs an approved, unused payment, or the server-checked approval PIN.
    const { data: code, error } = await supabase.rpc("create_nfl_league", {
      p_name: newName.trim(), p_season: Number(newSeason), p_pin: adminUnlocked ? createPin : null,
    });
    if (error) {
      notify(/bad pin/i.test(error.message) ? "Wrong approval PIN." : /no approved payment/i.test(error.message) ? "You need an approved payment first." : "Could not create league: " + error.message, "error");
      return;
    }
    if (!adminUnlocked) loadPay();
    await addSelfAsOwner(code);
    remember(code, newName.trim());
    switchLeague(code);
    setNewName("");
    notify("League created. Invite code: " + code);
  }

  async function saveSettings(patch) {
    const { error } = await supabase.from("leagues").update({ settings: { ...settings, ...patch } }).eq("code", leagueCode);
    if (error) notify("Save failed: " + error.message, "error"); else { notify("Saved."); loadData(); }
  }
  async function pick(name) {
    if (!draftOpen) { notify("The draft is not open yet.", "error"); return; }
    if (!seedOf[name]) { notify("Only playoff teams can be drafted.", "error"); return; }
    const sorted = [...owners].sort((a, b) => a.num - b.num);
    const total = owners.reduce((s, o) => s + (o.teams || []).filter(t => t && t.name).length, 0);
    const n = sorted.length;
    if (!n) return;
    if (total >= playoffTeams.length) { notify("The draft is complete.", "error"); return; }
    const round = Math.floor(total / n);
    const pos = total % n;
    const picker = sorted[round % 2 === 0 ? pos : n - 1 - pos];
    if (owners.some(o => (o.teams || []).some(t => t && t.name === name))) { notify("Already drafted.", "error"); return; }
    const t = TEAM_BY_NAME[name];
    const teams = [...(picker.teams || []), { seed: seedOf[name] || 0, name, group: t.division }];
    const { error } = await supabase.from("owners").update({ teams }).eq("id", picker.id);
    if (error) { notify("Pick failed.", "error"); return; }
    setOwners(prev => prev.map(o => (o.id === picker.id ? { ...o, teams } : o)));
    notify(picker.name + " drafted " + name);
  }
  async function deleteWin(id) {
    await supabase.from("wins").delete().eq("id", id);
    loadData();
  }

  const TABS = [
    ["leaderboard", "🏆 Leaderboard"], ["wins", "📋 Win Tracker"], ["schedule", "📅 Schedule"],
    ["divisions", "🏈 Divisions"], ["roster", "👥 Roster"], ["payouts", "💰 Payouts"],
    ["draft", "📝 Draft"], ["howto", "📖 How to Play"],
  ];
  TABS.push(["admin", "⚙️ Admin"]);

  // ── render
  const shell = { background: "#0b1220", minHeight: "100vh", color: "#e8ecf6", fontFamily: "Nunito, sans-serif", padding: "16px 20px 40px" };
  const inner = { maxWidth: 1280, margin: "0 auto" };

  if (!league) {
    return (
      <div style={shell}><div style={inner}>
        <Title>🏈 NFL Playoffs</Title>
        {!authUser ? <AuthBox notify={notify} /> : (
          <div style={{ color: "#6677aa", marginBottom: 12, fontSize: 13 }}>
            Signed in as {authUser.email} <button style={{ ...S.btn("transparent", "#6677aa"), padding: 4 }} onClick={() => supabase.auth.signOut()}>Sign out</button>
          </div>
        )}
        {loading && <Empty text="Loading…" />}
        {authUser && myLeagues.length > 0 && (
          <div style={S.card}>
            <Title>My leagues</Title>
            {myLeagues.map(l => <button key={l.code} style={{ ...S.btn(), marginRight: 8, marginBottom: 8 }} onClick={() => switchLeague(l.code)}>{l.name} · {l.code}</button>)}
          </div>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16 }}>
          <div style={S.card}>
            <Title>Join a league</Title>
            <input style={{ ...S.input, marginBottom: 10 }} placeholder="Invite code" value={joinCode} onChange={e => setJoinCode(e.target.value)} />
            <button style={S.btn()} onClick={joinLeague}>Join</button>
          </div>
          <div style={S.card}>
            <Title>Create a league</Title>
            {canCreate ? (
              <div>
                <div style={{ color: "#2ecc71", fontSize: 12, marginBottom: 8 }}>{adminUnlocked ? "Admin unlocked." : "Payment approved. You can create one league."}</div>
                <input style={{ ...S.input, marginBottom: 10 }} placeholder="League name" value={newName} onChange={e => setNewName(e.target.value)} />
                <select style={{ ...S.input, marginBottom: 10 }} value={newSeason} onChange={e => setNewSeason(e.target.value)}>
                  {Object.keys(SEASONS).sort().reverse().map(y => <option key={y} value={y}>{SEASONS[y].label}</option>)}
                </select>
                <button style={S.btn()} onClick={createLeague}>Create</button>
                {adminUnlocked && <button style={{ ...S.btn("#1a1a2e", "#e74c3c"), marginLeft: 8 }} onClick={() => setAdminUnlocked(false)}>Lock Admin</button>}
              </div>
            ) : !authUser ? (
              <div style={{ color: "#8a96b8", fontSize: 13 }}>Sign in (above) to request a league.</div>
            ) : pay && pay.status === "pending" ? (
              <div style={{ fontSize: 13, color: "#c8d0e6" }}>
                <div style={{ color: "#f39c12", fontWeight: 700, marginBottom: 8 }}>⏳ Payment request received. Waiting for approval.</div>
                <div style={{ marginBottom: 8 }}>Account: <b>{authUser.email}</b>{pay.venmo_username ? <span> · Venmo: <b>{pay.venmo_username}</b></span> : null}</div>
                <ul style={{ paddingLeft: 18, margin: "0 0 10px" }}>
                  <li>The admin checks the public Venmo feed for a payment whose note contains <b>{authUser.email}</b>.</li>
                  <li>Approval is manual, so it can take a little while. Make sure the payment is <b>public</b>.</li>
                  <li>Once approved, the league form appears right here. Press Check status to refresh.</li>
                </ul>
                <button style={S.btn()} onClick={loadPay}>Check status</button>
              </div>
            ) : (
              <div style={{ fontSize: 13, color: "#c8d0e6" }}>
                {pay && pay.status === "used" && <div style={{ color: "#8a96b8", marginBottom: 8 }}>Your last approved payment was already used for a league. Send a new payment to create another.</div>}
                <div style={{ marginBottom: 10 }}>
                  <b>$10 per league</b> (one-time, per league). You get a private league with its own invite code, a 4-owner snake draft of the 14 playoff teams, and automatic scoring from ESPN results.
                </div>
                <ol style={{ paddingLeft: 18, marginTop: 0 }}>
                  <li>Open Venmo and send <b>$10</b> to <a href="https://venmo.com/u/bracket-bucks-app" target="_blank" rel="noopener noreferrer" style={{ color: "#4da3ff" }}>@bracket-bucks-app</a>.</li>
                  <li>
                    In the note, type exactly this email (nothing else is needed):
                    <div style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0" }}>
                      <code style={{ background: "#0b1220", padding: "6px 10px", borderRadius: 6, color: "#4da3ff" }}>{authUser.email}</code>
                      <button style={{ ...S.btn(), padding: "6px 10px", fontSize: 12 }} onClick={() => { try { navigator.clipboard.writeText(authUser.email); notify("Email copied."); } catch (e) { notify("Copy failed. Select and copy it manually.", "error"); } }}>Copy</button>
                    </div>
                  </li>
                  <li>Set the payment to <b>Public</b>. Private payments cannot be verified and will not be approved.</li>
                  <li>Enter your Venmo username below and submit the request.</li>
                </ol>
                <input style={{ ...S.input, marginBottom: 10 }} placeholder="Your Venmo username (e.g. @yourname)" value={venmoName} onChange={e => setVenmoName(e.target.value)} />
                <button style={S.btn()} onClick={requestAccess}>Submit payment request</button>
                <div style={{ color: "#8a96b8", fontSize: 12, marginTop: 10 }}>
                  Approval only happens when the public payment's note matches the email of the account you are signed in with.
                </div>
              </div>
            )}
            {authUser && !adminUnlocked && (
              <div style={{ marginTop: 14 }}>
                {!showPin ? (
                  <button style={{ ...S.btn("transparent", "#445"), padding: 0, fontSize: 11 }} onClick={() => setShowPin(true)}>Admin</button>
                ) : (
                  <div style={{ display: "flex", gap: 8 }}>
                    <input style={S.input} type="password" placeholder="Admin PIN" value={pinInput}
                      onChange={e => setPinInput(e.target.value)}
                      onKeyDown={e => { if (e.key === "Enter") tryUnlock(); }} />
                    <button style={S.btn()} onClick={tryUnlock}>Unlock</button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        {authUser && adminUnlocked && <PaymentApprovals notify={notify} initialPin={createPin} />}
        {toast && <div style={{ position: "fixed", bottom: 20, right: 20, background: toast.type === "error" ? "#3a1212" : "#12263f", padding: "10px 16px", borderRadius: 8 }}>{toast.msg}</div>}
      </div></div>
    );
  }

  return (
    <div style={shell}><div style={inner}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        <div>
          <div style={{ fontFamily: "Bebas Neue, sans-serif", fontSize: "1.6rem", letterSpacing: 2 }}>{league.name}</div>
          <div style={{ fontSize: 12, color: "#6677aa" }}>Invite code <b style={{ color: "#4da3ff" }}>{league.code}</b> · {SEASONS[season] ? SEASONS[season].label : season}</div>
        </div>
        <button style={S.btn("#0b1220", "#6677aa")} onClick={() => { setLeague(null); switchLeague(""); }}>Switch league</button>
      </div>
      <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 6, marginBottom: 16 }}>
        {TABS.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} style={{ ...S.btn(tab === id ? "#12263f" : "#111827", tab === id ? "#4da3ff" : "#8a96b8"), whiteSpace: "nowrap" }}>{label}</button>
        ))}
      </div>

      {tab === "leaderboard" && <Leaderboard stats={stats} rounds={rounds} seedOf={seedOf} out={out} />}
      {tab === "wins" && <WinTracker owners={owners} wins={wins} games={games} seedOf={seedOf} rounds={rounds} out={out} isAdmin={isAdmin} onDelete={deleteWin} syncLog={syncLog} />}
      {tab === "schedule" && <ScheduleTab owners={owners} games={games} season={season} />}
      {tab === "divisions" && <DivisionsTab owners={owners} standings={standings} out={out} />}
      {tab === "roster" && <RosterTab owners={owners} seedOf={seedOf} out={out} slots={Math.ceil(playoffTeams.length / Math.max(owners.length, 1))} />}
      {tab === "payouts" && <PayoutsTab rounds={rounds} owners={owners} />}
      {tab === "draft" && <DraftTab owners={owners} isAdmin={isAdmin} authUser={authUser} standings={standings} out={out} onPick={pick} draftOpen={draftOpen} playoffTeams={playoffTeams} />}
      {tab === "howto" && <HowToPlay season={season} />}
      {tab === "admin" && !isAdmin && (
        <div style={{ ...S.card, maxWidth: 360 }}>
          <Title>⚙️ Admin</Title>
          <input style={{ ...S.input, marginBottom: 10 }} type="password" placeholder="Admin PIN" value={pinInput}
            onChange={e => setPinInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") tryUnlock(); }} />
          <button style={S.btn()} onClick={tryUnlock}>Unlock</button>
        </div>
      )}
      {tab === "admin" && isAdmin && (
        <div style={{ marginBottom: 12 }}>
          <button style={S.btn("#1a1a2e", "#e74c3c")} onClick={() => setAdminUnlocked(false)}>Lock Admin</button>
        </div>
      )}
      {tab === "admin" && isAdmin && (
        <AdminTab settings={settings} rounds={rounds} owners={owners} leagueCode={leagueCode} draftOpen={draftOpen}
          onSave={saveSettings} reload={loadData} notify={notify} />
      )}
      {toast && <div style={{ position: "fixed", bottom: 20, right: 20, background: toast.type === "error" ? "#3a1212" : "#12263f", padding: "10px 16px", borderRadius: 8 }}>{toast.msg}</div>}
    </div></div>
  );
}

function PaymentApprovals({ notify, initialPin }) {
  const [rows, setRows] = useState([]);
  const [pin, setPin] = useState(initialPin || "");
  const [open, setOpen] = useState(false);
  // eslint-disable-next-line
  useEffect(() => { if (initialPin) load(); }, []);
  async function load() {
    const { data, error } = await supabase.rpc("nfl_list_payments", { p_pin: pin });
    if (error) { setOpen(false); notify(/bad pin/i.test(error.message) ? "Wrong approval PIN." : error.message, "error"); return; }
    setRows(data || []); setOpen(true);
  }
  async function approve(r) {
    const email = r.email.replace(/^nfl:/, "");
    if (!window.confirm("Approve only if Venmo's PUBLIC feed shows a payment to @bracket-bucks-app with this exact email in the note:\n\n" + email + "\n\nApprove?")) return;
    const { error } = await supabase.rpc("nfl_approve_payment", { p_id: r.id, p_pin: pin });
    if (error) notify(error.message, "error"); else { notify("Approved " + email); load(); }
  }
  async function deny(r) {
    const { error } = await supabase.rpc("nfl_deny_payment", { p_id: r.id, p_pin: pin });
    if (error) notify(error.message, "error"); else load();
  }
  const pending = rows.filter(r => r.status === "pending");
  const done = rows.filter(r => r.status !== "pending");
  return (
    <div style={S.card}>
      <Title>Payment approvals</Title>
      <div style={{ fontSize: 12, color: "#8a96b8", marginBottom: 10 }}>
        Check <a style={{ color: "#4da3ff" }} href="https://venmo.com/u/bracket-bucks-app" target="_blank" rel="noreferrer">@bracket-bucks-app's public Venmo feed</a>.
        Approve a request only when a payment's note contains the exact email shown below.
      </div>
      {!open ? (
        <div style={{ display: "flex", gap: 8, maxWidth: 420 }}>
          <input style={S.input} type="password" placeholder="Approval PIN (server-checked)" value={pin} onChange={e => setPin(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") load(); }} />
          <button style={S.btn()} onClick={load}>Open</button>
        </div>
      ) : (
        <div>
          {!pending.length && <div style={{ color: "#556", fontSize: 13 }}>No pending requests.</div>}
          {pending.map(r => (
            <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "8px 0", borderBottom: "1px solid #1a2440" }}>
              <div>
                <div style={{ color: "#f39c12", fontWeight: 700 }}>{r.email.replace(/^nfl:/, "")}</div>
                <div style={{ color: "#4da3ff", fontSize: 12 }}>Venmo: {r.venmo_username || "(not provided)"} · {new Date(r.created_at).toLocaleString()}</div>
              </div>
              <div>
                <button style={S.btn("#12361f", "#2ecc71")} onClick={() => approve(r)}>Approve</button>
                <button style={{ ...S.btn("#3a1212", "#e74c3c"), marginLeft: 8 }} onClick={() => deny(r)}>Deny</button>
              </div>
            </div>
          ))}
          {done.length > 0 && <div style={{ marginTop: 12, fontSize: 12, color: "#6677aa" }}>
            {done.map(r => <div key={r.id}>{r.email.replace(/^nfl:/, "")} — {r.status}</div>)}
          </div>}
          <button style={{ ...S.btn("transparent", "#6677aa"), marginTop: 8, padding: 0 }} onClick={load}>Refresh</button>
        </div>
      )}
    </div>
  );
}

function AdminTab({ rounds, owners, leagueCode, draftOpen, onSave, reload, notify }) {
  const [vals, setVals] = useState(() => Object.fromEntries(rounds.map(r => [r.id, r.dmg])));
  const [newOwner, setNewOwner] = useState("");
  async function addOwner() {
    if (!newOwner.trim()) return;
    const { error } = await supabase.from("owners").insert({
      league_code: leagueCode, name: newOwner.trim(),
      color: OWNER_COLORS[owners.length % OWNER_COLORS.length], num: owners.length + 1, teams: [],
    });
    if (error) notify(error.message, "error"); else { setNewOwner(""); reload(); }
  }
  async function removeOwner(o) {
    if (!window.confirm("Remove " + o.name + " and all of their wins?")) return;
    await supabase.from("wins").delete().eq("owner_id", o.id).eq("league_code", leagueCode);
    await supabase.from("owners").delete().eq("id", o.id);
    reload();
  }
  async function shuffle() {
    const order = [...owners].sort(() => Math.random() - 0.5);
    for (let i = 0; i < order.length; i++) await supabase.from("owners").update({ num: i + 1 }).eq("id", order[i].id);
    reload(); notify("Draft order shuffled.");
  }
  async function resetDraft() {
    if (!window.confirm("Clear every pick in this league? Wins are not removed.")) return;
    for (const o of owners) await supabase.from("owners").update({ teams: [] }).eq("id", o.id);
    reload(); notify("Draft reset.");
  }
  return (
    <div style={S.card}>
      <Title>⚙️ League admin</Title>
      <div style={{ fontWeight: 700, margin: "8px 0" }}>Round values (paid by each opponent × team seed)</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        {rounds.map(r => (
          <label key={r.id} style={{ fontSize: 12, color: "#8a96b8" }}>{r.id}
            <input style={{ ...S.input, width: 110, display: "block" }} type="number" step="0.25" value={vals[r.id]}
              onChange={e => setVals({ ...vals, [r.id]: e.target.value })} />
          </label>
        ))}
      </div>
      <button style={{ ...S.btn(), marginTop: 12 }} onClick={() => onSave({
        round_values: Object.fromEntries(Object.keys(vals).map(k => [k, Number(vals[k])])),
      })}>Save settings</button>

      <div style={{ fontWeight: 700, margin: "20px 0 8px" }}>Draft</div>
      <button style={S.btn(draftOpen ? "#3a1212" : "#12361f", draftOpen ? "#e74c3c" : "#2ecc71")} onClick={() => onSave({ draft_open: !draftOpen })}>{draftOpen ? "Close draft" : "Open draft"}</button>
      <span style={{ fontSize: 12, color: "#8a96b8", marginLeft: 10 }}>Open only after the regular season ends and the playoff seeds are final.</span>

      <div style={{ fontWeight: 700, margin: "20px 0 8px" }}>Owners</div>
      {owners.map(o => (
        <div key={o.id} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", borderBottom: "1px solid #1a2440" }}>
          <span style={{ color: o.color }}>{o.num}. {o.name}</span>
          <button style={S.btn("#3a1212", "#e74c3c")} onClick={() => removeOwner(o)}>Remove</button>
        </div>
      ))}
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <input style={S.input} placeholder="Add an owner by name" value={newOwner} onChange={e => setNewOwner(e.target.value)} />
        <button style={S.btn()} onClick={addOwner}>Add</button>
      </div>
      <div style={{ marginTop: 16, display: "flex", gap: 8 }}>
        <button style={S.btn()} onClick={shuffle}>Shuffle draft order</button>
        <button style={S.btn("#3a1212", "#e74c3c")} onClick={resetDraft}>Reset draft</button>
      </div>
    </div>
  );
}

// exported for testing
export const __test = { calcStats, roundFromEvent, eliminatedSet, getRounds, NFL_TEAMS, DraftTab };
