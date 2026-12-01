//! Patients: register, search, open, edit.

use aarogyam_app::patient_intakes::CasePaper;
use aarogyam_app::patients::{
    self as app, EditPatient, PatientFilter, PatientView, RegisterPatient,
};
use aarogyam_domain::event::Event;
use aarogyam_domain::ids::PatientId;
use aarogyam_domain::permission::require::{PatientsRead, PatientsWrite};
use aarogyam_domain::self_check_in::{AddressParts, PatientAddress as DomainAddress};
use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use sakalya_http::{ApiError, ApiJson, ApiPath, ApiQuery};
use serde::{Deserialize, Serialize};
use time::{Date, OffsetDateTime};
use utoipa::ToSchema;
use uuid::Uuid;

use super::patient_intakes::PatientIntake;
use super::rfc3339;
use super::smart_import::bad_request;
use super::{WithEtag, with_etag};
use crate::AppState;
use crate::extract::{IfMatch, Require};
use crate::failure::ApiFailure;

/// A patient. Phone and email are masked (`+91******3210`) unless the role has `patients.contact`.
#[derive(Debug, Serialize, ToSchema)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "the patient's status flags, each shown as the API's own field"
)]
pub struct Patient {
    /// Identifier.
    #[schema(value_type = String)]
    pub id: Uuid,
    /// Readable number, such as `SD-1042`.
    pub number: String,
    /// Full name.
    pub full_name: String,
    /// `female`, `male`, `other` or `unknown`.
    pub sex: String,
    /// Date of birth (`YYYY-MM-DD`), exact or estimated.
    pub date_of_birth: Option<String>,
    /// Whether the date of birth was estimated from an age.
    pub birth_date_estimated: bool,
    /// Age in whole years today.
    pub age_years: Option<u16>,
    /// Phone, masked without `patients.contact`.
    pub phone: Option<String>,
    /// Email, masked without `patients.contact`.
    pub email: Option<String>,
    /// Language tag, such as `hi-IN`.
    pub preferred_language: String,
    /// `active`, `inactive`, `deceased` or `merged`.
    pub status: String,
    /// When the record was created (RFC 3339).
    pub created_at: String,
    /// The last visit (RFC 3339), once visits exist.
    pub last_visit_at: Option<String>,
    /// Goes up when the details change. Send it back in `If-Match` (it is also the `ETag`) to
    /// edit only if the patient is unchanged since you read it.
    pub row_version: i64,
    /// The next booked or confirmed appointment, from the list and the record only: `null` is
    /// "none booked" on those, and always `null` on a registration or an edit.
    pub next_appointment: Option<NextAppointment>,
    /// Paise owed on issued bills. Sent only by the list, search and record responses and only
    /// with `billing.read`: without it the key is `null`, never zero.
    #[schema(required = true)]
    pub balance_paise: Option<i64>,
    /// Paise received in total; `null` without `billing.read`, like `balance_paise`.
    #[schema(required = true)]
    pub lifetime_paid_paise: Option<i64>,
    /// Whether an open recall is due on or before today.
    pub recall_due: bool,
    /// Whether an allergy is active, whoever recorded it (a patient-reported one counts until a
    /// clinician rules it out). Details are in the clinical flags, which need `clinical.read`.
    pub allergy_alert: bool,
    /// Whether no active consent to care is on record (never recorded, or withdrawn).
    pub consent_pending: bool,
    /// Whether the patient has a photo (`GET /patients/{id}/photo`).
    pub has_photo: bool,
    /// The postal address. Sent with a single patient (the record, a registration, an edit),
    /// never in lists, and left out when none is stored.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(required = false)]
    pub address: Option<PatientAddress>,
    /// Set while the patient is on legal hold (which stops their erasure); `null` otherwise.
    /// Only on the record (`GET /patients/{id}`), `null` elsewhere. Optional in the schema, so
    /// apps built before it read on.
    #[schema(required = false)]
    pub legal_hold: Option<PatientLegalHold>,
    /// The patient's tags (lowercase, at most 10), sent with the record only and `[]`
    /// elsewhere. They can be sensitive: treat as patient data. Optional in the schema, so
    /// apps built before it read on.
    #[schema(required = false)]
    pub tags: Vec<String>,
}

