import React from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { Container } from 'react-bootstrap';
import { useApp } from '../context/AppContext';

function HomeSvg({ active }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill={active ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 10.5L12 3l9 7.5" />
      <path d="M5 9.5V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1V9.5" />
    </svg>
  );
}

function CameraSvg({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

function BrandWordmark({ size = '1.5rem' }) {
  return (
    <Link to="/" className="makeapp-brand" style={{ fontSize: size }}>
      <span>Make</span>
      <span className="makeapp-brand-accent">APP</span>
    </Link>
  );
}

export default function Layout({ children }) {
  const { profile, profileIcon, t } = useApp();
  const location = useLocation();
  const isDemoRoute = location.pathname === '/demo';

  return (
    <div className="app-shell">
      {/* Desktop Top Navbar (>= 768px) */}
      <header className="desktop-navbar sticky-top d-none d-md-flex align-items-center">
        <Container className="d-flex align-items-center justify-content-between">
          <div className="d-flex align-items-center gap-4">
            <BrandWordmark size="1.6rem" />
            <nav className="d-flex align-items-center gap-2" aria-label="Main navigation">
              <NavLink
                to="/"
                end
                className={({ isActive }) => `desktop-nav-pill ${isActive ? 'active' : ''}`}
              >
                {({ isActive }) => (
                  <>
                    <HomeSvg active={isActive} />
                    <span>{t('nav.home')}</span>
                  </>
                )}
              </NavLink>

              <NavLink
                to="/demo"
                className={({ isActive }) => `desktop-nav-pill ${isActive ? 'active' : ''}`}
              >
                <CameraSvg size={19} />
                <span>{t('nav.demo')}</span>
              </NavLink>

              <NavLink
                to="/profile"
                className={({ isActive }) => `desktop-nav-pill ${isActive ? 'active' : ''}`}
              >
                {({ isActive }) => (
                  <>
                    <img
                      src={profileIcon}
                      alt={profile.username}
                      className={`nav-avatar-img ${isActive ? 'active-ring' : ''}`}
                    />
                    <span>{t('nav.profile')}</span>
                  </>
                )}
              </NavLink>
            </nav>
          </div>

          <div className="d-flex align-items-center gap-3">
            <Link
              to="/profile"
              className="text-decoration-none d-inline-flex align-items-center gap-2 px-3 py-1 rounded-pill"
              style={{
                background: 'var(--ma-surface-soft)',
                color: 'var(--ma-ink)',
                fontSize: '0.85rem',
                fontWeight: 600,
              }}
            >
              <img src={profileIcon} alt={profile.username} className="nav-avatar-img" />
              <span className="text-truncate" style={{ maxWidth: 130 }}>
                {profile.username}
              </span>
            </Link>
            <Link to="/demo" className="btn btn-makeapp btn-sm px-3 py-2" style={{ fontSize: '0.85rem' }}>
              {t('nav.tryNow')}
            </Link>
          </div>
        </Container>
      </header>

      {/* Mobile Top Bar (< 768px): Centered MakeAPP Logo */}
      <header className={`mobile-topbar d-md-none ${isDemoRoute ? 'mobile-topbar-dark' : ''}`}>
        <BrandWordmark size="1.45rem" />
      </header>

      {/* Main Content */}
      <main className={`app-main ${isDemoRoute ? 'is-demo-route' : ''}`}>{children}</main>

      {/* Footer: Visible on Desktop everywhere, and on Mobile for Home & Profile with safe clearance above bottom navbar */}
      <footer className={`ma-footer ${isDemoRoute ? 'd-none d-md-block' : ''}`}>
        <Container>
          <div className="row align-items-center gy-3">
            <div className="col-md-4 text-center text-md-start">
              <div className="fw-extrabold fs-5 text-white">
                Make<span style={{ color: '#f48eb0' }}>APP</span>
              </div>
              <div className="small opacity-75 mt-1">{t('footer.tagline')}</div>
            </div>
            <div className="col-md-4 text-center">
              <div className="d-inline-flex gap-3 small fw-semibold">
                <Link to="/">{t('nav.home')}</Link>
                <Link to="/demo">{t('nav.demo')}</Link>
                <Link to="/profile">{t('nav.profile')}</Link>
              </div>
            </div>
            <div className="col-md-4 text-center text-md-end small opacity-75">
              <span>{t('footer.copyright', { year: new Date().getFullYear() })}</span>
            </div>
          </div>
        </Container>
      </footer>

      {/* Mobile Fixed Bottom Navbar (< 768px — Social Media Style) */}
      <nav
        className={`mobile-bottom-nav fixed-bottom d-flex d-md-none align-items-center justify-content-around ${
          isDemoRoute ? 'mobile-bottom-dark' : ''
        }`}
        aria-label="Mobile navigation"
      >
        {/* Far Left: Home */}
        <NavLink
          to="/"
          end
          className={({ isActive }) => `mobile-nav-item ${isActive ? 'active' : ''}`}
        >
          {({ isActive }) => (
            <>
              <HomeSvg active={isActive} />
              <span>{t('nav.home')}</span>
            </>
          )}
        </NavLink>

        {/* Center: Demo-Camera */}
        <NavLink
          to="/demo"
          className={({ isActive }) => `mobile-nav-item ${isActive ? 'active' : ''}`}
        >
          <span className="mobile-camera-badge">
            <CameraSvg size={22} />
          </span>
          <span>{t('nav.demo')}</span>
        </NavLink>

        {/* Far Right: Profile (Dynamic gender icon) */}
        <NavLink
          to="/profile"
          className={({ isActive }) => `mobile-nav-item ${isActive ? 'active' : ''}`}
        >
          {({ isActive }) => (
            <>
              <img
                src={profileIcon}
                alt={t('nav.profile')}
                className={`nav-avatar-img ${isActive ? 'active-ring' : ''}`}
              />
              <span>{t('nav.profile')}</span>
            </>
          )}
        </NavLink>
      </nav>
    </div>
  );
}
