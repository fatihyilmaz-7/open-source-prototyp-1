import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Container, Row, Col } from 'react-bootstrap';
import { motion, AnimatePresence, useAnimationControls } from 'framer-motion';
import { FilesetResolver, FaceLandmarker } from '@mediapipe/tasks-vision';
import { useApp } from '../context/AppContext';
import { PRODUCTS, PRODUCT_CATEGORIES, getProductsByIds } from '../data/products';
import { decodeBagFromParam, encodeBagToParam } from '../utils/bagShare';
import {
  renderMakeupOverlay,
  renderNewMakeupOverlay,
  drawStudioDemoPortrait,
  extractLegacyLipMaskCanvas,
  getLiveLipEngineDebug,
  resetLiveLipEngine,
} from '../utils/makeupRenderer';
import { OUTER, INNER } from '../engine/lip/geometry.js';
import { LIP_ENGINE_CONFIG } from '../engine/lip/config.js';
import { DEBUG_VIEW_MODES, renderDebugDiagnostics } from '../utils/lipDiagnostics';
import MakeupBagIcon from '../components/MakeupBagIcon';
import SharedBagFlow from '../components/SharedBagFlow';
import PhotoCompareWorkbench from '../components/PhotoCompareWorkbench';

function GearSvg() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function getMakeupSlot(category) {
  if (category === 'ruj' || category === 'parlatici') return 'lip';
  if (category === 'allik') return 'allik';
  if (category === 'far') return 'far';
  return 'lip';
}

const LIP_POINTS = new Set([...OUTER, ...INNER]);

/**
 * Velocity-adaptive landmark smoothing:
 * Eliminates micro-jitter when still (gluing makeup to skin) while staying
 * immediately responsive with zero lag when the user turns or tilts their head.
 */
function smoothFaceLandmarks(prev, next) {
  if (!prev || prev.length !== next.length) return next;
  const eyeScale = Math.max(
    0.04,
    Math.hypot(next[33].x - next[263].x, next[33].y - next[263].y)
  );
  // Sample key facial anchors (nose, lips, eye corners) to measure head velocity
  const anchors = [1, 33, 263, 61, 291, 13, 14];
  let motionSum = 0;
  for (let i = 0; i < anchors.length; i++) {
    const idx = anchors[i];
    motionSum += Math.hypot(next[idx].x - prev[idx].x, next[idx].y - prev[idx].y);
  }
  const normalizedMotion = (motionSum / anchors.length) / eyeScale;

  // Low velocity -> strong stabilization (0.35); rapid movement -> instant tracking (0.9)
  const alpha = Math.max(0.35, Math.min(0.92, 0.32 + normalizedMotion * 5.2));
  const inv = 1 - alpha;

  const smoothed = new Array(next.length);
  for (let i = 0; i < next.length; i++) {
    // Dudak noktaları ham kalır; LipEngine kendi One Euro filtresini uygular (çift gecikme olmasın)
    if (LIP_POINTS.has(i)) {
      smoothed[i] = next[i];
      continue;
    }
    smoothed[i] = {
      x: prev[i].x * inv + next[i].x * alpha,
      y: prev[i].y * inv + next[i].y * alpha,
      z: (prev[i].z || 0) * inv + (next[i].z || 0) * alpha,
    };
  }
  return smoothed;
}