/// Replaces a patient's tags.
#[derive(Debug, Deserialize, ToSchema)]
pub struct SetPatientTags {
    /// The whole set: each 1 to 40 characters, lowercased on save, duplicates dropped, at
    /// most 10.
    pub tags: Vec<String>,
}

/// A patient's tags.
#[derive(Debug, Serialize, ToSchema)]
pub struct PatientTags {
    /// The saved tags.
    pub tags: Vec<String>,
}

/// One tag in use at the clinic.
#[derive(Debug, Serialize, ToSchema)]
pub struct TagCount {
    /// The tag.
    pub tag: String,
    /// Patients carrying it.
    pub patients: i64,
}

/// The clinic's tags in use.
#[derive(Debug, Serialize, ToSchema)]
pub struct TagCounts {
    /// Most used first, at most 100.
    pub items: Vec<TagCount>,
}

/// Replaces the patient's tags (patient data; they are not logged). Changes go through the
/// patient change history like any edit.
#[utoipa::path(
    put,
    path = "/api/v1/patients/{id}/tags",
    operation_id = "setPatientTags",
    tag = "patients",
    params(("id" = String, Path, description = "The patient")),
    request_body = SetPatientTags,
    security(("bearer" = [])),
    responses(
        (status = 200, body = PatientTags),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks patients.write"),
        (status = 404, description = "No such patient in this clinic"),
        (status = 422, description = "A bad tag, or more than 10")
    )
)]
pub(crate) async fn set_tags(
    State(state): State<AppState>,
    Require { request, .. }: Require<PatientsWrite>,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(body): ApiJson<SetPatientTags>,
) -> Result<Json<PatientTags>, ApiFailure> {
    aarogyam_domain::patient::PatientTag::parse_set(&body.tags).map_err(|error| {
        ApiError::new(
            sakalya_http::ErrorKind::Unprocessable,
            "invalid_tags",
            error.to_string(),
        )
    })?;
    let tags = app::set_tags(
        state.db(),
        &request.actor,
        request.request_id,
        PatientId::from_uuid(id),
        &body.tags,
    )
    .await?;
    tracing::info!(patient_id = %id, count = tags.len(), "patient tags set");
    Ok(Json(PatientTags { tags }))
}

/// The clinic's tags with how many patients carry each, most used first, at most 100: for
/// suggestions when tagging.
#[utoipa::path(
    get,
    path = "/api/v1/patient-tags",
    operation_id = "listPatientTags",
    tag = "patients",
    security(("bearer" = [])),
    responses(
        (status = 200, body = TagCounts),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks patients.read")
    )
)]
pub(crate) async fn tag_counts(
    State(state): State<AppState>,
    Require { request, .. }: Require<PatientsRead>,
) -> Result<Json<TagCounts>, ApiFailure> {
    let rows = app::tag_counts(state.db(), &request.actor, request.request_id).await?;
    Ok(Json(TagCounts {
        items: rows
            .into_iter()
            .map(|(tag, patients)| TagCount { tag, patients })
            .collect(),
    }))
}

/// A patient's legal hold, as the record shows it.
#[derive(Debug, Serialize, ToSchema)]
pub struct PatientLegalHold {
    /// Since when (RFC 3339).
    pub since: String,
    /// Why. Sent only with `settings.manage`, as it may be sensitive.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(required = false)]
    pub reason: Option<String>,
}

/// A postal address in India. Every part is optional; the PIN code, when given, is six digits.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct PatientAddress {
    /// House, building and street.
    pub line1: Option<String>,
    /// Area or landmark.
    pub locality: Option<String>,
    /// City or town.
    pub city: Option<String>,
    /// District.
    pub district: Option<String>,
    /// State or union territory.
    pub state: Option<String>,
    /// Six-digit PIN code.
    pub pincode: Option<String>,
}

impl PatientAddress {
    /// Validates the parts into the domain's address.
    pub(crate) fn parse(&self) -> Result<DomainAddress, ApiError> {
        DomainAddress::parse(AddressParts {
            line1: self.line1.as_deref(),
            locality: self.locality.as_deref(),
            city: self.city.as_deref(),
            district: self.district.as_deref(),
            state: self.state.as_deref(),
            pincode: self.pincode.as_deref(),
        })
        .map_err(|error| super::bad("address", &error.to_string()))
    }
}

