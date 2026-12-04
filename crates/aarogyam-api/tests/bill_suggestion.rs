//! A visit's suggested bill on a real database: a root canal over three visits bills each
//! visit's stage and the completing visit the balance, bill lines keep their tooth and
//! treatment, and another clinic gets 404.
#![expect(
    clippy::unwrap_used,
    reason = "tests fail loudly instead of returning errors"
)]

mod support;

use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use support::people::*;
use support::{ALPHA, BETA, TestApp};

async fn send(
    app: &TestApp,
    method: Method,
    host: &str,
    token: &str,
    path: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    app.send(method, host, path, Some(token), body).await
}

async fn made(app: &TestApp, token: &str, path: &str, body: Value) -> Value {
    let (status, made) = send(app, Method::POST, ALPHA, token, path, Some(body)).await;
    assert!(status.is_success(), "{path} {status} {made}");
    made
}

async fn suggestion(app: &TestApp, token: &str, visit: &str) -> Vec<Value> {
    let (status, body) = send(
        app,
        Method::GET,
        ALPHA,
        token,
        &format!("/api/v1/visits/{visit}/bill-suggestion"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["lines"].as_array().unwrap().clone()
}

/// Bills the visit with the suggested lines, tooth and treatment echoed back, then closes it.
async fn bill_and_close(app: &TestApp, token: &str, patient: &str, visit: &str, lines: &[Value]) {
    let items: Vec<Value> = lines
        .iter()
        .map(|l| {
            json!({ "description": l["description"], "unit_price_paise": l["unit_price_paise"],
            "gst_rate": l["gst_rate"], "tooth": l["tooth"], "treatment_code": l["treatment_code"] })
        })
        .collect();
    let invoice = made(
        app,
        token,
        "/api/v1/invoices",
        json!({ "patient_id": patient, "encounter_id": visit, "items": items }),
    )
    .await;
    assert_eq!(invoice["items"][1]["tooth"], 36, "{invoice}");
    made(
        app,
        token,
        &format!("/api/v1/visits/{visit}/close"),
        json!({}),
    )
    .await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn a_root_canal_over_three_visits_bills_each_stage_then_the_balance() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    for (code, name, paise) in [
        (None, "Consultation", 30_000),
        (None, "Root canal treatment", 600_000),
        (Some("rct_access_opening"), "Access opening", 150_000),
        (Some("rct_bmp"), "BMP", 200_000),
    ] {
        made(
            &app,
            &owner,
            "/api/v1/price-items",
            json!({ "code": code, "name": name, "price_paise": paise }),
        )
        .await;
    }
    let patient = made(
        &app,
        &owner,
        "/api/v1/patients",
        json!({ "full_name": "Meera Shah", "sex": "female", "age_years": 34 }),
    )
    .await;
    let patient = patient["id"].as_str().unwrap().to_owned();
    let chart = format!("/api/v1/patients/{patient}/dental-chart");
    let visit = |n: u8| {
        let (app, owner, patient) = (&app, &owner, &patient);
        async move {
            let v = made(
                app,
                owner,
                &format!("/api/v1/patients/{patient}/visits"),
                json!({ "chief_complaint": format!("Sitting {n}") }),
            )
            .await;
            v["id"].as_str().unwrap().to_owned()
        }
    };

    // Visit 1: access opening, in progress.
    let first = visit(1).await;
    let charted = made(&app, &owner, &chart, json!({ "visit_id": first, "entries": [{
        "tooth": 36, "finding": "root_canal", "procedure": "rct_access_opening", "in_progress": true }] })).await;
    let lines = suggestion(&app, &owner, &first).await;
    assert_eq!(lines.len(), 2, "{lines:?}");
    assert_eq!(lines[0]["kind"], "consultation");
    assert_eq!(lines[0]["unit_price_paise"], 30_000);
    assert_eq!(lines[1]["kind"], "stage");
    assert_eq!(lines[1]["tooth"], 36);
    assert_eq!(lines[1]["treatment_code"], "rct_access_opening");
    assert_eq!(lines[1]["unit_price_paise"], 150_000);
    bill_and_close(&app, &owner, &patient, &first, &lines).await;

    // Visit 2: BMP, still in progress.
    let second = visit(2).await;
    let old = charted["current"][0]["id"].as_str().unwrap().to_owned();
    let charted = made(&app, &owner, &chart, json!({ "visit_id": second, "entries": [{
        "tooth": 36, "finding": "root_canal", "procedure": "rct_bmp", "in_progress": true, "supersedes_id": old }] })).await;
    let lines = suggestion(&app, &owner, &second).await;
    assert_eq!(lines[1]["kind"], "stage");
    assert_eq!(lines[1]["unit_price_paise"], 200_000);
    bill_and_close(&app, &owner, &patient, &second, &lines).await;

    // Visit 3: obturation completes it; the balance is the rest of the treatment's price.
    let third = visit(3).await;
    let old = charted["current"][0]["id"].as_str().unwrap().to_owned();
    made(&app, &owner, &chart, json!({ "visit_id": third, "entries": [{
        "tooth": 36, "finding": "root_canal", "procedure": "rct_obturation", "supersedes_id": old }] })).await;
    let lines = suggestion(&app, &owner, &third).await;
    assert_eq!(lines.len(), 2, "{lines:?}");
    assert_eq!(lines[1]["kind"], "balance");
    assert_eq!(lines[1]["treatment_code"], "root_canal");
    assert_eq!(lines[1]["billed_before_paise"], 350_000);
    assert_eq!(lines[1]["unit_price_paise"], 250_000);
    assert_eq!(lines[1]["list_price_paise"], 600_000);

    // A bad tooth on a bill line is refused.
    let (status, error) = send(&app, Method::POST, ALPHA, &owner, "/api/v1/invoices", Some(json!({
        "patient_id": patient, "items": [{ "description": "X", "unit_price_paise": 1, "tooth": 19 }] }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");

    // Another clinic's member can't reach the visit.
    let beta = app.token(BETA_OWNER);
    let (status, _) = send(
        &app,
        Method::GET,
        BETA,
        &beta,
        &format!("/api/v1/visits/{third}/bill-suggestion"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn price_items_with_custom_codes_and_bills_as_treatment_code_price_stages_and_veneer() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);

    let veneer_item = made(
        &app,
        &owner,
        "/api/v1/price-items",
        json!({
            "code": "VEN-01",
            "name": "Ceramic Smile Laminate",
            "treatment_code": "veneer",
            "price_paise": 950_000
        }),
    )
    .await;
    assert_eq!(veneer_item["treatment_code"], "veneer");
    let stage_item = made(
        &app,
        &owner,
        "/api/v1/price-items",
        json!({
            "code": "RCT-S1",
            "name": "Endo Sitting 1",
            "treatment_code": "rct_access_opening",
            "price_paise": 175_000
        }),
    )
    .await;
    assert_eq!(stage_item["treatment_code"], "rct_access_opening");

    let patient = made(
        &app,
        &owner,
        "/api/v1/patients",
        json!({ "full_name": "Kiran Rao", "sex": "male", "age_years": 29 }),
    )
    .await;
    let patient_id = patient["id"].as_str().unwrap();
    let visit = made(
        &app,
        &owner,
        &format!("/api/v1/patients/{patient_id}/visits"),
        json!({ "chief_complaint": "Aesthetic + toothache" }),
    )
    .await;
    let visit_id = visit["id"].as_str().unwrap();
    made(
        &app,
        &owner,
        &format!("/api/v1/patients/{patient_id}/dental-chart"),
        json!({
            "visit_id": visit_id,
            "entries": [
                { "tooth": 11, "finding": "filled", "procedure": "veneer" },
                { "tooth": 36, "finding": "root_canal", "procedure": "rct_access_opening", "in_progress": true }
            ]
        }),
    )
    .await;

    let lines = suggestion(&app, &owner, visit_id).await;
    assert_eq!(lines.len(), 3, "{lines:?}");
    assert_eq!(lines[1]["treatment_code"], "veneer");
    assert_eq!(lines[1]["unit_price_paise"], 950_000);
    assert_eq!(lines[1]["price_item_id"], veneer_item["id"]);
    assert_eq!(lines[2]["treatment_code"], "rct_access_opening");
    assert_eq!(lines[2]["unit_price_paise"], 175_000);
    assert_eq!(lines[2]["price_item_id"], stage_item["id"]);

    // Clearing treatment_code via PATCH with empty string unmaps the entry cleanly.
    let veneer_id = veneer_item["id"].as_str().unwrap();
    let (status, cleared) = send(
        &app,
        Method::PATCH,
        ALPHA,
        &owner,
        &format!("/api/v1/price-items/{veneer_id}"),
        Some(json!({ "treatment_code": "" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{cleared}");
    assert!(cleared["treatment_code"].is_null(), "{cleared}");

    let lines_after = suggestion(&app, &owner, visit_id).await;
    assert!(
        lines_after[1]["unit_price_paise"].is_null(),
        "clearing treatment_code should stop matching custom-named veneer: {lines_after:?}"
    );
}
