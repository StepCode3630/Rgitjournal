export const node = (tag, text, attributes = {}) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  return el;
};

export function barChart(title, caption, items, format) {
  const figure = node("figure", undefined, {
    class: "stat-chart",
    "aria-label": title,
  });
  figure.append(
    node("figcaption", title),
    node("p", caption, { class: "chart-caption" }),
  );
  const max = items.reduce((max, item) => Math.max(max, Math.abs(item.value)), 1);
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
      node("span", value + (item.share ? " · " + item.share : ""), { class: "chart-value" }),
    );
    list.append(row);
  }
  figure.append(list);
  return figure;
}

const statisticsDate = new Intl.DateTimeFormat("fr-CH", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

export function timelineLabel(start, end) {
  const first = statisticsDate.format(new Date(start));
  return start === end
    ? first
    : `${first} au ${statisticsDate.format(new Date(end))}`;
}
