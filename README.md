# FurForward

FurForward is a static fundraising studio for Malaysian animal rescuers. It helps prioritize listings that may need longer support, rank locally uploaded photos, estimate a care budget, and share a clearly simulated sponsorship campaign. It is an independent prototype for [PetFinder.my — AI Fur Good](https://www.kaggle.com/competitions/petfinder-ai-fur-good), not an official PetFinder.my product.

## Run

Requirements: Node.js 22+, npm, and a current browser.

```sh
npm ci
npm run dev
npm test
npm run build
```

Open the local URL printed by Vite. The static build is in `dist/`; use HTTPS or localhost for local photo hashing and campaign links (Web Crypto). The Pages workflow publishes the build from `main` after GitHub Pages is configured to use GitHub Actions. No environment secrets, billing account, API keys, analytics, or server process are required in production.

## Try it

1. Enter a real or synthetic pet profile. Use the historical schema field values, not fabricated medical details. Optionally upload up to six local photos; published photo count is a separate field.
2. Assess the listing, review feature comparisons, and try an alternative description or photo count. A score of 60% or above opens the sponsorship builder; the model is an advisory signal, not a welfare eligibility decision.
3. Create a campaign, open the share URL or scan the QR code, then try a sandbox pledge. The public payload includes only the campaign content you enter, species, and care budget. It is readable by anyone with the link; never include personal information. The URL checksum is not an authenticity signature. The ledger belongs to the browser, not a real beneficiary, and is not shared across devices.
4. Open **CSV triage** and download the synthetic template. Supply as many Adoption Prediction column names as you know. `Type` (1 dog, 2 cat) and `Age` (whole months) are required; omitted fee/photo count default to 0 and omitted categorical values to the schema's unknown/category fallback. `Gender=3` means mixed, not independently estimated. Sort order is descending slow-adoption risk. The app does not write imported listings to disk.

## Reproduce the models

Accept the [competition rules](https://www.kaggle.com/competitions/petfinder-ai-fur-good/rules), then manually place its archive at `data/petfinder-ai-fur-good.zip` or attach the official dataset in a Kaggle Notebook. Never redistribute the ZIP, listings or photos. The repository contains only fitted tree parameters, aggregate results, schema lookups, and synthetic examples.

```sh
python -m pip install -r ml/requirements.txt
python ml/train.py --source data/petfinder-ai-fur-good.zip --out models
```

The standalone [training notebook](notebooks/furforward.ipynb) documents splits, model comparisons, and error analysis. The [cost model](docs/costs.md) documents Malaysian budget assumptions and fundraising scenarios. The [writeup draft](docs/writeup.md) is not a submitted Kaggle entry.

Code and original assets are MIT-licensed; competition data remains subject to Kaggle's rules and is not licensed here. If published for the hackathon, original writeup text will be available under CC BY 4.0 as required.
