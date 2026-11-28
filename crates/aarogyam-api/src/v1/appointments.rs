//! Appointments: the calendar, booking, moving, and status changes.

use aarogyam_app::Moved;
use aarogyam_app::appointments::{
    self as app, AppointmentView, CalendarQuery, ChangeAppointment, NewAppointment, Saved,
};
use aarogyam_dal::appointments as dal;
use aarogyam_domain::event::Event;
use aarogyam_domain::ids::{AppointmentId, BranchId, PatientId, PractitionerId, RoomId};
use aarogyam_domain::permission::require::{AppointmentsRead, AppointmentsWrite};
use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use sakalya_http::{ApiJson, ApiPath, ApiQuery};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use super::{WithEtag, parse_day, parse_id, parse_instant, rfc3339, with_etag};
use crate::AppState;
use crate::extract::{IfMatch, Require};
use crate::failure::{ApiFailure, MoveRefused};

/// A patient as the calendar and queue show them.
#[derive(Debug, Serialize, ToSchema)]
pub struct PatientBrief {
    /// The patient.
    #[schema(value_type = String)]
    pub id: Uuid,
    /// Readable number, such as `SD-1042`.
    pub number: String,
    /// Full name.
    pub full_name: String,
    /// `female`, `male`, `other` or `unknown`.
    pub sex: String,
    /// Age in whole years today.
    pub age_years: Option<u16>,
    /// Registered through online booking and still missing sex or age: complete the
    /// registration at check-in (`POST /appointments/{id}/check-in`).
    pub registration_incomplete: bool,
}

impl PatientBrief {
    /// The summary the calendar shows, the same for appointments and walk-ins.
    const fn new(
        id: Uuid,
        number: String,
        full_name: String,
        sex: String,
        age_years: Option<u16>,
        registration_incomplete: bool,
    ) -> Self {
        Self {
            id,
            number,
            full_name,
            sex,
            age_years,
            registration_incomplete,
        }
    }
}

/// A doctor as the calendar shows them.
#[derive(Debug, Serialize, ToSchema)]
pub struct PractitionerBrief {
    /// The doctor.
    #[schema(value_type = String)]
    pub id: Uuid,
    /// Name shown on the calendar.
    pub display_name: String,
    /// Calendar colour, `#RRGGBB`.
    pub calendar_color: Option<String>,
}

/// An appointment.
#[derive(Debug, Serialize, ToSchema)]
pub struct Appointment {
    /// The appointment.
    #[schema(value_type = String)]
    pub id: Uuid,
    /// Branch.
    #[schema(value_type = String)]
    pub branch_id: Uuid,
    /// Chair or room, if booked into one.
    #[schema(value_type = Option<String>)]
    pub room_id: Option<Uuid>,
    /// The room's name.
    pub room: Option<String>,
    /// Start (RFC 3339, UTC).
    pub starts_at: String,
    /// End (RFC 3339, UTC).
    pub ends_at: String,
    /// `booked`, `confirmed`, `arrived`, `in_chair`, `completed`, `cancelled` or `no_show`.
    pub status: String,
    /// `new`, `follow_up`, `procedure`, `emergency` or `admin` (admin time).
    pub kind: String,
    /// Reason for the visit.
    pub reason: Option<String>,
    /// Front-desk note.
    pub notes: Option<String>,
    /// Whether there is a front-desk note.
    pub has_notes: bool,
    /// `front_desk`, `phone`, `website`, `app` or `whatsapp`.
    pub source: String,
    /// Why it was cancelled.
    pub cancel_reason: Option<String>,
    /// When the patient arrived (RFC 3339).
    pub arrived_at: Option<String>,
    /// When they sat in the chair (RFC 3339).
    pub seated_at: Option<String>,
    /// When the visit ended (RFC 3339).
    pub completed_at: Option<String>,
    /// The day's queue token number, once arrived.
    pub token_number: Option<i32>,
    /// Goes up when the appointment changes. Send it back in `If-Match` (it is also the `ETag`)
    /// to edit only if the appointment is unchanged since you read it.
    pub row_version: i64,
    /// `new` when the patient has no earlier completed visit or appointment at this clinic,
    /// otherwise `follow_up`.
    pub patient_type: String,
    /// The patient.
    pub patient: PatientBrief,
    /// The doctor.
    pub practitioner: PractitionerBrief,
}

