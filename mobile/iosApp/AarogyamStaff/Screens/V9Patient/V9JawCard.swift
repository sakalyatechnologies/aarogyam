import AarogyamShared
import SakalyaUI
import SwiftUI

/// The 32-tooth chart card (Overview and the open visit): adult or child, one view of the findings with
/// the doctor's saved Watch or Needs treatment marked on each tooth.
struct V9JawCard: View {
    let holder: ChartStateHolder?
    let state: ChartState?
    let pick: (Int32) -> Void
    let pickAndDictate: (Int32) -> Void
    /// Opens the tooth sheet for the "Select several" group; nil hides the switch.
    var onApplyGroup: (() -> Void)?

    var body: some View {
        V7Card {
            VStack(alignment: .leading, spacing: 10) {
                if let state, case .loaded(let loadedChart) = onEnum(of: state) {
                    SkSegmented(Dentition.allCases.map(\.label), selectedIndex: Dentition.allCases.firstIndex(of: loadedChart.dentition) ?? 0) {
                        holder?.showDentition(dentition: Dentition.allCases[$0])
                    }
                    .accessibilityLabel(chartText("chart.title"))
                    if onApplyGroup != nil && loadedChart.canRecord {
                        let several = chartText("chart.several")
                        SkChoiceChips([several], selected: loadedChart.several ? [several] : [], label: { $0 }) { _ in
                            holder?.setSeveral(on: !loadedChart.several)
                        }
                    }
                    let teeth = Dictionary(uniqueKeysWithValues: (loadedChart.upper + loadedChart.lower).map { ($0.number, $0) })
                    if UIAccessibility.isVoiceOverRunning {
                        JawList(upper: loadedChart.upper, lower: loadedChart.lower, picked: [], onSelect: { pick($0) }, onLongSelect: { pickAndDictate($0) })
                    } else {
                        JawChart(dentition: loadedChart.dentition, teeth: teeth, picked: loadedChart.several ? Set(loadedChart.group.map(\.int32Value)) : [], onSelect: pick, onLongSelect: pickAndDictate,
                                 tone: { tooth in
                                     let finding = JawTone.of(tooth.headline)
                                     guard finding == .plain, let concern = loadedChart.savedConcern(tooth: tooth) else { return finding }
                                     return concern.tone
                                 },
                                 label: { tooth in loadedChart.savedConcern(tooth: tooth).map { "\(tooth.headline.label), \($0.label)" } ?? tooth.headline.label },
                                 glyph: { loadedChart.savedConcern(tooth: $0)?.glyph },
                                 noted: Set(loadedChart.notedTeeth.map(\.int32Value)))
                    }
                    if loadedChart.several && !loadedChart.group.isEmpty, let onApplyGroup {
                        SkPillButton(pvf("pv.apply_to_teeth", loadedChart.group.count), wide: true, action: onApplyGroup)
                    }
                    JawLegend(extra: [HealthMark.watch, .needsTreatment].map { ($0.tone, [$0.glyph, $0.label].compactMap { $0 }.joined(separator: " ")) })
                } else if let state, case .failed(let failed) = onEnum(of: state) {
                    V9SectionState(title: chartText("chart.title"), kind: .failed(failed.error), retry: { holder?.refresh() })
                } else if let state, case .notAllowed = onEnum(of: state) {
                    V9SectionState(title: chartText("chart.title"), kind: .notAllowed)
                } else {
                    V9SectionState(title: chartText("chart.title"), kind: .loading)
                }
            }
        }
    }
}
