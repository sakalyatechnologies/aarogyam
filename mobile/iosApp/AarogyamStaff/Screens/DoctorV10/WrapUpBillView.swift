import AarogyamShared
import SakalyaUI
import SwiftUI

/// The visit's bill, line by line, under the fee: Consultation, then each tooth's treatment done or in progress this
/// visit, and the balance of one finished today. Shown only once there is more than the Consultation line.
struct WrapUpBillView: View {
    let lines: [BillLine]
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        if lines.contains(where: { $0.kind != .consultation }) {
            VStack(alignment: .leading, spacing: SkSpacing.xs) {
                Text(dv10("dv10.wrap.bill")).v7Text(14, .heavy).foregroundStyle(r.onSurfaceVariant.color)
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    HStack(alignment: .firstTextBaseline, spacing: SkSpacing.s) {
                        Text(WrapUpBillView.label(line)).v7Text(15, .semibold).foregroundStyle(r.onSurface.color)
                        Spacer(minLength: SkSpacing.s)
                        Text(line.pricePaise.map { V9Close.rupees(paise: $0.int64Value) } ?? dv10("dv10.wrap.bill.noprice"))
                            .v7Text(15, .bold)
                            .foregroundStyle(line.pricePaise == nil ? r.onSurfaceVariant.color : r.onSurface.color)
                    }
                    if line.kind == .balance, let before = line.billedBeforePaise?.int64Value, before > 0 {
                        Text(dv10("dv10.wrap.bill.before \(V9Close.rupees(paise: before))"))
                            .v7Text(13, .regular).foregroundStyle(r.onSurfaceVariant.color)
                    }
                }
            }
            .accessibilityElement(children: .combine)
        }
    }

    static func label(_ line: BillLine) -> String {
        let name = line.kind == .balance ? dv10("dv10.wrap.bill.balance \(line.description_)") : line.description_
        guard let tooth = line.tooth?.int64Value else { return name }
        return dv10("dv10.wrap.bill.tooth \(name) \(tooth)")
    }
}
