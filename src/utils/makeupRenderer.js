import { LipEngine } from '../engine/lip/LipEngine.js';
import { renderLipWithEngine, resetLipAdapterCache } from '../engine/lip/canvasAdapter.js';

// Canonical MediaPipe Face Landmarker (478 3D points) contour indices

const FACE_OVAL_INDICES = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152,
  148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

export const OUTER_LIP_INDICES = [
  61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146,
];

export const INNER_LIP_INDICES = [
  78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95,
];

// Upper eyelid (outer -> inner) & full eye aperture for exact sclera/lash masking
const LEFT_EYE_UPPER = [33, 246, 161, 160, 159, 158, 157, 173, 133];
const LEFT_EYE_LOWER = [133, 155, 154, 153, 145, 144, 163, 7];
const LEFT_BROW_LOWER = [70, 63, 105, 66, 107];

const RIGHT_EYE_UPPER = [263, 466, 388, 387, 386, 385, 384, 398, 362];
const RIGHT_EYE_LOWER = [362, 382, 381, 380, 374, 373, 390, 249];
const RIGHT_BROW_LOWER = [300, 293, 334, 296, 336];

// Reusable offscreen layer canvases for GPU-accelerated soft airbrush feathering
// (works identically on iOS Safari where CanvasRenderingContext2D.filter is ignored!)
const offscreenPool = {
  soft: null,
  fine: null,
};

function getOffscreenLayer(key, width, height) {
  if (typeof document === 'undefined') return null;
  let canvas = offscreenPool[key];
  if (!canvas) {
    canvas = document.createElement('canvas');
    offscreenPool[key] = canvas;
  }
  const safeW = Math.max(32, Math.round(width));
  const safeH = Math.max(32, Math.round(height));
  if (canvas.width !== safeW || canvas.height !== safeH) {
    canvas.width = safeW;
    canvas.height = safeH;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, safeW, safeH);
  return { canvas, ctx, w: safeW, h: safeH };
}

function hexToRgb(hex) {
  const clean = (hex || '#B51D33').replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(l) {
  const clamped = Math.max(0, Math.min(1, l));
  const v = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(v * 255);
}

function computePigmentColor(hex, finish) {
  const { r, g, b } = hexToRgb(hex);
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const gain = finish === 'mat' ? 0.9 : finish === 'parlak' ? 1.08 : 0.98;
  return {
    r: linearToSrgb(lr * gain),
    g: linearToSrgb(lg * gain),
    b: linearToSrgb(lb * gain),
  };
}

function toPoint(lm, width, height, mirror) {
  return {
    x: (mirror ? 1 - lm.x : lm.x) * width,
    y: lm.y * height,
    z: lm.z || 0,
  };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function lerpPt(a, b, t) {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: (a.z || 0) + ((b.z || 0) - (a.z || 0)) * t,
  };
}

function averagePoints(points) {
  const sum = points.reduce(
    (acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y, z: acc.z + (p.z || 0) }),
    { x: 0, y: 0, z: 0 }
  );
  return {
    x: sum.x / points.length,
    y: sum.y / points.length,
    z: sum.z / points.length,
  };
}

function traceSmoothClosedPath(ctx, points) {
  if (!points || points.length < 3) return;
  const len = points.length;
  const startMidX = (points[len - 1].x + points[0].x) / 2;
  const startMidY = (points[len - 1].y + points[0].y) / 2;
  ctx.moveTo(startMidX, startMidY);
  for (let i = 0; i < len; i++) {
    const curr = points[i];
    const next = points[(i + 1) % len];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }
  ctx.closePath();
}

/**
 * Estimates 3D head pose (yaw, roll, face scale) directly from MediaPipe 3D landmarks
 * so blush, eyeshadow, and lip volume respond naturally as the face turns or tilts.
 */
function estimateFaceGeometry(landmarks, width, height, mirror) {
  const leftEdge = toPoint(landmarks[234], width, height, mirror);
  const rightEdge = toPoint(landmarks[454], width, height, mirror);
  const noseTip = toPoint(landmarks[1], width, height, mirror);
  const leftEyeOuter = toPoint(landmarks[33], width, height, mirror);
  const rightEyeOuter = toPoint(landmarks[263], width, height, mirror);

  const faceWidth = Math.max(1, distance(leftEdge, rightEdge));
  const eyeSpan = Math.max(1, distance(leftEyeOuter, rightEyeOuter));

  // Normalize horizontal yaw in [-1, 1] using nose tip offset relative to cheek edges
  const distLeft = distance(noseTip, leftEdge);
  const distRight = distance(noseTip, rightEdge);
  const yawRatio = Math.max(-0.85, Math.min(0.85, (distLeft - distRight) / (distLeft + distRight)));

  // Head roll angle in radians from left eye to right eye (normalized left->right on screen)
  const screenLeftEye = leftEyeOuter.x < rightEyeOuter.x ? leftEyeOuter : rightEyeOuter;
  const screenRightEye = leftEyeOuter.x < rightEyeOuter.x ? rightEyeOuter : leftEyeOuter;
  const roll = Math.atan2(screenRightEye.y - screenLeftEye.y, screenRightEye.x - screenLeftEye.x);

  // Per-cheek 3D foreshortening visibility factor (cheek turning away foreshortens smoothly)
  const leftCheekForeshorten = Math.max(0.32, Math.min(1.08, 0.92 + yawRatio * 0.55));
  const rightCheekForeshorten = Math.max(0.32, Math.min(1.08, 0.92 - yawRatio * 0.55));

  return {
    faceWidth,
    eyeSpan,
    yawRatio,
    roll,
    leftCheekForeshorten,
    rightCheekForeshorten,
  };
}

