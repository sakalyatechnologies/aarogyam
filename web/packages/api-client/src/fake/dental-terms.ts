/** The fake API's dental vocabulary: the seeded terms (a copy of specialties/dental/vocabulary.json) and each clinic's additions. */

import type * as C from "../contract.js";

export interface FakeDentalTerm {
  id: string;
  clinic_id: string;
  kind: C.DentalTermKind;
  label: string;
  added_at: string;
  /** Set when retired: no longer offered for new entries. */
  retired_at?: string;
}

const seed = (kind: C.DentalTermKind, terms: readonly (readonly [string, string])[]): C.DentalTerm[] =>
  terms.map(([id, label]) => ({ id, kind, label, own: false, retired: false }));

export const SEEDED_TERMS: readonly C.DentalTerm[] = [
  ...seed("procedure", [
    ["filling", "Filling"],
    ["inlay", "Inlay"],
    ["onlay", "Onlay"],
    ["veneer", "Veneer"],
    ["crown", "Crown"],
    ["bridge_abutment", "Bridge abutment"],
    ["bridge_pontic", "Bridge pontic"],
    ["root_canal", "Root canal treatment"],
    ["post_core", "Post and core"],
    ["core_build_up", "Core build-up"],
    ["pulpotomy", "Pulpotomy"],
    ["implant", "Implant"],
    ["extraction", "Extraction"],
    ["sealant", "Pit and fissure sealant"],
    ["scaling", "Scaling"],
    ["bridge", "Bridge"],
    ["orthodontic_fixed", "Braces (fixed)"],
    ["aligners", "Aligners"],
    ["rct_access_opening", "RCT: Access opening"],
    ["rct_working_length", "RCT: Working length"],
    ["rct_bmp", "RCT: BMP (cleaning and shaping)"],
    ["rct_dressing", "RCT: Intracanal dressing"],
    ["rct_obturation", "RCT: Obturation"],
    ["post_obturation_restoration", "POR (post-obturation restoration)"],
    ["post_and_core", "Post and core"],
    ["crown_preparation", "Crown preparation"],
    ["crown_impression", "Crown impression"],
    ["crown_trial", "Crown trial"],
    ["crown_cementation", "Crown cementation"],
  ]),
  ...seed("material", [
    ["zirconia", "Zirconia"],
    ["pfm", "PFM (porcelain fused to metal)"],
    ["cast_metal", "Metal (cast)"],
    ["composite", "Composite"],
    ["amalgam", "Amalgam"],
    ["glass_ionomer", "Glass ionomer"],
    ["emax", "e.max (lithium disilicate)"],
    ["gold", "Gold"],
    ["ceramic", "Ceramic"],
    ["temporary", "Temporary"],
    ["flowable_composite", "Flowable composite"],
    ["inlay_onlay", "Inlay / onlay"],
    ["layered_zirconia", "Layered zirconia"],
    ["gutta_percha", "Gutta percha"],
    ["calcium_hydroxide", "Calcium hydroxide"],
    ["bioceramic_sealer", "Bioceramic sealer"],
    ["mta", "MTA"],
    ["ah_plus_sealer", "AH Plus sealer"],
    ["titanium_4_2x10", "Titanium 4.2×10"],
    ["titanium_3_5x11_5", "Titanium 3.5×11.5"],
    ["zirconia_abutment", "Zirconia abutment"],
    ["ultrasonic", "Ultrasonic"],
    ["resin_sealant", "Resin sealant"],
    ["gic_sealant", "GIC sealant"],
    ["composite_veneer", "Composite veneer"],
  ]),
];

/** The clinic's list: seeded first, then its own by label. */
export function clinicTerms(own: readonly FakeDentalTerm[] | undefined, clinicId: string): C.DentalTerm[] {
  const mine = (own ?? [])
    .filter((t) => t.clinic_id === clinicId)
    .map((t): C.DentalTerm => ({ id: t.id, kind: t.kind, label: t.label, own: true, retired: t.retired_at !== undefined }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.label.toLowerCase().localeCompare(b.label.toLowerCase()));
  return [...SEEDED_TERMS, ...mine];
}
