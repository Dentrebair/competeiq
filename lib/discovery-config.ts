/**
 * How many competitors discovery looks for, and how many it shows.
 *
 * Separate numbers on purpose. The search is built to find and keep up to
 * MAX_SUGGESTIONS, but the free tier only has room for two, so the screen shows
 * SHOWN_SUGGESTIONS. Raising the free-tier limit later is then a change to one
 * constant here, not a rewrite of the search.
 */

/** Most suggestions a search will gather and store. */
export const MAX_SUGGESTIONS = 8;

/** How many the UI shows for now. Never more than MAX_SUGGESTIONS. */
export const SHOWN_SUGGESTIONS = 2;

/** A search keeps going until it has found this many strong matches... */
export const MIN_STRONG_MATCHES = 3;

/** ...where "strong" means at least this percent. Weaker matches stay as a fallback, down to MIN_MATCH_PCT. */
export const STRONG_MATCH_PCT = 85;

/** How many searches a discovery will spend looking for enough strong matches. A round is about 45 seconds. */
export const MAX_SEARCH_ROUNDS = 3;
