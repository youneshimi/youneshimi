#!/usr/bin/env node
/**
 * Self-hosted animated GitHub stats card → assets/stats.svg
 * Replaces third-party services (github-readme-stats / activity-graph) that are often down.
 *
 *   GITHUB_TOKEN=... node scripts/gen-stats.mjs [login]
 *   STATS_MOCK=1 node scripts/gen-stats.mjs   → renders with fake data (local design preview only)
 *
 * Zero dependencies — Node >= 20.
 */
import { writeFile } from 'node:fs/promises';

const LOGIN = process.argv[2] || process.env.GITHUB_REPOSITORY_OWNER || 'youneshimi';
const TOKEN = process.env.STATS_TOKEN || process.env.GITHUB_TOKEN;
const OUT = 'assets/stats.svg';

const QUERY = `query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    repositories(ownerAffiliations: OWNER, isFork: false, first: 100, privacy: PUBLIC,
                 orderBy: { field: PUSHED_AT, direction: DESC }) {
      totalCount
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`;

async function fetchStats() {
  if (process.env.STATS_MOCK) {
    const days = Array.from({ length: 30 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, '0')}`,
      count: Math.round(Math.abs(Math.sin(i / 3)) * 9 + (i % 5)),
    }));
    return {
      contributions: 2879, repos: 42, stars: 128, prs: 96, followers: 50, days,
      languages: [
        { name: 'TypeScript', color: '#3178c6', pct: 31.2 }, { name: 'JavaScript', color: '#f1e05a', pct: 22.4 },
        { name: 'Dart', color: '#00B4AB', pct: 14.9 }, { name: 'Java', color: '#b07219', pct: 12.1 },
        { name: 'PHP', color: '#4F5D95', pct: 10.3 }, { name: 'Python', color: '#3572A5', pct: 9.1 },
      ],
    };
  }
  if (!TOKEN) throw new Error('GITHUB_TOKEN (or STATS_TOKEN) is required');

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { login: LOGIN } }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GraphQL: ${JSON.stringify(json.errors ?? json)}`);
  const u = json.data.user;

  const sizes = new Map();
  let stars = 0;
  for (const repo of u.repositories.nodes) {
    stars += repo.stargazerCount;
    for (const { size, node } of repo.languages.edges) {
      const prev = sizes.get(node.name) ?? { size: 0, color: node.color ?? '#8f98d8' };
      sizes.set(node.name, { ...prev, size: prev.size + size });
    }
  }
  const total = [...sizes.values()].reduce((a, b) => a + b.size, 0) || 1;
  const languages = [...sizes.entries()]
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, 6)
    .map(([name, v]) => ({ name, color: v.color, pct: (v.size / total) * 100 }));

  const cal = u.contributionsCollection.contributionCalendar;
  const days = cal.weeks.flatMap((w) => w.contributionDays)
    .slice(-30)
    .map((d) => ({ date: d.date, count: d.contributionCount }));

  return {
    contributions: cal.totalContributions,
    repos: u.repositories.totalCount,
    stars,
    prs: u.pullRequests.totalCount,
    followers: u.followers.totalCount,
    languages,
    days,
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => new Intl.NumberFormat('en-US').format(n);

function render(s) {
  const W = 1000, H = 400;

  // ---- KPI tiles (2x2)
  const tiles = [
    ['Contributions · 1y', s.contributions, '#00f5d4'],
    ['Public repos', s.repos, '#7b5cff'],
    ['Stars earned', s.stars, '#ff4ecd'],
    ['Pull requests', s.prs, '#ffd166'],
  ].map(([label, value, color], i) => {
    const x = 30 + (i % 2) * 190, y = 66 + Math.floor(i / 2) * 82;
    return `<g class="in" style="animation-delay:${0.15 * i}s">
      <rect x="${x}" y="${y}" width="176" height="70" rx="12" fill="#ffffff" fill-opacity=".035" stroke="${color}" stroke-opacity=".35"/>
      <text x="${x + 16}" y="${y + 40}" class="kpi" fill="${color}">${fmt(value)}</text>
      <text x="${x + 16}" y="${y + 58}" class="lbl">${esc(label)}</text>
    </g>`;
  }).join('');

  // ---- Language bars
  const maxPct = Math.max(...s.languages.map((l) => l.pct), 1);
  const barX = 520, barW = 330;
  const bars = s.languages.map((l, i) => {
    const y = 78 + i * 26;
    const w = Math.max(4, (l.pct / maxPct) * barW);
    return `<g>
      <text x="430" y="${y + 10}" class="lang">${esc(l.name)}</text>
      <rect x="${barX}" y="${y}" width="${barW}" height="12" rx="6" fill="#ffffff" fill-opacity=".05"/>
      <rect x="${barX}" y="${y}" height="12" rx="6" fill="${esc(l.color)}" width="${w.toFixed(1)}">
        <animate attributeName="width" from="0" to="${w.toFixed(1)}" dur="1.2s" begin="${(0.3 + i * 0.12).toFixed(2)}s" fill="freeze" calcMode="spline" keySplines=".2 .8 .2 1" keyTimes="0;1"/>
      </rect>
      <text x="${barX + barW + 14}" y="${y + 10}" class="pct">${l.pct.toFixed(1)}%</text>
    </g>`;
  }).join('');

  // ---- 30-day activity chart
  const cx = 30, cy = 282, cw = W - 60, ch = 78;
  const max = Math.max(...s.days.map((d) => d.count), 1);
  const pts = s.days.map((d, i) => [
    cx + (i / Math.max(s.days.length - 1, 1)) * cw,
    cy + ch - (d.count / max) * ch,
  ]);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  const area = `${line}L${cx + cw} ${cy + ch}L${cx} ${cy + ch}Z`;
  const dots = pts.map(([x, y], i) =>
    `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" class="dot" style="animation-delay:${(1 + i * 0.04).toFixed(2)}s"/>`).join('');
  const updated = new Date().toISOString().slice(0, 10);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="GitHub stats of ${esc(LOGIN)}: ${s.contributions} contributions in the last year">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#05010f"/><stop offset=".6" stop-color="#0c0630"/><stop offset="1" stop-color="#021a2b"/></linearGradient>
  <linearGradient id="bd" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#00f5d4"/><stop offset=".5" stop-color="#7b5cff"/><stop offset="1" stop-color="#ff4ecd"/></linearGradient>
  <linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7b5cff" stop-opacity=".55"/><stop offset="1" stop-color="#7b5cff" stop-opacity="0"/></linearGradient>
</defs>
<style>
  text{font-family:'Segoe UI',Inter,system-ui,-apple-system,Helvetica,Arial,sans-serif}
  .h{font:600 13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;fill:#00f5d4;letter-spacing:2px}
  .kpi{font-size:26px;font-weight:800}
  .lbl{font-size:12px;fill:#8f98d8}
  .lang{font-size:13px;fill:#e6e8ff;font-weight:600}
  .pct{font:500 12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;fill:#8f98d8}
  .foot{font:500 11px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;fill:#5b638f}
  .in{animation:up .8s cubic-bezier(.2,.8,.2,1) both}
  @keyframes up{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
  .line{fill:none;stroke:url(#bd);stroke-width:2.5;stroke-linejoin:round;stroke-dasharray:2400;stroke-dashoffset:2400;animation:draw 2.2s .6s ease-out forwards}
  @keyframes draw{to{stroke-dashoffset:0}}
  .area{opacity:0;animation:fade 1.2s 1.6s forwards}
  @keyframes fade{to{opacity:1}}
  .dot{fill:#00f5d4;opacity:0;animation:fade .4s forwards}
  @media (prefers-reduced-motion:reduce){*{animation:none!important}.line{stroke-dashoffset:0}.area,.dot{opacity:1}}
</style>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="18" fill="url(#bg)" stroke="url(#bd)" stroke-width="1.5"/>
<text x="30" y="44" class="h">◆ GITHUB STATS</text>
<text x="430" y="44" class="h">◆ TOP LANGUAGES</text>
${tiles}
${bars}
<text x="30" y="${cy - 22}" class="h">◆ LAST 30 DAYS ACTIVITY</text>
<path d="${area}" fill="url(#area)" class="area"/>
<path d="${line}" class="line"/>
${dots}
<text x="${W - 30}" y="${H - 14}" class="foot" text-anchor="end">auto-generated by GitHub Actions · ${updated}</text>
</svg>`;
}

const stats = await fetchStats();
await writeFile(OUT, render(stats));
console.log(`${OUT} written (${stats.contributions} contributions, ${stats.languages.length} languages)`);
