const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function predict(model, row) {
  let value = model.initial;
  for (const tree of model.trees) {
    let node = tree[0];
    while (Array.isArray(node)) {
      const [index, threshold, left, right] = node;
      node = tree[Math.fround(row[index]) <= threshold ? left : right];
    }
    value += node;
  }
  return model.link === "logit" ? 1 / (1 + Math.exp(-value)) : value;
}

export function profileVector(model, profile) {
  const text = (profile.Description || "").toLowerCase();
  const tokens = text.match(/[a-z0-9]+/g) || [];
  const vocab = new Set(tokens);
  return [
    ...model.numeric.map(key => Number(profile[key]) || 0),
    ...Object.entries(model.categories).flatMap(([key, values]) => values.map(value => Number(String(profile[key] ?? "") === value))),
    Math.min(Array.from(text).length, 4000), Math.min(tokens.length, 600), Math.min(vocab.size, 300),
    Math.min((text.match(/[.!?]/g) || []).length, 40), Number(/[0-9]/.test(text)),
    ...model.words.map(word => Number(vocab.has(word))),
  ];
}

export const riskScore = (model, profile) => predict(model.risk, profileVector(model, profile));
export const HIGH_RISK = 0.6;
export const PCT = n => `${(Math.floor(1000 * n) / 10).toFixed(1)}%`;

export function explainRisk(model, profile) {
  const [breed, breedLabel] = String(profile.Type) === "2" ? ["266", "Domestic Short Hair"] : ["307", "Mixed Breed"];
  const groups = [
    ["Age", { Age: 12 }, "compared with 12 months"],
    ["Adoption fee", { Fee: 0 }, "compared with MYR 0"],
    ["Photo count", { PhotoAmt: 3 }, "compared with 3 photos"],
    ["Breed", { Breed1: breed, Breed2: "0" }, `compared with ${breedLabel} only`],
    ["Color", { Color1: "0", Color2: "0", Color3: "0" }, "compared with color not recorded"],
    ["Gender", { Gender: "3" }, "compared with the mixed gender category"],
    ["Adult size", { MaturitySize: "0" }, "compared with size not recorded"],
    ["Fur length", { FurLength: "0" }, "compared with fur length not recorded"],
    ["Health", { Health: "0" }, "compared with health not recorded"],
    ["Vaccination", { Vaccinated: "3" }, "compared with vaccination unknown"],
    ["Deworming", { Dewormed: "3" }, "compared with deworming unknown"],
    ["Sterilization", { Sterilized: "3" }, "compared with sterilization unknown"],
    ["State", { State: "0" }, "compared with state not recorded"],
    ["Description", { Description: "" }, "compared with a blank description"],
  ];
  const base = riskScore(model, profile);
  return groups.map(([feature, ref, comparison]) => ({
    feature, comparison, points: 100 * (base - riskScore(model, { ...profile, ...ref })),
  })).sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
}

