/** Scheduling Administration: imported shift sign-ups with no recorded time. */

import React from 'react';
import SignupReviewList from '../../../components/signupReviews/SignupReviewList';
import { SignupReviewKind } from '../../../types/signupReview';

const SignupReviewsPage: React.FC = () => (
  <div className="py-6">
    <SignupReviewList kind={SignupReviewKind.SHIFT} />
  </div>
);

export default SignupReviewsPage;
