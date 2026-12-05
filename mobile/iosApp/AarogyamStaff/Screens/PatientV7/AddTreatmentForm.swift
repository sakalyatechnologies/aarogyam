import AarogyamShared
import SakalyaUI
import SwiftUI

/// The Add treatment form: treatment chips, surfaces, a material dropdown (with "Add new"), the
/// Completed, Planned or Watch status, a note and Save. Why Save cannot be pressed shows beside it.
struct AddTreatmentForm: View {
    let holder: ChartStateHolder
    let chart: ChartStateLoaded
    let sheet: ToothSheetStateHolder
    let form: TreatmentFormState
    let tooth: ToothView
    let group: [Int32]
    let onBack: () -> Void
    @State private var newMaterial = ""
    @State private var addingMaterial = false
    @Environment(\.skTheme) private var theme

    /// Stage procedures (root canal and crown steps) show under their procedure, not in the main list.
    private var procedures: [TermView] {
        let stageIds = chart.stageIds
        return ChartModelKt.matchTerms(terms: chart.terms, kind: .procedure, text: "").filter { !stageIds.contains($0.id) }
    }
    private var stageChoice: StageChoice? { chart.stagesFor(chosen: form.treatment) }
    private var materials: [TermView] { ChartModelKt.matchTerms(terms: chart.terms, kind: .material, text: "") }
    private var quickMaterials: [TermView] { Array(TreatmentFormKt.materialsFor(procedureId: form.treatment?.id, allMaterials: materials).prefix(4)) }
    private var wholeTooth: Bool { form.treatment.flatMap { ProcedureFindings.shared.of(term: $0) }?.wholeTooth ?? false }

    var body: some View {
        let r = theme.roles
        VStack(alignment: .leading, spacing: 12) {
            Button(action: onBack) {
                HStack(spacing: 4) {
                    V7Icon(name: "back", size: 16, tint: r.primary.color)
                    Text(form.editing == nil ? pv("pv.form.title") : pv("pv.form.edit")).v7Text(14, .heavy).foregroundStyle(r.onSurface.color)
                }
                .frame(minHeight: 44)
            }
            .accessibilityLabel(pv("pv.form.back"))
            SkField(pv("pv.form.note"), text: Binding(get: { form.note }, set: { sheet.setNote(text: $0) }))
            V7Label(text: pv("pv.form.treatment"))
            let shown = stageChoice?.parent ?? form.treatment
            SkChoiceChips(procedures, selected: Set(shown.map { [$0] } ?? []), label: { $0.own ? pvf("pv.form.own", $0.label) : $0.label }) {
                sheet.chooseTreatment(term: $0 == shown ? nil : $0)
            }
            if let choice = stageChoice {
                V7Label(text: pv("pv.form.stage"))
                // The stage is recorded in the procedure's place; tapping it again goes back to the procedure.
                SkChoiceChips(choice.stages, selected: Set(form.treatment.flatMap { choice.stages.contains($0) ? [$0] : nil } ?? []), label: { $0.label }) {
                    sheet.chooseTreatment(term: $0 == form.treatment ? choice.parent : $0)
                }
            }
            V7Label(text: pv("pv.form.status"))
            SkChoiceChips(Self.statusOrder, selected: [form.status], label: { $0.title }) { sheet.setStatus(status: $0) }
            if !wholeTooth {
                V7Label(text: pv("pv.form.surfaces"))
                HStack(spacing: 8) {
                    ForEach(Surface.allCases, id: \.self) { surface in
                        SkChoiceChip(Self.letter(surface), selected: form.surfaces.contains(surface)) { sheet.toggleSurface(surface: surface) }
                            .accessibilityLabel(tooth.surfaceText(surface))
                    }
                }
            } else {
                V7Muted(pv("pv.form.whole"))
            }
            V7Label(text: pv("pv.form.material"))
            if !quickMaterials.isEmpty {
                SkChoiceChips(
                    quickMaterials,
                    selected: Set(form.material.flatMap { quickMaterials.contains($0) ? [$0] : nil } ?? []),
                    label: { $0.own ? pvf("pv.form.own", $0.label) : $0.label }
                ) {
                    sheet.chooseMaterial(term: $0 == form.material ? nil : $0)
                }
            }
            materialMenu
            if addingMaterial { addMaterial }
            if form.canElsewhere {
                ToothMoreDetails {
                    SkChoiceChip(pv("pv.tooth.elsewhere"), selected: form.elsewhere) { sheet.setElsewhere(on: !form.elsewhere) }
                    if form.elsewhere { V7Muted(pv("pv.tooth.elsewhere_hint")) }
                }
            }
            footer
        }
        .onChange(of: chart.addedTerm?.id) { _, id in
            guard id != nil, let term = chart.addedTerm else { return }
            if term.kind == .material { sheet.chooseMaterial(term: term) } else { sheet.chooseTreatment(term: term) }
            holder.consumeAddedTerm()
            addingMaterial = false
            newMaterial = ""
        }
    }

