// Pure client-side computer-vision scanner for Rob Run container screenshots
// Zero external dependencies — runs in <150ms per screenshot in any modern browser.

export class RobRunScanner {
  constructor() {
    this.db = null;
    this.itemsById = new Map();
    this.T = 24;
    this.templatesByWH = new Map();
    this.ready = false;
  }

  async init(basePath = ".") {
    const [dbRes, metaRes, binRes] = await Promise.all([
      fetch(`${basePath}/data/db.json`),
      fetch(`${basePath}/data/templates_meta.json`),
      fetch(`${basePath}/data/templates.bin`),
    ]);
    if (!dbRes.ok || !metaRes.ok || !binRes.ok) {
      throw new Error("Failed to load scanner database files.");
    }
    this.db = await dbRes.json();
    const meta = await metaRes.json();
    const bin = new Uint8Array(await binRes.arrayBuffer());
    this.T = meta.T;

    this.itemsById.clear();
    for (const it of this.db.items) {
      this.itemsById.set(it.id, it);
    }

    this.templatesByWH.clear();
    for (const entry of meta.entries) {
      const it = this.db.items[entry.i];
      const W = entry.w * this.T;
      const H = entry.h * this.T;
      const len = W * H * 4;
      const rgba = bin.subarray(entry.o, entry.o + len);
      const key = `${entry.w}x${entry.h}`;
      if (!this.templatesByWH.has(key)) this.templatesByWH.set(key, []);
      this.templatesByWH.get(key).push({ item: it, W, H, rgba });
    }
    this.ready = true;
    return this.db;
  }

  // Extract RGB Float/Uint8 data from an HTMLImageElement / ImageBitmap
  imageToPixels(img) {
    const W = img.naturalWidth || img.width;
    const H = img.naturalHeight || img.height;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    const data = ctx.getImageData(0, 0, W, H).data;
    return { W, H, data, canvas: c };
  }