impl From<AppointmentView> for Appointment {
    fn from(view: AppointmentView) -> Self {
        let row = view.row;
        Self {
            id: row.id,
            branch_id: row.branch_id,
            room_id: row.room_id,
            room: row.room_name,
            starts_at: rfc3339(row.starts_at),
            ends_at: rfc3339(row.ends_at),
            status: row.status,
            kind: row.kind,
            reason: row.reason,
            has_notes: row.notes.is_some(),
            notes: row.notes,
            source: row.source,
            cancel_reason: row.cancel_reason,
            arrived_at: row.arrived_at.map(rfc3339),
            seated_at: row.seated_at.map(rfc3339),
            completed_at: row.completed_at.map(rfc3339),
            token_number: row.token_number,
            row_version: row.row_version,
            patient_type: row.patient_type,
            patient: PatientBrief::new(
                row.patient_id,
                row.patient_number,
                row.patient_name,
                row.patient_sex,
                view.patient_age_years,
                row.patient_registration_incomplete,
            ),
            practitioner: PractitionerBrief {
                id: row.practitioner_id,
                display_name: row.practitioner_name,
                calendar_color: Some(row.practitioner_color),
            },
        }
    }
}

/// Appointments in a range.
#[derive(Debug, Serialize, ToSchema)]
pub struct AppointmentList {
    /// By start.
    pub items: Vec<Appointment>,
}

/// Which appointments to list.
#[derive(Debug, Deserialize)]
pub struct AppointmentQuery {
    /// First local day, `YYYY-MM-DD`.
    pub from: String,
    /// Last local day, `YYYY-MM-DD`; at most 42 days counting both.
    pub to: String,
    /// Only this chair or room.
    pub room_id: Option<String>,
    /// Only this doctor.
    pub practitioner_id: Option<String>,
}

fn calendar_query(query: &AppointmentQuery) -> Result<CalendarQuery, ApiFailure> {
    Ok(CalendarQuery {
        from: parse_day("from", &query.from)?,
        to: parse_day("to", &query.to)?,
        room_id: query
            .room_id
            .as_deref()
            .map(|text| parse_id("room_id", text).map(RoomId::from_uuid))
            .transpose()?,
        practitioner_id: query
            .practitioner_id
            .as_deref()
            .map(|text| parse_id("practitioner_id", text).map(PractitionerId::from_uuid))
            .transpose()?,
    })
}

/// Appointments starting on the clinic's local days `from` to `to`, cancelled ones included.
#[utoipa::path(
    get,
    path = "/api/v1/appointments",
    operation_id = "listAppointments",
    tag = "appointments",
    params(
        ("from" = String, Query, description = "First local day, `YYYY-MM-DD`"),
        ("to" = String, Query, description = "Last local day, `YYYY-MM-DD`; at most 42 days counting both"),
        ("room_id" = Option<String>, Query, description = "Only this chair or room"),
        ("practitioner_id" = Option<String>, Query, description = "Only this doctor")
    ),
    security(("bearer" = [])),
    responses(
        (status = 200, body = AppointmentList),
        (status = 400, description = "Bad dates, ids, or a range over 42 days"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks appointments.read")
    )
)]
pub(crate) async fn list(
    State(state): State<AppState>,
    Require { request, .. }: Require<AppointmentsRead>,
    ApiQuery(query): ApiQuery<AppointmentQuery>,
) -> Result<Json<AppointmentList>, ApiFailure> {
    let rows = app::list(
        state.db(),
        &request.actor,
        request.request_id,
        calendar_query(&query)?,
        OffsetDateTime::now_utc(),
    )
    .await?;
    Ok(Json(AppointmentList {
        items: rows.into_iter().map(Appointment::from).collect(),
    }))
}

/// A visit with no appointment (a walk-in), as the calendar shows it.
#[derive(Debug, Serialize, ToSchema)]
pub struct CalendarWalkIn {
    /// The visit.
    #[schema(value_type = String)]
    pub visit_id: Uuid,
    /// The patient.
    pub patient: PatientBrief,
    /// The clinician's doctor record; left out when the clinician has none.
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub practitioner: Option<PractitionerBrief>,
    /// Chair or room of the visit's queue token; left out when it has none.
    #[schema(value_type = Option<String>, required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub room_id: Option<Uuid>,
    /// The room's name; left out when there is no room.
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub room: Option<String>,
    /// The day's queue token number, when the visit was started from a token.
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token_number: Option<i32>,
    /// When the visit started (RFC 3339, UTC).
    pub starts_at: String,
    /// When the visit ended (RFC 3339, UTC); left out while it is open.
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ends_at: Option<String>,
    /// `open` or `closed`; treat other values as `open`.
    pub status: String,
}

