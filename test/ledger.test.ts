import { describe, it, expect } from 'vitest';
import { Ledger } from '../src/ledger.js';

describe('Ledger', () => {
  it('should track spend', () => {
    const ledger = new Ledger(2);
    ledger.add(0.5);
    expect(ledger.spent).toBe(0.5);
    expect(ledger.remaining).toBe(1.5);
  });

  it('should handle null', () => {
    const ledger = new Ledger(2);
    ledger.add(null);
    expect(ledger.unknownCount).toBe(1);
  });
});
