export function columnValue(entry, column) {
  let value = String(entry[column.source] ?? "");
  if (column.regex) {
    const match = value.match(new RegExp(column.regex, column.flags ?? "s"));
    value = match?.[column.group ?? 0] ?? "";
  }
  return value;
}

export function gitHost(value) {
  let host;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    host = url.hostname.toLowerCase();
  } catch {
    return { label: "Dépôt Git", icon: "git" };
  }
  for (const [domain, label, icon] of [
    ["github.com", "GitHub", "github"],
    ["gitlab.com", "GitLab", "gitlab"],
    ["bitbucket.org", "Bitbucket", "bitbucket"],
    ["codeberg.org", "Codeberg", "codeberg"],
  ]) {
    if (host === domain || host.endsWith("." + domain)) return { label, icon };
  }
  for (const [prefix, label, icon] of [
    ["gitlab.", "GitLab", "gitlab"],
    ["gitea.", "Gitea", "gitea"],
    ["bitbucket.", "Bitbucket", "bitbucket"],
  ]) {
    if (host.startsWith(prefix)) return { label, icon };
  }
  return { label: host, icon: "git" };
}

export function minutesLabel(value) {
  const minutes = Math.abs(value);
  return `${value < 0 ? "−" : ""}${Math.floor(minutes / 60)}h ${Math.round((minutes % 60) * 100) / 100}min`;
}

export function entryStatus(entry) {
  return String(entry.status ?? "")
    .trim()
    .toLowerCase();
}

export function entrySource(entry) {
  return entry.commentId || ["issue", "pr"].includes(entry.source)
    ? "github"
    : entry.source;
}

export function hasDeclaredDuration(entry) {
  const duration = Number(entry.duration);
  return (
    (typeof entry.duration === "number" ||
      (typeof entry.duration === "string" && entry.duration.trim() !== "")) &&
    Number.isFinite(duration) &&
    (entrySource(entry) !== "github" ||
      duration !== 0 ||
      entry.durationDeclared === true)
  );
}

export function journalSummary(entries) {
  const days = new Map();
  const statuses = new Map([
    ["Done", 0],
    ["WIP", 0],
    ["Autre / non renseigné", 0],
  ]);
  const types = new Map();
  const sources = new Map([
    [
      "commit",
      { label: "Commits Git", count: 0, minutes: 0, withoutDuration: 0 },
    ],
    [
      "manual",
      { label: "Entrées manuelles", count: 0, minutes: 0, withoutDuration: 0 },
    ],
    [
      "github",
      {
        label: "Commentaires GitHub",
        count: 0,
        minutes: 0,
        withoutDuration: 0,
      },
    ],
    [
      "other",
      { label: "Autres sources", count: 0, minutes: 0, withoutDuration: 0 },
    ],
  ]);
  const wip = [];
  let totalMinutes = 0;
  let withDuration = 0;
  let commitsWithoutStatus = 0;
  let completeCommits = 0;
  const timedDays = new Set();
  for (const entry of entries) {
    const sourceKey = entrySource(entry);
    const duration = Number(entry.duration);
    const hasDuration = hasDeclaredDuration(entry);
    const minutes = hasDuration ? duration : 0;
    if (hasDuration) withDuration++;
    totalMinutes += minutes;
    const date = new Date(entry.date);
    if (Number.isFinite(date.getTime())) {
      const day = date.toISOString().slice(0, 10);
      if (hasDuration) timedDays.add(day);
      days.set(day, (days.get(day) ?? 0) + minutes);
    }
    const status = entryStatus(entry);
    if (sourceKey === "commit" && !status) commitsWithoutStatus++;
    if (sourceKey === "commit" && status && hasDuration) completeCommits++;
    const key =
      status === "done"
        ? "Done"
        : status === "wip"
          ? "WIP"
          : "Autre / non renseigné";
    statuses.set(key, statuses.get(key) + 1);
    if (status === "wip") wip.push(entry);
    const label = taskPrefix(entry.name) || "Sans préfixe";
    if (!types.has(label)) types.set(label, { label, minutes: 0, entries: [] });
    const type = types.get(label);
    type.minutes += minutes;
    type.entries.push(entry);
    const source = sources.get(sourceKey) ?? sources.get("other");
    source.count++;
    source.minutes += minutes;
    if (!hasDuration) source.withoutDuration++;
  }
  const commits = sources.get("commit");
  return {
    commits: commits.count,
    commitsWithoutStatus,
    completeCommits,
    timedDays: timedDays.size,
    commitsWithDuration: commits.count - commits.withoutDuration,
    totalMinutes,
    activeDays: days.size,
    entryCount: entries.length,
    withDuration,
    days: [...days]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, minutes]) => ({ day, minutes })),
    statuses: [...statuses].map(([label, count]) => ({ label, count })),
    types: [...types.values()].sort(
      (a, b) => b.minutes - a.minutes || a.label.localeCompare(b.label),
    ),
    sources: [...sources.values()].filter((item) => item.count),
    wip: wip.sort((a, b) => new Date(a.date) - new Date(b.date)),
  };
}

