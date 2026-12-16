const MAX_LINK = 1800;
const MAX_ROWS = 200;
const MAX_CSV_BYTES = 512_000;
export const RATES = {
  "1": { vet: 80, vaccination: 55, sterilization: 200, food: 100 },
  "2": { vet: 70, vaccination: 55, sterilization: 140, food: 65 },
};
export const money = n => new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" }).format(n);
export const COST_LABELS = { vet: "Vet reserve", vaccination: "Vaccination", sterilization: "Sterilization", food: "Food" };
export const numericLimits = { Age: [0, 360], Fee: [0, 10000], PhotoAmt: [0, 30] };
export const FIELD_OPTIONS = {
  Type: { 1: "Dog", 2: "Cat" },
  Gender: { 1: "Male", 2: "Female", 3: "Mixed" },
  MaturitySize: { 0: "Not recorded", 1: "Small", 2: "Medium", 3: "Large", 4: "Extra large" },
  FurLength: { 0: "Not recorded", 1: "Short", 2: "Medium", 3: "Long" },
  Vaccinated: { 1: "Yes", 2: "No", 3: "Not sure" },
  Dewormed: { 1: "Yes", 2: "No", 3: "Not sure" },
  Sterilized: { 1: "Yes", 2: "No", 3: "Not sure" },
  Health: { 0: "Not recorded", 1: "Healthy", 2: "Minor injury", 3: "Serious injury" },
};
export const names = {
  Name: "Pet name", Type: "Species", Age: "Age (months)", Breed1: "Primary breed", Breed2: "Secondary breed",
  Gender: "Gender", Color1: "Primary color", Color2: "Secondary color", Color3: "Third color",
  MaturitySize: "Adult size", FurLength: "Fur length", Vaccinated: "Vaccinated", Dewormed: "Dewormed",
  Sterilized: "Sterilized", Health: "Health", Fee: "Adoption fee (MYR)", State: "Malaysian state",
  PhotoAmt: "Existing listing photos", Description: "Listing description",
};
const has = (obj, key) => Object.hasOwn(obj, key);
export function optionsFor(field, lookups, type) {
  if (field.startsWith("Breed")) return { 0: "Not recorded", ...Object.fromEntries(
    Object.entries(lookups.breed).filter(([id]) => lookups.breedType[id] === type)),
  };
  if (field.startsWith("Color")) return { 0: "Not recorded", ...lookups.color };
  if (field === "State") return { 0: "Not recorded", ...lookups.state };
  return FIELD_OPTIONS[field];
}

export function normalizeProfile(raw, lookups) {
  const type = String(raw.Type ?? "").trim();
  if (!has(FIELD_OPTIONS.Type, type)) throw new Error("Species (Type) must be 1 for dog or 2 for cat.");
  const name = String(raw.Name ?? "").trim();
  if (name.length > 55) throw new Error("Pet name must be 55 characters or fewer.");
  const profile = { Name: name || "Unnamed pet", Type: type, Description: String(raw.Description ?? "").trim() };
  if (profile.Description.length > 1600) throw new Error("Listing description must be 1,600 characters or fewer.");
  for (const [field, [min, max]] of Object.entries(numericLimits)) {
    const input = String(raw[field] ?? "").trim();
    const value = Number(input);
    if ((!input && field === "Age") || (input && !/^\d+(?:\.\d+)?$/.test(input))
      || !Number.isFinite(value) || value < min || value > max || (field !== "Fee" && !Number.isInteger(value))) {
      throw new Error(`${names[field]} must be ${field === "Fee" ? "a number" : "a whole number"} between ${min} and ${max}.`);
    }
    profile[field] = value;
  }
  for (const field of Object.keys(names).filter(k => !(k in profile))) {
    const choices = optionsFor(field, lookups, type);
    const fallback = has(choices, "0") ? "0" : "3";
    const value = String(raw[field] ?? "").trim() || fallback;
    if (!has(choices, value)) throw new Error(`${names[field]}: unrecognized schema code ${value.slice(0, 20)}.`);
    profile[field] = value;
  }
  return profile;
}

export function estimate(profile, months) {
  const rate = RATES[profile.Type];
  if (!rate || !Number.isInteger(months) || months < 1 || months > 6) throw new Error("Select 1 to 6 months of care.");
  const costs = {
    vet: rate.vet, vaccination: profile.Vaccinated === "1" ? 0 : rate.vaccination,
    sterilization: profile.Sterilized === "1" ? 0 : rate.sterilization, food: rate.food * months,
  };
  return { costs, goal: Object.values(costs).reduce((sum, n) => sum + n, 0) };
}

