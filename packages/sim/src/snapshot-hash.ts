import { HASH_WORDS } from "./snapshot-bytes.ts";

const C1 = 0x23_9b_96_1b;
const C2 = 0xab_0e_97_89;
const C3 = 0x38_b3_4a_e5;
const C4 = 0xa1_e3_8b_93;
const R1 = 0x56_1c_cd_1b;
const R2 = 0x0b_ca_a7_47;
const R3 = 0x96_cd_1c_35;
const R4 = 0x32_ac_3b_17;
const F1 = 0x85_eb_ca_6b;
const F2 = 0xc2_b2_ae_35;
const BLOCK_BYTES = 16;
const WORD_BYTES = 4;
const BYTE_BITS = 8;
const WORD_BITS = 32;
const FIVE = 5;
const HEX_PER_WORD = 8;
const HEX_RADIX = 16;

const turn = (word: number, by: number): number =>
  (word << by) | (word >>> (WORD_BITS - by));

const spread = (word: number): number => {
  let mixed = word;
  mixed ^= mixed >>> 16;
  mixed = Math.imul(mixed, F1);
  mixed ^= mixed >>> 13;
  mixed = Math.imul(mixed, F2);
  mixed ^= mixed >>> 16;
  return mixed;
};

export const hashBytes = (
  bytes: DataView,
  from: number,
  count: number,
  into: Uint32Array
): void => {
  let h1 = 0;
  let h2 = 0;
  let h3 = 0;
  let h4 = 0;
  const blocks = count - (count % BLOCK_BYTES);
  const end = from + blocks;
  for (let at = from; at < end; at += BLOCK_BYTES) {
    const k1 = bytes.getUint32(at, true);
    const k2 = bytes.getUint32(at + WORD_BYTES, true);
    const k3 = bytes.getUint32(at + 2 * WORD_BYTES, true);
    const k4 = bytes.getUint32(at + 3 * WORD_BYTES, true);
    h1 ^= Math.imul(turn(Math.imul(k1, C1), 15), C2);
    h1 = Math.imul(turn(h1, 19) + h2, FIVE) + R1;
    h2 ^= Math.imul(turn(Math.imul(k2, C2), 16), C3);
    h2 = Math.imul(turn(h2, 17) + h3, FIVE) + R2;
    h3 ^= Math.imul(turn(Math.imul(k3, C3), 17), C4);
    h3 = Math.imul(turn(h3, 15) + h4, FIVE) + R3;
    h4 ^= Math.imul(turn(Math.imul(k4, C4), 18), C1);
    h4 = Math.imul(turn(h4, 13) + h1, FIVE) + R4;
  }
  const left = count - blocks;
  if (left > 0) {
    let k1 = 0;
    let k2 = 0;
    let k3 = 0;
    let k4 = 0;
    for (let index = 0; index < left; index += 1) {
      const byte = bytes.getUint8(end + index);
      const shift = BYTE_BITS * (index % WORD_BYTES);
      switch (Math.trunc(index / WORD_BYTES)) {
        case 0: {
          k1 |= byte << shift;
          break;
        }
        case 1: {
          k2 |= byte << shift;
          break;
        }
        case 2: {
          k3 |= byte << shift;
          break;
        }
        default: {
          k4 |= byte << shift;
          break;
        }
      }
    }
    h4 ^= Math.imul(turn(Math.imul(k4, C4), 18), C1);
    h3 ^= Math.imul(turn(Math.imul(k3, C3), 17), C4);
    h2 ^= Math.imul(turn(Math.imul(k2, C2), 16), C3);
    h1 ^= Math.imul(turn(Math.imul(k1, C1), 15), C2);
  }
  h1 ^= count;
  h2 ^= count;
  h3 ^= count;
  h4 ^= count;
  h1 = Math.imul(h1 + h2 + h3 + h4, 1);
  h2 = Math.imul(h2 + h1, 1);
  h3 = Math.imul(h3 + h1, 1);
  h4 = Math.imul(h4 + h1, 1);
  h1 = spread(h1);
  h2 = spread(h2);
  h3 = spread(h3);
  h4 = spread(h4);
  h1 = Math.imul(h1 + h2 + h3 + h4, 1);
  h2 = Math.imul(h2 + h1, 1);
  h3 = Math.imul(h3 + h1, 1);
  h4 = Math.imul(h4 + h1, 1);
  into[0] = h1;
  into[1] = h2;
  into[2] = h3;
  into[3] = h4;
};

export const hashText = (hash: Uint32Array): string => {
  let written = "";
  for (let word = 0; word < HASH_WORDS; word += 1) {
    written += (hash[word] ?? 0)
      .toString(HEX_RADIX)
      .padStart(HEX_PER_WORD, "0");
  }
  return written;
};
