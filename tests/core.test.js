import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { campaignUrl, estimate, makeCampaign, normalizeProfile, parseCsv, pledge, readCampaign } from "../fundraising.js";
import { explainRisk, HIGH_RISK, PCT, photoVector, predict, riskScore } from "../ml/inference.js";

const json = name => JSON.parse(fs.readFileSync(new URL(`../models/${name}.json`, import.meta.url)));
const model = json("adoption"), lookups = json("lookups"), photo = json("photo");
const fixture = json("synthetic-fixture");
const profile = normalizeProfile({ ...fixture.profile, Name: "Saffron" }, lookups);

test("the profile form cannot send listing data through native submission", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const form = html.match(/<form\b[^>]*\bid="profile-form"[^>]*>/)?.[0];
  assert.match(form, /\bmethod="dialog"/);
});

test("browser adoption vector and tree engine agree with Python export on fresh input", () => {
  assert.ok(Math.abs(riskScore(model, profile) - fixture.expected) < 1e-7);
  const effects = explainRisk(model, profile);
  assert.equal(effects.length, 14);
  assert.ok(effects.every(item => Number.isFinite(item.points)));
  assert.throws(() => normalizeProfile({ Type: "1", Age: "999" }, lookups), /Age/);
  assert.throws(() => normalizeProfile({ Type: "1", Age: "12", Breed1: "266" }, lookups), /Primary breed/);
});

test("breed explanations compare against a breed valid for the pet's species", () => {
  for (const [type, breed, label] of [["1", "307", "Mixed Breed"], ["2", "266", "Domestic Short Hair"]]) {
    const listing = { ...profile, Type: type, Breed1: "0", Breed2: "0" };
    const baseline = { ...listing, Breed1: breed };
    const explanation = explainRisk(model, listing).find(item => item.feature === "Breed");
    assert.equal(lookups.breedType[breed], type);
    assert.equal(explanation.comparison, `compared with ${label} only`);
    assert.equal(explanation.points, 100 * (riskScore(model, listing) - riskScore(model, baseline)));
  }
});

test("the displayed risk never rounds a standard follow-up up to the priority threshold", () => {
  assert.equal(PCT(.5955), "59.5%");
  assert.equal(PCT(HIGH_RISK - .00001), "59.9%");
  assert.equal(PCT(HIGH_RISK), "60.0%");
});

test("image vector uses pixels and evaluates a finite Pawpularity regression", () => {
  const side = 48, light = new Uint8Array(side ** 2 * 4).fill(245);
  const dark = new Uint8Array(side ** 2 * 4).fill(20);
  const a = photoVector(light, side, 200, 300), b = photoVector(dark, side, 200, 300);
  assert.equal(a.length, 34);
  assert.equal(a[10], 1);
  assert.equal(b[9], 1);
  assert.notEqual(predict(photo.appeal, a), predict(photo.appeal, b));
});

test("campaign encodes in the URL and rejects corruption or malformed amounts", async () => {
  const value = makeCampaign(profile, { shelter: "Rumah Haiwan", story: "Makanan & penjagaan untuk Saffron 🐾", months: 2 });
  const link = new URL(await campaignUrl(value, "https://example.org/shelter/"));
  assert.equal(link.pathname, "/shelter/");
  assert.deepEqual(await readCampaign(link.hash), value);
  await assert.rejects(readCampaign(link.hash.replace("#campaign=e", "#campaign=z")), /changed/);
  await assert.rejects(campaignUrl({ ...value, goal: 42 }, link), /invalid/);
  assert.equal(estimate({ Type: "2", Vaccinated: "1", Sterilized: "2" }, 2).goal, 340);
});

test("sandbox bounds, cooldown and replay protection", () => {
  const history = pledge([], 25, "test-1", 45, 1000);
  assert.throws(() => pledge(history, 10, "test-1", 45, 5000), /already/);
  assert.throws(() => pledge(history, 10, "test-2", 45, 2000), /wait/);
  assert.throws(() => pledge(history, 21, "test-3", 45, 5000), /remaining goal/);
  assert.deepEqual(pledge(history, 20, "test-4", 45, 5000).map(r => r.amount), [25, 20]);
});

test("CSV handles quoted multiline descriptions and caps batch size", () => {
  const records = parseCsv('\uFEFFType,Age,Description\r\n1,18,"Friendly, gentle.\nSays ""hello""."\r\n2,4,Kitten\r\n');
  assert.equal(records[0].profile.Description, 'Friendly, gentle.\nSays "hello".');
  assert.equal(records.length, 2);
  assert.throws(() => parseCsv("Type,Age,Age\n1,8,8"), /unique/);
  assert.throws(() => parseCsv("Type,Age\n" + "2,12\n".repeat(201)), /200 listings/);
});
