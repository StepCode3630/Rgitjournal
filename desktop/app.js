import {
  groupEntries,
  formatCell,
  csv,
  markdown,
  exportEntries,
  exportPeriod,
  startDateIso,
  taskPrefixes,
  taskPrefix,
  withTaskPrefix,
  entryDateParts,
  entryDateIso,
  gitHost,
  journalSummary,
  journalMatcher,
  hasDeclaredDuration,
  statisticsPeriod,
  durationTimeline,
  minutesLabel,
} from "./model.js";
import { condenseDescription } from "./description-filter.js";
const invoke = (...args) => window.__TAURI__.core.invoke(...args);
const $ = (id) => document.getElementById(id);
let view = {};
let project = null,
  entries = [],
  repositoryHead = null,
  stats = {},
  busy = false;
const journalRows = new Map();
const node = (tag, text, attributes = {}) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  return el;
};
function status(message, error = false) {
  $("status").textContent = message;
  $("status").title = message;
  $("status").classList.toggle("error", error);
}
async function run(fn) {
  if (busy) return;
  busy = true;
  try {
    await fn();
  } catch (e) {
    status(String(e), true);
  } finally {
    busy = false;
  }
}
function dialog(
  title,
  fields,
  submit,
  { label = "Enregistrer", focusTitle = false, wide = false, context } = {},
) {
  const modal = $("modal");
  const heading = $("dialog-title");
  modal.classList.toggle("stats-dialog", wide);
  heading.textContent = title;
  heading.toggleAttribute("autofocus", focusTitle);
  $("fields").oninput = null;
  $("fields").replaceChildren(...fields);
  $("fields").scrollTop = 0;
  $("dialog-context").replaceChildren(...(context ? [context] : []));
  $("dialog-context").hidden = !context;
  $("form-error").textContent = "";
  const cancel = $("cancel");
  cancel.textContent = submit ? "Annuler" : "Fermer";
  $("submit").textContent = label;
  $("submit").hidden = !submit;
  $("submit").disabled = false;
  $("submit").formNoValidate = false;
  $("form").onsubmit = async (event) => {
    event.preventDefault();
    if (!submit || $("submit").disabled) return;
    $("submit").disabled = true;
    cancel.disabled = true;
    $("form-error").textContent = "";
    try {
      if ((await submit(new FormData($("form")))) !== false) modal.close();
    } catch (e) {
      $("form-error").textContent = String(e);
    } finally {
      $("submit").disabled = false;
      cancel.disabled = false;
    }
  };
  modal.oncancel = (event) => {
    if (cancel.disabled) event.preventDefault();
  };
  modal.showModal();
  if (focusTitle) heading.focus({ preventScroll: true });
}
function field(label, name, value = "", type = "text", options) {
  const wrapper = node("label", label);
  let input;
  if (options) {
    input = node("select");
    for (const v of ["", ...options]) {
      const o = node("option", String(v), { value: String(v) });
      input.append(o);
    }
  } else {
    input = node(type === "textarea" ? "textarea" : "input");
    if (type !== "textarea") input.type = type;
  }
  input.name = name;
  input.value = value;
  wrapper.append(input);
  return wrapper;
}
const tagSettings = () =>
  project?.journalTags ?? {
    enabled: false,
    definitions: [],
    assignments: {},
  };

function tagsHelp() {
  const details = node("details", undefined, { class: "tag-help" });
  details.append(
    node("summary", "Comment utiliser les tags ?"),
    node(
      "p",
      "Les tags classent les entrées d’un même journal. Dans Structure Export, filtrez par tag pour créer un rapport ciblé.",
    ),
    node(
      "p",
      "Dans un message Git, écrivez [[Tests]] ou utilisez un alias configuré, par exemple [45][DONE] [[t]]. Le nom et les alias sont reconnus quelle que soit la casse.",
    ),
    node(
      "p",
      "Les tags inconnus sont ignorés. Deux tags connus différents laissent l’entrée sans tag. Une sélection dans RGitJournal prend le dessus sur le message.",
    ),
  );
  return details;
}

const historyOptions = {
  includeUntimedCommits: "Inclure les commits sans durée, avec ou sans statut",
  includeAllAuthors: "Inclure les commits de tous les auteurs",
  includeBots: "Inclure les robots Git (auteurs [bot])",
};

function historyFields(saved = {}) {
  const group = node("fieldset", undefined, { class: "export-section" });
  group.append(node("legend", "Historique Git"));
  for (const [name, label] of Object.entries(historyOptions))
    group.append(optionCheckbox(name, label, saved[name] === true));
  return group;
}

function optionCheckbox(name, label, checked) {
  const wrapper = node("label", undefined, { class: "export-checkbox" });
  const input = node("input", undefined, {
    type: "checkbox",
    name,
  });
  input.checked = checked;
  wrapper.append(input, node("span", label));
  return wrapper;
}

function newTagId() {
  return (
    "tag-" +
    Array.from(crypto.getRandomValues(new Uint32Array(4)), (number) =>
      number.toString(16).padStart(8, "0"),
    ).join("")
  );
}

