import { useAuth } from "@/context/AuthContext";
import { appRoles, canManageStaffAccount, roleBadge, type AppRole } from "@/utils/roles";

export function StaffRoleSelector({ role, onChange }: { role: AppRole; onChange: (role: AppRole) => void }) {
  const { user } = useAuth();
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-semibold text-stone-700">Account Role</legend>
      <div className="flex flex-wrap gap-2">
        {appRoles.map((option) => (
          <button key={option} type="button" aria-pressed={role === option}
            disabled={!canManageStaffAccount(user?.role, option)} onClick={() => onChange(option)}
            className={"rounded-md border px-2 py-1 text-xs font-bold disabled:opacity-40 " +
              roleBadge(option).style + (role === option ? " ring-2 ring-stone-500" : "")}>
            {roleBadge(option).label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
