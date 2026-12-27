import type { Services } from '../core/types.js';

/** Runs `work`, but gives up waiting after `ms`. The work itself goes on, so its answer is cached for the next try. */
async function within<T>(ms: number, work: () => Promise<T>): Promise<T> {
  const late = new Error('took too long');
  if (ms <= 0) throw late;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alarm = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(late), ms)));
  try {
    return await Promise.race([work(), alarm]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The same services, all sharing one deadline. A lookup that misses it fails like any other, so its need becomes
 * unknown and the rest of the answer still arrives. Without this, one hanging service would hold up everything.
 */
export function withDeadline(services: Services, ms: number): Services {
  const end = Date.now() + ms;
  const left = () => end - Date.now();
  const { geocoder, places, routing, flood, fire } = services;
  return {
    geocoder: { source: geocoder.source, locate: (address) => within(left(), () => geocoder.locate(address)) },
    places: { source: places.source, find: (category, box) => within(left(), () => places.find(category, box)) },
    routing: { source: routing.source, driveMinutes: (origins, to) => within(left(), () => routing.driveMinutes(origins, to)) },
    flood: { source: flood.source, zone: (home) => within(left(), () => flood.zone(home)) },
    fire: { source: fire.source, zone: (home) => within(left(), () => fire.zone(home)) },
  };
}
