import * as Option from "effect/Option";

import { encodeRoomMessage } from "./messages.ts";
import { encodeQueueMessage } from "./queue-messages.ts";

interface GateRule {
  readonly binding: string;
  readonly limit: number;
  readonly namespaceId: number;
  readonly period: 10 | 60;
}

export const gateRules = {
  open: { binding: "GATE_OPEN", limit: 6, namespaceId: 26_110, period: 60 },
  queue: { binding: "GATE_QUEUE", limit: 20, namespaceId: 26_111, period: 60 },
  seat: { binding: "GATE_SEAT", limit: 60, namespaceId: 26_112, period: 60 },
} as const satisfies Record<string, GateRule>;

export type Gate = keyof typeof gateRules;

export const ROOM_LIMITED = encodeRoomMessage({
  kind: "refused",
  reason: "limited",
});

export const QUEUE_LIMITED = encodeQueueMessage({
  kind: "refused",
  reason: "limited",
});

const IPV6_GROUPS = 8;
const IPV6_NETWORK_GROUPS = 4;
const IPV4_MAPPED = /^::ffff:(?<v4>\d+\.\d+\.\d+\.\d+)$/iu;

const groupsOf = (part: string): readonly string[] =>
  part === "" ? [] : part.split(":");

const expandIpv6 = (address: string): readonly string[] => {
  const [head = "", tail] = address.toLowerCase().split("::");
  const front = groupsOf(head);
  const back = tail === undefined ? [] : groupsOf(tail);
  const zeros = Array.from(
    { length: Math.max(0, IPV6_GROUPS - front.length - back.length) },
    () => "0"
  );
  return [...front, ...zeros, ...back]
    .slice(0, IPV6_GROUPS)
    .map((group) => group.replace(/^0+(?=.)/u, ""));
};

const isLoopback = (address: string): boolean => {
  if (address === "::1" || address.startsWith("127.")) {
    return true;
  }
  if (!address.includes(":")) {
    return false;
  }
  const groups = expandIpv6(address);
  return (
    groups.length === IPV6_GROUPS &&
    groups.slice(0, IPV6_GROUPS - 1).every((group) => group === "0") &&
    groups[IPV6_GROUPS - 1] === "1"
  );
};

const ipv6Network = (address: string): string =>
  expandIpv6(address).slice(0, IPV6_NETWORK_GROUPS).join(":");

export const gatedClient = (
  edgeAddress: Option.Option<string>
): Option.Option<string> =>
  edgeAddress.pipe(
    Option.map((address) => {
      const mapped = IPV4_MAPPED.exec(address)?.groups?.v4;
      return mapped ?? address;
    }),
    Option.filter((address) => !isLoopback(address)),
    Option.map((address) =>
      address.includes(":") ? `${ipv6Network(address)}::/64` : address
    )
  );