impl From<app::WalkInView> for CalendarWalkIn {
    fn from(view: app::WalkInView) -> Self {
        let row = view.row;
        let practitioner = row.practitioner_id.map(|id| PractitionerBrief {
            id,
            display_name: row.practitioner_name.unwrap_or_default(),
            calendar_color: row.practitioner_color,
        });
        Self {
            visit_id: row.visit_id,
            patient: PatientBrief::new(
                row.patient_id,
                row.patient_number,
                row.patient_name,
                row.patient_sex,
                view.patient_age_years,
                row.patient_registration_incomplete,
            ),
            practitioner,
            room_id: row.room_id,
            room: row.room_name,
            token_number: row.token_number,
            starts_at: rfc3339(row.starts_at),
            ends_at: row.ends_at.map(rfc3339),
            status: row.status,
        }
    }
}

/// Walk-ins in a range.
#[derive(Debug, Serialize, ToSchema)]
pub struct CalendarWalkInList {
    /// By start.
    pub items: Vec<CalendarWalkIn>,
}

/// Visits with no appointment that started on the clinic's local days `from` to `to`.
/// Neither the visit nor its queue token is tied to an appointment, so nothing shows twice on
/// the calendar. A member limited to their own sees only the visits they are the clinician of.
/// `room_id` matches the chair of the visit's queue token and `practitioner_id` the
/// clinician's doctor record; visits without one are left out by that filter.
#[utoipa::path(
    get,
    path = "/api/v1/calendar/walk-ins",
    operation_id = "listWalkIns",
    tag = "appointments",
    params(
        ("from" = String, Query, description = "First local day, `YYYY-MM-DD`"),
        ("to" = String, Query, description = "Last local day, `YYYY-MM-DD`; at most 42 days counting both"),
        ("room_id" = Option<String>, Query, description = "Only this chair or room"),
        ("practitioner_id" = Option<String>, Query, description = "Only this doctor")
    ),
    security(("bearer" = [])),
    responses(
        (status = 200, body = CalendarWalkInList),
        (status = 400, description = "Bad dates, ids, or a range over 42 days"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks appointments.read")
    )
)]
pub(crate) async fn list_walk_ins(
    State(state): State<AppState>,
    Require { request, .. }: Require<AppointmentsRead>,
    ApiQuery(query): ApiQuery<AppointmentQuery>,
) -> Result<Json<CalendarWalkInList>, ApiFailure> {
    let rows = app::list_walk_ins(
        state.db(),
        &request.actor,
        request.request_id,
        calendar_query(&query)?,
        OffsetDateTime::now_utc(),
    )
    .await?;
    Ok(Json(CalendarWalkInList {
        items: rows.into_iter().map(CalendarWalkIn::from).collect(),
    }))
}

/// Something worth knowing that didn't stop the booking.
#[derive(Debug, Serialize, ToSchema)]
pub struct BookingWarning {
    /// `practitioner_busy` or `outside_working_hours`.
    pub code: String,
    /// What to tell the front desk.
    pub message: String,
}

/// Another appointment of the same patient at the same time, with any doctor or chair.
#[derive(Debug, Serialize, ToSchema)]
pub struct PatientOverlap {
    /// The other appointment.
    #[schema(value_type = String)]
    pub appointment_id: Uuid,
    /// Its start (RFC 3339, UTC).
    pub starts_at: String,
    /// Its end (RFC 3339, UTC).
    pub ends_at: String,
    /// The doctor it is with.
    pub practitioner_name: String,
    /// The chair or room, if any.
    pub room_name: Option<String>,
}

impl From<dal::PatientOverlap> for PatientOverlap {
    fn from(row: dal::PatientOverlap) -> Self {
        Self {
            appointment_id: row.id,
            starts_at: rfc3339(row.starts_at),
            ends_at: rfc3339(row.ends_at),
            practitioner_name: row.practitioner_name,
            room_name: row.room_name,
        }
    }
}

