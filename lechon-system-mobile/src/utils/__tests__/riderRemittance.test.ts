import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calculateRemittanceVariance, expectedRiderRemittance, formatPeso, parsePesoInput } from '../riderRemittance.ts';

describe('Freelance rider remittance amounts', () => {
  it('shows the expected cash separately from a counted ₱790 shortage', () => {
    const expected = expectedRiderRemittance({ totalCollected: 14_000, riderDeliveryFee: 790 });
    const actual = parsePesoInput('12,420');

    assert.equal(expected, 13_210);
    assert.equal(actual, 12_420);
    assert.equal(calculateRemittanceVariance(actual!, expected), -790);
    assert.equal(formatPeso(actual!), '₱12,420');
  });

  it('allows zero cash and preserves centavo precision for overages', () => {
    assert.equal(parsePesoInput('0'), 0);
    assert.equal(parsePesoInput('12,420.75'), 12_420.75);
    assert.equal(parsePesoInput('12,75'), 12.75);
    assert.equal(calculateRemittanceVariance(0, 13_210), -13_210);
    assert.equal(calculateRemittanceVariance(13_210.04, 13_210.01), 0.03);
  });

  it('keeps a server-provided zero expected amount and rejects invalid input', () => {
    assert.equal(expectedRiderRemittance({ expectedNetRemittance: 0, totalCollected: 14_000, riderDeliveryFee: 790 }), 0);
    assert.equal(expectedRiderRemittance({ totalCollected: 100, riderDeliveryFee: 200 }), 0);

    for (const invalid of ['', '-1', '1e3', '12420xyz', '1.009', '1,000,', 'Infinity']) {
      assert.equal(parsePesoInput(invalid), null);
    }
  });
});
