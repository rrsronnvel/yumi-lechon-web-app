import assert from "node:assert/strict";
import { it } from "node:test";
import { readFileSync } from "node:fs";
import { appRoles, canViewFinancialTotals, hasRole, roleAccess, roleBadge } from "../roles.ts";

for (const role of appRoles) {
  it(role + " has the expected Mobile access and financial total visibility", () => {
    assert.equal(hasRole(role, roleAccess.operations), role !== "Accountant");
    assert.equal(canViewFinancialTotals(role), role === "Owner" || role === "Admin");
    assert.equal(hasRole(role, roleAccess.owner), role === "Owner");
    assert.match(roleBadge(role).label, new RegExp(role + "$"));
  });
}

it("applies the same visibility gate to both Drawer summary groups and isolates Accountant at the entry point", () => {
  const drawer = readFileSync(new URL("../../screens/DrawerScreen.tsx", import.meta.url), "utf8");
  assert.match(drawer, /const showTotals = canViewFinancialTotals\(user\?\.role\)/);
  assert.match(drawer, /\{showTotals && <View style=\{styles\.summaryCardsRow\}>[\s\S]*?Physical Cash in Drawer[\s\S]*?Pending Owner Digital Check[\s\S]*?Uncollected Balance/);
  assert.match(drawer, /\{showTotals && <View style=\{styles\.dpSummaryBar\}>[\s\S]*?Unremitted Cash DP[\s\S]*?Unverified Digital DP[\s\S]*?Verified \/ Remitted/);
  const app = readFileSync(new URL("../../../App.tsx", import.meta.url), "utf8");
  assert.match(app, /hasRole\(user\?\.role, roleAccess\.operations\)\) return <MainShell/);
  assert.match(app, /Accountant access is available on Web Expenses Ledger only[\s\S]*?onPress=\{logout\}/);
});
