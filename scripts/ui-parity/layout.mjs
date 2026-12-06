export function rgbToHex(input) {
  const raw = String(input || '').trim();
  if (!raw || raw.toLowerCase() === 'transparent') {
    return 'transparent';
  }
  const hexMatch = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexMatch) {
    const body = hexMatch[1];
    if (body.length === 3) {
      return `#${body[0]}${body[0]}${body[1]}${body[1]}${body[2]}${body[2]}`.toUpperCase();
    }
    return `#${body.toUpperCase()}`;
  }
  const rgbMatch = raw.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([\d.]+))?\s*\)$/i,
  );
  if (!rgbMatch) {
    return raw.toUpperCase();
  }
  const alpha = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
  if (alpha === 0) {
    return 'transparent';
  }
  const toHex = (n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`;
}

export function isChallenge(text) {
  return /verify you are human|captcha|cloudflare|access denied|unavailable in your region|安全验证/i.test(
    String(text || ''),
  );
}

export function iou(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;
  if (interArea <= 0) {
    return 0;
  }
  const unionArea = a.w * a.h + b.w * b.h - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

function intersectBox(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, x2 - x), h: Math.max(0, y2 - y) };
}

function unionArea(boxes) {
  const valid = boxes.filter((b) => b.w > 0 && b.h > 0);
  if (valid.length === 0) {
    return 0;
  }
  const xs = Array.from(new Set(valid.flatMap((b) => [b.x, b.x + b.w]))).sort((a, b) => a - b);
  let total = 0;
  for (let i = 0; i < xs.length - 1; i += 1) {
    const x1 = xs[i];
    const x2 = xs[i + 1];
    const dx = x2 - x1;
    if (dx <= 1e-9) continue;
    const intervals = [];
    for (const b of valid) {
      if (b.x <= x1 + 1e-9 && b.x + b.w >= x2 - 1e-9) {
        intervals.push([b.y, b.y + b.h]);
      }
    }
    if (intervals.length === 0) continue;
    intervals.sort((a, b) => a[0] - b[0]);
    let curStart = intervals[0][0];
    let curEnd = intervals[0][1];
    let dy = 0;
    for (let k = 1; k < intervals.length; k += 1) {
      const [s, e] = intervals[k];
      if (s <= curEnd) {
        curEnd = Math.max(curEnd, e);
      } else {
        dy += curEnd - curStart;
        curStart = s;
        curEnd = e;
      }
    }
    dy += curEnd - curStart;
    total += dx * dy;
  }
  return total;
}

export function matchBlocks(officialBlocks, oursBlocks, threshold = 0.5) {
  const candidates = [];
  for (let i = 0; i < officialBlocks.length; i += 1) {
    for (let j = 0; j < oursBlocks.length; j += 1) {
      const score = iou(officialBlocks[i], oursBlocks[j]);
      if (score >= threshold) {
        candidates.push({ i, j, iou: score });
      }
    }
  }
  candidates.sort((a, b) => b.iou - a.iou);

  const usedOfficial = new Set();
  const usedOurs = new Set();
  const matched = [];
  for (const cand of candidates) {
    if (usedOfficial.has(cand.i) || usedOurs.has(cand.j)) {
      continue;
    }
    usedOfficial.add(cand.i);
    usedOurs.add(cand.j);
    matched.push({
      official: officialBlocks[cand.i],
      ours: oursBlocks[cand.j],
      iou: Math.round(cand.iou * 1000) / 1000,
    });
  }

  const missingInOurs = officialBlocks.filter((_, idx) => !usedOfficial.has(idx));
  const extraInOurs = oursBlocks.filter((_, idx) => !usedOurs.has(idx));

  const matchedBoxes = matched.map((m) => intersectBox(m.official, m.ours));
  const matchedArea = unionArea(matchedBoxes);
  const totalArea = unionArea([...officialBlocks, ...oursBlocks]);
  const layoutScore = totalArea <= 1e-9 ? 100 : Math.round((matchedArea / totalArea) * 1000) / 10;

  return {
    layoutScore,
    matched,
    missingInOurs,
    extraInOurs,
  };
}

export function deriveMainBand(blocks) {
  const topEnds = blocks.filter((b) => b.role === 'topbar').map((b) => b.y + b.h);
  const bottomStarts = blocks.filter((b) => b.role === 'bottombar').map((b) => b.y);
  const top = topEnds.length > 0 ? Math.min(0.4, Math.max(...topEnds)) : 0;
  const bottom = bottomStarts.length > 0 ? Math.max(top + 0.1, Math.min(...bottomStarts)) : 1;
  return { top, bottom };
}

export function deriveColumns(blocks, band, viewportWidth = 1440) {
  const bandHeight = Math.max(0.05, band.bottom - band.top);
  const colCandidates = [];
  for (const b of blocks) {
    if (b.role === 'topbar' || b.role === 'bottombar') continue;
    const overlapTop = Math.max(b.y, band.top);
    const overlapBottom = Math.min(b.y + b.h, band.bottom);
    const overlapH = Math.max(0, overlapBottom - overlapTop);
    if (overlapH > 0.4 * bandHeight) {
      colCandidates.push([Math.max(0, b.x), Math.min(1, b.x + b.w)]);
    }
  }
  if (colCandidates.length === 0) {
    return [];
  }
  colCandidates.sort((a, b) => a[0] - b[0]);
  const merged = [];
  let [curStart, curEnd] = colCandidates[0];
  for (let i = 1; i < colCandidates.length; i += 1) {
    const [s, e] = colCandidates[i];
    // Touching edges (|s - curEnd| <= 0.01) remain separate columns; only substantially overlapping x-intervals merge.
    if (s < curEnd - 0.01) {
      curEnd = Math.max(curEnd, e);
    } else {
      merged.push([curStart, curEnd]);
      curStart = s;
      curEnd = e;
    }
  }
  merged.push([curStart, curEnd]);

  return merged.map(([x1, x2], idx) => {
    const w = Math.max(0, x2 - x1);
    return {
      index: idx + 1,
      x: Math.round(x1 * 1000) / 1000,
      w: Math.round(w * 1000) / 1000,
      widthPx: Math.round(w * viewportWidth),
      widthPct: Math.round(w * 1000) / 10,
    };
  });
}

export function deriveBands(blocks, viewportHeight = 900) {
  const bars = blocks
    .filter((b) => b.role === 'topbar' || b.role === 'bottombar' || (b.w >= 0.6 && b.h < 0.12))
    .slice()
    .sort((a, b) => a.y - b.y);

  let barCount = 0;
  return bars.map((b) => {
    let name = b.role;
    if (name !== 'topbar' && name !== 'bottombar') {
      barCount += 1;
      name = `subbar-${barCount}`;
    }
    return {
      name,
      y: Math.round(b.y * 1000) / 1000,
      heightPx: Math.round(b.h * viewportHeight),
    };
  });
}

export function bandDiff(officialBands, oursBands, tolerancePx = 4) {
  const count = Math.max(officialBands.length, oursBands.length);
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const off = officialBands[i] || null;
    const our = oursBands[i] || null;
    const offPx = off ? off.heightPx : null;
    const ourPx = our ? our.heightPx : null;
    const deltaPx = offPx !== null && ourPx !== null ? ourPx - offPx : null;
    const mismatch = deltaPx === null || Math.abs(deltaPx) > tolerancePx;
    rows.push({
      name: off?.name || our?.name || `band-${i + 1}`,
      officialPx: offPx,
      oursPx: ourPx,
      deltaPx,
      mismatch,
    });
  }
  return rows;
}

export function columnDiff(officialCols, oursCols, viewportWidth = 1440) {
  const tolPx = Math.max(24, Math.round(viewportWidth * 0.04));
  const count = Math.max(officialCols.length, oursCols.length);
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const off = officialCols[i] || null;
    const our = oursCols[i] || null;
    const deltaPx = off && our ? our.widthPx - off.widthPx : null;
    const mismatch = deltaPx === null || Math.abs(deltaPx) > tolPx;
    rows.push({
      column: i + 1,
      official: off ? `${off.widthPx}px (${off.widthPct}%)` : 'none',
      ours: our ? `${our.widthPx}px (${our.widthPct}%)` : 'none',
      deltaPx,
      mismatch,
    });
  }
  return {
    officialCount: officialCols.length,
    oursCount: oursCols.length,
    countMismatch: officialCols.length !== oursCols.length,
    rows,
  };
}
