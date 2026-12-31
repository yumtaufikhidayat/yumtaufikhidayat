// Draws activity-{light,dark,narrow}.svg into OUT (default: chart/) from the public contribution calendar, search and repositories.
import { mkdirSync, writeFileSync } from "node:fs";

const login = process.env.LOGIN || "yumtaufikhidayat";
// Everything here is limited to public data, so a personal token and the
// Actions token give the same numbers (private contributions are only counted
// in the calendar, as the public profile does).
// Retries what can pass on a later try: network errors, 5xx, rate limits,
// GraphQL errors and incomplete search results. Giving up throws before any
// file is written, so the previous chart stays.
async function api(path, payload) {
  for (let attempt = 1; ; attempt++) {
    let res, body, error;
    try {
      res = await fetch(`https://api.github.com/${path}`, {
        method: payload ? "POST" : "GET",
        headers: { Authorization: `bearer ${process.env.GITHUB_TOKEN}` },
        body: payload && JSON.stringify(payload),
      });
      body = await res.json();
      if (res.ok && !body.errors && !body.incomplete_results) return body;
      error = `${res.status} ${JSON.stringify(body)}`;
    } catch (e) {
      error = `${res?.status ?? "no response"} ${e.message}`;
    }
    const wait = retryWait(res, body, attempt);
    if (attempt === 3 || wait === null) throw new Error(`${path}: ${error}`);
    console.warn(`${path}: ${error}; retrying in ${wait}s`);
    await new Promise((ok) => setTimeout(ok, wait * 1000));
  }
}

// Seconds to wait before the next try, or null when another try will not help
// or the limit resets too far ahead.
function retryWait(res, body, attempt) {
  if (!res) return 10 * attempt;
  const after = Number(res.headers.get("retry-after"));
  const reset = res.headers.get("x-ratelimit-remaining") === "0"
    ? Math.ceil(Number(res.headers.get("x-ratelimit-reset")) - Date.now() / 1000) + 1
    : 0;
  const limited = res.status === 429 || after > 0 || reset > 0 || /rate limit/i.test(body?.message) ||
    body?.errors?.some((e) => /^RATE_LIMIT/.test(e.type));
  if (!limited && res.status >= 400 && res.status < 500) return null;
  // Without a header, GitHub asks for at least a minute after a rate limit.
  const wait = after || (reset > 0 ? reset : (limited ? 60 : 10) * attempt);
  return wait > 300 ? null : wait;
}
const graphql = async (query, variables) => (await api("graphql", { query, variables })).data;

const { user } = await graphql(`query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{
  totalContributions weeks{contributionDays{date contributionCount}}}}}}`, { login });
const calendar = user.contributionsCollection.contributionCalendar;

const repos = [];
for (let cursor = null, more = true; more; ) {
  const { repositories } = (await graphql(`query($login:String!,$cursor:String){user(login:$login){
    repositories(first:100,after:$cursor,ownerAffiliations:OWNER,privacy:PUBLIC,isFork:false){
      pageInfo{hasNextPage endCursor}
      nodes{stargazerCount languages(first:100){edges{size node{name color}}}}}}}`, { login, cursor })).user;
  repos.push(...repositories.nodes);
  ({ hasNextPage: more, endCursor: cursor } = repositories.pageInfo);
}

const search = async (type, q) => (await api(`search/${type}?per_page=1&q=${encodeURIComponent(q)}`)).total_count;
const totals = [
  [await search("commits", `author:${login} is:public`), "public commits"],
  [await search("issues", `author:${login} is:pr is:public`), "public pull requests"],
  [repos.reduce((sum, r) => sum + r.stargazerCount, 0), "stars on own repositories"],
].map(([value, label]) => [value.toLocaleString("en-US"), label]);

const hidden = new Set(["Jupyter Notebook", "HTML", "CSS"]);
const sizes = new Map();
for (const { size, node } of repos.flatMap((r) => r.languages.edges)) {
  if (hidden.has(node.name)) continue;
  const entry = sizes.get(node.name) || { name: node.name, color: node.color || "#8b949e", size: 0 };
  entry.size += size;
  sizes.set(node.name, entry);
}
const sorted = [...sizes.values()].sort((a, b) => b.size - a.size);
const codeSize = sorted.reduce((sum, l) => sum + l.size, 0) || 1;
const languages = sorted.slice(0, 5);
const rest = sorted.slice(5).reduce((sum, l) => sum + l.size, 0);
if (rest) languages.push({ name: "Other", color: "#8b949e", size: rest });
for (const l of languages) l.share = `${((l.size / codeSize) * 100).toFixed(1)}%`;

const weeks = calendar.weeks.map((w) => ({
  date: w.contributionDays[0].date,
  total: w.contributionDays.reduce((sum, d) => sum + d.contributionCount, 0),
}));
const days = calendar.weeks.flatMap((w) => w.contributionDays);
let longest = 0;
let run = 0;
for (const d of days) {
  run = d.contributionCount ? run + 1 : 0;
  longest = Math.max(longest, run);
}

const stats = [
  [calendar.totalContributions.toLocaleString("en-US"), "contributions"],
  [longest, "day longest streak"],
  [Math.max(...weeks.map((w) => w.total)), "in the busiest week"],
];

