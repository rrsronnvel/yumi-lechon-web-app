export const appRoles = ["Owner", "Admin", "Manager", "Cashier", "Accountant"] as const;
export type AppRole = (typeof appRoles)[number];

export const roleAccess = {
  operations: ["Owner", "Admin", "Manager", "Cashier"],
  dispatch: ["Owner", "Admin", "Manager"],
  settings: ["Owner", "Admin"],
  financialTotals: ["Owner", "Admin"],
  expenses: ["Owner", "Accountant"],
  owner: ["Owner"],
} as const satisfies Record<string, readonly AppRole[]>;

export function isAppRole(role: string | null | undefined): role is AppRole {
  return appRoles.some((candidate) => candidate === role);
}

export function hasRole(role: string | null | undefined, allowed: readonly AppRole[]) {
  return isAppRole(role) && allowed.includes(role);
}

export function canViewFinancialTotals(role: string | null | undefined) {
  return hasRole(role, roleAccess.financialTotals);
}

export function canUseRiderAssignment(user?: { role: string; canAssignRiders?: boolean } | null) {
  return hasRole(user?.role, roleAccess.dispatch) || (user?.role === "Cashier" && user.canAssignRiders === true);
}

export function canManageStaffAccount(actor: string | null | undefined, target: string) {
  return hasRole(actor, roleAccess.settings) && (target !== "Owner" || actor === "Owner");
}

export function roleHome(role: string | null | undefined) {
  return role === "Accountant" ? "/expenses" : "/";
}

const presentations = {
  Owner: { icon: "👑", style: "border-amber-500/40 bg-amber-100 text-amber-900" },
  Admin: { icon: "🛡️", style: "border-indigo-500/40 bg-indigo-100 text-indigo-900" },
  Manager: { icon: "📋", style: "border-teal-500/40 bg-teal-100 text-teal-900" },
  Cashier: { icon: "🧑‍💼", style: "border-stone-400/40 bg-stone-100 text-stone-800" },
  Accountant: { icon: "📒", style: "border-sky-500/40 bg-sky-100 text-sky-900" },
} satisfies Record<AppRole, { icon: string; style: string }>;

export function roleBadge(role: string) {
  const presentation = isAppRole(role) ? presentations[role] : { icon: "", style: "border-stone-300 bg-stone-100 text-stone-800" };
  return { label: [presentation.icon, role].filter(Boolean).join(" "), style: presentation.style };
}
