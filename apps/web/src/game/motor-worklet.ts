import { createMotorMix } from "./motor.ts";
import type { MotorMix } from "./motor.ts";

declare const sampleRate: number;
declare const AudioWorkletProcessor: new () => { readonly port: MessagePort };
declare function registerProcessor(
  name: string,
  processor: typeof Motors
): void;

class Motors extends AudioWorkletProcessor {
  private readonly render = createMotorMix(sampleRate);
  private mix: MotorMix | null = null;

  constructor() {
    super();
    this.port.addEventListener("message", (event: MessageEvent<MotorMix>) => {
      this.mix = event.data;
    });
    this.port.start();
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [left, right] = outputs[0] ?? [];
    if (this.mix && left && right) {
      this.render(this.mix, left, right);
    }
    return true;
  }
}

registerProcessor("motors", Motors);
