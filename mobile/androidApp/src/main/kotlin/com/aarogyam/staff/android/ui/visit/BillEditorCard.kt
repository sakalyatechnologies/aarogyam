package com.aarogyam.staff.android.ui.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.aarogyam.staff.android.R
import com.aarogyam.staff.visit.BillDraft
import com.aarogyam.staff.visit.BillEditor
import com.aarogyam.staff.visit.BillKind
import com.aarogyam.staff.visit.BillLine
import com.aarogyam.staff.visit.BillProblem
import com.aarogyam.staff.visit.amountPaise
import com.sakalya.mobile.design.Spacing
import com.sakalya.mobile.designcompose.SkButton
import com.sakalya.mobile.designcompose.SkButtonVariant
import com.sakalya.mobile.designcompose.SkTextField
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.SkTypography
import com.sakalya.mobile.designcompose.color

/**
 * The visit's bill as the portal's bill editor shows it: each line with its tooth, quantity, price and amount, lines
 * added from the price list or typed, then Subtotal, Discount and Total. The total is what the visit bills.
 */
@Composable
internal fun BillEditorCard(
    draft: BillDraft,
    editor: BillEditor,
) {
    val colors = SkTheme.colors
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.M.dp)) {
        Text(stringResource(R.string.vv_bill_title), style = SkTypography.bodyStrong, color = colors.text.color)
        draft.lines.forEachIndexed { index, line -> BillLineRow(line, index, editor) }
        AddLine(draft.choices, editor)
        SumRow(stringResource(R.string.vv_bill_subtotal), VisitMoney.rupees(draft.subtotalPaise), strong = false)
        SkTextField(
            VisitMoney.feeText(draft.discountPaise),
            { editor.setDiscount(VisitMoney.paise(it)) },
            stringResource(R.string.vv_bill_discount),
            placeholder = "0",
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        )
        SumRow(stringResource(R.string.vv_bill_total), VisitMoney.rupees(draft.totalPaise), strong = true)
        val hint =
            when (draft.problem) {
                BillProblem.NoPrice -> R.string.vv_bill_noprice
                BillProblem.DiscountTooBig -> R.string.vv_bill_discount_big
                else -> null
            }
        hint?.let {
            val color = if (draft.blocksFinish) colors.dangerText.color else colors.textMuted.color
            Text(stringResource(it), style = SkTypography.bodyStrong, color = color)
        }
    }
}

@Composable
private fun BillLineRow(
    line: BillLine,
    index: Int,
    editor: BillEditor,
) {
    val colors = SkTheme.colors
    val name =
        if (line.kind == BillKind.Balance && !line.description.contains("balance", ignoreCase = true)) {
            stringResource(R.string.vv_bill_balance, line.description)
        } else {
            line.description
        }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.XS.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(name, style = SkTypography.bodyText, color = colors.text.color, modifier = Modifier.weight(1f))
            Text(VisitMoney.rupees(line.amountPaise), style = SkTypography.bodyStrong, color = colors.text.color)
            val remove = stringResource(R.string.vv_bill_remove, name)
            IconButton({ editor.remove(index) }, Modifier.size(40.dp).semantics { contentDescription = remove }) {
                Text("✕", color = colors.textMuted.color)
            }
        }
        subText(line)?.let { Text(it, style = SkTypography.caption, color = colors.textMuted.color) }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.SM.dp),
        ) {
            val fewer = stringResource(R.string.vv_bill_fewer, name)
            val more = stringResource(R.string.vv_bill_more, name)
            IconButton(
                { editor.setQuantity(index, line.quantity - 1) },
                Modifier.size(44.dp).semantics { contentDescription = fewer },
                enabled = line.quantity > 1,
            ) { Text("−", style = SkTypography.headline) }
            Text(
                stringResource(R.string.vv_bill_qty, line.quantity),
                style = SkTypography.bodyStrong,
                color = colors.text.color,
            )
            IconButton(
                { editor.setQuantity(index, line.quantity + 1) },
                Modifier.size(44.dp).semantics {
                    contentDescription =
                        more
                },
            ) {
                Text("+", style = SkTypography.headline)
            }
            SkTextField(
                VisitMoney.feeText(line.pricePaise),
                { editor.setPrice(index, VisitMoney.paise(it)) },
                stringResource(R.string.vv_bill_price),
                modifier = Modifier.width(140.dp),
                placeholder = "0",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
        }
    }
}

@Composable
private fun subText(line: BillLine): String? {
    val parts = mutableListOf<String>()
    line.tooth?.let { parts += stringResource(R.string.vv_bill_tooth, it) }
    val list = line.listPricePaise
    if (list != null) {
        parts +=
            if (list == line.pricePaise) {
                stringResource(R.string.vv_bill_from_list)
            } else {
                stringResource(R.string.vv_bill_list_price, VisitMoney.rupees(list))
            }
    }
    line.billedBeforePaise?.takeIf { line.kind == BillKind.Balance && it > 0 }?.let {
        parts += stringResource(R.string.vv_bill_before, VisitMoney.rupees(it))
    }
    return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
}

@Composable
private fun AddLine(
    choices: List<BillLine>,
    editor: BillEditor,
) {
    var menu by remember { mutableStateOf(false) }
    var typing by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    var price by remember { mutableStateOf("") }
    if (typing) {
        SkTextField(text, { text = it }, stringResource(R.string.vv_bill_what))
        SkTextField(
            price,
            { price = it },
            stringResource(R.string.vv_bill_price),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        )
        SkButton(stringResource(R.string.vv_bill_add_typed), onClick = {
            editor.addTyped(text, VisitMoney.paise(price))
            text = ""
            price = ""
            typing = false
        }, enabled = text.isNotBlank(), variant = SkButtonVariant.Secondary, modifier = Modifier.fillMaxWidth())
        return
    }
    Box {
        SkButton(stringResource(R.string.vv_bill_add), onClick = {
            menu = true
        }, variant = SkButtonVariant.Secondary, modifier = Modifier.fillMaxWidth())
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            choices.forEach { choice ->
                DropdownMenuItem(
                    text = { Text("${choice.description} · ${VisitMoney.rupees(choice.pricePaise ?: 0)}") },
                    onClick = {
                        menu = false
                        editor.add(choice)
                    },
                )
            }
            DropdownMenuItem(text = { Text(stringResource(R.string.vv_bill_type_own)) }, onClick = {
                menu = false
                typing = true
            })
        }
    }
}

@Composable
private fun SumRow(
    label: String,
    amount: String,
    strong: Boolean,
) {
    val colors = SkTheme.colors
    val style = if (strong) SkTypography.headline else SkTypography.bodyText
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = style, color = colors.text.color)
        Text(amount, style = style, color = colors.text.color)
    }
}
