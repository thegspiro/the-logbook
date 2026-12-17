/**
 * Page Transition Component (#44)
 *
 * Wraps page content with a subtle fade-in animation
 * when navigating between routes.
 *
 * It used to announce each page's heading as well. That moved to
 * RouteAnnouncer, mounted once beside the router, so the public and onboarding
 * pages that render without this layout are announced too and a signed-in
 * navigation is not read out twice by two live regions.
 */

import React, { ReactNode, useEffect, useState } from 'react';
import { useLocation } from 'react-router';

interface PageTransitionProps {
  children: ReactNode;
}

export const PageTransition: React.FC<PageTransitionProps> = ({ children }) => {
  const location = useLocation();
  const [displayedChildren, setDisplayedChildren] = useState(children);
  const [transitioning, setTransitioning] = useState(false);

  useEffect(() => {
    setTransitioning(true);
    setDisplayedChildren(children);
    // Reset the transition after a frame to trigger the animation
    const frame = requestAnimationFrame(() => setTransitioning(false));
    return () => cancelAnimationFrame(frame);
  }, [location.pathname, children]);

  return (
    <div
      data-page-layout="application"
      className={`transition-opacity duration-150 ease-in-out ${transitioning ? 'opacity-0' : 'opacity-100'}`}
    >
      {displayedChildren}
    </div>
  );
};
