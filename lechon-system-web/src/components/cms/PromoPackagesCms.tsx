import { useMemo, useState } from "react";
import { CalendarRange, Copy, Edit, Gift, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  PromoPackage,
  PromoPackageInput,
  useClonePromoCampaign,
  useCreatePromo,
  useDeletePromo,
  usePromos,
  useUpdatePromo,
} from "@/hooks/usePromos";
import { formatPromoIncludedItems, parsePromoIncludedItems, PEAK_PROMO_DATES_LABEL } from "@/utils/freebiesHelper";

const ITEM_KEYS = [
  "Sarsa",
  "Pancit",
  "Palabok",
  "Spaghetti",
  "Dinuguan",
  "Puto",
  "1.5L Coke",
  "Fried Chicken",
  "Shanghai",
  "Bopis",
];

const PRESET_GROUPS = [
  "Regular",
  "Option 1",
  "Option 2",
  "Option 3",
  `${PEAK_PROMO_DATES_LABEL} Peak`,
  "Dec 24 & 31 Peak",
];

const SEASON_SCOPES = [
  { value: "Regular", label: "Regular" },
  { value: "DecemberRegular", label: "DecemberRegular (Dec 1–23, 26–30)" },
  { value: "DecemberPeak", label: `DecemberPeak (${PEAK_PROMO_DATES_LABEL})` },
  { value: "AllDates", label: "AllDates" },
  { value: "DateRange", label: "Custom Date Range" },
] as const;

const emptyPromo = (): PromoPackageInput => ({
  code: "",
  groupName: "Option 1",
  name: "",
  description: "",
  seasonScope: "DecemberRegular",
  startDate: null,
  endDate: null,
  discountAmount: 0,
  includedItemsJson: "{}",
  allowOnPeakDates: false,
  isActive: true,
  sortOrder: 100,
});

function formatCampaignDatePill(startDate?: string | null, endDate?: string | null): string | null {
  if (!startDate || !endDate) return null;
  const formatPart = (iso: string, includeYear: boolean) => {
    const match = iso.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return iso;
    const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return d.toLocaleDateString("en-US", {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
      ...(includeYear ? { year: "numeric" } : {}),
    });
  };
  const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4);
  return `${formatPart(startDate, !sameYear)} – ${formatPart(endDate, true)}`;
}

interface CopyCampaignDraft {
  sourceScope: string;
  sourceDateRangeKey: string;
  targetScope: "DateRange" | "Regular";
  targetStartDate: string;
  targetEndDate: string;
  codePrefix: string;
  onlyActive: boolean;
}