// Date-only inputs use UTC, as in the original Electron creation form.
export function startDateIso(value) {
  return value ? new Date(value).toISOString() : null;
}
export const taskPrefixes = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
  "learn",
];
export function taskPrefix(name) {
  const prefix = String(name).match(/^([a-z]+)(?:\([^()\r\n]*\))?!?:\s*/)?.[1];
  return taskPrefixes.includes(prefix) ? prefix : "";
}
export function withTaskPrefix(name, prefix) {
  const current = taskPrefix(name);
  if (current) {
    // Conserver le scope et le marqueur de rupture quand seul le type change.
    return prefix
      ? prefix + name.slice(current.length)
      : name.replace(/^[a-z]+(?:\([^()\r\n]*\))?!?:\s*/, "");
  }
  return prefix ? `${prefix}: ${name}` : name;
}
export function entryDateParts(value) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) throw new Error("Date invalide");
  const pad = (n) => String(n).padStart(2, "0");
  return {
    day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}
export function entryDateIso(day, time, original) {
  if (!day || !time) throw new Error("Date et heure requises");
  if (original) {
    const previous = entryDateParts(original);
    if (previous.day === day && previous.time === time)
      return new Date(original).toISOString();
  }
  const date = new Date(`${day}T${time}`);
  if (!Number.isFinite(date.getTime()))
    throw new Error("Date ou heure invalide");
  return date.toISOString();
}
export function formatCell(entry, column) {
  if (entry.source === "commit" && ["duration", "status"].includes(column.source) &&
      (entry[column.source] == null || entry[column.source] === "")) return "—";
  const value = columnValue(entry, column);
  if (column.format === "date")
    return new Date(value).toLocaleString("fr-CH", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  if (column.format === "duration")
    return `${Math.floor(Number(value || 0) / 60)}h ${Number(value || 0) % 60}m`;
  return value;
}
export function groupEntries(entries, order = "date") {
  const descending = order.startsWith("-");
  const field = descending ? order.slice(1) : order;
  const direction = descending ? -1 : 1;
  if (field !== "date") {
    const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
    const sorted = [...entries].sort((a, b) => {
      if (field === "duration") {
        const missing = Number(hasDeclaredDuration(b)) - Number(hasDeclaredDuration(a));
        if (missing) return missing;
        if (!hasDeclaredDuration(a)) return 0;
        return direction * (Number(a.duration) - Number(b.duration));
      }
      return direction * collator.compare(a[field] ?? "", b[field] ?? "");
    });
    return [{ entries: sorted }];
  }
  const groups = new Map();
  for (const e of [...entries].sort(
    (a, b) => direction * (new Date(a.date) - new Date(b.date)),
  )) {
    const key = new Date(e.date).toISOString().slice(0, 10);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  return [...groups].map(([day, entries]) => ({
    day,
    entries,
    minutes: entries.reduce((n, e) => n + Number(e.duration || 0), 0),
  }));
}
function utcDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

export function exportPeriod({ period, start, end, reference }) {
  if (!period || period === "all") return {};
  if (period === "range") {
    if (!utcDay(start) || !utcDay(end) || start > end)
      throw new Error(
        "Indiquez une date de début et une date de fin dans l’ordre.",
      );
    return { start, end };
  }
  const first = utcDay(reference);
  if (!first)
    throw new Error("Choisissez une date dans la semaine ou le mois souhaité.");
  const last = new Date(first);
  if (period === "week") {
    first.setUTCDate(first.getUTCDate() - ((first.getUTCDay() + 6) % 7));
    last.setTime(first.getTime());
    last.setUTCDate(last.getUTCDate() + 6);
  } else if (["month", "quarter", "year"].includes(period)) {
    const months = { month: 1, quarter: 3, year: 12 }[period];
    const month = first.getUTCMonth();
    first.setUTCMonth(month - month % months, 1);
    last.setUTCMonth(first.getUTCMonth() + months, 0);
  } else {
    throw new Error("Période d’export inconnue.");
  }
  return {
    start: first.toISOString().slice(0, 10),
    end: last.toISOString().slice(0, 10),
  };
}

function shiftDay(day, offset) {
  const date = utcDay(day);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function adjacentPeriod(period, range, direction) {
  const reference = shiftDay(direction < 0 ? range.start : range.end, direction);
  if (period !== "range") return exportPeriod({ period, reference });
  const span = (utcDay(range.end) - utcDay(range.start)) / 86400000;
  return direction < 0
    ? { start: shiftDay(reference, -span), end: reference }
    : { start: reference, end: shiftDay(reference, span) };
}

export function statisticsPeriod(options, today) {
  const range = exportPeriod({ reference: today, ...options });
  if (!range.start || range.start > today) return { range };
  const previous = adjacentPeriod(options.period, range, -1);
  const elapsed = { ...range, end: range.end < today ? range.end : today };
  const span = Math.min(utcDay(elapsed.end) - utcDay(elapsed.start),
    utcDay(previous.end) - utcDay(previous.start)) / 86400000;
  elapsed.end = shiftDay(elapsed.start, span);
  previous.end = shiftDay(previous.start, span);
  return { range, previous, elapsed };
}

export function activitySeries(entries, range, alignTo) {
  const days = new Map();
  for (const entry of entries) {
    const day = new Date(entry.date).toISOString().slice(0, 10);
    if (day < range.start || day > range.end) continue;
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(entry);
  }
  const dates = [...days.keys()].sort();
  const start = range.start ?? dates[0];
  const end = range.end ?? dates.at(-1);
  if (!start) return [];
  const span = (utcDay(end) - utcDay(start)) / 86400000;
  const interval = Array.isArray(alignTo) ? alignTo[0].interval
    : alignTo ?? (span < 31 ? "day" : span < 126 ? "week" : span < 731 ? "month" : "year");
  const points = [];
  let cumulative = null;
  let index = 0;
  for (let day = start; day <= end;) {
    // Aligner les intervalles par jour écoulé, même si le lundi change de position.
    const match = Array.isArray(alignTo) && alignTo[points.length];
    const boundary = match ? shiftDay(day, (utcDay(match.end) - utcDay(match.start)) / 86400000)
      : interval === "day" ? day : exportPeriod({ period: interval, reference: day }).end;
    const last = boundary < end ? boundary : end;
    const items = [];
    while (index < dates.length && dates[index] <= last) {
      const date = dates[index++];
      for (const entry of days.get(date)) items.push(entry);
    }
    let minutes = null;
    let commits = 0;
    for (const entry of items) {
      if (entrySource(entry) === "commit") commits++;
      if (hasDeclaredDuration(entry)) minutes = (minutes ?? 0) + Number(entry.duration);
    }
    if (minutes !== null) cumulative = (cumulative ?? 0) + minutes;
    points.push({ start: day, end: last, items, minutes, commits, count: items.length, cumulative, interval });
    if (last === end) break;
    day = shiftDay(last, 1);
  }
  return points;
}

export function durationTimeline(days, { start, end } = {}, byWeek = false) {
  if (!days.length) return [];
  start ??= days[0].day;
  end ??= days.at(-1).day;
  const span = (utcDay(end) - utcDay(start)) / 86400000;
  const weekly = byWeek || span > 30;
  const bucket = (day) => {
    if (!weekly) return day;
    const monday = exportPeriod({ period: "week", reference: day }).start;
    return monday < start ? start : monday;
  };
  const totals = new Map();
  // De très longues périodes affichent uniquement leurs semaines actives.
  if (span <= 62) {
    for (let offset = 0; offset <= span; offset++)
      totals.set(bucket(shiftDay(start, offset)), 0);
  }
  for (const { day, minutes } of days) {
    const key = bucket(day);
    totals.set(key, (totals.get(key) ?? 0) + minutes);
  }
  return [...totals].map(([day, minutes]) => ({
    start: day,
    end: weekly
      ? [end, exportPeriod({ period: "week", reference: day }).end].sort()[0]
      : day,
    minutes,
  }));
}

export function exportEntries(entries, options = {}) {
  const { start, end } = exportPeriod(options);
  const min = options.minMinutes || options.minMinutes === 0 ? Number(options.minMinutes) : -Infinity;
  const max = options.maxMinutes || options.maxMinutes === 0 ? Number(options.maxMinutes) : Infinity;
  if (!(min <= max)) throw new Error("Vérifiez les bornes de durée.");
  return entries.filter((entry) => {
    if (start) {
      const day = new Date(entry.date).toISOString().slice(0, 10);
      if (day < start || day > end) return false;
    }
    const status = entryStatus(entry);
    const author = Array.isArray(entry.author) ? entry.author : [entry.author];
    const source = entrySource(entry);
    if (options.branch && entry.branch !== options.branch) return false;
    if (options.prefix && (taskPrefix(entry.name) || "@none") !== options.prefix) return false;
    if (min !== -Infinity || max !== Infinity) {
      if (!hasDeclaredDuration(entry) || entry.duration < min || entry.duration > max) return false;
    }
    if (options.durationOnly && !hasDeclaredDuration(entry)) return false;
    if (options.completeness) {
      const timed = hasDeclaredDuration(entry);
      const filter = options.completeness;
      if (filter === "noDuration" && timed) return false;
      if (filter === "noStatus" && status) return false;
      if (filter === "neither" && (timed || status)) return false;
      if (filter === "incomplete" && timed && status) return false;
      if (filter === "complete" && !(timed && status)) return false;
    }
    return (
      (!options.author || author.includes(options.author)) &&
      (!options.source || source === options.source) &&
      (!options.journalTag ||
        (options.journalTag === "@none"
          ? !entry.journalTagId
          : entry.journalTagId === options.journalTag)) &&
      (!options.status ||
        (options.status === "other"
          ? !["done", "wip"].includes(status)
          : status === String(options.status).replace(/^=/, "")))
    );
  });
}

export function csv(headers, rows, { separator = ",", bom = true } = {}) {
  const escape = (value) => {
    const cell = String(value ?? "");
    return /["\r\n]/.test(cell) || cell.includes(separator)
      ? `"${cell.replaceAll('"', '""')}"`
      : cell;
  };
  return (
    (bom ? "\uFEFF" : "") +
    [headers, ...rows]
      .map((row) => row.map(escape).join(separator))
      .join("\r\n")
  );
}

// Le bureau exporte ses colonnes personnalisées et son texte affiché. La CLI
// conserve son journal Markdown à colonnes fixes et son fuseau configurable.
export function markdown(
  title,
  headers,
  rows,
  links = [],
  { heading = true } = {},
) {
  if (!headers.length) throw new Error("Aucune colonne à exporter");
  const escape = (value) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/[\\`*_[\]{}()#+.!|~]/g, "\\$&")
      .replace(/\r\n?|\n/g, "<br>");
  const safeLink = (value) => {
    if (typeof value !== "string" || !value) return null;
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol)) return null;
      url.username = "";
      url.password = "";
      return url.href.replace(
        /[()|<>\\]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
      );
    } catch {
      return null;
    }
  };
  const line = (cells) => `| ${cells.join(" | ")} |`;
  return [
    ...(heading
      ? [`# ${escape(String(title ?? "").replace(/\r\n?|\n/g, " "))}`, ""]
      : []),
    line(headers.map(escape)),
    line(headers.map(() => "---")),
    ...rows.map((row, index) =>
      line(
        headers.map((_, column) => {
          const value = escape(row[column]);
          const url = safeLink(links[index]?.[column]);
          if (url && value) return `[${value}](${url})`;
          return row.length === 1 && headers.length > 1 && column === 0
            ? `**${value}**`
            : value;
        }),
      ),
    ),
    "",
  ].join("\n");
}

export function journalMatcher(query) {
  const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const needle = fold(query.trim());
  if (!needle) return null;
  return (text) => {
    const normalized = fold(text);
    if (!normalized.includes(needle)) return [];
    // Les accents décomposés changent les positions dans le texte original.
    const offsets = [];
    if (normalized.length !== text.length) {
      for (const { index, 0: cluster } of text.matchAll(/\P{M}\p{M}*/gu)) {
        for (let i = 0; i < fold(cluster).length; i++) offsets.push(index);
      }
      offsets.push(text.length);
    }
    const ranges = [];
    let start = normalized.indexOf(needle);
    while (start !== -1) {
      const end = start + needle.length;
      ranges.push([offsets[start] ?? start, offsets[end] ?? end]);
      start = normalized.indexOf(needle, end);
    }
    return ranges;
  };
}

export function medianMinutes(entries) {
  const values = entries.filter(hasDeclaredDuration).map(e => Number(e.duration)).sort((a, b) => a - b);
  if (!values.length) return null;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

export function authorGroup(entry) {
  return [...new Set([entry.author].flat().filter(Boolean))].sort().join(" + ") || "Sans auteur";
}

export function breakdown(entries, key, labels = []) {
  const groups = new Map(labels.map(label => [label, []]));
  for (const entry of entries) {
    const label = key(entry);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(entry);
  }
  return [...groups].map(([label, items]) => {
    let minutes = null;
    for (const item of items)
      if (hasDeclaredDuration(item)) minutes = (minutes ?? 0) + Number(item.duration);
    return { label, items, minutes, count: items.length };
  });
}
