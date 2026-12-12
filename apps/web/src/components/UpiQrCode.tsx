import React, { useMemo } from 'react';
import { BarcodeFormat, EncodeHintType, QRCodeWriter } from '@zxing/library';

interface UpiQrCodeProps {
  upiId: string;
  payeeName: string;
  amountINR?: number;
  size?: number;
  className?: string;
}

/**
 * Renders a crisp UPI QR code locally as an inline SVG using @zxing/library,
 * avoiding leaking UPI IDs or transaction amounts to external QR APIs.
 */
export const UpiQrCode: React.FC<UpiQrCodeProps> = ({
  upiId,
  payeeName,
  amountINR,
  size = 128,
  className = '',
}) => {
  const matrix = useMemo(() => {
    const cleanPa = encodeURIComponent(upiId.trim());
    const cleanPn = encodeURIComponent((payeeName || 'Restaurant').trim());
    const amountParam =
      typeof amountINR === 'number' && Number.isFinite(amountINR) && amountINR > 0
        ? `&am=${amountINR.toFixed(2)}`
        : '';
    const payload = `upi://pay?pa=${cleanPa}&pn=${cleanPn}${amountParam}&cu=INR`;

    try {
      const writer = new QRCodeWriter();
      const hints = new Map<EncodeHintType, unknown>([[EncodeHintType.MARGIN, 1]]);
      return writer.encode(payload, BarcodeFormat.QR_CODE, size, size, hints);
    } catch {
      return null;
    }
  }, [upiId, payeeName, amountINR, size]);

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
      aria-label={`UPI QR code for ${upiId}`}
    >
      <rect width={width} height={height} fill="#ffffff" />
      <path d={paths.join('')} fill="#000000" />
    </svg>
  );
};