export default function PromoPackagesCms() {
  const { data: promos = [], isLoading } = usePromos();
  const createPromo = useCreatePromo();
  const updatePromo = useUpdatePromo();
  const deletePromo = useDeletePromo();
  const cloneCampaign = useClonePromoCampaign();
  const [editing, setEditing] = useState<PromoPackage | null>(null);
  const [draft, setDraft] = useState<PromoPackageInput | null>(null);
  const [items, setItems] = useState<Record<string, number>>({});
  const [editorError, setEditorError] = useState<string | null>(null);
  const [copyDraft, setCopyDraft] = useState<CopyCampaignDraft | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const dateRangeCampaigns = useMemo(() => {
    const map = new Map<string, { startDate: string; endDate: string }>();
    promos
      .filter((promo) => promo.seasonScope === "DateRange" && promo.startDate && promo.endDate)
      .forEach((promo) => {
        const start = promo.startDate!.slice(0, 10);
        const end = promo.endDate!.slice(0, 10);
        const key = `${start}|${end}`;
        if (!map.has(key)) map.set(key, { startDate: start, endDate: end });
      });
    return Array.from(map.entries()).map(([key, range]) => ({
      key,
      ...range,
      label: formatCampaignDatePill(range.startDate, range.endDate) || `${range.startDate} – ${range.endDate}`,
    }));
  }, [promos]);

  const sections = useMemo(
    () => [
      { label: "Scheduled Date-Range Campaigns", promos: promos.filter((promo) => promo.seasonScope === "DateRange") },
      { label: "Regular", promos: promos.filter((promo) => promo.seasonScope === "Regular") },
      { label: "December Promo (Option 1 / 2 / 3)", promos: promos.filter((promo) => promo.seasonScope === "DecemberRegular") },
      { label: `${PEAK_PROMO_DATES_LABEL} Peak Freebies`, promos: promos.filter((promo) => promo.seasonScope === "DecemberPeak") },
      { label: "All Dates", promos: promos.filter((promo) => promo.seasonScope === "AllDates") },
    ].filter((section) => section.promos.length > 0),
    [promos],
  );

  const groupOptions = useMemo(() => {
    const set = new Set<string>(PRESET_GROUPS);
    if (draft?.groupName && draft.groupName.trim()) {
      set.add(draft.groupName.trim());
    }
    return Array.from(set);
  }, [draft?.groupName]);

  const openEditor = (promo?: PromoPackage) => {
    setEditorError(null);
    setEditing(promo ?? null);
    setDraft(
      promo
        ? {
            ...promo,
            startDate: promo.startDate ? promo.startDate.slice(0, 10) : null,
            endDate: promo.endDate ? promo.endDate.slice(0, 10) : null,
          }
        : emptyPromo(),
    );
    setItems(promo ? parsePromoIncludedItems(promo.includedItemsJson) : {});
  };

  const openDuplicate = (promo: PromoPackage) => {
    setEditorError(null);
    setEditing(null);
    setDraft({
      code: `${promo.code}_COPY`,
      groupName: promo.groupName,
      name: `${promo.name} (Copy)`,
      description: promo.description ?? "",
      seasonScope: promo.seasonScope,
      startDate: promo.startDate ? promo.startDate.slice(0, 10) : null,
      endDate: promo.endDate ? promo.endDate.slice(0, 10) : null,
      discountAmount: promo.discountAmount,
      includedItemsJson: promo.includedItemsJson,
      allowOnPeakDates: promo.allowOnPeakDates,
      isActive: promo.isActive,
      sortOrder: promo.sortOrder + 1,
    });
    setItems(parsePromoIncludedItems(promo.includedItemsJson));
  };

  const openCopyCampaign = () => {
    setCopyError(null);
    setCopyDraft({
      sourceScope: "DecemberRegular",
      sourceDateRangeKey: dateRangeCampaigns[0]?.key ?? "",
      targetScope: "DateRange",
      targetStartDate: "",
      targetEndDate: "",
      codePrefix: "",
      onlyActive: true,
    });
  };

  const save = async () => {
    if (!draft?.code.trim() || !draft.name.trim()) {
      setEditorError("Name and Unique Code are required.");
      return;
    }
    if (draft.seasonScope === "DateRange") {
      if (!draft.startDate || !draft.endDate) {
        setEditorError("Start Date and End Date are required for Custom Date Range promos.");
        return;
      }
      if (draft.startDate > draft.endDate) {
        setEditorError("Start Date must be on or before End Date.");
        return;
      }
    }
    setEditorError(null);
    const payload: PromoPackageInput = {
      ...draft,
      code: draft.code.trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, "_"),
      startDate: draft.seasonScope === "DateRange" ? draft.startDate || null : null,
      endDate: draft.seasonScope === "DateRange" ? draft.endDate || null : null,
      includedItemsJson: JSON.stringify(items),
    };
    if (editing) await updatePromo.mutateAsync({ ...payload, id: editing.id });
    else await createPromo.mutateAsync(payload);
    setDraft(null);
    setEditing(null);
  };

  const submitCopyCampaign = async () => {
    if (!copyDraft) return;
    if (copyDraft.targetScope === "DateRange") {
      if (!copyDraft.targetStartDate || !copyDraft.targetEndDate) {
        setCopyError("Target Start Date and End Date are required.");
        return;
      }
      if (copyDraft.targetStartDate > copyDraft.targetEndDate) {
        setCopyError("Target Start Date must be on or before Target End Date.");
        return;
      }
    }
    let sourceStartDate: string | null = null;
    let sourceEndDate: string | null = null;
    if (copyDraft.sourceScope === "DateRange") {
      const selectedRange = dateRangeCampaigns.find((c) => c.key === copyDraft.sourceDateRangeKey);
      if (!selectedRange) {
        setCopyError("Select a source Date-Range campaign to clone.");
        return;
      }
      sourceStartDate = selectedRange.startDate;
      sourceEndDate = selectedRange.endDate;
    }
    setCopyError(null);
    await cloneCampaign.mutateAsync({
      sourceScope: copyDraft.sourceScope,
      sourceStartDate,
      sourceEndDate,
      targetScope: copyDraft.targetScope,
      targetStartDate: copyDraft.targetScope === "DateRange" ? copyDraft.targetStartDate : null,
      targetEndDate: copyDraft.targetScope === "DateRange" ? copyDraft.targetEndDate : null,
      codePrefix: copyDraft.codePrefix.trim() || null,
      onlyActive: copyDraft.onlyActive,
    });
    setCopyDraft(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50/70 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-black text-stone-950"><Gift className="h-5 w-5 text-amber-700" /> 🎁 Promo Packages CMS</h2>
          <p className="mt-1 text-xs text-stone-600">Seasonal whole-lechon freebies, scheduled date-range campaigns, cash discounts, and kitchen prep inclusions.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={openCopyCampaign} className="border-amber-400 bg-white text-amber-950 hover:bg-amber-100">
            📋 Copy Campaign
          </Button>
          <Button type="button" onClick={() => openEditor()} className="bg-[#C81E1E] text-white hover:bg-[#A81818]">
            <Plus className="mr-1.5 h-4 w-4" /> Add Promo Package
          </Button>
        </div>
      </div>

      {isLoading ? <p className="p-6 text-center text-stone-500">Loading promo packages…</p> : sections.map((section) => (
        <section key={section.label} className="space-y-2">
          <h3 className="text-xs font-black uppercase tracking-wider text-stone-600">{section.label}</h3>
          <div className="grid gap-3 lg:grid-cols-2">
            {section.promos.map((promo) => {
              const datePill = promo.seasonScope === "DateRange"
                ? formatCampaignDatePill(promo.startDate, promo.endDate)
                : null;
              return (
                <div key={promo.id} className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-bold text-stone-950">{promo.name}</h4>
                        <Badge variant="outline">{promo.seasonScope === "DateRange" ? "Custom Date Range" : promo.seasonScope}</Badge>
                        {datePill && (
                          <Badge className="bg-sky-100 text-sky-900 border border-sky-300">
                            <CalendarRange className="mr-1 h-3 w-3" /> {datePill}
                          </Badge>
                        )}
                        <Badge className={promo.discountAmount > 0 ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"}>
                          {promo.discountAmount > 0 ? `-₱${promo.discountAmount.toLocaleString()}` : "₱0"}
                        </Badge>
                      </div>
                      <p className="mt-1 font-mono text-[10px] text-stone-400">{promo.code} • {promo.groupName}</p>
                    </div>
                    <Switch checked={promo.isActive} onCheckedChange={(isActive) => updatePromo.mutate({ ...promo, isActive })} aria-label={`Toggle ${promo.name}`} />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {formatPromoIncludedItems(parsePromoIncludedItems(promo.includedItemsJson)).map((label) => <span key={label} className="rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-950">{label}</span>)}
                  </div>
                  {(promo.code === "DEC_OPT3_LESS_2K" || promo.discountAmount > 0 || promo.seasonScope === "DateRange") && (
                    <label className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs font-bold text-amber-950">
                      <span>Allow on {PEAK_PROMO_DATES_LABEL} Peak Dates</span>
                      <Switch checked={promo.allowOnPeakDates} onCheckedChange={(allowOnPeakDates) => updatePromo.mutate({ ...promo, allowOnPeakDates })} />
                    </label>
                  )}
                  <div className="mt-3 flex justify-end gap-2 border-t border-stone-100 pt-3">
                    <Button type="button" size="sm" variant="outline" onClick={() => openDuplicate(promo)}><Copy className="mr-1 h-3.5 w-3.5" /> Duplicate</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => openEditor(promo)}><Edit className="mr-1 h-3.5 w-3.5" /> Edit</Button>
                    <Button type="button" size="sm" variant="ghost" className="text-rose-600" onClick={() => window.confirm(`Delete ${promo.name}?`) && deletePromo.mutate(promo.id)}><Trash2 className="mr-1 h-3.5 w-3.5" /> Delete</Button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <Dialog open={Boolean(draft)} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>{editing ? "Edit Promo Package" : "Add Promo Package"}</DialogTitle><DialogDescription>Configure the customer label, date scope, discount, and kitchen quantities per Whole Lechon.</DialogDescription></DialogHeader>
          {draft && <div className="grid gap-4 py-2 sm:grid-cols-2">
            <div className="space-y-1 text-xs font-bold">
              <label htmlFor="promo-name">Name</label>
              <Input id="promo-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </div>
            <div className="space-y-1 text-xs font-bold">
              <label htmlFor="promo-code">Unique Code</label>
              <Input id="promo-code" disabled={Boolean(editing)} value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} />
            </div>
            <div className="space-y-1 text-xs font-bold">
              <label htmlFor="promo-group">Group</label>
              <select id="promo-group" className="h-10 w-full rounded-md border px-3" value={draft.groupName} onChange={(e) => setDraft({ ...draft, groupName: e.target.value })}>
                {groupOptions.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
            <div className="space-y-1 text-xs font-bold">
              <label htmlFor="promo-scope">Season Scope</label>
              <select
                id="promo-scope"
                className="h-10 w-full rounded-md border px-3"
                value={draft.seasonScope}
                onChange={(e) => {
                  const nextScope = e.target.value;
                  setDraft({
                    ...draft,
                    seasonScope: nextScope,
                    startDate: nextScope === "DateRange" ? draft.startDate ?? "" : null,
                    endDate: nextScope === "DateRange" ? draft.endDate ?? "" : null,
                  });
                  setEditorError(null);
                }}
              >
                {SEASON_SCOPES.map((scope) => <option key={scope.value} value={scope.value}>{scope.label}</option>)}
              </select>
            </div>
            {draft.seasonScope === "DateRange" && (
              <>
                <div className="space-y-1 text-xs font-bold">
                  <label htmlFor="promo-start-date">Start Date</label>
                  <Input
                    id="promo-start-date"
                    type="date"
                    required
                    value={draft.startDate ?? ""}
                    onChange={(e) => {
                      setDraft({ ...draft, startDate: e.target.value });
                      setEditorError(null);
                    }}
                  />
                </div>
                <div className="space-y-1 text-xs font-bold">
                  <label htmlFor="promo-end-date">End Date</label>
                  <Input
                    id="promo-end-date"
                    type="date"
                    required
                    value={draft.endDate ?? ""}
                    onChange={(e) => {
                      setDraft({ ...draft, endDate: e.target.value });
                      setEditorError(null);
                    }}
                  />
                </div>
              </>
            )}
            <div className="space-y-1 text-xs font-bold">
              <label htmlFor="promo-discount">Discount Amount</label>
              <Input id="promo-discount" type="number" min={0} value={draft.discountAmount} onChange={(e) => setDraft({ ...draft, discountAmount: Math.max(0, Number(e.target.value) || 0) })} />
            </div>
            <div className="space-y-1 text-xs font-bold">
              <label htmlFor="promo-sort">Sort Order</label>
              <Input id="promo-sort" type="number" value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: Number(e.target.value) || 0 })} />
            </div>
            <div className="space-y-1 text-xs font-bold sm:col-span-2">
              <label htmlFor="promo-description">Description</label>
              <Input id="promo-description" value={draft.description ?? ""} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </div>
            <div className="sm:col-span-2"><p className="mb-2 text-xs font-black uppercase text-stone-500">Included Kitchen Items / Whole Lechon</p><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{ITEM_KEYS.map((key) => <label key={key} className="flex items-center justify-between gap-2 rounded-lg border p-2 text-xs font-semibold"><span>{key}</span><Input className="h-8 w-16" type="number" min={0} value={items[key] ?? 0} onChange={(e) => setItems({ ...items, [key]: Math.max(0, Number(e.target.value) || 0) })} /></label>)}</div></div>
            <label className="flex items-center justify-between rounded-lg border p-3 text-xs font-bold"><span>Active</span><Switch checked={draft.isActive} onCheckedChange={(isActive) => setDraft({ ...draft, isActive })} /></label>
            <label className="flex items-center justify-between rounded-lg border p-3 text-xs font-bold"><span>Allow on {PEAK_PROMO_DATES_LABEL} Peak Dates</span><Switch checked={draft.allowOnPeakDates} onCheckedChange={(allowOnPeakDates) => setDraft({ ...draft, allowOnPeakDates })} /></label>
            {editorError && (
              <p role="alert" className="sm:col-span-2 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                {editorError}
              </p>
            )}
          </div>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setDraft(null)}>Cancel</Button><Button type="button" onClick={save} disabled={!draft?.name.trim() || !draft?.code.trim() || createPromo.isPending || updatePromo.isPending}>Save Promo Package</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(copyDraft)} onOpenChange={(open) => !open && setCopyDraft(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>📋 Copy Campaign to New Dates</DialogTitle>
            <DialogDescription>Clone an existing promo set into a scheduled date range (e.g. Jan 1 – Jan 31, 2027) or Regular promos without modifying the source packages.</DialogDescription>
          </DialogHeader>
          {copyDraft && (
            <div className="grid gap-4 py-2 sm:grid-cols-2">
              <div className="space-y-1 text-xs font-bold sm:col-span-2">
                <label htmlFor="copy-source-scope">Source Campaign Set</label>
                <select
                  id="copy-source-scope"
                  className="h-10 w-full rounded-md border px-3"
                  value={copyDraft.sourceScope}
                  onChange={(e) => {
                    setCopyDraft({ ...copyDraft, sourceScope: e.target.value });
                    setCopyError(null);
                  }}
                >
                  <option value="DecemberRegular">DecemberRegular (Option 1 / 2 / 3)</option>
                  <option value="Regular">Regular</option>
                  <option value="DecemberPeak">DecemberPeak ({PEAK_PROMO_DATES_LABEL})</option>
                  {dateRangeCampaigns.length > 0 && <option value="DateRange">Existing Custom Date Range</option>}
                  <option value="AllDates">AllDates</option>
                </select>
              </div>
              {copyDraft.sourceScope === "DateRange" && (
                <div className="space-y-1 text-xs font-bold sm:col-span-2">
                  <label htmlFor="copy-source-range">Source Date-Range Campaign</label>
                  <select
                    id="copy-source-range"
                    className="h-10 w-full rounded-md border px-3"
                    value={copyDraft.sourceDateRangeKey}
                    onChange={(e) => setCopyDraft({ ...copyDraft, sourceDateRangeKey: e.target.value })}
                  >
                    {dateRangeCampaigns.map((range) => (
                      <option key={range.key} value={range.key}>{range.label}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="space-y-1 text-xs font-bold sm:col-span-2">
                <label htmlFor="copy-target-scope">Target Destination</label>
                <select
                  id="copy-target-scope"
                  className="h-10 w-full rounded-md border px-3"
                  value={copyDraft.targetScope}
                  onChange={(e) => {
                    const targetScope = e.target.value as "DateRange" | "Regular";
                    setCopyDraft({ ...copyDraft, targetScope });
                    setCopyError(null);
                  }}
                >
                  <option value="DateRange">Custom Date Range</option>
                  <option value="Regular">Regular</option>
                </select>
              </div>
              {copyDraft.targetScope === "DateRange" && (
                <>
                  <div className="space-y-1 text-xs font-bold">
                    <label htmlFor="copy-target-start">Target Start Date</label>
                    <Input
                      id="copy-target-start"
                      type="date"
                      required
                      value={copyDraft.targetStartDate}
                      onChange={(e) => {
                        setCopyDraft({ ...copyDraft, targetStartDate: e.target.value });
                        setCopyError(null);
                      }}
                    />
                  </div>
                  <div className="space-y-1 text-xs font-bold">
                    <label htmlFor="copy-target-end">Target End Date</label>
                    <Input
                      id="copy-target-end"
                      type="date"
                      required
                      value={copyDraft.targetEndDate}
                      onChange={(e) => {
                        setCopyDraft({ ...copyDraft, targetEndDate: e.target.value });
                        setCopyError(null);
                      }}
                    />
                  </div>
                </>
              )}
              <div className="space-y-1 text-xs font-bold sm:col-span-2">
                <label htmlFor="copy-code-prefix">Code Prefix (Optional, e.g. JAN27_)</label>
                <Input
                  id="copy-code-prefix"
                  placeholder="e.g. JAN27_"
                  value={copyDraft.codePrefix}
                  onChange={(e) => setCopyDraft({ ...copyDraft, codePrefix: e.target.value })}
                />
              </div>
              <label className="flex items-center justify-between rounded-lg border p-3 text-xs font-bold sm:col-span-2">
                <span>Clone Active Packages Only</span>
                <Switch checked={copyDraft.onlyActive} onCheckedChange={(onlyActive) => setCopyDraft({ ...copyDraft, onlyActive })} />
              </label>
              {copyError && (
                <p role="alert" className="sm:col-span-2 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                  {copyError}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCopyDraft(null)}>Cancel</Button>
            <Button type="button" onClick={submitCopyCampaign} disabled={cloneCampaign.isPending}>
              {cloneCampaign.isPending ? "Cloning..." : "Clone Campaign"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