  detectGrids(W, H, data, maxPanels = 2) {
    const gray = new Float32Array(W * H);
    const sat = new Float32Array(W * H);
    for (let i = 0, p = 0; i < W * H; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      gray[i] = (r + g + b) / 3;
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      sat[i] = mx - mn;
    }

    // 1. Unbiased, zero-shift 2D grid-line feature maps
    const vMap = new Float32Array(W * H);
    if (W > 10) {
      for (let y = 0; y < H; y++) {
        const ro = y * W;
        for (let x = 0; x < 4; x++) {
          const m = gray[ro + x];
          if (sat[ro + x] < 34 && m > 26 && m < 138) {
            const rv = 0.5 * (gray[ro + x + 3] + gray[ro + x + 4]);
            if (m > rv + 3.8 && rv < 74) vMap[ro + x] = 0.45;
          }
        }
        for (let x = 4; x < W - 4; x++) {
          const m = gray[ro + x];
          if (sat[ro + x] >= 34 || m <= 26 || m >= 138) continue;
          const l = 0.5 * (gray[ro + x - 3] + gray[ro + x - 4]);
          const r = 0.5 * (gray[ro + x + 3] + gray[ro + x + 4]);
          if (m > l + 2.8 && m > r + 2.8) {
            vMap[ro + x] = (l < 74 && r < 74) ? 1.15 : 1.0;
          } else if ((m > r + 4.2 && r < 74 && Math.abs(m - l) < 13) || (m > l + 4.2 && l < 74 && Math.abs(m - r) < 13)) {
            vMap[ro + x] = 0.45;
          }
        }
        for (let x = W - 4; x < W; x++) {
          const m = gray[ro + x];
          if (sat[ro + x] < 34 && m > 26 && m < 138) {
            const lv = 0.5 * (gray[ro + x - 3] + gray[ro + x - 4]);
            if (m > lv + 3.8 && lv < 74) vMap[ro + x] = 0.45;
          }
        }
      }
    }
    const vs = new Float32Array(vMap);
    for (let y = 0; y < H; y++) {
      const ro = y * W;
      for (let x = 1; x < W - 1; x++) {
        vs[ro + x] = 0.25 * vMap[ro + x - 1] + 0.5 * vMap[ro + x] + 0.25 * vMap[ro + x + 1];
      }
    }

    const hMap = new Float32Array(W * H);
    if (H > 10) {
      for (let y = 0; y < 2; y++) {
        const r0 = y * W, r2 = (y + 2) * W, r3 = (y + 3) * W;
        for (let x = 0; x < W; x++) {
          const m = gray[r0 + x];
          if (sat[r0 + x] < 28 && m > 28 && m < 135) {
            const bl = 0.5 * (gray[r2 + x] + gray[r3 + x]);
            if (bl < 68 && m > bl + 4.0) hMap[r0 + x] = 1.0;
          }
        }
      }
      for (let y = 2; y < H - 3; y++) {
        const rm1 = (y - 1) * W, r0 = y * W, rp1 = (y + 1) * W, rp2 = (y + 2) * W, rp3 = (y + 3) * W;
        for (let x = 0; x < W; x++) {
          const g0 = gray[r0 + x];
          if (sat[r0 + x] >= 28 || g0 <= 28 || g0 >= 135) continue;
          const gm1 = gray[rm1 + x];
          const gp1 = gray[rp1 + x];
          const gp2 = gray[rp2 + x];
          const below = 0.5 * (gp2 + gray[rp3 + x]);
          if (below < 64 && gm1 > below + 6.0 && g0 > below + 3.2 && gp1 < gm1 - 3.2 && gp2 < g0 - 2.5) {
            hMap[r0 + x] = 1.0;
          } else if (below < 82 && gm1 > below + 8.0 && g0 > below + 4.8 && gp1 < gm1 - 4.2) {
            hMap[r0 + x] = 0.7;
          }
        }
      }
    }
    const hs = new Float32Array(hMap);
    for (let y = 1; y < H - 1; y++) {
      const rm = (y - 1) * W, r0 = y * W, rp = (y + 1) * W;
      for (let x = 0; x < W; x++) {
        hs[r0 + x] = 0.25 * hMap[rm + x] + 0.5 * hMap[r0 + x] + 0.25 * hMap[rp + x];
      }
    }

    // 2. Prefix sums for O(1) segment & rectangle queries
    // vInt[(y)*W + x] = cumsum of vs along y (size (H+1)*W)
    const vInt = new Float32Array((H + 1) * W);
    for (let y = 0; y < H; y++) {
      const prev = y * W, cur = (y + 1) * W;
      for (let x = 0; x < W; x++) vInt[cur + x] = vInt[prev + x] + vs[prev + x];
    }
    // hInt[y*(W+1) + x] = cumsum of hs along x (size H*(W+1))
    const hInt = new Float32Array(H * (W + 1));
    for (let y = 0; y < H; y++) {
      const sOff = y * W, dOff = y * (W + 1);
      let acc = 0;
      for (let x = 0; x < W; x++) {
        acc += hs[sOff + x];
        hInt[dOff + x + 1] = acc;
      }
    }
    // 2D integral images for dark mask (<74) & gray
    const W1 = W + 1;
    const dInt = new Float32Array((H + 1) * W1);
    const gInt = new Float32Array((H + 1) * W1);
    for (let y = 0; y < H; y++) {
      const sOff = y * W, pOff = y * W1, cOff = (y + 1) * W1;
      let dRow = 0, gRow = 0;
      for (let x = 0; x < W; x++) {
        const gv = gray[sOff + x];
        dRow += gv < 74 ? 1 : 0;
        gRow += gv;
        dInt[cOff + x + 1] = dInt[pOff + x + 1] + dRow;
        gInt[cOff + x + 1] = gInt[pOff + x + 1] + gRow;
      }
    }

    const segV = (x, y1, y2) => {
      if (x < 0 || x >= W) return 0;
      const a = y1 < 0 ? 0 : y1 > H ? H : y1;
      const b = y2 < 0 ? 0 : y2 > H ? H : y2;
      return b > a ? (vInt[b * W + x] - vInt[a * W + x]) / (b - a) : 0;
    };
    const segH = (y, x1, x2) => {
      if (y < 0 || y >= H) return 0;
      const a = x1 < 0 ? 0 : x1 > W ? W : x1;
      const b = x2 < 0 ? 0 : x2 > W ? W : x2;
      return b > a ? (hInt[y * W1 + b] - hInt[y * W1 + a]) / (b - a) : 0;
    };
    const rectMean = (ii, x1, y1, x2, y2) => {
      const xa = x1 < 0 ? 0 : x1 > W ? W : x1;
      const xb = x2 < 0 ? 0 : x2 > W ? W : x2;
      const ya = y1 < 0 ? 0 : y1 > H ? H : y1;
      const yb = y2 < 0 ? 0 : y2 > H ? H : y2;
      const area = (xb - xa) * (yb - ya);
      if (area <= 0) return 0;
      return (ii[yb * W1 + xb] - ii[ya * W1 + xb] - ii[yb * W1 + xa] + ii[ya * W1 + xa]) / area;
    };

    // 3. Strip-averaged 2D autocorrelation -> candidate square cell periods P
    let pMin = 32;
    let pMax = Math.min(175, Math.floor(W / 3), Math.floor(H / 2));
    if (pMax < pMin) {
      pMin = Math.max(16, Math.min(Math.floor(W / 4), Math.floor(H / 2)));
      pMax = Math.max(pMin + 2, Math.min(Math.floor(W / 3), Math.floor(H / 2)));
    }

    const bV = 16;
    const nhB = Math.max(1, Math.floor(H / bV));
    const vStrips = new Float32Array(nhB * W);
    for (let bi = 0; bi < nhB; bi++) {
      const y0 = bi * bV, y1 = Math.min(H, y0 + bV), inv = 1 / (y1 - y0);
      const dst = bi * W;
      for (let x = 0; x < W; x++) {
        vStrips[dst + x] = (vInt[y1 * W + x] - vInt[y0 * W + x]) * inv;
      }
    }
    const acV = new Float32Array(pMax + 4);
    const sxStep = W > 1000 ? 2 : 1;
    for (let bi = 0; bi < nhB; bi++) {
      const ro = bi * W;
      for (let p = pMin; p <= pMax; p++) {
        let s = 0;
        const lim = W - p;
        for (let x = 0; x < lim; x += sxStep) {
          const v = vStrips[ro + x];
          if (v > 0.04) s += v * vStrips[ro + x + p];
        }
        acV[p] += s * sxStep;
      }
    }

    const bH = 16;
    const nwB = Math.max(1, Math.floor(W / bH));
    const hStrips = new Float32Array(nwB * H); // transposed [strip][y] for cache locality!
    for (let bi = 0; bi < nwB; bi++) {
      const x0 = bi * bH, x1 = Math.min(W, x0 + bH), inv = 1 / (x1 - x0);
      const dst = bi * H;
      for (let y = 0; y < H; y++) {
        hStrips[dst + y] = (hInt[y * W1 + x1] - hInt[y * W1 + x0]) * inv;
      }
    }
    const acH = new Float32Array(pMax + 4);
    const syStep = H > 1000 ? 2 : 1;
    for (let bi = 0; bi < nwB; bi++) {
      const ro = bi * H;
      for (let p = Math.max(1, pMin - 2); p <= Math.min(H - 1, pMax + 2); p++) {
        let s = 0;
        const lim = H - p;
        for (let y = 0; y < lim; y += syStep) {
          const v = hStrips[ro + y];
          if (v > 0.04) s += v * hStrips[ro + y + p];
        }
        acH[p] += s * syStep;
      }
    }

    const joint = new Float32Array(pMax + 1);
    for (let p = pMin; p <= pMax; p++) {
      let hv = 0;
      for (let q = Math.max(0, p - 2); q <= Math.min(pMax + 2, p + 2); q++) {
        if (acH[q] > hv) hv = acH[q];
      }
      joint[p] = acV[p] * hv;
    }

    const rawPeriods = [];
    const jWork = new Float32Array(joint);
    for (let k = 0; k < 4; k++) {
      let bp = -1, bv = 0;
      for (let p = pMin; p <= pMax; p++) {
        if (jWork[p] > bv) { bv = jWork[p]; bp = p; }
      }
      if (bp < pMin || bv <= 0) break;
      rawPeriods.push(bp);
      for (let q = Math.max(0, bp - 4); q <= Math.min(pMax, bp + 4); q++) jWork[q] = 0;
    }
    const extraP = [];
    for (const p of rawPeriods) {
      for (const div of [2, 3]) {
        const sub = Math.round(p / div);
        if (sub >= pMin && sub <= pMax) extraP.push(sub);
      }
    }
    const candPeriods = [];
    for (const p of [...rawPeriods, ...extraP]) {
      if (candPeriods.every((q) => Math.abs(p - q) > 2)) candPeriods.push(p);
      if (candPeriods.length >= 5) break;
    }

    const expandAndRefine = (P, px0, py0, step) => {
      const edgeTol = Math.max(4, Math.round(0.16 * P));
      let bestSnapSc = -1, ax = px0, ay = py0;
      for (let dy = -step; dy <= step; dy++) {
        const yy = py0 + dy;
        if (yy < -3 || yy + 2 * P > H + 3) continue;
        for (let dx = -step; dx <= step; dx++) {
          const xx = px0 + dx;
          if (xx < -3 || xx + 3 * P > W + 3) continue;
          const v1 = 0.5 * (segV(xx + P, yy, yy + 2 * P) + segV(xx + 2 * P, yy, yy + 2 * P));
          const v0 = 0.5 * (segV(xx, yy, yy + 2 * P) + segV(xx + 3 * P, yy, yy + 2 * P));
          const h1 = 0.5 * (segH(yy, xx, xx + 3 * P) + segH(yy + P, xx, xx + 3 * P));
          const h0 = segH(yy + 2 * P, xx, xx + 3 * P);
          const sc = (v1 + 0.35 * v0) * (h1 + 0.35 * h0);
          if (sc > bestSnapSc) { bestSnapSc = sc; ax = xx; ay = yy; }
        }
      }

      let cLeft = 0, cRight = 3, rTop = 0, rBot = 2;

      const rowValid = (ry, xL, xR, nc, isTopEdge, stepP = P) => {
        const tolY = Math.max(4, Math.round(0.14 * stepP));
        if (ry < -tolY || ry + stepP > H + tolY) return false;
        const yBotR = Math.round(ry + stepP);
        const hsTop = ry >= 0 ? segH(ry, xL + 3, xR - 3) : 0;
        const hsBot = yBotR < H ? segH(yBotR, xL + 3, xR - 3) : 0.25;
        let vThrough = 0;
        if (nc >= 2) {
          for (let k = 1; k < nc; k++) vThrough += segV(Math.round(xL + k * stepP), ry + 3, yBotR - 3);
          vThrough /= (nc - 1);
        }
        const dk = rectMean(dInt, xL + 4, ry + 2, xR - 4, ry + 6);
        const meanTopG = rectMean(gInt, xL + 4, ry + 2, xR - 4, ry + 6);
        if (meanTopG > 96) return false;
        if (isTopEdge && ry <= 3) {
          return (vThrough > 0.14 && hsBot > 0.12 && dk > 0.18) || (hsTop > 0.12 && vThrough > 0.10 && dk > 0.18);
        }
        if (vThrough > 0.18 && dk > 0.14) return true;
        if (isTopEdge) return vThrough > 0.09 && hsTop > 0.14 && dk > 0.24;
        return hsTop > 0.13 && vThrough > 0.06 && dk > 0.20;
      };

      const colValid = (cx, yT, yB, nr, side) => {
        if (cx < -edgeTol || cx + P > W + edgeTol) return false;
        const seamX = side === "left" ? cx + P : cx;
        const outerX = side === "left" ? cx : cx + P;
        if (segV(seamX, yT + 3, yB - 3) < 0.10) return false;
        const visL = Math.max(0, cx + 3);
        const visR = Math.min(W, cx + P - 3);
        if (visR - visL < Math.max(12, Math.floor(P * 0.5))) return false;
        const midX = (visL + visR) >> 1;
        let hL = 0, hR = 0, dkL = 0, dkR = 0;
        for (let r = 0; r < nr; r++) {
          const ry = Math.max(0, yT + r * P);
          hL += segH(ry, visL, Math.max(visL + 1, midX - 1));
          hR += segH(ry, Math.min(visR - 1, midX + 1), visR);
          dkL += rectMean(dInt, visL, ry + 2, Math.max(visL + 1, midX - 1), ry + 6);
          dkR += rectMean(dInt, Math.min(visR - 1, midX + 1), ry + 2, visR, ry + 6);
        }
        const invNr = 1 / Math.max(1, nr);
        hL *= invNr; hR *= invNr; dkL *= invNr; dkR *= invNr;
        const minHalfH = P < 55 ? 0.08 : 0.11;
        if (Math.min(hL, hR) < minHalfH || 0.5 * (hL + hR) < (P < 55 ? 0.13 : 0.16)) return false;
        if (Math.min(dkL, dkR) < 0.22) return false;
        if (outerX >= 5 && outerX <= W - 6) {
          if (segV(outerX, yT + 3, yB - 3) < 0.04 && Math.min(hL, hR) < 0.24) return false;
        }
        return true;
      };

      for (let pass = 0; pass < 2; pass++) {
        while (rBot - rTop < 12 && rowValid(ay + (rTop - 1) * P, ax + cLeft * P, ax + cRight * P, cRight - cLeft, true)) rTop--;
        while (rBot - rTop < 12 && rowValid(ay + rBot * P, ax + cLeft * P, ax + cRight * P, cRight - cLeft, false)) rBot++;
        while (cRight - cLeft < 8 && colValid(ax + (cLeft - 1) * P, ay + rTop * P, ay + rBot * P, rBot - rTop, "left")) cLeft--;
        while (cRight - cLeft < 8 && colValid(ax + cRight * P, ay + rTop * P, ay + rBot * P, rBot - rTop, "right")) cRight++;
      }

      const ncols = cRight - cLeft;
      let nrows = rBot - rTop;
      if (ncols < 3 || nrows < 2) return null;

      const x0Init = ax + cLeft * P;
      const y0Init = ay + rTop * P;

      // Sub-pixel refinement of (x0, cw)
      const ys0 = Math.max(0, y0Init + 2), ys1 = Math.min(H, y0Init + nrows * P - 2);
      const invYs = 1 / Math.max(1, ys1 - ys0);
      const vProf = new Float32Array(W);
      for (let x = 0; x < W; x++) vProf[x] = (vInt[ys1 * W + x] - vInt[ys0 * W + x]) * invYs;

      let bestRx = -1e9, x0F = x0Init, cwF = P;
      for (let cw4 = Math.round((P - 2) * 4); cw4 <= Math.round((P + 2) * 4); cw4++) {
        const cwC = cw4 * 0.25;
        for (let x02 = Math.round((x0Init - 3) * 2); x02 <= Math.round((x0Init + 3) * 2); x02++) {
          const x0C = x02 * 0.5;
          if (x0C < -edgeTol - 2 || x0C + ncols * cwC > W + edgeTol + 2) continue;
          let inSum = 0;
          for (let k = 1; k < ncols; k++) {
            const xi = Math.round(x0C + k * cwC);
            if (xi >= 0 && xi < W) inSum += Math.min(vProf[xi], 0.50);
          }
          const xl = Math.round(x0C), xr = Math.round(x0C + ncols * cwC);
          const outL = (xl >= 0 && xl < W) ? Math.min(vProf[xl], 0.35) : 0;
          const outR = (xr >= 0 && xr < W) ? Math.min(vProf[xr], 0.35) : 0;
          const sc = inSum / Math.max(1, ncols - 1) + 0.25 * (outL + outR);
          if (sc > bestRx) { bestRx = sc; x0F = x0C; cwF = cwC; }
        }
      }

      // Sub-pixel refinement of (y0, ch)
      const xs0 = Math.max(0, Math.round(x0F) + 2);
      const xs1 = Math.min(W, Math.round(x0F + ncols * cwF) - 2);
      const invXs = 1 / Math.max(1, xs1 - xs0);
      const hProf = new Float32Array(H);
      for (let y = 0; y < H; y++) hProf[y] = (hInt[y * W1 + xs1] - hInt[y * W1 + xs0]) * invXs;

      let bestRy = -1e9, y0F = y0Init, chF = cwF;
      for (let ch4 = Math.floor(cwF * 0.96 * 4); ch4 <= Math.ceil(cwF * 1.04 * 4); ch4++) {
        const chC = ch4 * 0.25;
        for (let y02 = Math.round((y0Init - 3) * 2); y02 <= Math.round((y0Init + 3) * 2); y02++) {
          const y0C = y02 * 0.5;
          if (y0C < -edgeTol - 2 || y0C + nrows * chC > H + edgeTol + 2) continue;
          let hSum = 0, hCnt = 0;
          for (let r = 0; r < nrows; r++) {
            const yi = Math.round(y0C + r * chC);
            if (yi >= 0 && yi < H) { hSum += Math.min(hProf[yi], 0.55); hCnt++; }
          }
          const sc = hSum / Math.max(1, hCnt);
          if (sc > bestRy) { bestRy = sc; y0F = y0C; chF = chC; }
        }
      }

      // Post-refinement edge expansion
      while (nrows < 12) {
        const ryPrev = y0F - chF;
        if (ryPrev >= -edgeTol && rowValid(Math.round(ryPrev), Math.round(x0F), Math.round(x0F + ncols * cwF), ncols, true, chF)) {
          y0F = ryPrev;
          nrows++;
        } else break;
      }
      // Tall items (1x2, 2x2 ...) in the last row hide that row's border lines and their bright
      // art fails rowValid(), so the grid would stop one row early and the lower halves of those
      // items would be matched as bogus 1x1 crops. If art keeps going across the bottom edge of
      // the last row (no border line, similar pixels on both sides), the next row exists.
      const stdAt = (xa, ya, xz, yz) => {
        if (xz <= xa || yz <= ya || xa < 0 || ya < 0 || xz > W || yz > H) return 0;
        let sm = 0, sm2 = 0, n = 0;
        for (let y = ya; y < yz; y += 2) {
          for (let x = xa; x < xz; x += 2) {
            const v = gray[y * W + x];
            sm += v; sm2 += v * v; n++;
          }
        }
        if (!n) return 0;
        const mean = sm / n;
        return Math.sqrt(Math.max(0, sm2 / n - mean * mean));
      };
      const artContinues = (yb) => {
        const y = Math.round(yb);
        if (y + 8 >= H) return false;
        let occupied = 0, continued = 0;
        for (let c = 0; c < ncols; c++) {
          const xa = Math.round(x0F + c * cwF) + 7, xz = Math.round(x0F + (c + 1) * cwF) - 7;
          if (xz <= xa || xa < 0 || xz > W) continue;
          if (stdAt(xa, Math.round(yb - chF) + 7, xz, y - 7) < 11) continue; // empty slot
          occupied++;
          let line = 0;
          for (let dy = -2; dy <= 2; dy++) line = Math.max(line, segH(y + dy, xa, xz));
          if (line >= 0.08) continue; // real border -> the item ends here
          if (stdAt(xa, y + 7, xz, Math.min(H, Math.round(yb + chF)) - 7) < 11) continue;
          let diff = 0, cnt = 0;
          for (let x = xa; x < xz; x += 2) {
            diff += Math.abs(gray[(y - 4) * W + x] - gray[(y + 4) * W + x]);
            cnt++;
          }
          if (diff / Math.max(1, cnt) < 24) continued++;
        }
        return occupied > 0 && continued >= Math.max(1, Math.ceil(occupied * 0.3));
      };
      while (nrows < 12) {
        const ryNext = y0F + nrows * chF;
        if (ryNext + chF > H + edgeTol) break;
        if (rowValid(Math.round(ryNext), Math.round(x0F), Math.round(x0F + ncols * cwF), ncols, false, chF) || artContinues(ryNext)) {
          nrows++;
        } else break;
      }

      // Global candidate score with anti-2P midpoint penalty
      const yS = Math.max(0, Math.round(y0F) + 2);
      const yE = Math.min(H, Math.round(y0F + nrows * chF) - 2);
      let avgV = 0, avgH = 0, midV = 0, midH = 0, avgDk = 0;
      for (let k = 1; k < ncols; k++) avgV += Math.min(segV(Math.round(x0F + k * cwF), yS, yE), 0.55);
      avgV /= Math.max(1, ncols - 1);
      for (let r = 0; r < nrows; r++) {
        const ry = Math.round(y0F + r * chF);
        avgH += Math.min(segH(ry, xs0, xs1), 0.55);
        midH += Math.min(segH(Math.round(y0F + (r + 0.5) * chF), xs0, xs1), 0.55);
        avgDk += rectMean(dInt, xs0, ry + 2, xs1, ry + 6);
      }
      avgH /= nrows; midH /= nrows; avgDk /= nrows;
      for (let k = 0; k < ncols; k++) midV += Math.min(segV(Math.round(x0F + (k + 0.5) * cwF), yS, yE), 0.55);
      midV /= ncols;

      const lineNet = (avgV + avgH) - 0.75 * (midV + midH);
      const colPrior = ncols === 6 ? 1.08 : (ncols >= 4 && ncols <= 8 ? 1.0 : 0.90);
      const totalSc = lineNet * (0.35 + 0.65 * avgDk) * Math.pow(ncols * nrows, 0.25) * colPrior;
      return { score: totalSc, x0: Math.round(x0F), y0: Math.round(y0F), cw: cwF, ch: chF, ncols, nrows };
    };

    // 4. Coarse 3x2 junction map for each candidate P -> extract panels
    const allPanels = [];
    for (const P of candPeriods) {
      const step = Math.max(3, Math.min(6, Math.floor(P / 12)));
      const maxX = W - 3 * P + 2;
      const maxY = H - 2 * P + 2;
      if (maxX < -2 || maxY < -2) continue;

      const nx = Math.floor(Math.max(0, maxX) / step) + 1;
      const ny = Math.floor(Math.max(0, maxY) / step) + 1;
      const scoreMap = new Float32Array(ny * nx);

      for (let iy = 0; iy < ny; iy++) {
        const y = iy * step;
        const yEnd = Math.min(H, y + 2 * P);
        const ySpan = Math.max(1, yEnd - y);
        const dy0a = Math.min(H, y + 2), dy0b = Math.min(H, y + 6);
        const dy1a = Math.min(H, y + P + 2), dy1b = Math.min(H, y + P + 6);
        for (let ix = 0; ix < nx; ix++) {
          const x = ix * step;
          const xEnd = Math.min(W, x + 3 * P);
          const vIn = 0.5 * (segV(x + P, y, yEnd) + segV(x + 2 * P, y, yEnd));
          const vOut = 0.5 * (segV(x, y, yEnd) + segV(x + 3 * P, y, yEnd));
          const vSc = Math.min(vIn + 0.35 * vOut, 0.85);
          if (vSc <= 0.03) continue;
          const hIn = 0.5 * (segH(y, x, xEnd) + segH(y + P, x, xEnd));
          const hBot = segH(y + 2 * P, x, xEnd);
          const hSc = Math.min(hIn + 0.35 * hBot, 0.85);
          if (hSc <= 0.03) continue;
          const dk0 = rectMean(dInt, x + 4, dy0a, x + 3 * P - 4, dy0b);
          const dk1 = rectMean(dInt, x + 4, dy1a, x + 3 * P - 4, dy1b);
          scoreMap[iy * nx + ix] = vSc * hSc * (0.20 + 0.80 * 0.5 * (dk0 + dk1));
        }
      }

      for (let pk = 0; pk < maxPanels + 1; pk++) {
        let bestIdx = -1, bestVal = 0.008;
        for (let i = 0; i < scoreMap.length; i++) {
          if (scoreMap[i] > bestVal) { bestVal = scoreMap[i]; bestIdx = i; }
        }
        if (bestIdx < 0) break;
        const iy = Math.floor(bestIdx / nx), ix = bestIdx % nx;
        const res = expandAndRefine(P, ix * step, iy * step, step);
        if (res) {
          allPanels.push(res);
          const sx0 = Math.max(0, Math.floor((res.x0 - 2 * P) / step));
          const sx1 = Math.min(nx, Math.floor((res.x0 + res.ncols * res.cw) / step) + 1);
          const sy0 = Math.max(0, Math.floor((res.y0 - P) / step));
          const sy1 = Math.min(ny, Math.floor((res.y0 + res.nrows * res.ch) / step) + 1);
          for (let yy = sy0; yy < sy1; yy++) {
            const ro = yy * nx;
            for (let xx = sx0; xx < sx1; xx++) scoreMap[ro + xx] = 0;
          }
        } else {
          const rad = Math.max(1, Math.floor((2 * P) / step));
          for (let yy = Math.max(0, iy - rad); yy <= Math.min(ny - 1, iy + rad); yy++) {
            const ro = yy * nx;
            for (let xx = Math.max(0, ix - rad); xx <= Math.min(nx - 1, ix + rad); xx++) scoreMap[ro + xx] = 0;
          }
        }
      }
    }

    if (!allPanels.length) {
      const cwFb = W / 6;
      return {
        grids: [{ x0: 0, y0: 0, cw: cwFb, ch: cwFb, ncols: 6, nrows: Math.max(2, Math.floor(H / cwFb)) }],
        gray,
        sat,
      };
    }

    allPanels.sort((a, b) => b.score - a.score);
    const bestSc = allPanels[0].score;
    const bestCw = allPanels[0].cw;
    const selected = [];

    const conflicts = (a, b) => {
      const ax0 = a.x0, ay0 = a.y0, ax1 = a.x0 + a.ncols * a.cw, ay1 = a.y0 + a.nrows * a.ch;
      const bx0 = b.x0, by0 = b.y0, bx1 = b.x0 + b.ncols * b.cw, by1 = b.y0 + b.nrows * b.ch;
      const ix = Math.max(0, Math.min(ax1, bx1) - Math.max(ax0, bx0));
      const iy = Math.max(0, Math.min(ay1, by1) - Math.max(ay0, by0));
      const wMin = Math.max(1, Math.min(ax1 - ax0, bx1 - bx0));
      if (ix > 0.40 * wMin) return true;
      const areaMin = Math.max(1, Math.min((ax1 - ax0) * (ay1 - ay0), (bx1 - bx0) * (by1 - by0)));
      return ix * iy > 0.12 * areaMin;
    };

    for (const p of allPanels) {
      if (selected.length >= maxPanels) break;
      if (selected.some((q) => conflicts(p, q))) continue;
      if (selected.length && (p.score < bestSc * 0.50 || Math.abs(p.cw - bestCw) > bestCw * 0.10)) continue;
      selected.push(p);
    }
    selected.sort((a, b) => a.x0 - b.x0);
    return {
      grids: selected.map(({ x0, y0, cw, ch, ncols, nrows }) => ({ x0, y0, cw, ch, ncols, nrows })),
      gray,
      sat,
    };
  }