function tagFields(tag) {
  const name = field("Nom du tag", "", tag.name);
  const aliases = field(
    "Alias (virgule ou point-virgule)",
    "",
    tag.aliases.join(", "),
  );
  const nameInput = name.querySelector("input");
  nameInput.required = true;
  return {
    fields: [name, aliases],
    read: () => ({
      id: tag.id,
      name: nameInput.value.trim(),
      aliases: aliases
        .querySelector("input")
        .value.split(/[,;]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    }),
  };
}

function tagEntryKey(entry) {
  return entry.sha
    ? `commit:${entry.sha.trim().toLowerCase()}`
    : entry.id
      ? `entry:${entry.id}`
      : "";
}

function configureAdvanced() {
  if (!project)
    throw new Error("Ouvrez un projet pour configurer ses options avancées.");
  const settings = tagSettings();
  const enable = optionCheckbox("tagsEnabled", "Activer les tags", settings.enabled);
  const checkbox = enable.querySelector("input");
  const catalog = node("fieldset", undefined, {
    class: "export-section tag-catalog",
  });
  const rows = node("div");
  const edits = new Map();
  const add = node("button", "Ajouter un tag", { type: "button" });
  function appendTag(tag) {
    const row = node("div", undefined, { class: "tag-definition" });
    const editor = tagFields(tag);
    const remove = node("button", "Supprimer le tag", { type: "button" });
    remove.onclick = async () => {
      const name = editor.read().name || tag.name;
      if (
        settings.definitions.some((item) => item.id === tag.id) &&
        !(await confirmAction(
          `Supprimer « ${name} » ? Ses entrées deviendront sans tag à l’enregistrement.`,
        ))
      )
        return;
      edits.delete(tag.id);
      row.remove();
      add.focus();
    };
    row.append(...editor.fields, remove);
    rows.append(row);
    edits.set(tag.id, editor.read);
    return row;
  }
  for (const tag of settings.definitions) appendTag(tag);
  add.onclick = () =>
    appendTag({ id: newTagId(), name: "", aliases: [] })
      .querySelector("input")
      .focus();
  catalog.append(node("legend", "Tags et alias"), rows, add);
  function sync() {
    catalog.hidden = catalog.disabled = !checkbox.checked;
  }
  checkbox.onchange = sync;
  sync();
  dialog("Options avancées", [historyFields(project), enable, tagsHelp(), catalog], async (form) => {
    const enabled = checkbox.checked;
    const definitions = enabled
      ? [...edits.values()].map((read) => read())
      : settings.definitions;
    const nextIds = new Set(definitions.map((tag) => tag.id));
    const removed = new Set(
      settings.definitions
        .filter((tag) => !nextIds.has(tag.id))
        .map((tag) => tag.id),
    );
    const assignments = { ...settings.assignments };
    for (const [key, id] of Object.entries(assignments)) {
      if (removed.has(id)) assignments[key] = null;
    }
    for (const entry of entries) {
      const key = tagEntryKey(entry);
      if (key && removed.has(entry.journalTagId)) assignments[key] = null;
    }
    project = await invoke("configure_project", {
      project: {
        ...project,
        ...Object.fromEntries(Object.keys(historyOptions).map(key => [key, form.has(key)])),
        journalTags: { enabled, definitions, assignments },
      },
    });
    await refresh();
  });
}

function editTag(entry) {
  const settings = tagSettings();
  if (!settings.enabled) return null;
  const wrapper = node("label", "Tag");
  const select = node("select");
  const key = tagEntryKey(entry);
  const assigned = settings.assignments[key];
  const automatic = entry.sha
    ? `Selon le message Git${assigned === undefined && entry.journalTagLabel ? ` · ${entry.journalTagLabel}` : ""}`
    : "Sans tag";
  select.append(node("option", automatic, { value: "" }));
  if (entry.sha) select.append(node("option", "Sans tag", { value: "@none" }));
  for (const { id, name } of settings.definitions)
    select.append(node("option", name, { value: id }));
  select.append(node("option", "Créer un tag…", { value: "@new" }));
  select.value = assigned ?? (assigned === null && entry.sha ? "@none" : "");
  const original = select.value;
  wrapper.append(select);

  const editor = tagFields({ id: newTagId(), name: "", aliases: [] });
  const newFields = node("fieldset", undefined, {
    class: "export-section tag-catalog",
  });
  newFields.append(node("legend", "Nouveau tag"), ...editor.fields);
  function sync() {
    newFields.hidden = newFields.disabled = select.value !== "@new";
  }
  select.onchange = () => {
    sync();
    if (!newFields.hidden) newFields.querySelector("input").focus();
  };
  sync();
  return {
    fields: [wrapper, newFields],
    changed: () => select.value !== original,
    read: () => ({
      choice: select.value,
      ...(select.value === "@new" ? { definition: editor.read() } : {}),
    }),
  };
}

function journalColumns() {
  const { columns } = project;
  return tagSettings().enabled &&
    !columns.some((column) => column.source === "journalTagLabel")
    ? [...columns, { label: "Tags", source: "journalTagLabel" }]
    : columns;
}

function confirmAction(message) {
  return new Promise((resolve) => {
    const modal = node("dialog");
    const cancel = node("button", "Annuler", { type: "button" });
    const accept = node("button", "Confirmer", { type: "button" });
    const footer = node("footer");
    footer.append(cancel, accept);
    modal.append(node("p", message), footer);
    const finish = (accepted) => {
      modal.close();
      modal.remove();
      resolve(accepted);
    };
    cancel.onclick = () => finish(false);
    accept.onclick = () => finish(true);
    modal.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(false);
    });
    document.body.append(modal);
    modal.showModal();
    cancel.focus();
  });
}
function link(url, label) {
  const a = node("a", label, { href: "#" });
  a.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    run(() => invoke("open_link", { url }));
  };
  return a;
}
function commitLink(entry) {
  const host = gitHost(entry.url);
  const label = `Voir ${entry.commentId ? "le commentaire" : "le commit"} sur ${host.label}`;
  const a = link(entry.url, undefined);
  a.className = "host-link";
  a.title = label;
  a.setAttribute("aria-label", label);
  a.append(
    node("img", undefined, {
      src: `icons/${host.icon}.svg`,
      alt: "",
      width: "20",
      height: "20",
    }),
  );
  return a;
}

function localCommitButton() {
  const label = "Commit local — push non confirmé";
  const button = node("button", undefined, {
    type: "button",
    class: "host-link local-commit",
    "aria-label": label,
    title: label,
  });
  button.append(
    node("img", undefined, {
      src: "icons/git-local.svg",
      alt: "",
      width: "20",
      height: "20",
    }),
  );
  button.onclick = (event) => {
    event.stopPropagation();
    status(
      "Ce commit est local. Git ne confirme pas son push vers le dépôt distant configuré.",
    );
  };
  return button;
}

function barChart(title, caption, items, format) {
  const figure = node("figure", undefined, {
    class: "stat-chart",
    "aria-label": title,
  });
  figure.append(
    node("figcaption", title),
    node("p", caption, { class: "chart-caption" }),
  );
  const max = Math.max(1, ...items.map((item) => Math.abs(item.value)));
  const signed = items.some((item) => item.value < 0);
  const list = node("ul", undefined, { class: "chart-bars" });
  for (const item of items) {
    const row = node("li");
    const track = node("span", undefined, {
      class: `chart-track${signed ? " signed" : ""}`,
      "aria-hidden": "true",
    });
    const bar = node("span", undefined, {
      class: `chart-bar${item.value < 0 ? " negative" : ""}`,
    });
    bar.style.width = `${(Math.abs(item.value) / max) * (signed ? 50 : 100)}%`;
    track.append(bar);
    const value = format(item.value);
    const content = item.activate
      ? node("button", undefined, {
          type: "button",
          class: "chart-trigger",
          "aria-label": `${item.label}, ${value}, afficher les entrées`,
        })
      : row;
    if (item.activate) {
      content.onclick = item.activate;
      row.append(content);
    }
    content.append(
      node("span", item.label, { class: "chart-label" }),
      track,
      node("span", value, { class: "chart-value" }),
    );
    list.append(row);
  }
  figure.append(list);
  return figure;
}
const markupLabel = "(balises)";

function journalCellContent(entry, column, limit) {
  const value = formatCell(entry, column);
  return column.field === "description"
    ? condenseDescription(value, entry.source, limit)
    : { value };
}

function entryDetails(entry, columns) {
  const details = node("dl", undefined, { class: "entry-details" });
  for (const column of columns) {
    const value = formatCell(entry, column);
    details.append(
      node("dt", column.label),
      node("dd", value === "" ? "—" : value),
    );
  }
  dialog("Détail de l’entrée", [details], null, { focusTitle: true });
}

const journalDayDate = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function missingLabel(entries) {
  const count = entries.filter(entry => !hasDeclaredDuration(entry)).length;
  return count ? ` · ${count} sans durée` : "";
}

function journalDayHeading({ day, minutes, entries }, columnCount) {
  const label = journalDayDate.format(new Date(day));
  const hours = Math.floor(minutes / 60);
  const duration = `${hours ? hours + " h " : ""}${minutes % 60} min`;
  const row = node("tr", undefined, { class: "journal-day-heading" });
  for (const [layout, span] of [
    ["journal-wide", columnCount],
    ["journal-compact", 2],
  ]) {
    const cell = node("th", undefined, {
      class: `${layout} day-edge`,
      colspan: span,
      scope: "rowgroup",
    });
    const heading = node("div", undefined, { class: "journal-day-label" });
    heading.append(
      node("time", label, { datetime: day }),
      node("span", duration + missingLabel(entries)),
    );
    cell.append(heading);
    row.append(cell);
  }
  return row;
}

function journalTotal(label, columnCount) {
  const row = node("tr", undefined, { class: "project-total" });
  row.append(
    node("td", label, { class: "journal-wide", colspan: columnCount }),
    node("td", label, { class: "journal-compact", colspan: "2" }),
  );
  return row;
}

