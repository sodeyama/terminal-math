//! `tmath mod-render`: the batch JSON entry point the Claude Code mod calls.
//!
//! One request on stdin, one response on stdout, then exit. The mod draws the
//! returned PNGs itself through Claude Code's `Image` element, so this
//! command never touches a terminal and never writes anything but the JSON
//! response. Stderr and stdout carry no formula text (AT-M-205).
//!
//! Request (`v: 1`):
//! `{ "v": 1, "items": [{ "id": "a", "tex": "x^2", "display": true }],
//!    "cell": { "w": 14, "h": 30 }, "fg": "#e6edf3", "max_columns": 80,
//!    "em_scale": 1.0, "weight": 1.0, "workers": 8 }`
//! Only `v` and `items` are required.
//! An item with `"display": false` is inline math: text style at the
//! terminal's text size, fitted to one row, its baseline on the row's text
//! baseline, so it can sit between words.
//!
//! Response: `{ "v": 1, "geometry": { "cell_w", "cell_h", "source" },
//!   "items": [{ "id", "ok": true, "png", "columns", "rows", "width_px",
//!   "height_px" } | { "id", "ok": false, "code" }] }`, or
//! `{ "v": 1, "error": "<code>" }` with exit status 2 for a refused request.

use std::io::{self, Read as _, Write as _};

use crate::tty_geometry;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tmath_render::{
    render_math_batch, CellBox, Limits, MathItem, MathRasterOptions, MAX_CELLS, MAX_CELL_PX,
    MAX_WORKERS,
};

/// Protocol version this binary speaks.
pub const PROTOCOL_VERSION: u32 = 1;
/// Most items one request may carry.
pub const MAX_ITEMS: usize = 64;
/// Most TeX bytes across all items of one request.
pub const MAX_TEX_BYTES: usize = 256 * 1024;
/// Most bytes read from stdin; anything longer is refused unread.
pub const MAX_REQUEST_BYTES: usize = 1024 * 1024;
/// Response budget, kept under Claude Code's 4 MiB `$.process.run` stdout cap.
pub const MAX_RESPONSE_BYTES: usize = 3_584 * 1024;
/// Longest accepted item id.
pub const MAX_ID_CHARS: usize = 64;
/// Cell used when the request names none and no ancestor tty reports a
/// pixel size (`tty_geometry::resolve_cell`).
pub const FALLBACK_CELL: CellBox = CellBox {
    width_px: 16,
    height_px: 32,
};
const DEFAULT_FG: [u8; 3] = [0xe6, 0xed, 0xf3];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    v: u32,
    items: Vec<RequestItem>,
    #[serde(default)]
    cell: Option<RequestCell>,
    #[serde(default)]
    fg: Option<String>,
    #[serde(default)]
    max_columns: Option<u32>,
    #[serde(default)]
    em_scale: Option<f64>,
    #[serde(default)]
    weight: Option<f64>,
    #[serde(default)]
    workers: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RequestItem {
    id: String,
    tex: String,
    #[serde(default = "default_display")]
    display: bool,
}

fn default_display() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RequestCell {
    w: u32,
    h: u32,
}

#[derive(Serialize)]
struct Response {
    v: u32,
    geometry: Geometry,
    items: Vec<ResponseItem>,
}

#[derive(Serialize)]
struct Geometry {
    cell_w: u32,
    cell_h: u32,
    source: &'static str,
}

#[derive(Serialize)]
#[serde(untagged)]
enum ResponseItem {
    Drawn {
        id: String,
        ok: bool,
        png: String,
        columns: u32,
        rows: u32,
        width_px: u32,
        height_px: u32,
    },
    Refused {
        id: String,
        ok: bool,
        code: String,
    },
}

#[derive(Serialize)]
struct RefusedRequest {
    v: u32,
    error: &'static str,
}

/// Entry point for `tmath mod-render`. Returns the process exit status.
pub fn run_mod_render(args: &[String]) -> Result<i32, String> {
    if let Some(arg) = args.first() {
        return Err(format!("mod-render takes no arguments (got {arg:?})"));
    }
    let mut input = Vec::new();
    io::stdin()
        .take(MAX_REQUEST_BYTES as u64 + 1)
        .read_to_end(&mut input)
        .map_err(|_| "mod-render: reading stdin failed".to_string())?;
    let (body, code) = handle(&input);
    let mut stdout = io::stdout().lock();
    stdout
        .write_all(body.as_bytes())
        .and_then(|()| stdout.write_all(b"\n"))
        .and_then(|()| stdout.flush())
        .map_err(|_| "mod-render: writing stdout failed".to_string())?;
    Ok(code)
}

/// Handles one raw request; returns the JSON response and the exit status.
pub fn handle(input: &[u8]) -> (String, i32) {
    match respond(input) {
        Ok(response) => (to_json(&response), 0),
        Err(error) => (
            to_json(&RefusedRequest {
                v: PROTOCOL_VERSION,
                error,
            }),
            2,
        ),
    }
}

