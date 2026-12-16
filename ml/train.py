"""Train the browser models from a Kaggle directory or the downloaded ZIP."""

import argparse
from collections import Counter
import csv
import hashlib
import io
import json
from pathlib import Path
import re
import zipfile

import numpy as np
from PIL import Image, ImageOps
from sklearn.ensemble import GradientBoostingClassifier, GradientBoostingRegressor
from sklearn.linear_model import Ridge
from sklearn.metrics import brier_score_loss, cohen_kappa_score, mean_absolute_error, root_mean_squared_error, roc_auc_score
from sklearn.model_selection import GroupShuffleSplit

ADOPTION = "petfinder-adoption-prediction/"
PHOTO = "petfinder-pawpularity-score/"
NUM = ["Age", "Fee", "PhotoAmt"]
CAT = ["Type", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3",
       "MaturitySize", "FurLength", "Vaccinated", "Dewormed", "Sterilized", "Health", "State"]
WORDS = ["adopt", "friendly", "playful", "vaccinated", "rescue", "neuter", "home", "cat", "dog", "love", "kitten", "puppy"]
SEED = 71
SIDE = 48


class Source:
    def __init__(self, path):
        self.path = Path(path)
        self.archive = zipfile.ZipFile(self.path) if self.path.is_file() else None

    def read(self, path):
        return self.archive.read(path) if self.archive else (self.path / path).read_bytes()

    def table(self, path):
        return list(csv.DictReader(io.StringIO(self.read(path).decode("utf-8-sig"))))


def desc(text):
    text = text.lower()
    tokens = re.findall(r"[a-z0-9]+", text)
    return [min(len(text), 4000), min(len(tokens), 600), min(len(set(tokens)), 300),
            min(len(re.findall(r"[.!?]", text)), 40), int(bool(re.search(r"[0-9]", text))),
            *[int(word in tokens) for word in WORDS]]


def adoption_features(row, categories):
    return [float(row.get(k) or 0) for k in NUM] + [
        int(str(row.get(key, "")) == value) for key, values in categories.items() for value in values
    ] + desc(row.get("Description") or "")


