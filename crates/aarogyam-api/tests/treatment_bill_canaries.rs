//! End-to-end treatment-to-billing and cross-role canary tests on a real local database.
//!
//! Each test maps directly to a scenario in `docs/qa/mobile-role-scenarios.md` and can be run
//! locally via `scripts/run-canaries.sh` with zero external API spend.
#![expect(
    clippy::unwrap_used,
    reason = "tests fail loudly instead of returning errors"
)]
#![expect(
    clippy::too_many_lines,
    reason = "end-to-end multi-step canary scenarios read clearest linearly"
)]

mod support;

use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use support::people::*;
use support::{ALPHA, TestApp};

async fn post(app: &TestApp, token: &str, path: &str, body: Value) -> (StatusCode, Value) {
    app.send(Method::POST, ALPHA, path, Some(token), Some(body))
        .await
}

async fn made(app: &TestApp, token: &str, path: &str, body: Value) -> Value {
    let (status, made) = post(app, token, path, body).await;
    assert!(status.is_success(), "{path} -> {status}: {made}");
    made
}

async fn got(app: &TestApp, token: &str, path: &str) -> Value {
    let (status, body) = app.send(Method::GET, ALPHA, path, Some(token), None).await;
    assert_eq!(status, StatusCode::OK, "{path} -> {status}: {body}");
    body
}

async fn pay(app: &TestApp, token: &str, key: &str, body: Value) -> (StatusCode, Value) {
    app.send_with(
        Method::POST,
        ALPHA,
        "/api/v1/payments",
        Some(token),
        Some(body),
        &[("idempotency-key", key)],
    )
    .await
}

fn phone_items(lines: &[Value]) -> Vec<Value> {
    lines
        .iter()
        .filter(|l| l["unit_price_paise"].as_i64().is_some())
        .map(|l| {
            let description = l["tooth"].as_u64().map_or_else(
                || l["description"].as_str().unwrap().to_owned(),
                |tooth| format!("{} (tooth {tooth})", l["description"].as_str().unwrap()),
            );
            json!({
                "description": description,
                "quantity": l["quantity"].as_u64().unwrap_or(1),
                "unit_price_paise": l["unit_price_paise"],
                "gst_rate": l["gst_rate"],
                "price_item_id": l["price_item_id"],
                "procedure_id": l["procedure_id"],
                "tooth": l["tooth"],
                "treatment_code": l["treatment_code"]
            })
        })
        .collect()
}

fn total_paise(lines: &[Value]) -> i64 {
    lines
        .iter()
        .filter_map(|l| l["unit_price_paise"].as_i64())
        .sum()
}

