//! Two-way patient threads (BK-8) on a real database, against fake Meta payloads only: inbound
//! messages land in the right clinic's thread (its own number, or the shared number's clinic),
//! unknown numbers become unmatched threads, replies queue and go out as free text inside the
//! 24-hour window and are refused outside it, and none of it crosses clinics or reaches logs.
#![expect(
    clippy::unwrap_used,
    reason = "tests fail loudly instead of returning errors"
)]
#![expect(
    clippy::too_many_lines,
    reason = "each test follows one flow from start to finish"
)]

mod support;

use std::sync::{Arc, Mutex};

use aarogyam_notify::whatsapp::{Costs, Meta};
use aarogyam_notify::{Notifier, PortalLinks, WhatsappSetup};
use axum::http::{Method, StatusCode};
use secrecy::SecretString;
use serde_json::{Value, json};
use support::people::*;
use support::{ALPHA, BETA, TestApp, send_with_headers};
use time::OffsetDateTime;
use uuid::Uuid;

const APP_SECRET: &str = "test-app-secret";
const PATH: &str = "/api/v1/patient-threads";

type Seen = Arc<Mutex<Vec<(String, Value)>>>;

/// A fake Graph API that accepts every send on any phone number id and keeps `(number_id, body)`.
async fn fake_meta() -> (String, Seen) {
    let seen: Seen = Arc::new(Mutex::new(Vec::new()));
    let s = Arc::clone(&seen);
    let router = axum::Router::new().route(
        "/{number_id}/messages",
        axum::routing::post(
            move |axum::extract::Path(number_id): axum::extract::Path<String>,
                  axum::Json(body): axum::Json<Value>| {
                let s = Arc::clone(&s);
                async move {
                    s.lock().unwrap().push((number_id, body));
                    (
                        StatusCode::OK,
                        r#"{"messaging_product":"whatsapp","messages":[{"id":"wamid.OUT1"}]}"#,
                    )
                }
            },
        ),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    (format!("http://{address}"), seen)
}

async fn start(graph: Option<&str>) -> TestApp {
    let setup = WhatsappSetup {
        sender: graph.map(|url| Meta::new(SecretString::from("token"), "123456", url).unwrap()),
        app_secret: Some(SecretString::from(APP_SECRET)),
        verify_token: Some(SecretString::from("verify")),
        costs: Costs::default(),
        daily_budget: 0,
    };
    TestApp::start_custom(sakalya_http::HttpConfig::default(), move |state| {
        state.with_notifier(Notifier::log(PortalLinks::default()).with_whatsapp(setup))
    })
    .await
}

async fn call(
    app: &TestApp,
    host: &str,
    who: Uuid,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let token = app.token(who);
    app.send(method, host, path, Some(&token), body).await
}

async fn patient(app: &TestApp, host: &str, owner: Uuid, phone: &str) -> String {
    let body = json!({ "full_name": "Asha K", "phone": phone });
    let (status, made) = call(
        app,
        host,
        owner,
        Method::POST,
        "/api/v1/patients",
        Some(body),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    made["id"].as_str().unwrap().to_owned()
}

/// An inbound text from `from` to the number `number_id`, sent now.
fn inbound(number_id: &str, from: &str, wamid: &str, text: &str) -> Value {
    let now = OffsetDateTime::now_utc().unix_timestamp();
    json!({ "object": "whatsapp_business_account", "entry": [{ "id": "1", "changes": [{
        "field": "messages",
        "value": {
            "messaging_product": "whatsapp",
            "metadata": { "display_phone_number": "15550001111", "phone_number_id": number_id },
            "contacts": [{ "profile": { "name": "Asha" }, "wa_id": from }],
            "messages": [{ "from": from, "id": wamid, "timestamp": now.to_string(), "type": "text", "text": { "body": text } }]
        }
    }]}]})
}

async fn webhook(app: &TestApp, body: &Value) -> StatusCode {
    let signed = aarogyam_notify::hub_signature::sign(
        &SecretString::from(APP_SECRET),
        body.to_string().as_bytes(),
    );
    let headers = [("x-hub-signature-256", signed.as_str())];
    let (status, _) = send_with_headers(
        &app.router,
        Method::POST,
        "localhost",
        "/api/v1/webhooks/whatsapp",
        None,
        Some(body.clone()),
        &headers,
    )
    .await;
    status
}

async fn drain(app: &TestApp) {
    let (status, report) = app
        .send(
            Method::POST,
            "localhost",
            "/api/v1/internal/outbox/drain",
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{report}");
}

/// Gives Alpha its own number, so tests don't depend on the shared number's guesswork.
async fn own_number(app: &TestApp, slug: &str, number_id: &str) {
    sqlx::query(
        "update aarogyam.org_settings set whatsapp_phone_number_id = $2
         where org_id = (select id from aarogyam.organizations where slug = $1)",
    )
    .bind(slug)
    .bind(number_id)
    .execute(&app.owner)
    .await
    .unwrap();
}

#[derive(Clone, Default)]
struct Logs(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for Logs {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn a_patients_message_opens_a_thread_and_the_desk_replies_in_the_window() {
    let logs = Logs::default();
    let writer = logs.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_writer(move || writer.clone())
        .finish();
    let _guard = tracing::subscriber::set_default(subscriber);

    let (graph, seen) = fake_meta().await;
    let app = start(Some(&graph)).await;
    own_number(&app, "alpha", "777001").await;
    let asha = patient(&app, ALPHA, ALPHA_OWNER, "98765 43210").await;

    let secret = "xyzzy-tooth-ache-17";
    let message = inbound("777001", "919876543210", "wamid.IN1", secret);
    assert_eq!(webhook(&app, &message).await, StatusCode::OK);
    // Meta delivers again: stored once.
    assert_eq!(webhook(&app, &message).await, StatusCode::OK);

    let (status, list) = call(&app, ALPHA, ALPHA_FRONT_DESK, Method::GET, PATH, None).await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(list["unread_threads"], 1);
    let thread = &list["items"][0];
    assert_eq!(thread["patient_id"], asha.as_str());
    assert_eq!(thread["patient_name"], "Asha K");
    assert_eq!(thread["phone"], "+919876543210");
    assert_eq!(thread["unread_count"], 1);
    assert_eq!(thread["last_body"], secret);
    assert_eq!(thread["can_reply"], true);
    let id = thread["id"].as_str().unwrap().to_owned();

    let (status, detail) = call(
        &app,
        ALPHA,
        ALPHA_FRONT_DESK,
        Method::GET,
        &format!("{PATH}/{id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{detail}");
    assert_eq!(detail["messages"].as_array().unwrap().len(), 1);
    assert_eq!(detail["messages"][0]["direction"], "inbound");

    let client_id = Uuid::now_v7().to_string();
    let reply = json!({ "body": " See you at 5 pm \n", "client_id": client_id });
    let path = format!("{PATH}/{id}/replies");
    let (status, replied) = call(
        &app,
        ALPHA,
        ALPHA_FRONT_DESK,
        Method::POST,
        &path,
        Some(reply.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{replied}");
    assert_eq!(replied["thread"]["unread_count"], 0);
    let messages = replied["messages"].as_array().unwrap();
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[1]["direction"], "outbound");
    assert_eq!(messages[1]["body"], "See you at 5 pm");
    assert_eq!(messages[1]["status"], "queued");
    // A retry after a lost answer queues nothing twice.
    let (status, again) = call(
        &app,
        ALPHA,
        ALPHA_FRONT_DESK,
        Method::POST,
        &path,
        Some(reply),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(again["messages"].as_array().unwrap().len(), 2);

    drain(&app).await;
    let sent = seen.lock().unwrap().clone();
    assert_eq!(sent.len(), 1, "{sent:?}");
    assert_eq!(sent[0].0, "777001");
    assert_eq!(sent[0].1["type"], "text");
    assert_eq!(sent[0].1["text"]["body"], "See you at 5 pm");
    assert_eq!(sent[0].1["to"], "919876543210");
    let (_, detail) = call(
        &app,
        ALPHA,
        ALPHA_FRONT_DESK,
        Method::GET,
        &format!("{PATH}/{id}"),
        None,
    )
    .await;
    assert_eq!(detail["messages"][1]["status"], "sent");

    let (status, _) = call(
        &app,
        ALPHA,
        ALPHA_FRONT_DESK,
        Method::POST,
        &format!("{PATH}/{id}/read"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // Past the 24-hour window only a template may go.
    sqlx::query(
        "update aarogyam.patient_threads set last_inbound_at = now() - interval '25 hours'",
    )
    .execute(&app.owner)
    .await
    .unwrap();
    let late = json!({ "body": "Are you coming?", "client_id": Uuid::now_v7().to_string() });
    let (status, refused) = call(
        &app,
        ALPHA,
        ALPHA_FRONT_DESK,
        Method::POST,
        &path,
        Some(late),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
    assert_eq!(refused["error"]["code"], "window_closed", "{refused}");
    let empty = json!({ "body": "  ", "client_id": Uuid::now_v7().to_string() });
    let (status, _) = call(
        &app,
        ALPHA,
        ALPHA_FRONT_DESK,
        Method::POST,
        &path,
        Some(empty),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let written = String::from_utf8_lossy(&logs.0.lock().unwrap()).to_string();
    for needle in [secret, "See you at 5 pm", "9876543210", "Asha"] {
        assert!(!written.contains(needle), "{needle} reached the logs");
    }
    // The change history keeps neither the text nor the phone.
    let audited: i64 = sqlx::query_scalar(
        "select count(*) from audit.audit_log a where a.row_data::text like '%xyzzy%'
            or a.row_data::text like '%9876543210%'",
    )
    .fetch_one(&app.owner)
    .await
    .unwrap_or(0);
    assert_eq!(audited, 0);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn unknown_numbers_are_unmatched_and_the_shared_number_finds_the_clinic() {
    let app = start(None).await;
    own_number(&app, "alpha", "777001").await;
    // A number no patient of Alpha has: an unmatched thread, no patient created.
    let message = inbound("777001", "919000000001", "wamid.U1", "Do you do braces?");
    assert_eq!(webhook(&app, &message).await, StatusCode::OK);
    let (_, list) = call(&app, ALPHA, ALPHA_OWNER, Method::GET, PATH, None).await;
    let thread = &list["items"][0];
    assert_eq!(thread["patient_id"], Value::Null);
    assert_eq!(thread["contact_name"], "Asha");
    assert_eq!(thread["can_reply"], false);
    let id = thread["id"].as_str().unwrap().to_owned();
    let reply = json!({ "body": "Yes", "client_id": Uuid::now_v7().to_string() });
    let (status, refused) = call(
        &app,
        ALPHA,
        ALPHA_OWNER,
        Method::POST,
        &format!("{PATH}/{id}/replies"),
        Some(reply),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["error"]["code"], "thread_unmatched", "{refused}");
    let patients: i64 = sqlx::query_scalar(
        "select count(*) from aarogyam.patients where phone_e164 = '+919000000001'",
    )
    .fetch_one(&app.owner)
    .await
    .unwrap();
    assert_eq!(patients, 0);

    // On the shared number with no clinic to go by, nothing is stored; once Beta has written
    // to the phone, its replies are Beta's.
    let stray = inbound("123456", "919000000002", "wamid.S1", "hello");
    assert_eq!(webhook(&app, &stray).await, StatusCode::OK);
    let stored: i64 = sqlx::query_scalar("select count(*) from aarogyam.patient_thread_messages")
        .fetch_one(&app.owner)
        .await
        .unwrap();
    assert_eq!(stored, 1);
    let ravi = patient(&app, BETA, BETA_OWNER, "+919000000002").await;
    sqlx::query(
        "insert into aarogyam.messages (org_id, patient_id, channel, kind, purpose, template_key,
                                        status, sent_at, processed_at, provider, provider_message_id)
         select p.org_id, p.id, 'whatsapp', 'care.note', 'care', 'care.note', 'sent', now(), now(),
                'meta', 'wamid.BETA1'
         from aarogyam.patients p where p.id = $1::uuid",
    )
    .bind(&ravi)
    .execute(&app.owner)
    .await
    .unwrap();
    let answer = inbound("123456", "919000000002", "wamid.S2", "Thanks");
    assert_eq!(webhook(&app, &answer).await, StatusCode::OK);
    let (_, theirs) = call(&app, BETA, BETA_OWNER, Method::GET, PATH, None).await;
    assert_eq!(theirs["items"].as_array().unwrap().len(), 1, "{theirs}");
    assert_eq!(theirs["items"][0]["patient_id"], ravi.as_str());
    app.finish().await;
}

/// Beta's owner gets 404 for Alpha's thread on every route and sees none of it over HTTP or
/// directly (row-level security); a role without messages.send gets 403.
#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn threads_stay_in_their_clinic_and_need_messages_send() {
    let app = start(None).await;
    own_number(&app, "alpha", "777001").await;
    patient(&app, ALPHA, ALPHA_OWNER, "98765 43210").await;
    let message = inbound("777001", "919876543210", "wamid.X1", "Hi");
    assert_eq!(webhook(&app, &message).await, StatusCode::OK);
    let (_, list) = call(&app, ALPHA, ALPHA_OWNER, Method::GET, PATH, None).await;
    let id = list["items"][0]["id"].as_str().unwrap().to_owned();

    let (status, theirs) = call(&app, BETA, BETA_OWNER, Method::GET, PATH, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(theirs["items"], json!([]));
    let reply = json!({ "body": "Hello", "client_id": Uuid::now_v7().to_string() });
    for (method, path, body) in [
        (Method::GET, format!("{PATH}/{id}"), None),
        (
            Method::POST,
            format!("{PATH}/{id}/replies"),
            Some(reply.clone()),
        ),
        (Method::POST, format!("{PATH}/{id}/read"), None),
    ] {
        let (status, _) = call(&app, BETA, BETA_OWNER, method.clone(), &path, body.clone()).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method} {path}");
        // Beta's owner on Alpha's host isn't a member there.
        let (status, _) = call(&app, ALPHA, BETA_OWNER, method, &path, body).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path} on alpha");
    }

    let (alpha, beta) = (app.clinic_id("alpha").await, app.clinic_id("beta").await);
    let db = app.api_db();
    for table in [
        "aarogyam.patient_threads",
        "aarogyam.patient_thread_messages",
    ] {
        for (org, expected) in [(alpha, 1_i64), (beta, 0)] {
            let query = format!("select count(*) from {table}");
            let seen = db
                .scoped(&sakalya_db::Scope::tenant(org), async |tx| {
                    sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(query))
                        .fetch_one(tx.conn())
                        .await
                        .map_err(sakalya_db::DbError::from)
                })
                .await
                .unwrap();
            assert_eq!(seen, expected, "{table}");
        }
    }

    let (status, _) = call(&app, ALPHA, ALPHA_NOTHING, Method::GET, PATH, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = call(
        &app,
        ALPHA,
        ALPHA_NOTHING,
        Method::GET,
        &format!("{PATH}/{id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    app.finish().await;
}

/// Linking an unmatched thread: once, to a patient of the same clinic, then replies are allowed.
#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn staff_link_an_unmatched_thread_once_inside_their_clinic() {
    let app = start(None).await;
    own_number(&app, "alpha", "777001").await;
    let message = inbound("777001", "919000000001", "wamid.L1", "Do you do braces?");
    assert_eq!(webhook(&app, &message).await, StatusCode::OK);
    let (_, list) = call(&app, ALPHA, ALPHA_OWNER, Method::GET, PATH, None).await;
    let id = list["items"][0]["id"].as_str().unwrap().to_owned();
    let asha = patient(&app, ALPHA, ALPHA_OWNER, "+919111111111").await;
    let other = patient(&app, BETA, BETA_OWNER, "+919222222222").await;
    let link = format!("{PATH}/{id}/patient");

    // Another clinic's member and another clinic's patient are both 404.
    let body = json!({ "patient_id": asha });
    let (status, _) = call(
        &app,
        BETA,
        BETA_OWNER,
        Method::POST,
        &link,
        Some(body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let foreign = json!({ "patient_id": other });
    let (status, _) = call(&app, ALPHA, ALPHA_OWNER, Method::POST, &link, Some(foreign)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // A soft-deleted patient cannot be linked either.
    let gone = patient(&app, ALPHA, ALPHA_OWNER, "+919333333333").await;
    sqlx::query("update aarogyam.patients set deleted_at = now() where id = $1::uuid")
        .bind(&gone)
        .execute(&app.owner)
        .await
        .unwrap();
    let deleted = json!({ "patient_id": gone });
    let (status, _) = call(&app, ALPHA, ALPHA_OWNER, Method::POST, &link, Some(deleted)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, linked) = call(
        &app,
        ALPHA,
        ALPHA_OWNER,
        Method::POST,
        &link,
        Some(body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{linked}");
    assert_eq!(linked["thread"]["patient_id"], asha.as_str());
    let (status, again) = call(&app, ALPHA, ALPHA_OWNER, Method::POST, &link, Some(body)).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(again["error"]["code"], "already_linked", "{again}");

    // The reply is no longer refused as unmatched (it may be, or not, inside the window).
    let reply = json!({ "body": "Yes", "client_id": Uuid::now_v7().to_string() });
    let (status, sent) = call(
        &app,
        ALPHA,
        ALPHA_OWNER,
        Method::POST,
        &format!("{PATH}/{id}/replies"),
        Some(reply),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{sent}");
    app.finish().await;
}
