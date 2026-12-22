import type { FeatureEntry } from "./feature-map.ts";
import { platformFeatures } from "./platform-features.ts";
import { playerFeatures } from "./player-features.ts";
import { repoFeatures } from "./repo-features.ts";
import { roadFeatures } from "./road-features.ts";
import { roomFeatures } from "./room-features.ts";
import { screenFeatures } from "./screen-features.ts";
import { sessionFeatures } from "./session-features.ts";

export const features: readonly FeatureEntry[] = [
  ...playerFeatures,
  ...screenFeatures,
  ...roadFeatures,
  ...platformFeatures,
  ...repoFeatures,
  ...roomFeatures,
  ...sessionFeatures,
];
