import React, { useState, useMemo, useRef } from 'react';
import { Container, Row, Col, Form, Badge } from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useApp, GENDER_OPTIONS, THEME_OPTIONS } from '../context/AppContext';
import { PRODUCTS, PRODUCT_CATEGORIES, getProductsByIds } from '../data/products';
import { BAG_COLORS, getBagColorById } from '../data/bagColors';
import { buildShareUrl, encodeBagToParam } from '../utils/bagShare';
import MakeupBagIcon from '../components/MakeupBagIcon';

function ThemeIcon({ mode }) {
  if (mode === 'light') {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    );
  }
  if (mode === 'dark') {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}

export default function ProfilePage() {
  const {
    profile,
    profileIcon,
    updateProfile,
    bags,
    addBag,
    updateBag,
    deleteBag,
    language,
    setLanguage,
    supportedLanguages,
    themePreference,
    setThemePreference,
    resolvedTheme,
    t,
    getProductName,
    getCategoryLabel,
    getFinishLabel,
    getBagColorName,
  } = useApp();
  const navigate = useNavigate();

  // Profile form state
  const [usernameInput, setUsernameInput] = useState(profile.username);
  const [bioInput, setBioInput] = useState(profile.bio);
  const [profileSavedToast, setProfileSavedToast] = useState(false);

  // Bag creator / editor state
  const bagBuilderRef = useRef(null);
  const [editingBagId, setEditingBagId] = useState(null);
  const [bagName, setBagName] = useState('');
  const [selectedColorId, setSelectedColorId] = useState(BAG_COLORS[0].id);
  const [selectedProductIds, setSelectedProductIds] = useState([]);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [bagFormError, setBagFormError] = useState('');
  const [bagNoticeKey, setBagNoticeKey] = useState('');

  // Share feedback state
  const [copiedBagId, setCopiedBagId] = useState(null);
  const [fallbackShareLink, setFallbackShareLink] = useState('');

  const filteredProducts = useMemo(() => {
    if (categoryFilter === 'all') return PRODUCTS;
    return PRODUCTS.filter((p) => p.category === categoryFilter);
  }, [categoryFilter]);

  const selectedColor = getBagColorById(selectedColorId);
  const selectedColorLabel = getBagColorName(selectedColor.id);

  const handleSaveProfile = (e) => {
    e.preventDefault();
    updateProfile({
      username: usernameInput,
      bio: bioInput,
    });
    setProfileSavedToast(true);
    setTimeout(() => setProfileSavedToast(false), 2400);
  };

  const handleGenderChange = (genderId) => {
    updateProfile({ gender: genderId });
  };

  const toggleProduct = (productId) => {
    setBagFormError('');
    setSelectedProductIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };

  const isBagEditable = (bag) =>
    Boolean(bag.isUserCreated) ||
    (!bag.isSharedImport && !bag.id.startsWith('bag-sample-') && bag.creator !== 'MakeAPP');

  const handleStartEditBag = (bag) => {
    setEditingBagId(bag.id);
    setBagName(bag.name);
    setSelectedColorId(bag.colorId);
    setSelectedProductIds([...bag.productIds]);
    setBagFormError('');
    setBagNoticeKey('');
    setTimeout(() => {
      bagBuilderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const handleCancelEdit = () => {
    setEditingBagId(null);
    setBagName('');
    setSelectedColorId(BAG_COLORS[0].id);
    setSelectedProductIds([]);
    setBagFormError('');
  };

  const handleDeleteBag = (bagId) => {
    deleteBag(bagId);
    if (editingBagId === bagId) {
      handleCancelEdit();
    }
  };

  const handleCreateOrUpdateBag = (e) => {
    e.preventDefault();
    if (!bagName.trim()) {
      setBagFormError(t('profile.errNoBagName'));
      return;
    }
    if (selectedProductIds.length === 0) {
      setBagFormError(t('profile.errNoProducts'));
      return;
    }

    if (editingBagId) {
      updateBag(editingBagId, {
        name: bagName.trim(),
        colorId: selectedColorId,
        productIds: selectedProductIds,
      });
      setEditingBagId(null);
      setBagNoticeKey('profile.bagUpdatedNotice');
    } else {
      addBag({
        name: bagName.trim(),
        colorId: selectedColorId,
        productIds: selectedProductIds,
        creator: profile.username,
      });
      setBagNoticeKey('profile.bagCreatedNotice');
    }

    setBagName('');
    setSelectedProductIds([]);
    setBagFormError('');
    setTimeout(() => setBagNoticeKey(''), 2800);
  };

  const handleShareBag = async (bag) => {
    const shareUrl = buildShareUrl(bag);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedBagId(bag.id);
      setFallbackShareLink('');
      setTimeout(() => {
        setCopiedBagId((cur) => (cur === bag.id ? null : cur));
      }, 2800);
    } catch {
      setFallbackShareLink(shareUrl);
      setCopiedBagId(bag.id);
    }
  };

  const handlePreviewSharedBag = (bag) => {
    const param = encodeBagToParam(bag);
    navigate(`/demo?bag=${param}`);
  };

  return (
    <div className="py-4 py-md-5">
      <Container>
        {/* Header */}
        <div className="mb-4">
          <span className="hero-kicker mb-2">{t('profile.kicker')}</span>
          <h1 className="h2 fw-bold mt-2 mb-1">{t('profile.title')}</h1>
          <p className="text-muted small mb-0">{t('profile.subtitle')}</p>
        </div>

        <Row className="g-4">
          {/* LEFT COLUMN: Profile Details, Gender, Appearance/Language, Saved Bags */}
          <Col xs={12} lg={4}>
            <div className="ma-card p-4 mb-4">
              <div className="d-flex flex-column align-items-center text-center mb-4">
                <motion.div
                  key={profile.gender}
                  initial={{ scale: 0.85, opacity: 0.4 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 22 }}
                  className="p-2 rounded-circle mb-3"
                  style={{
                    background: '#f5edf0',
                    border: '3px solid rgba(220, 88, 135, 0.35)',
                    width: 104,
                    height: 104,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <img
                    src={profileIcon}
                    alt={profile.username}
                    style={{ width: 78, height: 78, objectFit: 'contain' }}
                  />
                </motion.div>
                <h2 className="h5 fw-bold mb-1">{profile.username}</h2>
                <p className="small text-muted mb-0">
                  {profile.bio?.trim() || t('profile.defaultBio')}
                </p>
              </div>

              <Form onSubmit={handleSaveProfile}>
                <Form.Group className="mb-3" controlId="profileUsername">
                  <Form.Label className="small fw-bold">{t('profile.usernameLabel')}</Form.Label>
                  <Form.Control
                    type="text"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    placeholder={t('profile.usernamePlaceholder')}
                    maxLength={40}
                    className="rounded-3"
                  />
                </Form.Group>

                <Form.Group className="mb-3" controlId="profileBio">
                  <Form.Label className="small fw-bold">{t('profile.bioLabel')}</Form.Label>
                  <Form.Control
                    as="textarea"
                    rows={2}
                    value={bioInput}
                    onChange={(e) => setBioInput(e.target.value)}
                    placeholder={t('profile.bioPlaceholder')}
                    maxLength={140}
                    className="rounded-3"
                  />
                </Form.Group>

                {/* Gender Setting (3 Options updating Profile + Navbar immediately) */}
                <Form.Group className="mb-4">
                  <Form.Label className="small fw-bold d-block mb-2">
                    {t('profile.genderLabel')}
                  </Form.Label>
                  <div className="d-flex flex-column gap-2">
                    {GENDER_OPTIONS.map((option) => {
                      const active = profile.gender === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => handleGenderChange(option.id)}
                          className={`profile-product-card ${active ? 'selected' : ''}`}
                        >
                          <span
                            className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0"
                            style={{ width: 34, height: 34, background: '#f5edf0', padding: 3 }}
                          >
                            <img
                              src={option.iconPath}
                              alt={t(option.labelKey)}
                              style={{ width: 28, height: 28, objectFit: 'contain' }}
                            />
                          </span>
                          <div className="flex-grow-1">
                            <div className="small fw-bold">{t(option.labelKey)}</div>
                          </div>
                          <span
                            className="rounded-circle d-inline-flex align-items-center justify-content-center"
                            style={{
                              width: 20,
                              height: 20,
                              border: `2px solid ${active ? 'var(--ma-accent)' : 'var(--ma-border)'}`,
                              background: active ? 'var(--ma-accent)' : 'transparent',
                              color: '#fff',
                              fontSize: '0.7rem',
                            }}
                          >
                            {active ? '✓' : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </Form.Group>

                <button type="submit" className="btn btn-makeapp w-100">
                  {t('profile.saveProfile')}
                </button>

                <AnimatePresence>
                  {profileSavedToast && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="alert alert-success py-2 px-3 small text-center mt-3 mb-0 rounded-3"
                    >
                      {t('profile.profileSaved')}
                    </motion.div>
                  )}
                </AnimatePresence>
              </Form>
            </div>

            {/* Appearance (Auto/Light/Dark Theme) & Language (9 Languages) */}
            <div className="ma-card p-4 mb-4">
              <h3 className="h5 fw-bold mb-3">{t('profile.appearanceSection')}</h3>

              {/* Theme Switcher */}
              <div className="mb-3">
                <Form.Label className="small fw-bold d-block mb-2">
                  {t('profile.themeLabel')}
                </Form.Label>
                <div className="theme-pill-group">
                  {THEME_OPTIONS.map((opt) => {
                    const active = themePreference === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setThemePreference(opt.id)}
                        className={`theme-pill-btn ${active ? 'active' : ''}`}
                        aria-pressed={active}
                      >
                        <ThemeIcon mode={opt.id} />
                        <span className="text-center lh-sm">{t(opt.labelKey)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Language Selector (9 Languages, Default English) */}
              <Form.Group controlId="appLanguageSelect">
                <Form.Label className="small fw-bold d-block mb-2">
                  {t('profile.languageLabel')}
                </Form.Label>
                <Form.Select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="rounded-3 fw-semibold"
                >
                  {supportedLanguages.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}
                    </option>
                  ))}
                </Form.Select>
              </Form.Group>
            </div>

            {/* Saved Makeup Bags List */}
            <div className="ma-card p-4">
              <div className="d-flex align-items-center justify-content-between mb-3">
                <h3 className="h5 fw-bold mb-0">{t('profile.savedBagsTitle')}</h3>
                <Badge
                  bg={resolvedTheme === 'dark' ? 'dark' : 'light'}
                  text={resolvedTheme === 'dark' ? 'light' : 'dark'}
                  className="border rounded-pill px-2 py-1"
                >
                  {t('profile.bagCount', { count: bags.length })}
                </Badge>
              </div>

              {fallbackShareLink && (
                <div className="alert alert-info small p-2 rounded-3 mb-3">
                  <div className="fw-bold mb-1">{t('profile.shareLinkLabel')}</div>
                  <input
                    type="text"
                    readOnly
                    value={fallbackShareLink}
                    onFocus={(e) => e.target.select()}
                    className="form-control form-control-sm"
                  />
                </div>
              )}

              {bags.length === 0 ? (
                <p className="small text-muted mb-0">{t('profile.noBagsYet')}</p>
              ) : (
                <div className="d-flex flex-column gap-3">
                  {bags.map((bag) => {
                    const bagProducts = getProductsByIds(bag.productIds);
                    const isCopied = copiedBagId === bag.id;
                    const canEdit = isBagEditable(bag);
                    const isBeingEdited = editingBagId === bag.id;
                    return (
                      <div
                        key={bag.id}
                        className="ma-bag-card p-3"
                        style={
                          isBeingEdited
                            ? { borderColor: 'var(--ma-accent)', boxShadow: '0 0 0 2px var(--ma-accent-soft)' }
                            : undefined
                        }
                      >
                        <div className="d-flex align-items-center gap-3">
                          <MakeupBagIcon colorId={bag.colorId} size={36} withBadge />
                          <div className="flex-grow-1 min-w-0">
                            <div className="d-flex align-items-center gap-2">
                              <span className="fw-bold text-truncate">{bag.name}</span>
                              {isBeingEdited && (
                                <span
                                  className="badge rounded-pill flex-shrink-0"
                                  style={{ background: 'var(--ma-accent)', fontSize: '0.66rem' }}
                                >
                                  {t('profile.editingBadge')}
                                </span>
                              )}
                            </div>
                            <div className="small text-muted">
                              {t('profile.createdBy', { creator: bag.creator })} •{' '}
                              {t('profile.productCount', { count: bagProducts.length })}
                            </div>
                          </div>
                        </div>

                        {/* Swatches preview */}
                        <div className="d-flex flex-wrap gap-1 mt-2">
                          {bagProducts.slice(0, 8).map((p) => (
                            <span
                              key={p.id}
                              title={`${getProductName(p)} (${getCategoryLabel(p.category)})`}
                              style={{
                                width: 16,
                                height: 16,
                                borderRadius: '50%',
                                background: p.hexColor,
                                border: '1.5px solid #fff',
                                boxShadow: '0 1px 3px rgba(0,0,0,0.24)',
                                display: 'inline-block',
                              }}
                            />
                          ))}
                          {bagProducts.length > 8 && (
                            <span className="small text-muted ms-1">+{bagProducts.length - 8}</span>
                          )}
                        </div>

                        <div className="d-flex align-items-center gap-2 mt-3">
                          <div className="d-flex align-items-center gap-2 flex-grow-1 min-w-0">
                            <button
                              type="button"
                              onClick={() => handleShareBag(bag)}
                              className="btn btn-sm rounded-pill fw-semibold flex-grow-1 text-truncate"
                              style={{
                                flexBasis: 0,
                                background: isCopied ? '#1c7c63' : 'var(--ma-accent)',
                                color: '#fff',
                                border: 'none',
                              }}
                            >
                              {isCopied ? t('profile.linkCopied') : t('profile.shareButton')}
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleStartEditBag(bag)}
                                className="btn btn-sm rounded-pill fw-semibold flex-grow-1 text-truncate"
                                style={{
                                  flexBasis: 0,
                                  background: isBeingEdited
                                    ? 'var(--ma-accent-dark)'
                                    : 'var(--ma-surface-soft)',
                                  color: isBeingEdited ? '#fff' : 'var(--ma-ink)',
                                  border: '1.5px solid var(--ma-accent)',
                                }}
                              >
                                {t('profile.editButton')}
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handlePreviewSharedBag(bag)}
                            className="btn btn-sm btn-outline-secondary rounded-pill fw-semibold flex-shrink-0"
                          >
                            {t('profile.tryButton')}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteBag(bag.id)}
                            className="btn btn-sm btn-outline-danger rounded-pill flex-shrink-0"
                            aria-label={`${bag.name} - ${t('profile.deleteButton')}`}
                          >
                            {t('profile.deleteButton')}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Col>

          {/* RIGHT COLUMN: Makeup Bag Creator / Editor */}
          <Col xs={12} lg={8} ref={bagBuilderRef}>
            <div className="ma-card p-4">
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
                <div>
                  <h2 className="h4 fw-bold mb-1">
                    {editingBagId ? t('profile.editBagTitle') : t('profile.createBagTitle')}
                  </h2>
                  <p className="small text-muted mb-0">
                    {editingBagId ? t('profile.editBagSubtitle') : t('profile.createBagSubtitle')}
                  </p>
                </div>

                {/* Live Bag Icon Preview */}
                <div
                  className="d-flex align-items-center gap-3 px-3 py-2 rounded-4"
                  style={{
                    background: 'var(--ma-surface-soft)',
                    border: '1px solid var(--ma-border)',
                  }}
                >
                  <MakeupBagIcon colorId={selectedColorId} size={40} withBadge />
                  <div>
                    <div className="small fw-bold">{bagName.trim() || t('profile.bagPreview')}</div>
                    <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                      {t('profile.colorLabel', { color: selectedColorLabel })} •{' '}
                      {t('profile.productCount', { count: selectedProductIds.length })}
                    </div>
                  </div>
                </div>
              </div>

              <Form onSubmit={handleCreateOrUpdateBag}>
                <Row className="g-3 mb-4">
                  <Col xs={12} md={6}>
                    <Form.Group controlId="bagNameInput">
                      <Form.Label className="small fw-bold">{t('profile.bagNameLabel')}</Form.Label>
                      <Form.Control
                        type="text"
                        value={bagName}
                        onChange={(e) => {
                          setBagName(e.target.value);
                          setBagFormError('');
                        }}
                        placeholder={t('profile.bagNamePlaceholder')}
                        maxLength={60}
                        className="rounded-3"
                      />
                    </Form.Group>
                  </Col>

                  {/* Strictly 12 Fixed Colors */}
                  <Col xs={12}>
                    <Form.Label className="small fw-bold d-block mb-2">
                      {t('profile.bagColorSelectLabel')} —{' '}
                      <span style={{ color: 'var(--ma-accent-text)' }}>{selectedColorLabel}</span>
                    </Form.Label>
                    <div className="d-flex flex-wrap gap-2 align-items-center">
                      {BAG_COLORS.map((color) => {
                        const isSelected = selectedColorId === color.id;
                        const colorLabel = getBagColorName(color.id);
                        return (
                          <button
                            key={color.id}
                            type="button"
                            onClick={() => setSelectedColorId(color.id)}
                            className={`bag-color-swatch ${isSelected ? 'selected' : ''}`}
                            style={{ backgroundColor: color.hex }}
                            title={colorLabel}
                            aria-label={colorLabel}
                            aria-pressed={isSelected}
                          />
                        );
                      })}
                    </div>
                  </Col>
                </Row>

                {/* Product Picker from all 30 Products */}
                <div className="mb-3">
                  <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                    <div className="small fw-bold">
                      {t('profile.selectProductsLabel', {
                        selected: selectedProductIds.length,
                        total: PRODUCTS.length,
                      })}
                    </div>
                    <div className="d-flex flex-wrap gap-1">
                      {PRODUCT_CATEGORIES.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setCategoryFilter(cat.id)}
                          className={`btn btn-sm rounded-pill px-3 ${
                            categoryFilter === cat.id
                              ? resolvedTheme === 'dark'
                                ? 'btn-light'
                                : 'btn-dark'
                              : 'btn-outline-secondary'
                          }`}
                          style={{ fontSize: '0.78rem' }}
                        >
                          {getCategoryLabel(cat.id)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <Row className="g-2" style={{ maxHeight: 420, overflowY: 'auto', paddingRight: 4 }}>
                    {filteredProducts.map((product) => {
                      const isSelected = selectedProductIds.includes(product.id);
                      const prodName = getProductName(product);
                      return (
                        <Col xs={12} sm={6} xl={4} key={product.id}>
                          <button
                            type="button"
                            onClick={() => toggleProduct(product.id)}
                            className={`profile-product-card h-100 ${isSelected ? 'selected' : ''}`}
                          >
                            <span
                              className={`product-swatch-dot finish-${product.finish}`}
                              style={{
                                backgroundColor: product.hexColor,
                                width: 34,
                                height: 34,
                                borderColor: '#ffffff',
                                boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
                              }}
                            />
                            <div className="flex-grow-1 min-w-0">
                              <div className="small fw-bold text-truncate">{prodName}</div>
                              <div className="text-muted text-truncate" style={{ fontSize: '0.72rem' }}>
                                {getCategoryLabel(product.category)} • {getFinishLabel(product.finish)}
                              </div>
                            </div>
                            <span
                              className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0"
                              style={{
                                width: 20,
                                height: 20,
                                border: `2px solid ${isSelected ? 'var(--ma-accent)' : 'var(--ma-border)'}`,
                                background: isSelected ? 'var(--ma-accent)' : 'transparent',
                                color: '#fff',
                                fontSize: '0.7rem',
                              }}
                            >
                              {isSelected ? '✓' : ''}
                            </span>
                          </button>
                        </Col>
                      );
                    })}
                  </Row>
                </div>

                {bagFormError && (
                  <div className="alert alert-danger py-2 px-3 small rounded-3 mt-3 mb-0">
                    {bagFormError}
                  </div>
                )}

                <AnimatePresence>
                  {bagNoticeKey && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="alert alert-success py-2 px-3 small rounded-3 mt-3 mb-0"
                    >
                      {t(bagNoticeKey)}
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-4">
                  <div className="d-flex gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedProductIds([])}
                      disabled={selectedProductIds.length === 0}
                      className="btn btn-makeapp-outline btn-sm px-3"
                    >
                      {t('profile.clearSelection')}
                    </button>
                    {editingBagId && (
                      <button
                        type="button"
                        onClick={handleCancelEdit}
                        className="btn btn-outline-secondary btn-sm rounded-pill px-3 fw-semibold"
                      >
                        {t('profile.cancelEdit')}
                      </button>
                    )}
                  </div>
                  <button type="submit" className="btn btn-makeapp px-4">
                    {editingBagId ? t('profile.updateBagButton') : t('profile.saveBagButton')}
                  </button>
                </div>
              </Form>
            </div>
          </Col>
        </Row>
      </Container>
    </div>
  );
}
