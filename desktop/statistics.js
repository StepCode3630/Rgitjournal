import {
  activitySeries, adjacentPeriod, authorGroup, breakdown, entrySource, entryStatus,
  exportEntries, exportPeriod, journalSummary, medianMinutes, minutesLabel,
  statisticsPeriod, taskPrefix, hasDeclaredDuration,
} from "./model.js";
import { node, barChart, timelineLabel } from "./ui.js";

const percent = new Intl.NumberFormat("fr-CH", { style: "percent", maximumFractionDigits: 1 });
const dateLabel = p => timelineLabel(p.start, p.end);
const weekdays = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const metrics = { minutes: "Durée", count: "Entrées", commits: "Commits Git", cumulative: "Cumul des durées" };
const colors = ["var(--ocean-mist)", "var(--golden-glow)", "var(--dusty-mauve)", "var(--accent)", "var(--control-line)"];
const isCommit = e => entrySource(e) === "commit";
const format = (value, metric) => value == null ? "—"
  : ["minutes", "cumulative"].includes(metric) ? minutesLabel(value) : String(value);
const caption = text => node("p", text, { class: "chart-caption" });

function button(text, action, attrs) {
  const b = node("button", text, { type: "button", ...attrs });
  b.onclick = action;
  return b;
}

function select(label, choices, value) {
  const el = node("select", undefined, { "aria-label": label });
  for (const [key, text] of Object.entries(choices)) el.append(node("option", text, { value: key }));
  el.value = value;
  return el;
}

function panel(title) {
  const section = node("section", undefined, { class: "stat-chart" });
  section.append(node("h3", title));
  return section;
}

function svg(tag, attrs) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  return element;
}

function indicators(summary) {
  const { withDuration, totalMinutes, timedDays, activeDays, entryCount, commits, completeCommits } = summary;
  return [
    ["Durée déclarée", withDuration ? totalMinutes : null, "minutes"],
    ["Moyenne par jour renseigné", timedDays ? totalMinutes / timedDays : null, "minutes"],
    ["Jours actifs", activeDays],
    ["Entrées", entryCount],
    ["Commits Git", commits],
    ["Commits complets", commits ? completeCommits / commits : null, "ratio"],
  ];
}

function cards(summary, current, previous, report) {
  const grid = node("div", undefined, { class: "stat-cards" });
  const before = previous && indicators(previous);
  const now = current && indicators(current);
  indicators(summary).forEach(([label, value, unit], i) => {
    const display = n => unit === "ratio" && n != null ? percent.format(n) : format(n, unit);
    const card = node("div", undefined, { class: "stat-card" });
    card.append(node("span", label), node("strong", display(value)));
    const row = [label, display(value)];
    if (before) {
      const a = now[i][1], b = before[i][1];
      const delta = a - b;
      const diff = a == null || b == null ? "—" : (delta > 0 ? "+" : "") +
        (unit === "ratio" ? (delta * 100).toLocaleString("fr", { maximumFractionDigits: 1 }) + " pts" : display(delta));
      card.append(node("small", `${display(a)} vs ${display(b)} · ${diff}`));
      row.push(display(a), display(b), diff);
    }
    report.rows.push(row);
    grid.append(card);
  });
  return grid;
}

function pointItems(point, metric) {
  return metric === "commits" ? point.items.filter(isCommit) : point.items;
}

function pointHint(point, metric) {
  const missing = point.items.filter(e => !hasDeclaredDuration(e)).length;
  return [dateLabel(point), metrics[metric] + " · " + format(point[metric], metric),
    point.count ? point.count + " entrée(s)" : "Aucune entrée",
    missing ? missing + " sans durée" : ""].filter(Boolean).join(" · ");
}