impl From<DomainAddress> for PatientAddress {
    fn from(address: DomainAddress) -> Self {
        Self {
            line1: address.line1,
            locality: address.locality,
            city: address.city,
            district: address.district,
            state: address.state,
            pincode: address.pincode,
        }
    }
}

/// A patient's next booking.
#[derive(Debug, Serialize, ToSchema)]
pub struct NextAppointment {
    /// When it starts (RFC 3339).
    pub starts_at: String,
    /// The practitioner's name.
    pub practitioner: String,
}

impl From<PatientView> for Patient {
    fn from(view: PatientView) -> Self {
        Self {
            id: view.id.uuid(),
            number: view.number,
            full_name: view.full_name,
            sex: view.sex,
            date_of_birth: view.date_of_birth.map(|date| date.to_string()),
            birth_date_estimated: view.birth_date_estimated,
            age_years: view.age_years,
            phone: view.phone,
            email: view.email,
            preferred_language: view.preferred_language,
            status: view.status,
            created_at: rfc3339(view.created_at),
            last_visit_at: view.last_visit_at.map(rfc3339),
            row_version: view.row_version,
            next_appointment: view.next_appointment.map(|next| NextAppointment {
                starts_at: rfc3339(next.starts_at),
                practitioner: next.practitioner,
            }),
            balance_paise: view.balance_paise,
            lifetime_paid_paise: view.lifetime_paid_paise,
            recall_due: view.recall_due,
            allergy_alert: view.allergy_alert,
            consent_pending: view.consent_pending,
            has_photo: view.has_photo,
            address: view.address.map(Into::into),
            tags: view.tags,
            legal_hold: view.legal_hold.map(|hold| PatientLegalHold {
                since: rfc3339(hold.since),
                reason: hold.reason,
            }),
        }
    }
}

/// Search results.
#[derive(Debug, Serialize, ToSchema)]
pub struct PatientList {
    /// Matching patients, best first.
    pub items: Vec<Patient>,
    /// Patients passing the filter over all pages. Only on `GET /patients`, and absent for an
    /// empty page. Optional in the schema, so apps built before it read on.
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<i64>,
    /// Whether more patients follow this page. Only on `GET /patients`.
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has_more: Option<bool>,
}

/// What to search for. Sent in the body, never the URL: search terms are names and phone numbers.
#[derive(Debug, Deserialize, ToSchema)]
pub struct SearchRequest {
    /// A number (`SD-1042` or `1042`), a phone number, or the start of a name. Empty lists
    /// the most recently registered patients.
    #[serde(default)]
    pub q: String,
    /// Most results, 1 to 50 (default 20).
    pub limit: Option<i64>,
    /// Only patients with a balance on issued bills (needs `billing.read`).
    #[serde(default)]
    pub with_balance: bool,
    /// Only patients with an open recall due on or before today.
    #[serde(default)]
    pub recalls_due: bool,
    /// Only patients registered this month, in the clinic's time zone.
    #[serde(default)]
    pub new_this_month: bool,
}

/// Filters, order and paging for the list. No names or numbers in the URL.
#[derive(Debug, Deserialize)]
pub struct ListQuery {
    /// `recent` (default), `name`, `number` or `last_visit` (never-seen patients last).
    pub sort: Option<String>,
    /// `asc` or `desc`. Defaults to `desc` for `recent` and `last_visit`, else `asc`.
    pub dir: Option<String>,
    /// Patients to skip, 0 to 10000.
    pub offset: Option<String>,
    /// Most patients, 1 to 50 (default 20).
    pub limit: Option<String>,
    /// Only patients with a balance on issued bills (needs `billing.read`).
    #[serde(default)]
    pub with_balance: bool,
    /// Only patients with an open recall due on or before today.
    #[serde(default)]
    pub recalls_due: bool,
    /// Only patients registered this month, in the clinic's time zone.
    #[serde(default)]
    pub new_this_month: bool,
}

