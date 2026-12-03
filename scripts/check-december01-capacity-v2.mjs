import assert from 'node:assert/strict';

const baseUrl = 'http://127.0.0.1:5199/api';
const qaCustomer = 'Capacity V2 QA - Owner VIP Early Salang';
const vipReason = 'Development QA approval for a 2:00 AM Salang';

async function request(path, { token, body, status = 200 } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  const raw = await response.text();
  assert.equal(response.status, status, `${path} returned ${response.status}: ${raw.slice(0, 800)}`);
  return JSON.parse(raw);
}

async function signIn(username, variable) {
  const password = process.env[variable];
  assert.ok(password, `Set ${variable} for the local Development account.`);
  const { token, role } = await request('/auth/login', { body: { username, password } });
  assert.ok(token, `Token for ${username}`);
  assert.equal(role.toLowerCase(), username);
  return token;
}

function clock(localTime) {
  return localTime?.slice(11, 16);
}

const [staff, owner] = await Promise.all([
  signIn('cashier', 'CAPACITY_QA_CASHIER_PASSWORD'),
  signIn('owner', 'CAPACITY_QA_OWNER_PASSWORD'),
]);
const categories = await request('/inventory/categories', { token: staff });
function category(name) {
  const match = categories.find((entry) => entry.name === name);
  assert.ok(match, `Missing QA item category ${name}`);
  return match;
}

const items = (...lines) => lines.map(([name, quantity]) => ({ itemCategoryId: category(name).id, quantity }));
const evaluate = (date, targetTime, lines, options = {}) => request('/kitchen-capacity/evaluate', {
  token: staff,
  body: { date, targetTime, branchCode: 'CARMONA', items: items(...lines), ...options },
});

const weekday = await request('/kitchen-capacity/day?date=2026-12-03&branch=CARMONA', { token: staff });
assert.equal(weekday.mode, 'Standard');
assert.equal(weekday.batches.length, 4);
assert.equal(weekday.batches[1].label, '10 AM');
const sharingSlot = weekday.batches[1];
assert.equal(sharingSlot.usedPits, 2);
assert.equal(sharingSlot.piggybackedBellies, 2);
assert.equal(sharingSlot.overflowBellies, 0);
const piggybackFixture = sharingSlot.directOrders.find((item) => item.orderReference === '120326-920');
assert.ok(piggybackFixture);
const pairs = sharingSlot.piggybackedItems.filter((item) => item.orderReference === '120326-920');
const weekdaySheets = await request('/schedules/daily-sheets?date=2026-12-03', { token: staff });
const fixtureRows = weekdaySheets.items.filter((item) => item.orderReference === '120326-920');
const belly = fixtureRows.find((item) => item.isBelly);
assert.ok(belly);
assert.equal(pairs.length, 2);
assert.equal(new Set(pairs.map((pair) => pair.suggestedPiggybackHost.priorityLabel)).size, 2);
assert.deepEqual(pairs.map((pair) => pair.suggestedPiggybackHost), belly.suggestedPiggybackHosts);
assert.deepEqual(belly.suggestedPiggybackHost, belly.suggestedPiggybackHosts[0]);
for (const pair of pairs) {
  assert.equal(pair.quantity, 1);
  assert.equal(pair.salangTime, belly.salangStartTime);
  assert.equal(pair.riderDepartureTime, belly.riderDepartureTime);
  assert.equal(pair.suggestedPiggybackHost.hostSize, 'M');
  assert.equal(pair.suggestedPiggybackHost.hostOrderReference, '120326-920');
  assert.equal(clock(pair.suggestedPiggybackHost.hostSalangTime), '07:30');
  const host = fixtureRows.find((row) => !row.isBelly && `P${row.priority}` === pair.suggestedPiggybackHost.priorityLabel);
  assert.ok(host, 'Advisory host priority matches the whole head in the daily sheet');
  assert.equal(host.salangStartTime, pair.suggestedPiggybackHost.hostSalangTime);
}
const piggyback = await evaluate('2026-12-03', '11:00', [['M', 2], ['Belly 5kg', 2]], {
  excludeOrderId: piggybackFixture.orderId,
});
assert.equal(piggyback.projectedPits, 2);
assert.equal(piggyback.piggybackedBellies, 2);
assert.equal(piggyback.overflowBellies, 0);
const mixed = await evaluate('2026-12-03', '11:00', [['XXS', 1], ['XS', 1], ['S', 1], ['M', 1], ['L', 1], ['Belly 5kg', 5]], {
  excludeOrderId: piggybackFixture.orderId,
});
assert.equal(mixed.projectedPits, 6);
assert.equal(mixed.piggybackedBellies, 4);
assert.equal(mixed.overflowBellies, 1);

