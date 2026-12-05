import AarogyamShared
import SakalyaUI
import SwiftUI

/// The visit's bill as the portal's bill editor shows it: each line with its tooth, quantity, price and amount, lines
/// added from the price list or typed, then Subtotal, Discount and Total. The total is what the visit bills.
struct BillEditorView: View {
    let draft: BillDraft
    let editor: BillEditor
    @State private var typing = false
    @State private var typedText = ""
    @State private var typedPrice = ""
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        VStack(alignment: .leading, spacing: SkSpacing.m) {
            Text(dv10("dv10.bill.title")).v7Text(16, .heavy).foregroundStyle(r.onSurface.color).accessibilityAddTraits(.isHeader)
            ForEach(Array(draft.lines.enumerated()), id: \.offset) { index, line in
                lineRow(line, index: Int32(index))
                Divider()
            }
            addLine
            sumRow(dv10("dv10.bill.subtotal"), draft.subtotalPaise, strong: false)
            HStack {
                Text(dv10("dv10.bill.discount")).v7Text(15)
                Spacer()
                TextField("0", text: Binding(
                    get: { DoctorV10Format.feeText(paise: draft.discountPaise) },
                    set: { editor.setDiscount(paise: DoctorV10Format.feePaise(text: $0).map { KotlinLong(value: $0) }) }
                ))
                .keyboardType(.numberPad).multilineTextAlignment(.trailing).frame(width: 110).padding(SkSpacing.s)
                .background(r.surface2.color, in: RoundedRectangle(cornerRadius: 10))
                .accessibilityLabel(dv10("dv10.bill.discount"))
            }
            sumRow(dv10("dv10.bill.total"), draft.totalPaise, strong: true)
            if let hint {
                Text(hint).v7Text(14, .bold).foregroundStyle(draft.blocksFinish ? r.error.color : r.onSurfaceVariant.color)
            }
        }
    }

    private var hint: String? {
        switch draft.problem {
        case .noPrice: return dv10("dv10.bill.noprice")
        case .discountTooBig: return dv10("dv10.bill.discount_big")
        default: return nil
        }
    }

    private func name(_ line: BillLine) -> String {
        if line.kind == .balance && !line.description_.localizedCaseInsensitiveContains("balance") {
            return dv10("dv10.bill.balance \(line.description_)")
        }
        return line.description_
    }

    private func subText(_ line: BillLine) -> String? {
        var parts: [String] = []
        if let tooth = line.tooth?.int64Value { parts.append(dv10("dv10.bill.tooth \(tooth)")) }
        if let list = line.listPricePaise?.int64Value {
            parts.append(list == line.pricePaise?.int64Value ? dv10("dv10.bill.from_list") : dv10("dv10.bill.list_price \(V9Close.rupees(paise: list))"))
        }
        if line.kind == .balance, let before = line.billedBeforePaise?.int64Value, before > 0 {
            parts.append(dv10("dv10.bill.before \(V9Close.rupees(paise: before))"))
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private func lineRow(_ line: BillLine, index: Int32) -> some View {
        let r = theme.roles
        let title = name(line)
        return VStack(alignment: .leading, spacing: SkSpacing.xs) {
            HStack(alignment: .firstTextBaseline) {
                Text(title).v7Text(15, .semibold).foregroundStyle(r.onSurface.color)
                Spacer(minLength: SkSpacing.s)
                Text(V9Close.rupees(paise: line.pricePaise.map { $0.int64Value * Int64(line.quantity) } ?? 0)).v7Text(15, .bold)
                Button { editor.remove(index: index) } label: { Image(systemName: "xmark").frame(width: 44, height: 44) }
                    .foregroundStyle(r.onSurfaceVariant.color).accessibilityLabel(dv10("dv10.bill.remove \(title)"))
            }
            if let sub = subText(line) { Text(sub).v7Text(13).foregroundStyle(r.onSurfaceVariant.color) }
            HStack(spacing: SkSpacing.m) {
                Stepper(dv10("dv10.bill.qty \(Int64(line.quantity))"),
                        onIncrement: { editor.setQuantity(index: index, quantity: line.quantity + 1) },
                        onDecrement: { editor.setQuantity(index: index, quantity: line.quantity - 1) })
                    .v7Text(14, .semibold).fixedSize()
                Spacer()
                TextField("0", text: Binding(
                    get: { DoctorV10Format.feeText(paise: line.pricePaise?.int64Value) },
                    set: { editor.setPrice(index: index, paise: DoctorV10Format.feePaise(text: $0).map { KotlinLong(value: $0) }) }
                ))
                .keyboardType(.numberPad).multilineTextAlignment(.trailing).frame(width: 110).padding(SkSpacing.s)
                .background(r.surface2.color, in: RoundedRectangle(cornerRadius: 10))
                .accessibilityLabel(dv10("dv10.bill.price_of \(title)"))
            }
        }
    }

    @ViewBuilder private var addLine: some View {
        let r = theme.roles
        if typing {
            TextField(dv10("dv10.bill.what"), text: $typedText).padding(SkSpacing.m)
                .background(r.surface2.color, in: RoundedRectangle(cornerRadius: 12))
            TextField(dv10("dv10.bill.price"), text: $typedPrice).keyboardType(.numberPad).padding(SkSpacing.m)
                .background(r.surface2.color, in: RoundedRectangle(cornerRadius: 12))
            SkPillButton(dv10("dv10.bill.add_typed"), variant: .tonal, wide: true) {
                editor.addTyped(description: typedText, paise: DoctorV10Format.feePaise(text: typedPrice).map { KotlinLong(value: $0) })
                typedText = ""; typedPrice = ""; typing = false
            }
            .disabled(typedText.trimmingCharacters(in: .whitespaces).isEmpty)
        } else {
            Menu {
                ForEach(Array(draft.choices.enumerated()), id: \.offset) { _, choice in
                    Button("\(choice.description_) · \(V9Close.rupees(paise: choice.pricePaise?.int64Value ?? 0))") { editor.add(line: choice) }
                }
                Button(dv10("dv10.bill.type_own")) { typing = true }
            } label: {
                Label(dv10("dv10.bill.add"), systemImage: "plus").v7Text(15, .bold).frame(maxWidth: .infinity, minHeight: 44)
                    .background(r.surface2.color, in: Capsule())
            }
        }
    }

    private func sumRow(_ label: String, _ paise: Int64, strong: Bool) -> some View {
        HStack {
            Text(label).v7Text(strong ? 18 : 15, strong ? .heavy : .regular)
            Spacer()
            Text(V9Close.rupees(paise: paise)).v7Text(strong ? 18 : 15, strong ? .heavy : .semibold)
        }
        .accessibilityElement(children: .combine)
    }
}
