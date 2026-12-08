import sharp from 'sharp';

/**
 * Computes normalized scan quality checks on an uploaded answer sheet image buffer:
 * - Low resolution check (width / height)
 * - Blur check (Laplacian variance over grayscale luminance)
 * - Rotation check (EXIF orientation + horizontal/vertical stroke projection heuristic)
 * - Cut-off edges check (excess dark ink / edge energy touching the outer 2.5% border strips)
 * - Brightness / exposure check (overexposed glare or underexposed dark image)
 */
export async function analyzeScanImageQuality(imageBuffer, options = {}) {
  const {
    minWidth = 700,
    minHeight = 700,
    blurThreshold = 45,
    warningBlurThreshold = 85,
  } = options;

  if (!imageBuffer || !Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    return {
      quality_status: 'failed',
      width: 0,
      height: 0,
      rotation_needed: 0,
      metrics: { width: 0, height: 0, sharpness: 0, brightness: 0 },
      issues: [
        {
          code: 'corrupt_image',
          severity: 'failed',
          message: 'Empty or unreadable image buffer. Please replace this scan.',
        },
      ],
    };
  }

  let metadata;
  try {
    metadata = await sharp(imageBuffer).metadata();
  } catch (err) {
    return {
      quality_status: 'failed',
      width: 0,
      height: 0,
      rotation_needed: 0,
      metrics: { width: 0, height: 0, sharpness: 0, brightness: 0 },
      issues: [
        {
          code: 'corrupt_image',
          severity: 'failed',
          message: `Unsupported or corrupted scan image (${err.message}). Please upload a valid JPG/PNG scan.`,
        },
      ],
    };
  }

  const rawWidth = Number(metadata.width || 0);
  const rawHeight = Number(metadata.height || 0);
  const exifOrientation = Number(metadata.orientation || 1);

  // Respect EXIF orientation dimensions
  const isExifRotated90 = [5, 6, 7, 8].includes(exifOrientation);
  const width = isExifRotated90 ? rawHeight : rawWidth;
  const height = isExifRotated90 ? rawWidth : rawHeight;

  const issues = [];

  // 1. Resolution check
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);
  if (shortSide < minWidth || longSide < minHeight) {
    issues.push({
      code: 'low_resolution',
      severity: 'failed',
      message: `Low resolution (${width}x${height}px). Capture at least ${minWidth}x${minHeight}px so handwriting and digits remain readable.`,
    });
  }

  // Downsample to analysis grid preserving orientation (applying EXIF auto-orient)
  const sampleMax = 480;
  const { data: gray, info } = await sharp(imageBuffer)
    .rotate() // auto-apply EXIF orientation for pixel analysis
    .greyscale()
    .resize({ width: sampleMax, height: sampleMax, fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;

  // 2. Laplacian variance for blur + brightness stats + directional gradient for sideways orientation
  let sumLum = 0;
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  let horizEnergy = 0; // |I(x+1,y) - I(x,y)|
  let vertEnergy = 0;  // |I(x,y+1) - I(x,y)|

  for (let i = 0; i < gray.length; i++) {
    sumLum += gray[i];
  }
  const meanBrightness = gray.length > 0 ? sumLum / gray.length : 0;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const center = gray[idx];
      const lap =
        gray[idx - 1] +
        gray[idx + 1] +
        gray[idx - w] +
        gray[idx + w] -
        4 * center;
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;

      horizEnergy += Math.abs(gray[idx + 1] - center);
      vertEnergy += Math.abs(gray[idx + w] - center);
    }
  }

  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const sharpness = lapCount > 0 ? Math.max(0, lapSqSum / lapCount - lapMean * lapMean) : 0;

  if (sharpness < blurThreshold) {
    issues.push({
      code: 'blur',
      severity: 'failed',
      message: `Image appears blurry (sharpness score ${sharpness.toFixed(1)} < ${blurThreshold}). Please retake a steady, in-focus photo.`,
    });
  } else if (sharpness < warningBlurThreshold) {
    issues.push({
      code: 'slight_blur',
      severity: 'warning',
      message: `Handwriting sharpness is borderline (${sharpness.toFixed(1)}). Verify unclear digits carefully or upload a clearer photo.`,
    });
  }

  if (meanBrightness < 55) {
    issues.push({
      code: 'too_dark',
      severity: 'failed',
      message: `Scan is too dark (brightness ${Math.round(meanBrightness)}/255). Retake in better lighting.`,
    });
  } else if (meanBrightness > 246) {
    issues.push({
      code: 'overexposed',
      severity: 'warning',
      message: `Scan may be washed out / overexposed (brightness ${Math.round(meanBrightness)}/255).`,
    });
  }

  // 3. Cut-off edges check: examine top/bottom/left/right 2.5% border strips for ink strokes or clipped content hitting edge.
  // Use a stricter ink threshold so uniform table/desk shadows around notebook edges do not false-fail crisp phone scans.
  const stripX = Math.max(2, Math.floor(w * 0.025));
  const stripY = Math.max(2, Math.floor(h * 0.025));
  const inkThreshold = Math.max(28, Math.min(120, meanBrightness - 72));

  const calcEdgeStats = (xStart, xEnd, yStart, yEnd) => {
    let dark = 0;
    let total = 0;
    let gradSum = 0;
    for (let y = yStart; y < yEnd; y++) {
      for (let x = xStart; x < xEnd; x++) {
        const val = gray[y * w + x];
        total++;
        if (val < inkThreshold) dark++;
        if (x + 1 < w) gradSum += Math.abs(gray[y * w + x + 1] - val);
      }
    }
    return {
      ratio: total > 0 ? dark / total : 0,
      avgGradient: total > 0 ? gradSum / total : 0,
    };
  };

  const borderStats = {
    top: calcEdgeStats(stripX, w - stripX, 0, stripY),
    bottom: calcEdgeStats(stripX, w - stripX, h - stripY, h),
    left: calcEdgeStats(0, stripX, stripY, h - stripY),
    right: calcEdgeStats(w - stripX, w, stripY, h - stripY),
  };

  const borderInk = {
    top: Number(borderStats.top.ratio.toFixed(3)),
    bottom: Number(borderStats.bottom.ratio.toFixed(3)),
    left: Number(borderStats.left.ratio.toFixed(3)),
    right: Number(borderStats.right.ratio.toFixed(3)),
  };

  const failedSides = [];
  const warningSides = [];
  for (const [side, st] of Object.entries(borderStats)) {
    // Hard failure: majority of edge is heavily clipped (>= 55%) OR ink strokes/high texture hit edge (>= 25% with strokes)
    if (st.ratio >= 0.55 || (st.ratio >= 0.25 && st.avgGradient >= 8)) {
      failedSides.push(side);
    } else if (st.ratio >= 0.22) {
      warningSides.push(side);
    }
  }
  if (failedSides.length > 0 && failedSides.length < 4) {
    issues.push({
      code: 'cut_off_edges',
      severity: 'failed',
      message: `Handwriting or page content touches/clips the ${failedSides.join(', ')} edge(s). Keep all four corners and margins inside the frame.`,
    });
  } else if (warningSides.length > 0 && warningSides.length < 4) {
    issues.push({
      code: 'cut_off_edges',
      severity: 'warning',
      message: `Shadow or margin near the ${warningSides.join(', ')} edge(s). Verify no answers were cropped before grading.`,
    });
  }

  // 4. Rotation check: landscape answer sheet (>1.15x wider than tall) with vertical line dominance or EXIF orientation
  let rotationNeeded = 0;
  const aspect = height > 0 ? width / height : 1;
  const rowProjectionVar = computeLineDominance(gray, w, h);
  if (exifOrientation === 6) rotationNeeded = 90;
  else if (exifOrientation === 8) rotationNeeded = 270;
  else if (exifOrientation === 3) rotationNeeded = 180;
  else if (aspect > 1.2 && rowProjectionVar.colScore > rowProjectionVar.rowScore * 1.35) {
    rotationNeeded = 90;
  }

  if (rotationNeeded !== 0) {
    issues.push({
      code: 'rotation',
      severity: 'warning',
      message: `Scan appears rotated (${rotationNeeded}° orientation adjustment suggested). Rotate upright before OCR.`,
    });
  }

  const hasFailed = issues.some((i) => i.severity === 'failed');
  const hasWarning = issues.some((i) => i.severity === 'warning');

  return {
    quality_status: hasFailed ? 'failed' : hasWarning ? 'warning' : 'passed',
    width,
    height,
    rotation_needed: rotationNeeded,
    metrics: {
      width,
      height,
      exif_orientation: exifOrientation,
      sharpness: Number(sharpness.toFixed(2)),
      brightness: Number(meanBrightness.toFixed(1)),
      border_ink: borderInk,
      horiz_to_vert_ratio: vertEnergy > 0 ? Number((horizEnergy / vertEnergy).toFixed(2)) : 1,
    },
    issues,
  };
}