const max = Math.max(1, ...weeks.map((w) => w.total));
const month = (date) => new Date(date).toLocaleString("en-US", { month: "short", timeZone: "UTC" });

const wide = {
  W: 840, H: 420, left: 24, value: 28, label: 13, gap: 22,
  rows: [30, 62, 116, 148], top: 188, base: 286, months: 304, bar: 340, columns: 3,
  labels: [stats.map((s) => s[1]), totals.map((s) => s[1])],
};
// Phones: drawn at about its real size, so the text stays readable.
const narrow = {
  W: 360, H: 410, left: 16, value: 24, label: 12, gap: 18,
  rows: [28, 56, 106, 134], top: 170, base: 250, months: 268, bar: 300, columns: 2,
  labels: [["contributions", "day streak", "busiest week"], ["commits", "pull requests", "stars"]],
};

function svg(c, v) {
  const { W, H, left } = v;
  const right = W - left;
  const step = (right - left) / weeks.length;
  const bars = weeks.map((w, i) => {
    const h = Math.max(2, (w.total / max) * (v.base - v.top));
    return `<rect x="${(left + i * step).toFixed(1)}" y="${(v.base - h).toFixed(1)}" width="${(step * 0.8).toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${w.total ? c.bar : c.line}"/>`;
  });
  let previous = -99;
  const months = weeks.map((w, i) => {
    if (i && month(w.date) === month(weeks[i - 1].date)) return "";
    if ((i - previous) * step < 32 || (weeks.length - i) * step < 24) return "";
    previous = i;
    return `<text x="${(left + i * step).toFixed(1)}" y="${v.months}" font-size="11" fill="${c.muted}">${month(w.date)}</text>`;
  });
  const row = (items, labels, y) => items.map(([value], i) => {
    const x = left + i * ((right - left) / items.length);
    return `<text x="${x}" y="${y}" font-size="${v.value}" font-weight="700" fill="${c.text}">${value}</text><text x="${x}" y="${y + v.gap}" font-size="${v.label}" fill="${c.muted}">${labels[i]}</text>`;
  });
  const heading = (text, y) => `<text x="${left}" y="${y}" font-size="11" font-weight="600" letter-spacing="1" fill="${c.muted}">${text}</text>`;
  let x = left;
  const segments = languages.map((l) => {
    const width = (l.size / codeSize) * (right - left);
    const rect = `<rect x="${x.toFixed(1)}" y="${v.bar + 14}" width="${width.toFixed(1)}" height="12" fill="${l.color}"/>`;
    x += width;
    return rect;
  });
  const legend = languages.map((l, i) => {
    const lx = left + (i % v.columns) * ((right - left) / v.columns);
    const ly = v.bar + 46 + Math.floor(i / v.columns) * 22;
    return `<circle cx="${lx + 5}" cy="${ly - 4}" r="5" fill="${l.color}"/><text x="${lx + 17}" y="${ly}" font-size="13" fill="${c.text}">${l.name} <tspan fill="${c.muted}">${l.share}</tspan></text>`;
  });
  const summary = [
    `Last year: ${stats.map((s) => s.join(" ")).join(", ")}`,
    `All time, public: ${totals.map((s) => s.join(" ")).join(", ")}`,
    `Languages: ${languages.map((l) => `${l.name} ${l.share}`).join(", ")}`,
  ].join(". ");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${summary}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif">
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10" fill="${c.bg}" stroke="${c.line}"/>
${heading("LAST YEAR", v.rows[0])}
${row(stats, v.labels[0], v.rows[1]).join("\n")}
${heading("ALL TIME, PUBLIC", v.rows[2])}
${row(totals, v.labels[1], v.rows[3]).join("\n")}
${bars.join("\n")}
${months.join("")}
${heading("LANGUAGES IN PUBLIC REPOSITORIES", v.bar)}
<clipPath id="bar"><rect x="${left}" y="${v.bar + 14}" width="${right - left}" height="12" rx="6"/></clipPath>
<g clip-path="url(#bar)">${segments.join("")}</g>
${legend.join("\n")}
</svg>
`;
}

const light = { bg: "#ffffff", line: "#d0d7de", text: "#1f2328", muted: "#59636e", bar: "#1a7f37" };
const dark = { bg: "#0d1117", line: "#30363d", text: "#e6edf3", muted: "#9198a1", bar: "#3fb950" };
// The narrow chart switches theme by itself: GitHub rewrites the whole media
// attribute of any <source> that mentions prefers-color-scheme, which would drop
// its max-width.
const swap = Object.keys(light)
  .map((k) => `[fill="${light[k]}"]{fill:${dark[k]}}[stroke="${light[k]}"]{stroke:${dark[k]}}`)
  .join("");
const adaptive = svg(light, narrow).replace(">\n", `>\n<style>@media (prefers-color-scheme: dark){${swap}}</style>\n`);

const out = process.env.OUT || "chart";
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/activity-light.svg`, svg(light, wide));
writeFileSync(`${out}/activity-dark.svg`, svg(dark, wide));
writeFileSync(`${out}/activity-narrow.svg`, adaptive);
console.log([...stats, ...totals].map((s) => s.join(" ")).join(" | "));
console.log(languages.map((l) => `${l.name} ${l.share}`).join(" | "));