const peak = await request('/kitchen-capacity/day?date=2026-12-31&branch=CARMONA', { token: staff });
assert.equal(peak.mode, 'PeakHoliday');
assert.equal(peak.batches.length, 5);
assert.ok(peak.superJumboCount >= 1);
const spillover = peak.batches[0].spilloverItems.find((item) => item.orderReference === '123126-920');
assert.ok(spillover);
assert.equal(clock(spillover.salangTime), '04:30');
assert.equal(peak.batches[0].spilloverPits, 1);
const overlap = await evaluate('2026-12-31', '10:00', [['S. Jumbo', 1]], { excludeOrderId: spillover.orderId });
const collision = overlap.crossBatchCollisions.find((item) => item.collidingBatchCode === 'PEAK_B1');
assert.ok(collision);
assert.equal(collision.overlapMinutes, 150);
assert.equal(collision.collidingBatchProjectedPits, collision.collidingBatchCurrentPits + 1);
assert.ok(collision.recommendedFitSizes.includes('S'));
assert.equal(overlap.requiresOwnerOverride, false);
const turnaround = await evaluate('2026-12-31', '12:00', [['Jumbo', 1]], { excludeOrderId: spillover.orderId });
assert.equal(turnaround.crossBatchCollisions.length, 0, 'Exactly 7:00 AM Salang clears Batch 1');

const halfDay = await request('/kitchen-capacity/day?date=2026-12-25', { token: staff });
assert.equal(halfDay.isHalfDayHoliday, true);
assert.equal(halfDay.batches.length, 4);
const weekend = await request('/kitchen-capacity/day?date=2026-12-06', { token: staff });
assert.equal(weekend.mode, 'Weekend');
assert.deepEqual(weekend.batches.map((batch) => batch.label), weekday.batches.map((batch) => batch.label));
for (const date of ['2026-12-06', '2026-12-25', '2026-12-31']) {
  const early = await evaluate(date, '07:00', [['Jumbo', 1]]);
  assert.equal(early.violatesEarliestSalang, true, `Salang floor on ${date}`);
}

const early = await evaluate('2026-12-04', '07:00', [['Jumbo', 1]]);
assert.equal(early.violatesEarliestSalang, true);
assert.equal(clock(early.computedSalangTime), '02:00');
assert.equal(clock(early.earliestAllowedSalangTime), '03:00');
assert.equal(clock(early.suggestedEarliestDeliveryOrDepartureTime), '08:00');
const delivery = await evaluate('2026-12-04', '10:00', [['Jumbo', 1]], { fulfillment: 1, riderDepartureTime: '07:00' });
assert.equal(delivery.violatesEarliestSalang, true);
assert.equal(clock(delivery.computedSalangTime), '02:00');
assert.equal(clock(delivery.suggestedEarliestDeliveryOrDepartureTime), '11:00');

const order = {
  customerName: qaCustomer,
  source: 'Development QA',
  targetDeliveryTime: '2026-12-04T07:00:00',
  riderDepartureTime: '2026-12-04T07:00:00',
  fulfillment: 0,
  kitchenBranch: 'CARMONA',
  price: category('Jumbo').basePrice,
  grandTotal: category('Jumbo').basePrice,
  items: [{ ...items(['Jumbo', 1])[0], price: category('Jumbo').basePrice }],
};
const vipOrder = { ...order, capacityOverrideApproved: true, capacityOverrideReason: vipReason };
for (const [token, body] of [[staff, order], [staff, vipOrder], [owner, order]]) {
  const conflict = await request('/orders', { token, body, status: 409 });
  assert.equal(conflict.capacity.violatesEarliestSalang, true);
  assert.match(conflict.message, /Earliest Salang is 2:00 AM/);
}
const findOrder = (searchTerm) => request(`/orders/directory?filterTab=all&searchTerm=${encodeURIComponent(searchTerm)}`, { token: owner });
const matchingOrders = (await findOrder(qaCustomer)).filter((entry) => entry.customerName === qaCustomer && entry.source === order.source);
assert.ok(matchingOrders.length <= 1, 'VIP QA order is unique');
const saved = matchingOrders[0] ?? await request('/orders', { token: owner, body: vipOrder });
const dossier = await request(`/orders/${saved.id}`, { token: owner });
assert.equal(dossier.capacityOverrideApproved, true);
assert.equal(dossier.capacityOverrideReason, vipReason);
const audit = await request(`/orders/${saved.id}/audit-logs`, { token: owner });
assert.ok(audit.some((entry) => /VIP.*Salang/i.test(entry.actionType) && entry.changes.includes(vipReason)));

const sheets = await request('/schedules/daily-sheets?date=2026-12-05', { token: staff });
const option2 = sheets.items.find((item) => item.orderReference === '120526-902');
assert.equal(option2?.promoPackageCode, 'DEC_OPT2_SHANGHAI_DINUGUAN');
assert.match(option2?.freebiesSummary ?? '', /1\s*[x×]\s*Shanghai/i);

console.log('Capacity V2 API checks passed: piggybacking, calendar modes, spillover, fit advisor, early Salang, VIP audit, and Option 2 Shanghai.');
