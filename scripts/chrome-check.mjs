import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";

const cdp = process.env.CHROME_CDP || "http://localhost:29229";
const base = process.env.DEMO_URL || "http://127.0.0.1:4173/";
const screenshotNames = process.env.SCREENSHOTS?.split(",");
const target = await fetch(`${cdp}/json/new?about:blank`, { method: "PUT" }).then(r => r.json());
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
const pending = new Map();
const errors = [], network = [];
let sequence = 0;
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  const { id, method, params } = message;
  if (id) {
    const callback = pending.get(id);
    pending.delete(id);
    if (message.error) callback?.reject(new Error(message.error.message));
    else callback?.resolve(message.result);
  } else if (method === "Runtime.exceptionThrown") {
    errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
  } else if (method === "Runtime.consoleAPICalled" && ["warning", "error"].includes(params.type)) {
    errors.push(params.args.map(arg => arg.value ?? arg.description).join(" "));
  } else if (method === "Log.entryAdded" && ["warning", "error"].includes(params.entry.level)) {
    errors.push(params.entry.text);
  } else if (method === "Network.requestWillBeSent" && /^https?:/.test(params.request.url)) {
    network.push([params.request.method, new URL(params.request.url).origin]);
  }
};
const call = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});
async function evaluate(expression) {
  const result = await call("Runtime.evaluate", { expression, awaitPromise: true, userGesture: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}
async function until(expression) {
  for (let i = 0; i < 80; i++) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Browser did not reach state: ${expression}`);
}
async function screenshot(name) {
  if (screenshotNames && !screenshotNames.includes(name)) return;
  const { data } = await call("Page.captureScreenshot", { format: "png", fromSurface: true });
  await writeFile(new URL(`../docs/screenshots/${name}.png`, import.meta.url), Buffer.from(data, "base64"));
  console.log(`Screenshot: docs/screenshots/${name}.png`);
}
const metrics = (width, height, mobile = false) => call("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 1 });
try {
  for (const domain of ["Page", "Runtime", "Log", "Network"]) await call(`${domain}.enable`);
  await call("Page.bringToFront");
  await metrics(1440, 1050);
  await call("Page.navigate", { url: base });
  await until("!!document.querySelector('[name=Breed1]')");
  await screenshot("01-rescuer-studio");
  await evaluate(`(async () => {
    const form = document.querySelector("#profile-form");
    const input = {Name:"Milo",Type:"1",Age:"72",Breed1:"307",Gender:"2",Color1:"2",MaturitySize:"3",FurLength:"2",Vaccinated:"2",Dewormed:"1",Sterilized:"2",Health:"2",Fee:"200",State:"41326",PhotoAmt:"1",Description:"Prefers quiet mornings and short walks."};
    for (const [key,value] of Object.entries(input)) form.elements[key].value = value;
    const canvas = document.createElement("canvas");
    canvas.width = 320; canvas.height = 240;
    const ctx = canvas.getContext("2d"), transfer = new DataTransfer();
    for(const [index, colors] of [["#cfe3d2", "#a36540"], ["#273234", "#462d27"]].entries()) {
      ctx.fillStyle = colors[0]; ctx.fillRect(0,0,320,240);
      ctx.fillStyle = colors[1]; ctx.beginPath(); ctx.ellipse(160,132,62,57,0,0,2*Math.PI); ctx.fill();
      for (const x of [117,203]) {
        ctx.beginPath(); ctx.moveTo(x-22,130); ctx.lineTo(x-8,42); ctx.lineTo(x+25,94); ctx.fill();
      }
      ctx.fillStyle = "#f9ede3"; ctx.fillRect(127,121,13,8); ctx.fillRect(177,121,13,8);
      const file = await new Promise(r => canvas.toBlob(r,"image/png"));
      transfer.items.add(new File([file], "synthetic-photo-" + (index+1) + ".png", { type:"image/png" }));
      if (!index) transfer.items.add(new File([file], "synthetic-duplicate.png", { type:"image/png" }));
    }
    form.elements.Photos.files = transfer.files;
    form.requestSubmit();
  })()`);
  await until("document.querySelectorAll('.gallery li').length === 2 && !document.querySelector('#campaign-builder').hidden");
  assert.match(await evaluate("document.querySelector('#analysis').innerText"), /duplicate ignored/);
  const initial = await evaluate("document.querySelector('.score strong').textContent");
  await evaluate(`(() => {
    const compare = document.querySelector("#analysis details");
    compare.open = true;
    compare.querySelector("textarea").value = "Milo is friendly, enjoys gentle walks and settles calmly indoors. An ideal home is quiet.";
    compare.querySelector("input").value = "3";
    compare.dispatchEvent(new Event("input"));
    window.scrollTo(0, document.querySelector("#profile").offsetTop - 18);
  })()`);
  assert.match(await evaluate("document.querySelector('#analysis details .callout').textContent"), /percentage points/);
  await metrics(1440, 1280);
  await screenshot("02-assessment");
  await metrics(1440, 1050);
  const campaign = await evaluate(`(() => {
    const form = document.querySelector("#campaign-form");
    form.elements.shelter.value = "Cedar Street Foster Network";
    form.elements.story.value = "Help cover two months of food and routine vet care for Milo while he waits for a quiet home.";
    form.elements.months.value = "2";
    form.dispatchEvent(new Event("input"));
    form.requestSubmit();
    return document.querySelector("#estimate").innerText;
  })()`);
  assert.match(campaign, /535/);
  assert.match(campaign, /Food · 2 months/);
  await until("!!document.querySelector('#share img')?.complete");
  await evaluate("document.querySelector('#campaign-builder').scrollIntoView({ block: 'start' })");
  await screenshot("03-campaign-share");
  const shareUrl = await evaluate("document.querySelector('#share a').href");
  await evaluate("document.querySelector('#share a').click()");
  await until("document.querySelector('#donor h1')?.textContent === 'Care for Milo'");
  await evaluate("document.querySelector('#donor form').requestSubmit()");
  await until("document.querySelector('.cashline')?.textContent.includes('25.00')");
  assert.match(await evaluate("document.querySelector('#donor form').innerText"), /No money moved/);
  await call("Page.reload");
  await until("document.querySelector('.ledger-items li')?.textContent.includes('25.00')");
  await screenshot("04-donor-checkout");
  await evaluate(`(() => {
    const key = Object.keys(localStorage).find(key => key.endsWith(location.hash.split(".").at(-1)));
    const prior = JSON.parse(localStorage.getItem(key));
    prior[0].time -= 5000;
    localStorage.setItem(key, JSON.stringify(prior));
    const setItem = Storage.prototype.setItem;
    try {
      Storage.prototype.setItem = () => { throw new DOMException("Storage quota exceeded", "QuotaExceededError"); };
      document.querySelector("#donor form").requestSubmit();
    } finally {
      Storage.prototype.setItem = setItem;
    }
  })()`);
  assert.match(await evaluate("document.querySelector('#donor form [role=status]').textContent"), /No pledge was recorded/);
  assert.equal(await evaluate("document.querySelectorAll('.ledger-items li').length"), 1);
  await evaluate("location.hash = location.hash.replace('#campaign=e', '#campaign=z')");
  await until("document.querySelector('#donor h1')?.textContent === 'Campaign link unavailable'");
  await evaluate("document.querySelector('[data-view=triage]').click()");
  await until("!document.querySelector('#triage').hidden");
  await evaluate(`(async () => {
    const csv = await (await fetch("./example.csv")).text();
    const t = new DataTransfer();
    t.items.add(new File([csv], "synthetic-shelter.csv", { type:"text/csv" }));
    const input = document.querySelector("#csv-file");
    input.files = t.files; input.dispatchEvent(new Event("change"));
  })()`);
  await until("document.querySelectorAll('.triage-list li').length === 3");
  assert.match(await evaluate("document.querySelector('.triage-list li').innerText"), /Kopi/);
  await screenshot("05-csv-triage");
  await evaluate("document.querySelector('.triage-list li button').click()");
  await until("document.querySelector('#profile-form [name=Name]').value === 'Kopi' && !!document.querySelector('.score')");
  await metrics(390, 844, true);
  await evaluate(`location.href = ${JSON.stringify(shareUrl)}`);
  await until("document.querySelector('#donor h1')?.textContent === 'Care for Milo' && !document.querySelector('#donor').hidden");
  assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"));
  await screenshot("06-mobile-donor");
  assert.deepEqual(errors, [], "Chrome console warnings or errors");
  assert.ok(network.every(([method, origin]) => method === "GET" && origin === new URL(base).origin), "unexpected network request");
  console.log(`Fresh listing: Milo, ${initial} risk, 2 unique photos ranked, duplicate rejected, MYR 535 goal.`);
  console.log("Sandbox pledge persisted after reload; a failed write reported an error and preserved the existing ledger.");
  console.log("Corrupt link rejected; CSV ranked and opened; mobile fits viewport.");
  console.log(`Chrome console: 0 errors/warnings; ${network.length} same-origin GETs, no uploads.`);
} finally {
  socket.close();
}
