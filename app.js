import "./style.css";
import qrcode from "qrcode-generator";
import adoption from "./models/adoption.json";
import photo from "./models/photo.json";
import lookups from "./models/lookups.json";
import { explainRisk, HIGH_RISK, PCT, predict, profileVector, riskScore, scorePhotos } from "./ml/inference.js";
import { campaignUrl, COST_LABELS, estimate, makeCampaign, money, names, normalizeProfile,
  numericLimits, optionsFor, parseCsv, pledge, readCampaign } from "./fundraising.js";

const $ = id => document.getElementById(id);
const element = (tag, label, cls) => {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  if (cls) node.className = cls;
  return node;
};
const profileForm = $("profile-form");
const campaignForm = $("campaign-form");
const options = { triage: "Batch triage", studio: "Rescuer studio", donor: "Campaign" };
let current, previewUrls = [], routeRevision = 0, profileRevision = 0, shareRevision = 0, csvRevision = 0;
const ledgerCache = new Map();
let watchLedger;

function show(view, scroll = true) {
  for (const id of Object.keys(options)) $(id).hidden = id !== view;
  for (const button of document.querySelectorAll("[data-view]")) {
    const selected = button.dataset.view === view;
    button.classList.toggle("active", selected);
    if (selected) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  document.title = `${options[view]} | FurForward`;
  if (scroll) window.scrollTo({ top: 0 });
}

function createFields() {
  for (const [key, title] of Object.entries(names)) {
    if (key === "Description") continue;
    const label = element("label", title);
    const isText = key === "Name", isNumber = key in numericLimits;
    const input = element(isText || isNumber ? "input" : "select");
    input.name = key;
    if (isText) { input.maxLength = 55; input.placeholder = "e.g. Saffron"; input.required = true; }
    if (isNumber) {
      [input.min, input.max] = numericLimits[key];
      input.type = "number";
      input.step = key === "Fee" ? ".01" : "1";
      input.placeholder = key === "Age" ? "e.g. 24" : "0";
      input.required = key === "Age";
    }
    label.append(input);
    $("fields").append(label);
  }
  function fill(field, type) {
    const select = profileForm.elements[field], previous = select.value;
    const entries = Object.entries(optionsFor(field, lookups, type));
    select.replaceChildren(...entries.map(([key, label]) => new Option(label, key)));
    if (entries.some(([key]) => key === previous)) select.value = previous;
    else if (["Vaccinated", "Dewormed", "Sterilized", "Gender"].includes(field)) select.value = "3";
  }
  for (const select of profileForm.querySelectorAll("select")) fill(select.name, "1");
  profileForm.elements.Type.addEventListener("change", () => {
    for (const key of ["Breed1", "Breed2"]) fill(key, profileForm.elements.Type.value);
  });
}

function listCost(costs, goal, months) {
  const list = element("dl", "", "cost-list");
  Object.entries(COST_LABELS).forEach(([key, label], i) => {
    const value = Array.isArray(costs) ? costs[i] : costs[key];
    const item = key === "food" ? `Food · ${months} month${months === 1 ? "" : "s"}` : label;
    list.append(element("dt", item), element("dd", money(value)));
  });
  list.append(element("dt", "Campaign goal", "total"), element("dd", money(goal), "total"));
  return list;
}

function showEstimate() {
  if (!current) return;
  try {
    const months = Number(campaignForm.elements.months.value);
    const { costs, goal } = estimate(current, months);
    $("estimate").replaceChildren(listCost(costs, goal, months));
  } catch (error) {
    $("estimate").replaceChildren(element("p", error.message, "error"));
  }
}

function assessment(profile, ranked, issues) {
  const risk = riskScore(adoption, profile);
  const ordinal = Math.max(0, Math.min(4, predict(adoption.ordinal, profileVector(adoption, profile))));
  const isHigh = risk >= HIGH_RISK;
  const result = element("div", "", "result");
  const score = element("div", "", "score");
  score.append(element("strong", PCT(risk)), element("span", isHigh ? "Priority sponsorship candidate" : "Standard follow-up", isHigh ? "badge warm" : "badge"));
  const bar = element("progress");
  bar.value = risk; bar.max = 1; bar.setAttribute("aria-label", "Estimated slow-adoption probability");
  result.append(score, element("p", "Estimated chance of taking more than 30 days to adopt or having no adoption recorded.", "muted"), bar,
    element("p", `Historical ordinal prediction: ${ordinal.toFixed(2)} / 4. Triage threshold: ${PCT(HIGH_RISK)}. Use alongside welfare needs, not as the sole allocation rule.`, "fine"));

  const fixes = element("ul", "", "tips");
  const draft = { ...profile };
  if (profile.PhotoAmt < 3) {
    draft.PhotoAmt = 3;
    fixes.append(element("li", "Publish up to three varied photos: a clear face, a full-body image, and an everyday activity."));
  }
  if (profile.Description.length < 120) {
    fixes.append(element("li", "Add verified temperament, daily routine, behavior around other pets and ideal home. Do not invent details or include private contact information."));
  }
  const missing = ["Breed1", "Color1", "MaturitySize", "FurLength", "Health", "State"].filter(k => profile[k] === "0")
    .concat(["Vaccinated", "Dewormed", "Sterilized"].filter(k => profile[k] === "3"));
  if (missing.length) fixes.append(element("li", `Confirm and fill: ${missing.map(k => names[k]).join(", ")}.`));
  if (ranked.length) fixes.append(element("li", `Lead with photo ${ranked[0].index + 1}. ${ranked[0].hint}`));
  if (!fixes.childElementCount) fixes.append(element("li", "Keep care status current and invite a foster carer to review the listing for clarity."));
  result.append(element("h3", "What to improve"), fixes);
  const change = 100 * (risk - riskScore(adoption, draft));
  if (draft.PhotoAmt !== profile.PhotoAmt) result.append(element("p",
    `If the published listing had three photos: ${PCT(riskScore(adoption, draft))} estimated risk (${Math.abs(change).toFixed(1)} points ${change >= 0 ? "lower" : "higher"}). This is a model comparison, not an expected causal lift.`, "callout"));
  const compare = element("details");
  compare.append(element("summary", "Try a revised description or photo count"));
  const draftText = element("textarea"), draftPhotos = element("input"), status = element("p", "", "callout");
  draftText.value = profile.Description; draftText.maxLength = 1600; draftText.rows = 3;
  draftPhotos.type = "number"; draftPhotos.min = 0; draftPhotos.max = 30; draftPhotos.step = 1; draftPhotos.value = profile.PhotoAmt;
  const labelText = element("label", "Revised description"), labelPhotos = element("label", "Revised photo count");
  labelText.append(draftText); labelPhotos.append(draftPhotos);
  const update = () => {
    if (!draftPhotos.value || !draftPhotos.validity.valid) {
      status.textContent = "Enter a whole number from 0 to 30."; return;
    }
    const revised = riskScore(adoption, { ...profile, Description: draftText.value.trim(), PhotoAmt: Number(draftPhotos.value) });
    const delta = 100 * (risk - revised);
    status.textContent = `${PCT(revised)} model-estimated risk · ${Math.abs(delta).toFixed(1)} percentage points ${delta >= 0 ? "lower" : "higher"} than the assessed listing. Not a causal forecast.`;
  };
  compare.append(labelText, labelPhotos, status);
  compare.addEventListener("input", update);
  update(); result.append(compare);

  const explain = element("details");
  explain.append(element("summary", "Explore feature comparisons"));
  explain.append(element("p", "Each test changes one feature group to its stated reference. Positive values indicate higher modeled risk as entered. Comparisons overlap and do not add up; species is held fixed.", "fine"));
  const effects = element("dl", "", "cost-list effects");
  for (const item of explainRisk(adoption, profile)) {
    effects.append(element("dt", `${item.feature} · ${item.comparison}`), element("dd", `${item.points > .05 ? "+" : ""}${item.points.toFixed(1)} pp`));
  }
  explain.append(effects); result.append(explain);

  if (issues.length || ranked.length) {
    result.append(element("h3", "Photo shortlist"));
    if (ranked.length) {
      result.append(element("p", "Relative ordering on a historical page-view proxy. The photo model barely beats the mean baseline; check the result yourself.", "fine"));
      const gallery = element("ol", "", "gallery");
      ranked.forEach((item, rank) => {
        const tile = element("li");
        const img = element("img");
        img.alt = `Uploaded photo ${item.index + 1}`;
        img.src = URL.createObjectURL(item.file);
        previewUrls.push(img.src);
        tile.append(img, element("strong", `${rank === 0 ? "Lead suggestion · " : ""}Photo ${item.index + 1}`), element("span", `${item.score.toFixed(1)} / 100 appeal proxy`));
        gallery.append(tile);
      });
      result.append(gallery);
    }
    issues.forEach(issue => result.append(element("p", issue, "fine")));
  }
  $("analysis").replaceChildren(result);
  $("campaign-builder").hidden = !isHigh;
  campaignForm.reset();
  $("campaign-error").textContent = "";
  $("share").replaceChildren();
  if (isHigh) showEstimate();
}

function resetAssessment() {
  profileRevision++;
  shareRevision++;
  current = null;
  previewUrls.forEach(URL.revokeObjectURL);
  previewUrls = [];
  $("campaign-builder").hidden = true;
  $("analysis").replaceChildren(element("p", "Profile updated. Assess this pet to refresh the results.", "muted"));
}

profileForm.addEventListener("input", () => { if (current) resetAssessment(); });
profileForm.addEventListener("submit", async event => {
  event.preventDefault();
  resetAssessment();
  const revision = profileRevision;
  $("profile-error").textContent = "";
  try {
    const profile = normalizeProfile(Object.fromEntries(new FormData(profileForm)), lookups);
    current = profile;
    $("analysis").replaceChildren(element("p", "Assessing on this device…", "muted"));
    const { ranked, issues } = await scorePhotos(photo, profileForm.elements.Photos.files);
    if (revision !== profileRevision) return;
    assessment(profile, ranked, issues);
    if (matchMedia("(max-width: 850px)").matches) $("analysis").scrollIntoView({ block: "start" });
  } catch (error) {
    if (revision !== profileRevision) return;
    current = null;
    $("analysis").replaceChildren(element("p", "Check the listing and try again.", "muted"));
    $("profile-error").textContent = error.message;
  }
});

campaignForm.addEventListener("input", () => { showEstimate(); shareRevision++; $("share").replaceChildren(); });
campaignForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!current || riskScore(adoption, current) < HIGH_RISK) return;
  const revision = ++shareRevision;
  $("campaign-error").textContent = "";
  try {
    const value = makeCampaign(current, Object.fromEntries(new FormData(campaignForm)));
    const href = await campaignUrl(value, location.href);
    if (revision !== shareRevision) return;
    const qr = qrcode(0, "M");
    qr.addData(href);
    qr.make();
    const image = element("img");
    image.src = qr.createDataURL(4, 16);
    image.alt = "QR code for the simulated sponsorship campaign";
    const share = element("div", "", "share-card");
    const link = element("a", "Open donor campaign", "button secondary"); link.href = href;
    const copy = element("button", "Copy link", "button");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(href); copy.textContent = "Copied"; }
      catch { field.select(); copy.textContent = "Link selected"; }
    });
    const field = element("input"); field.readOnly = true; field.value = href; field.setAttribute("aria-label", "Shareable campaign URL");
    share.append(element("h3", "Share this campaign"), field, image, link, copy);
    $("share").replaceChildren(share);
  } catch (error) {
    if (revision === shareRevision) $("campaign-error").textContent = error.message;
  }
});

