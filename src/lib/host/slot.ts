import { isLoopbackIp } from "@/lib/host/trusted";

export type RemoteSeat = { id: string; seen: number };

/** Any number of remote browsers. Each keeps its own cookie; none of them locks the others out. */
export function rememberSeat(seats: RemoteSeat[], now: number, id: string, ttlMs: number): RemoteSeat[] {
  const live = seats.filter((seat) => seat.id !== id && now - seat.seen < ttlMs);
  return [{ id, seen: now }, ...live].slice(0, 48);
}

export function hasSeat(seats: RemoteSeat[], now: number, id: string | undefined, ttlMs: number): boolean {
  if (!id) return false;
  return seats.some((seat) => seat.id === id && now - seat.seen < ttlMs);
}

/** 127.0.0.0/8, ::1 and localhost, including ::ffff:127.0.0.1, [::1] and zone ids. */
export function isLoopback(ip: string | undefined): boolean {
  return isLoopbackIp(ip);
}
