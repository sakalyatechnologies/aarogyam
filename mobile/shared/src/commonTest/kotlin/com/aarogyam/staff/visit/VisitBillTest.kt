package com.aarogyam.staff.visit

import com.aarogyam.staff.api.model.ChartEntry
import com.aarogyam.staff.api.model.DentalTerm
import com.aarogyam.staff.api.model.MemberRef
import com.aarogyam.staff.api.model.PriceItem
import com.aarogyam.staff.api.model.Procedure
import kotlin.test.Test
import kotlin.test.assertEquals

class VisitBillTest {
    private val list =
        listOf(
            price("p1", "Consultation", 50000, category = "consultation"),
            price("p2", "Composite filling", 150000),
            price("p3", "Root canal (per sitting)", 300000),
            price("p4", "Scaling", 80000),
            price("p5", "Old crown", 1, active = false),
        )

    @Test
    fun consultationThenChartedTreatmentsThenDoneProcedures() {
        val entries =
            listOf(
                entry(36, "filled", "Composite filling", surface = "O"),
                entry(36, "filled", "Composite filling", surface = "M"),
                entry(46, "root_canal", null, sitting = 2),
                entry(11, "caries", null),
                entry(21, "filled", "Composite filling", visit = "other"),
                entry(22, "crown", null),
            )
        val procedures =
            listOf(
                procedure("Scaling", null),
                procedure("Bleaching", 500000),
                procedure("Scaling", null, status = "planned"),
            )
        val lines = VisitBill.lines("v1", entries, procedures, list).map { it.copy(listPricePaise = null) }
        assertEquals(
            listOf(
                BillLine("Consultation", null, 50000, "p1", kind = BillKind.Consultation),
                BillLine("Crown", 22, treatmentCode = "crown"),
                BillLine("Composite filling", 36, 150000, "p2", treatmentCode = "Composite filling"),
                BillLine("Root canal (per sitting) (sitting 2)", 46, 300000, "p3", treatmentCode = "root_canal"),
                BillLine("Scaling", null, 80000, "p4", procedureId = "prScalingdone"),
                BillLine("Bleaching", null, 500000, procedureId = "prBleachingdone"),
            ),
            lines,
        )
        assertEquals(1080000, lines.sumOf { it.amountPaise })
    }

    @Test
    fun noPriceListStillGivesTheProceduresOwnFees() {
        val lines = VisitBill.lines("v1", emptyList(), listOf(procedure("Extraction", 70000)), emptyList())
        assertEquals(
            listOf(
                BillLine("Consultation", kind = BillKind.Consultation),
                BillLine("Extraction", null, 70000, procedureId = "prExtractiondone"),
            ),
            lines,
        )
        assertEquals(70000, lines.sumOf { it.amountPaise })
    }

    private fun price(
        id: String,
        name: String,
        paise: Long,
        category: String? = null,
        active: Boolean = true,
    ) = PriceItem(
        active = active,
        gstRate = 18,
        id = id,
        name = name,
        pricePaise = paise,
        taxable = false,
        category = category,
    )

    private fun entry(
        tooth: Int,
        finding: String,
        procedure: String?,
        visit: String = "v1",
        surface: String? = null,
        sitting: Int? = null,
    ) = ChartEntry(
        canals = emptyList(),
        effectiveAt = "2026-12-01T10:00:00Z",
        finding = finding,
        id = "e$tooth$finding$surface",
        inProgress = false,
        status = "current",
        tooth = tooth,
        procedure =
            procedure?.let {
                DentalTerm(
                    id = it,
                    kind = "procedure",
                    label = it,
                    own = false,
                    retired = false,
                )
            },
        sitting = sitting,
        surface = surface,
        visitId = visit,
    )

    private fun procedure(
        name: String,
        paise: Long?,
        status: String = "done",
    ) = Procedure(
        clinician = MemberRef(id = "m1", name = "Dr"),
        createdAt = "2026-12-01T10:00:00Z",
        id = "pr$name$status",
        name = name,
        status = status,
        surfaces = emptyList(),
        visitId = "v1",
        pricePaise = paise,
    )
}
