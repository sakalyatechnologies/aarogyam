//! Clinic registration and onboarding: the public form, the console's decisions, the clinic
//! detail page and inviting staff from the console. Supabase is a fake that counts calls.
#![expect(
    clippy::unwrap_used,
    reason = "test helpers fail loudly instead of returning errors"
)]

mod support;

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use aarogyam_api::TokenCheck;
use aarogyam_app::accounts::{AccountFuture, AuthUid, SignInAccounts};
use aarogyam_domain::patient::Email;
use axum::http::{Method, StatusCode};
use sakalya_http::HttpConfig;
use serde_json::{Value, json};
use support::people::{ALPHA_OWNER, STAFF, STRANGER};
use support::{ALPHA, CONSOLE, TestApp, dev_tokens};
use uuid::Uuid;

const PUBLIC: &str = "app.localtest.me";

/// Counts accounts made sure of, as Supabase's Admin API would make them.
#[derive(Debug, Default)]
struct FakeAccounts {
    calls: AtomicUsize,
    emails: std::sync::Mutex<Vec<String>>,
}

impl SignInAccounts for FakeAccounts {
    fn ensure_user<'a>(&'a self, email: &'a Email) -> AccountFuture<'a> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.emails.lock().unwrap().push(email.as_str().to_owned());
        Box::pin(async { Ok(AuthUid::from_uuid(Uuid::now_v7())) })
    }
}

async fn start(accounts: &Arc<FakeAccounts>) -> TestApp {
    let accounts: Arc<dyn SignInAccounts> = Arc::clone(accounts) as _;
    TestApp::start_configured(
        HttpConfig::default(),
        TokenCheck::Dev(dev_tokens()),
        move |state| state.with_accounts(accounts),
    )
    .await
}

fn application(email: &str) -> Value {
    json!({
        "clinic_name": "Lotus Dental Care",
        "city": "Pune",
        "contact_name": "Lata Kulkarni",
        "email": email,
        "phone": "98765 43210",
        "message": "Two chairs."
    })
}

async fn apply(app: &TestApp, body: Value) -> (StatusCode, Value) {
    app.send(
        Method::POST,
        PUBLIC,
        "/api/v1/registrations",
        None,
        Some(body),
    )
    .await
}

