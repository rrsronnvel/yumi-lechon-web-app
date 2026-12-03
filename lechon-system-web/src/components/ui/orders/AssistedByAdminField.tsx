import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSalesAdmins, useUpdateAssistedAdmin } from "@/hooks/useSalesAdmins";

export function AssistedByAdminField({
  value,
  onChange,
  onSaveCustom,
  disabled = false,
  label = "Assisted by Admin",
}: {
  value: string;
  onChange: (value: string) => void;
  onSaveCustom?: (value: string) => void;
  disabled?: boolean;
  label?: string;
}) {
  const [showOther, setShowOther] = useState(false);
  const [customName, setCustomName] = useState("");
  const { data, isError } = useSalesAdmins();
  const admins = data?.filter((admin) => admin.isActive) ?? [];
  const currentName = value.trim().toLowerCase();
  const selected = admins.find((admin) =>
    [admin.name, ...(admin.aliasesCsv?.split(",") ?? [])].some(
      (name) => name.trim().toLowerCase() === currentName,
    ),
  );
  const otherSelected = Boolean(currentName && !selected);
  const showCustomInput = showOther || (otherSelected && !onSaveCustom);
  const chipClass = (active: boolean) => `rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-60 ${active
    ? "border-amber-700 bg-amber-700 text-white"
    : "border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100"}`;

  return (
    <fieldset className="min-w-0 space-y-1.5" disabled={disabled}>
      <legend className="text-xs font-semibold text-stone-700">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {[{ id: 0, name: "Unassigned", value: "" }, ...admins.map((admin) => ({
          id: admin.id, name: admin.name, value: admin.name,
        }))].map((chip) => {
          const active = chip.id === 0 ? !currentName : selected?.id === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              aria-pressed={active}
              className={chipClass(active)}
              onClick={() => {
                setShowOther(false);
                onChange(chip.value);
              }}
            >
              {chip.name}
            </button>
          );
        })}
        <button
          type="button"
          aria-expanded={showCustomInput}
          className={chipClass(otherSelected)}
          onClick={() => {
            setCustomName(otherSelected ? value : "");
            setShowOther(true);
          }}
        >
          + Other
        </button>
      </div>
      {isError && <p className="text-xs text-stone-600">Roster unavailable. Use + Other to enter a name.</p>}
      {showCustomInput && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Other admin name"
            className="h-8 w-full max-w-64 text-xs"
            maxLength={64}
            value={onSaveCustom ? customName : value}
            onChange={(event) => onSaveCustom ? setCustomName(event.target.value) : onChange(event.target.value)}
            placeholder="Other admin name"
          />
          {onSaveCustom && (
            <Button type="button" size="sm" onClick={() => onSaveCustom(customName)} disabled={!customName.trim()}>
              Save
            </Button>
          )}
        </div>
      )}
    </fieldset>
  );
}

export function QuickAssistedAdmin({ orderId, value, canEdit }: {
  orderId: number;
  value: string | null | undefined;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const mutation = useUpdateAssistedAdmin(orderId);
  const save = (name: string) => mutation.mutate(name.trim() || null, {
    onSuccess: () => setEditing(false),
    onError: () => toast.error("Could not update the assisting admin."),
  });

  if (editing) {
    return (
      <div className="space-y-1">
        <AssistedByAdminField label="Assisted By" value={value ?? ""} onChange={save} onSaveCustom={save} disabled={mutation.isPending} />
        <button type="button" className="text-xs font-semibold text-stone-600 underline" onClick={() => setEditing(false)} disabled={mutation.isPending}>Cancel</button>
      </div>
    );
  }

  return (
    <div>
      <p className="text-[11px] font-semibold uppercase text-stone-500">Assisted By</p>
      {canEdit ? (
        <button type="button" className="mt-0.5 font-semibold text-amber-800 underline underline-offset-2" onClick={() => setEditing(true)}>
          {value?.trim() || "Unassigned"} <span className="sr-only"> (change assisting admin)</span>
        </button>
      ) : (
        <p className="mt-0.5 font-semibold text-stone-800">{value?.trim() || "Unassigned"}</p>
      )}
    </div>
  );
}
