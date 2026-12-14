import { type FormEvent } from "react";
import { isAxiosError } from "axios";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  type KitchenBranch,
  useChangeKitchenCapacityConfig,
  useKitchenCapacityConfig,
} from "@/hooks/useKitchenCapacity";

export default function KitchenCapacityCms() {
  const config = useKitchenCapacityConfig();
  const change = useChangeKitchenCapacityConfig();

  if (config.isPending) return <p className="p-4 text-sm text-stone-600">Loading kitchen configuration…</p>;
  if (!config.data) return <p className="p-4 text-sm text-red-800">Could not load kitchen configuration.</p>;

  const { branches } = config.data;
  const save = async (payload: Parameters<typeof change.mutateAsync>[0]) => {
    try {
      await change.mutateAsync(payload);
      toast.success("Kitchen capacity settings saved.");
    } catch (error) {
      const message = isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
      toast.error(message || "Could not save kitchen settings.");
    }
  };

  const saveBranch = (event: FormEvent<HTMLFormElement>, branch: KitchenBranch) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void save({ kind: "branch", value: {
      ...branch,
      name: String(values.get("name")).trim(),
      totalPits: Number(values.get("totalPits")),
      peakOvenEnabled: values.has("peakOvenEnabled"),
      peakOvenBellyCapacity: Number(values.get("peakOvenBellyCapacity")),
      safeBelliesPerPit: Number(values.get("safeBelliesPerPit")),
      maxSqueezeBelliesPerPit: Number(values.get("maxSqueezeBelliesPerPit")),
      postDepartureBufferMinutes: 0,
      allowBellyPiggybackOnSmallMedium: values.has("allowBellyPiggybackOnSmallMedium"),
      earliestSalangTime: String(values.get("earliestSalangTime")),
      isActive: values.has("isActive"),
      isDefault: values.has("isDefault"),
    } });
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Roasting Branches</CardTitle></CardHeader>
        <CardContent className="grid gap-3 xl:grid-cols-2">
          {branches.map((branch) => (
            <form key={JSON.stringify(branch)} onSubmit={(event) => saveBranch(event, branch)} className="space-y-3 rounded-lg border border-stone-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-stone-950">{branch.name}</h3>
                <div className="flex gap-3 text-xs font-semibold">
                  <label className="flex items-center gap-1.5"><input type="checkbox" name="isActive" defaultChecked={branch.isActive} /> Active</label>
                  <label className="flex items-center gap-1.5"><input type="checkbox" name="isDefault" defaultChecked={branch.isDefault} /> Default</label>
                </div>
              </div>
              <label className="block space-y-1 text-xs font-semibold">Branch name<Input name="name" defaultValue={branch.name} maxLength={100} required /></label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-xs font-semibold">Total pits<Input name="totalPits" type="number" min={1} defaultValue={branch.totalPits} required /></label>
                <label className="space-y-1 text-xs font-semibold">Safe bellies per pit<Input name="safeBelliesPerPit" type="number" min={1} defaultValue={branch.safeBelliesPerPit} required /></label>
                <label className="space-y-1 text-xs font-semibold">Max squeeze bellies per pit<Input name="maxSqueezeBelliesPerPit" type="number" min={1} defaultValue={branch.maxSqueezeBelliesPerPit} required /></label>
                <label className="space-y-1 text-xs font-semibold">Earliest Salang<Input name="earliestSalangTime" type="time" defaultValue={branch.earliestSalangTime.slice(0, 5)} required /></label>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold">
                <input type="checkbox" name="allowBellyPiggybackOnSmallMedium" defaultChecked={branch.allowBellyPiggybackOnSmallMedium} />
                Share one pit with a belly per XXS, XS, S, or M whole lechon
              </label>
              <fieldset className="grid gap-2 rounded-md border border-orange-200 bg-orange-50 p-2.5 sm:grid-cols-2">
                <legend className="px-1 text-xs font-bold text-orange-950">Peak-Day Belly Oven (Dec 24, 25, 31)</legend>
                <label className="flex items-center gap-2 text-xs font-semibold">
                  <input type="checkbox" role="switch" name="peakOvenEnabled" defaultChecked={branch.peakOvenEnabled} />
                  Peak Oven enabled
                </label>
                <label className="space-y-1 text-xs font-semibold">
                  Max Bellies Per Oven Wave
                  <Input name="peakOvenBellyCapacity" type="number" min={1} max={50} defaultValue={branch.peakOvenBellyCapacity ?? 10} required />
                </label>
              </fieldset>
              <Button type="submit" size="sm" disabled={change.isPending}>Save {branch.name}</Button>
            </form>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Schedule Rules Reference</CardTitle></CardHeader>
        <CardContent>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div className="rounded-lg border border-orange-200 bg-orange-50 p-3">
              <dt className="font-bold text-orange-950">Peak dates · Dec 24, 25, and 31</dt>
              <dd className="mt-1 text-stone-700">Orders use explicit departure waves. The Dec 25 half-day has a shorter wave schedule. When enabled, the Peak Oven adds separate belly capacity per wave.</dd>
            </div>
            <div className="rounded-lg border border-stone-200 bg-stone-50 p-3">
              <dt className="font-bold text-stone-950">Weekends and weekdays</dt>
              <dd className="mt-1 text-stone-700">Pit availability follows the continuous fire timeline from Salang to Cook Finish. Departure anchors show which sizes fit at that time.</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