function computeLineDominance(gray, w, h) {
  if (w < 8 || h < 8) return { rowScore: 1, colScore: 1 };
  const rowMeans = new Float64Array(h);
  const colMeans = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    let rSum = 0;
    for (let x = 0; x < w; x++) {
      const v = gray[y * w + x];
      rSum += v;
      colMeans[x] += v;
    }
    rowMeans[y] = rSum / w;
  }
  for (let x = 0; x < w; x++) colMeans[x] /= h;

  const variance = (arr) => {
    let sum = 0;
    for (let i = 0; i < arr.length; i++) sum += arr[i];
    const mean = sum / arr.length;
    let sq = 0;
    for (let i = 0; i < arr.length; i++) sq += (arr[i] - mean) ** 2;
    return sq / arr.length;
  };

  return { rowScore: variance(rowMeans), colScore: variance(colMeans) };
}

/**
 * Evaluates page-level + sequence missing-page checks across all ordered pages in a job.
 */
export function evaluateJobScanQuality(pages = [], expectedPageCount = null) {
  const safePages = Array.isArray(pages) ? [...pages].sort((a, b) => a.page_order - b.page_order) : [];
  const jobIssues = [];

  if (safePages.length === 0) {
    return {
      quality_status: 'failed',
      can_grade: false,
      blocking_reasons: ['No answer sheet scan pages have been uploaded yet.'],
      job_issues: [{ code: 'no_pages', severity: 'failed', message: 'Upload at least one answer sheet page.' }],
      failed_page_ids: [],
      warning_page_ids: [],
    };
  }

  if (expectedPageCount && Number(expectedPageCount) > safePages.length) {
    jobIssues.push({
      code: 'missing_pages',
      severity: 'failed',
      message: `Expected ${expectedPageCount} pages, but only ${safePages.length} scan(s) uploaded. Upload missing page(s) before grading.`,
    });
  }

  // Check detected printed/handwritten page numbering gaps (e.g. Page 1, Page 3 -> Page 2 missing)
  const detectedNums = safePages
    .map((p) => Number(p.detected_page_number))
    .filter((n) => Number.isInteger(n) && n > 0)
    .sort((a, b) => a - b);

  if (detectedNums.length >= 2) {
    const missingSeq = [];
    const maxN = detectedNums[detectedNums.length - 1];
    const seen = new Set(detectedNums);
    for (let p = 1; p <= maxN; p++) {
      if (!seen.has(p)) missingSeq.push(p);
    }
    if (missingSeq.length > 0) {
      jobIssues.push({
        code: 'missing_pages',
        severity: 'failed',
        message: `Detected page numbering indicates missing page(s): Page ${missingSeq.join(', ')}.`,
      });
    }
  }

  const failedPages = safePages.filter((p) => p.quality_status === 'failed');
  const warningPages = safePages.filter((p) => p.quality_status === 'warning');

  const blockingReasons = [
    ...jobIssues.filter((i) => i.severity === 'failed').map((i) => i.message),
    ...failedPages.map((p) => `Page ${p.page_order} failed quality check (${(p.quality_issues || []).map((i) => i.code).join(', ')})`),
  ];

  const overallStatus = blockingReasons.length > 0
    ? 'failed'
    : warningPages.length > 0 || jobIssues.some((i) => i.severity === 'warning')
      ? 'warning'
      : 'passed';

  return {
    quality_status: overallStatus,
    can_grade: blockingReasons.length === 0,
    blocking_reasons: blockingReasons,
    job_issues: jobIssues,
    failed_page_ids: failedPages.map((p) => p.id),
    warning_page_ids: warningPages.map((p) => p.id),
  };
}

/**
 * Rotates an uploaded scan buffer cleanly (90 / 180 / 270 degrees) and returns PNG/JPEG buffer.
 */
export async function rotateScanImageBuffer(imageBuffer, degrees = 90) {
  const normalized = ((Number(degrees) || 90) % 360 + 360) % 360;
  return sharp(imageBuffer).rotate().rotate(normalized).jpeg({ quality: 92 }).toBuffer();
}
