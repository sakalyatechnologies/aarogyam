import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";

import { apiErrorOf, unwrap, type OwnDentalTerm, type PriceItem } from "@aarogyam/api-client";
import { ApiErrorNotice, formatRupees } from "@aarogyam/app-kit";
import {
  Button,
  DataTable,
  Dialog,
  Field,
  Pill,
  Pills,
  Select,
  Switch,
  TextInput,
  useToast,
  type DataTableColumn,
  type SelectOption,
} from "@sakalya/ui";

import vocabulary from "../../../../../../specialties/dental/vocabulary.json" with { type: "json" };
import { useClinic } from "../../clinic.js";
import { SkeletonRows } from "../../components/skeleton-rows.js";
import { REFERENCE } from "../../lib/cache-policy.js";
import { useAddPriceItem, useChangePriceItem, usePriceItems } from "../billing/queries.js";

const GST_RATES = [
  { value: "0", label: "0% (exempt)" },
  { value: "5", label: "5%" },
  { value: "12", label: "12%" },
  { value: "18", label: "18%" },
];

const CATEGORIES = [
  { value: "consultation", label: "Consultation" },
  { value: "preventive", label: "Preventive" },
  { value: "restorative", label: "Restorative" },
  { value: "endodontics", label: "Endodontics" },
  { value: "oral_surgery", label: "Oral surgery" },
  { value: "orthodontics", label: "Orthodontics" },
  { value: "medicines", label: "Medicines" },
  { value: "other", label: "Other" },
];

const SEEDED_PROCEDURES: readonly { id: string; label: string }[] = vocabulary.procedures;
const SEEDED_LABELS = new Map<string, string>(SEEDED_PROCEDURES.map((p) => [p.id, p.label]));

interface Values {
  name: string;
  code: string;
  category: string;
  treatmentCode: string;
  rupees: string;
  taxable: boolean;
  gstRate: string;
  sacHsn: string;
  active: boolean;
}

const EMPTY: Values = {
  name: "",
  code: "",
  category: "",
  treatmentCode: "",
  rupees: "",
  taxable: false,
  gstRate: "0",
  sacHsn: "9993",
  active: true,
};

function toValues(item: PriceItem): Values {
  return {
    name: item.name,
    code: item.code ?? "",
    category: item.category ?? "",
    treatmentCode: item.treatment_code ?? "",
    rupees: (item.price_paise / 100).toString(),
    taxable: item.taxable,
    gstRate: String(item.gst_rate),
    sacHsn: item.sac_hsn ?? "",
    active: item.active,
  };
}

function useOwnProcedures(enabled: boolean) {
  const { api, access } = useClinic();
  return useQuery({
    queryKey: ["dental-terms", access.org_id],
    queryFn: ({ signal }) => unwrap(api.listOwnDentalTerms({ signal })),
    enabled,
    ...REFERENCE,
  });
}

function treatmentLabelOf(code: string | null | undefined, ownProcedures: readonly OwnDentalTerm[]): string {
  if (code == null || code === "") return "—";
  const seeded = SEEDED_LABELS.get(code);
  if (seeded !== undefined) return seeded;
  const own = ownProcedures.find((t) => t.id === code);
  return own === undefined ? code : own.label;
}

type MappingFilter = "all" | "mapped" | "unmapped";

