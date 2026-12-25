import { wrap360 } from '../../../src/shared/angles.ts';

class Probe {
  private _value = wrap360(-90);

  read(): number {
    return this._value;
  }
}

document.title = String(new Probe().read());
