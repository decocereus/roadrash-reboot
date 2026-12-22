import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";
import { TaggedError as TaggedErrorClass } from "effect/Schema";

import { HOST_PHASES } from "./host-phase.ts";
import { ROOM_PHASES } from "./messages.ts";
import { SeatTallySchema } from "./notes.ts";
import { ROOM_ID_PATTERN } from "./room-id.ts";
import { RoomRuleSchema } from "./room-rule.ts";
import { SOCKET_ROLES } from "./socket-role.ts";

export class NotWebSocket extends TaggedErrorClass<NotWebSocket>()(
  "NotWebSocket",
  { message: Schema.String }
) {}

export const RoomIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(ROOM_ID_PATTERN)),
  Schema.brand("RoomId")
);

const RoomStatusSchema = Schema.Struct({
  build: Schema.String,
  catchUpWakes: Schema.Number,
  dropped: Schema.Number,
  hostPhase: Schema.Literals(HOST_PHASES),
  lagTicks: Schema.Number,
  names: Schema.Array(Schema.String),
  phase: Schema.Literals(ROOM_PHASES),
  raceId: Schema.NullOr(Schema.String),
  roles: Schema.Array(Schema.Literals(SOCKET_ROLES)),
  rule: RoomRuleSchema,
  seats: Schema.Array(SeatTallySchema),
  tick: Schema.Number,
  waiting: Schema.Number,
  wakes: Schema.Number,
  worstBehindTicks: Schema.Number,
});

export type RoomStatus = typeof RoomStatusSchema.Type;

const roomParams = { roomId: RoomIdSchema };

export const QueueApi = HttpApi.make("queue").add(
  HttpApiGroup.make("queue")
    .add(
      HttpApiEndpoint.get("queueStatus", "/queue", {
        success: Schema.Struct({
          build: Schema.String,
          waiting: Schema.Number,
        }),
      })
    )
    .add(
      HttpApiEndpoint.get("queueSeat", "/queue/seat", {
        error: NotWebSocket.pipe(HttpApiSchema.status(426)),
      })
    )
);

export const RoomApi = HttpApi.make("rooms").add(
  HttpApiGroup.make("rooms")
    .add(
      HttpApiEndpoint.get("status", "/rooms/:roomId", {
        params: roomParams,
        success: RoomStatusSchema,
      })
    )
    .add(
      HttpApiEndpoint.get("seat", "/rooms/:roomId/seat", {
        error: NotWebSocket.pipe(HttpApiSchema.status(426)),
        params: roomParams,
      })
    )
);
