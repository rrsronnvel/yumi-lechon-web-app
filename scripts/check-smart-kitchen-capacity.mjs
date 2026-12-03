import assert from 'node:assert/strict';

const baseUrl = process.env.CAPACITY_API_URL || 'http://127.0.0.1:5199/api';

async function request(path, { body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  const raw = await response.text();
  assert.equal(response.status, 200, `${path} returned ${response.status}`);
  return JSON.parse(raw);
}

let token = process.env.CAPACITY_QA_TOKEN;
if (!token) {
  const password = process.env.CAPACITY_QA_CASHIER_PASSWORD;
  assert.ok(password, 'Set CAPACITY_QA_TOKEN or CAPACITY_QA_CASHIER_PASSWORD.');
  ({ token } = await request('/auth/login', { body: { username: 'cashier', password } }));
}

const categories = await request('/inventory/categories', { token });
const evaluate = (date, targetTime, items, options = {}) => {
  const lines = typeof items === 'string' ? [[items, 1]] : items;
  const cart = lines.map(([size, quantity]) => {
    const category = categories.find((entry) => entry.name === size);
    assert.ok(category, `Missing category ${size}`);
    return { itemCategoryId: category.id, quantity };
  });
  return request('/kitchen-capacity/evaluate', {
    token,
    body: { date, targetTime, branchCode: 'CARMONA', items: cart, ...options },
  });
};
const clock = (timestamp) => timestamp?.slice(11, 16);

const sunday = '2026-11-08';
const [day, exact, early, weekday, holiday, piggyback, squeeze] = await Promise.all([
  request(`/kitchen-capacity/day?date=${sunday}&branch=CARMONA`, { token }),
  evaluate(sunday, '11:12', 'L', { fulfillment: 1, riderDepartureTime: '10:07' }),
  evaluate(sunday, '07:00', 'S. Jumbo'),
  evaluate('2026-12-03', '07:00', 'Jumbo'),
  request('/kitchen-capacity/day?date=2026-12-31&branch=CARMONA', { token }),
  evaluate('2099-12-31', '14:00', [['M', 4], ['L', 10], ['Belly 5kg', 4]], { batchCode: 'PEAK_B3' }),
  evaluate('2099-12-31', '14:00', [['L', 13], ['Belly 3kg', 4]], { batchCode: 'PEAK_B3' }),
]);

assert.deepEqual(day.hourlyLoads.map(({ hour }) => hour), Array.from({ length: 18 }, (_, index) => index + 3));
const hour = (number) => day.hourlyLoads.find((load) => load.hour === number);
assert.equal(hour(7).peakPitsUsed, 15);
assert.equal(hour(7).status, 'over');
assert.equal(hour(10).peakPitsUsed, 6);
const nineAmClear = hour(9).clearingPits.find(({ departureTime }) => clock(departureTime) === '09:00');
assert.equal(nineAmClear.pitsCleared, 4);
assert.ok(hour(9).activeRoasts.every(({ departureTime }) => clock(departureTime) > '09:00'));
assert.deepEqual(day.batches.map(({ label, bookingStatus }) => [label, bookingStatus]),
  [['7 AM', 'Open'], ['10 AM', 'Full'], ['2 PM', 'Limited'], ['5 PM', 'Open']]);
assert.ok(day.batches[2].fittingSizes.includes('Jumbo'));
assert.ok(!day.batches[2].fittingSizes.includes('S. Jumbo'));
assert.deepEqual(holiday.batches.map(({ label }) => label), ['7 AM', '10 AM', '2 PM', '5 PM', '8 PM']);

assert.equal(exact.isPeakRecommenderDay, true);
assert.equal(exact.requiresOwnerOverride, true);
assert.deepEqual(exact.slotRecommendations.map(({ label }) => label), ['7 AM', '10 AM', '2 PM', '5 PM']);
const recommendation = exact.earliestConflictFreeDeparture;
assert.equal(clock(recommendation.departureTime), '12:30', 'Exact release boundary is outside the 10:07 quarter-hour scan grid');
assert.equal(clock(recommendation.salangTime), '09:00');
assert.equal(clock(recommendation.suggestedDeliveryTime), '13:35');
assert.match(recommendation.note, /9:00 AM/);
assert.equal(recommendation.projectedPeakPits, 11);

const appliedExact = await evaluate(sunday, '13:35', 'L', { fulfillment: 1, riderDepartureTime: '12:30' });
assert.equal(appliedExact.requiresOwnerOverride, false);
assert.equal(clock(appliedExact.computedSalangTime), '09:00');

assert.equal(early.violatesEarliestSalang, true);
assert.equal(early.slotRecommendations[0].status, 'EarlySalang');
assert.ok(early.smallerSizesThatFitRequestedTime.includes('M'));
assert.ok(!early.smallerSizesThatFitRequestedTime.includes('Jumbo'));
assert.equal(weekday.isPeakRecommenderDay, false);
assert.deepEqual(weekday.slotRecommendations, []);

assert.equal(piggyback.projectedPits, 14);
assert.equal(piggyback.piggybackedBellies, 4);
assert.equal(piggyback.requiresOwnerOverride, false);
assert.equal(piggyback.slotRecommendations[2].status, 'Limited');
assert.equal(squeeze.projectedPits, 15);
assert.equal(squeeze.squeezedProjectedPits, 14);
assert.equal(squeeze.canFitWithOwnerSqueeze, true);
assert.equal(squeeze.requiresOwnerOverride, true);

console.log('Smart capacity API checks passed for hourly peaks, clearing, slot verdicts, Salang floor, and exact release reuse.');
