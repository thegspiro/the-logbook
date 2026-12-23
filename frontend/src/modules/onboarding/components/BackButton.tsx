/**
 * BackButton Component
 *
 * Reusable back button for onboarding flow
 * Used on every step; the first step's returns to the welcome screen
 */

import React from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft } from 'lucide-react';

interface BackButtonProps {
  /**
   * Optional specific path to navigate to
   * If not provided, uses navigate(-1) for browser back
   */
  to?: string;

  /**
   * Optional className for custom styling
   */
  className?: string;

  /**
   * Optional label text (defaults to "Back")
   */
  label?: string;
}

export const BackButton: React.FC<BackButtonProps> = ({ to, className = '', label = 'Back' }) => {
  const navigate = useNavigate();

  const handleClick = () => {
    if (to) {
      void navigate(to);
    } else {
      void navigate(-1);
    }
  };

  return (
    <button
      onClick={handleClick}
      className={`btn-md text-theme-text-secondary hover:text-theme-text-primary border-theme-input-border hover:border-theme-surface-border inline-flex items-center border bg-transparent font-medium transition-all duration-300 ${className}`}
    >
      <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );
};
