package com.aarogyam.staff.android.ui.desk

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
import com.aarogyam.staff.android.ui.visit.VisitMoney
import com.aarogyam.staff.desk.DueLine
import com.sakalya.mobile.design.Spacing
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.SkTypography
import com.sakalya.mobile.designcompose.color

/** What the bill being paid is for: each line with its tooth and quantity × price, then the line's amount. */
@Composable
internal fun DueLines(lines: List<DueLine>) {
    if (lines.isEmpty()) return
    val colors = SkTheme.colors
    Column(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(Spacing.XS.dp),
    ) {
        lines.forEach { line ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.SM.dp)) {
                Column(Modifier.weight(1f)) {
                    Text(line.description, style = SkTypography.bodyText, color = colors.text.color)
                    val sub =
                        listOfNotNull(
                            line.tooth?.let { stringResource(R.string.vv_bill_tooth, it) },
                            stringResource(
                                R.string.dk_pay_line_qty,
                                line.quantity,
                                VisitMoney.rupees(line.unitPricePaise),
                            ),
                        ).joinToString(" · ")
                    Text(sub, style = SkTypography.caption, color = colors.textMuted.color)
                }
                Text(VisitMoney.rupees(line.totalPaise), style = SkTypography.bodyStrong, color = colors.text.color)
            }
        }
    }
}
