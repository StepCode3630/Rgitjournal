use serde_json::{json, Value};
use std::{fs, io::Write, path::Path};

pub type Result<T> = std::result::Result<T, String>;

pub fn parse_date(date: &str) -> Result<chrono::DateTime<chrono::FixedOffset>> {
    // Les anciens formulaires datetime-local enregistraient parfois une date
    // sans fuseau. Comme JavaScript, l’interpréter dans le fuseau de la machine.
    for format in ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S%.f"] {
        if let Ok(local) = chrono::NaiveDateTime::parse_from_str(date, format) {
            use chrono::TimeZone;
            return chrono::Local
                .from_local_datetime(&local)
                .earliest()
                .map(|d| d.fixed_offset())
                .ok_or_else(|| "Date locale inexistante dans le fuseau système".into());
        }
    }
    chrono::DateTime::parse_from_rfc3339(date)
        .or_else(|_| {
            chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
                .map(|d| d.and_hms_opt(0, 0, 0).unwrap().and_utc().fixed_offset())
        })
        .map_err(|_| "Date invalide (ISO 8601 attendue)".into())
}

pub fn validate(p: &Value) -> Result<()> {
    if !p.is_object() || !p["projectName"].is_string() {
        return Err("Projet invalide : nom de projet requis".into());
    }
    if let Some(tags) = p.get("journalTags") {
        crate::tags::validate(tags)?;
    }
    let authors = super::journal::authors(&p["me"]);
    if authors.is_empty()
        || p["me"]
            .as_array()
            .is_some_and(|a| a.iter().any(|v| !v.is_string()))
        || !p["exceptions"].is_array()
        || p["columns"].as_array().is_none_or(Vec::is_empty)
    {
        return Err("Projet invalide : auteurs, colonnes et exceptions requis".into());
    }
    if let Some(date) = p["journalStartDate"].as_str() {
        parse_date(date)?;
    } else if !p["journalStartDate"].is_null() {
        return Err("Date de début invalide".into());
    }
    for column in p["columns"].as_array().unwrap() {
        if !column["label"].is_string() || !column["source"].is_string() {
            return Err("Chaque colonne doit définir label et source".into());
        }
    }
    for exception in p["exceptions"].as_array().unwrap() {
        if !exception.is_object() {
            return Err("Exception invalide".into());
        }
        if exception["excluded"] != true
            && ["commitless", "commitpatch"].contains(&exception["type"].as_str().unwrap_or(""))
        {
            parse_date(
                exception["date"]
                    .as_str()
                    .ok_or("Date de l’entrée requise")?,
            )?;
        }
    }
    Ok(())
}

pub fn load(path: &Path) -> Result<Value> {
    let data = fs::read(path).map_err(|e| format!("Lecture du projet : {e}"))?;
    let mut p: Value =
        serde_json::from_slice(&data).map_err(|e| format!("JSON du projet invalide : {e}"))?;
    // Les projets antérieurs aux colonnes configurables utilisent le tableau
    // standard. Migration en mémoire uniquement : ouvrir ne réécrit pas le fichier.
    if p.is_object() && p.get("columns").is_none() {
        p["columns"] = new_project()["columns"].clone();
    }
    validate(&p)?;
    Ok(p)
}