    /// A field-shaped menu: the chosen material, "None", the clinic's list, and "Add new".
    private var materialMenu: some View {
        let r = theme.roles
        return Menu {
            Button(pv("pv.form.none")) { sheet.chooseMaterial(term: nil) }
            ForEach(materials, id: \.id) { term in Button(term.own ? pvf("pv.form.own", term.label) : term.label) { sheet.chooseMaterial(term: term) } }
            Divider()
            Button(pv("pv.form.add_new")) { addingMaterial = true }
        } label: {
            HStack {
                Text(form.material?.label ?? pv("pv.form.choose")).v7Text(15)
                    .foregroundStyle((form.material == nil ? r.onSurfaceVariant : r.onSurface).color)
                Spacer()
                V7Icon(name: "chev", size: 16, tint: r.onSurfaceVariant.color).rotationEffect(.degrees(90))
            }
            .padding(.horizontal, 14).frame(minHeight: 46)
            .background(r.surface3.color, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .accessibilityLabel(pv("pv.form.material"))
    }

    private var addMaterial: some View {
        let r = theme.roles
        return VStack(alignment: .leading, spacing: 8) {
            SkField(pv("pv.form.new_material"), text: $newMaterial)
            if let error = chart.termError { Text(pvf("pv.form.term_failed", error.message)).v7Text(12.5).foregroundStyle(r.error.color) }
            HStack(spacing: 8) {
                SkPillButton(pv("pv.form.add"), variant: .tonal, loading: chart.addingTerm) { holder.addTerm(kind: .material, label: newMaterial) }
                    .disabled(newMaterial.trimmingCharacters(in: .whitespaces).isEmpty)
                SkPillButton(chartText("chart.cancel"), variant: .ghost) { addingMaterial = false; newMaterial = ""; holder.consumeAddedTerm() }
            }
        }
    }

    @ViewBuilder private var footer: some View {
        let r = theme.roles
        if case .blocked(let blocked) = onEnum(of: form.check) {
            HStack(alignment: .top, spacing: 8) {
                V7Icon(name: "spark", size: 16, tint: r.onTertiaryContainer.color)
                Text(blocked.reason.message).v7Text(12.5, .semibold).foregroundStyle(r.onTertiaryContainer.color)
            }
            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
            .background(r.tertiaryContainer.color, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .accessibilityElement(children: .combine)
        }
        if let error = form.error { Text(error.message).v7Text(12.5, .semibold).foregroundStyle(r.error.color) }
        let ok: Bool = if case .ok = onEnum(of: form.check) { true } else { false }
        SkPillButton(pv("pv.form.save"), wide: true, loading: form.saving) {
            let teeth = group.count > 1 ? group : [Int32(tooth.number)]
            sheet.saveAll(teeth: teeth.map { KotlinInt(value: $0) })
        }
            .disabled(!ok || chart.saving)
    }

    static let statusOrder: [TreatmentStatus] = [.planned, .inProgress, .completed]

    /// The mockup's one-letter surface chips.
    static func letter(_ surface: Surface) -> String {
        switch surface {
        case .m: "M"
        case .o: "O"
        case .d: "D"
        case .b: "B"
        case .l: "L"
        }
    }
}