/** Settings -> Price list: the clinic's billable items, their GST treatment, for billing. Needs `settings.manage`. */
export function PriceListPanel() {
  const { can } = useClinic();
  const canManage = can("settings.manage");
  const canReadTerms = canManage || can("clinical.read");
  const items = usePriceItems();
  const ownTerms = useOwnProcedures(canReadTerms);
  const [dialog, setDialog] = useState<{ item?: PriceItem } | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [mappingFilter, setMappingFilter] = useState<MappingFilter>("all");

  const ownProcedures = useMemo(
    () => (ownTerms.data?.items ?? []).filter((t) => t.kind === "procedure"),
    [ownTerms.data?.items],
  );

  const allRows = items.data?.items ?? [];
  const mappedCount = useMemo(
    () => allRows.filter((p) => p.treatment_code != null && p.treatment_code !== "").length,
    [allRows],
  );
  const unmappedCount = allRows.length - mappedCount;

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((p) => {
      if (categoryFilter !== "" && (p.category ?? "") !== categoryFilter) return false;
      const hasMapping = p.treatment_code != null && p.treatment_code !== "";
      if (mappingFilter === "mapped" && !hasMapping) return false;
      if (mappingFilter === "unmapped" && hasMapping) return false;
      if (q === "") return true;
      const billsAs = treatmentLabelOf(p.treatment_code, ownProcedures).toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        (p.code ?? "").toLowerCase().includes(q) ||
        billsAs.includes(q)
      );
    });
  }, [allRows, categoryFilter, mappingFilter, ownProcedures, query]);

  if (items.isPending) {
    return <SkeletonRows count={6} label="Loading the price list" />;
  }
  if (items.isError) {
    return <ApiErrorNotice title="Couldn't load the price list" error={items.error} onRetry={() => void items.refetch()} />;
  }

  const columns: readonly DataTableColumn<PriceItem>[] = [
    {
      id: "name",
      header: "Name",
      cell: (p) =>
        canManage ? (
          <button
            type="button"
            onClick={() => {
              setDialog({ item: p });
            }}
            className="font-semibold text-text hover:underline"
          >
            {p.name}
          </button>
        ) : (
          <span className="font-semibold text-text">{p.name}</span>
        ),
      sortValue: (p) => p.name,
    },
    { id: "code", header: "Code", cell: (p) => <span className="font-mono text-xs">{p.code ?? "—"}</span> },
    { id: "bills_as", header: "Bills as", cell: (p) => treatmentLabelOf(p.treatment_code, ownProcedures) },
    { id: "category", header: "Category", cell: (p) => CATEGORIES.find((c) => c.value === p.category)?.label ?? (p.category ?? "—") },
    { id: "price", header: "Price", align: "end", cell: (p) => formatRupees(p.price_paise), sortValue: (p) => p.price_paise },
    { id: "gst", header: "GST", align: "end", cell: (p) => (p.taxable ? `${String(p.gst_rate)}%` : "Exempt") },
    { id: "status", header: "Status", cell: (p) => <Pill tone={p.active ? "success" : "neutral"}>{p.active ? "Active" : "Inactive"}</Pill> },
  ];

  const isFiltered = query.trim() !== "" || categoryFilter !== "" || mappingFilter !== "all";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[220px]">
            <TextInput
              type="search"
              aria-label="Search price list"
              placeholder="Search name, code or treatment…"
              value={query}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
              }}
            />
          </div>
          <div className="min-w-[160px]">
            <Select
              aria-label="Filter by category"
              options={[{ value: "", label: "All categories" }, ...CATEGORIES]}
              value={categoryFilter}
              onValueChange={setCategoryFilter}
            />
          </div>
          <Pills
            label="Filter by chart mapping"
            size="sm"
            options={[
              { value: "all", label: `All (${String(allRows.length)})` },
              { value: "mapped", label: `Mapped (${String(mappedCount)})` },
              { value: "unmapped", label: `Unmapped (${String(unmappedCount)})` },
            ]}
            value={mappingFilter}
            onValueChange={setMappingFilter}
          />
        </div>
        {canManage ? (
          <Button
            icon={<Plus aria-hidden="true" className="size-4" />}
            onClick={() => {
              setDialog({});
            }}
          >
            Add entry
          </Button>
        ) : null}
      </div>
      <DataTable
        caption="Price list"
        columns={columns}
        rows={filteredRows}
        rowKey={(p) => p.id}
        empty={
          isFiltered
            ? { title: "No matching price list entries", description: "Try clearing the search or filter." }
            : { title: "No price list entries yet", description: "Add what you bill for: consultations, procedures and medicines." }
        }
      />
      <PriceItemDialog
        dialog={dialog}
        allItems={allRows}
        ownProcedures={ownProcedures}
        onClose={() => {
          setDialog(undefined);
        }}
      />
    </div>
  );
}