function render() {
  $("title").textContent = project
    ? project.projectName || "Journal de travail"
    : "Journal de travail";
  $("subtitle").textContent = project
    ? `${Array.isArray(project.me) ? project.me.join(" / ") : project.me}${project.journalStartDate ? " — Depuis le " + new Date(project.journalStartDate).toLocaleDateString("fr-CH") : ""}`
    : "Ouvrez ou créez un projet .gitj dans votre dépôt Git, à la racine ou dans un sous-dossier.";
  if (project) {
    const branch = repositoryHead?.branch
      ? `Branche Git : ${repositoryHead.branch}`
      : repositoryHead?.detached
        ? `HEAD détachée · ${repositoryHead.detached}`
        : "Branche Git indisponible";
    const context = node("span", ` · ${$("subtitle").textContent}`, {
      class: "project-context",
    });
    $("subtitle").replaceChildren(document.createTextNode(branch), context);
  }
  for (const id of ["title", "subtitle"]) $(id).title = $(id).textContent;
  $("add").hidden = !project;
  $("welcome-actions").hidden = !!project;
  $("journal-stats").disabled = !project;
  $("find").disabled = !project;
  $("view-options").disabled = !project;
  const visible = view.label ? exportEntries(entries, view) : entries;
  $("view-summary").hidden = !view.label;
  $("view-label").textContent = $("view-label").title = view.label
    ? `${visible.length} / ${entries.length} · ${view.label}`
    : "";
  $("journal").replaceChildren();
  journalRows.clear();
  results = [];
  if (!visible.length && !findBar.hidden) searchJournal();
  if (!project) return;
  if (!visible.length) {
    $("journal").append(
      node(
        "p",
        entries.length ? "Aucune entrée ne correspond aux filtres." : "Aucune entrée dans ce journal. Ajoutez une entrée ou actualisez après un commit.",
        { class: "journal-empty" },
      ),
    );
    return;
  }
  const columns = journalColumns();
  const essential = ["name", "date", "duration", "status"].flatMap((key) => {
    const column = columns.find((column) => column.source === key);
    return column ? [column] : [];
  });
  const table = node("table"),
    head = node("thead"),
    hr = node("tr");
  hr.append(node("th", "Entrée", { class: "journal-compact", scope: "col" }));
  for (const c of columns)
    hr.append(node("th", c.label, { class: "journal-wide", scope: "col" }));
  hr.append(node("th", "Actions", { class: "row-actions" }));
  head.append(hr);
  table.append(head);
  for (const group of groupEntries(visible, view.order)) {
    const body = node("tbody", undefined, { class: "journal-day" });
    if (group.day) body.append(journalDayHeading(group, columns.length + 1));
    for (const entry of group.entries) {
      const row = node("tr");
      row.dataset.date = entry.date;
      if (!entry.commentId) {
        row.className = "editable";
        row.onclick = () => edit(entry);
      }
      const summary = node("td", undefined, {
        class: "journal-compact day-edge",
      });
      const metadata = node("div", undefined, { class: "entry-metadata" });
      for (const column of essential) {
        const value = formatCell(entry, column);
        if (value === "") continue;
        if (column.source === "name") summary.append(node("strong", value));
        else metadata.append(node("span", value));
      }
      if (!summary.childElementCount)
        summary.append(node("strong", entry.name || "Entrée sans titre"));
      summary.append(metadata);
      row.append(summary);
      for (const [index, column] of columns.entries()) {
        const cell = node("td", undefined, {
          class: index === 0 ? "journal-wide day-edge" : "journal-wide",
        });
        const content = journalCellContent(entry, column);
        if (
          [
            "date",
            "duration",
            "name",
            "description",
            "journalTagLabel",
          ].includes(column.source)
        )
          cell.classList.add(`cell-${column.source}`);
        if (column.field === "description") {
          content.lines.forEach((segments, i) => {
            if (i) cell.append(node("br"));
            segments.forEach((s, j) => {
              if (j) cell.append(document.createTextNode(" "));
              cell.append(
                s.tags
                  ? node("em", markupLabel)
                  : document.createTextNode(s.text),
              );
            });
          });

          if (content.more) {
            cell.append(
              node("br"),
              entry.url
                ? link(entry.url, content.more)
                : node("em", content.more),
            );
          }
        } else if (column.format === "badge")
          cell.append(
            node("span", content.value, {
              class: `badge ${column.source === "status" && /^(done|wip)$/i.test(entry.status ?? "") ? `badge-${entry.status.toLowerCase()}` : ""}`,
            }),
          );
        else cell.textContent = content.value;
        row.append(cell);
      }
      const actions = node("td", undefined, { class: "row-actions" });
      const controls = node("div", undefined, { class: "row-controls" });
      if (!entry.commentId) {
        const b = node("button", "Modifier", { type: "button" });
        b.onclick = (e) => {
          e.stopPropagation();
          edit(entry);
        };
        controls.append(b);
      }
      const details = node("button", "Détails", {
        class: "compact-details",
        type: "button",
      });
      details.onclick = (event) => {
        event.stopPropagation();
        entryDetails(entry, columns);
      };
      controls.append(details);
      if (entry.url) controls.append(commitLink(entry));
      else if (entry.source === "commit") controls.append(localCommitButton());

      actions.append(controls);
      row.append(actions);
      body.append(row);
      journalRows.set(entry, row);
    }
    table.append(body);
  }
  const total = visible.reduce((n, e) => n + Number(e.duration || 0), 0);
  const footer = node("tfoot");
  footer.append(
    journalTotal(
      `Total ${visible.length === entries.length ? "du projet" : "de la sélection"} : ${Math.floor(total / 60)}h ${total % 60}m`,
      columns.length + 1,
    ),
  );
  table.append(footer);
  $("journal").append(table);
  if (!findBar.hidden) searchJournal();
}
async function refresh() {
  if (!project) return;
  project = await invoke("current_project");
  status("Lecture du journal…");
  const data = await invoke("journal");
  entries = data.entries;
  repositoryHead = data.head;
  stats = data.stats;
  render();
  status(
    stats.issuesError
      ? `Commentaires GitHub non lus : ${stats.issuesError}`
      : `${entries.length} entrées${missingLabel(entries)}`,
    !!stats.issuesError,
  );
}
async function accept(p) {
  if (p) {
    view = {};
    if (!findBar.hidden) closeSearch();
    project = p;
    await refresh();
  }
}
function edit(entry = {}) {
  const partial = !!entry.sha && project.includeUntimedCommits === true;
  const columns = project.columns.filter((c) => c.field);
  if (!columns.some((c) => c.field === "status"))
    columns.push({ label: "Statut", field: "status" });
  if (partial && !columns.some((c) => c.field === "duration"))
    columns.push({ label: "Durée", field: "duration" });
  const fields = columns.map((c) => {
    let value = entry[c.field] ?? "";
    if (c.field === "date") {
      const { day, time } = entryDateParts(
        entry.date ?? new Date().toISOString(),
      );
      const group = node("div", undefined, { class: "entry-date" });
      const dateField = field("Date", "_entryDay", day, "date");
      const timeField = field("Heure locale", "_entryTime", time, "time");
      dateField.querySelector("input").required = true;
      const timeInput = timeField.querySelector("input");
      timeInput.required = true;
      timeInput.step = "60";
      group.append(dateField, timeField);
      return group;
    }
    if (c.field === "name") {
      const group = node("div");
      const prefix = field(
        "Préfixe de la tâche (facultatif)",
        "_taskPrefix",
        taskPrefix(value),
        "text",
        taskPrefixes,
      );
      prefix.querySelector("option").textContent = "Sans préfixe";
      const task = field(c.label, c.field, value);
      const select = prefix.querySelector("select");
      const input = task.querySelector("input");
      input.placeholder = "feat(interface): ajouter un filtre";
      select.onchange = () => {
        input.value = withTaskPrefix(input.value, select.value);
      };
      input.oninput = () => {
        select.value = taskPrefix(input.value);
      };
      group.append(prefix, task);
      return group;
    }
    if (c.field === "status") {
      value = /^(done|wip)$/i.test(value)
        ? value.toUpperCase() === "WIP"
          ? "WIP"
          : "Done"
        : "";
      const statusField = node("fieldset", undefined, {
        class: "status-options",
      });
      statusField.append(node("legend", c.label));
      for (const option of ["Done", "WIP"]) {
        const label = node("label");
        const input = node("input", undefined, {
          type: "radio",
          name: "status",
          value: option,
        });
        input.required = !partial;
        input.checked = value === option;
        label.append(input, node("span", option));
        statusField.append(label);
      }
      return statusField;
    }
    const wrapper = field(
      c.field === "duration" ? `${c.label} (min)` : c.label,
      c.field,
      value,
      c.field === "duration"
        ? "number"
        : c.field === "description"
          ? "textarea"
          : "text",
      ["select", "dropdown"].includes(c.type)
        ? (c.values ?? c.options ?? [])
        : undefined,
    );
    if (c.field === "duration") {
      const input = wrapper.querySelector("input");
      if (input) input.placeholder = "Ex. : 30";
    }
    return wrapper;
  });
  if (entry.sha || entry.id) {
    const remove = node(
      "button",
      entry.sha ? "Exclure le commit" : "Supprimer l’entrée manuelle",
      { type: "button" },
    );
    remove.onclick = async () => {
      if (!(await confirmAction("Confirmer cette opération ?"))) return;
      try {
        await invoke(entry.sha ? "exclude_entry" : "delete_entry", {
          key: entry.sha ?? entry.id,
        });
        $("modal").close();
        await refresh();
      } catch (e) {
        $("form-error").textContent = String(e);
      }
    };
    fields.push(remove);
  }
  const tag = editTag(entry);
  if (tag) fields.push(...tag.fields);
  const existing = entry.sha || entry.id;
  let originalValues;
  dialog(
    entry.sha || entry.id ? "Modifier une entrée" : "Ajouter une entrée",
    fields,
    async (form) => {
      const values = Object.fromEntries(form);
      const tagEdit = tag?.read();
      if (
        tag?.changed() &&
        existing &&
        JSON.stringify(values) === originalValues
      ) {
        project = await invoke("update_entry", {
          entry,
          values: null,
          tagEdit,
        });
        await refresh();
        return;
      }
      if ("_entryDay" in values)
        values.date = entryDateIso(
          values._entryDay,
          values._entryTime,
          entry.date,
        );
      delete values._entryDay;
      delete values._entryTime;
      delete values._taskPrefix;
      if ("duration" in values)
        values.duration = partial && values.duration === "" ? null : Number(values.duration);
      project = await invoke("update_entry", { entry, values, tagEdit });
      await refresh();
    },
  );
  const formValues = () =>
    JSON.stringify(Object.fromEntries(new FormData($("form"))));
  originalValues = formValues();
  if (tag && existing) {
    $("fields").oninput = () => {
      // Un classement seul reste possible sur un ancien commit sans statut.
      $("submit").formNoValidate =
        tag.changed() && formValues() === originalValues;
    };
  }
}
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
const themes = {
  light: "Mode clair",
  dark: "Mode sombre",
  system: "Mode système",
};
let selectedTheme = localStorage.getItem("theme") ?? "light";

