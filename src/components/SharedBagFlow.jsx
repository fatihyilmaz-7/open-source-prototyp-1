import React, { useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import MakeupBagIcon from './MakeupBagIcon';
import { getBagColorById } from '../data/bagColors';
import { getProductsByIds } from '../data/products';
import { useApp } from '../context/AppContext';

export default function SharedBagFlow({
  sharedBag,
  targetIconRef,
  onBagArrived,
  onDismiss,
}) {
  const { t, resolvedTheme, getProductName, getCategoryLabel, getBagColorName } = useApp();
  const modalBagIconRef = useRef(null);
  const [flyState, setFlyState] = useState(null);
  const [modalVisible, setModalVisible] = useState(true);

  if (!sharedBag) return null;

  const colorObj = getBagColorById(sharedBag.colorId);
  const colorLabel = getBagColorName(colorObj.id);
  const products = getProductsByIds(sharedBag.productIds);

  const handleTryBagClick = () => {
    const srcRect = modalBagIconRef.current?.getBoundingClientRect();
    const dstRect = targetIconRef?.current?.getBoundingClientRect();

    const startX = srcRect ? srcRect.left + srcRect.width / 2 : window.innerWidth / 2;
    const startY = srcRect ? srcRect.top + srcRect.height / 2 : window.innerHeight / 2 - 40;
    const endX = dstRect ? dstRect.left + dstRect.width / 2 : 56;
    const endY = dstRect ? dstRect.top + dstRect.height / 2 : window.innerHeight - 120;

    setModalVisible(false);
    setFlyState({
      startX,
      startY,
      endX,
      endY,
      bag: sharedBag,
    });
  };

  return (
    <>
      <AnimatePresence>
        {modalVisible && (
          <motion.div
            key="shared-bag-modal-backdrop"
            className="shared-bag-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.24 }}
          >
            <motion.div
              className="shared-bag-modal-card"
              initial={{ scale: 0.84, opacity: 0, y: 24 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 26 }}
            >
              <button
                type="button"
                onClick={onDismiss}
                aria-label={t('sharedModal.closeAria')}
                className="btn-close position-absolute"
                style={{ top: 18, right: 18 }}
              />

              <span
                className="badge rounded-pill px-3 py-2 mb-3"
                style={{
                  background: resolvedTheme === 'dark' ? 'var(--ma-accent-soft)' : `${colorObj.hex}1F`,
                  color:
                    resolvedTheme === 'dark'
                      ? 'var(--ma-accent-text)'
                      : colorObj.hex === '#23222A'
                        ? '#23222A'
                        : colorObj.hex,
                  fontWeight: 700,
                  fontSize: '0.76rem',
                }}
              >
                {t('sharedModal.badge')}
              </span>

              {/* Center: Colored Makeup Bag Icon */}
              <div className="d-flex justify-content-center my-2">
                <div ref={modalBagIconRef} className="d-inline-flex">
                  <MakeupBagIcon colorId={sharedBag.colorId} size={86} withBadge />
                </div>
              </div>

              {/* Below: Bag Name */}
              <h2 className="h3 fw-bold mt-3 mb-1" style={{ letterSpacing: '-0.02em' }}>
                {sharedBag.name}
              </h2>

              {/* Below that: Creator Name */}
              <p className="text-muted fw-semibold mb-3" style={{ fontSize: '0.95rem' }}>
                {t('sharedModal.createdBy')}{' '}
                <span style={{ color: 'var(--ma-ink)' }}>{sharedBag.creator}</span>
              </p>

              {/* Compact Product Preview */}
              <div
                className="rounded-4 p-2 mb-4"
                style={{
                  background: 'var(--ma-surface-soft)',
                  border: '1px solid var(--ma-border)',
                }}
              >
                <div className="d-flex justify-content-center flex-wrap gap-2 mb-1">
                  {products.slice(0, 8).map((p) => (
                    <span
                      key={p.id}
                      title={`${getProductName(p)} (${getCategoryLabel(p.category)})`}
                      className={`product-swatch-dot finish-${p.finish}`}
                      style={{
                        width: 22,
                        height: 22,
                        backgroundColor: p.hexColor,
                        borderColor: '#ffffff',
                        boxShadow: '0 2px 6px rgba(0,0,0,0.18)',
                      }}
                    />
                  ))}
                </div>
                <div className="text-muted" style={{ fontSize: '0.78rem' }}>
                  {t('sharedModal.summary', { count: products.length, color: colorLabel })}
                </div>
              </div>

              {/* Bottom: XL-sized CTA Button */}
              <button
                type="button"
                onClick={handleTryBagClick}
                className="btn-try-bag-xl"
              >
                {t('sharedModal.tryBagCta')}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Flying Bag Icon shrinking from screen center to left-side target icon */}
      {flyState && (
        <motion.div
          key="flying-bag-clone"
          style={{
            position: 'fixed',
            left: 0,
            top: 0,
            zIndex: 2100,
            pointerEvents: 'none',
            width: 96,
            height: 96,
            marginLeft: -48,
            marginTop: -48,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          initial={{
            x: flyState.startX,
            y: flyState.startY,
            scale: 1.05,
            rotate: 0,
            opacity: 1,
          }}
          animate={{
            x: [
              flyState.startX,
              (flyState.startX + flyState.endX) * 0.45,
              flyState.endX,
            ],
            y: [
              flyState.startY,
              Math.min(flyState.startY, flyState.endY) - 65,
              flyState.endY,
            ],
            scale: [1.05, 0.72, 0.28],
            rotate: [0, -16, 12],
            opacity: [1, 1, 0.85],
          }}
          transition={{
            duration: 0.76,
            ease: [0.22, 0.68, 0.35, 1.0],
          }}
          onAnimationComplete={() => {
            const arrivedBag = flyState.bag;
            setFlyState(null);
            onBagArrived(arrivedBag);
          }}
        >
          <MakeupBagIcon colorId={flyState.bag.colorId} size={84} withBadge />
        </motion.div>
      )}
    </>
  );
}
