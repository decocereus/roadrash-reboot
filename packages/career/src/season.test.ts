import { describe, expect, it } from "vitest";

import type { Placing } from "./outcome.ts";
import { boardOrder, scoreRace, seasonBoard } from "./season.ts";
import { blankSeason, byRacer, newCareer, racerIds } from "./state.ts";
import type { RacerId } from "./state.ts";

const placingsOf = (
  order: readonly (readonly [RacerId, Placing["fate"]])[]
): Placing[] =>
  order.map(([racer, fate], at) => ({
    bikeId: "ostra-sesta-600",
    fate,
    finishTick: -1,
    metresLeft: 0,
    place: at + 1,
    racer,
  }));

describe("the season board", () => {
  it("ranks by points, then wins, then best finish of the season, then the catalogue", () => {
    const first = scoreRace(
      byRacer(() => blankSeason),
      placingsOf([
        ["player", "finished"],
        ["moose-kowalczyk", "finished"],
        ["juno-kade", "finished"],
        ["dee-santangelo", "finished"],
      ])
    );
    const second = scoreRace(
      first,
      placingsOf([
        ["player", "finished"],
        ["juno-kade", "finished"],
        ["dee-santangelo", "finished"],
        ["moose-kowalczyk", "busted"],
      ])
    );
    const board = seasonBoard({ ...newCareer(4), season: second });
    expect(board.slice(0, 5)).toStrictEqual([
      { points: 8, racer: "player", rank: 1, wins: 2 },
      { points: 5, racer: "juno-kade", rank: 2, wins: 0 },
      { points: 3, racer: "moose-kowalczyk", rank: 3, wins: 0 },
      { points: 3, racer: "dee-santangelo", rank: 4, wins: 0 },
      { points: 0, racer: "ruth-ann-bixby", rank: 5, wins: 0 },
    ]);
    expect([
      second["moose-kowalczyk"].bestPlace,
      second["dee-santangelo"].bestPlace,
      second["ruth-ann-bixby"].bestPlace,
    ]).toStrictEqual([2, 3, null]);
    const order = boardOrder(second);
    expect(
      racerIds.every((id) => order(id, id) === 0) &&
        board.every(
          (entry, index) =>
            index === 0 ||
            order(board[index - 1]?.racer ?? entry.racer, entry.racer) < 0
        )
    ).toBeTruthy();
  });
});