function applyTheme() {
  document.documentElement.dataset.theme =
    selectedTheme === "system"
      ? systemTheme.matches
        ? "dark"
        : "light"
      : selectedTheme;
}

function setTheme(theme) {
  localStorage.setItem("theme", theme);
  selectedTheme = theme;
  applyTheme();
  status(themes[theme]);
}

systemTheme.addEventListener("change", applyTheme);
applyTheme();

async function showPreferences(includeAppearance) {
  const prefs = await invoke("preferences");
  const fields = [];
  if (includeAppearance) {
    const appearance = node("label", "Apparence");
    const select = node("select", undefined, { name: "theme" });
    for (const [value, label] of Object.entries(themes))
      select.append(node("option", label, { value }));
    select.value = selectedTheme;
    appearance.append(select);
    fields.push(appearance);
  }
  fields.push(
    field(
      "Jeton GitHub (vide pour utiliser GH_TOKEN / GITHUB_TOKEN / gh)",
      "githubToken",
      prefs.githubToken ?? "",
      "password",
    ),
  );
  dialog(
    includeAppearance ? "Réglages de RGitJournal" : "Jeton GitHub",
    fields,
    async (form) => {
      const token = form.get("githubToken");
      await invoke("set_preferences", { token });
      if (token !== (prefs.githubToken ?? "")) {
        await refresh();
      }
      const theme = form.get("theme");
      if (theme && theme !== selectedTheme) setTheme(theme);
    },
  );
}

