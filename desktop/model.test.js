import { test } from "node:test";
import assert from "node:assert/strict";
import {
  columnValue,
  groupEntries,
  csv,
  startDateIso,
  taskPrefix,
  withTaskPrefix,
  entryDateParts,
  entryDateIso,
  gitHost,
  journalSummary,
  journalMatcher,
  statisticsPeriod,
  adjacentPeriod, activitySeries, medianMinutes, authorGroup, breakdown,
  durationTimeline,
  minutesLabel,
  markdown,
  exportEntries,
  exportPeriod,
} from "./model.js";

test("Markdown export preserves custom columns, Unicode and total rows", () => {
  assert.equal(
    markdown(
      "Projet éà",
      ["Tâche", "Activité", "Durée"],
      [["Conception", "spec", "1h 30m"], ["Total du projet : 1h 30m"]],
    ),
    "# Projet éà\n\n| Tâche | Activité | Durée |\n| --- | --- | --- |\n| Conception | spec | 1h 30m |\n| **Total du projet : 1h 30m** |  |  |\n",
  );
});
test("Markdown export escapes user markup and keeps safe HTTP links", () => {
  const output = markdown(
    "Projet\n# titre",
    ["Description"],
    [
      ["<script>x</script> & a|b\r\n[texte](javascript:x) *gras* `code`"],
      ["Suite"],
      ["Lien"],
    ],
    [
      [],
      ["javascript:alert(1)"],
      ["https://user:password@example.org/a(b)?x=1|2"],
    ],
  );
  assert.ok(output.startsWith("# Projet \\# titre\n"));
  assert.ok(
    output.includes(
      "&lt;script&gt;x&lt;/script&gt; &amp; a\\|b<br>\\[texte\\]\\(javascript:x\\) \\*gras\\* \\`code\\`",
    ),
  );
  assert.ok(output.includes("| Suite |"));
  assert.ok(output.includes("[Lien](https://example.org/a%28b%29?x=1%7C2)"));
  assert.ok(!output.includes("user:password"));
  assert.ok(!output.includes("](javascript:"));
});
test("Markdown export supports an empty journal and rejects missing columns", () => {
  assert.equal(
    markdown("Vide", ["Tâche"], []),
    "# Vide\n\n| Tâche |\n| --- |\n",
  );
  assert.throws(() => markdown("Vide", [], []), /colonne/);
});

test("commit host icons recognize providers without assuming unknown URLs are GitHub", () => {
  for (const [url, icon] of [
    ["https://github.com/team/repo/commit/123", "github"],
    ["https://gitlab.com/team/repo/-/commit/123", "gitlab"],
    ["https://gitlab.example.org/team/repo", "gitlab"],
    ["https://bitbucket.org/team/repo", "bitbucket"],
    ["https://codeberg.org/team/repo", "codeberg"],
    ["https://gitea.example.org/team/repo", "gitea"],
    ["https://github.com.example.org/team/repo", "git"],
    ["https://git.example.org/team/repo", "git"],
    ["javascript:alert(1)", "git"],
  ])
    assert.equal(gitHost(url).icon, icon);
  assert.equal(
    gitHost("https://git.example.org/team/repo").label,
    "git.example.org",
  );
});

test("statistics use filtered entries, UTC days and historical statuses without estimating durations", () => {
  const summary = journalSummary([
    { date: "2026-11-17T00:30:00+02:00", duration: 30, status: "DONE" },
    { date: "2026-11-17T12:00:00Z", duration: 45, status: "wip" },
    { date: "2026-11-17T13:00:00Z", status: "" },
    { date: "2026-11-17T14:00:00Z", duration: -5, status: "old" },
  ]);
  assert.equal(summary.totalMinutes, 70);
  assert.equal(summary.activeDays, 2);
  assert.equal(summary.entryCount, 4);
  assert.deepEqual(summary.days.slice(-2), [
    { day: "2026-11-16", minutes: 30 },
    { day: "2026-11-17", minutes: 40 },
  ]);
  assert.equal(summary.withDuration, 3);
  assert.deepEqual(
    summary.statuses.map((s) => s.count),
    [1, 1, 2],
  );
  assert.equal(minutesLabel(90), "1h 30min");
  assert.equal(minutesLabel(-5), "−0h 5min");
});

test("statistics handle empty journals and invalid legacy numbers without NaN", () => {
  assert.deepEqual(journalSummary([]).days, []);
  assert.equal(journalSummary([]).totalMinutes, 0);
  const summary = journalSummary([{ date: "invalid", duration: "invalid" }]);
  assert.equal(summary.totalMinutes, 0);
  assert.equal(summary.activeDays, 0);
  assert.equal(summary.entryCount, 1);
});