function timeline(points, prior, metric, today, inspect) {
  const section = panel(metric === "minutes" ? "Évolution de la durée" : "Évolution · " + metrics[metric]);
  const plot = node("div", undefined, { class: "activity-plot" });
  const values = points.filter(p => p.count && p[metric] != null).map(p => p[metric]);
  const all = [...points, ...prior].map(p => p[metric] ?? 0);
  const high = Math.max(0, ...all), low = Math.min(0, ...all);
  const scale = v => 100 * (v - low) / (high - low || 1);
  const average = values.reduce((sum, n) => sum + n, 0) / values.length;
  const unit = { day: "jour", week: "semaine", month: "mois", year: "année" }[points[0].interval];
  const legend = ["Par " + unit + " UTC", "Orange · sélection", prior.length && "Mauve · période précédente",
    metric === "minutes" && "Hachures · durée absente", "Trait · zéro", metric !== "cumulative" && "Vide · aucune entrée"];
  if (values.length && metric !== "cumulative") {
    const line = node("span", undefined, { class: "average-line" });
    line.style.bottom = scale(average) + "%";
    plot.append(line);
    legend.push("Pointillés · moyenne des valeurs renseignées " + format(Math.round(average * 100) / 100, metric));
  }
  const hint = caption("Survolez une colonne ou placez-y le focus pour lire les valeurs.");
  hint.setAttribute("role", "status");
  points.forEach((p, i) => {
    const old = prior[i];
    const text = pointHint(p, metric) + (old ? " / " + pointHint(old, metric) : "");
    const col = button("", () => inspect(dateLabel(p), pointItems(p, metric)), {
      class: "activity-column", title: text, "aria-label": text,
    });
    col.onfocus = col.onmouseenter = () => { hint.textContent = text; };
    if (p.start <= today && today <= p.end) {
      col.setAttribute("aria-current", "date");
      col.title += " · Aujourd’hui";
    }
    for (const item of [old, p]) {
      if (!item) continue;
      const v = item[metric];
      const bar = node("i", undefined, { class: item === p ? "present" : "prior" });
      bar.style.bottom = scale(Math.min(0, v)) + "%";
      bar.style.height = Math.abs(scale(v) - scale(0)) + "%";
      if (!v && (item.count || metric === "cumulative")) bar.classList.add(v == null ? "unknown" : "zero");
      col.append(bar);
    }
    const [year, month, day] = p.start.split("-");
    const tick = node("span", p.interval === "year" ? year
      : p.interval === "month" ? month + "." + year.slice(2) : day + "." + month);
    if (i % Math.ceil(points.length / 10) === 0) col.append(tick);
    plot.append(col);
  });
  const scroll = node("div", undefined, { class: "plot-scroll" });
  scroll.append(plot);
  section.append(caption(legend.filter(Boolean).join("   •   ")), scroll, hint);
  return section;
}

function distribution(groups, inspect) {
  const section = panel("Répartition des statuts");
  const ring = svg("svg", { viewBox: "0 0 120 120", "aria-hidden": true });
  const legend = node("div", undefined, { class: "status-legend" });
  const total = groups.reduce((sum, g) => sum + g.count, 0);
  let offset = 0;
  for (const [i, group] of groups.entries()) {
    const share = group.count / total;
    const color = colors[i % colors.length];
    const open = () => inspect(group.label, group.items);
    const arc = svg("circle", { cx: 60, cy: 60, r: 48, fill: "none", stroke: color,
      "stroke-width": 15, pathLength: 100, "stroke-dasharray": share * 100 + " 100",
      "stroke-dashoffset": -offset, transform: "rotate(-90 60 60)" });
    offset += share * 100;
    arc.onclick = open;
    ring.append(arc);
    const item = button(`${group.label} · ${group.count} · ${percent.format(share)}`, open);
    item.style.borderInlineStart = "0.55rem solid " + color;
    legend.append(item);
  }
  for (const [y, size, text] of [[60, 16, percent.format(groups[0].count / total)], [76, 10, "Done"]]) {
    const label = svg("text", { x: 60, y, "font-size": size, "text-anchor": "middle", fill: "currentColor" });
    label.textContent = text;
    ring.append(label);
  }
  const wrap = node("div", undefined, { class: "stat-ring" });
  wrap.append(ring, legend);
  section.append(wrap);
  return section;
}

function sourcesTable(groups, inspect) {
  const section = panel("Répartition par source");
  const strip = node("div", undefined, { class: "source-strip", "aria-hidden": true });
  const table = node("table");
  const header = table.createTHead().insertRow();
  for (const text of ["Source", "Entrées", "Durée", "Sans durée"]) header.append(node("th", text, { scope: "col" }));
  const body = table.createTBody();
  groups.forEach((g, i) => {
    const segment = node("span");
    segment.style.flex = g.count;
    segment.style.background = colors[i];
    strip.append(segment);
    const row = body.insertRow();
    const link = button(g.label, () => inspect(g.label, g.items));
    link.style.borderInlineStart = "0.5rem solid " + colors[i];
    row.insertCell().append(link);
    row.insertCell().textContent = g.count;
    row.insertCell().textContent = format(g.minutes, "minutes");
    row.insertCell().textContent = g.items.filter(e => !hasDeclaredDuration(e)).length;
  });
  section.append(strip, table);
  return section;
}