function PriceItemDialog({
  dialog,
  allItems,
  ownProcedures,
  onClose,
}: {
  dialog: { item?: PriceItem } | undefined;
  allItems: readonly PriceItem[];
  ownProcedures: readonly OwnDentalTerm[];
  onClose: () => void;
}) {
  const add = useAddPriceItem();
  const change = useChangePriceItem();
  const toast = useToast();
  const [values, setValues] = useState<Values>(EMPTY);
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<string, string>>>({});

  const item = dialog?.item;
  const open = dialog !== undefined;

  // Loads the chosen item's values into the form each time a different (or no) item opens.
  const [loadedFor, setLoadedFor] = useState<string | undefined>(undefined);
  const key = item?.id ?? "new";
  if (open && loadedFor !== key) {
    setValues(item === undefined ? EMPTY : toValues(item));
    setLoadedFor(key);
  }

  const treatmentOptions = useMemo<readonly SelectOption<string>[]>(() => {
    const activeOwn = ownProcedures.filter((t) => !t.retired || t.id === values.treatmentCode);
    const options: SelectOption<string>[] = [
      { value: "", label: "None (match by code or name)" },
      ...SEEDED_PROCEDURES.map((p) => ({ value: p.id, label: p.label })),
      ...activeOwn.map((t) => ({ value: t.id, label: `${t.label} (clinic term)` })),
    ];
    if (values.treatmentCode !== "" && !options.some((o) => o.value === values.treatmentCode)) {
      options.push({ value: values.treatmentCode, label: values.treatmentCode });
    }
    return options;
  }, [ownProcedures, values.treatmentCode]);

  const duplicateBillingTarget = useMemo(() => {
    if (values.treatmentCode === "" || !values.active) return undefined;
    return allItems.find((other) => other.id !== item?.id && other.active && other.treatment_code === values.treatmentCode);
  }, [allItems, item?.id, values.active, values.treatmentCode]);

  const close = () => {
    onClose();
    setError(undefined);
    setFieldErrors({});
    setLoadedFor(undefined);
  };

  const submit = () => {
    setError(undefined);
    setFieldErrors({});
    const rupees = Number.parseFloat(values.rupees);
    if (!Number.isFinite(rupees) || rupees < 0) {
      setFieldErrors({ rupees: "Enter a price of 0 or more." });
      return;
    }
    const isEdit = item !== undefined;
    const clearable = (text: string): string | null => (text === "" ? (isEdit ? "" : null) : text);
    const input = {
      name: values.name.trim(),
      code: clearable(values.code.trim()),
      category: clearable(values.category),
      treatment_code: clearable(values.treatmentCode),
      price_paise: Math.round(rupees * 100),
      taxable: values.taxable,
      gst_rate: values.taxable ? Number.parseInt(values.gstRate, 10) : 0,
      sac_hsn: clearable(values.sacHsn.trim()),
      active: values.active,
    };
    const onError = (thrown: unknown) => {
      const apiError = apiErrorOf(thrown);
      if (apiError?.field === "code") {
        setFieldErrors({ code: apiError.message });
      } else if (apiError?.field === "treatment_code") {
        setFieldErrors({ treatmentCode: apiError.message });
      } else if (apiError?.status === 409) {
        setFieldErrors({ code: "Another entry already uses this code." });
      } else {
        setError(apiError?.message ?? "Couldn't save this entry. Please try again.");
      }
    };
    if (item === undefined) {
      add.mutate(input, {
        onSuccess: () => {
          toast.show({ title: `Added ${input.name}`, tone: "success" });
          close();
        },
        onError,
      });
    } else {
      change.mutate(
        { id: item.id, input },
        {
          onSuccess: () => {
            toast.show({ title: `Saved ${input.name}`, tone: "success" });
            close();
          },
          onError,
        },
      );
    }
  };

  const pending = add.isPending || change.isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={item === undefined ? "Add a price list entry" : "Edit price list entry"}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending || values.name.trim() === ""}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name" required>
          <TextInput
            value={values.name}
            onChange={(event) => {
              const { value } = event.currentTarget;
              setValues((prev) => ({ ...prev, name: value }));
            }}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Code" hint="Short, unique in the clinic" error={fieldErrors.code}>
            <TextInput
              value={values.code}
              onChange={(event) => {
                const { value } = event.currentTarget;
                setValues((prev) => ({ ...prev, code: value }));
              }}
            />
          </Field>
          <Field label="Category">
            <Select
              options={[{ value: "", label: "None" }, ...CATEGORIES]}
              value={values.category}
              onValueChange={(category) => {
                setValues((prev) => ({ ...prev, category }));
              }}
            />
          </Field>
        </div>
        <Field
          label="Bills as"
          hint={
            duplicateBillingTarget === undefined
              ? "Chart treatment or stage this price fills automatically on visit bills"
              : `"${duplicateBillingTarget.name}" already bills as this treatment — only the first active entry alphabetically is auto-picked.`
          }
          error={fieldErrors.treatmentCode}
        >
          <Select
            options={treatmentOptions}
            value={values.treatmentCode}
            onValueChange={(treatmentCode) => {
              setValues((prev) => ({ ...prev, treatmentCode }));
            }}
          />
        </Field>
        <Field label="Price (₹)" error={fieldErrors.rupees} required>
          <TextInput
            inputMode="decimal"
            value={values.rupees}
            onChange={(event) => {
              const { value } = event.currentTarget;
              setValues((prev) => ({ ...prev, rupees: value }));
            }}
          />
        </Field>
        <Switch
          label="GST applies"
          checked={values.taxable}
          onCheckedChange={(taxable) => {
            setValues((prev) => ({ ...prev, taxable }));
          }}
        />
        {values.taxable ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="GST rate">
              <Select options={GST_RATES} value={values.gstRate} onValueChange={(gstRate) => { setValues((prev) => ({ ...prev, gstRate })); }} />
            </Field>
            <Field label="SAC / HSN">
              <TextInput
                value={values.sacHsn}
                onChange={(event) => {
                  const { value } = event.currentTarget;
                  setValues((prev) => ({ ...prev, sacHsn: value }));
                }}
              />
            </Field>
          </div>
        ) : null}
        <Switch
          label="Offered"
          checked={values.active}
          onCheckedChange={(active) => {
            setValues((prev) => ({ ...prev, active }));
          }}
        />
        {error === undefined ? null : (
          <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm font-medium text-danger-text">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