/// Le temporaire est placé sur le même système de fichiers. Persist remplace
/// atomiquement la destination, également sous Windows ; Drop nettoie un échec.
pub fn atomic_write(path: &Path, data: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut f = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    if let Ok(meta) = fs::metadata(path) {
        f.as_file()
            .set_permissions(meta.permissions())
            .map_err(|e| e.to_string())?;
    }
    f.write_all(data)
        .and_then(|_| f.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    f.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
}

pub fn save(path: &Path, p: &Value) -> Result<()> {
    validate(p)?;
    atomic_write(
        path,
        &serde_json::to_vec_pretty(p).map_err(|e| e.to_string())?,
    )
}

pub fn new_project() -> Value {
    json!({"projectName":"", "me":"", "journalStartDate":null, "columns":[
        {"label":"Date","source":"date","format":"date","field":"date"},
        {"label":"Tâche","source":"name","field":"name"},
        {"label":"Description","source":"description","field":"description"},
        {"label":"Durée","source":"duration","format":"duration","field":"duration"},
        {"label":"Statut","source":"status","format":"badge","field":"status"},
        {"label":"Auteur","source":"author"}], "exceptions":[]})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn electron_format_roundtrip_preserves_field_order_and_custom_data() {
        // JSON.stringify(project, null, 2), comme le gestionnaire Electron de main.
        let original = r#"{
  "projectName": "Projet éà",
  "me": "Alice",
  "journalStartDate": "2026-01-01",
  "columns": [
    {
      "label": "Durée",
      "source": "duration",
      "format": "duration",
      "field": "duration"
    }
  ],
  "exceptions": [
    {
      "id": "manuel",
      "type": "commitless",
      "author": "Alice",
      "date": "2026-01-02T12:00:00.000Z",
      "name": "Réunion",
      "duration": 30,
      "custom": {
        "z": 1,
        "a": 2
      }
    },
    {
      "sha": "abc123",
      "excluded": true
    }
  ],
  "custom": {
    "z": 1,
    "a": 2
  }
}"#;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("electron.gitj");
        fs::write(&path, original).unwrap();
        let p = load(&path).unwrap();
        save(&path, &p).unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), original);
    }

    #[test]
    fn new_project_uses_electron_field_order() {
        let p = new_project();
        assert_eq!(
            p.as_object()
                .unwrap()
                .keys()
                .map(String::as_str)
                .collect::<Vec<_>>(),
            [
                "projectName",
                "me",
                "journalStartDate",
                "columns",
                "exceptions"
            ]
        );
        assert_eq!(
            p["columns"][0]
                .as_object()
                .unwrap()
                .keys()
                .map(String::as_str)
                .collect::<Vec<_>>(),
            ["label", "source", "format", "field"]
        );
    }

    #[test]
    fn legacy_project_without_columns_opens_without_rewriting_original() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ancien.gitj");
        let original = br#"{"repoUrl":"https://example.invalid/old/repo","projectName":"Ancien","branch":"old","me":"Alice","journalStartDate":null,"exceptions":[{"id":"manual","type":"commitless","author":"Alice","date":"2026-01-02T12:00:00Z","name":"Meeting","duration":30}]}"#;
        fs::write(&path, original).unwrap();
        let p = load(&path).unwrap();
        assert_eq!(fs::read(&path).unwrap(), original);
        assert_eq!(p["columns"], new_project()["columns"]);
        let before: Value = serde_json::from_slice(original).unwrap();
        for (key, value) in before.as_object().unwrap() {
            assert_eq!(&p[key], value);
        }
        save(&path, &p).unwrap();
        assert_eq!(load(&path).unwrap(), p);
    }

    #[test]
    fn legacy_datetime_local_is_accepted_and_preserved() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("date-locale.gitj");
        for date in ["2026-01-02T12:34", "2026-01-02T12:34:56.789"] {
            let mut p = new_project();
            p["me"] = json!("Alice");
            p["exceptions"] = json!([{
                "type":"commitless", "id":"manual", "date":date, "duration":30
            }]);
            save(&path, &p).unwrap();
            assert_eq!(load(&path).unwrap()["exceptions"][0]["date"], date);
            assert_eq!(
                parse_date(date).unwrap().naive_local(),
                chrono::NaiveDateTime::parse_from_str(date, "%Y-%m-%dT%H:%M:%S%.f")
                    .or_else(|_| chrono::NaiveDateTime::parse_from_str(date, "%Y-%m-%dT%H:%M"))
                    .unwrap()
            );
        }
        assert!(parse_date("2026-02-30T12:34").is_err());
    }

    #[test]
    fn explicit_invalid_columns_are_not_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("invalide.gitj");
        for columns in [json!(null), json!([]), json!("invalid")] {
            let mut p = new_project();
            p["me"] = json!("Alice");
            p["columns"] = columns;
            fs::write(&path, serde_json::to_vec(&p).unwrap()).unwrap();
            assert!(load(&path).is_err());
        }
    }
    #[test]
    fn roundtrip_preserves_unknown_fields_and_replaces_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("projet é & '.gitj");
        let mut p = new_project();
        p["me"] = json!(["Zoé"]);
        p["custom"] = json!({"a":42});
        save(&path, &p).unwrap();
        p["projectName"] = json!("Nouveau");
        save(&path, &p).unwrap();
        assert_eq!(load(&path).unwrap(), p);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn existing_documented_project_and_date_only_start_are_supported() {
        let project: Value =
            serde_json::from_str(include_str!("../../../doc/gitjournal.gitj")).unwrap();
        validate(&project).unwrap();
        assert_eq!(
            parse_date("2026-01-01").unwrap().to_rfc3339(),
            "2026-01-01T00:00:00+00:00"
        );
    }
}
