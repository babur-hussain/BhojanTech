import React, { useMemo } from 'react';
import { BarcodeFormat, EncodeHintType, QRCodeWriter } from '@zxing/library';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  className?: string;
  ariaLabel?: string;
}

/**
 * Local inline SVG QR code renderer backed by @zxing/library.
 * Never transmits signed pairing tokens to third-party QR services.
 */
export default function QrCodeSvg({
  value,
  size = 128,
  className = '',
  ariaLabel = 'Counter printer pairing QR code',
}: QrCodeSvgProps) {
  const matrix = useMemo(() => {
    const payload = String(value || '').trim();
    if (!payload) return null;
    try {
      const writer = new QRCodeWriter();
      const hints = new Map<EncodeHintType, unknown>([[EncodeHintType.MARGIN, 1]]);
      return writer.encode(payload, BarcodeFormat.QR_CODE, size, size, hints);
    } catch {
      return null;
    }
  }, [value, size]);

  if (!matrix) return null;

  const width = matrix.getWidth();
  const height = matrix.getHeight();
  const paths: string[] = [];

  for (let y = 0; y < height; y++) {
    let runStart = -1;
    for (let x = 0; x <= width; x++) {
      const dark = x < width && matrix.get(x, y);
      if (dark && runStart === -1) {
        runStart = x;
      } else if (!dark && runStart !== -1) {
        paths.push(`M${runStart},${y}h${x - runStart}v1h-${x - runStart}z`);
        runStart = -1;
      }
    }
  }

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={size}
      height={size}
      className={className}
      role="img"
      aria-label={ariaLabel}
    >
      <rect width={width} height={height} fill="#ffffff" />
      <path d={paths.join('')} fill="#1D1D1F" shapeRendering="crispEdges" />
    </svg>
  );
}
