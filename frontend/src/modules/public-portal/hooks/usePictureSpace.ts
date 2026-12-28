import { useEffect, useRef, useState, type RefObject } from 'react';

interface PictureSpace<T extends Element> {
  ref: RefObject<T | null>;
  /** The element's width, in pixels; 0 while it is not laid out. */
  width: number;
  /** Whether it has come near the screen yet. One that is not laid out has not. */
  seen: boolean;
}

/** How much room a picture has, and whether it is time to draw it. */
export function usePictureSpace<T extends Element>(): PictureSpace<T> {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const resizes = new ResizeObserver(measure);
    resizes.observe(element);
    const sightings = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: '200px' }
    );
    sightings.observe(element);
    return () => {
      resizes.disconnect();
      sightings.disconnect();
    };
  }, []);

  return { ref, width, seen };
}