/// An appointment after a booking or change.
#[derive(Debug, Serialize, ToSchema)]
pub struct SavedAppointment {
    /// The appointment.
    pub appointment: Appointment,
    /// Warnings; empty when all is well.
    pub warnings: Vec<BookingWarning>,
    /// The patient's other active appointments overlapping this time, with any doctor or
    /// chair. Left out when there are none, or when an edit changed neither time nor doctor.
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub patient_overlaps: Vec<PatientOverlap>,
}

impl From<Saved> for SavedAppointment {
    fn from(saved: Saved) -> Self {
        Self {
            appointment: saved.appointment.into(),
            warnings: saved
                .warnings
                .into_iter()
                .map(|warning| BookingWarning {
                    code: warning.code().to_owned(),
                    message: warning.message().to_owned(),
                })
                .collect(),
            patient_overlaps: saved
                .patient_overlaps
                .into_iter()
                .map(PatientOverlap::from)
                .collect(),
        }
    }
}

/// An appointment to book.
#[derive(Debug, Deserialize, ToSchema)]
pub struct NewAppointmentBody {
    /// The patient.
    pub patient_id: String,
    /// The doctor.
    pub practitioner_id: String,
    /// The chair or room.
    pub room_id: Option<String>,
    /// Branch; the room's, or the default branch.
    pub branch_id: Option<String>,
    /// Start (RFC 3339).
    pub starts_at: String,
    /// End (RFC 3339), 5 minutes to 12 hours after the start. Left out, the appointment lasts the
    /// clinic's default visit length (`online_booking.default_visit_minutes`).
    pub ends_at: Option<String>,
    /// `new`, `follow_up` (default), `procedure`, `emergency` or `admin` (admin time).
    pub kind: Option<String>,
    /// Reason for the visit, up to 200 characters.
    pub reason: Option<String>,
    /// Front-desk note, up to 2000 characters.
    pub notes: Option<String>,
    /// `front_desk` (default), `phone`, `website`, `app` or `whatsapp`.
    pub source: Option<String>,
}

fn optional_id(field: &str, text: Option<&str>) -> Result<Option<Uuid>, ApiFailure> {
    Ok(text.map(|text| parse_id(field, text)).transpose()?)
}

/// Books an appointment. Two active bookings can't overlap in one chair (`409`); a doctor
/// booked in another chair at the same time, or outside their hours, is allowed, with
/// `warnings`; so is a patient who already has an active appointment then, listed in
/// `patient_overlaps`. A doctor on leave is refused.
#[utoipa::path(
    post,
    path = "/api/v1/appointments",
    operation_id = "bookAppointment",
    tag = "appointments",
    request_body = NewAppointmentBody,
    security(("bearer" = [])),
    responses(
        (status = 201, body = SavedAppointment, headers(("ETag" = String, description = "The `row_version` in quotes; send it back in `If-Match` when editing"))),
        (status = 400, description = "Invalid input; the message names the field"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks appointments.write"),
        (status = 404, description = "No such patient in this clinic"),
        (status = 409, description = "The chair is already booked for part of this time"),
        (status = 422, description = "The doctor is on leave then (`practitioner_on_leave`)")
    )
)]
pub(crate) async fn book(
    State(state): State<AppState>,
    Require { request, .. }: Require<AppointmentsWrite>,
    ApiJson(body): ApiJson<NewAppointmentBody>,
) -> Result<(StatusCode, WithEtag<SavedAppointment>), ApiFailure> {
    let input = NewAppointment {
        patient_id: PatientId::from_uuid(parse_id("patient_id", &body.patient_id)?),
        practitioner_id: PractitionerId::from_uuid(parse_id(
            "practitioner_id",
            &body.practitioner_id,
        )?),
        room_id: optional_id("room_id", body.room_id.as_deref())?.map(RoomId::from_uuid),
        branch_id: optional_id("branch_id", body.branch_id.as_deref())?.map(BranchId::from_uuid),
        starts_at: parse_instant("starts_at", &body.starts_at)?,
        ends_at: body
            .ends_at
            .as_deref()
            .map(|text| parse_instant("ends_at", text))
            .transpose()?,
        kind: body.kind,
        reason: body.reason,
        notes: body.notes,
        source: body.source,
    };
    let saved = app::book(
        state.db(),
        &request.actor,
        request.request_id,
        input,
        OffsetDateTime::now_utc(),
    )
    .await?;
    tracing::info!(
        event = Event::AppointmentBooked.as_str(),
        appointment_id = %saved.appointment.row.id,
        warnings = saved.warnings.len(),
        "appointment booked"
    );
    Ok((
        StatusCode::CREATED,
        with_etag(saved.appointment.row.row_version, saved.into()),
    ))
}