function readLedger(key, goal) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    const valid = Array.isArray(saved) && saved.length <= 50 && saved.every(item => item && typeof item.id === "string"
      && Number.isInteger(item.amount) && item.amount >= 1 && item.amount <= 500 && Number.isFinite(item.time));
    if (valid && saved.reduce((sum, record) => sum + record.amount, 0) <= goal) return saved;
  } catch { /* Storage can be unavailable in a private browsing session. */ }
  return ledgerCache.get(key) || [];
}

function donor(value, hash) {
  const fingerprint = hash.split(".").at(-1), key = `furforward:${value.id}:${fingerprint}`;
  const hero = element("div", "", "page-intro");
  hero.append(element("p", "SANDBOX CAMPAIGN · NO REAL MONEY", "eyebrow"),
    element("h1", `Care for ${value.name}`),
    element("p", `${value.shelter} · ${value.species === "1" ? "Dog" : "Cat"} · ${value.months} month${value.months === 1 ? "" : "s"} of care`));
  const grid = element("div", "", "donor-grid");
  const story = element("section", "", "panel");
  story.append(element("h2", "Where sponsorship would go"), element("p", value.story),
    listCost(value.costs, value.goal, value.months),
    element("p", "Unverified demo campaign. The URL checksum detects corruption; it does not verify the rescuer’s identity. Do not send money based on this page.", "callout"));
  const checkout = element("section", "", "panel");
  const form = element("form"), amountLabel = element("label", "Simulated amount (MYR)"), amount = element("input");
  amount.type = "number"; amount.min = 1; amount.step = 1; amount.required = true; amount.value = 25;
  const button = element("button", "Simulate sponsorship", "button primary"); button.type = "submit";
  const status = element("p", "", "fine"); status.setAttribute("role", "status");
  const history = element("div"); history.setAttribute("aria-live", "polite");
  const maxBar = element("progress"); maxBar.max = value.goal; maxBar.setAttribute("aria-label", "Simulated local ledger progress");
  const total = element("p", "", "cashline");
  const ledger = element("section", "", "panel ledger");
  amountLabel.append(amount); form.append(amountLabel, button, status);
  checkout.append(element("h2", "Try the sandbox checkout"), element("p", "No charge, card details or transfer. Entries only appear in this browser’s simulated ledger.", "muted"), total, maxBar, form);
  ledger.append(element("h2", "Simulated funding ledger"), history);
  grid.append(story, checkout, ledger);
  $("donor").replaceChildren(hero, grid);

  function update() {
    const entries = readLedger(key, value.goal);
    const sum = entries.reduce((a, b) => a + b.amount, 0), remaining = value.goal - sum;
    maxBar.value = sum;
    total.textContent = `${money(sum)} simulated of ${money(value.goal)}`;
    amount.max = Math.min(500, remaining);
    if (Number(amount.value) > Number(amount.max)) amount.value = amount.max;
    button.disabled = remaining === 0 || entries.length >= 50;
    amount.disabled = button.disabled;
    if (!entries.length) history.replaceChildren(element("p", "No simulated pledges in this browser yet.", "muted"));
    else {
      const list = element("ol", "", "ledger-items");
      [...entries].reverse().forEach(item => {
        const li = element("li");
        li.append(element("span", new Date(item.time).toLocaleString("en-MY")), element("strong", money(item.amount)));
        list.append(li);
      });
      history.replaceChildren(list);
    }
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    try {
      const entries = pledge(readLedger(key, value.goal), Number(amount.value), crypto.randomUUID(), value.goal);
      ledgerCache.set(key, entries);
      let persistent = true;
      try { localStorage.setItem(key, JSON.stringify(entries)); }
      catch { persistent = false; }
      status.textContent = persistent ? "Simulated sponsorship recorded. No money moved." : "Simulated pledge recorded for this page only; browser storage is unavailable.";
      update();
    } catch (error) { status.textContent = error.message; }
  });
  watchLedger = event => { if (event.key === key) update(); };
  update();
}