function calendar(entries, year, range, metric, inspect, changeYear) {
  const section = panel("Activité annuelle · " + year);
  const dates = exportPeriod({ period: "year", reference: year + "-01-01" });
  const days = activitySeries(entries, dates, "day");
  const max = Math.max(1, ...days.map(p => Math.abs(p[metric])));
  const grid = node("div", undefined, { class: "heat-grid" });
  const offset = (new Date(dates.start).getUTCDay() + 6) % 7;
  const hint = caption("Utilisez les flèches du clavier pour parcourir les jours.");
  hint.setAttribute("role", "status");
  days.forEach((p, i) => {
    const text = pointHint(p, metric);
    const cell = button("", () => inspect(dateLabel(p), pointItems(p, metric)), { title: text, "aria-label": text, tabindex: i ? -1 : 0 });
    const row = (i + offset) % 7;
    const col = Math.floor((i + offset) / 7);
    cell.style.gridArea = (row + 2) + " / " + (col + 2);
    if (p.start.endsWith("-01")) {
      const month = node("small", new Date(p.start).toLocaleDateString("fr", { month: "short", timeZone: "UTC" }));
      month.style.gridArea = "1 / " + (col + 2) + " / auto / span 3";
      grid.append(month);
    }
    if (p.count) {
      const value = p[metric];
      if (value == null) cell.className = "unknown";
      else if (!value) cell.className = "zero";
      else cell.style.background = `color-mix(in srgb, ${value < 0 ? "var(--error)" : "var(--ocean-mist)"} ${25 + 75 * Math.abs(value) / max}%, var(--surface))`;
    }
    if (range.start && p.start >= range.start && p.start <= range.end) cell.classList.add("selected-day");
    cell.onfocus = cell.onmouseenter = () => { hint.textContent = text; };
    cell.onkeydown = event => {
      const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = grid.querySelectorAll("button")[i + step];
      if (next) {
        cell.tabIndex = -1;
        next.tabIndex = 0;
        next.focus();
      }
    };
    grid.append(cell);
  });
  weekdays.forEach((label, i) => {
    const day = node("small", label.slice(0, 3));
    day.style.gridArea = (i + 2) + " / 1";
    grid.append(day);
  });
  const scroll = node("div", undefined, { class: "plot-scroll" });
  scroll.append(grid);
  section.append(button("Année précédente", () => changeYear(-1)), button("Année suivante", () => changeYear(1)),
    caption(metrics[metric] + " · année entière UTC, mêmes filtres hors dates · contour pour la sélection · foncé pour les valeurs élevées" +
      (metric === "minutes" ? " · hachures sans durée · mauve à zéro" : "")), scroll, hint);
  return section;
}

function collectionDetails(stats) {
  const details = node("details", undefined, { class: "collection-details" });
  const list = node("dl");
  for (const [key, label] of [
    ["fromUser", "Commits correspondant aux filtres"],
    ["withMetadata", "Commits avec durée"],
    ["withoutDuration", "Commits écartés faute de durée"],
    ["afterExclusions", "Commits après exclusions"],
    ["manualEntries", "Entrées manuelles"],
    ["issueComments", "Commentaires GitHub"],
    ["total", "Total des entrées"],
  ]) list.append(node("dt", label), node("dd", String(stats[key] ?? 0)));
  details.append(node("summary", "Détail de la collecte du projet"), list,
    node("p", "Auteurs Git trouvés · " + (stats.gitUsers ?? []).join(", ")));
  return details;
}

