// Desenha assets/stats-*.svg e assets/graph-*.svg com as contribuições reais do GitHub.
// Roda todo dia pelo GitHub Actions (.github/workflows/activity.yml), sem dependências.
//
//   GITHUB_TOKEN=... node scripts/activity.ts
//   node scripts/activity.ts dados.json      (usa um arquivo local, para testar)
import { readFile, writeFile } from 'node:fs/promises'

type Day = { date: string; count: number }
type Activity = { total: number; days: Day[] }
type Font = { unitsPerEm: number; advance: number; glyphs: Record<string, string> }
type Theme = { ink: string; muted: string; line: string }
type Anchor = 'start' | 'middle' | 'end'
type Streak = { length: number; from: string; to: string }

const LOGIN = 'EduardoSturiao'
const THEMES: Record<string, Theme> = {
  dark: { ink: '#F0F6FC', muted: '#9198A1', line: '#3D444D' },
  light: { ink: '#1F2328', muted: '#59636E', line: '#D1D9E0' },
}
const here = (path: string) => new URL(path, import.meta.url)

async function fetchActivity(): Promise<Activity> {
  const token = process.env.GITHUB_TOKEN
  if (!token) throw new Error('GITHUB_TOKEN não definido')

  const query = `query($login: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount } }
        }
      }
    }
  }`
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { login: LOGIN } }),
  })
  if (!res.ok) throw new Error(`GitHub respondeu ${res.status}`)

  const json = (await res.json()) as any
  const calendar = json.data?.user?.contributionsCollection?.contributionCalendar
  if (!calendar) throw new Error(`Resposta inesperada: ${JSON.stringify(json.errors ?? json)}`)

  return {
    total: calendar.totalContributions,
    days: calendar.weeks.flatMap((w: any) =>
      w.contributionDays.map((d: any): Day => ({ date: d.date, count: d.contributionCount })),
    ),
  }
}

// Todas as sequências de dias seguidos com contribuição, da mais antiga à mais nova.
function streaks(days: Day[]): Streak[] {
  const found: Streak[] = []
  let open: Streak | null = null
  for (const { date, count } of days) {
    if (count === 0) { open = null; continue }
    if (open) { open.length++; open.to = date }
    else { open = { length: 1, from: date, to: date }; found.push(open) }
  }
  return found
}

const short = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

const font: Font = JSON.parse(await readFile(here('./glyphs.json'), 'utf8'))

// Texto vira contorno: assim a fonte aparece igual em qualquer aparelho.
function text(value: string, x: number, y: number, size: number, fill: string, anchor: Anchor = 'middle'): string {
  const scale = size / font.unitsPerEm
  const width = value.length * font.advance * scale
  const start = x - { start: 0, middle: width / 2, end: width }[anchor]
  const paths = [...value].map((c, i) =>
    `<path transform="translate(${i * font.advance})" d="${font.glyphs[c] ?? ''}"/>`).join('')
  return `<g fill="${fill}" transform="translate(${start.toFixed(1)} ${y}) scale(${scale.toFixed(5)})">${paths}</g>`
}

const svg = (w: number, h: number, title: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img"><title>${title}</title>\n${body}\n</svg>\n`

function stats(total: number, current: Streak | null, longest: Streak | null, t: Theme): string {
  const range = (s: Streak | null) => (s ? `${short(s.from)} to ${short(s.to)}` : 'no streak yet')
  const column = (x: number, value: number, label: string, detail: string, size: number) =>
    text(String(value), x, 112, size, t.ink) + text(label, x, 168, 25, t.ink) + text(detail, x, 206, 21, t.muted)
  return svg(1200, 250, `${total} contributions, current streak ${current?.length ?? 0} days, longest streak ${longest?.length ?? 0} days`, [
    `<path d="M400 40V210M800 40V210" stroke="${t.line}" stroke-width="3" stroke-dasharray="6 6"/>`,
    column(200, total, 'contributions', 'in the last year', 72),
    column(600, current?.length ?? 0, 'current streak', range(current), 96),
    column(1000, longest?.length ?? 0, 'longest streak', range(longest), 72),
  ].join('\n'))
}

// Matriz de Bayer: decide quais pontos acendem para simular tons de cinza (dithering).
const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]

function graph(days: Day[], t: Theme): string {
  const last = days.slice(-31)
  const cell = 6
  const [x0, cols, base, rows] = [84, 180, 372, 54]
  const max = Math.max(5, Math.ceil(Math.max(...last.map((d) => d.count)) / 10) * 10)

  let dots = ''
  for (let c = 0; c < cols; c++) {
    const at = (c / (cols - 1)) * (last.length - 1)
    const i = Math.min(Math.floor(at), last.length - 2)
    const f = at - i
    const count = last[i]!.count * (1 - f) + last[i + 1]!.count * f
    const top = Math.round((count / max) * rows)
    for (let r = 0; r <= top; r++) {
      const shade = 0.08 + 0.62 * (r / rows) + 0.15 * (r / Math.max(top, 1))
      if (r >= top - 1 || shade > (BAYER[r % 4]![c % 4]! + 0.5) / 16) {
        dots += `M${x0 + c * cell} ${base - (r + 1) * cell}h${cell}v${cell}h-${cell}z`
      }
    }
  }

  const y = (value: number) => base - (value / max) * rows * cell
  const guides = [0, max / 2, max].map((v) =>
    `<path d="M${x0} ${y(v)}H1164" stroke="${t.line}" stroke-width="3" stroke-dasharray="6 6"/>` +
    text(String(v), x0 - 18, y(v) + 8, 22, t.muted, 'end')).join('')
  const dates = [0, 10, 20, 30].filter((i) => last[i]).map((i) =>
    text(short(last[i]!.date), x0 + (i / 30) * cols * cell, base + 44, 22, t.muted,
      i === 0 ? 'start' : i === 30 ? 'end' : 'middle')).join('')

  return svg(1200, 430, 'Contributions per day over the last 31 days',
    `${guides}<path fill="${t.ink}" d="${dots}"/>${dates}`)
}

const fixture = process.argv[2]
const { total, days }: Activity = fixture ? JSON.parse(await readFile(fixture, 'utf8')) : await fetchActivity()

// O dia de hoje ainda zerado não quebra a sequência atual.
const settled = days.at(-1)?.count === 0 ? days.slice(0, -1) : days
const all = streaks(settled)
const newest = all.at(-1)
const current = newest && newest.to === settled.at(-1)?.date ? newest : null
const longest = all.reduce<Streak | null>((best, s) => (s.length > (best?.length ?? 0) ? s : best), null)

for (const [name, theme] of Object.entries(THEMES)) {
  await writeFile(here(`../assets/stats-${name}.svg`), stats(total, current, longest, theme))
  await writeFile(here(`../assets/graph-${name}.svg`), graph(days, theme))
}
console.log(`${total} contribuições, ${current?.length ?? 0} dias seguidos`)
