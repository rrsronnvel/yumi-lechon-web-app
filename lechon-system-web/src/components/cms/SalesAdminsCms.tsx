import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useSalesAdmins, useSaveSalesAdmin, type SalesAdmin } from "@/hooks/useSalesAdmins";

export default function SalesAdminsCms() {
  const roster = useSalesAdmins();
  const saveAdmin = useSaveSalesAdmin();
  const [selected, setSelected] = useState<SalesAdmin | null>(null);
  const [name, setName] = useState("");
  const [aliases, setAliases] = useState("");

  function select(admin: SalesAdmin | null) {
    setSelected(admin);
    setName(admin?.name ?? "");
    setAliases(admin?.aliasesCsv ?? "");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    const sortOrder = selected?.sortOrder ?? Math.max(0, ...(roster.data ?? []).map((admin) => admin.sortOrder)) + 1;
    try {
      await saveAdmin.mutateAsync({
        id: selected?.id,
        name: name.trim(),
        aliasesCsv: aliases.trim() || null,
        isActive: selected?.isActive ?? true,
        sortOrder,
      });
      select(null);
      toast.success("Sales admin saved.");
    } catch {
      toast.error("Could not save the sales admin. Check for duplicate names or aliases.");
    }
  }

  async function changeStatus(admin: SalesAdmin) {
    try {
      await saveAdmin.mutateAsync({ ...admin, isActive: !admin.isActive, deactivate: admin.isActive });
      select(null);
      toast.success(admin.isActive ? "Sales admin deactivated." : "Sales admin reactivated.");
    } catch {
      toast.error("Could not update the sales admin.");
    }
  }

  return (
    <Card className="border-stone-200">
      <CardHeader>
        <CardTitle>Sales / Assisting Admins</CardTitle>
        <CardDescription>Manage the names shown at POS and the aliases grouped in Admin Performance.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {roster.isPending && <p className="text-sm text-stone-600">Loading roster…</p>}
        {roster.isError && <p role="alert" className="text-sm text-rose-700">Could not load the roster.</p>}
        <div className="flex flex-wrap gap-2" aria-label="Sales admin roster">
          {roster.data?.map((admin) => (
            <Button
              key={admin.id}
              type="button"
              size="sm"
              variant={selected?.id === admin.id ? "default" : "outline"}
              aria-pressed={selected?.id === admin.id}
              disabled={saveAdmin.isPending}
              onClick={() => select(admin)}
            >
              {admin.name}{admin.isActive ? "" : " (Inactive)"}
            </Button>
          ))}
          {selected && <Button type="button" size="sm" variant="ghost" onClick={() => select(null)}>+ Add admin</Button>}
        </div>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
          <label className="space-y-1 text-sm font-medium">
            <span>Name</span>
            <Input value={name} maxLength={64} onChange={(event) => setName(event.target.value)} required />
          </label>
          <label className="space-y-1 text-sm font-medium">
            <span>Aliases (comma-separated)</span>
            <Input value={aliases} maxLength={1024} onChange={(event) => setAliases(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button type="submit" disabled={saveAdmin.isPending || !name.trim() || !roster.data}>
              {selected ? "Save changes" : "Add admin"}
            </Button>
            {selected && (
              <Button type="button" variant="outline" disabled={saveAdmin.isPending} onClick={() => void changeStatus(selected)}>
                {selected.isActive ? "Deactivate" : "Reactivate"}
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