/// Finds patients by number, phone or name. A POST so names and phone numbers stay out of
/// URLs, which proxies, browsers and logs keep.
#[utoipa::path(
    post,
    path = "/api/v1/patients/search",
    operation_id = "searchPatients",
    tag = "patients",
    request_body = SearchRequest,
    security(("bearer" = [])),
    responses(
        (status = 200, body = PatientList),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks patients.read"),
        (status = 404, description = "Not a clinic, or not a member of it")
    )
)]
pub(crate) async fn search(
    State(state): State<AppState>,
    Require { request, .. }: Require<PatientsRead>,
    ApiJson(body): ApiJson<SearchRequest>,
) -> Result<Json<PatientList>, ApiFailure> {
    let rows = app::search(
        state.db(),
        &request.actor,
        request.request_id,
        &body.q,
        PatientFilter {
            with_balance: body.with_balance,
            recalls_due: body.recalls_due,
            new_this_month: body.new_this_month,
        },
        body.limit.unwrap_or(20),
        OffsetDateTime::now_utc(),
    )
    .await?;
    Ok(Json(PatientList {
        items: rows.into_iter().map(Patient::from).collect(),
        total: None,
        has_more: None,
    }))
}

/// A query-string whole number in `min..=max`, or `default` when absent. The `400` names the field.
fn whole_number(
    value: Option<&str>,
    field: &str,
    min: i64,
    max: i64,
    default: i64,
) -> Result<i64, ApiFailure> {
    let Some(text) = value else {
        return Ok(default);
    };
    match text.parse::<i64>() {
        Ok(number) if (min..=max).contains(&number) => Ok(number),
        _ => Err(bad_request(format!("{field}: must be {min} to {max}"))),
    }
}

/// The patients, most recently registered first unless `sort` says otherwise.
#[utoipa::path(
    get,
    path = "/api/v1/patients",
    operation_id = "listPatients",
    tag = "patients",
    params(
        ("sort" = Option<String>, Query, description = "recent (default), name, number or last_visit"),
        ("dir" = Option<String>, Query, description = "asc or desc"),
        ("offset" = Option<i64>, Query, description = "Patients to skip, 0 to 10000"),
        ("limit" = Option<i64>, Query, description = "Most patients, 1 to 50 (default 20)"),
        ("with_balance" = Option<bool>, Query, description = "Only patients with a balance (needs billing.read)"),
        ("recalls_due" = Option<bool>, Query, description = "Only patients with an open recall due"),
        ("new_this_month" = Option<bool>, Query, description = "Only patients registered this month")
    ),
    security(("bearer" = [])),
    responses(
        (status = 200, body = PatientList),
        (status = 400, description = "sort, dir, offset or limit is out of range"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks patients.read"),
        (status = 404, description = "Not a clinic, or not a member of it")
    )
)]
pub(crate) async fn recent(
    State(state): State<AppState>,
    Require { request, .. }: Require<PatientsRead>,
    ApiQuery(query): ApiQuery<ListQuery>,
) -> Result<Json<PatientList>, ApiFailure> {
    let key = match query.sort.as_deref() {
        None | Some("recent") => "recent",
        Some("name") => "name",
        Some("number") => "number",
        Some("last_visit") => "last_visit",
        Some(_) => {
            return Err(bad_request(
                "sort: must be recent, name, number or last_visit",
            ));
        }
    };
    let ascending = match query.dir.as_deref() {
        None => !matches!(key, "recent" | "last_visit"),
        Some("asc") => true,
        Some("desc") => false,
        Some(_) => return Err(bad_request("dir: must be asc or desc")),
    };
    let offset = whole_number(query.offset.as_deref(), "offset", 0, 10_000, 0)?;
    let limit = whole_number(query.limit.as_deref(), "limit", 1, 50, 20)?;
    let page = app::list(
        state.db(),
        &request.actor,
        request.request_id,
        PatientFilter {
            with_balance: query.with_balance,
            recalls_due: query.recalls_due,
            new_this_month: query.new_this_month,
        },
        app::ListSort { key, ascending },
        limit,
        offset,
        OffsetDateTime::now_utc(),
    )
    .await?;
    let shown = i64::try_from(page.items.len()).unwrap_or(i64::MAX);
    Ok(Json(PatientList {
        has_more: Some(page.total.is_some_and(|total| offset + shown < total)),
        total: page.total,
        items: page.items.into_iter().map(Patient::from).collect(),
    }))
}