const b64 = bytes => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const bytes = text => new TextEncoder().encode(text);
const digest = async value => b64(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(value)))).slice(0, 22);
const campaignKeys = ["v", "id", "name", "species", "shelter", "story", "months", "costs", "goal"];
function validateCampaign(value) {
  const safeText = (s, max) => typeof s === "string" && !!s.trim() && s.length <= max && !/[\u0000-\u001f\u007f]/.test(s);
  const rate = RATES[value?.species];
  if (!value || Object.keys(value).join(",") !== campaignKeys.join(",") || value.v !== 1
    || !/^[\da-f]{32}$/.test(value.id) || !safeText(value.name, 55) || !safeText(value.shelter, 50) || !safeText(value.story, 240)
    || !rate || !Number.isInteger(value.months) || value.months < 1 || value.months > 6
    || !Array.isArray(value.costs) || value.costs.length !== 4
    || value.costs[0] !== rate.vet || ![0, rate.vaccination].includes(value.costs[1])
    || ![0, rate.sterilization].includes(value.costs[2]) || value.costs[3] !== rate.food * value.months
    || value.goal !== value.costs.reduce((sum, n) => sum + n, 0)) {
    throw new Error("This campaign data is invalid.");
  }
  return value;
}

export function makeCampaign(profile, details) {
  const months = Number(details.months);
  const { costs, goal } = estimate(profile, months);
  return validateCampaign({
    v: 1, id: crypto.randomUUID().replaceAll("-", ""), name: profile.Name, species: profile.Type,
    shelter: String(details.shelter).trim().replace(/\s+/g, " "),
    story: String(details.story).trim().replace(/\s+/g, " "),
    months, costs: Object.values(costs), goal,
  });
}

export async function campaignUrl(value, base) {
  const payload = b64(bytes(JSON.stringify(validateCampaign(value))));
  if (payload.length > MAX_LINK) throw new Error("This story makes the share link too long. Shorten it and try again.");
  const link = new URL(base);
  link.hash = `campaign=${payload}.${await digest(payload)}`;
  return link.href;
}

export async function readCampaign(hash) {
  const token = hash.slice("#campaign=".length);
  const [payload, fingerprint, ...rest] = token.split(".");
  if (!hash.startsWith("#campaign=") || !/^[\w-]+$/.test(payload) || payload.length > MAX_LINK
    || !fingerprint || rest.length || fingerprint !== await digest(payload)) {
    throw new Error("This link is incomplete or was changed. Ask the rescuer for a fresh link.");
  }
  try {
    const decoded = Uint8Array.from(atob(payload.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    return validateCampaign(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decoded)));
  } catch {
    throw new Error("This campaign data is invalid.");
  }
}

export function pledge(entries, amount, nonce, goal, now = Date.now()) {
  const total = entries.reduce((sum, item) => sum + item.amount, 0);
  if (entries.some(item => item.id === nonce)) throw new Error("That simulated pledge was already recorded.");
  if (entries.length >= 50 || entries.some(item => now - item.time < 2500)) throw new Error("Please wait before simulating another pledge.");
  if (!Number.isInteger(amount) || amount < 1 || amount > Math.min(500, goal - total)) {
    throw new Error("Enter a whole MYR amount from 1 to the remaining goal, up to MYR 500.");
  }
  return [...entries, { id: nonce, amount, time: now }];
}

export function parseCsv(input) {
  if (bytes(input).length > MAX_CSV_BYTES) throw new Error("Use a CSV smaller than 512 KB.");
  const rows = [];
  let row = [], value = "", quoted = false, closed = false;
  const field = () => { row.push(value); value = ""; closed = false; };
  const end = () => {
    field();
    if (row.some(v => v.trim())) rows.push(row);
    row = [];
    if (rows.length > MAX_ROWS + 1) throw new Error("Import up to 200 listings at a time.");
  };
  const text = input.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else value += ch;
    } else if (ch === ",") field();
    else if (ch === "\n" || ch === "\r") {
      end();
      if (ch === "\r" && text[i + 1] === "\n") i++;
    } else if (ch === '"' && !value && !closed) quoted = true;
    else if (closed || ch === '"') throw new Error("Invalid CSV quoting; use double quotes around text containing commas.");
    else value += ch;
  }
  if (quoted) throw new Error("A quoted CSV field is missing its closing quote.");
  if (row.length || value || closed) end();
  const header = rows.shift()?.map(key => key.trim());
  if (!header?.includes("Type") || !header.includes("Age") || new Set(header).size !== header.length) {
    throw new Error("CSV needs unique Kaggle-style headers including Type and Age.");
  }
  if (!rows.length) throw new Error("The CSV has headers but no listings.");
  return rows.map((values, index) => ({
    row: index + 2, profile: values.length === header.length ? Object.fromEntries(header.map((k, i) => [k, values[i]])) : null,
  }));
}
