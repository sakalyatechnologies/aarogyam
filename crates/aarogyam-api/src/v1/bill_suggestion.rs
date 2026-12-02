//! `GET /visits/{id}/bill-suggestion`: the bill a visit suggests, for the wrap-up and the desk.

use aarogyam_app::bill_suggestion::{self as app, SuggestedLine as LineView};
use aarogyam_domain::dental::Tooth;
use aarogyam_domain::ids::{EncounterId, ProcedureId};
use aarogyam_domain::permission::require::{BillingRead, ClinicalRead};
use axum::Json;
use axum::extract::State;
use sakalya_http::ApiPath;
use sakalya_types::Paise;
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::extract::RequireEither;
use crate::failure::ApiFailure;

/// A suggested bill line. Send `tooth` and `treatment_code` back on the bill's line
/// (`items` of `POST /invoices`, `PATCH /invoices/{id}`, or a visit's close or finish), so a
/// later visit's balance line takes off what this one charged.
#[derive(Debug, Serialize, ToSchema)]
pub struct SuggestedLine {
    /// `consultation`; `treatment` (work without stages); `stage` (one stage of a root canal or
    /// crown, in a visit that doesn't complete it); or `balance` (the visit completes the
    /// treatment: its list price less what the patient's other bills charged for that tooth and
    /// treatment, never below 0; stages up to the completing one are folded into it).
    pub kind: String,
    /// As printed, without the tooth.
    pub description: String,
    /// The FDI tooth, for work on one.
    pub tooth: Option<u8>,
    /// The procedure id (seeded, such as `rct_bmp`, or a clinic term's id), the procedure's code
    /// or name, or the finding it bills.
    pub treatment_code: Option<String>,
    /// How many: 1.
    pub quantity: u32,
    /// The price to charge, in paise; null when the price list has none (the clinician fills it
    /// in). A procedure recorded with a fee keeps that fee.
    pub unit_price_paise: Option<i64>,
    /// The price list's price, in paise, when it has one.
    pub list_price_paise: Option<i64>,
    /// The price list entry.
    #[schema(value_type = Option<String>)]
    pub price_item_id: Option<Uuid>,
    /// The procedure, for one recorded as done.
    #[schema(value_type = Option<String>)]
    pub procedure_id: Option<Uuid>,
    /// GST percentage: 0, 5, 12 or 18.
    pub gst_rate: u32,
    /// On a `balance` line: what the patient's other bills already charged for it, in paise.
    pub billed_before_paise: Option<i64>,
}

impl From<LineView> for SuggestedLine {
    fn from(line: LineView) -> Self {
        Self {
            kind: line.kind.as_str().to_owned(),
            description: line.description,
            tooth: line.tooth.map(Tooth::number),
            treatment_code: line.treatment_code,
            quantity: line.quantity,
            unit_price_paise: line.unit_price.map(Paise::get),
            list_price_paise: line.list_price.map(Paise::get),
            price_item_id: line.price_item_id,
            procedure_id: line.procedure_id.map(ProcedureId::uuid),
            gst_rate: line.gst_rate,
            billed_before_paise: line.billed_before.map(Paise::get),
        }
    }
}

/// A visit's suggested bill.
#[derive(Debug, Serialize, ToSchema)]
pub struct BillSuggestion {
    /// Consultation first, then the visit's work by tooth.
    pub lines: Vec<SuggestedLine>,
}

/// The bill a visit suggests: a Consultation line, then a line for each piece of work charted or
/// done in the visit, priced from the price list. A root canal or crown bills each visit's
/// stages; the visit that completes it (its completing stage, or the treatment marked done)
/// bills one `balance` line instead. Changes nothing.
#[utoipa::path(
    get,
    path = "/api/v1/visits/{id}/bill-suggestion",
    operation_id = "suggestVisitBill",
    tag = "billing",
    params(("id" = String, Path, description = "The visit")),
    security(("bearer" = [])),
    responses(
        (status = 200, body = BillSuggestion),
        (status = 401, description = "Not signed in"),
        (status = 403, description = "The role lacks clinical.read and billing.read"),
        (status = 404, description = "No such visit in this clinic")
    )
)]
pub(crate) async fn suggest(
    State(state): State<AppState>,
    RequireEither { request, .. }: RequireEither<ClinicalRead, BillingRead>,
    ApiPath(id): ApiPath<Uuid>,
) -> Result<Json<BillSuggestion>, ApiFailure> {
    let lines = app::for_visit(
        state.db(),
        &request.actor,
        request.request_id,
        EncounterId::from_uuid(id),
    )
    .await?;
    Ok(Json(BillSuggestion {
        lines: lines.into_iter().map(SuggestedLine::from).collect(),
    }))
}