/// The numbers behind the directory's ribbon.
#[derive(Debug, Serialize, ToSchema)]
pub struct PatientsSummary {
    /// Patients on the list (those the role reaches).
    pub total: i64,
    /// Registered this month, in the clinic's time zone.
    pub new_this_month: i64,
    /// Patients with an open recall due on or before today.
    pub recalls_due: i64,
    /// Patients who owe money on issued bills. `null` without `billing.read`.
    #[schema(required = true)]
    pub with_balance: Option<i64>,
}

/// The directory's headline numbers in one request: how many patients, how many are new this
/// month, how many have a recall due and, with `billing.read`, how many owe money.
#[utoipa::path(
    get,
    path = "/api/v1/patients/summary",
    operation_id = "getPatientsSummary",
    tag = "patients",
    security(("bearer" = [])),
    responses(
        (status = 200, body = PatientsSummary),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks patients.read"),
        (status = 404, description = "Not a clinic, or not a member of it")
    )
)]
pub(crate) async fn summary(
    State(state): State<AppState>,
    Require { request, .. }: Require<PatientsRead>,
) -> Result<Json<PatientsSummary>, ApiFailure> {
    let counts = app::directory_summary(
        state.db(),
        &request.actor,
        request.request_id,
        OffsetDateTime::now_utc(),
    )
    .await?;
    Ok(Json(PatientsSummary {
        total: counts.total,
        new_this_month: counts.new_this_month,
        recalls_due: counts.recalls_due,
        with_balance: counts.with_balance,
    }))
}

/// A patient to register.
#[derive(Debug, Deserialize, ToSchema)]
pub struct NewPatient {
    /// Full name, 1 to 200 characters.
    pub full_name: String,
    /// `female`, `male`, `other` or `unknown` (default).
    pub sex: Option<String>,
    /// Date of birth (`YYYY-MM-DD`); give this or `age_years`.
    pub date_of_birth: Option<String>,
    /// Age in years when the date of birth is unknown.
    pub age_years: Option<u16>,
    /// Phone; +91 is assumed without a country code.
    pub phone: Option<String>,
    /// Email.
    pub email: Option<String>,
    /// Language tag such as `mr-IN` (default `en-IN`).
    pub preferred_language: Option<String>,
    /// Postal address; optional, with the PIN code checked.
    pub address: Option<PatientAddress>,
    /// The case-paper fields (blood group, second phone, emergency contact...).
    pub intake: Option<PatientIntake>,
    /// Health checklist codes (see `health_flags` in the intake options); `none` stands alone.
    /// Needs `intake.write`.
    #[serde(default)]
    pub health: Vec<String>,
    /// Allergies in the patient's words, separated by commas. Needs `intake.write`.
    pub allergies_text: Option<String>,
}

pub(super) fn parse_date(text: &str) -> Result<Date, ApiError> {
    let format = time::macros::format_description!("[year]-[month]-[day]");
    Date::parse(text.trim(), &format)
        .map_err(|_| ApiError::bad_request("invalid_request", "date_of_birth: must be YYYY-MM-DD"))
}

/// Registers a patient and issues the clinic's next number.
#[utoipa::path(
    post,
    path = "/api/v1/patients",
    operation_id = "registerPatient",
    tag = "patients",
    request_body = NewPatient,
    security(("bearer" = [])),
    responses(
        (status = 201, body = Patient, headers(("ETag" = String, description = "The `row_version` in quotes; send it back in `If-Match` when editing"))),
        (status = 400, description = "Invalid input; the message names the field"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks patients.write, or intake.write when health or allergies are given")
    )
)]
pub(crate) async fn register(
    State(state): State<AppState>,
    Require { request, .. }: Require<PatientsWrite>,
    ApiJson(body): ApiJson<NewPatient>,
) -> Result<(StatusCode, WithEtag<Patient>), ApiFailure> {
    let date_of_birth = body.date_of_birth.as_deref().map(parse_date).transpose()?;
    let input = RegisterPatient {
        full_name: body.full_name,
        sex: body.sex,
        date_of_birth,
        age_years: body.age_years,
        phone: body.phone,
        email: body.email,
        preferred_language: body.preferred_language,
        address: body
            .address
            .as_ref()
            .map(PatientAddress::parse)
            .transpose()?,
    };
    let case = CasePaper {
        intake: body
            .intake
            .map(|fields| aarogyam_app::patient_intakes::parse(&fields.into()))
            .transpose()?,
        health: body.health,
        allergies_text: body.allergies_text,
    };
    let view = app::register(
        state.db(),
        &request.actor,
        request.request_id,
        input,
        case,
        OffsetDateTime::now_utc(),
    )
    .await?;
    Ok((
        StatusCode::CREATED,
        with_etag(view.row_version, view.into()),
    ))
}

