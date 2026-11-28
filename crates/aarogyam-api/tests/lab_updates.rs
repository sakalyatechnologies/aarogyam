//! Lab updates to the patient on a real database: off by default, one `lab.update` when the
//! order comes back with the switch on and reminders consent, a skip without consent, never a
//! word about the work, and nothing across clinics.
#![expect(
    clippy::unwrap_used,
    reason = "tests fail loudly instead of returning errors"
)]

mod support;

use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use support::people::*;
use support::{ALPHA, BETA, TestApp};

async fn post(app: &TestApp, host: &str, token: &str, path: &str, body: Value) -> Value {
    let (status, value) = app
        .send(Method::POST, host, path, Some(token), Some(body))
        .await;
    assert!(status.is_success(), "POST {path}: {status} {value}");
    value
}

fn id(value: &Value) -> String {
    value["id"].as_str().unwrap().to_owned()
}

async fn patient(app: &TestApp, owner: &str, name: &str, email: &str, consent: bool) -> String {
    let made = post(
        app,
        ALPHA,
        owner,
        "/api/v1/patients",
        json!({ "full_name": name, "email": email }),
    )
    .await;
    let patient = id(&made);
    if consent {
        post(
            app,
            ALPHA,
            owner,
            &format!("/api/v1/patients/{patient}/consents"),
            json!({ "purpose": "reminders", "method": "verbal" }),
        )
        .await;
    }
    patient
}

/// A crown sent to a new lab for `patient`; returns the order.
async fn sent_order(app: &TestApp, owner: &str, patient: &str) -> String {
    let vendor = post(
        app,
        ALPHA,
        owner,
        "/api/v1/lab-vendors",
        json!({ "name": format!("Lab {}", uuid::Uuid::new_v4()) }),
    )
    .await;
    let order = post(
        app,
        ALPHA,
        owner,
        "/api/v1/lab-orders",
        json!({ "vendor_id": id(&vendor), "patient_id": patient, "send": true,
                "items": [{ "work_type": "Crown", "teeth": [36] }] }),
    )
    .await;
    id(&order)
}

async fn move_to(app: &TestApp, host: &str, token: &str, order: &str, status: &str) -> StatusCode {
    app.send(
        Method::POST,
        host,
        &format!("/api/v1/lab-orders/{order}/status"),
        Some(token),
        Some(json!({ "status": status })),
    )
    .await
    .0
}

/// The patient's lab update messages: status, skip reason, variables.
async fn updates(app: &TestApp, patient: &str) -> Vec<(String, Option<String>, Value)> {
    sqlx::query_as(
        "select status, skip_reason, variables from aarogyam.messages
         where patient_id = $1::uuid and kind = 'lab.update' order by created_at, id",
    )
    .bind(patient)
    .fetch_all(&app.owner)
    .await
    .unwrap()
}

async fn switch(app: &TestApp, token: &str, on: bool) {
    let (status, body) = app
        .send(
            Method::PATCH,
            ALPHA,
            "/api/v1/settings/notifications",
            Some(token),
            Some(json!({ "lab_updates": on })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["lab_updates"], on);
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn lab_work_back_tells_the_patient_only_when_switched_on_and_consented() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let (status, settings) = app
        .send(
            Method::GET,
            ALPHA,
            "/api/v1/settings/notifications",
            Some(&owner),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(settings["lab_updates"], false, "off by default");

    // Off: work comes back and nobody is told.
    let ravi = patient(&app, &owner, "Ravi Kumar", "ravi@example.in", true).await;
    let first = sent_order(&app, &owner, &ravi).await;
    assert_eq!(
        move_to(&app, ALPHA, &owner, &first, "received").await,
        StatusCode::OK
    );
    assert!(updates(&app, &ravi).await.is_empty(), "switched off");

    // On: moving along the way says nothing; back from the lab queues one message.
    switch(&app, &owner, true).await;
    let second = sent_order(&app, &owner, &ravi).await;
    assert_eq!(
        move_to(&app, ALPHA, &owner, &second, "in_progress").await,
        StatusCode::OK
    );
    assert!(updates(&app, &ravi).await.is_empty(), "not back yet");
    assert_eq!(
        move_to(&app, ALPHA, &owner, &second, "received").await,
        StatusCode::OK
    );
    let queued = updates(&app, &ravi).await;
    assert_eq!(queued.len(), 1, "{queued:?}");
    assert_eq!(queued[0].0, "queued");
    // Only the clinic's name is filled in later: nothing about the work or the patient.
    assert_eq!(queued[0].2, json!({}));
    // Fitting it sends nothing more.
    assert_eq!(
        move_to(&app, ALPHA, &owner, &second, "fitted").await,
        StatusCode::OK
    );
    assert_eq!(updates(&app, &ravi).await.len(), 1);

    // No reminders consent: recorded as skipped with the reason, never queued.
    let tara = patient(&app, &owner, "Tara Nair", "tara@example.in", false).await;
    let third = sent_order(&app, &owner, &tara).await;
    move_to(&app, ALPHA, &owner, &third, "received").await;
    let skipped = updates(&app, &tara).await;
    assert_eq!(skipped.len(), 1);
    assert_eq!(
        (skipped[0].0.as_str(), skipped[0].1.as_deref()),
        ("skipped", Some("no_consent"))
    );

    // Another clinic can't move Alpha's order, so it can't make a message either.
    let fourth = sent_order(&app, &owner, &ravi).await;
    assert_eq!(
        move_to(&app, BETA, &app.token(BETA_OWNER), &fourth, "received").await,
        StatusCode::NOT_FOUND
    );
    assert_eq!(updates(&app, &ravi).await.len(), 1);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn the_lab_update_template_names_the_clinic_only() {
    let app = TestApp::start().await;
    let rows: Vec<(String, String, String)> = sqlx::query_as(
        "select t.channel, t.language, t.body from aarogyam.message_templates t
         join aarogyam.organizations o on o.id = t.org_id
         where o.slug = 'alpha' and t.key = 'lab.update' order by 1, 2",
    )
    .fetch_all(&app.owner)
    .await
    .unwrap();
    assert_eq!(rows.len(), 6, "email and WhatsApp in three languages");
    for (_, _, body) in &rows {
        aarogyam_domain::messaging::placeholders("lab.update", body).unwrap();
        assert!(body.contains("{{clinic_name}}"), "{body}");
    }
    app.finish().await;
}