async fn pending(app: &TestApp, staff: &str) -> Vec<Value> {
    let (status, list) = app
        .send(
            Method::GET,
            CONSOLE,
            "/api/v1/console/applications?status=pending",
            Some(staff),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    list["items"].as_array().unwrap().clone()
}

async fn count(app: &TestApp, sql: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(sql.to_owned()))
        .fetch_one(&app.owner)
        .await
        .unwrap()
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn registration_always_answers_the_same_and_collapses_duplicates() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    let (first_status, first) = apply(&app, application("Lata@Lotus.test")).await;
    assert_eq!(first_status, StatusCode::ACCEPTED);
    // Again from the same address, and from an address that already belongs to a clinic
    // owner: the answer is the same, so it reveals nothing.
    let (status, again) = apply(&app, application("lata@lotus.test")).await;
    assert_eq!((status, &again), (StatusCode::ACCEPTED, &first));
    let (status, existing) = apply(&app, application("asha@alpha.test")).await;
    assert_eq!((status, &existing), (StatusCode::ACCEPTED, &first));

    // Invalid input is refused by field, without echoing anything.
    let (status, _) = apply(
        &app,
        json!({ "clinic_name": "", "city": "Pune", "contact_name": "L", "email": "x@y.test" }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = apply(&app, application("not-an-email")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let staff = app.token(STAFF);
    let items = pending(&app, &staff).await;
    assert_eq!(items.len(), 2);
    let lotus = items
        .iter()
        .find(|item| item["email"] == "lata@lotus.test")
        .unwrap();
    assert_eq!(lotus["submissions"], 2);
    assert_eq!(lotus["phone"], "+919876543210");
    assert_eq!(accounts.calls.load(Ordering::SeqCst), 0);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn registration_is_throttled_per_ip() {
    let app = TestApp::start_configured(
        HttpConfig::default(),
        TokenCheck::Dev(dev_tokens()),
        |state| state.with_throttle(aarogyam_api::standard_throttle().unwrap()),
    )
    .await;
    for _ in 0..5 {
        let (status, _) = apply(&app, application("lata@lotus.test")).await;
        assert_eq!(status, StatusCode::ACCEPTED);
    }
    let (status, _) = apply(&app, application("other@lotus.test")).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    // Other routes keep their own, looser limit.
    let (status, _) = app
        .send(Method::GET, ALPHA, "/api/v1/session", None, None)
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn approval_creates_the_clinic_the_account_the_invitation_and_the_email() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    apply(&app, application("lata@lotus.test")).await;
    let staff = app.token(STAFF);
    let id = pending(&app, &staff).await[0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let path = format!("/api/v1/console/applications/{id}/approve");

    // Not on the console host, or not staff: refused.
    let (status, _) = app
        .send(Method::POST, ALPHA, &path, Some(&staff), Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = app
        .send(
            Method::POST,
            CONSOLE,
            &path,
            Some(&app.token(ALPHA_OWNER)),
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, approved) = app
        .send(Method::POST, CONSOLE, &path, Some(&staff), Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{approved}");
    assert_eq!(approved["slug"], "lotus-dental-care");
    assert_eq!(approved["account_ready"], true);
    let link = approved["invite_link"].as_str().unwrap();
    assert!(
        link.starts_with("https://lotus-dental-care.localtest.me/invite#"),
        "{link}"
    );
    assert_eq!(accounts.calls.load(Ordering::SeqCst), 1);
    assert_eq!(*accounts.emails.lock().unwrap(), ["lata@lotus.test"]);
    assert_eq!(
        count(&app, "select count(*) from aarogyam.outbox_events where event_key = 'staff.invited' and recipient = 'lata@lotus.test' and secret is not null").await,
        1
    );
    // Its portal address is queued for the outbox job, as for a clinic made in the console.
    assert_eq!(
        count(&app, "select count(*) from aarogyam.org_domains where hostname = 'lotus-dental-care.localtest.me' and edge_status = 'pending'").await,
        1
    );

    // Approving twice does nothing more.
    let (status, _) = app
        .send(Method::POST, CONSOLE, &path, Some(&staff), Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(accounts.calls.load(Ordering::SeqCst), 1);

    // The owner joins with the emailed link, signed in with the applying address.
    let token = link.split_once('#').unwrap().1;
    let owner = app
        .tokens
        .mint_with_email(Uuid::now_v7(), Some("lata@lotus.test"))
        .unwrap();
    let (status, joined) = app
        .send(
            Method::POST,
            PUBLIC,
            "/api/v1/invitations/accept",
            Some(&owner),
            Some(json!({ "token": token })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{joined}");
    assert_eq!(joined["org_id"], approved["clinic_id"]);

    // The console shows the clinic with its owner, and no patient data.
    let clinic_path = format!(
        "/api/v1/console/clinics/{}",
        approved["clinic_id"].as_str().unwrap()
    );
    let (status, clinic) = app
        .send(Method::GET, CONSOLE, &clinic_path, Some(&staff), None)
        .await;
    assert_eq!(status, StatusCode::OK, "{clinic}");
    assert_eq!(clinic["name"], "Lotus Dental Care");
    assert_eq!(clinic["hosts"][0], "lotus-dental-care.localtest.me");
    assert_eq!(clinic["active_members"], 1);
    assert_eq!(clinic["patients"], 0);
    assert_eq!(clinic["members"][0]["role_key"], "owner");
    assert_eq!(clinic["members"][0]["status"], "active");
    // The application is approved and points at the clinic.
    let (_, approved_list) = app
        .send(
            Method::GET,
            CONSOLE,
            "/api/v1/console/applications?status=approved",
            Some(&staff),
            None,
        )
        .await;
    assert_eq!(
        approved_list["items"][0]["clinic_id"],
        approved["clinic_id"]
    );
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn rejection_closes_the_application() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    apply(&app, application("lata@lotus.test")).await;
    let staff = app.token(STAFF);
    let id = pending(&app, &staff).await[0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let path = format!("/api/v1/console/applications/{id}/reject");
    let (status, _) = app
        .send(
            Method::POST,
            CONSOLE,
            &path,
            Some(&staff),
            Some(json!({ "reason": "Not a clinic" })),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(pending(&app, &staff).await.len(), 0);
    let (status, _) = app
        .send(Method::POST, CONSOLE, &path, Some(&staff), Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, rejected) = app
        .send(
            Method::GET,
            CONSOLE,
            "/api/v1/console/applications?status=rejected",
            Some(&staff),
            None,
        )
        .await;
    assert_eq!(rejected["items"][0]["decision_reason"], "Not a clinic");
    assert_eq!(rejected["items"][0]["decided_by"], "Sakalya Staff");
    // The same address may apply again once its application was decided.
    let (status, _) = apply(&app, application("lata@lotus.test")).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(pending(&app, &staff).await.len(), 1);
    assert_eq!(accounts.calls.load(Ordering::SeqCst), 0);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn the_console_invites_doctors_with_a_role_the_clinic_has() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    let staff = app.token(STAFF);
    let alpha = app.clinic_id("alpha").await;
    let path = format!("/api/v1/console/clinics/{alpha}/invitations");

    let (status, invited) = app
        .send(
            Method::POST,
            CONSOLE,
            &path,
            Some(&staff),
            Some(json!({ "email": "Dr.Rao@Alpha.test", "role_key": "doctor" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{invited}");
    assert_eq!(invited["email"], "dr.rao@alpha.test");
    assert!(
        invited["invite_link"]
            .as_str()
            .unwrap()
            .starts_with("https://alpha.localtest.me/invite#")
    );
    assert_eq!(accounts.calls.load(Ordering::SeqCst), 1);
    assert_eq!(
        count(
            &app,
            "select count(*) from aarogyam.outbox_events where recipient = 'dr.rao@alpha.test'"
        )
        .await,
        1
    );

    // An unknown role or a bad address is refused before any account is made.
    for body in [
        json!({ "email": "x@alpha.test", "role_key": "surgeon-general" }),
        json!({ "email": "not-an-email", "role_key": "doctor" }),
    ] {
        let (status, _) = app
            .send(Method::POST, CONSOLE, &path, Some(&staff), Some(body))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    assert_eq!(accounts.calls.load(Ordering::SeqCst), 1);

    // An unknown clinic is 404; people who aren't staff get 403; clinic hosts get 404.
    let missing = format!("/api/v1/console/clinics/{}/invitations", Uuid::now_v7());
    let body = json!({ "email": "x@alpha.test", "role_key": "doctor" });
    let (status, _) = app
        .send(
            Method::POST,
            CONSOLE,
            &missing,
            Some(&staff),
            Some(body.clone()),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    for person in [ALPHA_OWNER, STRANGER] {
        let (status, _) = app
            .send(
                Method::POST,
                CONSOLE,
                &path,
                Some(&app.token(person)),
                Some(body.clone()),
            )
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
    let (status, _) = app
        .send(Method::POST, ALPHA, &path, Some(&staff), Some(body))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = app
        .send(
            Method::GET,
            ALPHA,
            &format!("/api/v1/console/clinics/{alpha}"),
            Some(&staff),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // The detail page lists the open invitation.
    let (_, clinic) = app
        .send(
            Method::GET,
            CONSOLE,
            &format!("/api/v1/console/clinics/{alpha}"),
            Some(&staff),
            None,
        )
        .await;
    assert!(
        clinic["invitations"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["email"] == "dr.rao@alpha.test" && i["role_key"] == "doctor")
    );
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn analysts_can_look_but_not_onboard() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    sqlx::raw_sql(
        "insert into aarogyam.users (id, auth_uid, display_name, email)
           values ('01900000-0000-7000-8000-0000000000c2', 'c0000000-0000-4000-8000-000000000002',
                   'Second Owner', 'owner2@sakalya.test');
         insert into aarogyam.platform_users (user_id, role)
           values ('01900000-0000-7000-8000-0000000000c2', 'owner');
         update aarogyam.platform_users set role = 'analyst'
         where user_id = '01900000-0000-7000-8000-0000000000c1'",
    )
    .execute(&app.owner)
    .await
    .unwrap();
    apply(&app, application("lata@lotus.test")).await;
    let analyst = app.token(STAFF);
    let id = pending(&app, &analyst).await[0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    for path in [
        format!("/api/v1/console/applications/{id}/approve"),
        format!("/api/v1/console/applications/{id}/reject"),
        format!(
            "/api/v1/console/clinics/{}/invitations",
            app.clinic_id("alpha").await
        ),
        format!(
            "/api/v1/console/clinics/{}/owner-invitation/resend",
            app.clinic_id("alpha").await
        ),
    ] {
        let (status, _) = app
            .send(
                Method::POST,
                CONSOLE,
                &path,
                Some(&analyst),
                Some(json!({ "email": "x@alpha.test", "role_key": "doctor" })),
            )
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}");
    }
    assert_eq!(accounts.calls.load(Ordering::SeqCst), 0);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn the_approve_form_checks_addresses_and_suggests_free_ones() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    let staff = app.token(STAFF);
    let check = |query: &str| format!("/api/v1/console/slugs?{query}");

    // Taken: the name with the city first, then short suffixes, all free.
    let (status, taken) = app
        .send(
            Method::GET,
            CONSOLE,
            &check("name=Alpha&city=Pune"),
            Some(&staff),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{taken}");
    assert_eq!(taken["slug"], "alpha");
    assert_eq!(taken["available"], false);
    let suggestions: Vec<&str> = taken["suggestions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s.as_str().unwrap())
        .collect();
    assert_eq!(suggestions.len(), 3, "{suggestions:?}");
    assert_eq!(suggestions[0], "alpha-pune");
    assert!(
        suggestions[1..]
            .iter()
            .all(|s| s.len() == "alpha-xyz".len() && s.starts_with("alpha-"))
    );

    // Free, typed, with its host.
    let (_, free) = app
        .send(
            Method::GET,
            CONSOLE,
            &check("name=Gamma%20Dental&slug=gamma"),
            Some(&staff),
            None,
        )
        .await;
    assert_eq!(free["available"], true);
    assert_eq!(free["portal_host"], "gamma.localtest.me");
    assert_eq!(free["suggestions"], json!([]));

    // Reserved: refused with the reason, and the name's own slug offered.
    let (_, reserved) = app
        .send(
            Method::GET,
            CONSOLE,
            &check("name=Gamma%20Dental&slug=admin"),
            Some(&staff),
            None,
        )
        .await;
    assert_eq!(reserved["available"], false);
    assert_eq!(reserved["problem"], "is reserved");
    assert_eq!(reserved["suggestions"], json!(["gamma-dental"]));

    // Console only, staff only.
    let (status, _) = app
        .send(Method::GET, ALPHA, &check("name=Alpha"), Some(&staff), None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = app
        .send(
            Method::GET,
            CONSOLE,
            &check("name=Alpha"),
            Some(&app.token(ALPHA_OWNER)),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    app.finish().await;
}

async fn create_gamma(app: &TestApp, staff: &str) -> Value {
    let (status, created) = app
        .send(
            Method::POST,
            CONSOLE,
            "/api/v1/console/clinics",
            Some(staff),
            Some(json!({ "name": "Gamma Dental Care", "owner_email": "Owner@Gamma.test" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    created
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn creating_a_clinic_in_the_console_queues_the_owners_invitation_email() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    let staff = app.token(STAFF);
    let before = count(&app, "select count(*) from aarogyam.outbox_events").await;

    let created = create_gamma(&app, &staff).await;
    let token = created["invite_token"].as_str().unwrap();
    assert_eq!(*accounts.emails.lock().unwrap(), ["owner@gamma.test"]);

    // Exactly one message was queued, in the new clinic, for the owner.
    assert_eq!(
        count(&app, "select count(*) from aarogyam.outbox_events").await,
        before + 1
    );
    let org = created["id"].as_str().unwrap();
    let row: (String, String, Value, Option<String>) = sqlx::query_as(
        "select event_key, recipient, payload, secret from aarogyam.outbox_events
         where org_id = $1::uuid",
    )
    .bind(org)
    .fetch_one(&app.owner)
    .await
    .unwrap();
    assert_eq!(row.0, "staff.invited");
    assert_eq!(row.1, "owner@gamma.test");
    let invitation_id = created["invitation_id"].as_str().unwrap();
    assert_eq!(
        row.2,
        json!({
            "clinic_name": "Gamma Dental Care",
            "role_name": "Owner",
            "portal_host": "gamma-dental-care.localtest.me",
            "expires_on": row.2["expires_on"],
            "invitation_id": invitation_id,
        })
    );
    assert!(row.2["expires_on"].as_str().is_some_and(|d| !d.is_empty()));
    // The token is only the secret, never in the payload.
    assert!(!row.2.to_string().contains(token));
    assert_eq!(row.3.as_deref(), Some(token));

    // The other clinics' outboxes are untouched.
    assert_eq!(
        count(
            &app,
            &format!("select count(*) from aarogyam.outbox_events where org_id <> '{org}'")
        )
        .await,
        before
    );
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn resending_the_owner_invitation_replaces_the_link_until_the_owner_joins() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    let staff = app.token(STAFF);
    let created = create_gamma(&app, &staff).await;
    let old_token = created["invite_token"].as_str().unwrap().to_owned();
    let org = created["id"].as_str().unwrap().to_owned();
    let path = format!("/api/v1/console/clinics/{org}/owner-invitation/resend");

    // Not staff, not the console host, no such clinic, and a clinic with no owner invitation.
    let (status, _) = app
        .send(
            Method::POST,
            CONSOLE,
            &path,
            Some(&app.token(ALPHA_OWNER)),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = app
        .send(Method::POST, ALPHA, &path, Some(&staff), None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    for id in [Uuid::now_v7(), app.clinic_id("alpha").await] {
        let (status, _) = app
            .send(
                Method::POST,
                CONSOLE,
                &format!("/api/v1/console/clinics/{id}/owner-invitation/resend"),
                Some(&staff),
                None,
            )
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    let (status, resent) = app
        .send(Method::POST, CONSOLE, &path, Some(&staff), None)
        .await;
    assert_eq!(status, StatusCode::OK, "{resent}");
    assert_eq!(resent["id"], created["invitation_id"]);
    assert_eq!(resent["email"], "owner@gamma.test");
    let link = resent["invite_link"].as_str().unwrap();
    assert!(
        link.starts_with("https://gamma-dental-care.localtest.me/invite#"),
        "{link}"
    );
    let new_token = link.split_once('#').unwrap().1.to_owned();
    assert_ne!(new_token, old_token);

    // One email waits, with the new secret; the first was abandoned and its secret cleared.
    let waiting: Vec<(String, Option<String>)> = sqlx::query_as(
        "select status, secret from aarogyam.outbox_events where org_id = $1::uuid
         order by created_at",
    )
    .bind(&org)
    .fetch_all(&app.owner)
    .await
    .unwrap();
    assert_eq!(
        waiting,
        [
            ("failed".to_owned(), None),
            ("pending".to_owned(), Some(new_token.clone()))
        ]
    );
    assert_eq!(
        count(
            &app,
            &format!("select count(*) from aarogyam.invitations where org_id = '{org}'")
        )
        .await,
        1
    );

    // The old link stops working; the new one joins the owner.
    let owner = app
        .tokens
        .mint_with_email(Uuid::now_v7(), Some("owner@gamma.test"))
        .unwrap();
    let accept = |token: String| {
        app.send(
            Method::POST,
            PUBLIC,
            "/api/v1/invitations/accept",
            Some(&owner),
            Some(json!({ "token": token })),
        )
    };
    let (status, _) = accept(old_token).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, joined) = accept(new_token).await;
    assert_eq!(status, StatusCode::OK, "{joined}");

    // Once the owner has joined there is nothing to resend.
    let (status, _) = app
        .send(Method::POST, CONSOLE, &path, Some(&staff), None)
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn the_console_sees_how_the_owners_invitation_email_went() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    let staff = app.token(STAFF);
    let created = create_gamma(&app, &staff).await;
    let org = created["id"].as_str().unwrap().to_owned();
    let path = format!("/api/v1/console/clinics/{org}/owner-invitation/delivery");
    let get = |path: String, host: &'static str, token: String| {
        let app = &app;
        async move { app.send(Method::GET, host, &path, Some(&token), None).await }
    };

    // Permissions and scoping: not staff, not the console host, no such clinic.
    let (status, _) = get(path.clone(), CONSOLE, app.token(ALPHA_OWNER)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = get(path.clone(), ALPHA, staff.clone()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let unknown = format!(
        "/api/v1/console/clinics/{}/owner-invitation/delivery",
        Uuid::now_v7()
    );
    let (status, _) = get(unknown, CONSOLE, staff.clone()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Queued and waiting. Nothing about the recipient, link or body leaks.
    let (status, body) = get(path.clone(), CONSOLE, staff.clone()).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "pending");
    assert_eq!(body["attempts"], 0);
    assert!(body["queued_at"].as_str().is_some());
    assert!(body["sent_at"].is_null());
    let text = body.to_string();
    assert!(
        !text.contains("gamma.test") && !text.contains(created["invite_token"].as_str().unwrap())
    );

    // Sent through the real provider.
    sqlx::query(
        "update aarogyam.outbox_events set status = 'sent', provider = 'resend', attempts = 1,
           secret = null, processed_at = now() where org_id = $1::uuid",
    )
    .bind(&org)
    .execute(&app.owner)
    .await
    .unwrap();
    let (_, body) = get(path.clone(), CONSOLE, staff.clone()).await;
    assert_eq!(body["status"], "sent");
    assert_eq!(body["provider"], "resend");
    assert_eq!(body["attempts"], 1);
    assert!(body["sent_at"].as_str().is_some());

    // Only written to the log: nothing reached the owner.
    sqlx::query("update aarogyam.outbox_events set provider = 'log' where org_id = $1::uuid")
        .bind(&org)
        .execute(&app.owner)
        .await
        .unwrap();
    let (_, body) = get(path.clone(), CONSOLE, staff.clone()).await;
    assert_eq!(body["status"], "not_sent");
    assert_eq!(body["provider"], "log");

    // Failed, with the reason.
    sqlx::query(
        "update aarogyam.outbox_events set status = 'failed', provider = 'resend', attempts = 5,
           last_error = 'resend answered 422: invalid to address' where org_id = $1::uuid",
    )
    .bind(&org)
    .execute(&app.owner)
    .await
    .unwrap();
    let (_, body) = get(path.clone(), CONSOLE, staff.clone()).await;
    assert_eq!(body["status"], "failed");
    assert_eq!(body["attempts"], 5);
    assert_eq!(
        body["last_error"],
        "resend answered 422: invalid to address"
    );

    // A resend queues a newer email, which is the one shown.
    let (status, _) = app
        .send(
            Method::POST,
            CONSOLE,
            &format!("/api/v1/console/clinics/{org}/owner-invitation/resend"),
            Some(&staff),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, body) = get(path, CONSOLE, staff.clone()).await;
    assert_eq!(body["status"], "pending");
    assert!(body["last_error"].is_null());

    // A clinic with no owner invitation shows nothing queued, and never another clinic's email.
    let alpha = app.clinic_id("alpha").await;
    let (status, body) = get(
        format!("/api/v1/console/clinics/{alpha}/owner-invitation/delivery"),
        CONSOLE,
        staff,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "not_queued");
    assert!(body["queued_at"].is_null());
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn a_clinic_invitation_makes_the_sign_in_account_first() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    let owner = app.token(ALPHA_OWNER);

    // Sign-ups are off, so without an account the invitee's emailed code never arrives.
    let (status, _) = app
        .send(
            Method::POST,
            ALPHA,
            "/api/v1/staff/invitations",
            Some(&owner),
            Some(json!({ "email": "desk.new@alpha.test", "role_key": "no_such_role" })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(accounts.calls.load(Ordering::SeqCst), 0);

    let (status, created) = app
        .send(
            Method::POST,
            ALPHA,
            "/api/v1/staff/invitations",
            Some(&owner),
            Some(json!({ "email": "Desk.New@alpha.test", "role_key": "front_desk" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(accounts.calls.load(Ordering::SeqCst), 1);
    assert_eq!(
        *accounts.emails.lock().unwrap(),
        vec!["desk.new@alpha.test".to_owned()]
    );

    // A resend makes sure of the account again, for invitations sent before it was made.
    let resend = format!(
        "/api/v1/staff/invitations/{}/resend",
        created["id"].as_str().unwrap()
    );
    let (status, again) = app
        .send(Method::POST, ALPHA, &resend, Some(&owner), None)
        .await;
    assert_eq!(status, StatusCode::OK, "{again}");
    assert_eq!(accounts.calls.load(Ordering::SeqCst), 2);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
#[expect(
    clippy::too_many_lines,
    reason = "one journey: set, read, conflict, refuse, clear"
)]
async fn only_onboarding_staff_set_a_clinics_whatsapp_number_and_no_two_clinics_share_one() {
    let accounts = Arc::new(FakeAccounts::default());
    let app = start(&accounts).await;
    let staff = app.token(STAFF);
    let gamma = create_gamma(&app, &staff).await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let alpha = app.clinic_id("alpha").await;
    let path = |id: &str| format!("/api/v1/console/clinics/{id}/whatsapp-number");
    let set = |id: String, token: String, body: Value| {
        let app = &app;
        async move {
            app.send(Method::PUT, CONSOLE, &path(&id), Some(&token), Some(body))
                .await
        }
    };
    let detail = |id: String| {
        let app = &app;
        let staff = staff.clone();
        async move {
            let (status, body) = app
                .send(
                    Method::GET,
                    CONSOLE,
                    &format!("/api/v1/console/clinics/{id}"),
                    Some(&staff),
                    None,
                )
                .await;
            assert_eq!(status, StatusCode::OK, "{body}");
            body["whatsapp_phone_number_id"].clone()
        }
    };

    // Set, read back on the detail, then clear.
    assert_eq!(detail(gamma.clone()).await, Value::Null);
    let (status, body) = set(
        gamma.clone(),
        staff.clone(),
        json!({ "phone_number_id": "109876543210" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["phone_number_id"], "109876543210");
    assert_eq!(detail(gamma.clone()).await, "109876543210");

    // Another clinic cannot take it; the same clinic can set it again.
    let (status, body) = set(
        alpha.to_string(),
        staff.clone(),
        json!({ "phone_number_id": "109876543210" }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "number_in_use");
    let (status, _) = set(
        gamma.clone(),
        staff.clone(),
        json!({ "phone_number_id": "109876543210" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Bad input is refused and nothing changes.
    for bad in ["", "12ab", "+919800000000", &"1".repeat(31)] {
        let (status, _) = set(
            gamma.clone(),
            staff.clone(),
            json!({ "phone_number_id": bad }),
        )
        .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}");
    }
    assert_eq!(detail(gamma.clone()).await, "109876543210");

    // A clinic user is refused, and an unknown clinic is not found.
    let (status, _) = set(
        gamma.clone(),
        app.token(ALPHA_OWNER),
        json!({ "phone_number_id": "1" }),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = set(
        Uuid::now_v7().to_string(),
        staff.clone(),
        json!({ "phone_number_id": "1" }),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Clearing frees the number for another clinic.
    let (status, body) = set(
        gamma.clone(),
        staff.clone(),
        json!({ "phone_number_id": null }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["phone_number_id"], Value::Null);
    assert_eq!(detail(gamma.clone()).await, Value::Null);
    let (status, _) = set(
        alpha.to_string(),
        staff.clone(),
        json!({ "phone_number_id": "109876543210" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // An analyst can look but not set it.
    sqlx::raw_sql(
        "insert into aarogyam.users (id, auth_uid, display_name, email)
           values ('01900000-0000-7000-8000-0000000000c2', 'c0000000-0000-4000-8000-000000000002',
                   'Second Owner', 'owner2@sakalya.test');
         insert into aarogyam.platform_users (user_id, role)
           values ('01900000-0000-7000-8000-0000000000c2', 'owner');
         update aarogyam.platform_users set role = 'analyst'
         where user_id = '01900000-0000-7000-8000-0000000000c1'",
    )
    .execute(&app.owner)
    .await
    .unwrap();
    let (status, _) = set(gamma, staff, json!({ "phone_number_id": "222" })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    app.finish().await;
}
