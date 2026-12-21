// Comparaison de comportements réels sur un dépôt synthétique isolé.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { collectEntries } from "../src/server/lib/journal-generator.js";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitjournal-parity-"));
const git = (...args) =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
try {
  git("init", "-q", "-b", "main");
  const commit = (author, date, message) => {
    execFileSync(
      "git",
      [
        "-C",
        dir,
        "-c",
        "core.hooksPath=" + dir,
        "-c",
        "commit.gpgsign=false",
        "-c",
        "user.name=" + author,
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "--allow-empty",
        "-m",
        message,
      ],
      {
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        },
        stdio: "pipe",
      },
    );
    return git("rev-parse", "HEAD");
  };
  commit("Alice", "2020-01-01T10:00:00Z", "Ancien [1h]");
  const patched = commit(
    "Alice",
    "2026-02-01T10:00:00Z",
    "Titre éà [30m done] [[T]]\nTexte <script>data</script>",
  );
  const excluded = commit("Zoé", "2026-02-02T10:00:00Z", "Exclu [45m]");
  commit("Alice", "2026-02-03T10:00:00Z", "Sans durée");
  commit("robot[bot]", "2026-02-04T10:00:00Z", "Bot [2h]");
  git("checkout", "-q", "-b", "autre");
  const onBranch = commit(
    "Zoé",
    "2026-02-05T10:00:00+02:00",
    "Branche\n[1][30][WIP] [[t]] texte conservé",
  );
  git("checkout", "-q", "main");
  git("remote", "add", "origin", "git@github.com:example/parity.git");
  git("remote", "add", "elsewhere", "git@gitlab.com:example/parity.git");
  git("update-ref", "refs/remotes/origin/main", patched);
  git("update-ref", "refs/remotes/elsewhere/work", onBranch);
  const project = {
    projectName: "Parité synthétique",
    me: ["Alice", "Zoé"],
    journalStartDate: "2026-01-01",
    columns: [{ source: "name", label: "Tâche" }],
    exceptions: [
      {
        sha: patched,
        type: "commitpatch",
        id: "patch",
        name: "Corrigé",
        date: "2026-02-01T10:00:00Z",
        duration: 25,
      },
      { sha: excluded, excluded: true },
      {
        type: "commitless",
        id: "manual",
        name: "Manuel",
        date: "2026-02-06T10:00:00Z",
        duration: 15,
      },
    ],
  };
  const file = path.join(dir, "projet.gitj");
  fs.writeFileSync(file, JSON.stringify(project));
  const expected = await collectEntries({ project, repoPath: dir });
  const executable = path.resolve(
    "crates/journal-core/target/debug/examples/snapshot" +
      (process.platform === "win32" ? ".exe" : ""),
  );
  const actual = JSON.parse(
    execFileSync(executable, [dir, file], { encoding: "utf8" }),
  );
  const withoutUrl = ({ url, ...entry }) => entry;
  for (const all of [false, true]) {
    const options = { ...project, me: ["Alice"], includeUntimedCommits: true,
      includeAllAuthors: all, includeBots: all };
    fs.writeFileSync(file, JSON.stringify(options));
    const history = JSON.parse(execFileSync(executable, [dir, file], { encoding: "utf8" }));
    const js = await collectEntries({ project: options, repoPath: dir });
    assert.deepEqual(history.entries.map(withoutUrl), js.entries.map(withoutUrl));
    assert.equal(history.entries.find(e => e.name === "Sans durée").duration, null);
    assert.equal(history.entries.some(e => e.name === "Bot"), all);
    assert.equal(history.entries.some(e => e.sha === onBranch), all);
    assert.equal(history.stats.withMetadata, js.stats.withMetadata);
    assert.equal(history.stats.withoutDuration, 0);
  }
  fs.writeFileSync(file, JSON.stringify(project));
  assert.deepEqual(
    actual.entries.map(withoutUrl),
    expected.entries.map(withoutUrl),
  );
  assert.equal(
    actual.entries.find((e) => e.sha === patched).url,
    "https://github.com/example/parity/commit/" + patched,
  );
  assert.equal(actual.entries.find((e) => e.sha === onBranch).url, "");
  git("update-ref", "refs/remotes/origin/work", onBranch);
  const afterPush = JSON.parse(
    execFileSync(executable, [dir, file], { encoding: "utf8" }),
  );
  assert.equal(
    afterPush.entries.find((e) => e.sha === onBranch).url,
    "https://github.com/example/parity/commit/" + onBranch,
  );
  git("update-ref", "-d", "refs/remotes/origin/work");
  expected.stats.gitUsers.sort();
  actual.stats.gitUsers.sort();
  const { withoutDuration, ...parityStats } = actual.stats;
  assert.equal(withoutDuration, 1);
  assert.deepEqual(parityStats, expected.stats);
  assert.equal(actual.remoteBaseUrl, expected.remoteBaseUrl);
  // Ancien projet situé sous doc/Journal : aucune colonne, ancien repoUrl et
  // branche obsolète. Les commits viennent toujours du dépôt local contenant le fichier.
  const nestedDirectory = path.join(dir, "doc", "Journal é");
  fs.mkdirSync(nestedDirectory, { recursive: true });
  const nestedFile = path.join(nestedDirectory, "ancien.gitj");
  const { columns, ...legacy } = project;
  legacy.repoUrl = "https://example.invalid/never-contact-this-repository";
  legacy.branch = "nonexistent-branch";
  const original = JSON.stringify(legacy, null, 2);
  fs.writeFileSync(nestedFile, original);
  const nested = JSON.parse(
    execFileSync(executable, [nestedDirectory, nestedFile], {
      encoding: "utf8",
    }),
  );
  assert.deepEqual(nested, {
    ...actual,
    entries: actual.entries.map((entry) =>
      entry.source === "commit" ? { ...entry, url: "" } : entry,
    ),
  });
  assert.equal(fs.readFileSync(nestedFile, "utf8"), original);
  fs.writeFileSync(
    file,
    JSON.stringify({
      ...project,
      repoUrl: "https://gitlab.com/example/parity",
    }),
  );
  const gitlab = JSON.parse(
    execFileSync(executable, [dir, file], { encoding: "utf8" }),
  );
  assert.equal(
    gitlab.entries.find((e) => e.sha === onBranch).url,
    "https://gitlab.com/example/parity/-/commit/" + onBranch,
  );
  const journalTags = {
    enabled: true,
    definitions: [
      { id: "tag-tests", name: "Tests", aliases: ["t"] },
      { id: "tag-code", name: "Code", aliases: ["c"] },
    ],
    assignments: {
      ["commit:" + patched]: "tag-code",
      "entry:manual": "tag-tests",
    },
  };
  fs.writeFileSync(file, JSON.stringify({ ...project, journalTags }));
  const tagged = JSON.parse(
    execFileSync(executable, [dir, file], { encoding: "utf8" }),
  );
  assert.equal(
    tagged.entries.find((e) => e.sha === patched).journalTagLabel,
    "Code",
  );
  assert.equal(
    tagged.entries.find((e) => e.sha === onBranch).journalTagLabel,
    "Tests",
  );
  assert.equal(
    tagged.entries.find((e) => e.id === "manual").journalTagLabel,
    "Tests",
  );
  assert.deepEqual(
    tagged.entries.map(({ journalTagId, journalTagLabel, ...e }) => e),
    actual.entries,
  );
  journalTags.assignments["commit:" + onBranch] = null;
  fs.writeFileSync(file, JSON.stringify({ ...project, journalTags }));
  const cleared = JSON.parse(
    execFileSync(executable, [dir, file], { encoding: "utf8" }),
  );
  assert.equal(
    cleared.entries.find((e) => e.sha === onBranch).journalTagId,
    undefined,
  );
  journalTags.enabled = false;
  fs.writeFileSync(file, JSON.stringify({ ...project, journalTags }));
  assert.deepEqual(
    JSON.parse(execFileSync(executable, [dir, file], { encoding: "utf8" })),
    actual,
  );
  commit("Alice", "2026-03-01T12:00:00Z", "[FIX] [PROJ-123] Test [WIP]");
  commit("Alice", "2026-03-02T12:00:00Z", "[CI] Zéro [0m done]");
  const extended = { ...project, includeUntimedCommits: true };
  fs.writeFileSync(file, JSON.stringify(extended));
  const history = JSON.parse(execFileSync(executable, [dir, file], { encoding: "utf8" }));
  const js = await collectEntries({ project: extended, repoPath: dir });
  assert.deepEqual(history.entries.map(withoutUrl), js.entries.map(withoutUrl));
  const pending = history.entries.find(e => e.name === "[FIX] [PROJ-123] Test");
  assert.equal(pending.status, "WIP");
  assert.equal(pending.duration, null);
  assert.equal(history.entries.find(e => e.name === "[CI] Zéro").duration, 0);
  console.log(
    "Parité Git JS/Rust validée : branches, auteurs, date, parsing, exclusions, modifications, entrées manuelles, statistiques et ancien projet dans un sous-dossier.",
  );
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