/// Changes to an appointment. Fields left out stay as they are; an empty `room_id`, `reason`
/// or `notes` clears it. A new start without a new end keeps the length.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AppointmentChanges {
    /// Another doctor.
    pub practitioner_id: Option<String>,
    /// Another chair or room; empty for none.
    pub room_id: Option<String>,
    /// New start (RFC 3339).
    pub starts_at: Option<String>,
    /// New end (RFC 3339).
    pub ends_at: Option<String>,
    /// `new`, `follow_up`, `procedure`, `emergency` or `admin` (admin time).
    pub kind: Option<String>,
    /// Reason for the visit; empty to clear.
    pub reason: Option<String>,
    /// Front-desk note; empty to clear.
    pub notes: Option<String>,
}

/// Moves, reassigns or edits an appointment that isn't completed, cancelled or a no-show. Send
/// the `ETag` you read in `If-Match` to refuse the edit (`412`) if the appointment changed since.
#[utoipa::path(
    patch,
    path = "/api/v1/appointments/{id}",
    operation_id = "updateAppointment",
    tag = "appointments",
    params(
        ("id" = String, Path, description = "The appointment"),
        ("If-Match" = Option<String>, Header, description = "The `row_version` (the `ETag`) you last read, in quotes; the edit is refused with `412` if the record changed since")
    ),
    request_body = AppointmentChanges,
    security(("bearer" = [])),
    responses(
        (status = 200, body = SavedAppointment, headers(("ETag" = String, description = "The `row_version` in quotes; send it back in `If-Match` when editing"))),
        (status = 400, description = "Invalid input; the message names the field"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks appointments.write"),
        (status = 404, description = "No such appointment in this clinic"),
        (status = 409, description = "The appointment is finished, or the chair is taken"),
        (status = 422, description = "Moved to a doctor or time on leave (`practitioner_on_leave`)"),
        (status = 412, description = "`stale_version`: the record changed since the `If-Match` version; the current version is in `ETag`")
    )
)]
pub(crate) async fn change(
    State(state): State<AppState>,
    Require { request, .. }: Require<AppointmentsWrite>,
    ApiPath(id): ApiPath<Uuid>,
    IfMatch(expected): IfMatch,
    ApiJson(body): ApiJson<AppointmentChanges>,
) -> Result<WithEtag<SavedAppointment>, ApiFailure> {
    let room_id = match body.room_id.as_deref().map(str::trim) {
        None => None,
        Some("") => Some(None),
        Some(text) => Some(Some(RoomId::from_uuid(parse_id("room_id", text)?))),
    };
    let input = ChangeAppointment {
        practitioner_id: optional_id("practitioner_id", body.practitioner_id.as_deref())?
            .map(PractitionerId::from_uuid),
        room_id,
        starts_at: body
            .starts_at
            .as_deref()
            .map(|text| parse_instant("starts_at", text))
            .transpose()?,
        ends_at: body
            .ends_at
            .as_deref()
            .map(|text| parse_instant("ends_at", text))
            .transpose()?,
        kind: body.kind,
        reason: body.reason,
        notes: body.notes,
    };
    let saved = app::change(
        state.db(),
        &request.actor,
        request.request_id,
        AppointmentId::from_uuid(id),
        input,
        expected,
        OffsetDateTime::now_utc(),
    )
    .await?;
    tracing::info!(
        event = Event::AppointmentChanged.as_str(),
        appointment_id = %saved.appointment.row.id,
        warnings = saved.warnings.len(),
        "appointment changed"
    );
    Ok(with_etag(saved.appointment.row.row_version, saved.into()))
}