  detectGrid(W, H, data, override = null) {
    if (override && override.x0 != null) {
      return {
        x0: override.x0,
        y0: override.y0,
        cw: override.cw,
        ch: override.ch ?? override.cw,
        ncols: override.ncols ?? 6,
        nrows: override.nrows,
      };
    }
    const { grids, gray, sat } = this.detectGrids(W, H, data, 1);
    return { ...grids[0], gray, sat };
  }

  classifyRarity(W, H, data, px0, py0, px1, py1) {
    const x0 = Math.max(0, px0 + 2);
    const y0 = Math.max(0, py0 + 2);
    const x1 = Math.min(W, px1 - 2);
    const y1 = Math.min(H, py1 - 2);
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < 6 || h < 6) return "Common";

    const rs = [], gs = [], bs = [], lums = [];
    const addPt = (x, y) => {
      const p = (y * W + x) * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      rs.push(r); gs.push(g); bs.push(b); lums.push((r + g + b) / 3);
    };

    // Bottom glow band (excluding stack count on right and progress bar on very bottom)
    const by0 = Math.max(y0, y1 - 16);
    const by1 = Math.max(by0 + 1, y1 - 5);
    const bx1 = Math.min(x1, x0 + Math.max(4, Math.floor(w * 0.65)));
    for (let y = by0; y < by1; y++) {
      for (let x = x0 + 2; x < bx1; x += 2) addPt(x, y);
    }
    // Lower side edges
    const sy0 = y0 + Math.floor(h / 3);
    const sy1 = Math.max(sy0 + 1, y1 - 6);
    for (let y = sy0; y < sy1; y += 2) {
      for (let dx = 0; dx < 5 && x0 + dx < x1; dx++) addPt(x0 + dx, y);
      for (let dx = 1; dx <= 5 && x1 - dx >= x0; dx++) addPt(x1 - dx, y);
    }
    if (lums.length === 0) return "Common";

