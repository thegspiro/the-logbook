/**
 * The credit GeoNames asks for where its ZIP code data is used (CC BY 4.0: a
 * link to www.geonames.org is enough). It stands on the screens that show the
 * data rather than in the app footer (owner, 2026-12-29), so a new screen that
 * shows a city, state or map point looked up from a ZIP code needs one too.
 */

import React from 'react';

const GeoNamesCredit: React.FC = () => (
  <a
    href="https://www.geonames.org"
    target="_blank"
    rel="noopener noreferrer"
    className="focus-visible:ring-theme-focus-ring touch:min-h-11 inline-flex items-center underline focus-visible:ring-2 focus-visible:outline-none"
  >
    GeoNames
  </a>
);

export default GeoNamesCredit;
