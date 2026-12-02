import AarogyamShared
import SakalyaUI
import SwiftUI

/// What the bill being paid is for: each line with its tooth and quantity × price, then the line's amount.
struct DueLinesView: View {
    let lines: [DueLine]
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: SkSpacing.xs) {
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    HStack(alignment: .firstTextBaseline) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(line.description_).v7Text(15, .semibold).foregroundStyle(r.onSurface.color)
                            Text(Self.sub(line)).v7Text(13).foregroundStyle(r.onSurfaceVariant.color)
                        }
                        Spacer(minLength: SkSpacing.s)
                        Text(ClinicFormat.rupees(paise: line.totalPaise)).v7Text(15, .bold).foregroundStyle(r.onSurface.color)
                    }
                }
            }
            .accessibilityElement(children: .combine)
        }
    }

    static func sub(_ line: DueLine) -> String {
        let qty = dv10("dv10.bill.qty_price \(Int64(line.quantity)) \(ClinicFormat.rupees(paise: line.unitPricePaise))")
        guard let tooth = line.tooth?.int64Value else { return qty }
        return "\(dv10("dv10.bill.tooth \(tooth)")) · \(qty)"
    }
}