/// Opens a patient's record. Every open is written to the access record.
#[utoipa::path(
    get,
    path = "/api/v1/patients/{id}",
    operation_id = "getPatient",
    tag = "patients",
    params(("id" = String, Path, description = "The patient")),
    security(("bearer" = [])),
    responses(
        (status = 200, body = Patient, headers(("ETag" = String, description = "The `row_version` in quotes; send it back in `If-Match` when editing"))),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks patients.read"),
        (status = 404, description = "No such patient in this clinic")
    )
)]
pub(crate) async fn open(
    State(state): State<AppState>,
    Require { request, .. }: Require<PatientsRead>,
    ApiPath(id): ApiPath<Uuid>,
) -> Result<WithEtag<Patient>, ApiFailure> {
    let view = app::open(
        state.db(),
        &request.actor,
        request.request_id,
        PatientId::from_uuid(id),
        OffsetDateTime::now_utc(),
    )
    .await?;
    Ok(with_etag(view.row_version, view.into()))
}

/// Changes to a patient. Fields left out stay as they are; an empty `phone`, `email` or
/// `date_of_birth` clears it.
#[derive(Debug, Deserialize, ToSchema)]
pub struct PatientChanges {
    /// Full name, 1 to 200 characters.
    pub full_name: Option<String>,
    /// `female`, `male`, `other` or `unknown`.
    pub sex: Option<String>,
    /// Date of birth (`YYYY-MM-DD`), or empty to clear it; give this or `age_years`.
    pub date_of_birth: Option<String>,
    /// Age in years when the date of birth is unknown.
    pub age_years: Option<u16>,
    /// Phone, or empty to clear it; needs `patients.contact`.
    pub phone: Option<String>,
    /// Email, or empty to clear it; needs `patients.contact`.
    pub email: Option<String>,
    /// Language tag such as `mr-IN`.
    pub preferred_language: Option<String>,
    /// Postal address; replaces the stored one, and an address with every part empty clears it.
    pub address: Option<PatientAddress>,
}

/// Edits a patient's details with the same rules as registration. Changing the phone or email
/// also needs `patients.contact`. The change history records each change. Send the `ETag` you
/// read in `If-Match` to refuse the edit (`412`) if the patient changed since.
#[utoipa::path(
    patch,
    path = "/api/v1/patients/{id}",
    operation_id = "updatePatient",
    tag = "patients",
    params(
        ("id" = String, Path, description = "The patient"),
        ("If-Match" = Option<String>, Header, description = "The `row_version` (the `ETag`) you last read, in quotes; the edit is refused with `412` if the record changed since")
    ),
    request_body = PatientChanges,
    security(("bearer" = [])),
    responses(
        (status = 200, body = Patient, headers(("ETag" = String, description = "The `row_version` in quotes; send it back in `If-Match` when editing"))),
        (status = 400, description = "Invalid input; the message names the field"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks patients.write, or patients.contact for phone or email"),
        (status = 404, description = "No such patient in this clinic"),
        (status = 412, description = "`stale_version`: the record changed since the `If-Match` version; the current version is in `ETag`")
    )
)]
pub(crate) async fn edit(
    State(state): State<AppState>,
    Require { request, .. }: Require<PatientsWrite>,
    ApiPath(id): ApiPath<Uuid>,
    IfMatch(expected): IfMatch,
    ApiJson(body): ApiJson<PatientChanges>,
) -> Result<WithEtag<Patient>, ApiFailure> {
    let date_of_birth = match body.date_of_birth.as_deref().map(str::trim) {
        None => None,
        Some("") => Some(None),
        Some(text) => Some(Some(parse_date(text)?)),
    };
    let input = EditPatient {
        full_name: body.full_name,
        sex: body.sex,
        date_of_birth,
        age_years: body.age_years,
        phone: body.phone,
        email: body.email,
        preferred_language: body.preferred_language,
        address: body
            .address
            .as_ref()
            .map(PatientAddress::parse)
            .transpose()?,
    };
    let view = app::edit(
        state.db(),
        &request.actor,
        request.request_id,
        PatientId::from_uuid(id),
        input,
        expected,
        OffsetDateTime::now_utc(),
    )
    .await?;
    tracing::info!(event = Event::PatientUpdated.as_str(), patient_id = %id, "patient updated");
    Ok(with_etag(view.row_version, view.into()))
}

