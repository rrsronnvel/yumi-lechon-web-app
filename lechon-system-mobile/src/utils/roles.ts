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

const badges = {
  Owner: { label: "👑 Owner", color: "#FBBF24", backgroundColor: "#422E12" },
  Admin: { label: "🛡️ Admin", color: "#C4B5FD", backgroundColor: "#30215B" },
  Manager: { label: "📋 Manager", color: "#99F6E4", backgroundColor: "#134E4A" },
  Cashier: { label: "🧑‍💼 Cashier", color: "#E7E5E4", backgroundColor: "#44403C" },
  Accountant: { label: "📒 Accountant", color: "#BAE6FD", backgroundColor: "#0C4A6E" },
} satisfies Record<AppRole, { label: string; color: string; backgroundColor: string }>;

export function roleBadge(role: string | undefined) {
  return isAppRole(role) ? badges[role] : { label: role ?? "", color: "#E7E5E4", backgroundColor: "#44403C" };
}
