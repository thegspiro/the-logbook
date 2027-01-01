import React from 'react';
import { QRCodeSVG } from 'qrcode.react';

interface StationCodeProps {
  value: string;
  label: string;
  /** Two codes share the screen. */
  half?: boolean;
}

export const StationCode: React.FC<StationCodeProps> = ({ value, label, half = false }) => (
  // White whatever the theme: a phone's camera needs the contrast.
  <div className={`rounded-xl bg-white shadow-lg ${half ? 'p-2' : 'p-4'}`}>
    <QRCodeSVG
      value={value}
      title={label}
      level="M"
      marginSize={2}
      className={half ? 'h-[min(36vh,34vw,24rem)] w-auto max-sm:h-[min(30vh,70vw)]' : 'h-[min(44vh,80vw,26rem)] w-auto'}
    />
  </div>
);