def photo_features(image):
    rgb = np.asarray(image, dtype=np.float64) / 255
    luma = rgb @ np.array([0.299, 0.587, 0.114])
    sat = np.ptp(rgb, axis=2)
    diff_x = np.abs(np.diff(luma, axis=1))
    diff_y = np.abs(np.diff(luma, axis=0))
    lap = 4 * luma[1:-1, 1:-1] - luma[:-2, 1:-1] - luma[2:, 1:-1] - luma[1:-1, :-2] - luma[1:-1, 2:]
    h, w = luma.shape
    half = SIDE // 4
    corner = np.ones_like(luma, dtype=bool)
    corner[half:-half, half:-half] = False
    mid = ~corner
    return [
        *rgb.mean(axis=(0, 1)), luma.mean(), luma.std(), sat.mean(), sat.std(),
        (luma < .15).mean(), (luma > .85).mean(), diff_x.mean(), diff_y.mean(),
        np.abs(lap).mean(), np.square(lap).mean(), luma[mid].mean(),
        luma[mid].std(), luma[corner].mean(), sat[mid].mean(), sat[corner].mean(),
        *[np.mean(diff_x[(i * h // 3):((i + 1) * h // 3), :]) for i in range(3)],
        *[np.mean(diff_y[:, (i * w // 3):((i + 1) * w // 3)]) for i in range(3)],
        *[np.mean((luma >= i / 8) & (luma < (i + 1) / 8)) for i in range(8)],
    ]


def pixels(source, record):
    with Image.open(io.BytesIO(source.read(PHOTO + f"train/{record['Id']}.jpg"))) as picture:
        image = ImageOps.exif_transpose(picture).convert("RGB")
        w, h = image.size
        full = np.asarray(image)
        row = np.floor((np.arange(SIDE) + .5) * h / SIDE).astype(int)
        col = np.floor((np.arange(SIDE) + .5) * w / SIDE).astype(int)
        thumb = full[row[:, None], col]
        a = thumb[::6, ::6].astype(int).sum(axis=2)
        signature = hashlib.sha256(np.packbits(a[:, 1:] > a[:, :-1]).tobytes()).hexdigest()
        return [np.clip(np.log(w / h), -2, 2), np.log1p(min(w * h, 20_000_000)), *photo_features(thumb)], signature


def split(groups):
    return next(GroupShuffleSplit(n_splits=1, test_size=.22, random_state=SEED)
                .split(np.zeros(len(groups)), groups=groups))


def export(model, link="identity"):
    return {"initial": float(model.init_.predict(np.zeros((1, model.n_features_in_)))[0])
            if link == "identity" else float(np.log(model.init_.class_prior_[1] / model.init_.class_prior_[0])),
            "link": link,
            "trees": [[[int(tree.tree_.feature[i]), round(tree.tree_.threshold[i], 8),
                         int(tree.tree_.children_left[i]), int(tree.tree_.children_right[i])]
                        if tree.tree_.children_left[i] >= 0 else round(float(tree.tree_.value[i, 0, 0]) * model.learning_rate, 8)
                        for i in range(tree.tree_.node_count)] for (tree,) in model.estimators_]}


def tree_predict(model, row):
    value = model["initial"]
    for tree in model["trees"]:
        node = tree[0]
        while isinstance(node, list):
            i, edge, left, right = node
            node = tree[left if np.float32(row[i]) <= edge else right]
        value += node
    return 1 / (1 + np.exp(-value)) if model["link"] == "logit" else value


def ordinal(actual, pred):
    classes = np.clip(np.rint(pred), 0, 4).astype(int)
    return {"qwk": cohen_kappa_score(actual, classes, weights="quadratic"),
            "rmse": root_mean_squared_error(actual, pred), "mae": mean_absolute_error(actual, pred),
            "class_mae": {str(i): mean_absolute_error(actual[actual == i], pred[actual == i]) for i in range(5)}}


def adoption(source):
    rows = source.table(ADOPTION + "train/train.csv")
    train, holdout = split([row["RescuerID"] for row in rows])
    categories = {k: sorted(v for v, _ in Counter(rows[i][k] for i in train).most_common(
        35 if k in ("Breed1", "Breed2") else 50)) for k in CAT}
    features = np.array([adoption_features(row, categories) for row in rows])
    truth = np.array([int(row["AdoptionSpeed"]) for row in rows])
    linear_features = np.array([[float(row[k] or 0) for k in NUM] + [desc(row["Description"])[1]] for row in rows])
    ridge = Ridge(alpha=10).fit(linear_features[train], truth[train])
    reg = GradientBoostingRegressor(n_estimators=130, max_depth=3, min_samples_leaf=30,
                                    learning_rate=.065, random_state=SEED).fit(features[train], truth[train])
    slow = (truth >= 3).astype(int)
    clf = GradientBoostingClassifier(n_estimators=130, max_depth=3, min_samples_leaf=30,
                                     learning_rate=.065, random_state=SEED).fit(features[train], slow[train])
    risk = clf.predict_proba(features[holdout])[:, 1]
    pred = reg.predict(features[holdout])
    portable = {"categories": categories, "numeric": NUM, "words": WORDS,
                "risk": export(clf, "logit"), "ordinal": export(reg)}
    assert np.max(np.abs([tree_predict(portable["risk"], x) - v for x, v in zip(features[holdout][:80], risk)])) < 1e-6
    risk_by_type = {}
    for kind, label in (("1", "dog"), ("2", "cat")):
        idx = np.array([rows[i]["Type"] == kind for i in holdout])
        risk_by_type[label] = {"n": int(idx.sum()), "brier": brier_score_loss(slow[holdout][idx], risk[idx]),
                               "actual_slow_rate": float(slow[holdout][idx].mean()),
                               "mean_predicted": float(risk[idx].mean())}
    majority = Counter(truth[train]).most_common(1)[0][0]
    metrics = {"train": len(train), "holdout": len(holdout),
               "majority_class": int(majority),
               "majority": ordinal(truth[holdout], np.full(len(holdout), majority)),
               "simple_ridge": ordinal(truth[holdout], ridge.predict(linear_features[holdout])),
               "trees": ordinal(truth[holdout], pred),
               "slow_auc": roc_auc_score(slow[holdout], risk), "slow_brier": brier_score_loss(slow[holdout], risk),
               "slow_prevalence_brier": brier_score_loss(slow[holdout], np.full(len(holdout), slow[train].mean())),
               "risk_by_type": risk_by_type}
    lookup = {}
    for name, key in [("Breed", "BreedID"), ("Color", "ColorID"), ("State", "StateID")]:
        lookup[name.lower()] = {r[key]: r[name + "Name"] for r in source.table(ADOPTION + f"{name}Labels.csv")}
    lookup["breedType"] = {r["BreedID"]: r["Type"] for r in source.table(ADOPTION + "BreedLabels.csv")}
    fixture = {"profile": {**dict(zip(NUM, [18, 0, 3])), **dict(zip(CAT, [1, 307, 0, 2, 1, 2, 0, 2, 1, 1, 1, 1, 1, 41326])),
                           "Description": "Friendly dog. Adoption fee: 0 MYR!"},
               "expected": 0}
    # Portability fixture is synthetic, not a training record.
    fixture["expected"] = tree_predict(portable["risk"], adoption_features(fixture["profile"], categories))
    return portable, metrics, lookup, fixture


def photos(source):
    rows = source.table(PHOTO + "train.csv")
    features, groups = zip(*(pixels(source, r) for r in rows))
    x = np.asarray(features)
    y = np.asarray([float(r["Pawpularity"]) for r in rows])
    train, holdout = split(groups)
    model = GradientBoostingRegressor(n_estimators=100, max_depth=2, learning_rate=.035,
                                      min_samples_leaf=55, random_state=SEED, loss="squared_error")
    model.fit(x[train], y[train])
    pred = model.predict(x[holdout])
    linear = Ridge(alpha=100).fit(x[train], y[train])
    baseline = np.full(len(holdout), y[train].mean())
    portable = {"side": SIDE, "appeal": export(model)}
    assert np.max(np.abs([tree_predict(portable["appeal"], v) - s for v, s in zip(x[holdout][:80], pred)])) < 1e-6
    bands = {f"{lo}–{hi}": {"n": int(mask.sum()), "bias": float((pred[mask] - y[holdout][mask]).mean())}
             for lo, hi in ((0, 25), (25, 50), (50, 75), (75, 101))
             if (mask := (y[holdout] >= lo) & (y[holdout] < hi)).any()}
    metrics = {"train": len(train), "holdout": len(holdout), "duplicate_thumbnail_groups": len(rows) - len(set(groups)),
               "mean_baseline_rmse": root_mean_squared_error(y[holdout], baseline),
               "simple_ridge_rmse": root_mean_squared_error(y[holdout], linear.predict(x[holdout])),
               "trees_rmse": root_mean_squared_error(y[holdout], pred), "trees_mae": mean_absolute_error(y[holdout], pred),
               "score_bins": bands}
    return portable, metrics


def train_all(source_path, out_path):
    source = Source(source_path)
    out = Path(out_path)
    out.mkdir(parents=True, exist_ok=True)
    ad, ad_metrics, lookup, fixture = adoption(source)
    photo, photo_metrics = photos(source)
    metrics = {"adoption": ad_metrics, "photo": photo_metrics}
    for name, content in [("adoption", ad), ("photo", photo), ("lookups", lookup),
                          ("metrics", metrics), ("synthetic-fixture", fixture)]:
        (out / (name + ".json")).write_text(json.dumps(content, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(metrics, indent=2))
    return metrics


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", default="data/petfinder-ai-fur-good.zip")
    parser.add_argument("--out", default="models")
    args = parser.parse_args()
    train_all(args.source, args.out)
