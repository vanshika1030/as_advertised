# Running the local tools

[Project overview](../README.md) · [Run the image replays](../evaluation/README.md)

## Merchant and diner workflow

Run `npm ci`, follow the [local model setup](../evaluation/README.md#2-set-up-the-local-dish-model), and run `npm run setup:detector` once for browser comparisons. Start the server with `npm start`. Open [Add a dish](http://127.0.0.1:4173/check).

Add one menu photo, the branch and dish name. Confirm the suggested items, then choose **Save to menu**. The diner sees a merchant listing with no serving check. No cooking, weighing or counting is needed to list a dish.

The [Merchant desk](http://127.0.0.1:4173/merchant) requests a new photo after the first mismatch report for the active listing. Diners see the old image only through the previous listing link. Dismissing the prompt or closing a report leaves the request open. The kitchen must approve a fresh serving photo or approve the use of a photo explicitly offered by a diner for that listing. Feed sharing and menu use have separate consent controls. Earlier orders keep their checkout image.

The local checker compares the menu and serving inventories. A missing detection is a review signal, since food can be hidden or misidentified. The merchant sees reports from the last 30 days across photo versions. Three or more prompt a deeper three-view check. A report with a valid unused delivery receipt also submits a mismatch rating. Self-entered order IDs cannot change the match rate. The [community feed](http://127.0.0.1:4173/diner?reports) includes four fictional examples pairing AI-generated menu ads with credited Wikimedia Commons serving photos. These examples never enter the database.

### Checking a serving later

1. Choose **Optional three-view check** on the dish. Confirm the listing details. Choose **Scale photos · g** for a weighed serving or **Count pieces** for countable items.
2. Capture or upload top, side and close-up views of the same serving. The browser checks for near duplicates. For a piece count, mark the items on both the top view and listing. For grams, photograph the empty container on a whole-gram digital scale. Then fill it and use the side view to show both the food and the display. Keep the same container and avoid resetting the scale between shots. Check the highlighted digits. If the reading is wrong, retake the photo. A shortfall or conflicting piece count blocks saving.
3. Run the three comparisons. Look at each angle and select findings to inspect the highlights. **Use original food** makes a lightly adjusted JPEG from the top view, then reruns the checks. The merchant can restore the prior preview before saving. The app saves processed photos up to 1,800 pixels on the longest edge and the final inspection. Adding a replacement creates a version. No listing is sent to a delivery service.
4. Add packing photos to track recurring flags. Merchant decisions and browser scans carry no public score weight.
5. [Diner](http://127.0.0.1:4173/diner) accepts a mismatch report with a photo, order ID, category and description. Sharing is opt-in. The [local feed](http://127.0.0.1:4173/diner?reports) shows both photos and replies without the order ID. All local users can switch to merchant mode, including for private reports. Do not use real customer identifiers for presentations. The merchant can respond or close a report. Ordinary reports never vote in the public rate.

### Offline detection

After `npm run setup:detector`, the browser uses the locally cached COCO-SSD model and image rules for vessel counts, dark-rimmed red or green sauce bowls, pea-like spots, changes in colour and aligned regions. Non-overlapping views may naturally miss items. These checks cannot authenticate an angle, exact ingredients or the source of an upload.

The dish worker uses the installed Python runtime with PyTorch, Pillow, open_clip_torch and ViT-B-32 DataComp weights cached locally. To override discovery, point `AS_ADVERTISED_PYTHON` to a Python executable and `AS_ADVERTISED_CLIP` to a compatible local safetensors file. The worker loads offline. A cold start can take a minute. The local name and side prompts are compared with images via CLIP cosine similarity. Low similarity to the dish name and other views can prompt a retake. Cutoffs are heuristic. No probabilities or authenticated verdicts are implied. The server checks the actual submitted JPEGs and caches the CLIP response by image content and claims. Weight submissions require local dish recognition. Piece-based checks can continue with manual name review when that service is unavailable. Browser-generated object and colour findings remain advisory.

### Automatic scale reading

Scale checks happen during a serving check. There is no manual weight input. The reader looks for a single advertised gram or kilogram quantity in the menu photo, dish name and ingredient text. Use one dish per image. A detected weight or previous gram listing becomes the target for this version. Conflicting targets and switching a gram promise to counts are blocked. If there is no target, the measured net becomes the new listing weight. The reader can miss printed claims and may confuse an individual ingredient weight with the whole portion.

With the scale set to whole grams, show one clear display including the screen border and g indicator. If taring, photograph the empty container at zero. Keep the scale level and stationary. A side-angle photo must include the food too. Avoid glare, decorative text near the display, and partial digits.

The Python reader runs offline using RapidOCR, ONNX Runtime and OpenCV. Each scale image is analyzed at three sizes and contrasts. At least two passes must agree, with no contradictory accepted reading. Some seven-segment displays receive an additional glyph check. The server checks for a display border, compares 32 × 32 grayscale images outside the digits for a visible change, and rejects exact replays and some near-identical photos with the same reading. The extra similarity check applies to new evidence. Both photos and small grayscale signatures stay in the local database. The server computes filled minus empty, blocks a shortfall, and rejects manually supplied scale readings. The diner menu shows the source of a gram claim without the photos. Older manual records retain their legacy label.

This is a check of photographed readings. It does not authenticate the scale or detect every edited photo. Repeated OCR can make the same mistake. Printed digits, re-encoded images, a reset tare, swapped containers, staging and concealed weight can defeat photo evidence. Camera and gallery inputs are both user-controlled. The photographed serving is not evidence about a later delivery. Public match rates remain separate. For higher assurance a platform would need independently managed weighing equipment tied to orders and spot checks of deliveries.

To add scale checks to the Python 3.11 environment, run these commands from the repository root.

```sh
python -m pip install numpy==1.26.4 Pillow==10.4.0 opencv-python-headless==4.10.0.84 PyYAML==6.0.3 six==1.17.0 onnxruntime==1.20.1
npm run setup:scale
npm run test:scale
```

The setup installs RapidOCR and geometry dependencies in the local model directory. The tests cover whole grams, negative readings, blur, decimals, wrong units and LCD fixtures, plus in-memory storage checks. Performance across real scales remains unmeasured.

## What the match rate measures

Only the delivery platform can register a purchase. The diner supplies the opinion. Each buyer’s most recent definite answer by delivery date contributes once per dish across all photo versions in the last 90 days. Divide matching answers by all counted answers. Unanswered orders and “unsure” have no vote. Their buyers still enter the coverage denominator. Coverage is distinct responding buyers with a definite answer divided by all distinct delivered buyers recorded for this dish in that window.

The pilot requires 10 responding accounts, 20% coverage and a registered delivery within 14 days. These cutoffs are design choices awaiting validation. The 95% Wilson interval describes sampling uncertainty among respondents under an independent binomial model. Self-selection, collusion and missing delivery records can still bias the result. A rate measures reported visual agreement. It cannot prove ingredients, AI use, authenticity or fulfillment.

## Visible items and packing checks

Upload a single dish in **Add a dish**. The local OpenCLIP worker scores food descriptions on the whole photo and overlapping crops. Separate image rules propose red and green sauce bowls and possible peas. Only these shape-based suggestions have automatic location boxes. The burger demo labels its manually marked locations. Suggestions are fallible, especially for mixed dishes and hidden items. Never use them for allergy decisions.

* The new listing form preselects visible items. Untick anything the kitchen does not serve. Replace the image or correct the selection before publishing. Only final answers are recorded as merchant declarations. During a full check, review every suggestion. **Use original food** runs the comparison again on a gently brightened top view.
* The burger check compares visible sides, drink suggestions and patty appearance using local OpenCLIP scores. The thresholds were tuned on the demo case. Up to three recent reports on the current listing are checked with receipt-backed reports first. The check can miss hidden or misclassified items. A photo flag alone cannot establish deception or validate a purchase.
* A diner report requires a replacement photo. Changing the checklist cannot clear this hold. The server checks file digests and visual fingerprints to catch reused photos. Crops and edits may evade this check, and similar images can be mistaken for duplicates.
* **Misread** records a disputed suggestion. The server compares each menu suggestion against three serving views and keeps those results even when the merchant disagrees. A missing visual match does not prove an ingredient is absent. Diners can see when a merchant-confirmed item was unclear across all views.
* **Merchant → Pack an order** records the pilot order ID before deciding whether a photo is needed. Local IDs are self-reported, so omitted orders cannot be detected. The first order per listing version needs one photo. For later orders the starting probability is 5%. The order keeps its decision on retry. A selected order expires after 15 minutes. Missing items, short readings and expired checks are flagged for review. The first accepted submission stays on record.
* For weighed dishes, place the empty box on the scale and press tare **before** filling it for this one-photo check. Capture the packed food and whole display together. This differs from the two-photo onboarding process. The tool cannot confirm zeroing, freshness or delivery of that same box. Count-based packing checks look for visible items and do not independently verify an exact number of pieces.
* One flagged check in the last five completed or expired checks for the current listing, or one concerned receipt holder in 30 days for the dish, raises sampling to 20%. Two flagged checks or three distinct concerned buyers raise it to 40% and prompt rechecking. Five consecutive checks without flags and no recent concerns lower it to 2%. These pilot thresholds have not been validated. Check results never count as diner votes.
* In **Evaluation lab**, compare an original and an edit, record a human label and save to Benchmark. The paired food metric tests whether the edit has a suggested item without a match in the reference. Metrics are case-level. A correct flag on one item can coexist with misses on others. Use the evidence export to inspect individual findings.

## Using the separate review desk at /reviews

1. Start a review. Enter the item and merchant, then add the camera photo and proposed menu image. A catalog ID and description of what ships with the order help the reviewer confirm the right item and serving.
2. Open the review. Amber boxes mark possible added sauce bowls or other visual changes. Mint rings mark pea-like spots. Select a finding to focus the highlights and label it as confirmed, false alarm, or uncertain. A missing original blocks approval and can be requested from the merchant.
3. Approve the original or the draft, or save a change request. When keeping a flagged draft, record how you verified it. Download the approved photo or copy the merchant note. A revised photo starts a linked review and can carry over the existing original. The earlier decision stays in the record.

Changes stay on the local computer. The app keeps the review queue and source images in its local data directory. The default on this prototype is an `as-advertised-reviews` folder in the operating system's temporary directory. For a regular pilot, set `AS_ADVERTISED_DATA_DIR` to a persistent private directory before starting the server. Keep it outside any synced or shared workspace. There is no automatic publishing or message sending.

Use **New review** to add your own photos. Diner reports and side-by-side event checks are available under **Diner and event tools**. The evaluation lab remains at `/lab`.

## Audit a pair in the evaluation lab

1. Load an original camera photo and the corresponding edited draft.
2. Enter the seller’s description and edit provenance if available. Run the comparison to see candidate regions and changes in detected counts. Reviewers can record actual counts and label the outcome before running the automated check.
3. For a corrected draft, outline the entire meal on the reference and choose a studio background or your own empty background image. The app copies the selected region from the reference, places it in front of the new background, and runs the checks on the result. You can restore the previous draft and its review afterward.
4. Export the evidence. The file includes the exact input images, hashes, model and prompt details when entered, visual regions, detections, vision observations when available, and reviewer judgments. Import the file to verify the hashes and replay the local pixel and detector checks.

## Optional on-device vision-language model

Run an Ollama installation whose cloud features are disabled, with a vision-capable model installed locally. Configure its server with `OLLAMA_NO_CLOUD=1` and restart that Ollama process. Then set the installed model tag for this app:

```powershell
$env:AS_ADVERTISED_VISION_MODEL = 'your-installed-vision-model:latest'
npm.cmd start
```

The app checks Ollama at `127.0.0.1:11434` and requires an installed model with a vision capability. The three runs use seeds 1, 2, and 3. The evidence contains the prompt, any returned model digest, and each pass. Check the individual results in the export. Runs may vary across model versions and hardware. An absent or interrupted vision result is visible in the app.

## Designing a larger benchmark

One proposed protocol uses 8 photos × 2 editors × 2 prompts × 3 runs for a 96-edit baseline, and keep the image editor, exact prompt, run ID, and any seed with each pair. Two reviewers can record their judgments independently in separate browser profiles. Resolve differences before recording the benchmark label. Use the **Benchmark** tab to measure the fraction of confirmed changes caught and false flags on clean cases. The matched panels use the same cases for the combined and vision-only results. Cases labeled unclear are excluded from the main rate denominators and retained in the exported case list. The illustrated fixture is also excluded from the metric denominators.

Pixel alignment uses small translations and a brightness adjustment. Changed pixels can reflect styling or camera geometry. COCO-SSD has a limited class list and can miss bowls or sides. A detection count is evidence for review. Exact food weights and ingredients require evidence beyond the image pair. The corrected draft depends on an accurate outline and a background that does not depict additional food.
