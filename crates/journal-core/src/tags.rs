use crate::{project::Result, re};
use serde_json::Value;
use std::{collections::HashSet, sync::LazyLock};

fn key(value: &str) -> String {
    value.trim().to_lowercase()
}

pub fn enabled(project: &Value) -> bool {
    project["journalTags"]["enabled"] == true
}

pub fn validate(settings: &Value) -> Result<()> {
    let definitions = settings["definitions"]
        .as_array()
        .ok_or("La liste des tags est invalide")?;
    let assignments = settings["assignments"]
        .as_object()
        .ok_or("Les affectations de tags sont invalides")?;
    if !settings["enabled"].is_boolean() {
        return Err("L’activation des tags est invalide".into());
    }
    let mut ids = HashSet::new();
    let mut labels = HashSet::new();
    for tag in definitions {
        let id = tag["id"].as_str().ok_or("Identifiant de tag requis")?;
        if !id.starts_with("tag-") || id.len() == 4 || !ids.insert(id) {
            return Err("Identifiant de tag invalide ou déjà utilisé".into());
        }
        let aliases = tag["aliases"].as_array().ok_or("Alias de tag invalides")?;
        for value in std::iter::once(&tag["name"]).chain(aliases) {
            let label = value.as_str().ok_or("Nom ou alias de tag invalide")?;
            if label.trim().is_empty()
                || label.contains([',', ';', '[', ']'])
                || label.chars().any(char::is_control)
            {
                return Err("Les noms et alias de tags doivent être non vides et sans virgule, point-virgule ou crochet".into());
            }
            if !labels.insert(key(label)) {
                return Err(format!("Nom ou alias de tag déjà utilisé : {label}"));
            }
        }
    }
    if assignments
        .values()
        .any(|v| !v.is_null() && !v.as_str().is_some_and(|id| ids.contains(id)))
    {
        return Err("Une affectation référence un tag inconnu".into());
    }
    Ok(())
}

pub fn label<'a>(project: &'a Value, id: &str) -> Option<&'a str> {
    project["journalTags"]["definitions"]
        .as_array()?
        .iter()
        .find(|tag| tag["id"] == id)?["name"]
        .as_str()
}

static MARKER: LazyLock<regex::Regex> =
    LazyLock::new(|| re(r"\[\[([^\[\]\r\n\u{2028}\u{2029}]*)\]\]"));

/// Les doubles crochets sont réservés aux tags et exclus du parseur de durée/statut.
pub fn strip_markers(message: &str) -> std::borrow::Cow<'_, str> {
    MARKER.replace_all(message, "")
}

pub fn from_message<'a>(project: &'a Value, message: &str) -> Option<&'a str> {
    let definitions = project["journalTags"]["definitions"].as_array()?;
    let mut selected = None;
    for capture in MARKER.captures_iter(message) {
        let token = key(&capture[1]);
        let id = definitions
            .iter()
            .find(|tag| {
                std::iter::once(&tag["name"])
                    .chain(tag["aliases"].as_array().into_iter().flatten())
                    .filter_map(Value::as_str)
                    .any(|label| key(label) == token)
            })
            .and_then(|tag| tag["id"].as_str());
        if let Some(id) = id {
            if selected.is_some_and(|previous| previous != id) {
                return None;
            }
            selected = Some(id);
        }
    }
    selected
}

pub fn entry_key(entry: &Value) -> Option<String> {
    if let Some(sha) = entry["sha"].as_str() {
        return Some(format!("commit:{}", sha.trim().to_ascii_lowercase()));
    }
    entry["id"].as_str().map(|id| format!("entry:{id}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn aliases_are_case_insensitive_and_distinct_tags_are_ambiguous() {
        let project = json!({"journalTags":{"enabled":true,"assignments":{},"definitions":[
            {"id":"tag-tests","name":"Tests","aliases":["t"]},
            {"id":"tag-code","name":"Code","aliases":["c"]}
        ]}});
        assert_eq!(
            from_message(&project, "[45][DONE] [[T]] [[tests]] [[unknown]]"),
            Some("tag-tests")
        );
        assert_eq!(from_message(&project, "[[t]] [[Code]]"), None);
        assert_eq!(from_message(&project, "[[unknown]]"), None);
        assert!(validate(&project["journalTags"]).is_ok());
        let mut duplicate = project;
        duplicate["journalTags"]["definitions"][1]["aliases"] = json!(["T"]);
        assert!(validate(&duplicate["journalTags"]).is_err());
    }
}
