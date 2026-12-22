use gitjournal_core::project::Result;
use printpdf::*;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

struct Fonts {
    fonts: Vec<(ParsedFont, FontId)>,
    indices: HashMap<char, usize>,
    primary_face: ttf_parser::Face<'static>,
}
impl Fonts {
    fn load(doc: &mut PdfDocument, text: &str) -> Result<Self> {
        let bytes = include_bytes!("../fonts/NotoSans-Regular.ttf");
        let primary =
            ParsedFont::from_bytes(bytes, 0, &mut Vec::new()).ok_or("Police PDF invalide")?;
        let id = doc.add_font(&primary);
        let mut fonts = Self {
            fonts: vec![(primary, id)],
            indices: HashMap::new(),
            primary_face: ttf_parser::Face::parse(bytes, 0).map_err(|_| "Police PDF invalide")?,
        };
        let mut missing: HashSet<char> = text
            .chars()
            .filter(|c| !c.is_control() && fonts.fonts[0].0.lookup_glyph_index(*c as u32).is_none())
            .collect();
        if !missing.is_empty() {
            let mut db = fontdb::Database::new();
            db.load_system_fonts();
            for face in db.faces() {
                let covers = db
                    .with_face_data(face.id, |bytes, index| {
                        ttf_parser::Face::parse(bytes, index)
                            .ok()
                            .is_some_and(|f| missing.iter().any(|c| f.glyph_index(*c).is_some()))
                    })
                    .unwrap_or(false);
                if !covers {
                    continue;
                }
                if let Some(Some(font)) = db.with_face_data(face.id, |bytes, index| {
                    ParsedFont::from_bytes(bytes, index as usize, &mut Vec::new())
                }) {
                    let covered: Vec<_> = missing
                        .iter()
                        .copied()
                        .filter(|c| font.lookup_glyph_index(*c as u32).is_some())
                        .collect();
                    if covered.is_empty() {
                        continue;
                    }
                    let idx = fonts.fonts.len();
                    let id = doc.add_font(&font);
                    fonts.fonts.push((font, id));
                    for c in covered {
                        fonts.indices.insert(c, idx);
                        missing.remove(&c);
                    }
                    if missing.is_empty() {
                        break;
                    }
                }
            }
        }
        if !missing.is_empty() {
            return Err("Une police nécessaire au texte du PDF est absente. Installez une police couvrant ces caractères, ou utilisez Imprimer pour le rendu système.".into());
        }
        Ok(fonts)
    }
    fn index(&self, c: char) -> usize {
        self.indices.get(&c).copied().unwrap_or(0)
    }
    fn width(&self, c: char, size: f32) -> f32 {
        // printpdf omet les avances des glyphes sans contour, dont les espaces.
        if self.index(c) == 0 {
            let face = &self.primary_face;
            return face
                .glyph_index(c)
                .and_then(|g| face.glyph_hor_advance(g))
                .map_or(0., |w| w as f32 * size / face.units_per_em() as f32);
        }
        let f = &self.fonts[self.index(c)].0;
        f.lookup_glyph_index(c as u32).map_or(0., |g| {
            f.get_horizontal_advance(g) as f32 / f.font_metrics.units_per_em as f32 * size
        })
    }
    fn draw(&self, ops: &mut Vec<Op>, text: &str, x: f32, y: f32, size: f32) {
        let mut x = x;
        let mut run = String::new();
        let mut current = 0;
        let flush = |run: &mut String, current: usize, x: &mut f32, ops: &mut Vec<Op>| {
            if run.is_empty() {
                return;
            }
            let id = self.fonts[current].1.clone();
            ops.extend([
                Op::StartTextSection,
                Op::SetTextCursor {
                    pos: Point {
                        x: Pt(*x),
                        y: Pt(y),
                    },
                },
                Op::SetFontSize {
                    size: Pt(size),
                    font: id.clone(),
                },
                Op::WriteText {
                    items: vec![TextItem::Text(run.clone())],
                    font: id,
                },
                Op::EndTextSection,
            ]);
            *x += run.chars().map(|c| self.width(c, size)).sum::<f32>();
            run.clear();
        };
        for c in text.chars().filter(|c| !c.is_control()) {
            let idx = self.index(c);
            if idx != current {
                flush(&mut run, current, &mut x, ops);
                current = idx;
            }
            run.push(c);
        }
        flush(&mut run, current, &mut x, ops);
    }
    fn measure(&self, text: &str, size: f32) -> f32 {
        text.chars().map(|c| self.width(c, size)).sum()
    }
    fn wrap(&self, text: &str, max: f32, size: f32) -> Vec<String> {
        let mut lines = Vec::new();
        for raw in text.split('\n') {
            let mut line = String::new();
            let mut width = 0.;
            for word in raw.split_inclusive(char::is_whitespace) {
                if !line.is_empty() && width + self.measure(word.trim_end(), size) > max {
                    lines.push(line.trim_end().to_owned());
                    line.clear();
                    width = 0.;
                }
                for c in word.chars().filter(|c| !c.is_control()) {
                    let w = self.width(c, size);
                    if width + w > max && !line.is_empty() && !c.is_whitespace() {
                        lines.push(std::mem::take(&mut line));
                        width = 0.;
                    }
                    width += w;
                    line.push(c);
                }
            }
            lines.push(line.trim_end().to_owned());
        }
        lines
    }
}

