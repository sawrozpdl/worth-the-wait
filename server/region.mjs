// The EU, EEA and UK are closed for the test: collecting who someone wants to date there brings legal
// duties this stage is not set up for (docs/PLAN.md). Applies to new people; a member who travels keeps access.
import { cfg } from './config.mjs';

const CLOSED = new Set(('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE '
  + 'IS LI NO GB UK EU '
  + 'GF GP MQ YT RE MF AX GI').split(' ')); // parts of the EU, or Gibraltar, that have their own code

/** `header` reads one request header. COUNTRY_HEADER must be one the host itself sets and overwrites, or a
 *  visitor could write their own. With it set, a missing or unknown country counts as closed. */
export function regionClosed(header) {
  const name = cfg().countryHeader;
  if (!name) return false;
  const code = String(header(name) || '').split(',')[0].trim().toUpperCase();
  return !/^[A-Z]{2}$/.test(code) || code === 'XX' || code === 'ZZ' || CLOSED.has(code);
}
