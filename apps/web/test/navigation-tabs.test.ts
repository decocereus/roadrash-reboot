import { launchRules } from "@racer/career/rules";
import { describe, expect, it } from "vitest";

import { firstQuickPick, planFor, rideEntry } from "../src/career/flow.ts";
import { barTabs, stepNavigation } from "../src/navigation.ts";
import {
  barAt,
  fresh,
  home,
  LEFT,
  openPanels,
  walk,
} from "./navigation-walk.ts";

describe("the bar's tabs", () => {
  it("opens Garage and Settings from every panel and keeps the panel under them", () => {
    for (const view of openPanels) {
      for (const tab of barTabs) {
        expect(
          stepNavigation(view, { kind: "tabbed", tab }).state
        ).toStrictEqual({ ...view, tab });
      }
    }
  });

  it("opens the Garage from the stand from every panel, and Esc puts the panel back", () => {
    for (const view of openPanels) {
      const walked = walk(view, { kind: "walkedUp", spot: "garage" });
      expect(walked.at).toStrictEqual({ ...view, tab: "garage" });
      expect(walked.effects).toStrictEqual([]);
      expect(walk(walked.at, LEFT).at).toStrictEqual(view);
    }
  });

  it("opens the Garage from the stand the same as the Garage tab", () => {
    for (const view of openPanels) {
      for (const tab of barTabs) {
        expect(
          stepNavigation({ ...view, tab }, { kind: "walkedUp", spot: "garage" })
            .state
        ).toStrictEqual(
          stepNavigation({ ...view, tab }, { kind: "tabbed", tab: "garage" })
            .state
        );
      }
    }
  });

  it("leaves Garage or Settings for the Race tab with the panel as it was", () => {
    for (const view of openPanels) {
      for (const tab of ["garage", "settings"] as const) {
        expect(walk({ ...view, tab }, LEFT).at).toStrictEqual(view);
      }
    }
  });
});

describe("Madrid showdown", () => {
  const entry = rideEntry("madrid", "slag-row", fresh, firstQuickPick, 14);
  const plan = planFor(launchRules, fresh, entry);

  it("returns to the invitation if the rider backs out at the door", () => {
    const invite = walk(home, { kind: "picked", panel: "madrid" }).at;
    expect(invite).toStrictEqual(barAt({ kind: "madrid" }));
    const door = walk(invite, { entry, kind: "ridePicked" }).at;
    expect(door).toStrictEqual(barAt({ entry, kind: "door" }));
    expect(walk(door, LEFT).at).toStrictEqual(invite);
    expect(walk(door, { kind: "raceBegun", plan }).trail).toStrictEqual([
      "race/riding",
    ]);
  });

  it("loans the Sette regardless of career progress", () => {
    expect(plan.mode).toBe("madrid");
    expect(plan.setup.player.bike.id).toBe("ostra-sette-750");
    expect(fresh.garage).not.toContain(plan.bikeId);
    expect(planFor(launchRules, null, entry).setup.field).toStrictEqual(
      plan.setup.field
    );
  });
});