const INK: [f32; 3] = [0.12, 0.17, 0.21];
const TEAL: [f32; 3] = [0.02, 0.38, 0.35];
const LIGHT: [f32; 3] = [0.91, 0.95, 0.94];
const RULE: [f32; 3] = [0.79, 0.83, 0.84];
const LEFT: f32 = 34.;
const BOTTOM: f32 = 48.;

fn color(ops: &mut Vec<Op>, [r, g, b]: [f32; 3]) {
    ops.push(Op::SetFillColor {
        col: Color::Rgb(Rgb::new(r, g, b, None)),
    });
}
fn block(ops: &mut Vec<Op>, x: f32, top: f32, width: f32, height: f32, fill: [f32; 3]) {
    color(ops, fill);
    ops.push(Op::DrawPolygon {
        polygon: Rect {
            x: Pt(x),
            y: Pt(top),
            width: Pt(width),
            height: Pt(height),
        }
        .to_polygon(),
    });
    color(ops, INK);
}
fn label(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

pub fn pdf(title: &str, table: &Value) -> Result<Vec<u8>> {
    let headers = table["headers"]
        .as_array()
        .filter(|h| !h.is_empty())
        .ok_or("En-têtes manquants")?;
    let rows = table["rows"].as_array().ok_or("Lignes manquantes")?;
    if rows
        .iter()
        .any(|row| row.as_array().map(Vec::len) != Some(headers.len()))
    {
        return Err("Nombre de cellules invalide".into());
    }
    let mut doc = PdfDocument::new(title);
    let fonts = Fonts::load(&mut doc, &format!("{title} {table} Page 0123456789 / · Statistiques Entrées sans durée Jours actifs Durée totale Journal de travail …"))?;
    let (pw, ph) = if table["orientation"] == "portrait" {
        (210., 297.)
    } else {
        (297., 210.)
    };
    let body = pw * 72. / 25.4 - LEFT * 2.;
    let top = ph * 72. / 25.4 - 31.;
    let compact = table["style"] == "compact";
    let professional = table["style"] == "professional";
    let size = if compact { 9. } else { 10. };
    let line = if compact { 11.5 } else { 14. };
    let pad = if compact { 4. } else { 10. };
    let band = if compact { 18. } else { 24. };
    let field = |i: usize| label(&table["fields"][i]);
    let count = headers.len();
    if body / (count as f32) < 32. {
        return Err("Trop de colonnes pour cette orientation A4. Réduisez la sélection ou choisissez le paysage.".into());
    }
    let mut widths = Vec::new();
    let mut weights = Vec::new();
    for (i, h) in headers.iter().enumerate() {
        let measured = rows
            .iter()
            .map(|r| fonts.measure(label(&r[i]), size))
            .fold(fonts.measure(label(h), 9.), f32::max);
        widths.push((measured + 12.).clamp(38., body * 0.20));
        weights.push(match field(i) {
            "description" => 5.,
            "name" => 3.,
            "duration" | "date" | "status" => 0.,
            _ => 1.,
        });
    }
    let used: f32 = widths.iter().sum();
    let weight: f32 = weights.iter().sum();
    for (w, share) in widths.iter_mut().zip(weights) {
        if used > body {
            *w = 32. + (*w - 32.) * (body - 32. * count as f32) / (used - 32. * count as f32);
        } else {
            *w += (body - used)
                * if weight > 0. {
                    share / weight
                } else {
                    1. / count as f32
                };
        }
    }
    let mut heading = Vec::new();
    let mut x = LEFT;
    let mut header_height: f32 = 0.;
    color(&mut heading, TEAL);
    for (i, h) in headers.iter().enumerate() {
        let lines = fonts.wrap(label(h), widths[i] - 10., 9.);
        header_height = header_height.max(lines.len() as f32 * 12. + 10.);
        for (j, s) in lines.iter().enumerate() {
            let pos = if field(i) == "duration" {
                x + widths[i] - 5. - fonts.measure(s, 9.)
            } else {
                x + 5.
            };
            fonts.draw(&mut heading, s, pos, top - 12. - j as f32 * 12., 9.);
        }
        x += widths[i];
    }
    if header_height > top - BOTTOM - 180. {
        return Err("En-têtes trop longs pour la page".into());
    }
    block(
        &mut heading,
        LEFT,
        top - header_height + 3.,
        body,
        0.7,
        RULE,
    );

    let mut pages = Vec::new();
    let mut ops = Vec::new();
    let mut y = top;
    let period = label(&table["period"]);
    color(&mut ops, TEAL);
    let heading_label = if table["statisticsOnly"] == true {
        "Statistiques"
    } else {
        "Journal de travail"
    };
    fonts.draw(&mut ops, heading_label, LEFT, y - 9., 9.);
    fonts.draw(
        &mut ops,
        period,
        LEFT + body - fonts.measure(period, 9.),
        y - 9.,
        9.,
    );
    y -= 18.;
    let title_size = if professional {
        22.
    } else if compact {
        13.
    } else {
        17.
    };
    for s in fonts.wrap(title, body, title_size) {
        y -= title_size + 5.;
        if y < BOTTOM + header_height + 120. {
            return Err("Titre trop long pour l’en-tête PDF".into());
        }
        color(&mut ops, INK);
        fonts.draw(&mut ops, &s, LEFT, y, title_size);
    }
    y -= 10.;
    if !compact && table["summary"].is_array() {
        let height = if professional { 52. } else { 30. };
        if professional {
            block(&mut ops, LEFT, y, body, height, LIGHT);
        }
        for (i, name) in ["Durée totale", "Jours actifs", "Entrées"]
            .iter()
            .enumerate()
        {
            let x = LEFT + body * i as f32 / 3. + 6.;
            let value = label(&table["summary"][i]);
            color(&mut ops, TEAL);
            fonts.draw(&mut ops, name, x, y - 14., 9.);
            color(&mut ops, INK);
            if professional {
                fonts.draw(&mut ops, value, x, y - 37., 15.);
            } else {
                fonts.draw(
                    &mut ops,
                    value,
                    x + fonts.measure(name, 9.) + 8.,
                    y - 14.,
                    10.,
                );
            }
        }
        y -= height + 3.;
    }
    let next_page = |ops: &mut Vec<Op>, pages: &mut Vec<PdfPage>, with_header: bool| {
        pages.push(PdfPage::new(Mm(pw), Mm(ph), std::mem::take(ops)));
        if with_header && table["repeatHeaders"] != false {
            ops.extend_from_slice(&heading);
            top - header_height
        } else {
            top
        }
    };
    ops.push(Op::SaveGraphicsState);
    ops.push(Op::SetTransformationMatrix {
        matrix: CurTransMat::Translate(Pt(0.), Pt(y - top)),
    });
    ops.extend_from_slice(&heading);
    ops.push(Op::RestoreGraphicsState);
    color(&mut ops, INK);
    y -= header_height;
    for (index, row) in rows.iter().enumerate() {
        let cells: Vec<_> = widths
            .iter()
            .enumerate()
            .map(|(i, w)| fonts.wrap(label(&row[i]), w - 10., size))
            .collect();
        let lines = cells.iter().map(Vec::len).max().unwrap_or(1);
        let day = &table["days"][index.to_string()];
        let day_height = if day.is_array() { band } else { 0. };
        let height = day_height + lines as f32 * line + pad;
        let reserve = if index + 1 == rows.len() { 30. } else { 0. };
        let capacity = top
            - BOTTOM
            - if table["repeatHeaders"] != false {
                header_height
            } else {
                0.
            };
        let required = if height > capacity {
            day_height + line + pad
        } else if height + reserve <= capacity {
            height + reserve
        } else {
            height
        };
        if y - BOTTOM < required {
            y = next_page(&mut ops, &mut pages, true);
        }
        if day.is_array() {
            block(&mut ops, LEFT, y, body, band, LIGHT);
            block(&mut ops, LEFT, y, 2., band, TEAL);
            let duration = label(&day[1]);
            fonts.draw(
                &mut ops,
                label(&day[0]),
                LEFT + 6.,
                y - band / 2. - 3.,
                size,
            );
            fonts.draw(
                &mut ops,
                duration,
                LEFT + body - 5. - fonts.measure(duration, size),
                y - band / 2. - 3.,
                size,
            );
            y -= band;
        }
        y -= pad / 2.;
        for j in 0..lines {
            if y - line < BOTTOM {
                y = next_page(&mut ops, &mut pages, true);
            }
            x = LEFT;
            for (i, cell) in cells.iter().enumerate() {
                if let Some(s) = cell.get(j) {
                    let w = fonts.measure(s, size);
                    let pos = if field(i) == "duration" {
                        x + widths[i] - 5. - w
                    } else {
                        x + 5.
                    };
                    if let Some(url) = table["links"][index][i]
                        .as_str()
                        .and_then(|u| tauri::Url::parse(u).ok())
                        .filter(|u| matches!(u.scheme(), "https" | "http") && w > 0.)
                    {
                        color(&mut ops, TEAL);
                        ops.push(Op::LinkAnnotation {
                            link: LinkAnnotation::new(
                                Rect {
                                    x: Pt(pos),
                                    y: Pt(y - size - 2.),
                                    width: Pt(w),
                                    height: Pt(line),
                                },
                                Actions::uri(url.to_string()),
                                Some(BorderArray::Solid([0., 0., 0.])),
                                None,
                                None,
                            ),
                        });
                    }
                    fonts.draw(&mut ops, s, pos, y - size, size);
                    color(&mut ops, INK);
                }
                x += widths[i];
            }
            y -= line;
        }
        y -= pad / 2.;
        block(&mut ops, LEFT, y, body, 0.45, RULE);
    }
    if let Some(total) = table["total"].as_str() {
        if y < BOTTOM + 28. {
            y = next_page(&mut ops, &mut pages, false);
        }
        color(&mut ops, TEAL);
        fonts.draw(
            &mut ops,
            total,
            LEFT + body - fonts.measure(total, 11.),
            y - 18.,
            11.,
        );
        y -= 30.;
    }
    if let Some(charts) = table["charts"].as_array().filter(|c| !c.is_empty()) {
        if y < BOTTOM + 110. || professional {
            y = next_page(&mut ops, &mut pages, false);
        }
        color(&mut ops, INK);
        fonts.draw(&mut ops, "Statistiques", LEFT, y - 19., 16.);
        fonts.draw(
            &mut ops,
            &format!("Entrées sans durée : {}", table["missing"]),
            LEFT,
            y - 38.,
            10.,
        );
        y -= 48.;
        for chart in charts {
            let Some(items) = chart[1].as_array().filter(|a| !a.is_empty()) else {
                continue;
            };
            let value = |item: &Value| item[2].as_f64().unwrap_or_default() as f32;
            let max = items.iter().map(|v| value(v).abs()).fold(1., f32::max);
            let signed = items.iter().any(|v| value(v) < 0.);
            for (i, item) in items.iter().enumerate() {
                if i == 0 || y < BOTTOM + 19. {
                    if y < BOTTOM + 46. {
                        y = next_page(&mut ops, &mut pages, false);
                    }
                    color(&mut ops, TEAL);
                    fonts.draw(&mut ops, label(&chart[0]), LEFT, y - 16., 11.);
                    y -= 26.;
                }
                let v = value(item);
                let width = body * 0.31;
                let origin = LEFT + body * 0.24;
                block(&mut ops, origin, y - 5., width, 6., LIGHT);
                let length = width * v.abs() / max / if signed { 2. } else { 1. };
                let zero = origin + if signed { width / 2. } else { 0. };
                block(
                    &mut ops,
                    if v < 0. { zero - length } else { zero },
                    y - 5.,
                    length,
                    6.,
                    TEAL,
                );
                let lines = fonts.wrap(label(&item[0]), origin - LEFT - 6., 9.);
                let text = label(&item[1]);
                fonts.draw(
                    &mut ops,
                    text,
                    LEFT + body - fonts.measure(text, 9.),
                    y - 11.,
                    9.,
                );
                for (index, line) in lines.iter().enumerate() {
                    if index > 0 {
                        y -= 12.;
                        if y < BOTTOM + 19. {
                            y = next_page(&mut ops, &mut pages, false);
                            color(&mut ops, TEAL);
                        }
                    }
                    fonts.draw(&mut ops, line, LEFT, y - 11., 9.);
                }
                y -= 19.;
            }
        }
    }
    pages.push(PdfPage::new(Mm(pw), Mm(ph), ops));
    let total = pages.len();
    let mut footer = title.replace(['\n', '\r'], " ");
    if fonts.measure(&footer, 8.) > body - 220. {
        footer = fonts.wrap(&footer, body - 230., 8.)[0].clone() + "…";
    }
    for (i, page) in pages.iter_mut().enumerate() {
        block(&mut page.ops, LEFT, 36., body, 0.6, RULE);
        let number = format!("Page {} / {total}", i + 1);
        fonts.draw(
            &mut page.ops,
            &format!("{footer} · {period}"),
            LEFT,
            21.,
            8.,
        );
        fonts.draw(
            &mut page.ops,
            &number,
            LEFT + body - fonts.measure(&number, 8.),
            21.,
            8.,
        );
    }
    Ok(doc
        .with_pages(pages)
        .save(&PdfSaveOptions::default(), &mut Vec::new()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wraps_words_and_preserves_long_identifiers() {
        let fonts = Fonts::load(&mut PdfDocument::new("Test"), "été test").unwrap();
        assert!(fonts.width(' ', 10.) > 0.);
        let width = fonts.measure("été test", 10.);
        assert_eq!(
            fonts.wrap("été test été", width + 0.01, 10.),
            ["été test", "été"]
        );
        let token = "abcdefghij".repeat(20);
        let lines = fonts.wrap(&token, width, 10.);
        assert!(lines.iter().all(|s| fonts.measure(s, 10.) <= width));
        assert_eq!(lines.concat(), token);
    }

    #[test]
    fn compact_fits_more_rows_and_professional_separates_charts() {
        let mut table = serde_json::json!({
            "headers":["Tâche"], "rows":vec![vec!["Exemple"];17],
            "days":{"0":["Lundi","1h"]}, "summary":["1h","1","17"],
            "charts":[["Statuts",[["Done","17",17]]]], "missing":0,
            "total":"Total du projet : 1h", "style":"compact"
        });
        let pages = |table: &Value| {
            let bytes = pdf("Essai", table).unwrap();
            PdfDocument::parse(&bytes, &PdfParseOptions::default(), &mut Vec::new())
                .unwrap()
                .pages
                .len()
        };
        assert_eq!(pages(&table), 1);
        table["style"] = "standard".into();
        assert_eq!(pages(&table), 2);
        table["style"] = "professional".into();
        assert_eq!(pages(&table), 3);
    }

    #[test]
    fn statistics_long_branch_wraps_across_pages() {
        let mut table = serde_json::json!({
            "headers":["Indicateur", "Sélection"], "rows":[["Entrées","2"]],
            "statisticsOnly":true, "orientation":"portrait", "missing":0,
            "charts":[["Branches", [["main", "2", 2]]]]
        });
        let pages = |table: &Value| {
            let bytes = pdf("Projet", table).unwrap();
            PdfDocument::parse(&bytes, &PdfParseOptions::default(), &mut Vec::new())
                .unwrap()
                .pages
                .len()
        };
        assert_eq!(pages(&table), 1);
        table["charts"][0][1][0][0] = "branche/".repeat(400).into();
        assert!(pages(&table) > 1);
    }

    #[test]
    fn pdf_is_paginated_and_preserves_accented_text() {
        let table = serde_json::json!({"headers":["Date","Tâche","Description"],"rows":(0..150).map(|i|vec!["13.11.2026".to_owned(),format!("Tâche numéro {i} — éàü"),"Description\nSuite".to_owned()]).collect::<Vec<_>>()});
        let bytes = pdf("Journal vérifié", &table).unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
        let doc = PdfDocument::parse(&bytes, &PdfParseOptions::default(), &mut Vec::new()).unwrap();
        assert!(doc.pages.len() > 1);
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal.pdf");
        std::fs::write(&path, bytes).unwrap();
        // Request UTF-8 explicitly: the host's pdftotext build/configuration may
        // otherwise emit a Windows code page instead of UTF-8.
        if let Ok(out) = std::process::Command::new("pdftotext")
            .args(["-enc", "UTF-8"])
            .arg(&path)
            .arg("-")
            .output()
        {
            assert!(
                out.status.success(),
                "pdftotext failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
            let text =
                String::from_utf8(out.stdout).expect("pdftotext -enc UTF-8 must emit valid UTF-8");
            assert!(text.contains("Tâche numéro 149"));
            assert!(text.contains("éàü"));
        }
    }
}
