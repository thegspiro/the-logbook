/**
 * Link Shortener Module
 *
 * Short addresses on the department's own site (`/go/<code>`), with click
 * counts that store no visitor's address.
 */

export { getLinksRoutes } from './routes';
export { linksService } from './services/api';
export type { ShortLink, ShortLinkStats } from './types';
