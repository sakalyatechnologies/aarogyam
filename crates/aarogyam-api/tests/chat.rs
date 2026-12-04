//! Staff chat on a real database: direct conversations are one per pair, only active members
//! see a conversation (through the API and directly under row-level security), cursors page,
//! unread counts and badges add up, and patient references stay within reach and are logged.
//! Groups are renamed and archived by their admins or a settings manager; old messages are
//! purged; new ones are claimed for push without the author or those who muted the chat.
#![expect(
    clippy::unwrap_used,
    reason = "tests fail loudly instead of returning errors"
)]

mod support;

use axum::http::{Method, StatusCode};
use sakalya_db::{ActorKind, DbError, Scope};
use serde_json::{Value, json};
use support::people::*;
use support::{ALPHA, BETA, TestApp};
use uuid::{Uuid, uuid};

/// Users (not sign-in ids) in the test seed.
const ASHA_USER: Uuid = uuid!("01900000-0000-7000-8000-0000000000a1");
const ARUN_USER: Uuid = uuid!("01900000-0000-7000-8000-0000000000a2");
const FARAH_USER: Uuid = uuid!("01900000-0000-7000-8000-0000000000a3");

/// The membership id of the member called `name` at `host`.
async fn membership(app: &TestApp, host: &str, owner: &str, name: &str) -> String {
    let (status, staff) = app
        .send(Method::GET, host, "/api/v1/staff", Some(owner), None)
        .await;
    assert_eq!(status, StatusCode::OK, "{staff}");
    staff["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|member| member["display_name"] == name)
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

async fn start(app: &TestApp, token: &str, body: Value) -> (StatusCode, String) {
    let (status, value) = app
        .send(
            Method::POST,
            ALPHA,
            "/api/v1/conversations",
            Some(token),
            Some(body),
        )
        .await;
    (status, value["id"].as_str().unwrap_or_default().to_owned())
}

async fn post(app: &TestApp, token: &str, conversation: &str, body: Value) -> (StatusCode, Value) {
    app.send(
        Method::POST,
        ALPHA,
        &format!("/api/v1/conversations/{conversation}/messages"),
        Some(token),
        Some(body),
    )
    .await
}

async fn say(app: &TestApp, token: &str, conversation: &str, text: &str) -> String {
    let body = json!({ "client_id": Uuid::now_v7(), "body": text });
    let (status, message) = post(app, token, conversation, body).await;
    assert_eq!(status, StatusCode::CREATED, "{message}");
    message["id"].as_str().unwrap().to_owned()
}

async fn get(app: &TestApp, token: &str, uri: &str) -> (StatusCode, Value) {
    app.send(Method::GET, ALPHA, uri, Some(token), None).await
}

/// The ids on a page, leaving out the clinic's "Everyone" channel, which every member has.
fn ids(page: &Value) -> Vec<String> {
    page["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|item| item["kind"] != "channel")
        .map(|item| item["id"].as_str().unwrap().to_owned())
        .collect()
}

/// Rows of each chat table a user sees directly, under row-level security, as staff.
async fn visible(app: &TestApp, user: Uuid) -> [i64; 3] {
    let alpha = app.clinic_id("alpha").await;
    let scope = Scope::tenant(alpha)
        .with_user(user)
        .with_actor_kind(ActorKind::new("staff").unwrap());
    app.api_db()
        .scoped(&scope, async |tx| {
            sqlx::query_as::<_, (i64, i64, i64)>(
                "select (select count(*) from aarogyam.conversations),
                        (select count(*) from aarogyam.conversation_members),
                        (select count(*) from aarogyam.chat_messages)",
            )
            .fetch_one(tx.conn())
            .await
            .map(|(a, b, c)| [a, b, c])
            .map_err(DbError::from)
        })
        .await
        .unwrap()
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn a_direct_conversation_is_one_per_pair_and_private() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let arun = app.token(ALPHA_ASSISTANT);
    let farah = app.token(ALPHA_FRONT_DESK);
    let arun_id = membership(&app, ALPHA, &owner, "Arun Assistant").await;
    let asha_id = membership(&app, ALPHA, &owner, "Asha Owner").await;

    let direct = |with: &str| json!({ "kind": "direct", "membership_id": with });
    let (status, id) = start(&app, &owner, direct(&arun_id)).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(
        start(&app, &owner, direct(&arun_id)).await,
        (StatusCode::OK, id.clone())
    );
    // From the other side too.
    assert_eq!(
        start(&app, &arun, direct(&asha_id)).await,
        (StatusCode::OK, id.clone())
    );
    assert_eq!(
        start(&app, &owner, direct(&asha_id)).await.0,
        StatusCode::BAD_REQUEST
    );
    let beta_owner = membership(&app, BETA, &app.token(BETA_OWNER), "Bina Owner").await;
    assert_eq!(
        start(&app, &owner, direct(&beta_owner)).await.0,
        StatusCode::NOT_FOUND
    );
    let message = say(&app, &owner, &id, "Is chair 2 free at 4?").await;

    let (_, list) = get(&app, &arun, "/api/v1/conversations").await;
    assert_eq!(ids(&list), std::slice::from_ref(&id));
    assert_eq!(list["items"][0]["with"]["name"], "Asha Owner");
    assert_eq!(list["items"][0]["unread"], 1);
    assert_eq!(list["items"][0]["last_message_id"], message.as_str());

    // Someone else at the clinic gets nothing.
    let (_, theirs) = get(&app, &farah, "/api/v1/conversations").await;
    assert_eq!(ids(&theirs), Vec::<String>::new());
    let paths = [
        format!("/api/v1/conversations/{id}"),
        format!("/api/v1/conversations/{id}/messages"),
    ];
    for path in &paths {
        assert_eq!(
            get(&app, &farah, path).await.0,
            StatusCode::NOT_FOUND,
            "{path}"
        );
        let (status, _) = app
            .send(Method::GET, BETA, path, Some(&app.token(BETA_OWNER)), None)
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path} from Beta");
    }
    let hello = json!({ "client_id": Uuid::now_v7(), "body": "hello" });
    assert_eq!(
        post(&app, &farah, &id, hello.clone()).await.0,
        StatusCode::NOT_FOUND
    );
    let (status, _) = app
        .send(
            Method::POST,
            BETA,
            &format!("/api/v1/conversations/{id}/messages"),
            Some(&app.token(BETA_OWNER)),
            Some(hello),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let read = json!({ "message_id": message });
    let (status, _) = app
        .send(
            Method::POST,
            ALPHA,
            &format!("/api/v1/conversations/{id}/read"),
            Some(&farah),
            Some(read),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // Everyone sees the "Everyone" channel (4 staff in it) besides their own conversations.
    assert_eq!(visible(&app, FARAH_USER).await, [1, 4, 0]);
    assert_eq!(visible(&app, ARUN_USER).await, [2, 6, 1]);

    // Without chat.use: refused before anything is read.
    let nothing = app.token(ALPHA_NOTHING);
    for path in ["/api/v1/conversations", "/api/v1/me/badges"] {
        assert_eq!(
            get(&app, &nothing, path).await.0,
            StatusCode::FORBIDDEN,
            "{path}"
        );
    }
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn cursors_page_and_unread_counts_add_up() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let arun = app.token(ALPHA_ASSISTANT);
    let arun_id = membership(&app, ALPHA, &owner, "Arun Assistant").await;
    let (_, id) = start(
        &app,
        &owner,
        json!({ "kind": "direct", "membership_id": arun_id }),
    )
    .await;
    let mut sent = Vec::new();
    for n in 1..=5 {
        sent.push(say(&app, &owner, &id, &format!("Message {n}")).await);
    }
    let messages = format!("/api/v1/conversations/{id}/messages");

    let (_, newest) = get(&app, &arun, &format!("{messages}?limit=2")).await;
    assert_eq!(ids(&newest), sent[3..]);
    let (_, older) = get(
        &app,
        &arun,
        &format!("{messages}?limit=2&before={}", sent[3]),
    )
    .await;
    assert_eq!(ids(&older), sent[1..3]);
    let (_, newer) = get(&app, &arun, &format!("{messages}?after={}", sent[2])).await;
    assert_eq!(ids(&newer), sent[3..]);
    let (_, none) = get(&app, &arun, &format!("{messages}?after={}", sent[4])).await;
    assert_eq!(ids(&none), Vec::<String>::new());
    let both = format!("{messages}?after={}&before={}", sent[0], sent[4]);
    assert_eq!(get(&app, &arun, &both).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(newest["items"][1]["body"], "Message 5");

    let unread = async |token: &str| {
        let (_, list) = get(&app, token, "/api/v1/conversations").await;
        let (_, badges) = get(&app, token, "/api/v1/me/badges").await;
        (
            list["items"][0]["unread"].as_i64().unwrap(),
            badges["chat_unread"].as_i64().unwrap(),
        )
    };
    assert_eq!(unread(&arun).await, (5, 5));
    // One's own messages are never unread.
    assert_eq!(unread(&owner).await, (0, 0));
    let read_up_to = async |message: &str| {
        app.send(
            Method::POST,
            ALPHA,
            &format!("/api/v1/conversations/{id}/read"),
            Some(&arun),
            Some(json!({ "message_id": message })),
        )
        .await
        .0
    };
    assert_eq!(read_up_to(&sent[2]).await, StatusCode::NO_CONTENT);
    assert_eq!(unread(&arun).await, (2, 2));
    // The pointer never moves back.
    assert_eq!(read_up_to(&sent[0]).await, StatusCode::NO_CONTENT);
    assert_eq!(unread(&arun).await, (2, 2));
    let mute = |muted: bool| json!({ "muted": muted });
    let (status, _) = app
        .send(
            Method::PUT,
            ALPHA,
            &format!("/api/v1/conversations/{id}/mute"),
            Some(&arun),
            Some(mute(true)),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(unread(&arun).await, (2, 0));
    assert_eq!(read_up_to(&sent[4]).await, StatusCode::NO_CONTENT);
    assert_eq!(unread(&arun).await.0, 0);
    assert_eq!(
        read_up_to(&Uuid::now_v7().to_string()).await,
        StatusCode::NOT_FOUND
    );

    // The badge carries the bell's number too, the same as GET /notifications/count.
    let (_, badges) = get(&app, &owner, "/api/v1/me/badges").await;
    let (_, bell) = get(&app, &owner, "/api/v1/notifications/count").await;
    assert_eq!(badges["notifications_unread"], bell["unread"]);

    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn leavers_removed_and_deactivated_members_lose_access() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let arun = app.token(ALPHA_ASSISTANT);
    let farah = app.token(ALPHA_FRONT_DESK);
    let arun_id = membership(&app, ALPHA, &owner, "Arun Assistant").await;
    let farah_id = membership(&app, ALPHA, &owner, "Farah Desk").await;
    let group = json!({ "kind": "group", "title": " Front desk ", "member_ids": [arun_id] });
    let (status, id) = start(&app, &owner, group).await;
    assert_eq!(status, StatusCode::CREATED);
    let members = format!("/api/v1/conversations/{id}/members");
    let add = |who: &str| Some(json!({ "membership_ids": [who] }));
    // Only an admin adds people.
    let (status, _) = app
        .send(Method::POST, ALPHA, &members, Some(&arun), add(&farah_id))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, added) = app
        .send(Method::POST, ALPHA, &members, Some(&owner), add(&farah_id))
        .await;
    assert_eq!((status, added["added"].as_i64()), (StatusCode::OK, Some(1)));
    let (_, detail) = get(&app, &farah, &format!("/api/v1/conversations/{id}")).await;
    assert_eq!(detail["title"], "Front desk");
    assert_eq!(detail["members"].as_array().unwrap().len(), 3);
    say(&app, &owner, &id, "Lunch at 2").await;

    // Farah leaves: the group is gone for her, through the API and directly.
    let leave = format!("/api/v1/conversations/{id}/leave");
    let (status, _) = app
        .send(Method::POST, ALPHA, &leave, Some(&farah), None)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let messages = format!("/api/v1/conversations/{id}/messages");
    assert_eq!(get(&app, &farah, &messages).await.0, StatusCode::NOT_FOUND);
    assert_eq!(visible(&app, FARAH_USER).await, [1, 4, 0]);
    let hello = json!({ "client_id": Uuid::now_v7(), "body": "Still here?" });
    assert_eq!(
        post(&app, &farah, &id, hello).await.0,
        StatusCode::NOT_FOUND
    );

    // The owner removes Arun; he loses it too.
    let remove = format!("{members}/{arun_id}");
    let (status, _) = app
        .send(Method::DELETE, ALPHA, &remove, Some(&owner), None)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(get(&app, &arun, &messages).await.0, StatusCode::NOT_FOUND);
    // Added back, he joins again as a member.
    let (status, _) = app
        .send(Method::POST, ALPHA, &members, Some(&owner), add(&arun_id))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(get(&app, &arun, &messages).await.0, StatusCode::OK);
    // The owner, the last admin, leaves: Arun takes over.
    let (status, _) = app
        .send(Method::POST, ALPHA, &leave, Some(&owner), None)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, detail) = get(&app, &arun, &format!("/api/v1/conversations/{id}")).await;
    assert_eq!(detail["members"][0]["role"], "admin", "{detail}");
    // Only the "Everyone" channel is left to her.
    assert_eq!(visible(&app, ASHA_USER).await[0], 1);

    // A direct conversation can't be left; a deactivated member loses it all the same.
    let (_, direct) = start(
        &app,
        &arun,
        json!({ "kind": "direct", "membership_id": farah_id }),
    )
    .await;
    let direct_leave = format!("/api/v1/conversations/{direct}/leave");
    let (status, _) = app
        .send(Method::POST, ALPHA, &direct_leave, Some(&farah), None)
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    say(&app, &arun, &direct, "See you tomorrow").await;
    assert_eq!(visible(&app, FARAH_USER).await, [2, 6, 1]);
    sqlx::query("update aarogyam.memberships set status = 'suspended' where id = $1::uuid")
        .bind(&farah_id)
        .execute(&app.owner)
        .await
        .unwrap();
    let direct_messages = format!("/api/v1/conversations/{direct}/messages");
    assert_eq!(
        get(&app, &farah, &direct_messages).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(visible(&app, FARAH_USER).await, [0, 0, 0]);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn patient_references_stay_in_reach_and_reading_them_is_recorded() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let arun = app.token(ALPHA_ASSISTANT);
    let arun_id = membership(&app, ALPHA, &owner, "Arun Assistant").await;
    let (_, id) = start(
        &app,
        &owner,
        json!({ "kind": "direct", "membership_id": arun_id }),
    )
    .await;
    let patient_body =
        json!({ "full_name": "Ravi Kumar", "age_years": 40, "phone": "+919876543210" });
    let (status, patient) = app
        .send(
            Method::POST,
            ALPHA,
            "/api/v1/patients",
            Some(&owner),
            Some(patient_body.clone()),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{patient}");
    let patient = patient["id"].as_str().unwrap().to_owned();
    let (_, theirs) = app
        .send(
            Method::POST,
            BETA,
            "/api/v1/patients",
            Some(&app.token(BETA_OWNER)),
            Some(patient_body),
        )
        .await;

    let about = |who: &str| json!({ "client_id": Uuid::now_v7(), "body": "Crown ready?", "patient_id": who });
    let (status, message) = post(&app, &owner, &id, about(&patient)).await;
    assert_eq!(status, StatusCode::CREATED, "{message}");
    // Another clinic's patient is out of anyone's reach here.
    let beta_patient = theirs["id"].as_str().unwrap();
    assert_eq!(
        post(&app, &owner, &id, about(beta_patient)).await.0,
        StatusCode::NOT_FOUND
    );
    say(&app, &owner, &id, "And lunch?").await;

    let logged = async || {
        sqlx::query_scalar::<_, i64>(
            "select count(*) from audit.access_log where resource = 'chat' and resource_id = $1::uuid",
        )
        .bind(&id)
        .fetch_one(&app.owner)
        .await
        .unwrap()
    };
    let messages = format!("/api/v1/conversations/{id}/messages");
    assert_eq!(logged().await, 0);
    let (_, page) = get(&app, &arun, &messages).await;
    assert_eq!(page["items"][0]["patient_id"], patient.as_str());
    get(&app, &arun, &messages).await;
    // Once per reader, patient, conversation and day.
    assert_eq!(logged().await, 1);
    get(&app, &owner, &messages).await;
    assert_eq!(logged().await, 2);

    // Only the author deletes; the text and patient go, the message stays as deleted.
    let message_id = message["id"].as_str().unwrap();
    let one = format!("{messages}/{message_id}");
    let (status, _) = app
        .send(Method::DELETE, ALPHA, &one, Some(&arun), None)
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    for _ in 0..2 {
        let (status, _) = app
            .send(Method::DELETE, ALPHA, &one, Some(&owner), None)
            .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    let (_, page) = get(&app, &arun, &messages).await;
    let deleted = &page["items"][0];
    assert_eq!(
        (deleted["deleted"].as_bool(), &deleted["body"]),
        (Some(true), &Value::Null)
    );
    assert_eq!(deleted["patient_id"], Value::Null);

    // The change history never holds the text.
    let history: Vec<String> = sqlx::query_scalar(
        "select coalesce(changes::text, '') from audit.audit_events where table_name = 'aarogyam.chat_messages'",
    )
    .fetch_all(&app.owner)
    .await
    .unwrap();
    assert!(history.len() >= 2, "{history:?}");
    assert!(
        history.iter().all(|row| !row.contains("Crown")),
        "{history:?}"
    );
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn posting_is_idempotent_and_checked() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let arun_id = membership(&app, ALPHA, &owner, "Arun Assistant").await;
    let (_, id) = start(
        &app,
        &owner,
        json!({ "kind": "direct", "membership_id": arun_id }),
    )
    .await;
    // A retried post returns the first message; the same key with other text is refused.
    let key = Uuid::now_v7();
    let first = post(
        &app,
        &owner,
        &id,
        json!({ "client_id": key, "body": "Once" }),
    )
    .await;
    assert_eq!(first.0, StatusCode::CREATED);
    let again = post(
        &app,
        &owner,
        &id,
        json!({ "client_id": key, "body": "Once" }),
    )
    .await;
    assert_eq!((again.0, &again.1["id"]), (StatusCode::OK, &first.1["id"]));
    let other = post(
        &app,
        &owner,
        &id,
        json!({ "client_id": key, "body": "Twice" }),
    )
    .await;
    assert_eq!(other.0, StatusCode::CONFLICT);
    for bad in ["", "   ", &"x".repeat(4001)] {
        let body = json!({ "client_id": Uuid::now_v7(), "body": bad });
        assert_eq!(
            post(&app, &owner, &id, body).await.0,
            StatusCode::BAD_REQUEST
        );
    }
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn the_access_record_keeps_every_earlier_resource_and_adds_chat() {
    let app = TestApp::start().await;
    let rule: String = sqlx::query_scalar(
        "select pg_get_constraintdef(oid) from pg_constraint
         where conname = 'access_log_resource_check'",
    )
    .fetch_one(&app.owner)
    .await
    .unwrap();
    for resource in [
        "chart",
        "visit",
        "note",
        "attachment",
        "prescription",
        "invoice",
        "export",
        "appointment",
        "chat",
    ] {
        assert!(
            rule.contains(&format!("'{resource}'")),
            "{resource}: {rule}"
        );
    }
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn a_chat_with_someone_who_cannot_use_chat_is_refused() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let nikhil = membership(&app, ALPHA, &owner, "Nikhil Nothing").await;
    let arun = membership(&app, ALPHA, &owner, "Arun Assistant").await;
    let (status, _) = start(
        &app,
        &owner,
        json!({ "kind": "direct", "membership_id": nikhil }),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let group = json!({ "kind": "group", "title": "Team", "member_ids": [arun, nikhil] });
    assert_eq!(start(&app, &owner, group).await.0, StatusCode::FORBIDDEN);
    let (status, id) = start(
        &app,
        &owner,
        json!({ "kind": "group", "title": "Team", "member_ids": [arun] }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = app
        .send(
            Method::POST,
            ALPHA,
            &format!("/api/v1/conversations/{id}/members"),
            Some(&owner),
            Some(json!({ "membership_ids": [nikhil] })),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn a_group_holds_at_most_100_members_in_the_database() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    // 99 more people: with the owner they fill a group of 100.
    sqlx::query(
        "with u as (insert into aarogyam.users (auth_uid, display_name, email)
                    select gen_random_uuid(), 'Extra ' || n, 'extra' || n || '@alpha.test'
                    from generate_series(1, 99) n returning id)
         insert into aarogyam.memberships (org_id, user_id, role_id, status)
         select o.id, u.id, r.id, 'active'
         from aarogyam.organizations o, u, aarogyam.roles r
         where o.slug = 'alpha' and r.org_id = o.id and r.key = 'doctor'",
    )
    .execute(&app.owner)
    .await
    .unwrap();
    let all: Vec<Uuid> = sqlx::query_scalar(
        "select m.id from aarogyam.memberships m join aarogyam.users u on u.id = m.user_id
         where u.display_name like 'Extra %' order by u.display_name",
    )
    .fetch_all(&app.owner)
    .await
    .unwrap();
    assert_eq!(all.len(), 99);
    let first = &all;
    let group = json!({ "kind": "group", "title": "Everyone", "member_ids": first });
    let (status, id) = start(&app, &owner, group).await;
    assert_eq!(status, StatusCode::CREATED, "owner plus 99 makes 100");
    // One more is refused by the API's add and by the table itself.
    let arun = membership(&app, ALPHA, &owner, "Arun Assistant").await;
    let (status, value) = app
        .send(
            Method::POST,
            ALPHA,
            &format!("/api/v1/conversations/{id}/members"),
            Some(&owner),
            Some(json!({ "membership_ids": [arun] })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{value}");
    let direct = sqlx::query(
        "insert into aarogyam.conversation_members (org_id, conversation_id, membership_id)
         select org_id, $1::uuid, $2::uuid from aarogyam.conversations where id = $1::uuid",
    )
    .bind(&id)
    .bind(arun.parse::<Uuid>().unwrap())
    .execute(&app.owner)
    .await;
    assert!(
        direct.is_err(),
        "the 101st member is refused by the database"
    );
    // Someone leaving makes room.
    sqlx::query("update aarogyam.conversation_members set left_at = now() where conversation_id = $1::uuid and membership_id = $2")
        .bind(&id)
        .bind(first[0])
        .execute(&app.owner)
        .await
        .unwrap();
    let (status, value) = app
        .send(
            Method::POST,
            ALPHA,
            &format!("/api/v1/conversations/{id}/members"),
            Some(&owner),
            Some(json!({ "membership_ids": [arun] })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{value}");
    app.finish().await;
}
async fn patch(app: &TestApp, host: &str, token: &str, id: &str, body: Value) -> StatusCode {
    let (status, _) = app
        .send(
            Method::PATCH,
            host,
            &format!("/api/v1/conversations/{id}"),
            Some(token),
            Some(body),
        )
        .await;
    status
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn a_group_is_renamed_and_archived_by_an_admin_or_a_settings_manager() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let arun = app.token(ALPHA_ASSISTANT);
    let farah = app.token(ALPHA_FRONT_DESK);
    let asha_id = membership(&app, ALPHA, &owner, "Asha Owner").await;
    let farah_id = membership(&app, ALPHA, &owner, "Farah Desk").await;
    // Arun (no settings.manage) starts it and so is its admin; Farah is only a member.
    let group = json!({ "kind": "group", "title": "Lab runs", "member_ids": [asha_id, farah_id] });
    let (status, id) = start(&app, &arun, group).await;
    assert_eq!(status, StatusCode::CREATED);

    let rename = |title: &str| json!({ "title": title });
    assert_eq!(
        patch(&app, ALPHA, &farah, &id, rename("Mine")).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        patch(&app, ALPHA, &arun, &id, rename(" Lab and stock ")).await,
        StatusCode::NO_CONTENT
    );
    // The owner holds settings.manage.
    assert_eq!(
        patch(&app, ALPHA, &owner, &id, rename("Lab")).await,
        StatusCode::NO_CONTENT
    );
    let (_, detail) = get(&app, &farah, &format!("/api/v1/conversations/{id}")).await;
    assert_eq!(detail["title"], "Lab");
    assert_eq!(
        patch(&app, ALPHA, &arun, &id, rename("  ")).await,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        patch(&app, ALPHA, &arun, &id, json!({})).await,
        StatusCode::BAD_REQUEST
    );

    // Archived: out of the default list, no new messages, back on unarchiving.
    assert_eq!(
        patch(&app, ALPHA, &arun, &id, json!({ "archived": true })).await,
        StatusCode::NO_CONTENT
    );
    let (_, list) = get(&app, &farah, "/api/v1/conversations").await;
    assert_eq!(ids(&list), Vec::<String>::new());
    let (_, list) = get(&app, &farah, "/api/v1/conversations?include_archived=true").await;
    assert_eq!(ids(&list), std::slice::from_ref(&id));
    let archived = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == id.as_str())
        .unwrap();
    assert!(archived["archived_at"].is_string());
    let hello = json!({ "client_id": Uuid::now_v7(), "body": "hello" });
    assert_eq!(post(&app, &farah, &id, hello).await.0, StatusCode::CONFLICT);
    assert_eq!(
        patch(&app, ALPHA, &owner, &id, json!({ "archived": false })).await,
        StatusCode::NO_CONTENT
    );
    let (_, list) = get(&app, &farah, "/api/v1/conversations").await;
    assert_eq!(ids(&list), std::slice::from_ref(&id));

    // Another clinic, and staff outside the group, get 404; a direct chat or channel is 409.
    let beta = app.token(BETA_OWNER);
    assert_eq!(
        patch(&app, BETA, &beta, &id, rename("Theirs")).await,
        StatusCode::NOT_FOUND
    );
    let (status, direct) = start(
        &app,
        &owner,
        json!({ "kind": "direct", "membership_id": farah_id }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(
        patch(&app, ALPHA, &owner, &direct, json!({ "archived": true })).await,
        StatusCode::CONFLICT
    );
    assert_eq!(
        patch(&app, ALPHA, &arun, &direct, rename("x")).await,
        StatusCode::NOT_FOUND
    );
    let (_, mine) = get(&app, &owner, "/api/v1/conversations").await;
    let channel = mine["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["kind"] == "channel")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        patch(&app, ALPHA, &owner, &channel, rename("All")).await,
        StatusCode::CONFLICT
    );
    // Without chat.use: refused.
    assert_eq!(
        patch(&app, ALPHA, &app.token(ALPHA_NOTHING), &id, rename("x")).await,
        StatusCode::FORBIDDEN
    );
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn old_chat_messages_are_purged_and_unread_counts_hold() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let arun = app.token(ALPHA_ASSISTANT);
    let arun_id = membership(&app, ALPHA, &owner, "Arun Assistant").await;
    let group = json!({ "kind": "group", "title": "Old news", "member_ids": [arun_id] });
    let (_, id) = start(&app, &owner, group).await;
    let first = say(&app, &owner, &id, "one").await;
    let second = say(&app, &owner, &id, "two").await;
    let third = say(&app, &owner, &id, "three").await;
    let (status, _) = app
        .send(
            Method::POST,
            ALPHA,
            &format!("/api/v1/conversations/{id}/read"),
            Some(&arun),
            Some(json!({ "message_id": second })),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    // The first two are 400 days old.
    sqlx::query("alter table aarogyam.chat_messages disable trigger set_row_meta")
        .execute(&app.owner)
        .await
        .unwrap();
    sqlx::query(
        "update aarogyam.chat_messages set created_at = now() - interval '400 days'
         where id = any ($1::uuid[])",
    )
    .bind(vec![
        first.parse::<Uuid>().unwrap(),
        second.parse::<Uuid>().unwrap(),
    ])
    .execute(&app.owner)
    .await
    .unwrap();
    sqlx::query("alter table aarogyam.chat_messages enable trigger set_row_meta")
        .execute(&app.owner)
        .await
        .unwrap();

    let now = time::OffsetDateTime::now_utc();
    let deleted = aarogyam_notify::purge_chat_messages(&app.api_db(), now)
        .await
        .unwrap();
    assert_eq!(deleted, 2);
    let (_, page) = get(&app, &arun, &format!("/api/v1/conversations/{id}/messages")).await;
    let left: Vec<&str> = page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["id"].as_str().unwrap())
        .collect();
    assert_eq!(left, vec![third.as_str()]);
    let (_, list) = get(&app, &arun, "/api/v1/conversations").await;
    let item = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == id.as_str())
        .unwrap();
    assert_eq!(item["unread"], 1, "the read pointer moved, the count held");
    assert_eq!(
        aarogyam_notify::purge_chat_messages(&app.api_db(), now)
            .await
            .unwrap(),
        0
    );
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn new_chat_messages_are_claimed_for_push_without_the_author_or_muted_members() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let farah = app.token(ALPHA_FRONT_DESK);
    let arun_id = membership(&app, ALPHA, &owner, "Arun Assistant").await;
    let farah_id = membership(&app, ALPHA, &owner, "Farah Desk").await;
    let group = json!({ "kind": "group", "title": "Pushy", "member_ids": [arun_id, farah_id] });
    let (_, id) = start(&app, &owner, group).await;
    let (status, _) = app
        .send(
            Method::PUT,
            ALPHA,
            &format!("/api/v1/conversations/{id}/mute"),
            Some(&farah),
            Some(json!({ "muted": true })),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    say(&app, &owner, &id, "first").await;
    say(&app, &owner, &id, "second").await;

    let now = time::OffsetDateTime::now_utc();
    let db = app.api_db();
    let claimed = aarogyam_dal::chat::claim_push(db.pool(), now, 200)
        .await
        .unwrap();
    let ours: Vec<_> = claimed
        .iter()
        .filter(|row| row.conversation_id.to_string() == id)
        .collect();
    assert_eq!(ours.len(), 1, "one push per conversation");
    assert_eq!(ours[0].user_ids, vec![ARUN_USER]);
    assert!(
        aarogyam_dal::chat::claim_push(db.pool(), now, 200)
            .await
            .unwrap()
            .is_empty()
    );
    // With no provider the step still claims, and sends nothing.
    say(&app, &owner, &id, "third").await;
    let report = aarogyam_notify::Push::off()
        .run_chat(&db, time::OffsetDateTime::now_utc())
        .await
        .unwrap();
    assert_eq!((report.claimed, report.sent), (1, 0));
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn chat_replies_markdown_and_purge_clear_parent_links() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let farah = app.token(ALPHA_FRONT_DESK);
    let farah_id = membership(&app, ALPHA, &owner, "Farah Desk").await;
    let (_, conv1) = start(
        &app,
        &owner,
        json!({ "kind": "group", "title": "Front Desk Ops", "member_ids": [farah_id] }),
    )
    .await;
    let (_, conv2) = start(
        &app,
        &owner,
        json!({ "kind": "group", "title": "Other Room", "member_ids": [farah_id] }),
    )
    .await;

    let (status, parent) = post(
        &app,
        &owner,
        &conv1,
        json!({ "client_id": Uuid::now_v7(), "body": "## Morning check\n- **Chair 2** ready" }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{parent}");
    let parent_id = parent["id"].as_str().unwrap().to_owned();
    assert!(parent["edited_at"].is_null() && parent["reply_to"].is_null());

    for bad in [
        "<script>alert(1)</script>",
        "[click](https://example.com)",
        "`inline`",
    ] {
        let (st, err) = post(
            &app,
            &owner,
            &conv1,
            json!({ "client_id": Uuid::now_v7(), "body": bad }),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}: {err}");
    }

    let reply_key = Uuid::now_v7();
    let reply_body = json!({ "client_id": reply_key, "body": "Confirmed, **Chair 2** clear.", "reply_to_id": parent_id });
    let (status, reply) = post(&app, &farah, &conv1, reply_body.clone()).await;
    assert_eq!(status, StatusCode::CREATED, "{reply}");
    let reply_id = reply["id"].as_str().unwrap().to_owned();
    assert_eq!(reply["reply_to_id"], parent_id);
    assert_eq!(reply["reply_to"]["deleted"], false);
    assert!(
        reply["reply_to"]["snippet"]
            .as_str()
            .unwrap()
            .contains("Chair 2")
    );
    let (retry_status, retry) = post(&app, &farah, &conv1, reply_body).await;
    assert_eq!(retry_status, StatusCode::OK);
    assert_eq!(retry["id"], reply_id);
    assert_eq!(
        post(
            &app,
            &farah,
            &conv1,
            json!({ "client_id": reply_key, "body": "Confirmed, **Chair 2** clear." })
        )
        .await
        .0,
        StatusCode::CONFLICT
    );

    let other_msg = say(&app, &owner, &conv2, "Wrong room").await;
    let (status, _) = post(
        &app,
        &farah,
        &conv1,
        json!({ "client_id": Uuid::now_v7(), "body": "Cross-room", "reply_to_id": other_msg }),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn chat_reply_preview_hides_deleted_parent_and_purge_clears_link() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let farah = app.token(ALPHA_FRONT_DESK);
    let farah_id = membership(&app, ALPHA, &owner, "Farah Desk").await;
    let (_, conv1) = start(
        &app,
        &owner,
        json!({ "kind": "group", "title": "Reply Purge", "member_ids": [farah_id] }),
    )
    .await;
    let parent_id = say(&app, &owner, &conv1, "Confidential chair note").await;
    let (_, reply) = post(
        &app,
        &farah,
        &conv1,
        json!({ "client_id": Uuid::now_v7(), "body": "Noted", "reply_to_id": parent_id }),
    )
    .await;
    let reply_id = reply["id"].as_str().unwrap().to_owned();

    let (status, _) = app
        .send(
            Method::DELETE,
            ALPHA,
            &format!("/api/v1/conversations/{conv1}/messages/{parent_id}"),
            Some(&owner),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, page) = get(
        &app,
        &farah,
        &format!("/api/v1/conversations/{conv1}/messages"),
    )
    .await;
    let row = page["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == reply_id.as_str())
        .unwrap();
    assert_eq!(row["reply_to"]["deleted"], true);
    assert!(row["reply_to"]["snippet"].is_null());

    sqlx::query("alter table aarogyam.chat_messages disable trigger set_row_meta")
        .execute(&app.owner)
        .await
        .unwrap();
    sqlx::query(
        "update aarogyam.chat_messages set created_at = now() - interval '400 days' where id = $1",
    )
    .bind(parent_id.parse::<Uuid>().unwrap())
    .execute(&app.owner)
    .await
    .unwrap();
    sqlx::query("alter table aarogyam.chat_messages enable trigger set_row_meta")
        .execute(&app.owner)
        .await
        .unwrap();
    assert_eq!(
        aarogyam_notify::purge_chat_messages(&app.api_db(), time::OffsetDateTime::now_utc())
            .await
            .unwrap(),
        1
    );
    let (_, after) = get(
        &app,
        &farah,
        &format!("/api/v1/conversations/{conv1}/messages"),
    )
    .await;
    assert_eq!(after["items"].as_array().unwrap().len(), 1);
    assert!(after["items"][0]["reply_to_id"].is_null() && after["items"][0]["reply_to"].is_null());
    app.finish().await;
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn chat_message_editing_is_author_only_and_respects_archive_and_delete() {
    let app = TestApp::start().await;
    let owner = app.token(ALPHA_OWNER);
    let farah = app.token(ALPHA_FRONT_DESK);
    let farah_id = membership(&app, ALPHA, &owner, "Farah Desk").await;
    let (_, conv) = start(
        &app,
        &owner,
        json!({ "kind": "group", "title": "Edits", "member_ids": [farah_id] }),
    )
    .await;
    let msg_id = say(&app, &farah, &conv, "Chair 2 ready").await;
    let edit_path = format!("/api/v1/conversations/{conv}/messages/{msg_id}");

    let (status, _) = app
        .send(
            Method::PATCH,
            ALPHA,
            &edit_path,
            Some(&owner),
            Some(json!({ "body": "Hijack" })),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, edited) = app
        .send(
            Method::PATCH,
            ALPHA,
            &edit_path,
            Some(&farah),
            Some(json!({ "body": "**Chair 2** & **Chair 3** ready" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(edited["body"], "**Chair 2** & **Chair 3** ready");
    assert!(edited["edited_at"].is_string(), "{edited}");

    assert_eq!(
        patch(&app, ALPHA, &owner, &conv, json!({ "archived": true })).await,
        StatusCode::NO_CONTENT
    );
    let (status, _) = app
        .send(
            Method::PATCH,
            ALPHA,
            &edit_path,
            Some(&farah),
            Some(json!({ "body": "While archived" })),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        patch(&app, ALPHA, &owner, &conv, json!({ "archived": false })).await,
        StatusCode::NO_CONTENT
    );

    let (status, _) = app
        .send(Method::DELETE, ALPHA, &edit_path, Some(&farah), None)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = app
        .send(
            Method::PATCH,
            ALPHA,
            &edit_path,
            Some(&farah),
            Some(json!({ "body": "Resurrect" })),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    app.finish().await;
}