/// A status change.
#[derive(Debug, Deserialize, ToSchema)]
pub struct StatusChange {
    /// `confirmed`, `arrived`, `in_chair`, `completed`, `cancelled` or `no_show`.
    pub status: String,
    /// Why; required to cancel, up to 200 characters.
    pub reason: Option<String>,
    /// Confirming a request into a time another appointment holds is refused (`409
    /// slot_occupied`) unless this is `true`: a deliberate double booking.
    pub double_book: Option<bool>,
}

/// An appointment after a status change.
#[derive(Debug, Serialize, ToSchema)]
pub struct StatusChanged {
    /// The appointment.
    pub appointment: Appointment,
    /// Its queue token, once the patient has arrived.
    #[schema(value_type = Option<String>)]
    pub queue_token_id: Option<Uuid>,
    /// After a move: the patient's other active appointments overlapping the new time.
    /// Left out when there are none.
    #[schema(required = false)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub patient_overlaps: Vec<PatientOverlap>,
}

/// Moves an appointment along: booked → confirmed → arrived → in the chair → completed, or
/// cancelled (with a reason) or no-show before arrival. Arriving issues the branch's next queue
/// token for the clinic day. Asking for the status it already has changes nothing (no second
/// history entry or token) and returns the appointment, so a retry after a lost answer is safe.
#[utoipa::path(
    post,
    path = "/api/v1/appointments/{id}/status",
    operation_id = "setAppointmentStatus",
    tag = "appointments",
    params(("id" = String, Path, description = "The appointment")),
    request_body = StatusChange,
    security(("bearer" = [])),
    responses(
        (status = 200, body = StatusChanged, headers(("ETag" = String, description = "The `row_version` in quotes; send it back in `If-Match` when editing"))),
        (status = 400, description = "Unknown status, or a cancel without a reason"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks appointments.write"),
        (status = 404, description = "No such appointment in this clinic"),
        (status = 409, body = MoveRefused, description = "A move the table doesn't allow (`current` is the appointment as it is), or confirming a request into a time another appointment holds without `double_book` (`slot_occupied`)"),
        (status = 422, description = "Confirming a request for a doctor who is on leave then (`practitioner_on_leave`)")
    )
)]
pub(crate) async fn set_status(
    State(state): State<AppState>,
    Require { request, .. }: Require<AppointmentsWrite>,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(body): ApiJson<StatusChange>,
) -> Result<WithEtag<StatusChanged>, ApiFailure> {
    let outcome = app::set_status_with(
        state.db(),
        &request.actor,
        request.request_id,
        AppointmentId::from_uuid(id),
        &body.status,
        body.reason.as_deref(),
        body.double_book.unwrap_or(false),
        OffsetDateTime::now_utc(),
    )
    .await?;
    match outcome {
        Moved::Done(changed) => {
            tracing::info!(
                event = Event::AppointmentStatusChanged.as_str(),
                appointment_id = %changed.appointment.row.id,
                status = %changed.appointment.row.status,
                "appointment status changed"
            );
            Ok(with_etag(
                changed.appointment.row.row_version,
                changed.into(),
            ))
        }
        Moved::AlreadyDone(changed) => Ok(with_etag(
            changed.appointment.row.row_version,
            changed.into(),
        )),
        Moved::Refused { reason, current } => {
            Err(ApiFailure::refused(reason, &StatusChanged::from(current)))
        }
    }
}

impl From<app::StatusChanged> for StatusChanged {
    fn from(changed: app::StatusChanged) -> Self {
        Self {
            appointment: changed.appointment.into(),
            queue_token_id: changed.token_id,
            patient_overlaps: changed
                .patient_overlaps
                .into_iter()
                .map(PatientOverlap::from)
                .collect(),
        }
    }
}

/// Which day's no-shows to list.
#[derive(Debug, Deserialize)]
pub struct MissedQuery {
    /// The clinic day, `YYYY-MM-DD`; today when left out.
    pub date: Option<String>,
}

/// One appointment nobody came to. Ids and numbers only: look the patient up by `patient_id`.
#[derive(Debug, Serialize, ToSchema)]
pub struct MissedAppointment {
    /// The appointment.
    pub appointment_id: String,
    /// The patient.
    pub patient_id: String,
    /// The patient's clinic number, such as `SC-1042`.
    pub patient_number: String,
    /// The doctor.
    pub practitioner_id: String,
    /// When it was to start.
    pub starts_at: String,
    /// The `missed_visit` follow-up written for it; absent when the clinic switched automatic
    /// no-shows off and staff marked it by hand.
    pub recall_id: Option<String>,
}