function loadProfile(profile) {
  resetAssessment();
  profileForm.elements.Photos.value = "";
  profileForm.elements.Type.value = profile.Type;
  profileForm.elements.Type.dispatchEvent(new Event("change"));
  for (const key of Object.keys(names)) profileForm.elements[key].value = profile[key];
  history.replaceState(null, "", `${location.pathname}${location.search}`);
  show("studio", false);
  profileForm.requestSubmit();
  $("profile").scrollIntoView({ block: "start" });
}

$("csv-file").addEventListener("change", async event => {
  const revision = ++csvRevision;
  const file = event.target.files[0];
  if (!file) { $("triage-result").replaceChildren(); return; }
  try {
    if (file.size > 512_000) throw new Error("Use a CSV smaller than 512 KB.");
    const raw = parseCsv(await file.text()), reviewed = [], invalid = [];
    if (revision !== csvRevision) return;
    for (const item of raw) {
      try {
        if (!item.profile) throw new Error("Wrong number of columns.");
        const profile = normalizeProfile(item.profile, lookups);
        reviewed.push({ profile, risk: riskScore(adoption, profile) });
      } catch (error) { invalid.push(`Record ${item.row - 1}: ${error.message}`); }
    }
    reviewed.sort((a, b) => b.risk - a.risk);
    const summary = element("p", `${reviewed.length} scored · ${reviewed.filter(item => item.risk >= HIGH_RISK).length} sponsorship priorities · ${invalid.length} skipped`, "callout");
    const list = element("ol", "", "triage-list");
    for (const { profile, risk } of reviewed) {
      const li = element("li");
      const name = element("div");
      name.append(element("strong", profile.Name), element("span", `${profile.Type === "1" ? "Dog" : "Cat"} · ${profile.Age} months`, "fine"));
      const action = element("button", "Review listing", "button secondary");
      action.type = "button"; action.addEventListener("click", () => loadProfile(profile));
      li.append(name, element("span", `${PCT(risk)}${risk >= HIGH_RISK ? " · Priority" : ""}`, risk >= HIGH_RISK ? "badge warm" : "badge"), action);
      list.append(li);
    }
    const output = $("triage-result");
    output.replaceChildren(summary, list);
    if (invalid.length) {
      const details = element("details"); details.append(element("summary", "Review skipped records"));
      invalid.forEach(issue => details.append(element("p", issue, "fine")));
      output.append(details);
    }
  } catch (error) {
    if (revision === csvRevision) $("triage-result").replaceChildren(element("p", error.message, "error"));
  }
});

async function route() {
  const revision = ++routeRevision;
  watchLedger = undefined;
  const hash = location.hash;
  if (hash.startsWith("#campaign")) {
    show("donor");
    $("donor").replaceChildren(element("div", "Checking campaign link…", "page-intro"));
    try {
      const value = await readCampaign(hash);
      if (revision === routeRevision) donor(value, hash);
    } catch (error) {
      if (revision !== routeRevision) return;
      const intro = element("div", "", "page-intro");
      intro.append(element("h1", "Campaign link unavailable"), element("p", error.message));
      $("donor").replaceChildren(intro);
    }
  } else show(hash === "#triage" ? "triage" : "studio", hash !== "#profile");
}
for (const button of document.querySelectorAll("[data-view]")) {
  button.addEventListener("click", () => {
    if (button.dataset.view === "studio" && !location.hash) show("studio");
    else location.hash = button.dataset.view === "triage" ? "triage" : "";
  });
}
createFields();
window.addEventListener("storage", event => watchLedger?.(event));
window.addEventListener("hashchange", route);
route();