    const sortedLums = lums.slice().sort((a, b) => a - b);
    const thresh = sortedLums[Math.floor(sortedLums.length * 0.55)];
    const fR = [], fG = [], fB = [];
    for (let i = 0; i < lums.length; i++) {
      if (lums[i] <= thresh) {
        fR.push(rs[i]); fG.push(gs[i]); fB.push(bs[i]);
      }
    }
    fR.sort((a, b) => a - b);
    fG.sort((a, b) => a - b);
    fB.sort((a, b) => a - b);
    const m = Math.floor(fR.length / 2);
    const R = fR[m], G = fG[m], B = fB[m];

    if (R - B > 22 && G - B > 15 && R > G - 6) return "Legendary";
    if (R - G > 8 && B - G > 6) return "Epic";
    if (G - R > 8 && G - B > 6) return "Uncommon";
    return "Common";
  }

  scoreCrop(srcCanvas, W, H, data, grid, c, r, wc, hc) {
    const px0 = Math.max(0, Math.round(grid.x0 + c * grid.cw) + 2);
    const py0 = Math.max(0, Math.round(grid.y0 + r * grid.ch) + 2);
    const px1 = Math.min(W, Math.round(grid.x0 + (c + wc) * grid.cw) - 2);
    const py1 = Math.min(H, Math.round(grid.y0 + (r + hc) * grid.ch) - 2);
    if (px1 <= px0 + 2 || py1 <= py0 + 2) {
      return { item: null, score: -9, rarity: "Common", hasBar: false, top5: [] };
    }
    const rarity = this.classifyRarity(W, H, data, px0, py0, px1, py1);

    const tw = wc * this.T;
    const th = hc * this.T;
    const tmp = document.createElement("canvas");
    tmp.width = tw;
    tmp.height = th;
    const tctx = tmp.getContext("2d", { willReadFrequently: true });
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = "medium";
    tctx.drawImage(srcCanvas, px0, py0, Math.max(1, px1 - px0), Math.max(1, py1 - py0), 0, 0, tw, th);
    const crop = tctx.getImageData(0, 0, tw, th).data;

    // Per-row 25th percentile background estimate for foreground difference mask
    const fgDiff = new Float32Array(tw * th);
    const rowR = new Float32Array(tw);
    const rowG = new Float32Array(tw);
    const rowB = new Float32Array(tw);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const p = (y * tw + x) * 4;
        rowR[x] = crop[p]; rowG[x] = crop[p + 1]; rowB[x] = crop[p + 2];
      }
      const bR = quickPercentile(rowR, tw, 0.25);
      const bG = quickPercentile(rowG, tw, 0.25);
      const bB = quickPercentile(rowB, tw, 0.25);
      for (let x = 0; x < tw; x++) {
        const p = (y * tw + x) * 4;
        fgDiff[y * tw + x] = (Math.abs(crop[p] - bR) + Math.abs(crop[p + 1] - bG) + Math.abs(crop[p + 2] - bB)) / 3;
      }
    }

    // Valid pixel mask (excludes bottom-right stack count, bottom-left magnifying glass, bottom 2px bar, 1px borders)
    const valid = new Uint8Array(tw * th);
    for (let y = 1; y < th - 2; y++) {
      for (let x = 1; x < tw - 1; x++) {
        if (y >= th - 7 && x >= tw - 10) continue;
        if (y >= th - 7 && x < 7) continue;
        valid[y * tw + x] = 1;
      }
    }

    // Detect white horizontal progress bar near bottom (Filling items!)
    let barBright = 0, barTot = 0;
    for (let y = Math.max(0, th - 3); y < th - 1; y++) {
      for (let x = 3; x < tw - 3; x++) {
        const p = (y * tw + x) * 4;
        if ((crop[p] + crop[p + 1] + crop[p + 2]) / 3 > 175) barBright++;
        barTot++;
      }
    }
    const hasBar = barTot > 0 && barBright / barTot > 0.08;

    // Small ±1px shift tolerance catches sub-pixel grid offsets on thin vertical icons (ammo, rings, earrings, etc.)
    const shifts = (wc === 1 && hc === 1)
      ? [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]
      : [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]];

    const cands = this.templatesByWH.get(`${wc}x${hc}`) || [];
    const scored = [];

    for (let k = 0; k < cands.length; k++) {
      const cand = cands[k];
      const it = cand.item;
      const rarMatch = it.rarity === rarity;
      if (!rarMatch) {
        if ((rarity === "Epic" || rarity === "Legendary") && it.rarity !== "Exotic") continue;
        if ((rarity === "Uncommon" || rarity === "Common") && (it.rarity === "Epic" || it.rarity === "Legendary")) continue;
      }

      let statePen = 0;
      if (it.state === "Filling") statePen = hasBar ? 0.22 : -0.18;
      else if (it.state === "Full") statePen = hasBar ? -0.18 : 0;

      const tmpl = cand.rgba;
      let bestShiftScore = -9;

      for (let si = 0; si < shifts.length; si++) {
        const dx = shifts[si][0];
        const dy = shifts[si][1];
        const yStart = Math.max(1, 1 + dy);
        const yEnd = Math.min(th - 2, th + dy);
        const xStart = Math.max(1, 1 + dx);
        const xEnd = Math.min(tw - 1, tw + dx);

        let fgN = 0, bgN = 0, unexp = 0, fgCov = 0;
        let sTr = 0, sTg = 0, sTb = 0, sCr = 0, sCg = 0, sCb = 0, l1Sum = 0;

        for (let cy = yStart; cy < yEnd; cy++) {
          const ty = cy - dy;
          const cRow = cy * tw;
          const tRow = ty * tw;
          for (let cx = xStart; cx < xEnd; cx++) {
            const ci = cRow + cx;
            if (!valid[ci]) continue;
            const tp = (tRow + (cx - dx)) * 4;
            const a = tmpl[tp + 3];
            if (a > 100) {
              fgN++;
              const cp = ci * 4;
              const tr = tmpl[tp], tg = tmpl[tp + 1], tb = tmpl[tp + 2];
              const cr = crop[cp], cg = crop[cp + 1], cb = crop[cp + 2];
              sTr += tr; sTg += tg; sTb += tb;
              sCr += cr; sCg += cg; sCb += cb;
              l1Sum += Math.abs(tr - cr) + Math.abs(tg - cg) + Math.abs(tb - cb);
              if (fgDiff[ci] > 12) fgCov++;
            } else if (a < 20) {
              bgN++;
              if (fgDiff[ci] > 18) unexp++;
            }
          }
        }
        if (fgN < 10) continue;

        const mTr = sTr / fgN, mTg = sTg / fgN, mTb = sTb / fgN;
        const mCr = sCr / fgN, mCg = sCg / fgN, mCb = sCb / fgN;
        let dot = 0, nT = 0, nC = 0;
        for (let cy = yStart; cy < yEnd; cy++) {
          const ty = cy - dy;
          const cRow = cy * tw;
          const tRow = ty * tw;
          for (let cx = xStart; cx < xEnd; cx++) {
            const ci = cRow + cx;
            if (!valid[ci]) continue;
            const tp = (tRow + (cx - dx)) * 4;
            if (tmpl[tp + 3] <= 100) continue;
            const cp = ci * 4;
            const dTr = tmpl[tp] - mTr, dTg = tmpl[tp + 1] - mTg, dTb = tmpl[tp + 2] - mTb;
            const dCr = crop[cp] - mCr, dCg = crop[cp + 1] - mCg, dCb = crop[cp + 2] - mCb;
            dot += dTr * dCr + dTg * dCg + dTb * dCb;
            nT += dTr * dTr + dTg * dTg + dTb * dTb;
            nC += dCr * dCr + dCg * dCg + dCb * dCb;
          }
        }

        const corr = dot / (Math.sqrt(nT * nC) + 1e-6);
        const l1 = l1Sum / (fgN * 3 * 255);
        const unexpRate = bgN > 8 ? unexp / bgN : 0;
        const fgCovRate = fgCov / fgN;
        const sc = corr - 0.85 * l1 - 0.55 * unexpRate + 0.25 * fgCovRate;
        if (sc > bestShiftScore) bestShiftScore = sc;
      }

      if (bestShiftScore <= -8) continue;
      const rarBonus = rarMatch ? 0.08 : -0.05;
      scored.push({ item: it, score: bestShiftScore + rarBonus + statePen });
    }

    scored.sort((a, b) => b.score - a.score);
    const top5 = scored.slice(0, 5);
    return {
      item: top5[0]?.item || null,
      score: top5[0]?.score ?? -1,
      rarity,
      hasBar,
      top5,
    };
  }

  _scanPanel(canvas, W, H, data, gray, sat, grid) {
    const { x0, y0, cw, ch, ncols, nrows } = grid;
    const cellEmpty = Array.from({ length: nrows }, () => new Uint8Array(ncols));
    const cellStd = Array.from({ length: nrows }, () => new Float32Array(ncols));
    const cellRar = Array.from({ length: nrows }, () => new Array(ncols).fill("Common"));

    // 1. Per-cell empty + rarity detection (handles transparent walls & locked-X slots)
    for (let r = 0; r < nrows; r++) {
      for (let c = 0; c < ncols; c++) {
        const px0 = Math.round(x0 + c * cw);
        const py0 = Math.round(y0 + r * ch);
        const px1 = Math.round(x0 + (c + 1) * cw);
        const py1 = Math.round(y0 + (r + 1) * ch);
        let sum = 0, sum2 = 0, satSum = 0, n = 0;
        const ix0 = Math.max(0, px0 + 7), ix1 = Math.min(W, px1 - 7);
        const iy0 = Math.max(0, py0 + 7), iy1 = Math.min(H, py1 - 7);
        for (let y = iy0; y < iy1; y++) {
          for (let x = ix0; x < ix1; x++) {
            const p = (y * W + x) * 4;
            const rv = data[p], gv = data[p + 1], bv = data[p + 2];
            sum += rv + gv + bv;
            sum2 += rv * rv + gv * gv + bv * bv;
            const mx = rv > gv ? (rv > bv ? rv : bv) : (gv > bv ? gv : bv);
            const mn = rv < gv ? (rv < bv ? rv : bv) : (gv < bv ? gv : bv);
            satSum += mx - mn;
            n++;
          }
        }
        const n3 = Math.max(1, n * 3);
        const mean = sum / n3;
        const std = Math.sqrt(Math.max(0, sum2 / n3 - mean * mean));
        const meanSat = satSum / Math.max(1, n);
        cellStd[r][c] = std;
        if (n === 0 || std < 7.5 || (std < 10.0 && meanSat < 12.5)) {
          cellEmpty[r][c] = 1;
          cellRar[r][c] = "Empty";
        } else {
          cellRar[r][c] = this.classifyRarity(W, H, data, px0, py0, px1, py1);
        }
      }
    }

    // 2. Seam divider strength
    const vStr = Array.from({ length: nrows }, () => new Float32Array(Math.max(0, ncols - 1)));
    const hStr = Array.from({ length: Math.max(0, nrows - 1) }, () => new Float32Array(ncols));

    for (let r = 0; r < nrows; r++) {
      for (let c = 0; c < ncols - 1; c++) {
        if (cellEmpty[r][c] || cellEmpty[r][c + 1]) { vStr[r][c] = 1; continue; }
        const r1 = cellRar[r][c], r2 = cellRar[r][c + 1];
        if (r1 !== "Common" && r2 !== "Common" && r1 !== r2) { vStr[r][c] = 1; continue; }
        const sx = Math.round(x0 + (c + 1) * cw);
        const py0 = Math.max(0, Math.round(y0 + r * ch) + 3);
        const py1 = Math.min(H, Math.round(y0 + (r + 1) * ch) - 3);
        if (py1 <= py0 || sx < 0 || sx >= W) { vStr[r][c] = 1; continue; }
        let allCnt = 0, topCnt = 0, tot = 0, topTot = 0;
        for (let y = py0; y < py1; y++) {
          const ro = y * W;
          let mg = 0, ms = 255;
          for (let dx = -1; dx <= 1; dx++) {
            const xi = Math.min(W - 1, Math.max(0, sx + dx));
            if (gray[ro + xi] > mg) mg = gray[ro + xi];
            if (sat[ro + xi] < ms) ms = sat[ro + xi];
          }
          const xl = Math.max(0, sx - 4), xr = Math.min(W - 1, sx + 4);
          const fl = gray[ro + xl], fr = gray[ro + xr];
          const fs = 0.5 * (sat[ro + xl] + sat[ro + xr]);
          const isR = ms < 22 && mg > 38 && mg < 95 && ((mg > fl + 2.5 && mg > fr + 2.5) || fs > ms + 7);
          if (isR) {
            allCnt++;
            if (tot < 18) topCnt++;
          }
          if (tot < 18) topTot++;
          tot++;
        }
        vStr[r][c] = Math.max(allCnt / Math.max(1, tot), 0.75 * (topCnt / Math.max(1, topTot)));
      }
    }

    for (let r = 0; r < nrows - 1; r++) {
      for (let c = 0; c < ncols; c++) {
        if (cellEmpty[r][c] || cellEmpty[r + 1][c]) { hStr[r][c] = 1; continue; }
        const r1 = cellRar[r][c], r2 = cellRar[r + 1][c];
        if (r1 !== "Common" && r2 !== "Common" && r1 !== r2) { hStr[r][c] = 1; continue; }
        const sy = Math.round(y0 + (r + 1) * ch);
        const px0 = Math.max(0, Math.round(x0 + c * cw) + 4);
        const px1 = Math.min(W, Math.round(x0 + (c + 1) * cw) - 4);
        if (px1 <= px0 || sy < 0 || sy >= H) { hStr[r][c] = 1; continue; }
        let cnt = 0, tot = 0;
        for (let x = px0; x < px1; x++) {
          let above = 0, below = 0, mg = 0, ms = 255;
          for (let dy = -5; dy <= -3; dy++) above += gray[Math.max(0, sy + dy) * W + x];
          above /= 3;
          for (let dy = 2; dy <= 4; dy++) below += gray[Math.min(H - 1, sy + dy) * W + x];
          below /= 3;
          for (let dy = -1; dy <= 1; dy++) {
            const idx = Math.min(H - 1, Math.max(0, sy + dy)) * W + x;
            if (gray[idx] > mg) mg = gray[idx];
            if (sat[idx] < ms) ms = sat[idx];
          }
          if (below < 60 && ((mg > below + 4.5 && ms < 22) || above > below + 9)) cnt++;
          tot++;
        }
        hStr[r][c] = cnt / Math.max(1, tot);
      }
    }

    // 3. Connected components + valid rectangle splitting
    const TH_V = 0.22, TH_H = 0.28;
    const validShapes = new Set(["1x1", "1x2", "2x1", "2x2", "3x2", "4x2"]);
    const splitRect = (r0, c0, r1, c1) => {
      const wc = c1 - c0 + 1, hc = r1 - r0 + 1;
      if (validShapes.has(`${wc}x${hc}`)) return [{ c: c0, r: r0, wc, hc }];
      let best = -1, axis = "v", pos = c0;
      for (let c = c0; c < c1; c++) {
        let s = 0;
        for (let r = r0; r <= r1; r++) s += vStr[r][c];
        s /= hc;
        if (s > best) { best = s; axis = "v"; pos = c; }
      }
      for (let r = r0; r < r1; r++) {
        let s = 0;
        for (let c = c0; c <= c1; c++) s += hStr[r][c];
        s /= wc;
        if (s > best) { best = s; axis = "h"; pos = r; }
      }
      if (axis === "v") return [...splitRect(r0, c0, r1, pos), ...splitRect(r0, pos + 1, r1, c1)];
      return [...splitRect(r0, c0, pos, c1), ...splitRect(pos + 1, c0, r1, c1)];
    };

    const visited = Array.from({ length: nrows }, () => new Uint8Array(ncols));
    const rawBoxes = [];
    for (let r = 0; r < nrows; r++) {
      for (let c = 0; c < ncols; c++) {
        if (cellEmpty[r][c] || visited[r][c]) continue;
        const stack = [[r, c]], comp = [];
        visited[r][c] = 1;
        while (stack.length) {
          const [cr, cc] = stack.pop();
          comp.push([cr, cc]);
          if (cc + 1 < ncols && !visited[cr][cc + 1] && vStr[cr][cc] < TH_V) { visited[cr][cc + 1] = 1; stack.push([cr, cc + 1]); }
          if (cc - 1 >= 0 && !visited[cr][cc - 1] && vStr[cr][cc - 1] < TH_V) { visited[cr][cc - 1] = 1; stack.push([cr, cc - 1]); }
          if (cr + 1 < nrows && !visited[cr + 1][cc] && hStr[cr][cc] < TH_H) { visited[cr + 1][cc] = 1; stack.push([cr + 1, cc]); }
          if (cr - 1 >= 0 && !visited[cr - 1][cc] && hStr[cr - 1][cc] < TH_H) { visited[cr - 1][cc] = 1; stack.push([cr - 1, cc]); }
        }
        let r0 = nrows, r1 = -1, c0 = ncols, c1 = -1;
        for (const [cr, cc] of comp) {
          if (cr < r0) r0 = cr; if (cr > r1) r1 = cr;
          if (cc < c0) c0 = cc; if (cc > c1) c1 = cc;
        }
        const wc = c1 - c0 + 1, hc = r1 - r0 + 1;
        if (comp.length === wc * hc) {
          rawBoxes.push(...splitRect(r0, c0, r1, c1));
        } else {
          const set = new Set(comp.map(([cr, cc]) => `${cr},${cc}`));
          const used = new Set();
          comp.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
          for (const [cr, cc] of comp) {
            const k = `${cr},${cc}`;
            if (used.has(k)) continue;
            const kDn = `${cr + 1},${cc}`, kRt = `${cr},${cc + 1}`;
            if (set.has(kDn) && !used.has(kDn) && hStr[cr][cc] < TH_H) {
              used.add(k); used.add(kDn); rawBoxes.push({ c: cc, r: cr, wc: 1, hc: 2 });
            } else if (set.has(kRt) && !used.has(kRt) && vStr[cr][cc] < TH_V) {
              used.add(k); used.add(kRt); rawBoxes.push({ c: cc, r: cr, wc: 2, hc: 1 });
            } else {
              used.add(k); rawBoxes.push({ c: cc, r: cr, wc: 1, hc: 1 });
            }
          }
        }
      }
    }

    // 4. Match-guided split refinement
    const refined = [];
    for (const b of rawBoxes) {
      const m = this.scoreCrop(canvas, W, H, data, grid, b.c, b.r, b.wc, b.hc);
      if (b.wc === 2 && b.hc === 2 && m.score < 0.65) {
        const a1 = this.scoreCrop(canvas, W, H, data, grid, b.c, b.r, 1, 2);
        const a2 = this.scoreCrop(canvas, W, H, data, grid, b.c + 1, b.r, 1, 2);
        const b1 = this.scoreCrop(canvas, W, H, data, grid, b.c, b.r, 2, 1);
        const b2 = this.scoreCrop(canvas, W, H, data, grid, b.c, b.r + 1, 2, 1);
        const vAvg = 0.5 * (a1.score + a2.score);
        const hAvg = 0.5 * (b1.score + b2.score);
        if (Math.max(vAvg, hAvg) > m.score + 0.16) {
          if (vAvg >= hAvg) {
            refined.push({ c: b.c, r: b.r, wc: 1, hc: 2, ...a1 });
            refined.push({ c: b.c + 1, r: b.r, wc: 1, hc: 2, ...a2 });
          } else {
            refined.push({ c: b.c, r: b.r, wc: 2, hc: 1, ...b1 });
            refined.push({ c: b.c, r: b.r + 1, wc: 2, hc: 1, ...b2 });
          }
          continue;
        }
      } else if (b.wc === 2 && b.hc === 1 && m.score < 0.58) {
        const a1 = this.scoreCrop(canvas, W, H, data, grid, b.c, b.r, 1, 1);
        const a2 = this.scoreCrop(canvas, W, H, data, grid, b.c + 1, b.r, 1, 1);
        if (0.5 * (a1.score + a2.score) > m.score + 0.14) {
          refined.push({ c: b.c, r: b.r, wc: 1, hc: 1, ...a1 });
          refined.push({ c: b.c + 1, r: b.r, wc: 1, hc: 1, ...a2 });
          continue;
        }
      } else if (b.wc === 1 && b.hc === 2 && m.score < 0.58) {
        const a1 = this.scoreCrop(canvas, W, H, data, grid, b.c, b.r, 1, 1);
        const a2 = this.scoreCrop(canvas, W, H, data, grid, b.c, b.r + 1, 1, 1);
        if (0.5 * (a1.score + a2.score) > m.score + 0.14) {
          refined.push({ c: b.c, r: b.r, wc: 1, hc: 1, ...a1 });
          refined.push({ c: b.c, r: b.r + 1, wc: 1, hc: 1, ...a2 });
          continue;
        }
      }
      refined.push({ ...b, ...m });
    }

    // 5. Greedy best-gain-first merge refinement for split 1x1s -> 1x2 or 2x1
    const byCR = new Map();
    refined.forEach((b, idx) => {
      if (b.wc === 1 && b.hc === 1) byCR.set(`${b.c},${b.r}`, idx);
    });
    const mergeCands = [];
    refined.forEach((b, i) => {
      if (b.wc !== 1 || b.hc !== 1 || b.score >= 0.70) return;
      const dn = byCR.get(`${b.c},${b.r + 1}`);
      if (dn != null) {
        const mRes = this.scoreCrop(canvas, W, H, data, grid, b.c, b.r, 1, 2);
        const gain = mRes.score - 0.5 * (b.score + refined[dn].score);
        if (gain > 0.20 && mRes.score > 0.52) {
          mergeCands.push({ gain, i, j: dn, box: { c: b.c, r: b.r, wc: 1, hc: 2, ...mRes } });
        }
      }
      const rt = byCR.get(`${b.c + 1},${b.r}`);
      if (rt != null) {
        const mRes = this.scoreCrop(canvas, W, H, data, grid, b.c, b.r, 2, 1);
        const gain = mRes.score - 0.5 * (b.score + refined[rt].score);
        if (gain > 0.20 && mRes.score > 0.52) {
          mergeCands.push({ gain, i, j: rt, box: { c: b.c, r: b.r, wc: 2, hc: 1, ...mRes } });
        }
      }
    });
    mergeCands.sort((a, b) => b.gain - a.gain);
    const mergedIdx = new Set();
    const finalBoxes = [];
    for (const mc of mergeCands) {
      if (mergedIdx.has(mc.i) || mergedIdx.has(mc.j)) continue;
      mergedIdx.add(mc.i);
      mergedIdx.add(mc.j);
      finalBoxes.push(mc.box);
    }
    refined.forEach((b, i) => {
      if (!mergedIdx.has(i)) finalBoxes.push(b);
    });

    finalBoxes.sort((a, b) => a.r - b.r || a.c - b.c);
    // Drop ghost transparent-wall empty slots (low local contrast + poor template match)
    const cleanedBoxes = finalBoxes.filter((b) => !(b.wc === 1 && b.hc === 1 && cellStd[b.r][b.c] < 14 && b.score < 0.36));
    return cleanedBoxes.map((b) => ({
      c: b.c,
      r: b.r,
      wc: b.wc,
      hc: b.hc,
      px0: Math.max(1, Math.round(x0 + b.c * cw) + 2),
      py0: Math.max(1, Math.round(y0 + b.r * ch) + 2),
      px1: Math.min(W - 1, Math.round(x0 + (b.c + b.wc) * cw) - 2),
      py1: Math.min(H - 1, Math.round(y0 + (b.r + b.hc) * ch) - 2),
      item: b.item,
      score: b.score,
      rarity: b.rarity,
      hasBar: b.hasBar,
      top5: b.top5,
      manual: false,
    }));
  }

  scan(img, gridOverride = null) {
    if (!this.ready) throw new Error("Scanner not initialized");
    const { W, H, data, canvas } = this.imageToPixels(img);

    let grids, gray, sat;
    if (gridOverride && gridOverride.x0 != null) {
      grids = [{
        x0: gridOverride.x0,
        y0: gridOverride.y0,
        cw: gridOverride.cw,
        ch: gridOverride.ch ?? gridOverride.cw,
        ncols: gridOverride.ncols ?? 6,
        nrows: gridOverride.nrows,
      }];
      gray = new Float32Array(W * H);
      sat = new Float32Array(W * H);
      for (let i = 0, p = 0; i < W * H; i++, p += 4) {
        const r = data[p], g = data[p + 1], b = data[p + 2];
        gray[i] = (r + g + b) / 3;
        const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        sat[i] = mx - mn;
      }
    } else {
      const det = this.detectGrids(W, H, data, 2);
      grids = det.grids;
      gray = det.gray;
      sat = det.sat;
    }

    const slots = [];
    for (const g of grids) {
      const panelSlots = this._scanPanel(canvas, W, H, data, gray, sat, g);
      for (const s of panelSlots) {
        s.slotId = slots.length;
        slots.push(s);
      }
    }

    return {
      width: W,
      height: H,
      grid: grids[0],
      grids,
      slots,
    };
  }
}

