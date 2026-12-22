use crate::{parse_metadata, project::Result, re, tags};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

pub fn authors(v: &Value) -> Vec<String> {
    match v {
        Value::String(s) => vec![s.clone()],
        Value::Array(a) => a
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
        _ => vec![],
    }
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect()
}

pub fn git(repo: &Path, args: &[String]) -> Result<String> {
    let out = crate::background_command("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .map_err(|e| format!("Impossible de lancer Git : {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "Erreur Git : {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

pub fn groom(message: &str) -> Value {
    parse_commit(message, false)
}

fn parse_commit(message: &str, extended: bool) -> Value {
    // En historique complet, ne pas confondre les références de tickets avec des minutes.
    static META: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        re(
            r"(?i)\[(?:[0-9]+h(?:[0-9]+m?)?|[0-9]+m|[0-9]+)(?:[ \t]+[a-z][a-z0-9_]*)?\](?:[ \t]*\[[0-9]+\])?(?:[ \t]*\[(?:done|wip)\])?|\[(?:done|wip)\]",
        )
    });
    let mut declared = !extended;
    let message = tags::strip_markers(message);
    let lines: Vec<_> = message
        .split('\n')
        .filter(|s| !s.trim().is_empty())
        .collect();
    let mut name = lines.first().copied().unwrap_or("").to_owned();
    let mut description: Vec<String> = lines.iter().skip(1).map(|s| (*s).to_owned()).collect();
    let mut metadata = crate::Metadata::default();
    for (i, line) in lines.iter().enumerate() {
        if extended {
            let Some(hit) = META.find(line) else { continue };
            let raw = hit.as_str();
            metadata = parse_metadata(raw);
            declared = raw.as_bytes()[1].is_ascii_digit();
            let rest = format!(
                "{} {}",
                line[..hit.start()].trim_end(),
                line[hit.end()..].trim_start()
            )
            .trim()
            .to_owned();
            if i == 0 {
                name = rest;
            } else {
                description[i - 1] = rest;
                description.retain(|s| !s.is_empty());
            }
            break;
        }
        let m = parse_metadata(line);
        if m.duration > 0 || !m.status.is_empty() {
            metadata = m;
            let brackets = re(r"\[([^\r\n\u{2028}\u{2029}]*?)\]");
            let contents: Vec<_> = brackets.captures_iter(line).collect();
            let compact = contents.len() == 1
                && re(r"(?i)[0-9]+[hm]|^[0-9]+\s+(?-u:[a-z][a-z0-9_]*)$").is_match(&contents[0][1]);
            let stripped = if compact {
                re(r"\s*\[[^\r\n\u{2028}\u{2029}]*?\]\s*")
                    .replacen(line, 1, " ")
                    .trim()
                    .to_owned()
            } else {
                re(r"\s*\[[^\r\n\u{2028}\u{2029}]*?\]")
                    .replace_all(line, "")
                    .trim()
                    .to_owned()
            };
            if i == 0 {
                name = stripped;
            } else {
                description[i - 1] = stripped;
                description.retain(|s| !s.is_empty());
            }
            break;
        }
    }
    if name.is_empty() {
        name = message.split('\n').next().unwrap_or("").to_owned();
    }
    json!({"name":name,"description":description.join("\n"),"duration":declared.then_some(metadata.duration),"status":metadata.status})
}

pub fn remote(repo: &Path) -> String {
    let raw = git(repo, &["remote".into(), "get-url".into(), "origin".into()]).unwrap_or_default();
    normalize_remote(&raw)
}

pub fn normalize_remote(raw: &str) -> String {
    let raw = raw.trim();
    let ssh = re(r"^git@([^:]+):(.+)$");
    let url = if let Some(c) = ssh.captures(raw) {
        format!("https://{}/{}", &c[1], &c[2])
    } else if let Ok(url) = reqwest::Url::parse(raw) {
        if url.scheme() == "ssh" {
            format!("https://{}{}", url.host_str().unwrap_or(""), url.path())
        } else {
            raw.to_owned()
        }
    } else {
        return String::new();
    };
    let Ok(mut url) = reqwest::Url::parse(&url) else {
        return String::new();
    };
    if !["http", "https"].contains(&url.scheme()) || url.host_str().is_none() {
        return String::new();
    };
    let _ = url.set_username("");
    let _ = url.set_password(None);
    url.set_query(None);
    url.set_fragment(None);
    let path = url
        .path()
        .trim_end_matches('/')
        .trim_end_matches(".git")
        .to_owned();
    if path.is_empty() {
        return String::new();
    }
    url.set_path(&path);
    url.to_string().trim_end_matches('/').to_owned()
}

fn commit_prefix(base: &str) -> String {
    let Ok(url) = reqwest::Url::parse(base) else {
        return String::new();
    };
    let host = url.host_str().unwrap_or("");
    let route = if host == "bitbucket.org" {
        "commits"
    } else if host == "gitlab.com" || host.starts_with("gitlab.") {
        "-/commit"
    } else {
        // GitHub, Codeberg, Gitea et Forgejo.
        "commit"
    };
    format!("{base}/{route}/")
}

// Use local remote-tracking refs only. A different remote (such as a fork)
// cannot establish that the commit exists at the selected web URL.
fn published_commits(repo: &Path, base: &str) -> Result<HashSet<String>> {
    if base.is_empty() {
        return Ok(HashSet::new());
    }
    let remotes = git(repo, &["remote".into()])?;
    let mut args = vec!["rev-list".into()];
    for name in remotes.lines() {
        let url = git(repo, &["remote".into(), "get-url".into(), name.into()]).unwrap_or_default();
        if normalize_remote(&url) == base {
            args.push(format!("--remotes={name}"));
        }
    }
    if args.len() == 1 {
        return Ok(HashSet::new());
    }
    Ok(git(repo, &args)?.lines().map(str::to_owned).collect())
}

pub fn apply_exceptions(entries: Vec<Value>, exceptions: &[Value]) -> Vec<Value> {
    let key = |v: &Value| {
        v["sha"]
            .as_str()
            .or(v["id"].as_str())
            .unwrap_or("")
            .trim()
            .to_lowercase()
    };
    let mut all = Vec::new();
    for e in entries {
        if exceptions
            .iter()
            .any(|x| x["excluded"] == true && key(x) == key(&e))
        {
            continue;
        }
        if let Some(x) = exceptions.iter().rev().find(|x| key(x) == key(&e)) {
            let mut patched = json!({"source":e["source"],"branch":e["branch"]});
            if let Some(obj) = x.as_object() {
                patched.as_object_mut().unwrap().extend(obj.clone());
            }
            all.push(patched);
        } else {
            all.push(e);
        }
    }
    for x in exceptions.iter().filter(|x| x["type"] == "commitless") {
        let mut x = x.clone();
        x["source"] = json!("manual");
        all.push(x);
    }
    all
}

pub fn collect_local(repo: &Path, project: &Value) -> Result<Value> {
    // Validate the repository before log: an empty history is not a command failure.
    git(repo, &["rev-parse".into(), "--git-dir".into()])?;
    let head = match git(
        repo,
        &["symbolic-ref".into(), "--quiet".into(), "HEAD".into()],
    ) {
        Ok(reference) => {
            json!({"branch": reference.trim().strip_prefix("refs/heads/").unwrap_or(reference.trim())})
        }
        Err(_) => git(
            repo,
            &[
                "rev-parse".into(),
                "--short".into(),
                "--verify".into(),
                "HEAD".into(),
            ],
        )
        .map_or(Value::Null, |commit| json!({"detached": commit.trim()})),
    };
    let mut args: Vec<String> = [
        "log",
        "--exclude=refs/tags/*",
        "--exclude=refs/stash",
        "--all",
        "--source",
        "--date=iso-strict",
        "--format=format:%H%x1e%an%x1e%ad%x1e%S%x1e%B%x1d",
    ]
    .iter()
    .map(|s| (*s).into())
    .collect();
    if let Some(since) = project["journalStartDate"].as_str() {
        args.push(format!("--after={since}"));
    }
    let raw_users = git(repo, &args)?;
    let users: std::collections::BTreeSet<_> = raw_users
        .split('\u{1d}')
        .filter_map(|r| r.trim().split('\u{1e}').nth(1))
        .map(str::to_owned)
        .collect();
    let raw = if project["includeAllAuthors"] == true {
        raw_users
    } else {
        for author in authors(&project["me"]) {
            args.push(format!("--author={author}"));
        }
        git(repo, &args)?
    };
    let base = remote(repo);
    let configured = normalize_remote(project["repoUrl"].as_str().unwrap_or(""));
    let destination = if configured.is_empty() {
        &base
    } else {
        &configured
    };
    let prefix = commit_prefix(destination);
    let published = published_commits(repo, destination)?;
    let mut seen = HashSet::new();
    let tags_enabled = tags::enabled(project);
    let mut automatic_tags = HashMap::new();
    let mut entries = Vec::new();
    let mut count = 0;
    let extended = project["includeUntimedCommits"] == true;
    let mut with_metadata = 0;
    let mut without_duration = 0;
    let branch_prefix = re(r"^refs/(?:heads|tags)/|^refs/remotes/[^/]+/");
    for record in raw.split('\u{1d}') {
        let fields: Vec<_> = record.trim().splitn(5, '\u{1e}').collect();
        if fields.len() != 5 || !seen.insert(fields[0]) {
            continue;
        }
        count += 1;
        if project["includeBots"] != true && fields[1].ends_with("[bot]") {
            continue;
        }
        let mut e = parse_commit(fields[4].trim(), extended);
        if !extended && e["duration"] == 0 {
            without_duration += 1;
            continue;
        }
        if e["duration"].is_number() {
            with_metadata += 1;
        }
        let branch = branch_prefix.replace(fields[3], "").into_owned();
        e["sha"] = json!(fields[0]);
        e["author"] = json!(fields[1]);
        e["date"] = json!(fields[2]);
        e["source"] = json!("commit");
        e["branch"] = json!(branch);
        if tags_enabled {
            if let Some(id) = tags::from_message(project, fields[4]) {
                automatic_tags.insert(fields[0], id);
            }
        }
        entries.push(e);
    }
    let exceptions = project["exceptions"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let after_exclusions = entries
        .iter()
        .filter(|e| {
            !exceptions.iter().any(|x| {
                x["excluded"] == true
                    && x["sha"]
                        .as_str()
                        .unwrap_or("")
                        .trim()
                        .eq_ignore_ascii_case(e["sha"].as_str().unwrap_or(""))
            })
        })
        .count();
    let manual = exceptions
        .iter()
        .filter(|x| x["type"] == "commitless")
        .count();
    let mut entries = apply_exceptions(entries, &exceptions);
    for entry in &mut entries {
        if entry["source"] == "commit" {
            let url = entry["sha"]
                .as_str()
                .map(|sha| sha.trim().to_ascii_lowercase())
                .filter(|sha| !prefix.is_empty() && published.contains(sha))
                .map_or_else(String::new, |sha| format!("{prefix}{sha}"));
            entry["url"] = json!(url);
        }
    }
    if tags_enabled {
        let assignments = &project["journalTags"]["assignments"];
        for entry in &mut entries {
            let Some(key) = tags::entry_key(entry) else {
                continue;
            };
            let automatic = entry["sha"]
                .as_str()
                .and_then(|sha| automatic_tags.get(sha))
                .copied();
            let selected = assignments.get(&key).map_or(automatic, Value::as_str);
            if let Some((id, label)) =
                selected.and_then(|id| tags::label(project, id).map(|label| (id, label)))
            {
                entry["journalTagId"] = json!(id);
                entry["journalTagLabel"] = json!(label);
            }
        }
    }
    Ok(
        json!({"stats":{"gitUsers":users,"fromUser":count,"withMetadata":with_metadata,"withoutDuration":without_duration,"afterExclusions":after_exclusions,"manualEntries":manual,"total":entries.len(),"issueComments":0,"issuesError":null},"entries":entries,"remoteBaseUrl":base,"head":head}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remote_links_support_ssh_and_never_contain_credentials() {
        for input in [
            "git@GitHub.com:owner/repo.git",
            "ssh://git@github.com/owner/repo.git",
            "https://user:synthetic@github.com/owner/repo.git?token=synthetic",
        ] {
            assert_eq!(normalize_remote(input), "https://github.com/owner/repo");
        }
        assert_eq!(normalize_remote("/local/repository"), "");
    }
    #[test]
    fn web_routes_follow_the_host() {
        for (host, route) in [
            ("github.com", "commit"),
            ("gitlab.com", "-/commit"),
            ("gitlab.example.org", "-/commit"),
            ("bitbucket.org", "commits"),
            ("codeberg.org", "commit"),
            ("gitea.example.org", "commit"),
        ] {
            let base = format!("https://{host}/group/repo");
            assert_eq!(commit_prefix(&base), format!("{base}/{route}/"));
        }
    }
    #[test]
    fn groom_text_and_first_metadata() {
        assert_eq!(
            groom("Title\n[30m done] descriptive\n[1h wip]"),
            json!({"name":"Title","description":"descriptive\n[1h wip]","duration":30,"status":"done"})
        );
    }
    #[test]
    fn empty_and_invalid_repository() {
        let dir = tempfile::tempdir().unwrap();
        let run_git = |args: &[&str]| {
            git(
                dir.path(),
                &args.iter().map(|arg| (*arg).into()).collect::<Vec<_>>(),
            )
            .unwrap()
        };
        let error = collect_local(dir.path(), &json!({})).unwrap_err();
        assert!(!error.strip_prefix("Erreur Git : ").unwrap().is_empty());
        run_git(&["init", "-q", "-b", "travail/notes"]);
        let data = collect_local(dir.path(), &json!({})).unwrap();
        assert_eq!(data["entries"], json!([]));
        assert_eq!(data["head"]["branch"], "travail/notes");

        run_git(&[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.hooksPath=.",
            "commit",
            "--allow-empty",
            "-qm",
            "Initial",
        ]);
        run_git(&["switch", "-q", "--detach"]);
        let commit = run_git(&["rev-parse", "--short", "HEAD"]);
        assert_eq!(
            collect_local(dir.path(), &json!({})).unwrap()["head"],
            json!({"detached": commit.trim()})
        );
    }
    #[test]
    fn patches_replace_and_manual_entries_survive() {
        let e = vec![json!({"sha":"AAA","source":"commit","branch":"main","name":"old"})];
        let x = vec![
            json!({"sha":"aaa","name":"new"}),
            json!({"type":"commitless","name":"manual"}),
        ];
        let r = apply_exceptions(e, &x);
        assert_eq!(r[0]["name"], "new");
        assert_eq!(r[0]["branch"], "main");
        assert_eq!(r[1]["source"], "manual");
    }
}