/// A phone to look up. Sent in the body, never the URL.
#[derive(Debug, Deserialize, ToSchema)]
pub struct PhoneLookup {
    /// The phone in any common Indian format; +91 is assumed without a country code.
    pub phone: String,
}

/// A registered patient with that phone: just enough to say "this is them".
#[derive(Debug, Serialize, ToSchema)]
pub struct PhoneMatch {
    /// Identifier.
    #[schema(value_type = String)]
    pub id: Uuid,
    /// Readable number, such as `SD-1042`.
    pub number: String,
    /// Full name.
    pub full_name: String,
    /// Age in whole years today.
    pub age_years: Option<u16>,
    /// `female`, `male`, `other` or `unknown`.
    pub sex: String,
}

/// Patients registered with a phone.
#[derive(Debug, Serialize, ToSchema)]
pub struct PhoneMatches {
    /// Matches by name; at most 10. Families share numbers, so there may be several.
    pub items: Vec<PhoneMatch>,
    /// Relatives linked to the matches (`/patients/{id}/family`) who are not themselves matches,
    /// so the desk can offer the whole family. Empty when nothing is linked.
    pub family_group: Vec<FamilyMember>,
}

/// A linked relative of a matched patient.
#[derive(Debug, Serialize, ToSchema)]
pub struct FamilyMember {
    /// The matched patient they are linked to.
    #[schema(value_type = String)]
    pub of_patient_id: Uuid,
    /// The relative.
    #[schema(value_type = String)]
    pub id: Uuid,
    /// Readable number, such as `SD-1043`.
    pub number: String,
    /// Full name.
    pub full_name: String,
    /// What they are to the matched patient: `guardian`, `child`, `spouse`, `parent`,
    /// `sibling` or `other`.
    pub relation: String,
}

/// Patients already registered with this phone (main or second number), so the desk can pick
/// an existing patient before registering a walk-in.
#[utoipa::path(
    post,
    path = "/api/v1/patients/lookup",
    operation_id = "lookupPatientsByPhone",
    tag = "patients",
    request_body = PhoneLookup,
    security(("bearer" = [])),
    responses(
        (status = 200, body = PhoneMatches),
        (status = 400, description = "Not a phone number"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks patients.read")
    )
)]
pub(crate) async fn lookup(
    State(state): State<AppState>,
    Require { request, .. }: Require<PatientsRead>,
    ApiJson(body): ApiJson<PhoneLookup>,
) -> Result<Json<PhoneMatches>, ApiFailure> {
    let rows = app::lookup_phone(
        state.db(),
        &request.actor,
        request.request_id,
        &body.phone,
        OffsetDateTime::now_utc(),
    )
    .await?;
    Ok(Json(rows.into()))
}

impl From<aarogyam_app::patients::PhoneLookupResult> for PhoneMatches {
    fn from(rows: aarogyam_app::patients::PhoneLookupResult) -> Self {
        Self {
            items: rows
                .matches
                .into_iter()
                .map(|row| PhoneMatch {
                    id: row.id.uuid(),
                    number: row.number,
                    full_name: row.full_name,
                    age_years: row.age_years,
                    sex: row.sex,
                })
                .collect(),
            family_group: rows
                .family_group
                .into_iter()
                .map(|row| FamilyMember {
                    of_patient_id: row.of_patient_id.uuid(),
                    id: row.id.uuid(),
                    number: row.number,
                    full_name: row.full_name,
                    relation: row.relation,
                })
                .collect(),
        }
    }
}
