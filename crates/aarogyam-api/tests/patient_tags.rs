//! Patient tags: set, lowercased and deduped, the limits, suggestions with counts, clinic
//! isolation, and a campaign audience that filters by tag.
#![expect(
    clippy::unwrap_used,
    reason = "tests fail loudly instead of returning errors"
)]

mod support;

use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use support::people::*;
use support::{ALPHA, BETA, TestApp};

async fn register(app: &TestApp, token: &str, name: &str) -> String {
    let body = json!({ "full_name": name });
    let (status, value) = app
        .send(
            Method::POST,
            ALPHA,
            "/api/v1/patients",
            Some(token),
            Some(body),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{value}");
    value["id"].as_str().unwrap().to_owned()
}

async fn put_tags(
    app: &TestApp,
    host: &str,
    token: &str,
    id: &str,
    tags: &Value,
) -> (StatusCode, Value) {
    let path = format!("/api/v1/patients/{id}/tags");
    app.send(
        Method::PUT,
        host,
        &path,
        Some(token),
        Some(json!({ "tags": tags })),
    )
    .await
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn tags_are_set_lowercased_deduped_limited_counted_and_clinic_scoped() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let asha = register(&app, &owner, "Asha Verma").await;
    let ravi = register(&app, &owner, "Ravi Kumar").await;

    let (status, saved) = put_tags(
        &app,
        ALPHA,
        &owner,
        &asha,
        &json!(["VIP", " vip ", "Braces"]),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["tags"], json!(["vip", "braces"]));
    let (_, record) = app
        .send(
            Method::GET,
            ALPHA,
            &format!("/api/v1/patients/{asha}"),
            Some(&owner),
            None,
        )
        .await;
    assert_eq!(record["tags"], json!(["vip", "braces"]));

    let (status, _) = put_tags(&app, ALPHA, &owner, &ravi, &json!(["VIP"])).await;
    assert_eq!(status, StatusCode::OK);

    // Too many, or a bad tag, is 422 and changes nothing.
    let eleven: Vec<String> = (0..11).map(|n| format!("t{n}")).collect();
    let (status, _) = put_tags(&app, ALPHA, &owner, &asha, &json!(eleven)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = put_tags(&app, ALPHA, &owner, &asha, &json!([""])).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = put_tags(&app, ALPHA, &owner, &asha, &json!(["x".repeat(41)])).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (_, record) = app
        .send(
            Method::GET,
            ALPHA,
            &format!("/api/v1/patients/{asha}"),
            Some(&owner),
            None,
        )
        .await;
    assert_eq!(record["tags"], json!(["vip", "braces"]));

    // Suggestions: most used first, with counts.
    let (status, list) = app
        .send(
            Method::GET,
            ALPHA,
            "/api/v1/patient-tags",
            Some(&owner),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(
        list["items"],
        json!([{ "tag": "vip", "patients": 2 }, { "tag": "braces", "patients": 1 }])
    );

    // Another clinic finds nothing, and sees none of Alpha's tags.
    let beta = app.token(BETA_OWNER);
    let (status, _) = put_tags(&app, BETA, &beta, &asha, &json!(["x"])).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, list) = app
        .send(Method::GET, BETA, "/api/v1/patient-tags", Some(&beta), None)
        .await;
    assert_eq!(list["items"], json!([]));
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn an_audience_tag_filter_counts_the_tagged_patient_whatever_the_case() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let asha = register(&app, &owner, "Asha Verma").await;
    register(&app, &owner, "Ravi Kumar").await;
    put_tags(&app, ALPHA, &owner, &asha, &json!(["VIP"])).await;
    let body = json!({ "filter": { "kind": "tag", "tag": "VIP" } });
    let (status, made) = app
        .send(
            Method::POST,
            ALPHA,
            "/api/v1/audiences/preview",
            Some(&owner),
            Some(body),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{made}");
    assert_eq!(made["count"], 1);
}

/// The system tag `self_registered` is hidden, reserved, and kept when staff replace the tags.
#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn the_system_tag_is_hidden_reserved_and_kept() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let priya = register(&app, &owner, "Priya Nair").await;
    sqlx::query("update aarogyam.patients set tags = array['self_registered'] where id = $1::uuid")
        .bind(&priya)
        .execute(&app.owner)
        .await
        .unwrap();

    let (status, saved) = put_tags(&app, ALPHA, &owner, &priya, &json!(["VIP"])).await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["tags"], json!(["vip"]));
    let stored: Vec<String> = sqlx::query_scalar(
        "select unnest(tags) from aarogyam.patients where id = $1::uuid order by 1",
    )
    .bind(&priya)
    .fetch_all(&app.owner)
    .await
    .unwrap();
    assert_eq!(stored, ["self_registered", "vip"]);
    let (_, record) = app
        .send(
            Method::GET,
            ALPHA,
            &format!("/api/v1/patients/{priya}"),
            Some(&owner),
            None,
        )
        .await;
    assert_eq!(record["tags"], json!(["vip"]));
    let (_, counts) = app
        .send(
            Method::GET,
            ALPHA,
            "/api/v1/patient-tags",
            Some(&owner),
            None,
        )
        .await;
    assert!(!counts.to_string().contains("self_registered"), "{counts}");

    let (status, _) = put_tags(&app, ALPHA, &owner, &priya, &json!(["Self_Registered"])).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    app.finish().await;
}
