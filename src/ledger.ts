export class Ledger {
  private _spent: number;
  private _max: number;
  private _unknownCount: number = 0;

  constructor(maxUsd: number, spentUsd: number = 0) {
    this._max = maxUsd;
    this._spent = spentUsd;
  }

  add(usd: number | null | undefined): void {
    if (typeof usd === 'number' && !Number.isNaN(usd)) {
      this._spent += usd;
    } else {
      this._unknownCount++;
    }
  }

  get spent(): number {
    return this._spent;
  }

  get remaining(): number {
    return Math.max(0, this._max - this._spent);
  }

  get unknownCount(): number {
    return this._unknownCount;
  }

  canSpend(estimateUsd: number): boolean {
    return this._spent + estimateUsd <= this._max;
  }
}