fn respond(input: &[u8]) -> Result<Response, &'static str> {
    if input.len() > MAX_REQUEST_BYTES {
        return Err("request_too_large");
    }
    let request: Request = serde_json::from_slice(input).map_err(|_| "bad_request")?;
    if request.v != PROTOCOL_VERSION {
        return Err("unsupported_version");
    }
    if request.items.len() > MAX_ITEMS {
        return Err("too_many_items");
    }
    let tex_bytes: usize = request.items.iter().map(|item| item.tex.len()).sum();
    if tex_bytes > MAX_TEX_BYTES {
        return Err("request_too_large");
    }
    if request
        .items
        .iter()
        .any(|item| item.id.is_empty() || item.id.chars().count() > MAX_ID_CHARS)
    {
        return Err("bad_request");
    }

    let (cell, source) = match request.cell {
        Some(RequestCell { w, h }) => {
            let in_range = |px: u32| (1..=MAX_CELL_PX).contains(&px);
            if !in_range(w) || !in_range(h) {
                return Err("bad_request");
            }
            (
                CellBox {
                    width_px: w,
                    height_px: h,
                },
                "request",
            )
        }
        None => match tty_geometry::resolve_cell(&tty_geometry::SystemProbe) {
            Some(cell) => (cell, "tty"),
            None => (FALLBACK_CELL, "fallback"),
        },
    };
    let color = match request.fg.as_deref() {
        Some(hex) => parse_hex_color(hex).ok_or("bad_request")?,
        None => DEFAULT_FG,
    };
    let em_scale = request.em_scale.unwrap_or(1.0);
    let weight = request.weight.unwrap_or(1.0);
    let max_columns = request.max_columns.unwrap_or(MAX_CELLS);
    let in_scale_range = |value: f64| value.is_finite() && (0.25..=4.0).contains(&value);
    if !in_scale_range(em_scale)
        || !in_scale_range(weight)
        || !(1..=MAX_CELLS).contains(&max_columns)
    {
        return Err("bad_request");
    }
    let options = MathRasterOptions {
        cell,
        em_px: (f64::from(cell.height_px) * em_scale).clamp(4.0, 512.0),
        color,
        max_columns,
        edge_alpha_gamma: weight,
    };
    let workers = request
        .workers
        .unwrap_or_else(default_workers)
        .clamp(1, MAX_WORKERS);

    let items: Vec<MathItem> = request
        .items
        .iter()
        .map(|item| MathItem {
            latex: item.tex.clone(),
            display: item.display,
        })
        .collect();
    let results = render_math_batch(&items, &options, &Limits::default(), workers);

    let mut budget = MAX_RESPONSE_BYTES;
    let items = request
        .items
        .into_iter()
        .zip(results)
        .map(|(item, result)| match result {
            Ok(raster) => {
                let png = BASE64.encode(&raster.png);
                // Each item also carries ~120 bytes of JSON around the PNG.
                let cost = png.len() + 128;
                if cost > budget {
                    return refused(item.id, "response_limit");
                }
                budget -= cost;
                ResponseItem::Drawn {
                    id: item.id,
                    ok: true,
                    png,
                    columns: raster.columns,
                    rows: raster.rows,
                    width_px: raster.width_px,
                    height_px: raster.height_px,
                }
            }
            Err(error) => {
                let code = serde_json::to_value(error.safe_record().code)
                    .ok()
                    .and_then(|value| value.as_str().map(str::to_owned))
                    .unwrap_or_else(|| "internal_error".to_owned());
                refused(item.id, &code)
            }
        })
        .collect();

    Ok(Response {
        v: PROTOCOL_VERSION,
        geometry: Geometry {
            cell_w: cell.width_px,
            cell_h: cell.height_px,
            source,
        },
        items,
    })
}

fn refused(id: String, code: &str) -> ResponseItem {
    ResponseItem::Refused {
        id,
        ok: false,
        code: code.to_owned(),
    }
}

fn default_workers() -> usize {
    std::thread::available_parallelism().map_or(1, |count| count.get())
}

fn parse_hex_color(hex: &str) -> Option<[u8; 3]> {
    let digits = hex.strip_prefix('#')?;
    if digits.len() != 6 || !digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    let channel = |start: usize| u8::from_str_radix(&digits[start..start + 2], 16).ok();
    Some([channel(0)?, channel(2)?, channel(4)?])
}