const actions = {
  find: () => {
    if (!project || document.querySelector("dialog[open]")) return;
    if (findBar.hidden) {
      findBar.hidden = false;
      $("find").setAttribute("aria-expanded", "true");
      searchJournal();
    }
    query.focus();
    query.select();
  },
  add: () => {
    if (project) edit();
  },
  "theme-light": () => setTheme("light"),
  "theme-dark": () => setTheme("dark"),
  "theme-system": () => setTheme("system"),
  new: () => {
    const advanced = node("details", undefined, { class: "tag-help" });
    advanced.append(
      node("summary", "Options avancées"),
      historyFields(),
      optionCheckbox("tagsEnabled", "Activer les tags", false),
      tagsHelp(),
    );
    dialog(
      "Nouveau projet",
      [
        field("Nom du projet", "projectName"),
        field("Auteur(s) Git (virgule ou point-virgule)", "me"),
        field("URL du dépôt Git (facultative)", "repoUrl"),
        field("Date de début (facultative)", "since", "", "date"),
        advanced,
      ],
      async (form) => {
        const config = Object.fromEntries(form);
        config.me = config.me
          .split(/[,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        config.projectName = config.projectName.trim();
        if (!config.projectName || !config.me.length)
          throw new Error("Nom du projet et auteur Git requis");
        config.journalStartDate = startDateIso(config.since);
        for (const key of Object.keys(historyOptions)) config[key] = form.has(key);
        config.tagsEnabled = form.has("tagsEnabled");
        await accept(await invoke("create_project", { config }));
      },
      { label: "Créer…" },
    );
  },
  open: async () => accept(await invoke("open_project")),
  save: async () => {
    await invoke("save_project");
    status("Projet enregistré");
  },
  refresh,
  configure: () => {
    if (!project) return;
    dialog(
      "Configuration du projet .gitj",
      [
        field(
          "Configuration JSON : auteurs, colonnes, filtres et commentaires GitHub",
          "json",
          JSON.stringify(project, null, 2),
          "textarea",
        ),
      ],
      async (form) => {
        await accept(
          await invoke("configure_project", {
            project: JSON.parse(form.get("json")),
          }),
        );
      },
    );
  },
  "configure-export": () => configureSelection(),
  "configure-advanced": configureAdvanced,
  preferences: () => showPreferences(true),
  "github-token": () => showPreferences(false),
  csv: () => configureSelection("csv"),
  markdown: () => configureSelection("md"),
  pdf: () => configureSelection("pdf"),
  print: () => {
    if (project) window.print();
  },
  stats: () => {
    if (project) showStatistics();
  },
  help: () =>
    dialog(
      "Aide RGitJournal",
      [$("help-content").content.cloneNode(true)],
      null,
      { focusTitle: true },
    ),
};
const statisticsDate = new Intl.DateTimeFormat("fr-CH", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

function timelineLabel(start, end) {
  const first = statisticsDate.format(new Date(start));
  return start === end
    ? first
    : `${first} au ${statisticsDate.format(new Date(end))}`;
}

function statisticsEntries(list) {
  const items = node("ul", undefined, { class: "stat-entry-list" });
  for (const entry of list) {
    const date = statisticsDate.format(new Date(entry.date));
    const button = node(
      "button",
      `${date} · ${entry.name || "Entrée sans titre"}`,
      { type: "button" },
    );
    button.onclick = () => {
      const row = journalRows.get(entry);
      if (!row) return entryDetails(entry, journalColumns());
      $("modal").close();
      if (!row.hasAttribute("tabindex")) row.tabIndex = -1;
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "center" });
    };
    const item = node("li");
    item.append(button);
    items.append(item);
  }
  return items;
}

function commitCoverage(summary) {
  const { commits, commitsWithDuration, commitsWithoutStatus } = summary;
  if (!commits) return [];
  const coverage = (commitsWithDuration / commits).toLocaleString("fr-FR", {
    style: "percent", maximumFractionDigits: 1,
  });
  return [
    ["Commits inclus", commits],
    ["Avec durée", commitsWithDuration],
    ["Sans durée", commits - commitsWithDuration],
    ["Sans statut", commitsWithoutStatus],
    ["Couverture des durées", coverage],
  ];
}

function showStatistics() {
  const today = new Date().toISOString().slice(0, 10);
  const period = node("select", undefined, {
    "aria-label": "Période des statistiques",
  });
  for (const [value, label] of [
    ["week", "Cette semaine"],
    ["month", "Ce mois"],
    ["range", "Période personnalisée"],
    ["all", "Tout le journal"],
  ])
    period.append(node("option", label, { value }));
  const start = field("Du (UTC)", "stats-start", today, "date");
  const end = field("Au (UTC)", "stats-end", today, "date");
  const controls = node("div", undefined, { class: "stats-period" });
  const periodLabel = node("label", "Période");
  periodLabel.append(period);
  controls.append(periodLabel, start, end);
  const dates = node("p", undefined, { role: "status" });
  const content = node("div");
  const list = node("dl");
  for (const [key, label] of [
    ["fromUser", "Commits correspondant aux filtres"],
    ["withMetadata", "Commits avec durée"],
    ["withoutDuration", "Commits écartés faute de durée"],
    ["afterExclusions", "Commits après exclusions"],
    ["manualEntries", "Entrées manuelles"],
    ["issueComments", "Commentaires GitHub"],
    ["total", "Total des entrées"],
  ]) {
    list.append(node("dt", label), node("dd", String(stats[key] ?? 0)));
  }
  const details = node("details", undefined, { class: "collection-details" });
  details.append(
    node("summary", "Détail de la collecte du projet"),
    list,
    node("p", "Auteurs Git trouvés : " + (stats.gitUsers ?? []).join(", ")),
  );

  function update() {
    const mode = period.value;
    start.hidden = end.hidden = mode !== "range";
    content.replaceChildren();
    let selection;
    try {
      selection = statisticsPeriod(
        {
          period: mode,
          start: start.querySelector("input").value,
          end: end.querySelector("input").value,
        },
        today,
      );
    } catch (error) {
      dates.textContent = error.message;
      return;
    }
    const { range, previous, elapsed } = selection;
    dates.textContent = range.start
      ? `${timelineLabel(range.start, range.end)} · UTC`
      : "Tout le journal · UTC";
    const summary = journalSummary(
      exportEntries(entries, {
        period: range.start ? "range" : "all",
        ...range,
      }),
    );
    const cards = node("div", undefined, { class: "stat-cards" });
    for (const [label, value] of [
      ["Durée déclarée", minutesLabel(summary.totalMinutes)],
      ["Jours avec entrées", String(summary.activeDays)],
      ["Entrées affichées", String(summary.entryCount)],
      [
        "Avec une durée renseignée",
        `${summary.withDuration} sur ${summary.entryCount}`,
      ],
    ]) {
      const card = node("div", undefined, { class: "stat-card" });
      card.append(node("span", label), node("strong", value));
      cards.append(card);
    }
    content.append(cards);
    if (summary.commits) {
      const section = node("section", undefined, { class: "stat-chart" });
      section.append(node("h3", "Complétude des commits"));
      const progress = node("progress", undefined, {
        max: summary.commits, value: summary.commitsWithDuration,
        "aria-label": "Commits avec une durée renseignée",
      });
      section.append(progress, node("p", commitCoverage(summary)
        .map(([label, value]) => label + " : " + value).join(" · ")));
      content.append(section);
    }
    if (previous) {
      const minutesFor = (range) =>
        journalSummary(exportEntries(entries, { period: "range", ...range }))
          .totalMinutes;
      const current = minutesFor(elapsed);
      const before = minutesFor(previous);
      const delta = current - before;
      content.append(
        node(
          "p",
          `Mêmes jours écoulés · ${timelineLabel(elapsed.start, elapsed.end)} : ${minutesLabel(current)} · ${timelineLabel(previous.start, previous.end)} : ${minutesLabel(before)} · Écart : ${delta > 0 ? "+" : ""}${minutesLabel(delta)}`,
          { class: "chart-caption" },
        ),
      );
    }
    if (!summary.entryCount) {
      content.append(node("p", "Aucune entrée sur cette période."));
      return;
    }

    const charts = node("div", undefined, { class: "stat-charts" });
    const breakdown = node("section", undefined, { class: "stat-chart" });
    breakdown.hidden = true;
    const timeline = durationTimeline(summary.days, range, mode === "month");
    charts.append(
      barChart(
        "Évolution de la durée",
        "Durées déclarées · regroupement UTC",
        timeline.map(({ start, end, minutes }) => ({
          label: timelineLabel(start, end),
          value: minutes,
        })),
        minutesLabel,
      ),
      barChart(
        "Temps par type de tâche",
        "Sélectionnez un préfixe pour voir ses entrées.",
        summary.types.map(({ label, minutes, entries: matching }) => ({
          label,
          value: minutes,
          activate: () => {
            const title = node("h3", `Entrées · ${label}`, { tabindex: "-1" });
            breakdown.replaceChildren(title, statisticsEntries(matching));
            breakdown.hidden = false;
            title.focus();
          },
        })),
        minutesLabel,
      ),
      barChart(
        "Répartition des statuts",
        "Nombre d’entrées, y compris celles sans durée",
        summary.statuses.map(({ label, count }) => ({ label, value: count })),
        String,
      ),
    );
    const sources = node("section", undefined, { class: "stat-chart" });
    const sourceList = node("ul");
    for (const { label, count, minutes, withoutDuration } of summary.sources) {
      sourceList.append(
        node(
          "li",
          `${label} · ${count} entrée(s) · ${minutesLabel(minutes)} · ${withoutDuration} sans durée renseignée`,
        ),
      );
    }
    sources.append(node("h3", "Répartition par source"), sourceList);
    charts.append(sources);
    const pending = node("section", undefined, {
      class: "stat-chart stats-wip",
    });
    pending.append(
      node("h3", `WIP à revoir (${summary.wip.length})`),
      summary.wip.length
        ? statisticsEntries(summary.wip)
        : node("p", "Aucune entrée WIP sur cette période."),
    );
    content.append(charts, breakdown, pending);
  }
  controls.oninput = update;
  dialog("Statistiques", [controls, dates, content, details], null, {
    wide: true,
  });
  update();
}

function exportColumns() {
  const occurrences = new Map();
  return journalColumns().map((column) => {
    const key = JSON.stringify([
      column.source,
      column.label,
      column.field,
      column.regex,
      column.group,
    ]);
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    return { ...column, key: JSON.stringify([key, occurrence]) };
  });
}

function selectedColumns(columns, keys) {
  if (!Array.isArray(keys)) return columns;
  return columns.filter((column) => keys.includes(column.key));
}

function unavailableTagFilter(filter) {
  const settings = tagSettings();
  return (
    filter &&
    (!settings.enabled ||
      (filter !== "@none" &&
        !settings.definitions.some((tag) => tag.id === filter)))
  );
}

const exportLabels = { md: "Markdown", csv: "CSV", pdf: "PDF" };

function pdfPreview() {
  const panel = node("section", undefined, {
    class: "pdf-preview",
    "aria-label": "Aperçu PDF",
  });
  const tools = node("div");
  const sheet = node("div", "Aucune page à afficher", {
    class: "pdf-sheet",
    tabindex: "0",
  });
  const count = node("span", "", { role: "status" });
  const scale = node("span", "", { role: "status" });
  function button(label, symbol, action) {
    const control = node("button", symbol, {
      type: "button",
      "aria-label": label,
      title: label,
    });
    control.onclick = action;
    return control;
  }
  let task,
    pdf,
    timer,
    generation = 0,
    renderId = 0,
    page = 1,
    zoom = 100;
  const previous = button("Page précédente", "‹", () => show(page - 1));
  const next = button("Page suivante", "›", () => show(page + 1));
  const less = button("Réduire", "−", () => {
    zoom -= 25;
    show(page);
  });
  const more = button("Agrandir", "+", () => {
    zoom += 25;
    show(page);
  });
  tools.append(previous, count, next, less, scale, more);
  panel.append(tools, sheet);
  function controls() {
    previous.disabled = !pdf || page <= 1;
    next.disabled = !pdf || page >= pdf.numPages;
    less.disabled = !pdf || zoom <= 50;
    more.disabled = !pdf || zoom >= 250;
    scale.textContent = zoom + " %";
    count.textContent = pdf ? "Page " + page + " / " + pdf.numPages : "Aperçu";
  }
  async function show(number) {
    const id = ++renderId;
    page = number;
    controls();
    try {
      const source = await pdf.getPage(page);
      if (id !== renderId) return;
      const canvas = node("canvas", undefined, {
        "aria-label": count.textContent,
      });
      const viewport = source.getViewport({ scale: zoom / 50 });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = zoom + "%";
      await source.render({ canvas, viewport }).promise;
      if (id !== renderId) return;
      sheet.replaceChildren(canvas);
      sheet.scrollTo(0, 0);
    } catch (error) {
      if (id === renderId) sheet.textContent = "Aperçu indisponible · " + error;
    }
  }
  function reset() {
    generation++;
    renderId++;
    clearTimeout(timer);
    task?.destroy();
    task = pdf = null;
    sheet.textContent = "Aucune page à afficher";
    controls();
  }
  function load(report) {
    const id = generation;
    sheet.textContent = "Préparation de l’aperçu…";
    timer = setTimeout(async () => {
      try {
        const [lib, data] = await Promise.all([
          import("./pdf.min.mjs"),
          invoke("preview_pdf", {
            title: project.projectName,
            table: report(),
          }),
        ]);
        if (id !== generation) return;
        lib.GlobalWorkerOptions.workerSrc = new URL(
          "./pdf.worker.min.mjs",
          import.meta.url,
        ).href;
        task = lib.getDocument({
          data,
          isEvalSupported: false,
          disableFontFace: true,
        });
        const document = await task.promise;
        if (id !== generation) return;
        pdf = document;
        await show(Math.min(page, pdf.numPages));
      } catch (error) {
        if (id === generation)
          sheet.textContent = "Aperçu indisponible · " + error;
      }
    }, 250);
  }
  return { panel, reset, load };
}

function configureSelection(format) {
  if (!project)
    throw new Error("Ouvrez un projet pour configurer ses exports.");
  const configuredProject = project;
  const journal = format === "journal";
  const saved = journal ? view : project.exportOptions ?? {};
  const columns = exportColumns();
  const chosen = new Set(
    selectedColumns(columns, saved.columns).map((column) => column.key),
  );
  const authors = [
    ...new Set(
      entries
        .flatMap((entry) => entry.author)
        .filter((author) => typeof author === "string" && author),
    ),
  ].sort((a, b) => a.localeCompare(b));
  if (saved.author && !authors.includes(saved.author))
    authors.push(saved.author);

  function choice(label, name, options, fallback) {
    const wrapper = node("label", label);
    const select = node("select", undefined, { name });
    for (const [value, text] of options)
      select.append(node("option", text, { value }));
    select.value = saved[name] ?? fallback;
    if (select.selectedIndex === -1) select.value = fallback;
    wrapper.append(select);
    return wrapper;
  }
  function checkbox(label, name, checked, value = "on") {
    const wrapper = node("label", undefined, { class: "export-checkbox" });
    const input = node("input", undefined, { type: "checkbox", name, value });
    input.checked = checked;
    wrapper.append(input, node("span", label));
    return wrapper;
  }
  function section(title, ...fields) {
    const group = node("fieldset", undefined, { class: "export-section" });
    group.append(node("legend", title), ...fields);
    return group;
  }
  function formatOptions(extension, ...fields) {
    const options = section(
      `Options ${exportLabels[extension]} (.${extension})`,
      ...fields,
    );
    options.hidden = !!format && format !== extension;
    return options;
  }
  const date = choice(
    "Période (UTC)",
    "period",
    [
      ["all", "Toutes les dates"],
      ["range", "Dates personnalisées"],
      ["week", "Une semaine (lundi à dimanche)"],
      ["month", "Un mois"],
    ],
    "all",
  );
  const reference = field(
    "Date dans la semaine ou le mois",
    "reference",
    saved.reference ?? new Date().toISOString().slice(0, 10),
    "date",
  );
  const start = field("Du (inclus)", "start", saved.start, "date");
  const end = field("Au (inclus)", "end", saved.end, "date");
  const tags = tagSettings();
  const unavailableTag = unavailableTagFilter(saved.journalTag);
  const tag =
    tags.enabled || unavailableTag
      ? choice(
          "Tags",
          "journalTag",
          [
            ["", "Tous les tags"],
            ...(tags.enabled
              ? [
                  ["@none", "Sans tag"],
                  ...tags.definitions.map(({ id, name }) => [id, name]),
                ]
              : []),
            ...(unavailableTag
              ? [[saved.journalTag, "Tag enregistré indisponible"]]
              : []),
          ],
          "",
        )
      : null;
  const filters = section(
    "Filtres",
    date,
    reference,
    start,
    end,
    choice(
      "Auteur",
      "author",
      [["", "Tous"], ...authors.map((author) => [author, author])],
      "",
    ),
    choice(
      "Statut",
      "status",
      [
        ["", "Tous"],
        ["done", "Done"],
        ["wip", "WIP"],
        ["other", "Autre / non renseigné"],
      ],
      "",
    ),
    choice(
      "Source",
      "source",
      [
        ["", "Toutes"],
        ["commit", "Commits Git"],
        ["manual", "Entrées manuelles"],
        ["github", "Commentaires GitHub"],
      ],
      "",
    ),
    choice(
      "Complétude",
      "completeness",
      [
        ["", "Toutes les entrées"],
        ["noDuration", "Durée manquante"],
        ["noStatus", "Statut manquant"],
        ["neither", "Durée et statut manquants"],
        ["incomplete", "Entrées incomplètes"],
        ["complete", "Entrées complètes"],
      ],
      "",
    ),
    ...(tag ? [tag] : []),
  );
  const preview = node("p", "", { role: "status", class: "export-preview" });
  function readOptions(form) {
    const {
      period,
      reference,
      start,
      end,
      author,
      status: entryStatus,
      journalTag,
      completeness,
      source,
      separator,
      orientation,
      pdfStyle,
    } = Object.fromEntries(form);
    const options = {
      period,
      ...(period === "range" ? { start, end } : {}),
      ...(["week", "month"].includes(period) ? { reference } : {}),
      ...(journalTag ? { journalTag } : {}),
      ...(completeness ? { completeness } : {}),
      author,
      status: entryStatus,
      source,
      separator,
      orientation,
      pdfStyle,
    };
    exportPeriod(options);
    const checked = form.getAll("columns");
    if (!checked.length) throw new Error("Choisissez au moins une colonne.");
    if (checked.length !== columns.length) options.columns = checked;
    for (const name of [
      "statistics",
      "durationOnly",
      "heading",
      "sourceLinks",
      "bom",
      "repeatHeaders",
    ])
      options[name] = form.has(name);
    if (project !== configuredProject)
      throw new Error("Le projet ouvert a changé.");
    if (unavailableTagFilter(options.journalTag))
      throw new Error(
        "Le filtre de tag est indisponible. Choisissez un autre filtre de tag.",
      );
    return options;
  }
  const pdfView = format === "pdf" ? pdfPreview() : null;
  function updatePreview() {
    pdfView?.reset();
    const period = date.querySelector("select").value;
    reference.hidden = !["week", "month"].includes(period);
    start.hidden = end.hidden = period !== "range";
    const values = Object.fromEntries(new FormData($("form")));
    if (unavailableTagFilter(values.journalTag)) {
      preview.textContent =
        "Le filtre de tag est indisponible. Choisissez un autre filtre de tag.";
      return;
    }
    try {
      const range = exportPeriod(values);
      const included = exportEntries(entries, values);
      const count = included.length;
      const dates = range.start
        ? ` · Du ${range.start} au ${range.end} (UTC)`
        : "";
      const parts = [journal ? `${count} / ${entries.length} entrées${dates}` : `${count} entrée(s) à exporter${dates}`];
      for (const name of ["author", "status", "source", "completeness", "journalTag"]) {
        if (!values[name]) continue;
        const selected = $("form").elements.namedItem(name).selectedOptions[0];
        parts.push(selected.textContent);
      }
      preview.textContent = parts.join(" · ");
      if (pdfView && (count || !entries.length)) {
        const options = readOptions(new FormData($("form")));
        pdfView.load(() => exportReport("pdf", options, included));
      }
    } catch (error) {
      preview.textContent = error.message;
    }
  }
  if (journal) {
    const sort = choice("Trier par", "order", [
      ["date", "Date · plus anciennes en premier"],
      ["-date", "Date · plus récentes en premier"],
      ["name", "Tâche · A à Z"],
      ["-name", "Tâche · Z à A"],
      ["duration", "Durée · plus courtes en premier"],
      ["-duration", "Durée · plus longues en premier"],
      ["status", "Statut · A à Z"],
      ["-status", "Statut · Z à A"],
    ], "date");
    dialog("Trier et filtrer", [sort, filters], (form) => {
      const values = Object.fromEntries(form);
      const range = exportPeriod(values);
      if (project !== configuredProject) throw new Error("Le projet ouvert a changé.");
      if (unavailableTagFilter(values.journalTag))
        throw new Error("Choisissez un autre filtre de tag.");
      const labels = [];
      if (range.start) labels.push(timelineLabel(range.start, range.end));
      for (const name of ["order", "author", "status", "source", "completeness", "journalTag"]) {
        if (values[name] && !(name === "order" && values.order === "date"))
          labels.push($("form").elements.namedItem(name).selectedOptions[0].textContent);
      }
      view = { ...values, label: labels.join(" · ") };
      $("journal").scrollTop = 0;
      render();
    }, { context: preview, label: "Appliquer" });
    $("fields").oninput = updatePreview;
    updatePreview();
    return;
  }
  dialog(
    format ? `Exporter en ${exportLabels[format]}` : "Structure Export",
    [
      node(
        "p",
        format
          ? "Les changements ci-dessous s’appliquent à cet export."
          : "Ces réglages s’appliquent aux commandes de Fichier → Exporter.",
      ),
      filters,
      section(
        "Contenu",
        ...columns.map((column) =>
          checkbox(column.label, "columns", chosen.has(column.key), column.key),
        ),
        checkbox(
          "Inclure uniquement les entrées avec une durée renseignée",
          "durationOnly",
          saved.durationOnly === true,
        ),
        checkbox(
          "Inclure les statistiques des entrées exportées",
          "statistics",
          saved.statistics === true,
        ),
      ),
      formatOptions(
        "md",
        checkbox(
          "Afficher le titre du projet",
          "heading",
          saved.heading !== false,
        ),
        checkbox(
          "Ajouter une colonne de liens vers les sources",
          "sourceLinks",
          saved.sourceLinks === true,
        ),
      ),
      formatOptions(
        "csv",
        choice(
          "Séparateur",
          "separator",
          [
            [",", "Virgule"],
            [";", "Point-virgule"],
            ["tab", "Tabulation"],
          ],
          ",",
        ),
        checkbox("Inclure la marque UTF-8 (BOM)", "bom", saved.bom !== false),
      ),
      formatOptions(
        "pdf",
        choice(
          "Modèle PDF",
          "pdfStyle",
          [
            ["standard", "Standard"],
            ["professional", "Professionnel"],
            ["compact", "Compact"],
          ],
          "standard",
        ),
        choice(
          "Orientation A4",
          "orientation",
          [
            ["landscape", "Paysage"],
            ["portrait", "Portrait"],
          ],
          "landscape",
        ),
        checkbox(
          "Répéter les en-têtes sur chaque page",
          "repeatHeaders",
          saved.repeatHeaders !== false,
        ),
      ),
    ],
    async (form) => {
      const options = readOptions(form);
      if (format) return exportJournal(format, options);
      project = await invoke("configure_project", {
        project: { ...project, exportOptions: options },
      });
      status("Structure d’export enregistrée.");
    },
    { context: preview, label: format ? "Exporter…" : "Enregistrer" },
  );
  if (pdfView) {
    const settings = node("div", undefined, { class: "pdf-settings" });
    settings.append(...$("fields").children);
    $("fields").append(settings, pdfView.panel);
    $("modal").classList.add("pdf-dialog");
    $("modal").addEventListener(
      "close",
      () => {
        $("modal").classList.remove("pdf-dialog");
        pdfView.reset();
        $("fields").oninput = null;
      },
      { once: true },
    );
  }
  $("fields").oninput = updatePreview;
  updatePreview();
}

function exportReport(format, options, included) {
  const columns = selectedColumns(exportColumns(), options.columns);
  if (!columns.length)
    throw new Error("Choisissez les colonnes à inclure dans l’export.");
  const sourceLinks = format === "md" && options.sourceLinks === true;
  const headers = columns.map((column) => column.label);
  if (sourceLinks) headers.push("Lien source");
  const rows = [];
  const links = [];
  function addRow(values, urls = []) {
    rows.push(values);
    links.push(urls);
  }
  const groups = groupEntries(included);
  const days = {};
  let linkColumn = columns.findIndex(
    (c) => c.field === "name" || c.source === "name",
  );
  if (linkColumn < 0)
    linkColumn = columns.findIndex((c) => c.field === "description");
  for (const group of groups) {
    if (format === "pdf")
      days[rows.length] = [
        journalDayDate.format(new Date(group.day)),
        minutesLabel(group.minutes) + missingLabel(group.entries),
      ];
    for (const entry of group.entries) {
      const values = [];
      const urls = [];
      for (const column of columns) {
        const content = journalCellContent(
          entry,
          column,
          format === "pdf" ? Infinity : undefined,
        );
        if (
          format === "pdf" &&
          column.format === "duration" &&
          column.source === "duration"
        ) {
          values.push(
            hasDeclaredDuration(entry)
              ? minutesLabel(Number(entry.duration))
              : "—",
          );
          urls.push(undefined);
        } else if (column.field === "description") {
          const lines = content.lines.map((segments) =>
            segments
              .map((segment) => (segment.tags ? markupLabel : segment.text))
              .join(" "),
          );
          if (content.more) lines.push(content.more);
          values.push(lines.join("\n").trim());
          urls.push(content.more ? entry.url : undefined);
        } else {
          values.push(content.value.trim());
          urls.push(undefined);
        }
      }
      if (sourceLinks) {
        values.push(entry.url ? "Voir la source" : "");
        urls.push(entry.url);
      }
      if (format === "pdf" && linkColumn >= 0) urls[linkColumn] = entry.url;
      addRow(values, urls);
    }
    if (format === "md") {
      const day = new Date(group.day).toLocaleDateString("fr-FR", {
        weekday: "long",
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
      addRow([
        `${day} — ${Math.floor(group.minutes / 60)}h ${group.minutes % 60}m${missingLabel(group.entries)}`,
      ]);
    }
  }
  const summary = journalSummary(included);
  const scope =
    included.length === entries.length ? "du projet" : "de la sélection";
  if (format === "pdf") {
    const range = exportPeriod(options);
    const start = range.start ?? groups[0]?.day;
    const end = range.end ?? groups.at(-1)?.day;
    const charts = [];
    if (options.statistics) {
      const durations = (items) =>
        items.map(({ label, minutes }) => [
          label,
          minutesLabel(minutes),
          minutes,
        ]);
      if (summary.commits) {
        charts.push(["Complétude des commits", commitCoverage(summary)
          .map(([label, value]) => [label, String(value), typeof value === "number" ? value : summary.commitsWithDuration])]);
      }
      charts.push(
        [
          "Durée par période",
          durations(
            durationTimeline(
              summary.days,
              range,
              options.period === "month",
            ).map(({ start, end, minutes }) => ({
              label: timelineLabel(start, end),
              minutes,
            })),
          ),
        ],
        ["Durée par type de tâche", durations(summary.types)],
        [
          "Sources",
          summary.sources.map(({ label, count, withoutDuration, minutes }) => [
            label,
            count +
              (count === 1 ? " entrée · " : " entrées · ") +
              minutesLabel(minutes) +
              " · sans durée : " +
              withoutDuration,
            count,
          ]),
        ],
        [
          "Statuts",
          summary.statuses.map(({ label, count }) => [
            label,
            String(count),
            count,
          ]),
        ],
      );
    }
    return {
      headers,
      rows,
      links,
      days,
      charts,
      fields: columns.map((c) => c.format || c.field || c.source),
      period: start ? timelineLabel(start, end) + " (UTC)" : "Toutes les dates",
      total: "Total " + scope + " : " + minutesLabel(summary.totalMinutes),
      summary: [
        minutesLabel(summary.totalMinutes),
        String(summary.activeDays),
        String(summary.entryCount),
      ],
      missing: summary.entryCount - summary.withDuration,
      style: options.pdfStyle,
      orientation: options.orientation,
      repeatHeaders: options.repeatHeaders,
    };
  }
  if (format === "md") {
    const minutes = summary.totalMinutes;
    addRow([`Total ${scope} : ${Math.floor(minutes / 60)}h ${minutes % 60}m`]);
  }
  if (options.statistics) {
    addRow(["Statistiques"]);
    for (const [name, value] of [
      ["Entrées", summary.entryCount],
      ["Jours avec entrées", summary.activeDays],
      ["Durée totale (min)", summary.totalMinutes],
      ["Entrées avec une durée renseignée", summary.withDuration],
      ...commitCoverage(summary).map(([label, value]) => ["Git · " + label, value]),
      ...durationTimeline(
        summary.days,
        exportPeriod(options),
        options.period === "month",
      ).map(({ start, end, minutes }) => [
        `Durée · ${timelineLabel(start, end)} (min)`,
        minutes,
      ]),
      ...summary.types.map(({ label, minutes }) => [
        `Type · ${label} (min)`,
        minutes,
      ]),
      ...summary.sources.flatMap(
        ({ label, count, minutes, withoutDuration }) => [
          [`${label} · Entrées`, count],
          [`${label} · Durée (min)`, minutes],
          [`${label} · Sans durée renseignée`, withoutDuration],
        ],
      ),
      ...summary.statuses.map(({ label, count }) => [label, count]),
    ]) {
      addRow(
        format === "csv" && headers.length > 1
          ? [name, String(value)]
          : [`${name} : ${value}`],
      );
    }
  }
  return {
    headers,
    rows,
    links,
    orientation: options.orientation,
    repeatHeaders: options.repeatHeaders,
  };
}

async function exportJournal(format, options) {
  const included = exportEntries(entries, options);
  if (entries.length && !included.length)
    throw new Error(
      "Aucune entrée ne correspond. Modifiez les filtres pour poursuivre.",
    );
  const table = exportReport(format, options, included);
  const title = project.projectName;
  let content = "";
  if (format === "csv") {
    const separator =
      { ",": ",", ";": ";", tab: "\t" }[options.separator] ?? ",";
    content = csv(
      table.headers,
      table.rows.map((row) => table.headers.map((_, index) => row[index])),
      { separator, bom: options.bom !== false },
    );
  } else if (format === "md") {
    content = markdown(title, table.headers, table.rows, table.links, {
      heading: options.heading !== false,
    });
  }
  const path = await invoke("export_file", { format, content, table, title });
  if (path) status(`${exportLabels[format]} exporté : ${path}`);
  return !!path;
}
$("cancel").onclick = () => $("modal").close();
$("add").onclick = actions.add;
$("welcome-open").onclick = () => run(actions.open);
$("welcome-new").onclick = () => run(actions.new);
$("view-options").onclick = () => run(() => configureSelection("journal"));
$("view-reset").onclick = () => {
  view = {};
  $("journal").scrollTop = 0;
  render();
  $("view-options").focus();
};
$("journal-stats").onclick = () => run(actions.stats);
$("journal-help").onclick = () => run(actions.help);
const findBar = $("find-bar");
const query = $("find-query");
let results = [];
let current = -1;

function navigateResults(step) {
  results[current]?.classList.remove("find-current");
  if (!results.length) return;
  current = (current + step + results.length) % results.length;
  const row = results[current];
  row.classList.add("find-current");
  $("find-count").textContent = `${current + 1} / ${results.length}`;
  const hit = [...row.querySelectorAll("mark")].find((el) => el.getClientRects().length);
  (hit ?? row).scrollIntoView({ block: "center", inline: "nearest" });
}

function searchJournal() {
  for (const row of results) {
    row.classList.remove("find-current");
    row.querySelector(".find-excerpt")?.remove();
    for (const mark of row.querySelectorAll("mark"))
      mark.replaceWith(document.createTextNode(mark.textContent));
    row.normalize();
  }
  results = [];
  current = -1;
  const match = journalMatcher(query.value);
  if (match) {
    for (const row of journalRows.values()) {
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      const hits = [];
      while (walker.nextNode()) {
        const text = walker.currentNode;
        if (text.parentElement.closest(".row-actions")) continue;
        const ranges = match(text.data);
        if (ranges.length) hits.push({ text, ranges });
      }
      if (!hits.length) continue;
      results.push(row);
      const summary = row.querySelector(".journal-compact");
      if (!summary.contains(hits[0].text)) {
        const { text, ranges: [[start, end]] } = hits[0];
        const excerpt = node("div", undefined, { class: "find-excerpt" });
        excerpt.append(
          (start > 30 ? "…" : "") + text.data.slice(Math.max(0, start - 30), start),
          node("mark", text.data.slice(start, end)),
          text.data.slice(end, end + 40) + (end + 40 < text.length ? "…" : ""),
        );
        summary.append(excerpt);
      }
      for (const { text, ranges } of hits) {
        const fragment = document.createDocumentFragment();
        let offset = 0;
        for (const [start, end] of ranges) {
          fragment.append(text.data.slice(offset, start), node("mark", text.data.slice(start, end)));
          offset = end;
        }
        fragment.append(text.data.slice(offset));
        text.replaceWith(fragment);
      }
    }
  }
  $("find-prev").disabled = $("find-next").disabled = !results.length;
  $("find-count").textContent = match ? "Aucun résultat" : "";
  navigateResults(1);
}

function closeSearch() {
  findBar.hidden = true;
  $("find").setAttribute("aria-expanded", "false");
  query.value = "";
  searchJournal();
  $("find").focus();
}

$("find").onclick = () => findBar.hidden ? actions.find() : closeSearch();
$("find-close").onclick = closeSearch;
$("find-prev").onclick = () => navigateResults(-1);
$("find-next").onclick = () => navigateResults(1);
query.oninput = searchJournal;
query.onkeydown = (event) => {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    navigateResults(event.shiftKey ? -1 : 1);
  }
};

let zoom = 1;
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.isComposing && !findBar.hidden &&
      !document.querySelector("dialog[open]")) {
    event.preventDefault();
    closeSearch();
    return;
  }
  if (!(event.ctrlKey || event.metaKey)) return;
  if (event.key.toLowerCase() === "f" && !event.shiftKey && !event.altKey &&
      !(event.ctrlKey && event.metaKey)) {
    event.preventDefault();
    actions.find();
    return;
  }
  const key = event.key.toLowerCase();
  const action = {
    n: "new",
    o: "open",
    s: "save",
    r: "refresh",
    e: event.shiftKey ? "csv" : "pdf",
    p: "print",
    ",": event.metaKey ? "preferences" : "github-token",
  }[key];
  if (action) {
    event.preventDefault();
    if (!$("modal").open) run(actions[action]);
  } else if (["+", "=", "-", "0"].includes(key)) {
    event.preventDefault();
    zoom =
      key === "0"
        ? 1
        : Math.max(0.5, Math.min(2, zoom + (key === "-" ? -0.1 : 0.1)));
    document.documentElement.style.fontSize = `${Math.round(zoom * 100)}%`;
  }
});
window.__TAURI__.event.listen("menu-action", (event) => {
  if (actions[event.payload] && !$("modal").open) run(actions[event.payload]);
});
window.__TAURI__.event.listen("project-error", (event) =>
  status(String(event.payload), true),
);
window.__TAURI__.event.listen("project-opened", () =>
  run(async () => accept(await invoke("current_project"))),
);
run(async () => accept(await invoke("initial_project")));