export function showStatistics({ entries, stats, view, tags, title, filters, exportPdf, openEntry, apply }) {
  const today = new Date().toISOString().slice(0, 10);
  const page = node("dialog", undefined, { id: "statistics", "aria-label": "Statistiques" });
  const header = node("header");
  const close = () => page.close();
  page.onclose = () => page.remove();
  const pdf = button("Exporter les statistiques en PDF…");
  const message = node("span", "", { role: "status" });
  header.append(button("← Retour au journal", close), node("h2", "Statistiques · " + title), pdf);
  const controls = node("div", undefined, { class: "stats-period" });
  const period = select("Période des statistiques", {
    week: "Semaine", month: "Mois", range: "Période personnalisée", all: "Tout le journal",
    quarter: "Trimestre", year: "Année",
  }, view.label ? view.period || "all" : "week");
  let reference = view.reference || today;
  const start = node("input", undefined, { type: "date", "aria-label": "Du (UTC)", value: view.start || today });
  const end = node("input", undefined, { type: "date", "aria-label": "Au (UTC)", value: view.end || today });
  const dates = node("strong", "", { role: "status" });
  const metric = select("Mesure de l’évolution", metrics, "minutes");
  const unit = select("Mesure des répartitions", { minutes: "Durées", count: "Entrées" }, "minutes");
  const heatMetric = select("Mesure annuelle", { minutes: "Durées", count: "Entrées", commits: "Commits Git" }, "minutes");
  const options = () => ({ period: period.value, reference, start: start.value, end: end.value });
  function move(step) {
    const range = adjacentPeriod(period.value, exportPeriod(options()), step);
    reference = start.value = range.start;
    end.value = range.end;
    update();
  }
  const prev = button("←", () => move(-1), { "aria-label": "Période précédente" });
  const next = button("→", () => move(1), { "aria-label": "Période suivante" });
  const resetDate = button("Aujourd’hui", () => {
    reference = start.value = end.value = today;
    if (period.value === "all") period.value = "week";
    update();
  });
  controls.append(period, start, end, prev, resetDate, next, dates);
  const filterBox = node("details");
  const filterLabel = node("summary");
  const form = node("form", undefined, { class: "stats-filters" });
  form.onsubmit = e => e.preventDefault();
  form.append(...filters, button("Réinitialiser les filtres", () => {
    for (const el of form.querySelectorAll("input, select")) el.value = "";
    update();
  }));
  filterBox.append(filterLabel, form);
  const content = node("div");
  const body = node("div", undefined, { class: "stats-body" });
  body.append(message, controls, filterBox, content, collectionDetails(stats));
  page.append(header, body);
  document.body.append(page);

  function links(items, wip = false) {
    const list = node("ul", undefined, { class: "stat-entry-list" });
    let index = 0;
    const more = button("Afficher la suite", append);
    function append() {
      for (const entry of items.slice(index, index + 50)) {
        const day = new Date(entry.date).toISOString().slice(0, 10);
        const age = (Date.parse(today) - Date.parse(day)) / 86400000;
        const li = node("li");
        li.append(button(`${timelineLabel(day, day)}${wip && age >= 0 ? " · " + age + " j" : ""} · ${entry.name || "Entrée sans titre"}`, () => {
          close();
          openEntry(entry);
        }));
        list.append(li);
      }
      index += 50;
      more.hidden = index >= items.length;
    }
    append();
    const wrapper = node("div");
    wrapper.append(list, more);
    return wrapper;
  }

  function update() {
    const mode = period.value;
    start.hidden = end.hidden = mode !== "range";
    prev.disabled = next.disabled = true;
    pdf.disabled = true;
    content.replaceChildren();
    message.textContent = "";
    const filters = Object.fromEntries(new FormData(form));
    const active = [...form.querySelectorAll("input, select")].filter(el => el.value)
      .map(el => el.parentElement.firstChild.textContent + " · " + (el.selectedOptions?.[0].textContent ?? el.value));
    filterLabel.textContent = active.length ? "Filtres · " + active.join(" / ") : "Filtres · aucun";
    let selection, filtered;
    try {
      selection = statisticsPeriod(options(), today);
      filtered = exportEntries(entries, filters);
    } catch (error) {
      dates.textContent = error.message;
      return;
    }
    const { range, previous, elapsed } = selection;
    prev.disabled = next.disabled = mode === "all";
    dates.textContent = (range.start ? dateLabel(range) : "Tout le journal") + " · UTC";
    const within = r => r.start ? exportEntries(filtered, { period: "range", ...r }) : filtered;
    const selected = within(range);
    const summary = journalSummary(selected);
    const earlier = previous && within(previous);
    const report = {
      statisticsOnly: true, headers: ["Indicateur", "Sélection"], rows: [], charts: [], period: dates.textContent,
      missing: selected.length - summary.withDuration, orientation: "portrait", repeatHeaders: true,
    };
    if (previous) report.headers.push(dateLabel(elapsed), dateLabel(previous), "Écart");
    const current = previous && (elapsed.end === range.end ? summary : journalSummary(within(elapsed)));
    content.append(cards(summary, current, previous && journalSummary(earlier), report));
    const median = format(medianMinutes(selected), "minutes");
    content.append(caption(`Médiane par entrée · ${median}   /   ${summary.withDuration} sur ${selected.length} avec durée · — valeur indisponible`));
    if (previous) content.append(caption(`Mêmes jours écoulés · ${dateLabel(elapsed)} et ${dateLabel(previous)}`));
    const addRow = (label, text) => report.rows.push([label, text, ...report.headers.slice(2).map(() => "")]);
    addRow("Médiane par entrée", median);
    for (const item of active) addRow("Filtre", item);
    const detail = node("section", undefined, { class: "stat-chart" });
    detail.hidden = true;
    function inspect(name, items) {
      const heading = node("h3", "Entrées · " + name, { tabindex: -1 });
      const origin = document.activeElement;
      detail.replaceChildren(heading, button("Masquer les entrées", () => {
        detail.hidden = true;
        origin.focus();
      }), items.length ? links(items) : caption("Aucune entrée."));
      detail.hidden = false;
      heading.focus();
    }
    const annual = node("div");
    const anchor = range.end < today ? range.end : range.start > today ? range.start : today;
    let year = Number(anchor.slice(0, 4));
    function drawYear(step = 0) {
      year = Math.max(1, Math.min(9999, year + step));
      annual.replaceChildren(calendar(filtered, String(year).padStart(4, "0"), range, heatMetric.value, inspect, drawYear));
      if (step) annual.querySelectorAll("button")[step < 0 ? 0 : 1].focus();
    }
    heatMetric.onchange = () => { detail.hidden = true; drawYear(); };
    drawYear();
    const heatLabel = node("label", "Carte annuelle");
    heatLabel.append(heatMetric);
    if (!selected.length) {
      content.append(caption("Aucune entrée sur cette période."), detail, heatLabel, annual);
      return;
    }
    const points = activitySeries(selected, range);
    const prior = previous ? activitySeries(earlier, previous, points) : [];
    const chart = node("div");
    function drawTimeline() {
      detail.hidden = true;
      chart.replaceChildren(timeline(points, prior, metric.value, today, inspect));
    }
    metric.onchange = drawTimeline;
    drawTimeline();
    const axis = node("label", "Évolution");
    axis.append(metric);
    content.append(axis, chart, detail);

    const commits = selected.filter(isCommit);
    const actions = panel("À traiter");
    const coverage = panel("Complétude des commits");
    const { completeCommits, commitsWithDuration, commitsWithoutStatus } = summary;
    if (commits.length) {
      for (const [label, n] of [["Couverture des durées", commitsWithDuration],
        ["Avec statut", commits.length - commitsWithoutStatus], ["Avec les deux", completeCommits]]) {
        const text = `${n} / ${commits.length} · ${percent.format(n / commits.length)}`;
        coverage.append(node("p", label + " · " + text), node("progress", undefined,
          { value: n, max: commits.length, "aria-label": label }));
        addRow(label, text);
      }
    } else coverage.append(caption("Aucun commit Git dans la sélection."));
    const scope = { ...filters, period: range.start ? "range" : "all", ...range };
    for (const [label, extra] of [
      ["WIP", { status: "wip" }], ["Sans durée", { completeness: "noDuration" }],
      ["Sans statut", { completeness: "noStatus" }], ["Sans les deux", { completeness: "neither" }],
      ...(tags.enabled ? [["Sans tag", { journalTag: "@none" }]] : []),
    ]) {
      const matches = exportEntries(selected, extra);
      if (!matches.length) continue;
      const target = { ...scope, ...extra };
      if (extra.completeness && filters.completeness &&
          (filters.completeness === "neither" ||
           (filters.completeness === "noDuration" && extra.completeness === "noStatus") ||
           (filters.completeness === "noStatus" && extra.completeness === "noDuration")))
        target.completeness = "neither";
      actions.append(button(label + " · " + matches.length + " →", () => {
        close();
        apply(target, [dates.textContent, ...active, label].join(" · "));
      }));
      addRow(label, String(matches.length));
    }
    if (!actions.querySelector("button")) actions.append(caption("Aucune entrée à traiter."));
    else actions.append(caption("Ouvrir le journal avec ces filtres."));
    const quality = node("div", undefined, { class: "stat-charts" });
    quality.append(coverage, actions);
    content.append(quality);
    const statuses = breakdown(selected, e => {
      const status = entryStatus(e);
      return status === "done" ? "Done" : status === "wip" ? "WIP" : status || "Non renseigné";
    }, ["Done", "WIP", "Non renseigné"]);
    const sources = breakdown(selected, e => {
      switch (entrySource(e)) {
        case "commit": return "Commits Git";
        case "manual": return "Entrées manuelles";
        case "github": return "Commentaires GitHub";
        default: return "Autres sources";
      }
    });
    const split = node("div", undefined, { class: "stat-charts" });
    split.append(distribution(statuses, inspect), sourcesTable(sources, inspect));
    const by = node("label", "Répartitions");
    by.append(unit);
    const bars = node("div", undefined, { class: "stat-charts" });
    content.append(split, by, bars, heatLabel, annual);
    const groups = [
      ["type de tâche", breakdown(selected, e => taskPrefix(e.name) || "Sans préfixe")],
      ["auteur", breakdown(selected, authorGroup)],
      ["jour de la semaine", breakdown(selected, e => weekdays[(new Date(e.date).getUTCDay() + 6) % 7], weekdays), "Calendrier UTC"],
    ];
    if (tags.enabled) {
      const names = new Map(tags.definitions.map(t => [t.id, t.name]));
      groups.splice(1, 0, ["tag", breakdown(selected, e => names.get(e.journalTagId) || "Sans tag")]);
    }
    if (commits.length) {
      const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0") + " h");
      groups.push(["branche", breakdown(commits, e => e.branch || "Sans référence"),
        "Référence indiquée par Git, sans exclusivité."],
        ["heure des commits", breakdown(commits, e => hours[new Date(e.date).getUTCHours()], hours), "Date d’auteur UTC, hors heure de push."]);
    }
    function drawBars() {
      bars.replaceChildren();
      for (const [title, data, note] of groups) {
        const key = unit.value;
        const total = data.reduce((sum, g) => sum + g[key], 0);
        const shares = total > 0 && data.every(g => g[key] >= 0);
        if (!["jour de la semaine", "heure des commits"].includes(title))
          data.sort((a, b) => (b[key] ?? -Infinity) - (a[key] ?? -Infinity));
        bars.append(barChart((key === "minutes" ? "Temps" : "Entrées") + " par " + title,
          note || "Sélectionnez une barre pour voir les entrées.",
          data.map(g => ({
            label: g.label, value: g[key], activate: () => inspect(g.label, g.items),
            share: shares && g[key] != null ? percent.format(g[key] / total) : "",
          })), value => format(value, key)));
      }
    }
    unit.onchange = drawBars;
    drawBars();
    const pending = panel(`WIP à revoir (${summary.wip.length})`);
    pending.append(summary.wip.length ? links(summary.wip, true) : caption("Aucune entrée WIP sur cette période."));
    content.append(pending);
    pdf.disabled = false;
    pdf.onclick = async () => {
      pdf.disabled = true;
      try {
        const series = (data, key) => data.map(g => [g.label ?? dateLabel(g), format(g[key], key), g[key]]);
        report.charts = [
          ["Évolution · " + metrics[metric.value], series(points, metric.value)],
          ["Statuts", series(statuses, "count")],
          ["Sources", series(sources, "count")],
          ...groups.map(([name, data]) => [metrics[unit.value] + " par " + name, series(data, unit.value)]),
        ];
        const path = await exportPdf(report);
        message.textContent = path ? "PDF exporté · " + path : "";
      } catch (error) {
        message.textContent = String(error);
      } finally {
        pdf.disabled = false;
      }
    };
  }
  controls.onchange = update;
  form.oninput = update;
  try {
    update();
    page.showModal();
  } catch (error) {
    page.remove();
    throw error;
  }
}