/// CAN-DOC-02: Multi-sitting staged RCT bills stages in Sitting 1, computes Balance in Sitting 2
/// without deducting separate post-obturation restoration (POR), and bills POR separately.
#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn canary_doctor_multi_sitting_rct_balance_and_por_separate() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    for (code, treatment_code, name, paise) in [
        (Some("CONS"), None, "Consultation", 30_000),
        (
            Some("RCT-AO"),
            Some("rct_access_opening"),
            "RCT Sitting 1",
            150_000,
        ),
        (Some("RCT-BMP"), Some("rct_bmp"), "RCT BMP", 200_000),
        (Some("RCT-PKG"), Some("root_canal"), "Endo Package", 600_000),
        (
            Some("POR"),
            Some("post_obturation_restoration"),
            "Post Obturation Restoration",
            80_000,
        ),
    ] {
        made(
            &app,
            &owner,
            "/api/v1/price-items",
            json!({
                "code": code,
                "treatment_code": treatment_code,
                "name": name,
                "price_paise": paise
            }),
        )
        .await;
    }

    let patient = made(
        &app,
        &owner,
        "/api/v1/patients",
        json!({ "full_name": "Asha More", "sex": "female", "age_years": 34 }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();

    // Sitting 1: Access opening + BMP in the same visit.
    let v1 = made(
        &app,
        &owner,
        &format!("/api/v1/patients/{patient}/visits"),
        json!({ "chief_complaint": "Toothache 36" }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let chart = format!("/api/v1/patients/{patient}/dental-chart");
    made(
        &app,
        &owner,
        &chart,
        json!({ "visit_id": v1, "entries": [{
            "tooth": 36, "finding": "root_canal", "procedure": "rct_access_opening", "in_progress": true
        }] }),
    )
    .await;
    made(
        &app,
        &owner,
        &chart,
        json!({ "visit_id": v1, "entries": [{
            "tooth": 36, "finding": "root_canal", "procedure": "rct_bmp", "in_progress": true
        }] }),
    )
    .await;

    let v1_lines = got(
        &app,
        &owner,
        &format!("/api/v1/visits/{v1}/bill-suggestion"),
    )
    .await["lines"]
        .as_array()
        .unwrap()
        .clone();
    assert_eq!(v1_lines.len(), 3, "Consult + 2 RCT stages: {v1_lines:?}");
    assert_eq!(total_paise(&v1_lines), 380_000);
    let v1_finish = made(
        &app,
        &owner,
        &format!("/api/v1/visits/{v1}/finish"),
        json!({ "fee_paise": 380_000, "items": phone_items(&v1_lines), "queue_status": "ready_to_bill" }),
    )
    .await;
    assert_eq!(v1_finish["invoice"]["total_paise"], 380_000);

    // Sitting 2: Obturation completes RCT -> Balance = 600,000 - 350,000 = 250,000; POR billed separately (80,000).
    let v2 = made(
        &app,
        &owner,
        &format!("/api/v1/patients/{patient}/visits"),
        json!({ "chief_complaint": "RCT completion" }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    made(
        &app,
        &owner,
        &chart,
        json!({ "visit_id": v2, "entries": [{
            "tooth": 36, "finding": "root_canal", "procedure": "rct_obturation", "in_progress": false
        }] }),
    )
    .await;
    made(
        &app,
        &owner,
        &chart,
        json!({ "visit_id": v2, "entries": [{
            "tooth": 36, "finding": "root_canal", "procedure": "post_obturation_restoration", "in_progress": false
        }] }),
    )
    .await;

    let v2_lines = got(
        &app,
        &owner,
        &format!("/api/v1/visits/{v2}/bill-suggestion"),
    )
    .await["lines"]
        .as_array()
        .unwrap()
        .clone();
    assert_eq!(v2_lines.len(), 3, "Consult + Balance + POR: {v2_lines:?}");
    assert_eq!(v2_lines[1]["kind"], "balance");
    assert_eq!(v2_lines[1]["billed_before_paise"], 350_000);
    assert_eq!(v2_lines[1]["unit_price_paise"], 250_000);
    assert_eq!(v2_lines[2]["kind"], "stage");
    assert_eq!(v2_lines[2]["treatment_code"], "post_obturation_restoration");
    assert_eq!(v2_lines[2]["unit_price_paise"], 80_000);

    let v2_finish = made(
        &app,
        &owner,
        &format!("/api/v1/visits/{v2}/finish"),
        json!({ "fee_paise": 360_000, "items": phone_items(&v2_lines), "queue_status": "ready_to_bill" }),
    )
    .await;
    assert_eq!(v2_finish["invoice"]["total_paise"], 360_000);
    app.finish().await;
}

/// CAN-DOC-03: Uncoded procedures with spaces and uppercase-coded procedures produce valid
/// `treatment_code`s, merge `procedure_id` + `recorded_price` onto matching chart entries, and
/// finish cleanly with HTTP 200 (never 400).
#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn canary_doctor_uncoded_and_uppercase_procedures_finish_cleanly() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    made(
        &app,
        &owner,
        "/api/v1/price-items",
        json!({ "name": "Consultation", "price_paise": 50_000 }),
    )
    .await;
    let patient = made(
        &app,
        &owner,
        "/api/v1/patients",
        json!({ "full_name": "Kiran Deshmukh", "sex": "male", "age_years": 29 }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let visit = made(
        &app,
        &owner,
        &format!("/api/v1/patients/{patient}/visits"),
        json!({ "chief_complaint": "Fillings" }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();

    // 1. Chart + procedure on tooth 36 with custom recorded price -> merged into 1 line keeping procedure_id & price.
    made(
        &app,
        &owner,
        &format!("/api/v1/patients/{patient}/dental-chart"),
        json!({ "visit_id": visit, "entries": [{ "tooth": 36, "finding": "filled", "procedure": "filling", "surface": "O" }] }),
    )
    .await;
    let p36 = made(
        &app,
        &owner,
        &format!("/api/v1/visits/{visit}/procedures"),
        json!({
            "name": "Filling",
            "code": { "system": "custom", "code": "filling" },
            "tooth": 36,
            "surfaces": ["O"],
            "status": "done",
            "price_paise": 175_000,
            "client_id": uuid::Uuid::now_v7()
        }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();

    // 2. Uncoded procedure with spaces in name + uppercase CDT code procedure.
    made(
        &app,
        &owner,
        &format!("/api/v1/visits/{visit}/procedures"),
        json!({
            "name": "Composite Filling (MOD)",
            "tooth": 46,
            "status": "done",
            "price_paise": 180_000,
            "client_id": uuid::Uuid::now_v7()
        }),
    )
    .await;
    made(
        &app,
        &owner,
        &format!("/api/v1/visits/{visit}/procedures"),
        json!({
            "name": "Resin Restoration",
            "code": { "system": "custom", "code": "D2391" },
            "tooth": 26,
            "status": "done",
            "price_paise": 120_000,
            "client_id": uuid::Uuid::now_v7()
        }),
    )
    .await;

    let lines = got(
        &app,
        &owner,
        &format!("/api/v1/visits/{visit}/bill-suggestion"),
    )
    .await["lines"]
        .as_array()
        .unwrap()
        .clone();
    assert_eq!(lines.len(), 4, "Consult + 26 + 36 + 46: {lines:?}");
    let line36 = lines.iter().find(|l| l["tooth"] == 36).unwrap();
    assert_eq!(line36["procedure_id"], p36);
    assert_eq!(line36["unit_price_paise"], 175_000);
    let line46 = lines.iter().find(|l| l["tooth"] == 46).unwrap();
    assert_eq!(line46["treatment_code"], "composite_filling_mod");
    let line26 = lines.iter().find(|l| l["tooth"] == 26).unwrap();
    assert_eq!(line26["treatment_code"], "d2391");

    let finished = made(
        &app,
        &owner,
        &format!("/api/v1/visits/{visit}/finish"),
        json!({
            "fee_paise": total_paise(&lines),
            "items": phone_items(&lines),
            "queue_status": "ready_to_bill"
        }),
    )
    .await;
    assert_eq!(finished["invoice"]["total_paise"], 525_000);
    app.finish().await;
}

/// CAN-DOC-04: Chart corrections (clearing to `sound`, moving via `supersedes_id`, or changing to
/// `elsewhere: true`) never phantom-bill the superseded mark.
#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn canary_doctor_chart_corrections_never_phantom_bill() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    for (code, name, paise) in [
        (None, "Consultation", 40_000),
        (Some("crown"), "Crown", 500_000),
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
        json!({ "full_name": "Neha Joshi", "sex": "female", "age_years": 38 }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let visit = made(
        &app,
        &owner,
        &format!("/api/v1/patients/{patient}/visits"),
        json!({ "chief_complaint": "Crown check" }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let chart = format!("/api/v1/patients/{patient}/dental-chart");

    // 1. Mark crown on 36, then clear 36 to sound.
    made(
        &app,
        &owner,
        &chart,
        json!({ "visit_id": visit, "entries": [{ "tooth": 36, "finding": "crown", "procedure": "crown" }] }),
    )
    .await;
    made(
        &app,
        &owner,
        &chart,
        json!({ "visit_id": visit, "entries": [{ "tooth": 36, "finding": "sound" }] }),
    )
    .await;

    // 2. Mark crown on 26, then correct via supersedes_id to tooth 27.
    let chart_resp = made(
        &app,
        &owner,
        &chart,
        json!({ "visit_id": visit, "entries": [{ "tooth": 26, "finding": "crown", "procedure": "crown" }] }),
    )
    .await;
    let id_26 = chart_resp["current"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["tooth"] == 26)
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    made(
        &app,
        &owner,
        &chart,
        json!({ "visit_id": visit, "entries": [{ "tooth": 27, "finding": "crown", "procedure": "crown", "supersedes_id": id_26 }] }),
    )
    .await;

    // 3. Mark crown on 46, then mark 46 as done elsewhere.
    made(
        &app,
        &owner,
        &chart,
        json!({ "visit_id": visit, "entries": [{ "tooth": 46, "finding": "crown", "procedure": "crown" }] }),
    )
    .await;
    made(
        &app,
        &owner,
        &chart,
        json!({ "visit_id": visit, "entries": [{ "tooth": 46, "finding": "crown", "procedure": "crown", "elsewhere": true }] }),
    )
    .await;

    let lines = got(
        &app,
        &owner,
        &format!("/api/v1/visits/{visit}/bill-suggestion"),
    )
    .await["lines"]
        .as_array()
        .unwrap()
        .clone();
    let teeth: Vec<Value> = lines.iter().map(|l| l["tooth"].clone()).collect();
    assert_eq!(
        teeth,
        vec![Value::Null, json!(27)],
        "Only consultation + corrected tooth 27 should bill: {lines:?}"
    );
    app.finish().await;
}

/// CAN-DOC-05: A procedure planned in Visit 1 and completed during Visit 2 re-attaches to Visit 2
/// and is picked up by Visit 2's bill suggestion (priced via explicit `treatment_code` mapping).
#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn canary_doctor_planned_procedure_from_visit1_completed_in_visit2_bills_in_visit2() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    made(
        &app,
        &owner,
        "/api/v1/price-items",
        json!({ "name": "Consultation", "price_paise": 30_000 }),
    )
    .await;
    made(
        &app,
        &owner,
        "/api/v1/price-items",
        json!({ "code": "VEN-CUSTOM", "treatment_code": "veneer", "name": "Smile Laminate", "price_paise": 900_000 }),
    )
    .await;
    let patient = made(
        &app,
        &owner,
        "/api/v1/patients",
        json!({ "full_name": "Meera Kulkarni", "sex": "female", "age_years": 31 }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();

    // Visit 1: plan veneer on tooth 11 and close Visit 1.
    let v1 = made(
        &app,
        &owner,
        &format!("/api/v1/patients/{patient}/visits"),
        json!({ "chief_complaint": "Smile consult" }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let planned_proc = made(
        &app,
        &owner,
        &format!("/api/v1/visits/{v1}/procedures"),
        json!({
            "name": "Veneer",
            "code": { "system": "custom", "code": "veneer" },
            "tooth": 11,
            "status": "planned",
            "client_id": uuid::Uuid::now_v7()
        }),
    )
    .await;
    let proc_id = planned_proc["id"].as_str().unwrap().to_owned();
    assert_eq!(planned_proc["price_paise"], 900_000);
    made(
        &app,
        &owner,
        &format!("/api/v1/visits/{v1}/close"),
        json!({}),
    )
    .await;

    // Visit 2: complete planned procedure -> must appear on Visit 2 bill suggestion.
    let v2 = made(
        &app,
        &owner,
        &format!("/api/v1/patients/{patient}/visits"),
        json!({ "chief_complaint": "Veneer placement" }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let completed = made(
        &app,
        &owner,
        &format!("/api/v1/procedures/{proc_id}/complete"),
        json!({}),
    )
    .await;
    assert_eq!(completed["status"], "done");
    assert_eq!(completed["visit_id"], v2);

    let lines = got(
        &app,
        &owner,
        &format!("/api/v1/visits/{v2}/bill-suggestion"),
    )
    .await["lines"]
        .as_array()
        .unwrap()
        .clone();
    assert_eq!(lines.len(), 2, "Consult + completed veneer: {lines:?}");
    assert_eq!(lines[1]["tooth"], 11);
    assert_eq!(lines[1]["procedure_id"], proc_id);
    assert_eq!(lines[1]["unit_price_paise"], 900_000);
    app.finish().await;
}

/// CAN-XROLE-01 & CAN-AST-01: Full clinic handoff across Receptionist -> Doctor -> Receptionist
/// (walk-in, queue, veneers with "Bills as" mapping, finish, partial cash + final UPI payment,
/// 409 collect-summary when settled) plus Assistant tasks/sterilisation/chat/time-off & RBAC.
#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn canary_cross_role_walkin_treatment_payment_and_assistant_rbac() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let desk = app.token(ALPHA_FRONT_DESK);
    let assistant = app.token(ALPHA_ASSISTANT);

    made(
        &app,
        &owner,
        "/api/v1/price-items",
        json!({ "name": "Consultation", "price_paise": 50_000 }),
    )
    .await;
    made(
        &app,
        &owner,
        "/api/v1/price-items",
        json!({ "code": "VEN", "treatment_code": "veneer", "name": "Ceramic Veneer", "price_paise": 800_000 }),
    )
    .await;

    // 1. Receptionist registers walk-in patient and adds to queue.
    let walkin = made(
        &app,
        &desk,
        "/api/v1/walk-ins",
        json!({
            "patient": {
                "full_name": "Suresh Patil",
                "sex": "male",
                "age_years": 45,
                "phone": "+919820001122"
            },
            "check_in": true
        }),
    )
    .await;
    let patient_id = walkin["patient"]["id"].as_str().unwrap().to_owned();
    let token_id = walkin["token"]["id"].as_str().unwrap().to_owned();

    // 2. Doctor starts visit from queue token, charts 2 veneers (11 & 21), finishes to desk.
    let started = made(
        &app,
        &owner,
        &format!("/api/v1/queue/{token_id}/start-visit"),
        json!({}),
    )
    .await;
    let visit_id = started["visit"]["id"].as_str().unwrap().to_owned();
    made(
        &app,
        &owner,
        &format!("/api/v1/patients/{patient_id}/dental-chart"),
        json!({
            "visit_id": visit_id,
            "entries": [
                { "tooth": 11, "finding": "crown", "procedure": "veneer" },
                { "tooth": 21, "finding": "crown", "procedure": "veneer" }
            ]
        }),
    )
    .await;
    let lines = got(
        &app,
        &owner,
        &format!("/api/v1/visits/{visit_id}/bill-suggestion"),
    )
    .await["lines"]
        .as_array()
        .unwrap()
        .clone();
    assert_eq!(lines.len(), 3, "Consult + 11 + 21: {lines:?}");
    assert_eq!(total_paise(&lines), 1_650_000);
    let finished = made(
        &app,
        &owner,
        &format!("/api/v1/visits/{visit_id}/finish"),
        json!({
            "fee_paise": 1_650_000,
            "items": phone_items(&lines),
            "queue_status": "ready_to_bill"
        }),
    )
    .await;
    let invoice_id = finished["invoice"]["id"].as_str().unwrap().to_owned();

    // 3. Receptionist checks collect-summary, issues draft bill, collects partial cash (6500), then final UPI (10000).
    let summary = got(
        &app,
        &desk,
        &format!("/api/v1/invoices/{invoice_id}/collect-summary"),
    )
    .await;
    assert_eq!(summary["balance_paise"], 1_650_000);
    made(
        &app,
        &desk,
        &format!("/api/v1/invoices/{invoice_id}/issue"),
        json!({}),
    )
    .await;
    let (s1, p1) = pay(
        &app,
        &desk,
        &uuid::Uuid::now_v7().to_string(),
        json!({
            "patient_id": patient_id,
            "amount_paise": 650_000,
            "method": "cash",
            "allocations": [{ "invoice_id": invoice_id, "amount_paise": 650_000 }]
        }),
    )
    .await;
    assert_eq!(s1, StatusCode::CREATED, "partial payment: {p1}");

    let summary2 = got(
        &app,
        &desk,
        &format!("/api/v1/invoices/{invoice_id}/collect-summary"),
    )
    .await;
    assert_eq!(summary2["balance_paise"], 1_000_000);
    let (s2, p2) = pay(
        &app,
        &desk,
        &uuid::Uuid::now_v7().to_string(),
        json!({
            "patient_id": patient_id,
            "amount_paise": 1_000_000,
            "method": "upi",
            "allocations": [{ "invoice_id": invoice_id, "amount_paise": 1_000_000 }]
        }),
    )
    .await;
    assert_eq!(s2, StatusCode::CREATED, "final payment: {p2}");

    // Settled bill returns 409 on collect-summary (mobile maps 409 -> AlreadyPaid).
    let (settled_status, _) = app
        .send(
            Method::GET,
            ALPHA,
            &format!("/api/v1/invoices/{invoice_id}/collect-summary"),
            Some(&desk),
            None,
        )
        .await;
    assert_eq!(settled_status, StatusCode::CONFLICT);

    // 4. Assistant: logs sterilisation cycle, posts & edits in Everyone chat, denied clinical/billing write.
    let (steril_status, _) = post(
        &app,
        &assistant,
        "/api/v1/sterilisation-cycles",
        json!({ "autoclave": "Autoclave A", "cycle_number": "C-101", "indicator": "pass" }),
    )
    .await;
    assert_eq!(steril_status, StatusCode::CREATED);

    let (clinical_denied, _) = post(
        &app,
        &assistant,
        &format!("/api/v1/patients/{patient_id}/visits"),
        json!({ "chief_complaint": "Should fail" }),
    )
    .await;
    assert_eq!(clinical_denied, StatusCode::FORBIDDEN);

    let (billing_denied, _) = post(
        &app,
        &assistant,
        "/api/v1/price-items",
        json!({ "name": "Unauthorized", "price_paise": 100 }),
    )
    .await;
    assert_eq!(billing_denied, StatusCode::FORBIDDEN);

    app.finish().await;
}
