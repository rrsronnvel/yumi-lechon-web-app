import { StaffRoleSelector } from "./StaffRoleSelector";
import { type AppRole, isAppRole } from "@/utils/roles";
import { FormEvent, useEffect, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UserListItemDto, useUpdateUserProfileMutation } from "@/hooks/useUsers";


export function EditUserModal({
  user,
  open,
  onOpenChange,
}: {
  user: UserListItemDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<AppRole>("Cashier");
  const [validationError, setValidationError] = useState<string | null>(null);
  const updateUser = useUpdateUserProfileMutation();

  useEffect(() => {
    if (user && open) {
      setFullName(user.fullName);
      setRole(isAppRole(user.role) ? user.role : "Cashier");
      setValidationError(null);
    }
  }, [user, open]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!user) return;
    if (!fullName.trim()) {
      setValidationError("Full Name is required.");
      return;
    }
    updateUser.mutate(
      { id: user.id, payload: { fullName: fullName.trim(), role } },
      { onSuccess: () => onOpenChange(false) },
    );
  };

  if (!user) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-stone-200 bg-white shadow-xl sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
              <Pencil className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle>Edit Staff Account</DialogTitle>
              <DialogDescription>Update the display name and access boundary for @{user.username}.</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4 pt-2">
          {validationError && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">{validationError}</p>}
          <div className="space-y-1.5">
            <Label htmlFor="edit-staff-name">Full Name</Label>
            <Input id="edit-staff-name" value={fullName} onChange={(event) => setFullName(event.target.value)} disabled={updateUser.isPending} />
          </div>
          <StaffRoleSelector role={role} onChange={setRole} />

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={updateUser.isPending}>Cancel</Button>
            <Button type="submit" disabled={updateUser.isPending} className="bg-[#C81E1E] text-white hover:bg-[#A81818]">
              {updateUser.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Pencil className="mr-1.5 h-4 w-4" />}
              Save Account
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