/**
 * Clips the current context strictly inside the true curved 3D Face Oval polygon
 * so blush and eyeshadow contours never bleed past the cheek silhouette into hair or background.
 */
function clipToFaceOval(ctx, landmarks, width, height, mirror) {
  const ovalPts = FACE_OVAL_INDICES.map((i) => toPoint(landmarks[i], width, height, mirror));
  ctx.beginPath();
  traceSmoothClosedPath(ctx, ovalPts);
  ctx.clip();
}

/**
 * Renders 3D-sculpted Lip Makeup:
 * - Downsampled offscreen mask produces silky vermilion border feathering on iOS Safari & Chrome.
 * - Cleanly punches out open mouth aperture so teeth/tongue are never painted.
 * - Applies 3D cylindrical volume shading (darker curved corners + brighter center dome).
 * - Uses physical multiply + color + soft-light fusion to preserve 100% of real lip creases & lighting.
 */
function renderLipMakeup(ctx, landmarks, product, width, height, mirror, intensity) {
  const outer = OUTER_LIP_INDICES.map((i) => toPoint(landmarks[i], width, height, mirror));
  const inner = INNER_LIP_INDICES.map((i) => toPoint(landmarks[i], width, height, mirror));

  const leftCorner = outer[0];
  const rightCorner = outer[10];
  const lipWidth = distance(leftCorner, rightCorner);
  if (lipWidth < 8) return;

  const { r, g, b } = computePigmentColor(product.hexColor, product.finish);
  const alpha = Math.min(0.88, product.opacity * intensity);

  // Render feathered lip pigment mask on a downsampled offscreen canvas (1/2.4 scale)
  // Upscaling with high-quality smoothing creates smooth, natural border feathering on iOS Safari!
  const scale = 0.42;
  const layer = getOffscreenLayer('fine', width * scale, height * scale);
  if (!layer) return;

  const octx = layer.ctx;
  const sOuter = outer.map((p) => ({ x: p.x * scale, y: p.y * scale }));
  const sInner = inner.map((p) => ({ x: p.x * scale, y: p.y * scale }));
  const sCenter = averagePoints(sOuter);
  const sLipW = lipWidth * scale;

  // 1. Paint smooth lip silhouette with gentle feathering via shadowBlur
  octx.save();
  octx.shadowColor = `rgba(${r}, ${g}, ${b}, 0.65)`;
  octx.shadowBlur = Math.max(1.2, sLipW * 0.045);
  octx.fillStyle = `rgb(${r}, ${g}, ${b})`;
  octx.beginPath();
  traceSmoothClosedPath(octx, sOuter);
  octx.fill();
  octx.shadowBlur = 0;

  // 2. Sculpt 3D cylindrical lip curvature: subtly deepen outer corners & mouth line
  octx.globalCompositeOperation = 'source-atop';
  const cornerGrad = octx.createRadialGradient(
    sCenter.x,
    sCenter.y,
    sLipW * 0.12,
    sCenter.x,
    sCenter.y,
    sLipW * 0.62
  );
  cornerGrad.addColorStop(0, 'rgba(255, 255, 255, 0.14)'); // protruding center dome catches light
  cornerGrad.addColorStop(0.65, 'rgba(0, 0, 0, 0)');
  cornerGrad.addColorStop(1, 'rgba(15, 5, 10, 0.34)'); // curved corners wrap into 3D shadow
  octx.fillStyle = cornerGrad;
  octx.fillRect(0, 0, layer.w, layer.h);

  // 3. Punch out inner mouth aperture cleanly when mouth opens
  const upperInnerMid = sInner[5]; // landmark 13
  const lowerInnerMid = sInner[15]; // landmark 14
  const mouthOpenPx = distance(upperInnerMid, lowerInnerMid);
  if (mouthOpenPx > Math.max(1.2, sLipW * 0.035)) {
    octx.globalCompositeOperation = 'destination-out';
    octx.shadowColor = '#000000';
    octx.shadowBlur = Math.max(0.8, sLipW * 0.025);
    octx.fillStyle = '#000000';
    octx.beginPath();
    traceSmoothClosedPath(octx, sInner);
    octx.fill();
  }
  octx.restore();

  // Composite 3D lip pigment onto real video using luminance-preserving blend modes
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Pass 1: Multiply integrates pigment with real camera shadows & lip creases
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = Math.min(0.82, alpha * (product.finish === 'mat' ? 0.88 : 0.78));
  ctx.drawImage(layer.canvas, 0, 0, width, height);

  // Pass 2: 'color' blend transfers exact lipstick hue/saturation while preserving 100% real 3D lighting!
  ctx.globalCompositeOperation = 'color';
  ctx.globalAlpha = Math.min(0.75, alpha * (product.finish === 'mat' ? 0.62 : 0.56));
  ctx.drawImage(layer.canvas, 0, 0, width, height);

  // Pass 3: Subtle soft-light / velvety coverage so dark or bright shades read true-to-pan
  ctx.globalCompositeOperation = product.finish === 'mat' ? 'source-over' : 'soft-light';
  ctx.globalAlpha = alpha * (product.finish === 'mat' ? 0.2 : 0.45);
  ctx.drawImage(layer.canvas, 0, 0, width, height);

  ctx.globalAlpha = 1;

  // Pass 4: 3D Specular Cushion & Gloss Highlights strictly clipped to the lip contour
  if (product.finish === 'saten' || product.finish === 'parlak' || product.category === 'parlatici') {
    ctx.beginPath();
    traceSmoothClosedPath(ctx, outer);
    traceSmoothClosedPath(ctx, inner);
    ctx.clip('evenodd');

    const lipAngle = Math.atan2(rightCorner.y - leftCorner.y, rightCorner.x - leftCorner.x);
    const lowerOuter = outer[15]; // landmark 17
    const lowerInner = inner[15]; // landmark 14
    const lowerDome = lerpPt(lowerInner, lowerOuter, 0.48);

    const cupidLeft = outer[4]; // landmark 37
    const cupidRight = outer[6]; // landmark 267

    const isGlossy = product.finish === 'parlak' || product.category === 'parlatici';
    const sheenStrength = (isGlossy ? 0.44 : 0.18) * Math.min(1, intensity * 1.15);

    ctx.globalCompositeOperation = 'screen';

    // Curved lower-lip dome highlight aligned with head roll
    ctx.save();
    ctx.translate(lowerDome.x, lowerDome.y);
    ctx.rotate(lipAngle);
    ctx.scale(1, 0.38);
    const domeR = lipWidth * (isGlossy ? 0.34 : 0.28);
    const domeGrad = ctx.createRadialGradient(0, 0, domeR * 0.06, 0, 0, domeR);
    domeGrad.addColorStop(0, `rgba(255, 252, 254, ${sheenStrength})`);
    domeGrad.addColorStop(0.55, `rgba(255, 244, 249, ${sheenStrength * 0.38})`);
    domeGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = domeGrad;
    ctx.beginPath();
    ctx.arc(0, 0, domeR, 0, Math.PI * 2);
    ctx.fill();

    // Crisp wet-look reflections along lower lip ridge for glosses
    if (isGlossy) {
      const microGrad = ctx.createRadialGradient(
        -lipWidth * 0.08,
        -lipWidth * 0.02,
        0,
        -lipWidth * 0.08,
        -lipWidth * 0.02,
        lipWidth * 0.11
      );
      microGrad.addColorStop(0, `rgba(255, 255, 255, ${0.46 * intensity})`);
      microGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = microGrad;
      ctx.beginPath();
      ctx.arc(-lipWidth * 0.08, -lipWidth * 0.02, lipWidth * 0.11, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Soft Cupid's bow 3D peak catchlights
    if (isGlossy) {
      [cupidLeft, cupidRight].forEach((peak) => {
        const pr = lipWidth * 0.09;
        const pGrad = ctx.createRadialGradient(peak.x, peak.y + pr * 0.35, 0, peak.x, peak.y + pr * 0.35, pr);
        pGrad.addColorStop(0, `rgba(255, 252, 254, ${0.24 * intensity})`);
        pGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = pGrad;
        ctx.beginPath();
        ctx.arc(peak.x, peak.y + pr * 0.35, pr, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }

  ctx.restore();
}

/**
 * Renders 3D Oval-Conformal Zygomatic Cheek Blush:
 * - Follows the actual sweeping cheekbone curve (apple -> mid cheekbone -> outer temple lift).
 * - Adapts angle to head roll and foreshortens each cheek naturally with 3D head yaw.
 * - Clipped strictly inside MediaPipe's 3D Face Oval so pigment wraps around the cheek silhouette
 *   instead of floating past the edge of the face.
 */
function renderBlushMakeup(ctx, landmarks, product, width, height, mirror, intensity, geom) {
  const { r, g, b } = computePigmentColor(product.hexColor, product.finish);
  const alpha = Math.min(0.55, product.opacity * intensity * 1.12);

  // Downsampled airbrush layer (1/6 scale) for velvety powder diffusion on all mobile & desktop GPUs
  const scale = 0.18;
  const layer = getOffscreenLayer('soft', width * scale, height * scale);
  if (!layer) return;

  const octx = layer.ctx;
  const pt = (idx) => {
    const p = toPoint(landmarks[idx], width, height, mirror);
    return { x: p.x * scale, y: p.y * scale, z: p.z };
  };

  const paintCurvedCheek = (appleIdx, midIdx, liftIdx, outerEdgeIdx, foreshorten) => {
    const apple = pt(appleIdx);
    const mid = pt(midIdx);
    const lift = pt(liftIdx);
    const edge = pt(outerEdgeIdx);

    const archSpan = distance(apple, lift);
    if (archSpan < 2) return;

    const archAngle = Math.atan2(lift.y - apple.y, lift.x - apple.x);
    const baseRadiusX = archSpan * 0.72 * foreshorten;
    const baseRadiusY = archSpan * 0.5;

    // 3 overlapping anatomical powder zones along the curved cheekbone arch:
    // Zone 1: Warm cheek apple (softer inner fade)
    // Zone 2: Main mid-cheekbone volume (core pigment)
    // Zone 3: Upper-outer zygomatic lift wrapping gently toward the oval silhouette
    const zones = [
      { center: lerpPt(apple, mid, 0.22), rx: baseRadiusX * 0.76, ry: baseRadiusY * 0.78, w: 0.42 },
      { center: mid, rx: baseRadiusX * 0.94, ry: baseRadiusY * 0.84, w: 0.56 },
      { center: lerpPt(lift, edge, 0.25), rx: baseRadiusX * 0.78, ry: baseRadiusY * 0.68, w: 0.36 },
    ];

    zones.forEach((zone) => {
      octx.save();
      octx.translate(zone.center.x, zone.center.y);
      octx.rotate(archAngle);
      octx.scale(1, Math.max(0.35, zone.ry / Math.max(1, zone.rx)));

      const grad = octx.createRadialGradient(0, 0, 0, 0, 0, zone.rx);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${zone.w})`);
      grad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, ${zone.w * 0.44})`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

      octx.fillStyle = grad;
      octx.beginPath();
      octx.arc(0, 0, zone.rx, 0, Math.PI * 2);
      octx.fill();
      octx.restore();
    });
  };

  // Left & right anatomical cheekbone sweeps with 3D yaw foreshortening
  paintCurvedCheek(205, 50, 123, 234, geom.leftCheekForeshorten);
  paintCurvedCheek(425, 280, 352, 454, geom.rightCheekForeshorten);

  // Composite airbrushed blush strictly inside the curved 3D Face Oval!
  ctx.save();
  clipToFaceOval(ctx, landmarks, width, height, mirror);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = Math.min(0.62, alpha * 0.86);
  ctx.drawImage(layer.canvas, 0, 0, width, height);

  ctx.globalCompositeOperation = 'color';
  ctx.globalAlpha = Math.min(0.45, alpha * 0.48);
  ctx.drawImage(layer.canvas, 0, 0, width, height);

  if (product.finish !== 'mat') {
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = Math.min(0.42, alpha * (product.finish === 'parlak' ? 0.65 : 0.4));
    ctx.drawImage(layer.canvas, 0, 0, width, height);
  }

  ctx.restore();
}

/**
 * Renders 3D Orbital-Socket Eyeshadow:
 * - Follows the curved eyelid dome with a darker lash-line anchor, diffused orbital crease,
 *   and subtle outer-V wing lifting toward the brow tail.
 * - Cleanly punches out the live eye opening (iris/sclera/lower lid) using destination-out,
 *   so eyeshadow NEVER covers eyeballs or lashes and naturally expands across the lid when blinking!
 * - Downsampled offscreen airbrush canvas guarantees ultra-soft powder blending on iOS Safari.
 */
function renderEyeshadowMakeup(ctx, landmarks, product, width, height, mirror, intensity, geom) {
  const { r, g, b } = computePigmentColor(product.hexColor, product.finish);
  const alpha = Math.min(0.72, product.opacity * intensity * 1.05);

  const scale = 0.25;
  const layer = getOffscreenLayer('soft', width * scale, height * scale);
  if (!layer) return;

  const octx = layer.ctx;

  const paintOrbitalLid = (upperIdx, lowerIdx, browIdx, foreshorten) => {
    const upperPts = upperIdx.map((i) => {
      const p = toPoint(landmarks[i], width, height, mirror);
      return { x: p.x * scale, y: p.y * scale };
    });
    const lowerPts = lowerIdx.map((i) => {
      const p = toPoint(landmarks[i], width, height, mirror);
      return { x: p.x * scale, y: p.y * scale };
    });
    const browPts = browIdx.map((i) => {
      const p = toPoint(landmarks[i], width, height, mirror);
      return { x: p.x * scale, y: p.y * scale };
    });

    const outerCorner = upperPts[0];
    const innerCorner = upperPts[upperPts.length - 1];
    const eyeSpan = distance(outerCorner, innerCorner);
    if (eyeSpan < 3) return;

    const midUpper = upperPts[Math.floor(upperPts.length / 2)];
    const midLower = lowerPts[Math.floor(lowerPts.length / 2)];
    const midBrow = browPts[Math.floor(browPts.length / 2)];

    const lidSpace = Math.max(2, distance(midUpper, midBrow));
    const eyeOpenRatio = Math.min(1, distance(midUpper, midLower) / Math.max(1, eyeSpan * 0.36));

    // Build curved orbital crease polygon (narrow near tear duct, lifted softly toward outer V)
    const creaseArch = upperPts.map((ep, idx) => {
      const t = idx / (upperPts.length - 1); // 0 = outer corner, 1 = inner corner
      const browIdxMapped = Math.min(browPts.length - 1, Math.round(t * (browPts.length - 1)));
      const bp = browPts[browIdxMapped];
      // Taper inward so inner corner stays clean and outer corner sweeps naturally into orbital crease
      const liftFraction = 0.24 + 0.32 * Math.sin(Math.pow(1 - t, 0.8) * Math.PI * 0.85);
      return lerpPt(ep, bp, liftFraction);
    });

    // Subtle outer-V contour tail extending slightly past outer corner toward brow tail
    const outerLiftVec = lerpPt(outerCorner, browPts[0], 0.38);
    const outerWing = {
      x: outerLiftVec.x + (outerCorner.x - innerCorner.x) * 0.14 * foreshorten,
      y: outerLiftVec.y + (outerCorner.y - innerCorner.y) * 0.08,
    };

    const lidPoly = [outerWing, ...creaseArch, ...[...upperPts].reverse()];

    // Pass A: Soft orbital wash across curved upper lid dome
    octx.save();
    octx.shadowColor = `rgba(${r}, ${g}, ${b}, 0.72)`;
    octx.shadowBlur = Math.max(2.2, lidSpace * 0.55);
    octx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.68)`;
    octx.beginPath();
    traceSmoothClosedPath(octx, lidPoly);
    octx.fill();

    // Pass B: Richer 3D depth along lash line & outer-V orbital socket
    octx.shadowBlur = Math.max(1.5, lidSpace * 0.35);
    for (let i = 0; i < upperPts.length; i++) {
      const t = i / (upperPts.length - 1); // 0 = outer, 1 = inner
      const ep = upperPts[i];
      const cp = creaseArch[i];
      const center = lerpPt(ep, cp, 0.34);
      const rad = lidSpace * (0.28 + 0.26 * (1 - t * 0.65));
      const outerWeight = 0.42 + 0.32 * (1 - t); // slightly deeper pigment toward outer lid (3D depth)

      const gDot = octx.createRadialGradient(center.x, center.y, 0, center.x, center.y, rad);
      gDot.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${outerWeight})`);
      gDot.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      octx.fillStyle = gDot;
      octx.beginPath();
      octx.arc(center.x, center.y, rad, 0, Math.PI * 2);
      octx.fill();
    }

    // Pass C: Cleanly punch out the open eye aperture (iris/sclera) — scales down automatically when blinking!
    if (eyeOpenRatio > 0.14) {
      const eyeOpening = [...upperPts, ...lowerPts];
      octx.globalCompositeOperation = 'destination-out';
      octx.shadowColor = '#000000';
      octx.shadowBlur = Math.max(1, lidSpace * 0.14);
      octx.fillStyle = '#000000';
      octx.beginPath();
      traceSmoothClosedPath(octx, eyeOpening);
      octx.fill();
    }
    octx.restore();
  };

  paintOrbitalLid(LEFT_EYE_UPPER, LEFT_EYE_LOWER, LEFT_BROW_LOWER, geom.leftCheekForeshorten);
  paintOrbitalLid(RIGHT_EYE_UPPER, RIGHT_EYE_LOWER, RIGHT_BROW_LOWER, geom.rightCheekForeshorten);

  // Composite airbrushed 3D orbital eyeshadow strictly inside Face Oval
  ctx.save();
  clipToFaceOval(ctx, landmarks, width, height, mirror);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = Math.min(0.76, alpha * 0.84);
  ctx.drawImage(layer.canvas, 0, 0, width, height);

  ctx.globalCompositeOperation = 'color';
  ctx.globalAlpha = Math.min(0.58, alpha * 0.52);
  ctx.drawImage(layer.canvas, 0, 0, width, height);

  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha = Math.min(0.55, alpha * 0.48);
  ctx.drawImage(layer.canvas, 0, 0, width, height);

  // Subtle center-lid satin/shimmer catchlight following the eyeball dome curvature
  if (product.finish === 'parlak' || product.finish === 'saten') {
    const drawLidCatchlight = (upperIdx, browIdx) => {
      const midEye = toPoint(landmarks[upperIdx[Math.floor(upperIdx.length / 2)]], width, height, mirror);
      const midBrow = toPoint(landmarks[browIdx[Math.floor(browIdx.length / 2)]], width, height, mirror);
      const domePt = lerpPt(midEye, midBrow, 0.26);
      const shimmerR = Math.max(6, distance(midEye, midBrow) * 0.58);
      const sAlpha = (product.finish === 'parlak' ? 0.24 : 0.12) * intensity;

      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 1;
      const shimmer = ctx.createRadialGradient(domePt.x, domePt.y, 0, domePt.x, domePt.y, shimmerR);
      shimmer.addColorStop(0, `rgba(255, 250, 244, ${sAlpha})`);
      shimmer.addColorStop(1, 'rgba(255, 250, 244, 0)');
      ctx.fillStyle = shimmer;
      ctx.beginPath();
      ctx.arc(domePt.x, domePt.y, shimmerR, 0, Math.PI * 2);
      ctx.fill();
    };

    drawLidCatchlight(LEFT_EYE_UPPER, LEFT_BROW_LOWER);
    drawLidCatchlight(RIGHT_EYE_UPPER, RIGHT_BROW_LOWER);
  }

  ctx.restore();
}

/**
 * Read-only Phase 0 diagnostic helper: returns the exact offscreen lip mask canvas
 * generated by the legacy renderer (scale = 0.42, shadowBlur, traceSmoothClosedPath)
 * so ?debug=1 views inspect the real legacy mask without changing rendered output.
 */
export function extractLegacyLipMaskCanvas(landmarks, width, height, mirror = false) {
  if (!landmarks || landmarks.length < 468) return null;
  const outer = OUTER_LIP_INDICES.map((i) => toPoint(landmarks[i], width, height, mirror));
  const inner = INNER_LIP_INDICES.map((i) => toPoint(landmarks[i], width, height, mirror));
  const lipWidth = distance(outer[0], outer[10]);
  if (lipWidth < 8) return null;

  const scale = 0.42;
  const layer = getOffscreenLayer('fine', width * scale, height * scale);
  if (!layer) return null;

  const octx = layer.ctx;
  const sOuter = outer.map((p) => ({ x: p.x * scale, y: p.y * scale }));
  const sInner = inner.map((p) => ({ x: p.x * scale, y: p.y * scale }));
  const sLipW = lipWidth * scale;

  octx.save();
  octx.shadowColor = 'rgba(255, 255, 255, 0.65)';
  octx.shadowBlur = Math.max(1.2, sLipW * 0.045);
  octx.fillStyle = '#ffffff';
  octx.beginPath();
  traceSmoothClosedPath(octx, sOuter);
  octx.fill();
  octx.shadowBlur = 0;

  const upperInnerMid = sInner[5];
  const lowerInnerMid = sInner[15];
  const mouthOpenPx = distance(upperInnerMid, lowerInnerMid);
  if (mouthOpenPx > Math.max(1.2, sLipW * 0.035)) {
    octx.globalCompositeOperation = 'destination-out';
    octx.shadowColor = '#000000';
    octx.shadowBlur = Math.max(0.8, sLipW * 0.025);
    octx.fillStyle = '#000000';
    octx.beginPath();
    traceSmoothClosedPath(octx, sInner);
    octx.fill();
  }
  octx.restore();

  return layer.canvas;
}

/**
 * Main 3D-conformal makeup overlay entry point for active layered products.
 */
export function renderMakeupOverlay(ctx, landmarks, activeProducts, width, height, options = {}) {
  const { mirror = true, intensity = 0.5, slotIntensities = {} } = options;
  if (!landmarks || landmarks.length < 468) return;

  const geom = estimateFaceGeometry(landmarks, width, height, mirror);

  if (activeProducts.far) {
    const farIntensity = slotIntensities.far ?? activeProducts.far.defaultIntensity ?? intensity;
    renderEyeshadowMakeup(ctx, landmarks, activeProducts.far, width, height, mirror, farIntensity, geom);
  }
  if (activeProducts.allik) {
    const blushIntensity = slotIntensities.allik ?? activeProducts.allik.defaultIntensity ?? intensity;
    renderBlushMakeup(ctx, landmarks, activeProducts.allik, width, height, mirror, blushIntensity, geom);
  }
  if (activeProducts.lip) {
    const lipIntensity = slotIntensities.lip ?? activeProducts.lip.defaultIntensity ?? intensity;
    renderLipMakeup(ctx, landmarks, activeProducts.lip, width, height, mirror, lipIntensity);
  }
}

// Explicit aliases for Faz 0 side-by-side comparison (New delegates to Legacy in Faz 0;
// Faz 1/2 will swap in the new lip geometry + WebGL2 shader while preserving Legacy as fallback)
export const renderLegacyMakeupOverlay = renderMakeupOverlay;

const liveLipEngine = new LipEngine();

export function getLiveLipEngineDebug() {
  return liveLipEngine.debug;
}

export function resetLiveLipEngine() {
  liveLipEngine.reset();
  resetLipAdapterCache(liveLipEngine);
}

export function renderNewMakeupOverlay(ctx, landmarks, activeProducts, width, height, options = {}) {
  const { lip, ...others } = activeProducts;
  // Far ve allık mevcut haliyle korunur
  renderLegacyMakeupOverlay(ctx, landmarks, others, width, height, options);
  if (!lip || !landmarks || landmarks.length < 468) return;
  const {
    mirror = true,
    intensity = 0.5,
    slotIntensities = {},
    still = false,
    lipDebug = false,
    blendshapes = null,
    transformationMatrix = null,
    fadeMultiplier = 1,
    configOverride = null,
    reuseCached = false,
  } = options;
  const faceGeom = estimateFaceGeometry(landmarks, width, height, mirror);
  // Fotoğrafta her çağrı temiz durumla başlar (deterministik)
  renderLipWithEngine(still ? new LipEngine() : liveLipEngine, ctx, landmarks, lip, width, height, {
    mirror,
    intensity: slotIntensities.lip ?? lip.defaultIntensity ?? intensity,
    time: still ? 0 : performance.now(),
    debug: lipDebug,
    blendshapes,
    transformationMatrix,
    faceGeom,
    fadeMultiplier,
    configOverride,
    reuseCached: still ? false : reuseCached,
  });
}

/**
 * Studio Demo Portrait + complete 478 synthetic landmarks (including full face oval,
 * cheekbone arch, and upper/lower eyelid apertures) for camera-free testing.
 */
export function drawStudioDemoPortrait(ctx, width, height, timeSec = 0) {
  const swayX = Math.sin(timeSec * 0.9) * width * 0.008;
  const swayY = Math.cos(timeSec * 0.7) * height * 0.006;

  const cx = width * 0.5 + swayX;
  const cy = height * 0.45 + swayY;
  const headW = Math.min(width * 0.62, height * 0.38);
  const headH = headW * 1.32;

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#2a1f2d');
  bg.addColorStop(0.5, '#3b293d');
  bg.addColorStop(1, '#1d1522');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const halo = ctx.createRadialGradient(cx, cy - headH * 0.1, headW * 0.1, cx, cy, headH * 1.4);
  halo.addColorStop(0, 'rgba(255, 224, 232, 0.22)');
  halo.addColorStop(1, 'rgba(255, 224, 232, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, width, height);

  // Back hair silhouette
  ctx.fillStyle = '#261a1e';
  ctx.beginPath();
  ctx.ellipse(cx, cy - headH * 0.02, headW * 0.7, headH * 0.66, 0, 0, Math.PI * 2);
  ctx.fill();

  // Neck & shoulders
  const neckGrad = ctx.createLinearGradient(cx, cy + headH * 0.35, cx, height);
  neckGrad.addColorStop(0, '#dfb097');
  neckGrad.addColorStop(1, '#cfa087');
  ctx.fillStyle = neckGrad;
  ctx.beginPath();
  ctx.roundRect(cx - headW * 0.22, cy + headH * 0.36, headW * 0.44, headH * 0.42, 24);
  ctx.fill();

  ctx.fillStyle = '#18141c';
  ctx.beginPath();
  ctx.ellipse(cx, cy + headH * 0.96, headW * 0.95, headH * 0.42, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  // Face oval base with natural 3D studio shading
  const skinGrad = ctx.createRadialGradient(
    cx - headW * 0.1,
    cy - headH * 0.12,
    headW * 0.08,
    cx,
    cy,
    headH * 0.62
  );
  skinGrad.addColorStop(0, '#f8d7c3');
  skinGrad.addColorStop(0.62, '#edc1a8');
  skinGrad.addColorStop(1, '#d9a48a');
  ctx.fillStyle = skinGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy, headW * 0.5, headH * 0.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Front hair sweep
  ctx.fillStyle = '#261a1e';
  ctx.beginPath();
  ctx.ellipse(cx, cy - headH * 0.46, headW * 0.54, headH * 0.22, 0, 0, Math.PI);
  ctx.fill();

  // Nose
  ctx.save();
  ctx.strokeStyle = 'rgba(150, 95, 75, 0.25)';
  ctx.lineWidth = Math.max(2, headW * 0.012);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - headW * 0.02, cy - headH * 0.06);
  ctx.quadraticCurveTo(cx - headW * 0.05, cy + headH * 0.07, cx, cy + headH * 0.095);
  ctx.quadraticCurveTo(cx + headW * 0.06, cy + headH * 0.095, cx + headW * 0.05, cy + headH * 0.065);
  ctx.stroke();
  ctx.restore();

  // Eyes & Brows
  const eyeY = cy - headH * 0.075;
  const eyeOffsetX = headW * 0.21;
  const eyeW = headW * 0.135;
  const eyeH = headH * 0.04;

  const drawEye = (ex, dir) => {
    ctx.strokeStyle = '#332225';
    ctx.lineWidth = Math.max(3, headW * 0.022);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - eyeW * 0.9 * dir, eyeY - headH * 0.095);
    ctx.quadraticCurveTo(ex, eyeY - headH * 0.125, ex + eyeW * 1.05 * dir, eyeY - headH * 0.085);
    ctx.stroke();

    ctx.fillStyle = '#fbf7f5';
    ctx.beginPath();
    ctx.ellipse(ex, eyeY, eyeW * 0.85, eyeH * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#5c4033';
    ctx.beginPath();
    ctx.arc(ex, eyeY, eyeH * 0.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#140f12';
    ctx.beginPath();
    ctx.arc(ex, eyeY, eyeH * 0.42, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex - eyeH * 0.22, eyeY - eyeH * 0.22, eyeH * 0.18, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#20151a';
    ctx.lineWidth = Math.max(2, headW * 0.013);
    ctx.beginPath();
    ctx.moveTo(ex - eyeW * 0.92, eyeY + eyeH * 0.1);
    ctx.quadraticCurveTo(ex, eyeY - eyeH * 1.22, ex + eyeW * 0.92, eyeY + eyeH * 0.05);
    ctx.stroke();
  };

  drawEye(cx - eyeOffsetX, -1);
  drawEye(cx + eyeOffsetX, 1);

  // Bare lips
  const mouthY = cy + headH * 0.225;
  const mouthW = headW * 0.195;
  const upperLipH = headH * 0.044;
  const lowerLipH = headH * 0.056;

  ctx.fillStyle = '#d38a85';
  ctx.beginPath();
  ctx.moveTo(cx - mouthW, mouthY);
  ctx.quadraticCurveTo(cx - mouthW * 0.42, mouthY - upperLipH * 1.15, cx, mouthY - upperLipH * 0.55);
  ctx.quadraticCurveTo(cx + mouthW * 0.42, mouthY - upperLipH * 1.15, cx + mouthW, mouthY);
  ctx.quadraticCurveTo(cx + mouthW * 0.52, mouthY + lowerLipH * 1.12, cx, mouthY + lowerLipH * 1.05);
  ctx.quadraticCurveTo(cx - mouthW * 0.52, mouthY + lowerLipH * 1.12, cx - mouthW, mouthY);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(120, 58, 56, 0.42)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - mouthW * 0.92, mouthY);
  ctx.quadraticCurveTo(cx, mouthY + headH * 0.008, cx + mouthW * 0.92, mouthY);
  ctx.stroke();

  // Build full synthetic 478 landmark array
  const lm = new Array(478).fill(null).map(() => ({ x: cx / width, y: cy / height, z: 0 }));
  const setPt = (idx, px, py, pz = 0) => {
    lm[idx] = { x: px / width, y: py / height, z: pz };
  };

  // Populate Face Oval ellipse (clockwise starting from top forehead landmark 10)
  FACE_OVAL_INDICES.forEach((idx, i) => {
    const angle = -Math.PI / 2 + (i / FACE_OVAL_INDICES.length) * Math.PI * 2;
    const ox = cx + Math.cos(angle) * headW * 0.5;
    const oy = cy + Math.sin(angle) * headH * 0.5;
    setPt(idx, ox, oy, 0.06);
  });
  setPt(1, cx, cy + headH * 0.08, -0.08); // nose tip
  setPt(168, cx, cy - headH * 0.07, -0.04); // nose bridge

  // Outer lip contour
  const outerCoords = [
    [cx - mouthW, mouthY],
    [cx - mouthW * 0.82, mouthY - upperLipH * 0.42],
    [cx - mouthW * 0.62, mouthY - upperLipH * 0.72],
    [cx - mouthW * 0.42, mouthY - upperLipH * 0.95],
    [cx - mouthW * 0.2, mouthY - upperLipH * 0.82],
    [cx, mouthY - upperLipH * 0.55],
    [cx + mouthW * 0.2, mouthY - upperLipH * 0.82],
    [cx + mouthW * 0.42, mouthY - upperLipH * 0.95],
    [cx + mouthW * 0.62, mouthY - upperLipH * 0.72],
    [cx + mouthW * 0.82, mouthY - upperLipH * 0.42],
    [cx + mouthW, mouthY],
    [cx + mouthW * 0.8, mouthY + lowerLipH * 0.46],
    [cx + mouthW * 0.58, mouthY + lowerLipH * 0.78],
    [cx + mouthW * 0.36, mouthY + lowerLipH * 0.96],
    [cx + mouthW * 0.16, mouthY + lowerLipH * 1.03],
    [cx, mouthY + lowerLipH * 1.05],
    [cx - mouthW * 0.16, mouthY + lowerLipH * 1.03],
    [cx - mouthW * 0.36, mouthY + lowerLipH * 0.96],
    [cx - mouthW * 0.58, mouthY + lowerLipH * 0.78],
    [cx - mouthW * 0.8, mouthY + lowerLipH * 0.46],
  ];
  OUTER_LIP_INDICES.forEach((idx, i) => setPt(idx, outerCoords[i][0], outerCoords[i][1]));

  // Inner lip (closed softly)
  const innerCoords = OUTER_LIP_INDICES.map((_, i) => {
    if (i <= 10) {
      const t = i / 10;
      return [cx - mouthW * 0.86 + mouthW * 1.72 * t, mouthY - 0.5];
    }
    const t = (i - 10) / 10;
    return [cx + mouthW * 0.86 - mouthW * 1.72 * t, mouthY + 0.5];
  });
  INNER_LIP_INDICES.forEach((idx, i) => setPt(idx, innerCoords[i][0], innerCoords[i][1]));

  // Eyes (upper + lower aperture) & Brows
  const populateEye = (upperIndices, lowerIndices, browIndices, ex, sign) => {
    upperIndices.forEach((idx, i) => {
      const t = i / (upperIndices.length - 1);
      const x = ex + sign * (-eyeW * 0.92 + eyeW * 1.84 * t);
      const arch = Math.sin(t * Math.PI);
      const y = eyeY - eyeH * 1.05 * arch;
      setPt(idx, x, y);
    });
    lowerIndices.forEach((idx, i) => {
      const t = i / (lowerIndices.length - 1);
      const x = ex + sign * (eyeW * 0.92 - eyeW * 1.84 * t);
      const arch = Math.sin(t * Math.PI);
      const y = eyeY + eyeH * 0.92 * arch;
      setPt(idx, x, y);
    });
    browIndices.forEach((idx, i) => {
      const t = i / (browIndices.length - 1);
      const x = ex + sign * (-eyeW * 0.95 + eyeW * 1.95 * t);
      const arch = Math.sin(t * Math.PI);
      const y = eyeY - headH * 0.088 - headH * 0.032 * arch;
      setPt(idx, x, y);
    });
  };

  populateEye(LEFT_EYE_UPPER, LEFT_EYE_LOWER, LEFT_BROW_LOWER, cx - eyeOffsetX, 1);
  populateEye(RIGHT_EYE_UPPER, RIGHT_EYE_LOWER, RIGHT_BROW_LOWER, cx + eyeOffsetX, -1);

  // Cheekbone sweeping arch landmarks (apple -> mid -> outer lift -> face edge)
  setPt(205, cx - headW * 0.2, cy + headH * 0.11);
  setPt(50, cx - headW * 0.28, cy + headH * 0.08);
  setPt(123, cx - headW * 0.37, cy + headH * 0.04);
  setPt(234, cx - headW * 0.49, cy + headH * 0.0);

  setPt(425, cx + headW * 0.2, cy + headH * 0.11);
  setPt(280, cx + headW * 0.28, cy + headH * 0.08);
  setPt(352, cx + headW * 0.37, cy + headH * 0.04);
  setPt(454, cx + headW * 0.49, cy + headH * 0.0);

  return lm;
}
