import React from 'react';
import { Container, Row, Col } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import MakeupBagIcon from '../components/MakeupBagIcon';
import { useApp } from '../context/AppContext';

export default function HomePage() {
  const { t } = useApp();

  return (
    <section
      className="hero-section py-4 py-md-5 d-flex align-items-center"
      style={{ minHeight: 'calc(100vh - 180px)' }}
    >
      <Container className="py-2 py-md-4">
        <Row className="align-items-center g-4 g-lg-5">
          {/* Brush Image Column (Left on Desktop, Top on Mobile) */}
          <Col xs={12} md={5} className="text-center">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55 }}
              className="hero-visual-card d-flex flex-column align-items-center justify-content-center"
            >
              <img
                src="/assets/icons/brush_15300603.png"
                alt="MakeAPP"
                className="hero-brush-img"
              />
              <div className="d-flex align-items-center gap-2 mt-4">
                <MakeupBagIcon colorId="gul-kurusu" size={26} />
                <MakeupBagIcon colorId="mercan" size={26} />
                <MakeupBagIcon colorId="lavanta" size={26} />
                <MakeupBagIcon colorId="zumrut" size={26} />
              </div>
              <span className="small text-muted fw-semibold mt-2">
                {t('home.visualStats')}
              </span>
            </motion.div>
          </Col>

          {/* Intro Copy Column (Right on Desktop, Bottom on Mobile) */}
          <Col xs={12} md={7} className="text-center text-md-start">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.1 }}
            >
              <span className="hero-kicker mb-3">
                <span>✨</span>
                <span>{t('home.kicker')}</span>
              </span>

              <h1 className="display-5 fw-bold mt-2 mb-3" style={{ letterSpacing: '-0.03em' }}>
                {t('home.heroTitleStart')}
                <span className="font-editorial fst-italic" style={{ color: 'var(--ma-accent)' }}>
                  {t('home.heroTitleAccent')}
                </span>
              </h1>

              <p className="lead text-muted mb-3" style={{ fontSize: '1.05rem', lineHeight: 1.7 }}>
                {t('home.heroDesc')}
              </p>

              {/* Vision Callout */}
              <div
                className="rounded-4 p-3 mb-4 text-start"
                style={{
                  background: 'var(--ma-surface-soft)',
                  border: '1px solid var(--ma-border)',
                }}
              >
                <div
                  className="small fw-bold text-uppercase mb-1"
                  style={{ color: 'var(--ma-accent-text)', letterSpacing: '0.05em', fontSize: '0.75rem' }}
                >
                  {t('home.visionLabel')}
                </div>
                <p className="small text-muted mb-0" style={{ lineHeight: 1.65 }}>
                  {t('home.visionDesc')}
                </p>
              </div>

              {/* Primary CTA directly opening Demo-Camera */}
              <div className="d-flex flex-column flex-sm-row align-items-center justify-content-center justify-content-md-start gap-3">
                <Link
                  to="/demo"
                  className="btn btn-makeapp btn-lg px-4 py-3 d-inline-flex align-items-center justify-content-center gap-2 w-100 w-sm-auto"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                    <circle cx="12" cy="13" r="4" />
                  </svg>
                  <span>{t('home.ctaDemo')}</span>
                </Link>

                <Link
                  to="/profile"
                  className="btn btn-makeapp-outline btn-lg px-4 py-3 w-100 w-sm-auto"
                >
                  {t('home.ctaCreateBag')}
                </Link>
              </div>
            </motion.div>
          </Col>
        </Row>
      </Container>
    </section>
  );
}