test("task prefixes can be suggested, replaced and removed without duplicating the scope", () => {
  assert.equal(
    withTaskPrefix("Ajouter un filtre", "feat"),
    "feat: Ajouter un filtre",
  );
  assert.equal(
    withTaskPrefix("feat(ui)!: Corriger", "fix"),
    "fix(ui)!: Corriger",
  );
  assert.equal(withTaskPrefix("chore: Nettoyer", "chore"), "chore: Nettoyer");
  assert.equal(withTaskPrefix("feat(ui): Ajouter", ""), "Ajouter");
  assert.equal(
    withTaskPrefix("feat(ui): Ajouter (détail): suite", ""),
    "Ajouter (détail): suite",
  );
  assert.equal(taskPrefix("docs: Guide"), "docs");
  assert.equal(
    withTaskPrefix("Étudier les exports", "learn"),
    "learn: Étudier les exports",
  );
  assert.equal(taskPrefix("learn(tauri): Comprendre les menus"), "learn");
  assert.equal(
    withTaskPrefix("learn(tauri): Comprendre les menus", "docs"),
    "docs(tauri): Comprendre les menus",
  );
  assert.equal(taskPrefix("Texte libre"), "");
  assert.equal(withTaskPrefix("Texte libre", ""), "Texte libre");
});
test("entry date and time use local calendar fields and retain the original instant on edit", () => {
  const original = "2026-01-02T12:34:56.789Z";
  const parts = entryDateParts(original);
  assert.equal(entryDateIso(parts.day, parts.time, original), original);
  const chosen = new Date(2026, 0, 4, 9, 15);
  const edited = entryDateParts(chosen);
  assert.equal(entryDateIso(edited.day, edited.time), chosen.toISOString());
  assert.equal(edited.day, "2026-01-04");
  assert.equal(edited.time, "09:15");
  assert.throws(() => entryDateIso("", "09:15"), /requises/);
  assert.throws(() => entryDateParts("invalide"), /invalide/);
});

test("project start dates retain UTC date-only semantics", () => {
  assert.equal(startDateIso("2026-01-01"), "2026-01-01T00:00:00.000Z");
  assert.equal(startDateIso(""), null);
});
test("custom regex and capture group retain JavaScript semantics", () => {
  assert.equal(
    columnValue(
      { name: "feat(écran)" },
      { source: "name", regex: "(?<=feat\\()(.*)(?=\\))", group: 1 },
    ),
    "écran",
  );
});
test("UTC grouping, chronological order, totals", () => {
  const groups = groupEntries([
    { date: "2026-11-13T00:30:00+02:00", duration: 30 },
    { date: "2026-11-12T20:00:00Z", duration: 15 },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].day, "2026-11-12");
  assert.equal(groups[0].minutes, 45);
  assert.equal(groups[0].entries[0].duration, 15);
});
test("CSV includes BOM CRLF and escapes data without interpreting HTML", () => {
  assert.equal(
    csv(["Tâche"], [['a,"b"\nc'], ["<script>"]]),
    '\uFEFFTâche\r\n"a,""b""\nc"\r\n<script>',
  );
});

test("export periods use inclusive UTC days, Monday weeks and leap months", () => {
  assert.deepEqual(exportPeriod({ period: "week", reference: "2026-01-01" }), {
    start: "2025-12-29",
    end: "2026-01-04",
  });
  assert.deepEqual(exportPeriod({ period: "month", reference: "2024-02-29" }), {
    start: "2024-02-01",
    end: "2024-02-29",
  });
  assert.throws(() =>
    exportPeriod({ period: "range", start: "2026-01-02", end: "2026-01-01" }),
  );
});

test("export combines date, author, source and status on the original entries", () => {
  const matching = {
    date: "2026-01-02T01:00:00+01:00",
    author: ["Alice", "Béa"],
    source: "manual",
    status: "WIP",
  };
  const entries = [
    matching,
    { ...matching, date: "2026-01-02T00:59:59+01:00" },
    { ...matching, author: "Alice" },
    { ...matching, source: "commit" },
    { ...matching, status: "done" },
  ];
  assert.deepEqual(
    exportEntries(entries, {
      period: "range",
      start: "2026-01-02",
      end: "2026-01-02",
      author: "Béa",
      source: "manual",
      status: "wip",
    }),
    [matching],
  );
  assert.equal(exportEntries(entries).length, entries.length);
});

test("export formats support CSV separator and BOM options and a titleless Markdown table", () => {
  assert.equal(
    csv(["Tâche", "Auteur"], [[";", "a,b"]], { separator: ";", bom: false }),
    'Tâche;Auteur\r\n";";a,b',
  );
  assert.equal(
    markdown("Projet", ["Tâche"], [["Essai"]], [], { heading: false }),
    "| Tâche |\n| --- |\n| Essai |\n",
  );
});

