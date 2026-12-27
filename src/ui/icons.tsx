import type { ReactNode } from 'react';

/** Simple line icons on a 20 by 20 grid. Always shown beside a word, so they are hidden from screen readers. */
const PATHS: Record<string, string> = {
  price: 'M10 3v14M13.5 6.2C12.8 5.2 11.5 4.7 10 4.7c-2 0-3.5.9-3.5 2.5 0 3.6 7.2 1.9 7.2 5.5 0 1.6-1.6 2.6-3.7 2.6-1.7 0-3.1-.6-3.8-1.7',
  bedrooms: 'M2.5 16V5M2.5 13.5h15V16M17.5 13.5v-2.5a2 2 0 0 0-2-2H8v4.5M5.3 10.5h.1',
  bathrooms: 'M2.5 10.5h15v1.5a4 4 0 0 1-4 4h-7a4 4 0 0 1-4-4zM5 10.5V5a1.8 1.8 0 0 1 3.5-.6M6 16l-.7 1.5M14 16l.7 1.5',
  square_feet: 'M3 7.5V3h4.5M17 12.5V17h-4.5M3.5 3.5l5 5M16.5 16.5l-5-5',
  year_built: 'M3.5 5h13v12h-13zM3.5 8.5h13M7 3v3.5M13 3v3.5',
  home: 'M3 9.5L10 3.5l7 6M5 8.5V16.5h10V8.5M8.5 16.5v-4.5h3v4.5',
  pool: 'M2.5 15c1.9 1.5 3.1 1.5 5 0s3.1-1.5 5 0 3.1 1.5 5 0M7 12V5a1.7 1.7 0 0 1 3.4 0M13 12V5a1.7 1.7 0 0 1 3.4 0M7 8.5h6',
  cooling: 'M10 2.5v15M3.5 6.2l13 7.6M16.5 6.2l-13 7.6',
  supermarket: 'M2 3.5h2.3l2 9h8.7l1.8-6.5H5M7.5 16.5h.1M14 16.5h.1',
  park: 'M10 17.5V11M10 2.5l5 8.5H5zM6.5 17.5h7',
  school: 'M10 4L1.5 8l8.5 4 8.5-4zM5 10v4c2.8 2.2 7.2 2.2 10 0v-4',
  transit_stop: 'M4.5 3.5h11v11h-11zM4.5 9.5h11M7 12h.1M13 12h.1M6.5 14.5V17M13.5 14.5V17',
  cafe: 'M3.5 7h10v5a4 4 0 0 1-4 4h-2a4 4 0 0 1-4-4zM13.5 8.5h1.5a2 2 0 0 1 0 4h-1.5M7 2.5v2M10 2.5v2',
  gym: 'M6.5 10h7M4.5 5.5h2v9h-2zM13.5 5.5h2v9h-2zM2.5 8v4M17.5 8v4',
  medical: 'M3.5 3.5h13v13h-13zM10 6.5v7M6.5 10h7',
  commute: 'M3 14.5V10l1.8-4.5h10.4L17 10v4.5zM3 10h14M6 12.3h.1M14 12.3h.1M5 14.5v2M15 14.5v2',
  flood_zone: 'M2.5 8c1.9 1.5 3.1 1.5 5 0s3.1-1.5 5 0 3.1 1.5 5 0M2.5 13c1.9 1.5 3.1 1.5 5 0s3.1-1.5 5 0 3.1 1.5 5 0',
  fire_zone: 'M10 2.5c.5 3 4.5 4.8 4.5 9a4.5 4.5 0 0 1-9 0c0-1.8.9-3 1.9-4 .3 1.2.9 1.8 1.5 2C8.7 7 9 4.5 10 2.5z',
  unverifiable: 'M3 3.5h6.5l7.5 7.5-6 6L3.5 9.5zM6.5 6.5h.1',
  question: 'M3 4h14v9.5H9.5L6 16.5v-3H3zM7 8.8h.1M10 8.8h.1M13 8.8h.1',
  listing: 'M11.5 3.5H16.5V8.5M16.5 3.5l-7.5 7.5M8 5H3.5v11.5H15V12',
  street: 'M10 6.2a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6M10 8.5c-1.8 0-2.5 1-2.5 2.5V13H8.5v4.5h3V13h1V11c0-1.5-.7-2.5-2.5-2.5',
  map: 'M10 17.5c3.5-3.8 5.3-6.6 5.3-9a5.3 5.3 0 0 0-10.6 0c0 2.4 1.8 5.2 5.3 9M10 10.3a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6',
  chevron: 'M5.5 8l4.5 4.5L14.5 8',
};
const SAME: Record<string, string> = {
  distance: 'map', hoa_fee: 'price', lot_square_feet: 'square_feet', days_on_market: 'year_built', property_type: 'home', garage: 'commute', fireplace: 'fire_zone', pharmacy: 'medical', hospital: 'medical',
};

export function Icon({ name }: { name: string }): ReactNode {
  return (
    <svg className="topic" viewBox="0 0 20 20" aria-hidden="true">
      <path d={PATHS[SAME[name] ?? name] ?? PATHS.unverifiable} />
    </svg>
  );
}