export function photoVector(rgba, side, width, height) {
  const y = new Float64Array(side * side), sat = new Float64Array(y.length);
  const rgb = [0, 0, 0], hist = Array(8).fill(0);
  let ySum = 0, ySq = 0, sSum = 0, sSq = 0, dark = 0, bright = 0;
  let midSum = 0, midSq = 0, midSat = 0, midN = 0;
  let dx = 0, dy = 0, lap = 0, lapSq = 0;
  const xBands = [0, 0, 0], yBands = [0, 0, 0], xCounts = [0, 0, 0], yCounts = [0, 0, 0];
  for (let row = 0; row < side; row++) {
    for (let col = 0; col < side; col++) {
      const i = row * side + col;
      const r = rgba[4 * i] / 255, g = rgba[4 * i + 1] / 255, b = rgba[4 * i + 2] / 255;
      rgb[0] += r; rgb[1] += g; rgb[2] += b;
      const l = y[i] = r * .299 + g * .587 + b * .114;
      const s = sat[i] = Math.max(r, g, b) - Math.min(r, g, b);
      ySum += l; ySq += l * l; sSum += s; sSq += s * s;
      dark += l < .15; bright += l > .85;
      if (l >= 0 && l < 1) hist[Math.floor(l * 8)]++;
      if (row >= side / 4 && row < side * 3 / 4 && col >= side / 4 && col < side * 3 / 4) {
        midSum += l; midSq += l * l; midSat += s; midN++;
      }
    }
  }
  for (let row = 0; row < side; row++) {
    for (let col = 0; col < side; col++) {
      const i = row * side + col, xr = Math.floor(row * 3 / side), yc = Math.floor(col * 3 / side);
      if (col < side - 1) {
        const d = Math.abs(y[i] - y[i + 1]); dx += d; xBands[xr] += d; xCounts[xr]++;
      }
      if (row < side - 1) {
        const d = Math.abs(y[i] - y[i + side]); dy += d; yBands[yc] += d; yCounts[yc]++;
      }
      if (row && col && row < side - 1 && col < side - 1) {
        const d = 4 * y[i] - y[i - side] - y[i + side] - y[i - 1] - y[i + 1];
        lap += Math.abs(d); lapSq += d * d;
      }
    }
  }
  const n = y.length, grad = side * (side - 1), interior = (side - 2) ** 2;
  const std = (sum, sq, count) => Math.sqrt(Math.max(0, sq / count - (sum / count) ** 2));
  return [
    clamp(Math.log(width / height), -2, 2), Math.log1p(Math.min(width * height, 20e6)),
    ...rgb.map(v => v / n), ySum / n, std(ySum, ySq, n), sSum / n, std(sSum, sSq, n),
    dark / n, bright / n, dx / grad, dy / grad, lap / interior, lapSq / interior,
    midSum / midN, std(midSum, midSq, midN), (ySum - midSum) / (n - midN),
    midSat / midN, (sSum - midSat) / (n - midN),
    ...xBands.map((v, i) => v / xCounts[i]), ...yBands.map((v, i) => v / yCounts[i]),
    ...hist.map(v => v / n),
  ];
}

export async function scorePhotos(model, files) {
  const seen = new Set(), scored = [], issues = [];
  const selected = Array.from(files).slice(0, 6);
  if (files.length > selected.length) issues.push("Only the first six files were considered.");
  for (const [index, file] of selected.entries()) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
      issues.push(`Photo ${index + 1}: choose a JPG, PNG or WebP below 8 MB.`);
      continue;
    }
    try {
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())), b => b.toString(16).padStart(2, "0")).join("");
      if (seen.has(digest)) {
        issues.push(`Photo ${index + 1}: exact duplicate ignored.`);
        continue;
      }
      const image = await createImageBitmap(file);
      try {
        if (image.width * image.height > 24e6 || image.width < 48 || image.height < 48) {
          issues.push(`Photo ${index + 1}: use 48 × 48 pixels or larger, up to 24 megapixels.`);
          continue;
        }
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = model.side;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.imageSmoothingEnabled = false;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, model.side, model.side);
        ctx.drawImage(image, 0, 0, model.side, model.side);
        const vector = photoVector(ctx.getImageData(0, 0, model.side, model.side).data, model.side, image.width, image.height);
        const score = clamp(predict(model.appeal, vector), 1, 100);
        const hint = vector[9] > .35 ? "Try diffuse daylight and retake this dark photo."
          : vector[10] > .35 ? "Try shaded light to preserve bright details."
          : vector[13] < .04 ? "Check focus on the eyes before retaking."
          : "Check that the pet is clearly visible against a simple background.";
        seen.add(digest);
        scored.push({ index, file, score, hint });
      } finally {
        image.close();
      }
    } catch {
      issues.push(`Photo ${index + 1}: could not read this image.`);
    }
  }
  return { ranked: scored.sort((a, b) => b.score - a.score || a.index - b.index), issues };
}