test("statistics distinguish missing durations, group sources and sort WIP entries", () => {
  const first = {
    date: "2026-11-17",
    name: "fix(ui)!: Tâche",
    source: "manual",
    duration: 0,
    status: "WIP",
  };
  const next = {
    date: "2026-11-18",
    name: "feat: Export",
    source: "commit",
    duration: 45,
    status: "wip",
  };
  const summary = journalSummary([
    next,
    first,
    { date: "2026-11-18", source: "issue", duration: 0 },
    { date: "2026-11-18", source: "pr", duration: 0, durationDeclared: true },
  ]);
  assert.equal(summary.withDuration, 3);
  assert.deepEqual(summary.wip, [first, next]);
  assert.deepEqual(
    summary.types.map((item) => item.label),
    ["feat", "fix", "Sans préfixe"],
  );
  assert.deepEqual(summary.sources.at(-1), {
    label: "Commentaires GitHub",
    count: 2,
    minutes: 0,
    withoutDuration: 1,
  });
});

test("statistics compare equivalent elapsed weekdays and clip monthly buckets", () => {
  const { range, elapsed, previous } = statisticsPeriod(
    { period: "week" },
    "2026-01-01",
  );
  assert.deepEqual(range, { start: "2025-12-29", end: "2026-01-04" });
  assert.deepEqual(elapsed, { start: "2025-12-29", end: "2026-01-01" });
  assert.deepEqual(previous, { start: "2025-12-22", end: "2025-12-25" });
  const timeline = durationTimeline(
    [
      { day: "2026-10-01", minutes: 30 },
      { day: "2026-10-31", minutes: 15 },
    ],
    { start: "2026-10-01", end: "2026-10-31" },
    true,
  );
  assert.deepEqual(timeline[0], {
    start: "2026-10-01",
    end: "2026-10-04",
    minutes: 30,
  });
  assert.deepEqual(timeline[1], {
    start: "2026-10-05",
    end: "2026-10-11",
    minutes: 0,
  });
  assert.deepEqual(timeline.at(-1), {
    start: "2026-10-26",
    end: "2026-10-31",
    minutes: 15,
  });
});

test("exports combine tags with the existing filters and support untagged rows", () => {
  const commit = {
    date: "2026-11-20",
    author: "Alice",
    journalTagId: "tag-test",
  };
  const manual = {
    date: "2026-11-20",
    author: "Bob",
    journalTagId: "tag-test",
  };
  const untagged = { date: "2026-11-21", author: "Alice" };
  const entries = [commit, manual, untagged];
  assert.deepEqual(
    exportEntries(entries, { journalTag: "tag-test", author: "Alice" }),
    [commit],
  );
  assert.deepEqual(exportEntries(entries, { journalTag: "@none" }), [untagged]);
  assert.deepEqual(exportEntries(entries), entries);
});

test("journal search matches literal text and preserves original offsets", () => {
  assert.equal(journalMatcher("  "), null);
  assert.deepEqual(journalMatcher(" TACHE ")("Tâche ta\u0302che"), [[0, 5], [6, 12]]);
  assert.deepEqual(journalMatcher("[.*]")("📝 [.*]"), [[3, 7]]);
  assert.deepEqual(journalMatcher("absent")("Titre"), []);
});

test("journal view sorts across days without changing the chronological export", () => {
  const a = { date: "2026-11-01", name: "Tâche 10", duration: "120", status: "Done" };
  const b = { date: "2026-11-02", name: "Tâche 2", duration: 30, status: "WIP" };
  const c = { date: "2026-11-02T12:00Z", source: "issue", duration: 0 };
  const entries = [a, b, c];
  assert.deepEqual(groupEntries(entries, "-date").map(g => g.entries), [[c, b], [a]]);
  assert.deepEqual(groupEntries(entries, "duration")[0].entries, [b, a, c]);
  assert.deepEqual(groupEntries(entries, "-duration")[0].entries, [a, b, c]);
  assert.deepEqual(groupEntries([a, b], "name")[0].entries, [b, a]);
  assert.deepEqual(groupEntries([a, b], "-status")[0].entries, [b, a]);
  assert.deepEqual(groupEntries(exportEntries(entries, { status: "wip" }), "name")[0].entries, [b]);
  assert.deepEqual(entries, [a, b, c]);
  assert.deepEqual(groupEntries(entries).map(g => g.entries), [[a], [b, c]]);
});

test("completeness filters distinguish absent values from explicit zero", () => {
  const entries = [
    { duration: 0, status: "Done" },
    { duration: 25, status: " " },
    { duration: null, status: "WIP" },
    { source: "issue", duration: 0 },
  ].map((entry, id) => ({ date: "2026-01-01", id, ...entry }));
  const ids = (completeness, status) =>
    exportEntries(entries, { completeness, status }).map(e => e.id);
  assert.deepEqual(ids("noDuration"), [2, 3]);
  assert.deepEqual(ids("noStatus"), [1, 3]);
  assert.deepEqual(ids("neither"), [3]);
  assert.deepEqual(ids("incomplete"), [1, 2, 3]);
  assert.deepEqual(ids("complete"), [0]);
  assert.deepEqual(ids("incomplete", "wip"), [2]);
});

