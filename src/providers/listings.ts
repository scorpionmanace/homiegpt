import type { Home, ListingType } from '../core/types.js';

export interface Area {
  city?: string;
  state?: string;
  zip?: string;
}

export interface AreaListings {
  homes: Home[];
  /** Homes the source says exist, when that is more than we loaded. */
  total_available: number;
  fetched_at: string;
  sample: boolean;
  source: string;
}

export interface ListingProvider {
  load(area: Area, type: ListingType): Promise<AreaListings>;
  /** What is known about one address, or null. Never implies the home is available. */
  record(address: string): Promise<Home | null>;
}

/** An error whose message is safe and useful to show the assistant. */
export class UserFacingError extends Error {}

export function describeArea(area: Area): string {
  return area.zip ?? `${area.city}, ${area.state}`;
}
