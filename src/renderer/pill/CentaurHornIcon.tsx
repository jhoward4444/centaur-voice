import React from 'react';

export interface CentaurHornIconProps {
  size?: number;
  showWaves?: boolean;
  className?: string;
}

/**
 * Bold monochrome Centaur war-horn silhouette angled toward the right so live
 * waveforms sit directly in front of the bell as visual sound output.
 */
export const CentaurHornIcon: React.FC<CentaurHornIconProps> = ({
  size = 18,
  showWaves = false,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    {/* Mouthpiece + bold sweeping horn body flaring cleanly toward the right */}
    <path
      d="M2.2 14.3c0-.7.5-1.2 1.1-1.3l.9-.1c3.8-.3 7.2-1.9 10.1-5.1.5-.5 1.3-.4 1.6.2l3.1 6.7c.3.7-.1 1.5-.9 1.6-4.3.7-8.7.6-12.8-.2l-1.9-.4c-.7-.1-1.2-.7-1.2-1.4Z"
      fill="currentColor"
    />
    {/* Bell opening rim facing directly toward the waveform output */}
    <ellipse
      cx="16.6"
      cy="11.6"
      rx="1.9"
      ry="4.2"
      transform="rotate(-24 16.6 11.6)"
      fill="#0f0f12"
      stroke="currentColor"
      strokeWidth="1.6"
    />
    {showWaves && (
      <>
        <path
          d="M19.8 8.3a4.6 4.6 0 0 1 1.1 5.4"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <path
          d="M21.8 6.4a7.4 7.4 0 0 1 1.5 8.8"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </>
    )}
  </svg>
);