test("Git coverage excludes manual entries and distinguishes zero from missing", () => {
  const entries = [
    { source: "commit", duration: 0, status: "Done" },
    { source: "commit", duration: null, status: "" },
    { source: "manual", duration: 15 },
    { source: "issue", duration: 0 },
  ].map(entry => ({ ...entry, date: "2026-01-01" }));
  const summary = journalSummary(entries);
  assert.equal(summary.commits, 2);
  assert.equal(summary.commitsWithDuration, 1);
  assert.equal(summary.commitsWithoutStatus, 1);
  assert.equal(summary.totalMinutes, 15);
  assert.deepEqual(exportEntries(entries, { durationOnly: true }), [entries[0], entries[2]]);
});

test("statistics navigate across UTC years and compare equal lengths", () => {
  const quarter = statisticsPeriod({ period: "quarter" }, "2024-03-31");
  assert.deepEqual(quarter.range, { start: "2024-01-01", end: "2024-03-31" });
  assert.deepEqual(quarter.previous, { start: "2023-10-01", end: "2023-12-30" });
  const march = statisticsPeriod({ period: "month", reference: "2024-03-31" }, "2025-01-01");
  assert.equal(march.elapsed.end, "2024-03-29");
  assert.equal(march.previous.end, "2024-02-29");
  assert.equal(adjacentPeriod("month", march.range, 1).start, "2024-04-01");
  const custom = statisticsPeriod({ period: "range", start: "2025-01-01", end: "2025-01-08" }, "2025-01-03");
  assert.deepEqual(custom.previous, { start: "2024-12-24", end: "2024-12-26" });
  assert.equal(statisticsPeriod({ period: "year" }, "2024-12-31").elapsed.end, "2024-12-30");
  assert.deepEqual(statisticsPeriod({ period: "all" }, "2024-01-01"), { range: {} });
});

test("activity distinguishes zero, missing duration and inactivity, including leap day", () => {
  const entries = [
    { date: "2024-02-27", source: "commit", duration: 0, status: "custom" },
    { date: "2024-02-28", source: "commit", duration: null },
    { date: "2024-03-01", source: "manual", duration: 9 },
  ];
  const points = activitySeries(entries, {});
  assert.deepEqual(points.map(p => [p.count, p.commits, p.minutes, p.cumulative]),
    [[1,1,0,0], [1,1,null,0], [0,0,null,0], [1,0,9,9]]);
  const year = exportPeriod({ period: "year", reference: "2024-01-01" });
  assert.equal(activitySeries(entries, year, "day").length, 366);
  assert.equal(activitySeries(entries, year).length, 12);
  assert.equal(activitySeries(entries, { start: "2020-01-01", end: "2024-12-31" }).length, 5);
  assert.equal(medianMinutes(entries), 4.5);
  assert.equal(medianMinutes([]), null);
  assert.equal(journalSummary(entries).timedDays, 2);
  assert.equal(journalSummary(entries).completeCommits, 1);
});

test("statistics combine author, reference, type and inclusive duration filters", () => {
  const base = { date: "2024-01-01", branch: "main", author: ["B", "A"], name: "fix(ui): bug" };
  const entries = [{ ...base, duration: 0 }, { ...base, author: ["A", "B"] },
    { ...base, duration: 30, branch: "dev" }, { ...base, name: "other", duration: 1 }];
  assert.deepEqual(exportEntries(entries, { author: "B", prefix: "fix", branch: "main", minMinutes: "0", maxMinutes: "0" }), [entries[0]]);
  assert.deepEqual(exportEntries(entries, { prefix: "@none" }), [entries[3]]);
  assert.throws(() => exportEntries(entries, { minMinutes: 2, maxMinutes: 1 }));
  const groups = breakdown(entries, authorGroup);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].minutes, 31);
  assert.equal(groups[0].count, 4);
});

test("comparison buckets align by elapsed day across different calendar weeks", () => {
  const { range, previous } = statisticsPeriod({ period: "quarter" }, "2026-03-31");
  const points = activitySeries([], range);
  const prior = activitySeries([], previous, points);
  assert.equal(prior.length, points.length);
  assert.deepEqual(prior.map(p => Date.parse(p.end) - Date.parse(p.start)),
    points.map(p => Date.parse(p.end) - Date.parse(p.start)));
  assert.equal(prior[0].cumulative, null);
  assert.equal(prior.at(-1).end, previous.end);
});
