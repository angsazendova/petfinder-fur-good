# FurForward: care that lasts while pets wait

**Try it:** [Live app](https://angsazendova.github.io/petfinder-fur-good/) · [Public source](https://github.com/angsazendova/petfinder-fur-good) · [Reproducible Kaggle Notebook](https://www.kaggle.com/code/naillautari/furforward-browser-models)

## Impact and viability

For a rescuer, an extra month on an adoption listing is another month of food and care. FurForward helps Malaysian rescuers decide where to focus attention, improve the listing, and show donors a small, itemized sponsorship goal in MYR. A donor has a concrete reason to give: the link shows what their contribution would cover, with an explicit goal rather than an open-ended appeal. Rescuers can triage a CSV without sending it to a service or paying for a model.

Today an individual supporter can try a simulated sponsorship and see the resulting browser-local ledger. No funds move, and the campaign is not verified. In a real pilot, the supporter would pay through the verified shelter’s approved donation page, the processor would settle directly to that shelter, and the shelter would use verified receipts to reconcile and allocate the funds to food and vet care. FurForward never handles money, card details, or payment credentials. No live PetFinder.my listing, endpoint, or payment API is used.

## Data science and modeling

We used all 14,993 labeled historical Adoption Prediction profiles, holding out complete rescuer groups (11,433 train/3,560 held out). Separate small gradient-boosted models predict the historical ordinal adoption outcome and the probability of a class 3/4 outcome (more than 30 days or no adoption recorded). Features are tabular attributes plus transparent description statistics; names, IDs, and links are excluded as explicit features. On held-out rescuers, rounded ordinal predictions achieved quadratic weighted kappa **0.237** / RMSE **1.070**, compared with **0.093 / 1.150** for simple ridge regression and **0.000 / 1.874** for majority class. The slow-risk head achieved ROC AUC **0.681** and Brier score **0.225**, versus **0.250** for the constant prevalence baseline.

The photo head learns from all 9,912 historical Pawpularity photographs (7,731 train/2,181 held out, grouping repeated thumbnail signatures). It takes brightness, focus proxies, contrast, composition bands and pixel stats from 48 × 48 previews; it never calls an image service. Held-out score RMSE is **20.63** vs **20.66** for linear ridge and **20.68** for the mean. Because the gain is small and extreme scores are pulled toward the middle, photo ordering is only a suggestion, not an objective quality judgment.

The notebook reports adoption performance by class and slow-risk error by species. Errors at ordinal class 0 are large; older data, unequal listing environments, English-oriented text features, and data drift limit generalization. Scores do not measure donation propensity or establish causal improvements. The UI shows one-group feature comparisons and compares actual user-edited descriptions or photo counts against the original prediction, rather than promising a time or conversion reduction. The 60% triage cutoff is a product decision, not a funding eligibility rule.

## Functionality and experience

Fresh profiles and CSVs are validated locally. The rescuer can inspect missing information, see the local photo shortlist, and try alternate descriptions. High-risk profiles unlock a care budget with published benchmark assumptions. The share URL and QR encode only the public campaign fields, not a full profile or any photos. Donors can open the link without an account, inspect costs, and try sandbox checkout. Limits on file and input size, exact-photo SHA-256 deduplication, URL checksums, validated amounts, and local replay/cooldown checks protect the demo from easy mistakes and repeated submissions. A checksum checks integrity, not identity; client-only safeguards are not a substitute for production fraud defenses.

## Cost and margin — Budget Deployment Award

At 1,000 monthly active users, estimated billed hosting is **USD 0** (GitHub Pages, with no custom domain), and inference is **USD 0** (about 57 kB of fitted model JSON, run on-device). Our conservative bandwidth budget is 0.30 MB per first session, or about 300 MB per 1,000 visits. QR generation and storage also run locally. The sandbox has no processor fees or real revenue. Illustratively, at 3% contribution and MYR 25 average, 1,000 visits would raise MYR 750 gross (MYR 712.50 after a hypothetical 5% payment fee). The low scenario is MYR 150 gross; the high scenario is MYR 1,750. These are scenarios, not validated fundraising forecasts. Our proposed pilot would compare standard appeal links against itemized campaign links using verified conversion and net settled funds.

## Demo walkthrough

YouTube walkthrough: [Watch the FurForward demo](https://youtu.be/xbgibYCifyM)

The walkthrough follows one synthetic listing through assessment, a two-month care goal, a shareable campaign and sandbox checkout, then shows how shelters can prioritize their own listings with CSV triage.