export default function DemoCameraPage() {
  const {
    bags,
    addBag,
    deleteBag,
    t,
    getProductName,
    getCategoryLabel,
    getFinishLabel,
  } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();

  // Camera & Landmarker refs
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const landmarkerRef = useRef(null);
  const rafRef = useRef(null);
  const streamRef = useRef(null);
  const lastVideoTimeRef = useRef(-1);
  const lastFaceLandmarksRef = useRef(null);
  const lastFaceMetaRef = useRef({ blendshapes: null, matrix: null, lostAt: 0 });

  // Target left-side filter/bags icon ref & shake animation controller
  const bagsTargetRef = useRef(null);
  const targetShakeControls = useAnimationControls();

  // Camera & face detection state
  const debugMode = searchParams.get('debug') === '1';
  const initialModeParam = searchParams.get('mode');
  const [cameraMode, setCameraMode] = useState(
    initialModeParam === 'photo' ? 'photo' : 'initializing'
  ); // 'initializing' | 'live' | 'studio' | 'photo'
  const [cameraErrorKey, setCameraErrorKey] = useState('');
  const [faceDetected, setFaceDetected] = useState(false);

  // Faz 0 ?debug=1 state & telemetry refs
  const [debugView, setDebugView] = useState('normal');
  const debugViewRef = useRef(debugView);
  useEffect(() => {
    debugViewRef.current = debugView;
  }, [debugView]);
  const debugModeRef = useRef(debugMode);
  useEffect(() => {
    debugModeRef.current = debugMode;
  }, [debugMode]);
  const sourceSnapshotCanvasRef = useRef(null);
  const fpsWindowRef = useRef({ frames: 0, lastStamp: performance.now(), fps: 0 });
  const lastTelemetryEmitRef = useRef(0);
  const [debugTelemetry, setDebugTelemetry] = useState(null);

  // Makeup state (layered across Lip, Blush, Eyeshadow)
  const [activeProducts, setActiveProducts] = useState({
    lip: PRODUCTS[0],
    allik: null,
    far: null,
  });
  const activeProductsRef = useRef(activeProducts);
  useEffect(() => {
    activeProductsRef.current = activeProducts;
  }, [activeProducts]);

  // Per-product intensity overrides (defaults cleanly to each product's subtle defaultIntensity)
  const [productIntensities, setProductIntensities] = useState({});
  const slotIntensities = useMemo(
    () => ({
      lip: activeProducts.lip
        ? (productIntensities[activeProducts.lip.id] ?? activeProducts.lip.defaultIntensity ?? 0.5)
        : 0.5,
      allik: activeProducts.allik
        ? (productIntensities[activeProducts.allik.id] ?? activeProducts.allik.defaultIntensity ?? 0.42)
        : 0.42,
      far: activeProducts.far
        ? (productIntensities[activeProducts.far.id] ?? activeProducts.far.defaultIntensity ?? 0.44)
        : 0.44,
    }),
    [activeProducts, productIntensities]
  );
  const slotIntensitiesRef = useRef(slotIntensities);
  useEffect(() => {
    slotIntensitiesRef.current = slotIntensities;
  }, [slotIntensities]);

  const getProductIntensity = (product) => {
    if (!product) return 0.5;
    return productIntensities[product.id] ?? product.defaultIntensity ?? 0.5;
  };

  const setProductIntensity = (productId, value) => {
    setProductIntensities((prev) => ({ ...prev, [productId]: value }));
  };

  const resetActiveIntensities = () => {
    setProductIntensities((prev) => {
      const next = { ...prev };
      [activeProducts.lip, activeProducts.allik, activeProducts.far].forEach((p) => {
        if (p) delete next[p.id];
      });
      return next;
    });
  };

  // Drawers & UI states
  const [productsDrawerOpen, setProductsDrawerOpen] = useState(false);
  const [bagsPanelOpen, setBagsPanelOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeBagId, setActiveBagId] = useState(null);
  const [drawerCategory, setDrawerCategory] = useState('all');

  // Photo capture states
  const [flashVisible, setFlashVisible] = useState(false);
  const [capturedPhotoUrl, setCapturedPhotoUrl] = useState(null);

  // Shared bag popup & top toast states
  const [pendingSharedBag, setPendingSharedBag] = useState(null);
  const [toastVisible, setToastVisible] = useState(false);
  const toastTimerRef = useRef(null);

  // Detect shared bag URL param (?bag=...)
  const bagParam = searchParams.get('bag');
  useEffect(() => {
    if (!bagParam) return;
    const decoded = decodeBagFromParam(bagParam);
    if (decoded) {
      setProductsDrawerOpen(false);
      setBagsPanelOpen(false);
      setPendingSharedBag(decoded);
    }
  }, [bagParam]);

  const clearBagParamFromUrl = useCallback(() => {
    if (searchParams.has('bag')) {
      const next = new URLSearchParams(searchParams);
      next.delete('bag');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const triggerBagAddedToast = useCallback(() => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastVisible(true);
    toastTimerRef.current = setTimeout(() => {
      setToastVisible(false);
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Initialize Face Landmarker once
  useEffect(() => {
    let cancelled = false;

    async function initLandmarker() {
      try {
        const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
        let instance;
        try {
          instance = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: '/mediapipe/face_landmarker.task',
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numFaces: 1,
            minFaceDetectionConfidence: 0.55,
            minFacePresenceConfidence: 0.55,
            minTrackingConfidence: 0.55,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          });
        } catch (gpuErr) {
          console.warn('[DemoCamera] GPU FaceLandmarker failed, falling back to local CPU model:', gpuErr);
          instance = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: '/mediapipe/face_landmarker.task',
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            numFaces: 1,
            minFaceDetectionConfidence: 0.55,
            minFacePresenceConfidence: 0.55,
            minTrackingConfidence: 0.55,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          });
        }

        if (cancelled) {
          instance.close();
          return;
        }
        landmarkerRef.current = instance;
      } catch (err) {
        if (!cancelled) {
          console.warn('Face tracker initialization warning:', err);
        }
      }
    }

    initLandmarker();

    return () => {
      cancelled = true;
      if (landmarkerRef.current) {
        try {
          landmarkerRef.current.close();
        } catch {
          // ignore
        }
        landmarkerRef.current = null;
      }
    };
  }, []);

  // Start Webcam stream with widest uncropped native FOV (prevents iOS Safari front-camera zoom!)
  const startLiveCamera = useCallback(async () => {
    setCameraErrorKey('');
    setCameraMode('initializing');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('UNSUPPORTED');
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((tr) => tr.stop());
      }

      // Request standard 4:3 sensor resolution (width > height matches hardware sensor orientation
      // on iOS Safari & Android, avoiding the narrow 16:9 digital zoom crop!)
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'user' },
            width: { ideal: 1280 },
            height: { ideal: 960 },
            resizeMode: 'none',
          },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
      }

      // Explicitly force widest optical zoom (min zoom = 1x) if device exposes zoom capability
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        try {
          const caps = videoTrack.getCapabilities();
          if (caps?.zoom && typeof caps.zoom.min === 'number') {
            await videoTrack.applyConstraints({
              advanced: [{ zoom: caps.zoom.min }],
            });
          }
        } catch {
          // ignore if zoom constraint is not modifiable
        }
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraMode('live');
    } catch (err) {
      setCameraErrorKey(err?.name === 'NotAllowedError' ? 'demo.camDenied' : 'demo.camUnavailable');
      setCameraMode('studio');
    }
  }, []);

  const stopLiveCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraMode('studio');
  }, []);

  const enterPhotoMode = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraMode('photo');
  }, []);

  useEffect(() => {
    if (initialModeParam !== 'photo') {
      startLiveCamera();
    }
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((tr) => tr.stop());
        streamRef.current = null;
      }
    };
  }, [startLiveCamera, initialModeParam]);

  // Real-time Rendering Loop (requestVideoFrameCallback in Live mode -> frame-synced; rAF fallback)
  useEffect(() => {
    if (cameraMode === 'photo') return undefined;
    let active = true;
    let vfcHandle = null;
    const videoEl = videoRef.current;
    const useVideoFrameCallback =
      cameraMode === 'live' &&
      videoEl &&
      typeof videoEl.requestVideoFrameCallback === 'function';

    const captureDebugSource = (srcCanvas, w, h) => {
      if (!sourceSnapshotCanvasRef.current) {
        sourceSnapshotCanvasRef.current = document.createElement('canvas');
      }
      const snap = sourceSnapshotCanvasRef.current;
      if (snap.width !== w || snap.height !== h) {
        snap.width = w;
        snap.height = h;
      }
      const sctx = snap.getContext('2d');
      sctx.clearRect(0, 0, w, h);
      sctx.drawImage(srcCanvas, 0, 0, w, h);
      return snap;
    };

    // ?engine=legacy eski çizime döner, ?lipdebug=1 konturları ve model güvenini gösterir
    const query = new URLSearchParams(window.location.search);
    const isLegacyEngine = query.get('engine') === 'legacy';
    const drawOverlay = isLegacyEngine ? renderMakeupOverlay : renderNewMakeupOverlay;
    const lipDebug = query.get('lipdebug') === '1';

    const scheduleNext = () => {
      if (!active) return;
      if (useVideoFrameCallback && videoRef.current) {
        vfcHandle = videoRef.current.requestVideoFrameCallback((now) => renderFrame(now));
      } else {
        rafRef.current = requestAnimationFrame(renderFrame);
      }
    };

    const renderFrame = (timestamp) => {
      if (!active) return;

      const frameStart = performance.now();
      let detectMs = 0;
      let lipStats = null;

      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (!canvas) {
        scheduleNext();
        return;
      }

      const ctx = canvas.getContext('2d');
      const rect = canvas.getBoundingClientRect();
      const rawDpr = window.devicePixelRatio || 1;
      // Mobil cihazlarda 3x Retina piksel yükünü 1.5x ile sınırla (akıcı FPS)
      const cappedDpr = window.innerWidth < 768 ? Math.min(rawDpr, 1.5) : Math.min(rawDpr, 2);
      const targetW = Math.max(360, Math.round(rect.width * cappedDpr));
      const targetH = Math.max(480, Math.round(rect.height * cappedDpr));

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      let activeLandmarksForDebug = null;

      if (cameraMode === 'live' && video && video.readyState >= 2 && video.videoWidth > 0) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const canvasAspect = targetW / targetH;
        const videoAspect = vw / vh;

        let sx = 0;
        let sy = 0;
        let sw = vw;
        let sh = vh;
        let dx = 0;
        let dy = 0;
        let dw = targetW;
        let dh = targetH;

        const horizontalCropRatio = videoAspect / canvasAspect;
        const verticalCropRatio = canvasAspect / videoAspect;

        if (horizontalCropRatio > 1.38) {
          ctx.fillStyle = '#0d0b10';
          ctx.fillRect(0, 0, targetW, targetH);
          dw = targetW;
          dh = Math.round(targetW / videoAspect);
          dx = 0;
          dy = Math.round((targetH - dh) / 2);
        } else if (verticalCropRatio > 1.38) {
          ctx.fillStyle = '#0d0b10';
          ctx.fillRect(0, 0, targetW, targetH);
          dh = targetH;
          dw = Math.round(targetH * videoAspect);
          dx = Math.round((targetW - dw) / 2);
          dy = 0;
        } else if (videoAspect > canvasAspect) {
          sw = vh * canvasAspect;
          sx = (vw - sw) / 2;
        } else {
          sh = vw / canvasAspect;
          sy = (vh - sh) / 2;
        }

        ctx.save();
        ctx.translate(dx + dw, dy);
        ctx.scale(-1, 1);
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
        ctx.restore();

        const debugSource = debugModeRef.current ? captureDebugSource(canvas, targetW, targetH) : null;

        const isNewVideoFrame = video.currentTime !== lastVideoTimeRef.current;
        if (isNewVideoFrame) {
          lastVideoTimeRef.current = video.currentTime;
        }

        if (landmarkerRef.current && (isNewVideoFrame || !lastFaceLandmarksRef.current)) {
          try {
            const dt0 = performance.now();
            const results = landmarkerRef.current.detectForVideo(video, performance.now());
            detectMs = performance.now() - dt0;
            const face = results?.faceLandmarks?.[0] || null;
            const blendshapes = results?.faceBlendshapes?.[0]?.categories || null;
            const matrix = results?.facialTransformationMatrixes?.[0]?.data || null;

            if (face) {
              lastFaceLandmarksRef.current = smoothFaceLandmarks(lastFaceLandmarksRef.current, face);
              lastFaceMetaRef.current = { blendshapes, matrix, lostAt: 0 };
            } else if (lastFaceLandmarksRef.current) {
              // Takip kaybında aniden kesme; 180 ms içinde yumuşakça soldur
              const nowMs = performance.now();
              if (!lastFaceMetaRef.current.lostAt) lastFaceMetaRef.current.lostAt = nowMs;
              if (nowMs - lastFaceMetaRef.current.lostAt > LIP_ENGINE_CONFIG.trackingGraceMs) {
                lastFaceLandmarksRef.current = null;
                lastFaceMetaRef.current = { blendshapes: null, matrix: null, lostAt: 0 };
                resetLiveLipEngine();
              }
            }
            setFaceDetected((prev) => (prev === Boolean(face) ? prev : Boolean(face)));
          } catch {
            // ignore transient frame errors
          }
        }

        if (lastFaceLandmarksRef.current) {
          const lostElapsed = lastFaceMetaRef.current.lostAt
            ? performance.now() - lastFaceMetaRef.current.lostAt
            : 0;
          const fadeMultiplier =
            lostElapsed > 0
              ? Math.max(0, 1 - lostElapsed / LIP_ENGINE_CONFIG.trackingGraceMs)
              : 1;

          const mappedLandmarks = lastFaceLandmarksRef.current.map((pt) => {
            const vx = pt.x * vw;
            const vy = pt.y * vh;
            const normCroppedX = (vx - sx) / sw;
            const normCroppedY = (vy - sy) / sh;
            const canvasX = dx + (1 - normCroppedX) * dw;
            const canvasY = dy + normCroppedY * dh;
            return {
              x: canvasX / targetW,
              y: canvasY / targetH,
              z: pt.z,
            };
          });
          activeLandmarksForDebug = mappedLandmarks;
          drawOverlay(ctx, mappedLandmarks, activeProductsRef.current, targetW, targetH, {
            lipDebug,
            mirror: false,
            slotIntensities: slotIntensitiesRef.current,
            blendshapes: lastFaceMetaRef.current.blendshapes,
            transformationMatrix: lastFaceMetaRef.current.matrix,
            fadeMultiplier,
            reuseCached: !isNewVideoFrame && fadeMultiplier === 1,
          });
        }

        if (debugModeRef.current && activeLandmarksForDebug && (isLegacyEngine || debugViewRef.current !== 'normal')) {
          const maskCanvas = extractLegacyLipMaskCanvas(
            activeLandmarksForDebug,
            targetW,
            targetH,
            false
          );
          lipStats = renderDebugDiagnostics(ctx, {
            mode: debugViewRef.current,
            sourceCanvas: debugSource,
            maskCanvas,
            landmarks: activeLandmarksForDebug,
            width: targetW,
            height: targetH,
            mirror: false,
          });
        }
      } else {
        const demoLandmarks = drawStudioDemoPortrait(ctx, targetW, targetH, timestamp * 0.001);
        const debugSource = debugModeRef.current ? captureDebugSource(canvas, targetW, targetH) : null;
        setFaceDetected((prev) => (prev ? prev : true));
        drawOverlay(ctx, demoLandmarks, activeProductsRef.current, targetW, targetH, {
          lipDebug,
          mirror: false,
          slotIntensities: slotIntensitiesRef.current,
        });

        if (debugModeRef.current && (isLegacyEngine || debugViewRef.current !== 'normal')) {
          const maskCanvas = extractLegacyLipMaskCanvas(demoLandmarks, targetW, targetH, false);
          lipStats = renderDebugDiagnostics(ctx, {
            mode: debugViewRef.current,
            sourceCanvas: debugSource,
            maskCanvas,
            landmarks: demoLandmarks,
            width: targetW,
            height: targetH,
            mirror: false,
          });
        }
      }

      // ?debug=1 FPS & gerçek aktif motor telemetrisi (throttled UI emit every 250ms)
      if (debugModeRef.current) {
        const frameMs = performance.now() - frameStart;
        const win = fpsWindowRef.current;
        win.frames += 1;
        const now = performance.now();
        if (now - win.lastStamp >= 1000) {
          win.fps = (win.frames * 1000) / (now - win.lastStamp);
          win.frames = 0;
          win.lastStamp = now;
        }
        if (now - lastTelemetryEmitRef.current >= 250) {
          lastTelemetryEmitRef.current = now;
          const liveDbg = !isLegacyEngine ? getLiveLipEngineDebug() : null;
          setDebugTelemetry({
            engine: isLegacyEngine ? 'legacy' : 'lip-v2',
            fps: win.fps,
            frameMs,
            detectMs,
            lipStats,
            lipEngine: liveDbg
              ? {
                  accuracy: liveDbg.accuracy,
                  reliability: liveDbg.reliability,
                  yawDeg: liveDbg.yawDeg ?? 0,
                  open: liveDbg.open ?? 0,
                  ms: liveDbg.ms ?? 0,
                  Ym: liveDbg.Ym ?? 0,
                  p80: liveDbg.p80 ?? 0,
                  p95: liveDbg.p95 ?? 0,
                  poolAllocations: liveDbg.poolAllocations ?? 0,
                }
              : null,
            width: targetW,
            height: targetH,
          });
        }
      }

      scheduleNext();
    };

    scheduleNext();
    return () => {
      active = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (
        vfcHandle !== null &&
        videoEl &&
        typeof videoEl.cancelVideoFrameCallback === 'function'
      ) {
        videoEl.cancelVideoFrameCallback(vfcHandle);
      }
    };
  }, [cameraMode]);

  const handleSelectProduct = (product) => {
    const slot = getMakeupSlot(product.category);
    setActiveProducts((prev) => ({
      ...prev,
      [slot]: prev[slot]?.id === product.id ? null : product,
    }));
  };

  const handleApplyBag = (bag) => {
    setActiveBagId(bag.id);
    const items = getProductsByIds(bag.productIds);
    const next = { lip: null, allik: null, far: null };
    items.forEach((item) => {
      const slot = getMakeupSlot(item.category);
      if (!next[slot]) {
        next[slot] = item;
      }
    });
    setActiveProducts(next);
  };

  const handleClearMakeup = () => {
    setActiveProducts({ lip: null, allik: null, far: null });
    setActiveBagId(null);
  };

  const handleCapturePhoto = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setFlashVisible(true);
    setTimeout(() => setFlashVisible(false), 180);
    try {
      const dataUrl = canvas.toDataURL('image/png');
      setCapturedPhotoUrl(dataUrl);
    } catch {
      // ignore
    }
  };

  const handleSharedBagArrived = (arrivedBag) => {
    setPendingSharedBag(null);
    clearBagParamFromUrl();

    const saved = addBag({
      name: arrivedBag.name,
      creator: arrivedBag.creator,
      colorId: arrivedBag.colorId,
      productIds: arrivedBag.productIds,
      isSharedImport: true,
    });

    handleApplyBag(saved);

    targetShakeControls.start({
      x: [0, -9, 9, -7, 7, -4, 4, 0],
      y: [0, -6, 6, -5, 5, -2, 2, 0],
      scale: [1, 1.18, 0.94, 1.12, 0.98, 1],
      transition: { duration: 0.62, ease: 'easeInOut' },
    });

    triggerBagAddedToast();
  };

  const handleDismissSharedBag = () => {
    setPendingSharedBag(null);
    clearBagParamFromUrl();
  };

  const visibleProducts = useMemo(() => {
    if (drawerCategory === 'all') return PRODUCTS;
    return PRODUCTS.filter((p) => p.category === drawerCategory);
  }, [drawerCategory]);

  const activeList = [activeProducts.lip, activeProducts.allik, activeProducts.far].filter(Boolean);

  const selectedBagObject = bags.find((b) => b.id === activeBagId) || null;
  const selectedBagProducts = selectedBagObject
    ? getProductsByIds(selectedBagObject.productIds)
    : [];

  const handleDeleteBagFromDemo = (e, bagId) => {
    e.stopPropagation();
    deleteBag(bagId);
    if (activeBagId === bagId) {
      setActiveBagId(null);
    }
  };

  const triggerSampleSharedBag = () => {
    const sample = bags[0] || {
      name: 'Everyday Rose',
      creator: 'Demo User',
      colorId: 'bordo',
      productIds: ['p01', 'p20', 'p25'],
    };
    const encoded = encodeBagToParam(sample);
    setSearchParams({ bag: encoded });
  };

  const cameraStage = (
    <div className={`demo-stage-outer ${cameraMode === 'photo' ? 'is-photo-mode' : ''}`}>
      <video ref={videoRef} playsInline muted className="d-none" />
      <canvas ref={canvasRef} className="demo-video-canvas-layer" />

      <AnimatePresence>
        {flashVisible && (
          <motion.div
            className="camera-flash-overlay"
            initial={{ opacity: 0.92 }}
            animate={{ opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
          />
        )}
      </AnimatePresence>

      {/* Top Story HUD */}
      <div className="demo-top-hud">
        <div className="demo-glass-pill">
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background:
                cameraMode === 'photo'
                  ? '#00ebff'
                  : cameraMode === 'live'
                    ? faceDetected
                      ? '#3ee68a'
                      : '#f7b955'
                    : '#f48eb0',
              display: 'inline-block',
            }}
          />
          <span>
            {cameraMode === 'photo'
              ? t('demo.photoSwitch')
              : cameraMode === 'live'
                ? faceDetected
                  ? t('demo.liveReady')
                  : t('demo.lookingForFace')
                : t('demo.studioMode')}
          </span>
        </div>

        <div className="d-flex align-items-center gap-1">
          {activeList.length > 0 && (
            <button
              type="button"
              onClick={handleClearMakeup}
              className="demo-glass-btn px-2"
            >
              {t('demo.clear')}
            </button>
          )}
          <button
            type="button"
            onClick={cameraMode === 'photo' ? startLiveCamera : enterPhotoMode}
            className="demo-glass-btn px-2"
            style={
              cameraMode === 'photo'
                ? { background: 'rgba(0, 180, 216, 0.55)', borderColor: '#00ebff' }
                : undefined
            }
          >
            {cameraMode === 'photo' ? t('demo.cameraSwitch') : t('demo.photoSwitch')}
          </button>
          {cameraMode !== 'photo' && (
            <button
              type="button"
              onClick={cameraMode === 'live' ? stopLiveCamera : startLiveCamera}
              className="demo-glass-btn px-2"
            >
              {cameraMode === 'live' ? t('demo.studioSwitch') : t('demo.cameraSwitch')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            className={`demo-gear-btn ${settingsOpen ? 'active' : ''}`}
            aria-label={t('demo.settingsAria')}
            title={t('demo.settingsTitle')}
          >
            <GearSvg />
          </button>
        </div>
      </div>

      {/* Faz 0 ?debug=1 Live/Studio HUD Overlay */}
      {debugMode && cameraMode !== 'photo' && (
        <div className="debug-hud-overlay">
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-1 mb-1">
            <div className="d-flex flex-wrap gap-1">
              {DEBUG_VIEW_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDebugView(m.id)}
                  className="border-0 rounded-pill px-2 py-0 fw-semibold"
                  style={{
                    fontSize: '0.67rem',
                    height: 22,
                    background: debugView === m.id ? '#c04872' : 'rgba(255,255,255,0.14)',
                    color: '#fff',
                    cursor: 'pointer',
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={enterPhotoMode}
              className="border-0 rounded-pill px-2 py-0 fw-bold"
              style={{
                fontSize: '0.66rem',
                height: 22,
                background: 'rgba(0, 235, 255, 0.25)',
                color: '#80f5ff',
                cursor: 'pointer',
              }}
            >
              IMAGE A/B →
            </button>
          </div>
          {debugTelemetry && (
            <div className="font-monospace" style={{ fontSize: '0.66rem', color: '#a8f0ff' }}>
              [{debugTelemetry.engine}] FPS:{debugTelemetry.fps.toFixed(1)} | frame:{debugTelemetry.frameMs.toFixed(1)}ms | det:{debugTelemetry.detectMs.toFixed(1)}ms | {debugTelemetry.width}×{debugTelemetry.height}
              {debugTelemetry.lipEngine
                ? ` | lip:${debugTelemetry.lipEngine.ms.toFixed(1)}ms AI:${(debugTelemetry.lipEngine.accuracy * 100).toFixed(0)}% rel:${debugTelemetry.lipEngine.reliability.toFixed(2)} yaw:${debugTelemetry.lipEngine.yawDeg.toFixed(0)}° open:${debugTelemetry.lipEngine.open.toFixed(2)} alloc:${debugTelemetry.lipEngine.poolAllocations}`
                : debugTelemetry.lipStats
                  ? ` | Ym:${debugTelemetry.lipStats.Ym.toFixed(3)} p85:${debugTelemetry.lipStats.p85.toFixed(3)} p99:${debugTelemetry.lipStats.p99.toFixed(3)}`
                  : ''}
            </div>
          )}
        </div>
      )}

      {/* Faz 0 Photo Comparison Workbench (MediaPipe IMAGE mode, Legacy vs New side-by-side) */}
      {cameraMode === 'photo' && (
        <PhotoCompareWorkbench
          activeProducts={activeProducts}
          slotIntensities={slotIntensities}
          debugMode={debugMode}
          debugView={debugView}
          onDebugViewChange={setDebugView}
        />
      )}

      {/* Top-Right Intensity Settings Popover (Mobile + Desktop) */}
      <AnimatePresence>
        {settingsOpen && (
          <motion.div
            key="demo-settings-popover"
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            className="demo-settings-popover"
          >
            <div className="d-flex align-items-center justify-content-between mb-2">
              <span className="fw-bold" style={{ fontSize: '0.84rem' }}>
                {t('demo.intensityLabel')}
              </span>
              <div className="d-flex align-items-center gap-2">
                {activeList.length > 0 && (
                  <button
                    type="button"
                    onClick={resetActiveIntensities}
                    className="border-0 rounded-pill px-2 py-1 text-white"
                    style={{
                      fontSize: '0.68rem',
                      background: 'rgba(255,255,255,0.14)',
                      cursor: 'pointer',
                    }}
                  >
                    {t('demo.resetDefault')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  aria-label={t('sharedModal.closeAria')}
                  className="border-0 bg-transparent text-white p-0"
                  style={{ fontSize: '0.9rem', cursor: 'pointer', lineHeight: 1 }}
                >
                  ✕
                </button>
              </div>
            </div>

            {activeList.length === 0 ? (
              <div className="small opacity-75">{t('demo.noActiveProducts')}</div>
            ) : (
              <div className="d-flex flex-column gap-2">
                {activeList.map((p) => {
                  const val = getProductIntensity(p);
                  return (
                    <div key={p.id}>
                      <div className="d-flex align-items-center justify-content-between mb-1" style={{ fontSize: '0.76rem' }}>
                        <span className="d-inline-flex align-items-center gap-2 text-truncate me-2">
                          <span
                            style={{
                              width: 11,
                              height: 11,
                              borderRadius: '50%',
                              background: p.hexColor,
                              border: '1px solid #fff',
                              flexShrink: 0,
                            }}
                          />
                          <span className="fw-semibold text-truncate">{getProductName(p)}</span>
                        </span>
                        <span className="fw-bold flex-shrink-0">{Math.round(val * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min="0.15"
                        max="1"
                        step="0.02"
                        value={val}
                        onChange={(e) => setProductIntensity(p.id, parseFloat(e.target.value))}
                        className="form-range"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {cameraErrorKey && cameraMode === 'studio' && (
        <div
          className="position-absolute start-50 translate-middle-x px-3 py-1 rounded-pill text-white text-center"
          style={{
            top: 54,
            zIndex: 18,
            background: 'rgba(18, 15, 22, 0.72)',
            fontSize: '0.72rem',
            maxWidth: '90%',
            border: '1px solid rgba(255,255,255,0.14)',
          }}
        >
          {t(cameraErrorKey)}
        </div>
      )}

      {activeList.length > 0 && !productsDrawerOpen && !bagsPanelOpen && (
        <div
          className="position-absolute start-50 translate-middle-x d-flex align-items-center gap-2 px-3 py-1 rounded-pill"
          style={{
            bottom: 102,
            zIndex: 22,
            background: 'rgba(18, 14, 24, 0.7)',
            backdropFilter: 'blur(12px)',
            border: '1px solid rgba(255,255,255,0.18)',
            color: '#fff',
            fontSize: '0.74rem',
            maxWidth: '90%',
          }}
        >
          {activeList.map((p) => (
            <span key={p.id} className="d-inline-flex align-items-center gap-1 text-truncate">
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: p.hexColor,
                  border: '1px solid #fff',
                  flexShrink: 0,
                }}
              />
              <span className="text-truncate" style={{ maxWidth: 96 }}>
                {getProductName(p)}
              </span>
            </span>
          ))}
        </div>
      )}

      <div className="demo-bottom-gradient" />

      {/* UPWARD-OPENING MY MAKEUP BAGS PANEL */}
      <AnimatePresence>
        {bagsPanelOpen && (
          <motion.div
            key="my-bags-upward-panel"
            initial={{ opacity: 0, y: 40, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 36, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            className={`demo-bags-upward-panel ${
              productsDrawerOpen ? '' : 'without-products-drawer'
            }`}
          >
            <div className="d-flex align-items-center justify-content-between mb-3">
              <div>
                <div className="fw-bold" style={{ fontSize: '0.95rem' }}>
                  {t('demo.myBagsTitle', { count: bags.length })}
                </div>
                <div className="opacity-75" style={{ fontSize: '0.72rem' }}>
                  {t('demo.tapBagHint')}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBagsPanelOpen(false)}
                className="demo-glass-btn py-1 px-2"
                style={{ fontSize: '0.75rem' }}
              >
                {t('demo.close')}
              </button>
            </div>

            {bags.length === 0 ? (
              <div className="text-center py-3 small opacity-75">
                {t('demo.noBagsDemo')}{' '}
                <Link to="/profile" className="text-white fw-bold">
                  {t('demo.createInProfile')}
                </Link>
              </div>
            ) : (
              <div className="row g-2">
                {bags.map((bag) => {
                  const isActive = activeBagId === bag.id;
                  return (
                    <div className="col-4" key={bag.id}>
                      <div className="position-relative h-100">
                        <button
                          type="button"
                          onClick={(e) => handleDeleteBagFromDemo(e, bag.id)}
                          aria-label={`${bag.name} - ${t('profile.deleteButton')}`}
                          title={t('profile.deleteButton')}
                          className="position-absolute border-0 rounded-circle d-flex align-items-center justify-content-center text-white"
                          style={{
                            top: 6,
                            right: 6,
                            width: 22,
                            height: 22,
                            zIndex: 3,
                            background: 'rgba(18, 14, 24, 0.78)',
                            border: '1px solid rgba(255,255,255,0.22)',
                            fontSize: '0.72rem',
                            lineHeight: 1,
                            cursor: 'pointer',
                          }}
                        >
                          ✕
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApplyBag(bag)}
                          className="w-100 h-100 border-0 rounded-4 p-2 d-flex flex-column align-items-center text-center text-white"
                          style={{
                            background: isActive
                              ? 'rgba(192, 72, 114, 0.38)'
                              : 'rgba(255, 255, 255, 0.08)',
                            outline: isActive
                              ? '2px solid #f48eb0'
                              : '1px solid rgba(255,255,255,0.12)',
                            transition: 'all 0.16s ease',
                            cursor: 'pointer',
                          }}
                        >
                          <MakeupBagIcon colorId={bag.colorId} size={36} withBadge onDark />
                          <span
                            className="fw-bold mt-2 w-100 text-truncate"
                            style={{ fontSize: '0.74rem' }}
                          >
                            {bag.name}
                          </span>
                          <span className="opacity-75" style={{ fontSize: '0.65rem' }}>
                            {t('profile.productCount', { count: bag.productIds.length })}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {selectedBagObject && selectedBagProducts.length > 0 && (
              <div className="mt-3 pt-2 border-top border-secondary border-opacity-25">
                <div className="small fw-semibold mb-2 opacity-75">
                  {t('demo.bagItemsTitle', { name: selectedBagObject.name })}
                </div>
                <div className="d-flex flex-wrap gap-1">
                  {selectedBagProducts.map((p) => {
                    const slot = getMakeupSlot(p.category);
                    const isApplied = activeProducts[slot]?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectProduct(p)}
                        className="border-0 rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 text-white"
                        style={{
                          fontSize: '0.7rem',
                          background: isApplied
                            ? 'rgba(192, 72, 114, 0.72)'
                            : 'rgba(255, 255, 255, 0.12)',
                          cursor: 'pointer',
                        }}
                      >
                        <span
                          style={{
                            width: 9,
                            height: 9,
                            borderRadius: '50%',
                            background: p.hexColor,
                            border: '1px solid #fff',
                          }}
                        />
                        <span>{getProductName(p)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* BOTTOM CAMERA CONTROLS */}
      <div className="demo-controls-bar">
        <motion.button
          ref={bagsTargetRef}
          animate={targetShakeControls}
          type="button"
          onClick={() => setBagsPanelOpen((prev) => !prev)}
          className={`demo-side-action-btn ${bagsPanelOpen ? 'active' : ''}`}
          aria-label={t('demo.myBagsBarTitle')}
        >
          <MakeupBagIcon colorId={bags[0]?.colorId || 'gul-kurusu'} size={22} onDark />
          <span>{t('demo.bagsBtn')}</span>
          <span
            className="position-absolute top-0 start-100 translate-middle badge rounded-pill"
            style={{ background: '#c04872', fontSize: '0.68rem' }}
          >
            {bags.length}
          </span>
        </motion.button>

        <button
          type="button"
          onClick={handleCapturePhoto}
          className="shutter-btn"
          aria-label={t('demo.capturePhotoAria')}
        >
          <span className="shutter-btn-inner" />
        </button>

        <button
          type="button"
          onClick={() => setProductsDrawerOpen((prev) => !prev)}
          className={`demo-side-action-btn ${productsDrawerOpen ? 'active' : ''}`}
          aria-label={t('demo.productsBtn')}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="13.5" cy="6.5" r="2.5" />
            <circle cx="17.5" cy="10.5" r="2.5" />
            <circle cx="8.5" cy="7.5" r="2.5" />
            <circle cx="6.5" cy="12.5" r="2.5" />
            <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-4.9-4.5-8.6-10-8.6z" />
          </svg>
          <span>{t('demo.productsBtn')}</span>
        </button>
      </div>

      {/* SLIDE-UP HORIZONTAL 30-PRODUCT DRAWER */}
      <AnimatePresence>
        {productsDrawerOpen && (
          <motion.div
            key="products-bottom-drawer"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            className="demo-products-drawer"
          >
            <div className="d-flex align-items-center justify-content-between px-3 mb-2 gap-2">
              <div className="d-flex align-items-center gap-1 overflow-x-auto">
                {PRODUCT_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setDrawerCategory(cat.id)}
                    className="border-0 rounded-pill px-2 py-1 fw-semibold"
                    style={{
                      fontSize: '0.72rem',
                      background:
                        drawerCategory === cat.id
                          ? '#c04872'
                          : 'rgba(255, 255, 255, 0.12)',
                      color: '#ffffff',
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                    }}
                  >
                    {getCategoryLabel(cat.id)}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  setProductsDrawerOpen(false);
                  setBagsPanelOpen(false);
                }}
                className="border-0 rounded-pill px-2 py-1 text-white fw-semibold flex-shrink-0"
                style={{
                  background: 'rgba(255, 255, 255, 0.14)',
                  fontSize: '0.74rem',
                  cursor: 'pointer',
                }}
              >
                {t('demo.collapse')}
              </button>
            </div>

            <div className="products-scroll-strip">
              <button
                type="button"
                onClick={() => setBagsPanelOpen((prev) => !prev)}
                className={`my-bags-start-bar ${bagsPanelOpen ? 'open' : ''}`}
              >
                <MakeupBagIcon colorId={bags[0]?.colorId || 'gul-kurusu'} size={34} onDark />
                <span className="fw-bold lh-sm" style={{ fontSize: '0.73rem' }}>
                  {t('demo.myBagsBarTitle')}
                </span>
                <span className="opacity-75" style={{ fontSize: '0.65rem' }}>
                  {t('demo.bagsCountArrow', { count: bags.length })}
                </span>
              </button>

              {visibleProducts.map((product) => {
                const slot = getMakeupSlot(product.category);
                const isSelected = activeProducts[slot]?.id === product.id;
                const prodName = getProductName(product);
                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => handleSelectProduct(product)}
                    className={`product-chip-card ${isSelected ? 'selected' : ''}`}
                  >
                    <span
                      className={`product-swatch-dot finish-${product.finish}`}
                      style={{ backgroundColor: product.hexColor }}
                    />
                    <span
                      className="fw-bold w-100 text-truncate"
                      style={{ fontSize: '0.72rem' }}
                      title={prodName}
                    >
                      {prodName}
                    </span>
                    <span className="opacity-75" style={{ fontSize: '0.63rem' }}>
                      {getCategoryLabel(product.category)} • {getFinishLabel(product.finish)}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Captured Snapshot Modal */}
      <AnimatePresence>
        {capturedPhotoUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="position-absolute inset-0 d-flex flex-column align-items-center justify-content-center p-3"
            style={{
              inset: 0,
              zIndex: 55,
              background: 'rgba(12, 9, 16, 0.88)',
              backdropFilter: 'blur(12px)',
            }}
          >
            <img
              src={capturedPhotoUrl}
              alt="MakeAPP"
              className="rounded-4 mb-3 shadow-lg"
              style={{ maxHeight: '72%', maxWidth: '92%', border: '2px solid rgba(255,255,255,0.2)' }}
            />
            <div className="d-flex gap-2">
              <a
                href={capturedPhotoUrl}
                download={`makeapp-${Date.now()}.png`}
                className="btn btn-makeapp btn-sm px-4"
              >
                {t('demo.downloadPhoto')}
              </a>
              <button
                type="button"
                onClick={() => setCapturedPhotoUrl(null)}
                className="btn btn-outline-light btn-sm rounded-pill px-3"
              >
                {t('sharedModal.closeAria')}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );

  return (
    <>
      {/* TOP CONFIRMATION TOAST */}
      <AnimatePresence>
        {toastVisible && (
          <motion.div
            key="bag-added-top-toast"
            className="bag-added-toast"
            initial={{ y: -90, x: '-50%', opacity: 0 }}
            animate={{ y: 0, x: '-50%', opacity: 1 }}
            exit={{ y: -90, x: '-50%', opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 24 }}
          >
            <span
              className="rounded-circle d-inline-flex align-items-center justify-content-center"
              style={{ width: 24, height: 24, background: '#1c7c63', fontSize: '0.8rem' }}
            >
              ✓
            </span>
            <span>{t('demo.bagAddedToast')}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* SHARED BAG POPUP + FLY-TO-ICON ANIMATION */}
      <SharedBagFlow
        sharedBag={pendingSharedBag}
        targetIconRef={bagsTargetRef}
        onBagArrived={handleSharedBagArrived}
        onDismiss={handleDismissSharedBag}
      />

      {/* SINGLE RESPONSIVE MOUNT */}
      <div className="demo-responsive-shell">
        <Container fluid="md" className="px-0 px-md-3">
          <Row className="align-items-center g-0 g-md-4 justify-content-center">
            <Col xs={12} md={7} lg={6} xl={5}>
              {cameraStage}
            </Col>

            <Col md={5} lg={5} xl={5} className="d-none d-md-block">
              <div className="ma-card p-4">
                <span className="hero-kicker mb-2">{t('demo.studioKicker')}</span>
                <h1 className="h3 fw-bold mt-2 mb-2">{t('demo.studioTitle')}</h1>
                <p className="small text-muted mb-3" style={{ lineHeight: 1.65 }}>
                  {t('demo.studioDesc')}
                </p>

                <div className="p-3 rounded-4 mb-3" style={{ background: 'var(--ma-surface-soft)' }}>
                  <div className="d-flex align-items-center justify-content-between mb-2">
                    <span className="small fw-bold">{t('demo.intensityLabel')}</span>
                    {activeList.length > 0 && (
                      <button
                        type="button"
                        onClick={resetActiveIntensities}
                        className="btn btn-sm btn-link p-0 text-decoration-none fw-semibold"
                        style={{ color: 'var(--ma-accent-text)', fontSize: '0.76rem' }}
                      >
                        {t('demo.resetDefault')}
                      </button>
                    )}
                  </div>
                  {activeList.length === 0 ? (
                    <div className="small text-muted">{t('demo.noActiveProducts')}</div>
                  ) : (
                    <div className="d-flex flex-column gap-2">
                      {activeList.map((p) => {
                        const val = getProductIntensity(p);
                        return (
                          <div key={p.id}>
                            <div className="d-flex justify-content-between small mb-1">
                              <span className="d-inline-flex align-items-center gap-2 text-truncate me-2">
                                <span
                                  style={{
                                    width: 10,
                                    height: 10,
                                    borderRadius: '50%',
                                    background: p.hexColor,
                                    border: '1px solid rgba(255,255,255,0.8)',
                                    flexShrink: 0,
                                  }}
                                />
                                <span className="fw-semibold text-truncate">{getProductName(p)}</span>
                              </span>
                              <span className="fw-bold">{Math.round(val * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min="0.15"
                              max="1"
                              step="0.02"
                              value={val}
                              onChange={(e) => setProductIntensity(p.id, parseFloat(e.target.value))}
                              className="form-range"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="mb-3">
                  <div className="small fw-bold mb-2">{t('demo.activeProductsTitle')}</div>
                  {activeList.length === 0 ? (
                    <div className="small text-muted">{t('demo.noActiveProducts')}</div>
                  ) : (
                    <div className="d-flex flex-column gap-2">
                      {activeList.map((p) => (
                        <div
                          key={p.id}
                          className="demo-active-product-row d-flex align-items-center justify-content-between p-2"
                        >
                          <div className="d-flex align-items-center gap-2">
                            <span
                              className={`product-swatch-dot finish-${p.finish}`}
                              style={{
                                width: 24,
                                height: 24,
                                backgroundColor: p.hexColor,
                                borderColor: '#fff',
                                boxShadow: '0 1px 4px rgba(0,0,0,0.2)',
                              }}
                            />
                            <div>
                              <div className="small fw-bold lh-sm">{getProductName(p)}</div>
                              <div className="text-muted" style={{ fontSize: '0.72rem' }}>
                                {p.brand} • {getCategoryLabel(p.category)} • {getFinishLabel(p.finish)}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSelectProduct(p)}
                            className="btn btn-sm btn-link text-danger text-decoration-none p-1"
                          >
                            {t('demo.remove')}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="d-flex flex-wrap gap-2 pt-2 border-top">
                  <button
                    type="button"
                    onClick={triggerSampleSharedBag}
                    className="btn btn-makeapp-outline btn-sm px-3"
                  >
                    {t('demo.testSharedBag')}
                  </button>
                  <Link to="/profile" className="btn btn-makeapp btn-sm px-3">
                    {t('demo.newBagBtn')}
                  </Link>
                </div>
              </div>
            </Col>
          </Row>
        </Container>
      </div>
    </>
  );
}
