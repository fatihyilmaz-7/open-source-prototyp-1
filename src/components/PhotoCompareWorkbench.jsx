import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { FilesetResolver, FaceLandmarker } from '@mediapipe/tasks-vision';
import {
  renderLegacyMakeupOverlay,
  renderNewMakeupOverlay,
  extractLegacyLipMaskCanvas,
  drawStudioDemoPortrait,
} from '../utils/makeupRenderer';
import { LIP_ENGINE_CONFIG } from '../engine/lip/config';
import {
  DEBUG_VIEW_MODES,
  renderDebugDiagnostics,
  computeFnv1aHash,
  computePixelDiff,
  computeLandmarkDiff,
} from '../utils/lipDiagnostics';

const MAX_PHOTO_DIM = 960;

/**
 * Faz 0 Measurement Workbench:
 * - Runs MediaPipe FaceLandmarker in deterministic IMAGE mode (100% local on-device).
 * - Renders Legacy (Baseline) and New engines side-by-side on the exact same photo.
 * - Supports ?debug=1 inspection modes (Normal, Mask, Luma, Spec, Points),
 *   2x determinism verification (KAPI 0), and local Baseline PNG + JSON export.
 */
export default function PhotoCompareWorkbench({
  activeProducts,
  slotIntensities,
  debugMode,
  debugView,
  onDebugViewChange,
}) {
  const fileInputRef = useRef(null);
  const imageLandmarkerRef = useRef(null);
  const sourceCanvasRef = useRef(null);
  const legacyCanvasRef = useRef(null);
  const newCanvasRef = useRef(null);

  const [landmarkerState, setLandmarkerState] = useState('loading'); // loading | ready | error
  const [activeDelegate, setActiveDelegate] = useState('...');
  const [photoName, setPhotoName] = useState('');
  const [photoDims, setPhotoDims] = useState(null);
  const [isStudioSample, setIsStudioSample] = useState(false);
  const [landmarks, setLandmarks] = useState(null);
  const [faceMeta, setFaceMeta] = useState({ blendshapes: null, matrix: null });
  const [faceError, setFaceError] = useState('');

  const [metrics, setMetrics] = useState(null);
  const [determinismReport, setDeterminismReport] = useState(null);
  const [testingDeterminism, setTestingDeterminism] = useState(false);

  // Faz 3: ?lipdebug=1 / ?debug=1 altında canlı config kaydırıcıları (null = finish varsayılanı)
  const lipDebugActive =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('lipdebug') === '1';
  const [tuning, setTuning] = useState({
    coverage: null,
    glossPower: null,
    guidedFilterEps: LIP_ENGINE_CONFIG.guidedFilter.eps,
    detailPreserve: null,
    chromaSaturationKeep: LIP_ENGINE_CONFIG.antiSticker.chromaSaturationKeep,
  });
  const activeFinishKey =
    activeProducts.lip?.category === 'parlatici'
      ? 'parlatici'
      : activeProducts.lip?.finish || 'saten';
  const finishDefaults = LIP_ENGINE_CONFIG.finishes[activeFinishKey] || LIP_ENGINE_CONFIG.finishes.saten;
  const effectiveConfigOverride = useMemo(
    () => ({
      coverage: tuning.coverage ?? finishDefaults.coverage,
      glossPower: tuning.glossPower ?? finishDefaults.glossPower,
      guidedFilterEps: tuning.guidedFilterEps,
      detailPreserve: tuning.detailPreserve ?? finishDefaults.detailPreserve,
      chromaSaturationKeep: tuning.chromaSaturationKeep,
    }),
    [tuning, finishDefaults]
  );

  // Initialize MediaPipe FaceLandmarker strictly in IMAGE mode using local assets
  useEffect(() => {
    let cancelled = false;

    async function initImageLandmarker() {
      setLandmarkerState('loading');
      try {
        const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
        let instance;
        let delegateUsed = 'GPU';
        try {
          instance = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: '/mediapipe/face_landmarker.task',
              delegate: 'GPU',
            },
            runningMode: 'IMAGE',
            numFaces: 1,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          });
        } catch (gpuErr) {
          console.warn('[Faz 0 IMAGE] GPU delegate failed, falling back to local CPU model:', gpuErr);
          delegateUsed = 'CPU';
          instance = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: '/mediapipe/face_landmarker.task',
              delegate: 'CPU',
            },
            runningMode: 'IMAGE',
            numFaces: 1,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          });
        }

        if (cancelled) {
          instance.close();
          return;
        }
        imageLandmarkerRef.current = instance;
        setActiveDelegate(delegateUsed);
        setLandmarkerState('ready');
      } catch (err) {
        if (!cancelled) {
          console.error('[Faz 0 IMAGE] Landmarker failed:', err);
          setLandmarkerState('error');
        }
      }
    }

    initImageLandmarker();

    return () => {
      cancelled = true;
      if (imageLandmarkerRef.current) {
        try {
          imageLandmarkerRef.current.close();
        } catch {
          // ignore
        }
        imageLandmarkerRef.current = null;
      }
    };
  }, []);

  // Re-render side-by-side canvases whenever photo, landmarks, products, intensities, or debugView change
  const renderComparison = useCallback(() => {
    const srcCanvas = sourceCanvasRef.current;
    const legacyCanvas = legacyCanvasRef.current;
    const newCanvas = newCanvasRef.current;
    if (!srcCanvas || !legacyCanvas || !newCanvas || !photoDims) return;

    const { w, h } = photoDims;
    if (legacyCanvas.width !== w || legacyCanvas.height !== h) {
      legacyCanvas.width = w;
      legacyCanvas.height = h;
    }
    if (newCanvas.width !== w || newCanvas.height !== h) {
      newCanvas.width = w;
      newCanvas.height = h;
    }

    const lctx = legacyCanvas.getContext('2d');
    const nctx = newCanvas.getContext('2d');

    // Render Legacy (Baseline)
    const t0 = performance.now();
    lctx.clearRect(0, 0, w, h);
    lctx.drawImage(srcCanvas, 0, 0, w, h);
    if (landmarks) {
      renderLegacyMakeupOverlay(lctx, landmarks, activeProducts, w, h, {
        mirror: false,
        slotIntensities,
      });
    }
    const legacyRenderMs = performance.now() - t0;

    // Render New (Faz 0 = same baseline until Faz 1/2)
    const t1 = performance.now();
    nctx.clearRect(0, 0, w, h);
    nctx.drawImage(srcCanvas, 0, 0, w, h);
    if (landmarks) {
      renderNewMakeupOverlay(nctx, landmarks, activeProducts, w, h, {
        still: true,
        lipDebug: lipDebugActive,
        mirror: false,
        slotIntensities,
        blendshapes: faceMeta.blendshapes,
        transformationMatrix: faceMeta.matrix,
        configOverride: debugMode || lipDebugActive ? effectiveConfigOverride : null,
      });
    }
    const newRenderMs = performance.now() - t1;

    // Compute diagnostic stats (and draw debug views when ?debug=1 + non-normal view selected)
    let lipStats = null;
    if (landmarks) {
      const legacyMask = extractLegacyLipMaskCanvas(landmarks, w, h, false);
      const effectiveMode = debugMode ? debugView : 'normal';
      lipStats = renderDebugDiagnostics(lctx, {
        mode: effectiveMode,
        sourceCanvas: srcCanvas,
        maskCanvas: legacyMask,
        landmarks,
        width: w,
        height: h,
        mirror: false,
      });
      if (effectiveMode !== 'normal') {
        renderDebugDiagnostics(nctx, {
          mode: effectiveMode,
          sourceCanvas: srcCanvas,
          maskCanvas: legacyMask,
          landmarks,
          width: w,
          height: h,
          mirror: false,
        });
      }
    }

    const legacyBytes = lctx.getImageData(0, 0, w, h).data;
    const legacyHash = computeFnv1aHash(legacyBytes);

    setMetrics((prev) => ({
      ...(prev || {}),
      legacyRenderMs,
      newRenderMs,
      legacyHash,
      lipStats,
    }));
  }, [
    photoDims,
    landmarks,
    faceMeta,
    activeProducts,
    slotIntensities,
    debugMode,
    debugView,
    lipDebugActive,
    effectiveConfigOverride,
  ]);

  useEffect(() => {
    renderComparison();
  }, [renderComparison]);

  // Process uploaded image file locally in MediaPipe IMAGE mode
  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDeterminismReport(null);
    setFaceError('');
    setIsStudioSample(false);
    setPhotoName(file.name.replace(/\.[^.]+$/, ''));

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);

      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      const maxSide = Math.max(w, h);
      if (maxSide > MAX_PHOTO_DIM) {
        const ratio = MAX_PHOTO_DIM / maxSide;
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }

      if (!sourceCanvasRef.current) {
        sourceCanvasRef.current = document.createElement('canvas');
      }
      const src = sourceCanvasRef.current;
      src.width = w;
      src.height = h;
      const sctx = src.getContext('2d');
      sctx.clearRect(0, 0, w, h);
      sctx.drawImage(img, 0, 0, w, h);

      setPhotoDims({ w, h });

      if (imageLandmarkerRef.current) {
        const dt0 = performance.now();
        const res = imageLandmarkerRef.current.detect(src);
        const detectMs = performance.now() - dt0;
        const face = res?.faceLandmarks?.[0] || null;
        const blendshapes = res?.faceBlendshapes?.[0]?.categories || null;
        const matrix = res?.facialTransformationMatrixes?.[0]?.data || null;
        if (!face) {
          setLandmarks(null);
          setFaceMeta({ blendshapes: null, matrix: null });
          setFaceError('Bu fotoğrafta yüz tespit edilemedi.');
        } else {
          setLandmarks(face);
          setFaceMeta({ blendshapes, matrix });
          setMetrics((prev) => ({ ...(prev || {}), detectMs }));
        }
      } else {
        setFaceError('MediaPipe IMAGE modeli henüz hazır değil.');
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setFaceError('Fotoğraf okunamadı.');
    };
    img.src = url;
    e.target.value = '';
  };

  // Load deterministic static Studio snapshot for quick testing without personal file
  const handleLoadStudioSample = () => {
    setDeterminismReport(null);
    setFaceError('');
    setIsStudioSample(true);
    setPhotoName('studio-sample');

    const w = 540;
    const h = 720;
    if (!sourceCanvasRef.current) {
      sourceCanvasRef.current = document.createElement('canvas');
    }
    const src = sourceCanvasRef.current;
    src.width = w;
    src.height = h;
    const sctx = src.getContext('2d');
    const synthLm = drawStudioDemoPortrait(sctx, w, h, 0);

    setPhotoDims({ w, h });
    setLandmarks(synthLm);
    setFaceMeta({ blendshapes: null, matrix: null });
    setMetrics((prev) => ({ ...(prev || {}), detectMs: 0 }));
  };

  // KAPI 0: Run same image twice independently and verify bit-for-bit determinism
  const handleRunDeterminismTest = () => {
    const src = sourceCanvasRef.current;
    if (!src || !photoDims) return;

    setTestingDeterminism(true);
    try {
      const { w, h } = photoDims;

      let lm1 = landmarks;
      let lm2 = landmarks;
      let detectMs1 = 0;
      let detectMs2 = 0;

      if (!isStudioSample && imageLandmarkerRef.current) {
        const a0 = performance.now();
        lm1 = imageLandmarkerRef.current.detect(src)?.faceLandmarks?.[0] || null;
        detectMs1 = performance.now() - a0;

        const b0 = performance.now();
        lm2 = imageLandmarkerRef.current.detect(src)?.faceLandmarks?.[0] || null;
        detectMs2 = performance.now() - b0;
      }

      if (!lm1 || !lm2) {
        setDeterminismReport({
          pass: false,
          reason: 'Yüz noktaları iki koşuda üretilemedi.',
        });
        return;
      }

      const renderOnce = (lm) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const cctx = c.getContext('2d');
        cctx.drawImage(src, 0, 0, w, h);
        renderNewMakeupOverlay(cctx, lm, activeProducts, w, h, {
          still: true,
          mirror: false,
          slotIntensities,
          blendshapes: faceMeta.blendshapes,
          transformationMatrix: faceMeta.matrix,
        });
        return cctx.getImageData(0, 0, w, h).data;
      };

      const bytes1 = renderOnce(lm1);
      const bytes2 = renderOnce(lm2);
      const hash1 = computeFnv1aHash(bytes1);
      const hash2 = computeFnv1aHash(bytes2);
      const lmDiff = computeLandmarkDiff(lm1, lm2, w, h);
      const pxDiff = computePixelDiff(bytes1, bytes2);

      setDeterminismReport({
        pass: lmDiff.deterministic && pxDiff.deterministic && hash1 === hash2,
        hash1,
        hash2,
        maxLandmarkPxDiff: lmDiff.maxPxDiff,
        maxPixelDiff: pxDiff.maxAbsDiff,
        diffPixelCount: pxDiff.diffPixelCount,
        totalPixels: pxDiff.totalPixels,
        detectMs1,
        detectMs2,
      });
    } finally {
      setTestingDeterminism(false);
    }
  };

  // Export Legacy baseline PNG + diagnostic JSON locally (never uploaded)
  const handleSaveBaseline = () => {
    const legacyCanvas = legacyCanvasRef.current;
    if (!legacyCanvas || !photoDims) return;

    const lipId = activeProducts.lip?.id || 'none';
    const baseName = `${photoName || 'photo'}_baseline_${lipId}`;

    // 1. Download Legacy baseline PNG
    const pngLink = document.createElement('a');
    pngLink.href = legacyCanvas.toDataURL('image/png');
    pngLink.download = `${baseName}.png`;
    pngLink.click();

    // 2. Download JSON measurement record
    const report = {
      phase: 'faz-0-baseline',
      photoName: photoName || 'photo',
      isStudioSample,
      dimensions: photoDims,
      delegate: activeDelegate,
      activeProducts: {
        lip: activeProducts.lip?.id || null,
        allik: activeProducts.allik?.id || null,
        far: activeProducts.far?.id || null,
      },
      slotIntensities,
      metrics,
      determinism: determinismReport,
      timestamp: new Date().toISOString(),
    };

    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const jsonUrl = URL.createObjectURL(blob);
    const jsonLink = document.createElement('a');
    jsonLink.href = jsonUrl;
    jsonLink.download = `${baseName}.json`;
    jsonLink.click();
    setTimeout(() => URL.revokeObjectURL(jsonUrl), 1500);
  };

  return (
    <div className="photo-workbench-stage">
      {/* Hidden local file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="d-none"
      />

      {/* Workbench Top Action Bar */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 pt-2 pb-2 border-bottom border-secondary border-opacity-25">
        <div className="d-flex flex-wrap align-items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn btn-sm rounded-pill fw-bold"
            style={{ background: '#c04872', color: '#fff', border: 'none', fontSize: '0.76rem' }}
          >
            📁 Fotoğraf Yükle (IMAGE)
          </button>
          <button
            type="button"
            onClick={handleLoadStudioSample}
            className="demo-glass-btn py-1 px-2"
            style={{ fontSize: '0.73rem' }}
          >
            Demo Yüz
          </button>
          <span className="small text-white-50" style={{ fontSize: '0.7rem' }}>
            {landmarkerState === 'ready'
              ? `IMAGE: ${activeDelegate}`
              : landmarkerState === 'loading'
                ? 'Model yükleniyor...'
                : 'Model hatası'}
          </span>
        </div>

        {photoDims && (
          <div className="d-flex flex-wrap align-items-center gap-1">
            <button
              type="button"
              onClick={handleRunDeterminismTest}
              disabled={testingDeterminism}
              className="demo-glass-btn py-1 px-2"
              style={{ fontSize: '0.72rem' }}
            >
              2x Determinizm Testi
            </button>
            <button
              type="button"
              onClick={handleSaveBaseline}
              className="demo-glass-btn py-1 px-2"
              style={{ fontSize: '0.72rem', borderColor: 'rgba(244,142,176,0.55)' }}
            >
              Taban Kaydet (PNG+JSON)
            </button>
          </div>
        )}
      </div>

      {/* Debug View Selector when ?debug=1 */}
      {debugMode && (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 bg-black bg-opacity-50 border-bottom border-secondary border-opacity-25">
          <div className="d-flex flex-wrap gap-1">
            {DEBUG_VIEW_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onDebugViewChange(m.id)}
                className="border-0 rounded-pill px-2 py-1 fw-semibold"
                style={{
                  fontSize: '0.7rem',
                  background: debugView === m.id ? '#c04872' : 'rgba(255,255,255,0.12)',
                  color: '#fff',
                  cursor: 'pointer',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>

          {metrics && (
            <div className="font-monospace text-info" style={{ fontSize: '0.68rem' }}>
              det:{(metrics.detectMs ?? 0).toFixed(1)}ms | old:{(metrics.legacyRenderMs ?? 0).toFixed(1)}ms | new:{(metrics.newRenderMs ?? 0).toFixed(1)}ms
              {metrics.lipStats
                ? ` | Ym:${metrics.lipStats.Ym.toFixed(3)} p85:${metrics.lipStats.p85.toFixed(3)} p99:${metrics.lipStats.p99.toFixed(3)} (${metrics.lipStats.pixelCount}px)`
                : ''}
            </div>
          )}
        </div>
      )}

      {/* Faz 3 Canlı Config Kaydırıcıları (?lipdebug=1 veya ?debug=1) */}
      {(debugMode || lipDebugActive) && photoDims && (
        <div className="px-3 py-2 bg-black bg-opacity-50 border-bottom border-secondary border-opacity-25">
          <div className="d-flex align-items-center justify-content-between mb-1">
            <span className="font-monospace text-warning" style={{ fontSize: '0.68rem' }}>
              PBR / Guided Tuning ({activeFinishKey})
            </span>
            <button
              type="button"
              onClick={() =>
                setTuning({
                  coverage: null,
                  glossPower: null,
                  guidedFilterEps: LIP_ENGINE_CONFIG.guidedFilter.eps,
                  detailPreserve: null,
                  chromaSaturationKeep: LIP_ENGINE_CONFIG.antiSticker.chromaSaturationKeep,
                })
              }
              className="border-0 rounded-pill px-2 py-0 text-white"
              style={{ fontSize: '0.65rem', background: 'rgba(255,255,255,0.14)', cursor: 'pointer' }}
            >
              Sıfırla
            </button>
          </div>
          <div className="row g-2 font-monospace" style={{ fontSize: '0.66rem' }}>
            <div className="col-6 col-sm-3">
              <div className="d-flex justify-content-between">
                <span>coverage</span>
                <span>{effectiveConfigOverride.coverage.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min="0.15"
                max="0.98"
                step="0.02"
                value={effectiveConfigOverride.coverage}
                onChange={(e) => setTuning((p) => ({ ...p, coverage: parseFloat(e.target.value) }))}
                className="form-range"
              />
            </div>
            <div className="col-6 col-sm-3">
              <div className="d-flex justify-content-between">
                <span>glossPower</span>
                <span>{effectiveConfigOverride.glossPower.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min="0"
                max="1.2"
                step="0.02"
                value={effectiveConfigOverride.glossPower}
                onChange={(e) => setTuning((p) => ({ ...p, glossPower: parseFloat(e.target.value) }))}
                className="form-range"
              />
            </div>
            <div className="col-6 col-sm-3">
              <div className="d-flex justify-content-between">
                <span>gf.eps</span>
                <span>{effectiveConfigOverride.guidedFilterEps.toFixed(4)}</span>
              </div>
              <input
                type="range"
                min="0.0005"
                max="0.025"
                step="0.0005"
                value={effectiveConfigOverride.guidedFilterEps}
                onChange={(e) =>
                  setTuning((p) => ({ ...p, guidedFilterEps: parseFloat(e.target.value) }))
                }
                className="form-range"
              />
            </div>
            <div className="col-6 col-sm-3">
              <div className="d-flex justify-content-between">
                <span>detail</span>
                <span>{effectiveConfigOverride.detailPreserve.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min="0"
                max="1.2"
                step="0.05"
                value={effectiveConfigOverride.detailPreserve}
                onChange={(e) =>
                  setTuning((p) => ({ ...p, detailPreserve: parseFloat(e.target.value) }))
                }
                className="form-range"
              />
            </div>
          </div>
        </div>
      )}

      {/* Determinism Result Banner (KAPI 0) */}
      {determinismReport && (
        <div
          className="mx-3 mt-2 px-3 py-2 rounded-3 font-monospace"
          style={{
            fontSize: '0.72rem',
            background: determinismReport.pass
              ? 'rgba(28, 124, 99, 0.28)'
              : 'rgba(220, 53, 69, 0.28)',
            border: `1px solid ${determinismReport.pass ? '#3ee68a' : '#ff6b7a'}`,
            color: '#fff',
          }}
        >
          <strong>KAPI 0: {determinismReport.pass ? 'PASS' : 'FAIL'}</strong>{' '}
          {determinismReport.reason ? (
            <span>— {determinismReport.reason}</span>
          ) : (
            <span>
              | lmΔ: {determinismReport.maxLandmarkPxDiff.toFixed(4)}px | pxΔ:{' '}
              {determinismReport.maxPixelDiff} ({determinismReport.diffPixelCount}/
              {determinismReport.totalPixels}) | hash: {determinismReport.hash1} ==={' '}
              {determinismReport.hash2}
            </span>
          )}
        </div>
      )}

      {faceError && (
        <div className="mx-3 mt-2 alert alert-warning py-1 px-2 small mb-0">{faceError}</div>
      )}

      {/* Side-by-Side Comparison Area */}
      <div className="photo-compare-grid p-3">
        {!photoDims ? (
          <div className="d-flex flex-column align-items-center justify-content-center text-center text-white-50 h-100 py-5">
            <div className="fw-bold text-white mb-2">Fotoğraf Karşılaştırma Modu (Faz 0)</div>
            <p className="small mb-3" style={{ maxWidth: 320 }}>
              <code>test-images/</code> klasörünüzden bir fotoğraf yükleyin; görüntü cihazdan
              çıkmadan MediaPipe IMAGE modunda eski ve yeni motor yan yana çizilir.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn btn-makeapp btn-sm px-4"
            >
              Fotoğraf Seç
            </button>
          </div>
        ) : (
          <div className="row g-2 h-100 align-items-center">
            <div className="col-6 d-flex flex-column align-items-center">
              <div className="badge bg-dark border border-secondary mb-1" style={{ fontSize: '0.68rem' }}>
                Eski (Taban)
              </div>
              <canvas
                ref={legacyCanvasRef}
                className="w-100 rounded-3 border border-secondary border-opacity-50"
                style={{ maxHeight: 420, objectFit: 'contain', background: '#0b090e' }}
              />
            </div>
            <div className="col-6 d-flex flex-column align-items-center">
              <div
                className="badge border mb-1"
                style={{
                  fontSize: '0.68rem',
                  background: 'rgba(192, 72, 114, 0.35)',
                  borderColor: 'rgba(244, 142, 176, 0.5)',
                }}
              >
                Yeni (LipEngine)
              </div>
              <canvas
                ref={newCanvasRef}
                className="w-100 rounded-3 border border-secondary border-opacity-50"
                style={{ maxHeight: 420, objectFit: 'contain', background: '#0b090e' }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
