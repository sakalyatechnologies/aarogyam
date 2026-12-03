//! The bill a phone makes, end to end on a real database: the requests the staff apps send when a
//! doctor treats several teeth in one visit (chart marks with the visit, one procedure per tooth
//! with the treatment's id as its code), then the suggested bill and the finish with its lines.
//! The draft bill must hold the consultation and every tooth once, at the price list's prices.
#![expect(
    clippy::unwrap_used,
    reason = "tests fail loudly instead of returning errors"
)]

mod support;

use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use support::people::*;
use support::{ALPHA, TestApp};

async fn made(app: &TestApp, token: &str, path: &str, body: Value) -> Value {
    let (status, made) = app
        .send(Method::POST, ALPHA, path, Some(token), Some(body))
        .await;
    assert!(status.is_success(), "{path} {status} {made}");
    made
}

async fn got(app: &TestApp, token: &str, path: &str) -> Value {
    let (status, body) = app.send(Method::GET, ALPHA, path, Some(token), None).await;
    assert_eq!(status, StatusCode::OK, "{path} {body}");
    body
}

/// The lines as the phone's bill editor sends them (`BillEditor.items`): the tooth in the
/// description, and the tooth, treatment and procedure echoed back.
fn phone_items(lines: &[Value]) -> Vec<Value> {
    lines
        .iter()
        .map(|l| {
            let description = l["tooth"].as_u64().map_or_else(
                || l["description"].as_str().unwrap().to_owned(),
                |tooth| format!("{} (tooth {tooth})", l["description"].as_str().unwrap()),
            );
            json!({ "description": description, "quantity": 1, "unit_price_paise": l["unit_price_paise"],
                "gst_rate": l["gst_rate"], "price_item_id": l["price_item_id"], "procedure_id": l["procedure_id"],
                "tooth": l["tooth"], "treatment_code": l["treatment_code"] })
        })
        .collect()
}

/// The clinic's price list, a patient and an open visit; returns the patient and the visit.
async fn open_visit(app: &TestApp, owner: &str) -> (String, String) {
    for (code, name, paise) in [
        (None, "Consultation", 50_000),
        (Some("filling"), "Filling", 150_000),
        (Some("rct_access_opening"), "Access opening", 200_000),
    ] {
        made(
            app,
            owner,
            "/api/v1/price-items",
            json!({ "code": code, "name": name, "price_paise": paise }),
        )
        .await;
    }
    let patient = made(
        app,
        owner,
        "/api/v1/patients",
        json!({ "full_name": "Ravi Kale", "sex": "male", "age_years": 41 }),
    )
    .await;
    let patient = patient["id"].as_str().unwrap().to_owned();
    let visit = made(
        app,
        owner,
        &format!("/api/v1/patients/{patient}/visits"),
        json!({ "chief_complaint": "Fillings" }),
    )
    .await;
    let visit = visit["id"].as_str().unwrap().to_owned();

    (patient, visit)
}

/// What the phone sends for the visit's work: the tooth sheet's "Select several" save (one chart
/// request for the group, with the visit), one procedure per tooth coded with the treatment's id,
/// and a root canal started on 16 (in progress, a chart mark only).
async fn phone_saves(app: &TestApp, owner: &str, patient: &str, visit: &str) {
    // The tooth sheet's "Select several" save: one chart request for the group, with the visit.
    let chart = format!("/api/v1/patients/{patient}/dental-chart");
    let marks: Vec<Value> = [36, 46, 26]
        .iter()
        .map(|t| json!({ "tooth": t, "finding": "filled", "procedure": "filling", "surface": "O" }))
        .collect();
    made(
        app,
        owner,
        &chart,
        json!({ "visit_id": visit, "entries": marks }),
    )
    .await;
    // Then one procedure per tooth, coded with the treatment's id.
    for tooth in [36, 46, 26] {
        made(
            app,
            owner,
            &format!("/api/v1/visits/{visit}/procedures"),
            json!({ "name": "Filling", "code": { "system": "custom", "code": "filling" }, "tooth": tooth,
                "surfaces": ["O"], "status": "done", "client_id": uuid::Uuid::now_v7() }),
        )
        .await;
    }
    // And a root canal started on 16: in progress, a chart mark only.
    made(app, owner, &chart, json!({ "visit_id": visit, "entries": [{
        "tooth": 16, "finding": "root_canal", "procedure": "rct_access_opening", "in_progress": true }] }))
    .await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn three_teeth_and_a_stage_in_one_visit_bill_the_consultation_and_each_tooth_once() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let (patient, visit) = open_visit(&app, &owner).await;
    phone_saves(&app, &owner, &patient, &visit).await;

    let lines = got(
        &app,
        &owner,
        &format!("/api/v1/visits/{visit}/bill-suggestion"),
    )
    .await["lines"]
        .as_array()
        .unwrap()
        .clone();
    let shown: Vec<(Value, Value, Value)> = lines
        .iter()
        .map(|l| {
            (
                l["kind"].clone(),
                l["tooth"].clone(),
                l["unit_price_paise"].clone(),
            )
        })
        .collect();
    assert_eq!(
        shown,
        vec![
            (json!("consultation"), Value::Null, json!(50_000)),
            (json!("stage"), json!(16), json!(200_000)),
            (json!("treatment"), json!(26), json!(150_000)),
            (json!("treatment"), json!(36), json!(150_000)),
            (json!("treatment"), json!(46), json!(150_000)),
        ],
        "one line per tooth, each once: {lines:?}"
    );

    // The phone's finish: the bill's lines, their total as the fee, sent for payment.
    let finished = made(
        &app,
        &owner,
        &format!("/api/v1/visits/{visit}/finish"),
        json!({ "fee_paise": 700_000, "items": phone_items(&lines), "queue_status": "ready_to_bill" }),
    )
    .await;
    let invoice = finished["invoice"]["id"]
        .as_str()
        .expect("a draft bill")
        .to_owned();
    let bill = got(&app, &owner, &format!("/api/v1/invoices/{invoice}")).await;
    assert_eq!(bill["status"], "draft");
    assert_eq!(bill["total_paise"], 700_000, "{bill}");
    let items = bill["items"].as_array().unwrap();
    assert_eq!(items.len(), 5, "{bill}");
    assert_eq!(items[0]["description"], "Consultation");
    let teeth: Vec<Value> = items.iter().map(|i| i["tooth"].clone()).collect();
    assert_eq!(
        teeth,
        vec![Value::Null, json!(16), json!(26), json!(36), json!(46)]
    );
}
