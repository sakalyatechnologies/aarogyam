package com.aarogyam.staff.android.ui.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.aarogyam.staff.android.R
import com.aarogyam.staff.visit.BillKind
import com.aarogyam.staff.visit.BillLine
import com.sakalya.mobile.design.Spacing
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.SkTypography
import com.sakalya.mobile.designcompose.color

/**
 * The visit's bill, line by line, under the fee: Consultation, then each tooth's treatment done or in progress this visit,
 * and the balance of one finished today. Shown only once there is more than the Consultation line.
 */
@Composable
internal fun WrapUpBill(lines: List<BillLine>) {
    if (lines.none { it.kind != BillKind.Consultation }) return
    val colors = SkTheme.colors
    Column(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(Spacing.XS.dp),
    ) {
        Text(stringResource(R.string.vv_dv10_wrap_bill), style = SkTypography.caption, color = colors.textMuted.color)
        lines.forEach { line ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.SM.dp)) {
                Text(
                    billLabel(line),
                    style = SkTypography.bodyText,
                    color = colors.text.color,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    line.pricePaise?.let { VisitMoney.rupees(it) }
                        ?: stringResource(R.string.vv_dv10_wrap_bill_noprice),
                    style = SkTypography.bodyStrong,
                    color = if (line.pricePaise == null) colors.textMuted.color else colors.text.color,
                )
            }
            line.billedBeforePaise?.takeIf { line.kind == BillKind.Balance && it > 0 }?.let { before ->
                Text(
                    stringResource(R.string.vv_dv10_wrap_bill_before, VisitMoney.rupees(before)),
                    style = SkTypography.caption,
                    color = colors.textMuted.color,
                )
            }
        }
    }
}

@Composable
private fun billLabel(line: BillLine): String {
    val name =
        if (line.kind == BillKind.Balance) {
            stringResource(R.string.vv_dv10_wrap_bill_balance, line.description)
        } else {
            line.description
        }
    return line.tooth?.let { stringResource(R.string.vv_dv10_wrap_bill_tooth, name, it) } ?: name
}
