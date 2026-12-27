// MediaPipe Face Landmarker (478 points) indices for physical makeup regions

const OUTER_LIP_INDICES = [
  61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146,
];

const INNER_LIP_INDICES = [
  78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95,
];

const LEFT_EYE_UPPER = [33, 246, 161, 160, 159, 158, 157, 173, 133];
const LEFT_BROW_LOWER = [70, 63, 105, 66, 107];

const RIGHT_EYE_UPPER = [263, 466, 388, 387, 386, 385, 384, 398, 362];
const RIGHT_BROW_LOWER = [300, 293, 334, 296, 336];

const LEFT_CHEEK_ANCHORS = [116, 123, 50, 205, 187];
const RIGHT_CHEEK_ANCHORS = [345, 352, 280, 425, 411];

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

// Convert sRGB channel [0..255] to linear light [0..1] for physically balanced pigment mixing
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

  // Subtle linear luminance calibration per finish so mattes feel velvety and glosses stay luminous
  const gain = finish === 'mat' ? 0.88 : finish === 'parlak' ? 1.08 : 0.98;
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

function averagePoints(points) {
  const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
  return {
    x: sum.x / points.length,
    y: sum.y / points.length,
  };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Renders Lipstick or Lip Gloss onto outer minus inner lip polygon with
 * linear-calibrated color, natural skin texture preservation, and finish sheen.
 */
function renderLipMakeup(ctx, landmarks, product, width, height, mirror, intensity) {
  const outer = OUTER_LIP_INDICES.map((i) => toPoint(landmarks[i], width, height, mirror));
  const inner = INNER_LIP_INDICES.map((i) => toPoint(landmarks[i], width, height, mirror));

  const lipWidth = distance(outer[0], outer[10]);
  if (lipWidth < 8) return;

  const { r, g, b } = computePigmentColor(product.hexColor, product.finish);
  const alpha = Math.min(0.88, product.opacity * intensity);
  const featherPx = Math.max(1.5, Math.min(4.5, lipWidth * 0.032));

  ctx.save();
  ctx.beginPath();
  traceSmoothClosedPath(ctx, outer);
  traceSmoothClosedPath(ctx, inner);
  ctx.clip('evenodd');

  // Use shadowBlur (supported natively on iOS Safari & all browsers) for soft feathered lip edges
  ctx.shadowColor = `rgba(${r}, ${g}, ${b}, ${Math.min(0.65, alpha * 0.72)})`;
  ctx.shadowBlur = featherPx * 2.2;

  // Pass 1: Multiply pass preserves natural lip shadows, creases & depth
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${Math.min(0.82, alpha * 0.86)})`;
  ctx.beginPath();
  traceSmoothClosedPath(ctx, outer);
  traceSmoothClosedPath(ctx, inner);
  ctx.fill('evenodd');

  // Pass 2: Soft color deposit for true-to-shade pigment without looking opaque/artificial
  ctx.shadowBlur = featherPx * 1.4;
  ctx.globalCompositeOperation = product.finish === 'mat' ? 'source-over' : 'soft-light';
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha * (product.finish === 'mat' ? 0.3 : 0.56)})`;
  ctx.beginPath();
  traceSmoothClosedPath(ctx, outer);
  traceSmoothClosedPath(ctx, inner);
  ctx.fill('evenodd');

  ctx.shadowBlur = 0;

  // Pass 3: Finish-specific specular highlights (Saten & Parlak / Gloss)
  if (product.finish === 'saten' || product.finish === 'parlak' || product.category === 'parlatici') {
    const lowerLipCenter = outer[15]; // landmark 17
    const upperLipCenter = outer[5]; // landmark 0
    const innerLower = inner[15]; // landmark 14
    const lowerY = (lowerLipCenter.y + innerLower.y) * 0.52;
    const lowerX = (lowerLipCenter.x + innerLower.x) * 0.5;

    ctx.globalCompositeOperation = 'screen';

    const isGlossy = product.finish === 'parlak' || product.category === 'parlatici';
    const sheenAlpha = (isGlossy ? 0.42 : 0.18) * intensity;

    // Lower lip curved specular gloss reflection (pure radial gradient — soft on iOS Safari too)
    const lowerGrad = ctx.createRadialGradient(
      lowerX,
      lowerY,
      lipWidth * 0.02,
      lowerX,
      lowerY,
      lipWidth * (isGlossy ? 0.34 : 0.28)
    );
    lowerGrad.addColorStop(0, `rgba(255, 255, 255, ${sheenAlpha})`);
    lowerGrad.addColorStop(0.5, `rgba(255, 245, 250, ${sheenAlpha * 0.42})`);
    lowerGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');

    ctx.fillStyle = lowerGrad;
    ctx.beginPath();
    ctx.ellipse(lowerX, lowerY, lipWidth * 0.3, lipWidth * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();

    // Soft wet-look specular sheen for gloss/parlak
    if (isGlossy) {
      const dotGrad1 = ctx.createRadialGradient(
        lowerX - lipWidth * 0.08,
        lowerY - lipWidth * 0.01,
        0,
        lowerX - lipWidth * 0.08,
        lowerY - lipWidth * 0.01,
        lipWidth * 0.09
      );
      dotGrad1.addColorStop(0, `rgba(255, 255, 255, ${0.44 * intensity})`);
      dotGrad1.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = dotGrad1;
      ctx.beginPath();
      ctx.ellipse(lowerX - lipWidth * 0.08, lowerY - lipWidth * 0.01, lipWidth * 0.09, lipWidth * 0.036, -0.1, 0, Math.PI * 2);
      ctx.fill();

      const dotGrad2 = ctx.createRadialGradient(
        lowerX + lipWidth * 0.1,
        lowerY,
        0,
        lowerX + lipWidth * 0.1,
        lowerY,
        lipWidth * 0.065
      );
      dotGrad2.addColorStop(0, `rgba(255, 255, 255, ${0.38 * intensity})`);
      dotGrad2.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = dotGrad2;
      ctx.beginPath();
      ctx.ellipse(lowerX + lipWidth * 0.1, lowerY, lipWidth * 0.065, lipWidth * 0.028, 0.12, 0, Math.PI * 2);
      ctx.fill();

      // Subtle Cupid's bow sheen
      const bowGrad = ctx.createRadialGradient(
        upperLipCenter.x,
        upperLipCenter.y + lipWidth * 0.04,
        0,
        upperLipCenter.x,
        upperLipCenter.y + lipWidth * 0.04,
        lipWidth * 0.14
      );
      bowGrad.addColorStop(0, `rgba(255, 255, 255, ${0.24 * intensity})`);
      bowGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = bowGrad;
      ctx.beginPath();
      ctx.ellipse(upperLipCenter.x, upperLipCenter.y + lipWidth * 0.04, lipWidth * 0.14, lipWidth * 0.035, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

/**
 * Renders feathered natural cheek blush using cheek anchor landmarks.
 */
function renderBlushMakeup(ctx, landmarks, product, width, height, mirror, intensity) {
  const leftEyeOuter = toPoint(landmarks[33], width, height, mirror);
  const rightEyeOuter = toPoint(landmarks[263], width, height, mirror);
  const faceScale = distance(leftEyeOuter, rightEyeOuter);
  if (faceScale < 20) return;

  const { r, g, b } = computePigmentColor(product.hexColor, product.finish);
  const alpha = Math.min(0.55, product.opacity * intensity * 1.15);

  const leftCenter = averagePoints(
    LEFT_CHEEK_ANCHORS.map((i) => toPoint(landmarks[i], width, height, mirror))
  );
  const rightCenter = averagePoints(
    RIGHT_CHEEK_ANCHORS.map((i) => toPoint(landmarks[i], width, height, mirror))
  );

  const radiusX = faceScale * 0.28;
  const radiusY = faceScale * 0.2;

  const drawCheek = (center, angle) => {
    ctx.save();
    ctx.translate(center.x, center.y);
    ctx.rotate(angle);
    ctx.scale(1, radiusY / radiusX);

    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radiusX);
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha})`);
    grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, ${alpha * 0.52})`);
    grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, radiusX, 0, Math.PI * 2);
    ctx.fill();

    // Soft-light glow for satin/parlak blushes
    if (product.finish !== 'mat') {
      ctx.globalCompositeOperation = 'soft-light';
      const glowGrad = ctx.createRadialGradient(0, -radiusX * 0.12, 0, 0, 0, radiusX * 0.8);
      glowGrad.addColorStop(0, `rgba(255, 244, 240, ${alpha * 0.45})`);
      glowGrad.addColorStop(1, 'rgba(255, 244, 240, 0)');
      ctx.fillStyle = glowGrad;
      ctx.beginPath();
      ctx.arc(0, 0, radiusX * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  };

  drawCheek(leftCenter, mirror ? 0.28 : -0.28);
  drawCheek(rightCenter, mirror ? -0.28 : 0.28);
}

/**
 * Renders softly diffused upper eyelid eyeshadow using radial gradient stamps
 * along the eyelid curve — renders smoothly on iOS Safari where ctx.filter is ignored.
 */
function renderEyeshadowMakeup(ctx, landmarks, product, width, height, mirror, intensity) {
  const leftEyeOuter = toPoint(landmarks[33], width, height, mirror);
  const rightEyeOuter = toPoint(landmarks[263], width, height, mirror);
  const faceScale = distance(leftEyeOuter, rightEyeOuter);
  if (faceScale < 20) return;

  const { r, g, b } = computePigmentColor(product.hexColor, product.finish);
  const alpha = Math.min(0.62, product.opacity * intensity * 0.92);

  const drawLid = (eyeIndices, browIndices) => {
    const eyePts = eyeIndices.map((i) => toPoint(landmarks[i], width, height, mirror));
    const browPts = browIndices.map((i) => toPoint(landmarks[i], width, height, mirror));

    const eyeSpan = distance(eyePts[0], eyePts[eyePts.length - 1]);
    if (eyeSpan < 6) return;

    // Sample soft feathered gradient strokes along the natural upper lid crease
    const stamps = 7;
    ctx.save();

    // Softly clip below the lower brow ridge and above the eye opening to prevent painting onto iris
    const eyeCenter = averagePoints(eyePts);
    const browCenter = averagePoints(browPts);
    const lidHeight = Math.max(4, distance(eyeCenter, browCenter));
    const lidAngle = Math.atan2(
      eyePts[eyePts.length - 1].y - eyePts[0].y,
      eyePts[eyePts.length - 1].x - eyePts[0].x
    );

    const drawStamps = (compositeOp, passAlpha) => {
      ctx.globalCompositeOperation = compositeOp;
      for (let s = 0; s < stamps; s++) {
        const t = (s + 0.5) / stamps;
        const eyeIdx = Math.min(eyePts.length - 1, Math.round(t * (eyePts.length - 1)));
        const browIdx = Math.min(browPts.length - 1, Math.round(t * (browPts.length - 1)));
        const ep = eyePts[eyeIdx];
        const bp = browPts[browIdx];

        // Place center ~28% above the upper lash line toward the brow
        const cx = ep.x + (bp.x - ep.x) * 0.28;
        const cy = ep.y + (bp.y - ep.y) * 0.28;

        // Taper radius softly near inner & outer corners
        const archFactor = 0.65 + 0.45 * Math.sin(t * Math.PI);
        const rx = eyeSpan * 0.24 * archFactor;
        const ry = lidHeight * 0.34 * archFactor;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(lidAngle);
        ctx.scale(1, Math.max(0.25, ry / Math.max(1, rx)));

        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${passAlpha * 0.34})`);
        grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, ${passAlpha * 0.16})`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    drawStamps('multiply', alpha * 0.95);
    drawStamps('soft-light', alpha * 0.65);

    if (product.finish === 'parlak' || product.finish === 'saten') {
      const midEye = eyePts[Math.floor(eyePts.length / 2)];
      const midBrow = browPts[Math.floor(browPts.length / 2)];
      const sx = midEye.x + (midBrow.x - midEye.x) * 0.24;
      const sy = midEye.y + (midBrow.y - midEye.y) * 0.24;

      ctx.globalCompositeOperation = 'screen';
      const shimmerR = eyeSpan * 0.34;
      const shimmerGrad = ctx.createRadialGradient(sx, sy, 0, sx, sy, shimmerR);
      const shimmerStrength = product.finish === 'parlak' ? 0.28 : 0.14;
      shimmerGrad.addColorStop(0, `rgba(255, 250, 240, ${shimmerStrength * intensity})`);
      shimmerGrad.addColorStop(1, 'rgba(255, 250, 240, 0)');
      ctx.fillStyle = shimmerGrad;
      ctx.beginPath();
      ctx.arc(sx, sy, shimmerR, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  };

  drawLid(LEFT_EYE_UPPER, LEFT_BROW_LOWER);
  drawLid(RIGHT_EYE_UPPER, RIGHT_BROW_LOWER);
}

/**
 * Main makeup overlay entry point for active layered products.
 * activeProducts: { lip: Product|null, allik: Product|null, far: Product|null }
 * options.slotIntensities: { lip?: number, allik?: number, far?: number }
 */
export function renderMakeupOverlay(ctx, landmarks, activeProducts, width, height, options = {}) {
  const { mirror = true, intensity = 0.5, slotIntensities = {} } = options;
  if (!landmarks || landmarks.length < 468) return;

  if (activeProducts.far) {
    const farIntensity = slotIntensities.far ?? activeProducts.far.defaultIntensity ?? intensity;
    renderEyeshadowMakeup(ctx, landmarks, activeProducts.far, width, height, mirror, farIntensity);
  }
  if (activeProducts.allik) {
    const blushIntensity = slotIntensities.allik ?? activeProducts.allik.defaultIntensity ?? intensity;
    renderBlushMakeup(ctx, landmarks, activeProducts.allik, width, height, mirror, blushIntensity);
  }
  if (activeProducts.lip) {
    const lipIntensity = slotIntensities.lip ?? activeProducts.lip.defaultIntensity ?? intensity;
    renderLipMakeup(ctx, landmarks, activeProducts.lip, width, height, mirror, lipIntensity);
  }
}

/**
 * Generates a realistic Studio Demo Portrait + synthetic 478-point landmark map
 * so users without a physical webcam (or before granting permission) can still
 * interactively try all 30 products, finishes, and bags in real time!
 */
export function drawStudioDemoPortrait(ctx, width, height, timeSec = 0) {
  // Subtle natural breathing & micro sway
  const swayX = Math.sin(timeSec * 0.9) * width * 0.008;
  const swayY = Math.cos(timeSec * 0.7) * height * 0.006;

  const cx = width * 0.5 + swayX;
  const cy = height * 0.45 + swayY;
  const headW = Math.min(width * 0.62, height * 0.38);
  const headH = headW * 1.32;

  // Soft studio backdrop
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#2a1f2d');
  bg.addColorStop(0.5, '#3b293d');
  bg.addColorStop(1, '#1d1522');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Studio soft key light halo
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

  // Shoulders / top
  ctx.fillStyle = '#18141c';
  ctx.beginPath();
  ctx.ellipse(cx, cy + headH * 0.96, headW * 0.95, headH * 0.42, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  // Face base with realistic skin shading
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

  // Soft front hair sweep
  ctx.fillStyle = '#261a1e';
  ctx.beginPath();
  ctx.ellipse(cx, cy - headH * 0.46, headW * 0.54, headH * 0.22, 0, 0, Math.PI);
  ctx.fill();

  // Subtle nose bridge & tip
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

  // Eyes & Eyebrows
  const eyeY = cy - headH * 0.075;
  const eyeOffsetX = headW * 0.21;
  const eyeW = headW * 0.135;
  const eyeH = headH * 0.04;

  const drawEye = (ex, dir) => {
    // Eyebrow
    ctx.strokeStyle = '#332225';
    ctx.lineWidth = Math.max(3, headW * 0.022);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - eyeW * 0.9 * dir, eyeY - headH * 0.095);
    ctx.quadraticCurveTo(ex, eyeY - headH * 0.125, ex + eyeW * 1.05 * dir, eyeY - headH * 0.085);
    ctx.stroke();

    // Sclera
    ctx.fillStyle = '#fbf7f5';
    ctx.beginPath();
    ctx.ellipse(ex, eyeY, eyeW * 0.85, eyeH * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();

    // Iris
    ctx.fillStyle = '#5c4033';
    ctx.beginPath();
    ctx.arc(ex, eyeY, eyeH * 0.8, 0, Math.PI * 2);
    ctx.fill();

    // Pupil + catchlight
    ctx.fillStyle = '#140f12';
    ctx.beginPath();
    ctx.arc(ex, eyeY, eyeH * 0.42, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex - eyeH * 0.22, eyeY - eyeH * 0.22, eyeH * 0.18, 0, Math.PI * 2);
    ctx.fill();

    // Upper lash line
    ctx.strokeStyle = '#20151a';
    ctx.lineWidth = Math.max(2, headW * 0.013);
    ctx.beginPath();
    ctx.moveTo(ex - eyeW * 0.92, eyeY + eyeH * 0.1);
    ctx.quadraticCurveTo(ex, eyeY - eyeH * 1.22, ex + eyeW * 0.92, eyeY + eyeH * 0.05);
    ctx.stroke();
  };

  drawEye(cx - eyeOffsetX, -1);
  drawEye(cx + eyeOffsetX, 1);

  // Natural bare lips (base before makeup)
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

  // Lip line shadow
  ctx.strokeStyle = 'rgba(120, 58, 56, 0.42)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - mouthW * 0.92, mouthY);
  ctx.quadraticCurveTo(cx, mouthY + headH * 0.008, cx + mouthW * 0.92, mouthY);
  ctx.stroke();

  // Build synthetic 478 normalized landmarks matching the studio portrait
  const lm = new Array(478).fill(null).map(() => ({ x: cx / width, y: cy / height, z: 0 }));
  const setPt = (idx, px, py) => {
    lm[idx] = { x: px / width, y: py / height, z: 0 };
  };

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
      const x = cx - mouthW * 0.86 + mouthW * 1.72 * t;
      return [x, mouthY - 0.5];
    }
    const t = (i - 10) / 10;
    const x = cx + mouthW * 0.86 - mouthW * 1.72 * t;
    return [x, mouthY + 0.5];
  });
  INNER_LIP_INDICES.forEach((idx, i) => setPt(idx, innerCoords[i][0], innerCoords[i][1]));

  // Eyes & Brows
  const populateEye = (eyeIndices, browIndices, ex, sign) => {
    eyeIndices.forEach((idx, i) => {
      const t = i / (eyeIndices.length - 1);
      const x = ex + sign * (-eyeW * 0.92 + eyeW * 1.84 * t);
      const arch = Math.sin(t * Math.PI);
      const y = eyeY - eyeH * 1.05 * arch;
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

  populateEye(LEFT_EYE_UPPER, LEFT_BROW_LOWER, cx - eyeOffsetX, 1);
  populateEye(RIGHT_EYE_UPPER, RIGHT_BROW_LOWER, cx + eyeOffsetX, -1);

  // Cheek anchors
  LEFT_CHEEK_ANCHORS.forEach((idx) => setPt(idx, cx - headW * 0.27, cy + headH * 0.08));
  RIGHT_CHEEK_ANCHORS.forEach((idx) => setPt(idx, cx + headW * 0.27, cy + headH * 0.08));

  return lm;
}
