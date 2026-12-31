// Draws activity-{light,dark}.svg into OUT (default: chart/) from the public contribution calendar.
import { mkdirSync, writeFileSync } from "node:fs";

const login = process.env.LOGIN || "yumtaufikhidayat";
const res = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: { Authorization: `bearer ${process.env.GITHUB_TOKEN}` },
  body: JSON.stringify({
    query: `query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{
      totalContributions weeks{contributionDays{date contributionCount}}}}}}`,
    variables: { login },
  }),
});
const body = await res.json();
if (!res.ok || body.errors) throw new Error(JSON.stringify(body));

const calendar = body.data.user.contributionsCollection.contributionCalendar;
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

const W = 840;
const H = 250;
const left = 24;
const right = W - 24;
const top = 108;
const base = 214;
const max = Math.max(1, ...weeks.map((w) => w.total));
const step = (right - left) / weeks.length;
const month = (date) => new Date(date).toLocaleString("en-US", { month: "short", timeZone: "UTC" });

function svg(c) {
  const bars = weeks.map((w, i) => {
    const h = Math.max(2, (w.total / max) * (base - top));
    return `<rect x="${(left + i * step).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${(step - 3).toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${w.total ? c.bar : c.line}"/>`;
  });
  let previous = -99;
  const months = weeks.map((w, i) => {
    if (i && month(w.date) === month(weeks[i - 1].date)) return "";
    if (i - previous < 3 || i > weeks.length - 3) return "";
    previous = i;
    return `<text x="${(left + i * step).toFixed(1)}" y="234" font-size="11" fill="${c.muted}">${month(w.date)}</text>`;
  });
  const numbers = stats.map(([value, label], i) => {
    const x = left + i * ((right - left) / stats.length);
    return `<text x="${x}" y="50" font-size="28" font-weight="700" fill="${c.text}">${value}</text><text x="${x}" y="72" font-size="12" fill="${c.muted}">${label}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${stats.map((s) => s.join(" ")).join(", ")} in the last year" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif">
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10" fill="${c.bg}" stroke="${c.line}"/>
${numbers.join("\n")}
${bars.join("\n")}
${months.join("")}
</svg>
`;
}

const out = process.env.OUT || "chart";
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/activity-light.svg`, svg({ bg: "#ffffff", line: "#d0d7de", text: "#1f2328", muted: "#59636e", bar: "#1a7f37" }));
writeFileSync(`${out}/activity-dark.svg`, svg({ bg: "#0d1117", line: "#30363d", text: "#e6edf3", muted: "#9198a1", bar: "#3fb950" }));
console.log(stats.map((s) => s.join(" ")).join(" | "));
