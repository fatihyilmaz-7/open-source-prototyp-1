import React from 'react';
import { getBagColorById } from '../data/bagColors';
import { useApp } from '../context/AppContext';

/**
 * Renders the Flaticon make-up_9645669 icon dynamically tinted to any of the
 * 12 fixed bag colors using CSS mask-image so the exact hex color is preserved.
 */
export default function MakeupBagIcon({
  colorId,
  hex,
  size = 44,
  withBadge = false,
  onDark = false,
  className = '',
}) {
  const { resolvedTheme, getBagColorName } = useApp();
  const colorObj = getBagColorById(colorId);
  const fillHex = hex || colorObj.hex;
  const effectiveDark = onDark || resolvedTheme === 'dark';

  const isVeryDark =
    fillHex.toLowerCase() === '#23222a' || fillHex.toLowerCase() === '#1f345b';

  const maskElement = (
    <span
      className="makeup-bag-mask"
      role="img"
      aria-label={getBagColorName(colorObj.id)}
      style={{
        width: size,
        height: size,
        backgroundColor: fillHex,
        filter:
          effectiveDark && isVeryDark
            ? 'drop-shadow(0 0 2px rgba(255,255,255,0.7))'
            : 'drop-shadow(0 4px 8px rgba(0,0,0,0.16))',
      }}
    />
  );

  if (!withBadge) {
    return (
      <span
        className={`d-inline-flex align-items-center justify-content-center ${className}`}
        style={{ width: size, height: size }}
      >
        {maskElement}
      </span>
    );
  }

  return (
    <span
      className={`makeup-bag-badge ${className}`}
      style={{
        width: Math.round(size * 1.48),
        height: Math.round(size * 1.48),
        background: effectiveDark
          ? isVeryDark
            ? 'rgba(255, 255, 255, 0.9)'
            : 'rgba(255, 255, 255, 0.13)'
          : `${fillHex}1A`,
        border: `1.5px solid ${effectiveDark ? 'rgba(255,255,255,0.2)' : `${fillHex}44`}`,
      }}
    >
      {maskElement}
    </span>
  );
}
