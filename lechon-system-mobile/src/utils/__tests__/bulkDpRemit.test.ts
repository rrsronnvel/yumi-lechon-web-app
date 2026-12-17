import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { appRoles, hasRole, roleAccess } from '../roles.ts';

const drawer = readFileSync(new URL('../../screens/DrawerScreen.tsx', import.meta.url), 'utf8');
const modal = readFileSync(new URL('../../components/orders/BulkRemitDpModal.tsx', import.meta.url), 'utf8');
const hooks = readFileSync(new URL('../../hooks/useManifest.ts', import.meta.url), 'utf8');

for (const role of appRoles) {
  test(`Drawer bulk remittance access for ${role}`, () => {
    assert.equal(hasRole(role, roleAccess.owner), role === 'Owner');
  });
}

test('Drawer guards both the launcher and the mounted modal with the Owner role', () => {
  assert.match(drawer, /const canBulkRemit = hasRole\(user\?\.role, roleAccess\.owner\)/);
  assert.match(drawer, /activeTab === 'downpayments' && \([\s\S]*?\{canBulkRemit && \([\s\S]*?disabled=\{dpSummary\.bulkEligibleCount === 0\}[\s\S]*?✓ Bulk Mark Remitted/);
  assert.match(drawer, /isActive && activeTab === 'downpayments' && canBulkRemit && bulkRemitOpen && \(\s*<BulkRemitDpModal/);
});

test('Bulk remittance modal uses the live cutoff/scope preview and refreshes settlement caches', () => {
  assert.match(modal, /<Modal visible transparent/);
  assert.match(modal, /const payload = \{ cutoffDate, channelScope \}/);
  assert.match(modal, /useBulkDpRemitPreview\(payload\)/);
  assert.match(modal, /!!result\?\.matchedInstallmentCount && !preview\.isFetching && !preview\.isError/);
  assert.match(modal, /remit\.mutateAsync\(payload\)/);
  assert.doesNotMatch(modal, /Alert\.alert/);
  assert.match(hooks, /\/logistics\/downpayments\/bulk-remit\/preview/);
  assert.match(hooks, /\/logistics\/downpayments\/bulk-remit'[^]*?invalidateAllSettlementCaches\(queryClient\)/);
});