/// A day's no-shows.
#[derive(Debug, Serialize, ToSchema)]
pub struct MissedList {
    /// The clinic day, `YYYY-MM-DD`.
    pub date: String,
    /// By start time.
    pub items: Vec<MissedAppointment>,
}

/// The appointments of one clinic day that ended as no-shows, with the follow-up written for
/// each, for the Missed card. Check in or reschedule with the usual appointment calls.
#[utoipa::path(
    get,
    path = "/api/v1/appointments/missed",
    operation_id = "listMissedAppointments",
    tag = "appointments",
    params(("date" = Option<String>, Query, description = "The clinic day, `YYYY-MM-DD`; today when left out")),
    security(("bearer" = [])),
    responses(
        (status = 200, body = MissedList),
        (status = 400, description = "Bad date"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks appointments.read")
    )
)]
pub(crate) async fn missed(
    State(state): State<AppState>,
    Require { request, .. }: Require<AppointmentsRead>,
    ApiQuery(query): ApiQuery<MissedQuery>,
) -> Result<Json<MissedList>, ApiFailure> {
    let (date, rows) = app::missed(
        state.db(),
        &request.actor,
        request.request_id,
        query
            .date
            .as_deref()
            .map(|text| parse_day("date", text))
            .transpose()?,
        OffsetDateTime::now_utc(),
    )
    .await?;
    Ok(Json(MissedList {
        date: date.to_string(),
        items: rows
            .into_iter()
            .map(|row| MissedAppointment {
                appointment_id: row.appointment_id.to_string(),
                patient_id: row.patient_id.to_string(),
                patient_number: row.patient_number,
                practitioner_id: row.practitioner_id.to_string(),
                starts_at: rfc3339(row.starts_at),
                recall_id: row.recall_id.map(|id| id.to_string()),
            })
            .collect(),
    }))
}

/// Where to move an appointment.
#[derive(Debug, Deserialize, ToSchema)]
pub struct MoveRequest {
    /// The new start, RFC 3339; the appointment keeps its length.
    pub starts_at: String,
    /// Another doctor; left out keeps the same one.
    pub practitioner_id: Option<String>,
}

/// Reschedules a requested, booked or confirmed appointment and confirms it in one step, after
/// checking the new time is free (leave and other appointments). A patient who booked online is
/// told the confirmed time.
#[utoipa::path(
    post,
    path = "/api/v1/appointments/{id}/move",
    operation_id = "moveAppointment",
    tag = "appointments",
    params(("id" = String, Path, description = "The appointment")),
    request_body = MoveRequest,
    security(("bearer" = [])),
    responses(
        (status = 200, body = StatusChanged, headers(("ETag" = String, description = "The `row_version` in quotes"))),
        (status = 400, description = "Bad time or doctor id"),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks appointments.write"),
        (status = 404, description = "No such appointment in this clinic"),
        (status = 409, description = "The appointment is past confirming (`conflict`), or the new time is held by another appointment (`slot_occupied`)"),
        (status = 422, description = "The doctor is on leave then (`practitioner_on_leave`)")
    )
)]
pub(crate) async fn move_appointment(
    State(state): State<AppState>,
    Require { request, .. }: Require<AppointmentsWrite>,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(body): ApiJson<MoveRequest>,
) -> Result<WithEtag<StatusChanged>, ApiFailure> {
    let target = app::MoveTo {
        starts_at: parse_instant("starts_at", &body.starts_at)?,
        practitioner_id: body
            .practitioner_id
            .as_deref()
            .map(|text| parse_id("practitioner_id", text).map(PractitionerId::from_uuid))
            .transpose()?,
    };
    let changed = app::move_to(
        state.db(),
        &request.actor,
        request.request_id,
        AppointmentId::from_uuid(id),
        target,
        OffsetDateTime::now_utc(),
    )
    .await?;
    tracing::info!(
        event = Event::AppointmentStatusChanged.as_str(),
        appointment_id = %changed.appointment.row.id,
        "appointment moved and confirmed"
    );
    Ok(with_etag(
        changed.appointment.row.row_version,
        changed.into(),
    ))
}
