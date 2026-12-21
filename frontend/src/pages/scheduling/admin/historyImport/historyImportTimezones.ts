/**
 * How a shift history import names a time zone.
 *
 * Files are read only in the department's zone (owner decision, 2026-12-20),
 * so nothing offers a choice of zone any more; the screens only name it.
 */

export const zoneLabel = (zone: string): string => zone.replace(/_/g, ' ');
