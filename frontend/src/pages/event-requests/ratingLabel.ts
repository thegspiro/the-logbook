/** "Rated 3 of 5", or without the scale when the feedback form sets none. */
export const ratingLabel = (rating: number | null, scale: number | null): string => {
  if (rating == null) return 'No rating';
  return scale ? `Rated ${rating} of ${scale}` : `Rated ${rating}`;
};