fn to_json<T: Serialize>(value: &T) -> String {
    serde_json::to_string(value)
        .unwrap_or_else(|_| format!("{{\"v\":{PROTOCOL_VERSION},\"error\":\"internal_error\"}}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn call(request: &Value) -> (Value, i32) {
        let (body, code) = handle(request.to_string().as_bytes());
        (serde_json::from_str(&body).expect("response is JSON"), code)
    }

    fn corpus() -> Vec<String> {
        serde_json::from_str(include_str!(
            "../../../../tests/fixtures/math-corpus-24.json"
        ))
        .expect("corpus fixture")
    }

    #[test]
    fn renders_the_corpus_with_ids_in_order() {
        let items: Vec<Value> = corpus()
            .iter()
            .enumerate()
            .map(|(i, tex)| serde_json::json!({ "id": format!("f{i}"), "tex": tex }))
            .collect();
        let (response, code) = call(&serde_json::json!({
            "v": 1, "items": items, "cell": { "w": 14, "h": 30 }, "fg": "#c0caf5"
        }));
        assert_eq!(code, 0);
        assert_eq!(response["geometry"]["source"], "request");
        let items = response["items"].as_array().expect("items");
        assert_eq!(items.len(), 24);
        for (i, item) in items.iter().enumerate() {
            assert_eq!(item["id"], format!("f{i}"));
            assert_eq!(item["ok"], true, "item {i}: {item}");
            let png = BASE64
                .decode(item["png"].as_str().expect("png"))
                .expect("base64");
            assert!(png.starts_with(b"\x89PNG"));
            assert_eq!(item["width_px"], item["columns"].as_u64().unwrap() * 14);
            assert_eq!(item["height_px"], item["rows"].as_u64().unwrap() * 30);
        }
    }

    #[test]
    fn a_bad_item_is_refused_alone_with_a_stable_code() {
        let (response, code) = call(&serde_json::json!({
            "v": 1,
            "items": [
                { "id": "a", "tex": "x^2" },
                { "id": "b", "tex": "\\frac{1}{" },
            ]
        }));
        assert_eq!(code, 0);
        assert_eq!(response["items"][0]["ok"], true);
        assert_eq!(response["items"][1]["ok"], false);
        assert_eq!(response["items"][1]["code"], "invalid_latex");
        // Without a request cell the geometry comes from an ancestor tty
        // when the test runs under a terminal, else from the fallback.
        let source = response["geometry"]["source"].as_str().expect("source");
        assert!(matches!(source, "tty" | "fallback"), "{source}");
    }

    #[test]
    fn malformed_or_out_of_contract_requests_are_refused() {
        let cases = [
            (
                serde_json::json!({ "v": 2, "items": [] }),
                "unsupported_version",
            ),
            (serde_json::json!({ "items": [] }), "bad_request"),
            (
                serde_json::json!({ "v": 1, "items": [], "extra": 1 }),
                "bad_request",
            ),
            (
                serde_json::json!({ "v": 1, "items": [], "fg": "red" }),
                "bad_request",
            ),
            (
                serde_json::json!({ "v": 1, "items": [], "cell": { "w": 0, "h": 30 } }),
                "bad_request",
            ),
            (
                serde_json::json!({ "v": 1, "items": [], "weight": 0.0 }),
                "bad_request",
            ),
            (
                serde_json::json!({ "v": 1, "items": [{ "id": "", "tex": "x" }] }),
                "bad_request",
            ),
        ];
        for (request, expected) in cases {
            let (response, code) = call(&request);
            assert_eq!(code, 2, "{request}");
            assert_eq!(response["error"], expected, "{request}");
        }
        let (body, code) = handle(b"not json");
        assert_eq!(code, 2);
        assert!(body.contains("bad_request"));
    }

    #[test]
    fn request_limits_are_enforced() {
        let many: Vec<Value> = (0..=MAX_ITEMS)
            .map(|i| serde_json::json!({ "id": format!("{i}"), "tex": "x" }))
            .collect();
        let (response, code) = call(&serde_json::json!({ "v": 1, "items": many }));
        assert_eq!(
            (code, response["error"].as_str()),
            (2, Some("too_many_items"))
        );

        let long = "x".repeat(MAX_TEX_BYTES + 1);
        let (response, code) =
            call(&serde_json::json!({ "v": 1, "items": [{ "id": "a", "tex": long }] }));
        assert_eq!(
            (code, response["error"].as_str()),
            (2, Some("request_too_large"))
        );

        let (body, code) = handle(&vec![b' '; MAX_REQUEST_BYTES + 1]);
        assert_eq!(code, 2);
        assert!(body.contains("request_too_large"));
    }

    #[test]
    fn responses_never_echo_formula_text() {
        let secret = "\\mathrm{SecretFormulaMarker}";
        let (ok_body, _) = handle(
            serde_json::json!({ "v": 1, "items": [{ "id": "a", "tex": secret }] })
                .to_string()
                .as_bytes(),
        );
        let (bad_body, _) = handle(
            serde_json::json!({ "v": 1, "items": [{ "id": "a", "tex": "\\frac{SecretFormulaMarker" }] })
                .to_string()
                .as_bytes(),
        );
        assert!(!ok_body.contains("SecretFormulaMarker"));
        assert!(!bad_body.contains("SecretFormulaMarker"));
    }
}