function quickMedian(arr, len) {
  const s = Array.from(arr.subarray(0, len)).sort((a, b) => a - b);
  return s[Math.floor(len / 2)] ?? 0;
}

function quickPercentile(arr, len, p) {
  const s = Array.from(arr.subarray(0, len)).sort((a, b) => a - b);
  return s[Math.min(len - 1, Math.floor(len * p))] ?? 0;
}

// Evaluate verdict for an item given enabled collection tiers
export function evaluateItem(item, enabledTiers, t, lang) {
  if (!item) {
    return { status: "SELL", badge: "?", verdict: t.verdictSell, activeCols: [], disabledCols: [] };
  }
  const activeCols = (item.cols || []).filter((c) => enabledTiers[c.group]);
  const disabledCols = (item.cols || []).filter((c) => !enabledTiers[c.group]);

  // Special non-collection keep items (Filling, Keys, Tools, Barters, Raid)
  if (item.role === "filling") {
    const isBank = item.en.toLowerCase().includes("deposit box");
    const isBarter = Boolean(item.barter);
    return {
      status: "KEEP",
      badge: isBank ? t.badgeBank : isBarter ? t.badgeFillBarter : t.badgeFill,
      verdict: t.verdictKeepFill,
      activeCols,
      disabledCols,
    };
  }
  if (item.role === "key") {
    return { status: "KEEP", badge: t.badgeKey, verdict: t.verdictKeepKey, activeCols, disabledCols };
  }
  if (item.role === "tool") {
    return { status: "KEEP", badge: t.badgeSafe, verdict: t.verdictKeepTool, activeCols, disabledCols };
  }
  if (item.role === "barter") {
    return { status: "KEEP", badge: t.badgeBarter, verdict: t.verdictKeepBarter, activeCols, disabledCols };
  }
  if (item.role === "raid") {
    return { status: "KEEP", badge: t.badgeRaid, verdict: t.verdictKeepRaid, activeCols, disabledCols };
  }

  // Utility / Gear / Casino
  if (item.role === "casino") {
    return { status: "UTIL", badge: t.badgeCasino, verdict: t.verdictCasino, activeCols, disabledCols };
  }
  if (["weapon", "armor", "ammo", "grenade", "bag", "meds", "crypto"].includes(item.role)) {
    const map = {
      weapon: t.badgeGun,
      armor: t.badgeArmor,
      ammo: t.badgeAmmo,
      grenade: t.badgeNade,
      bag: t.badgeBag,
      meds: t.badgeMeds,
      crypto: t.badgeCrypto,
    };
    return { status: "UTIL", badge: map[item.role], verdict: t.verdictUtil, activeCols, disabledCols };
  }

  // Collection items
  if (activeCols.length > 0) {
    const prefixMap = lang === "de"
      ? { Basic: "G", Additional: "Z", Special: "B", Unique: "E" }
      : lang === "pt"
        ? { Basic: "B", Additional: "A", Special: "E", Unique: "U" }
        : { Basic: "B", Additional: "A", Special: "S", Unique: "U" };
    const codes = activeCols.map((c) => `${prefixMap[c.group]}${c.slug.split("-")[1]}`);
    return {
      status: "KEEP",
      badge: codes.slice(0, 2).join("/"),
      verdict: t.verdictKeepCol,
      activeCols,
      disabledCols,
    };
  }

  return {
    status: "SELL",
    badge: t.badgeSell,
    verdict: t.verdictSell,
    activeCols: [],
    disabledCols,
  };
}
