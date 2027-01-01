# As Advertised?

**Would you expect fries with this burger?**

If the menu shows them, a diner has a good reason to say yes. As Advertised? helps a restaurant catch that promise before publishing, compare it with what arrived and fix the listing when the two disagree.

[Run the demo](#run-the-demo) · [Replay the experiments](evaluation/README.md) · [System architecture](#system-architecture) · [Platform API](docs/integration.md) · [Operator guide](docs/operator-guide.md)

![Merchant review showing why a second burger ad is on hold. The new photo shows fries and a breaded patty while the delivery photo suggests a grilled patty.](docs/replacement-review.png)

*The second ad looks convincing. It still shows fries. In this guided case, the restaurant can switch to the diner’s photo because the diner gave permission. The walkthrough uses saved model suggestions and hand-marked boxes. [Run the same case through the local model](evaluation/README.md#3-replay-the-burger-report).*

## The edit that started this

The kitchen served red and green sauces in compartments on a tray. An AI edit kept both sauces there and added two more bowls on the table. A customer looking at the menu could reasonably expect those extra sides.

| Camera photo | AI edit |
| :---: | :---: |
| ![Rice and tikka with sauces inside the tray](evaluation/rice-original.jpg) | ![The same meal with two additional sauce bowls beside the tray](evaluation/rice-edit.png) |
| **Two sauces in the tray** | **The same sauces plus two extra bowls** |

The useful question for a menu reviewer is **what changed about the offer?** Better lighting is welcome. Extra items need checking. This works even when nobody knows which editor produced the image.

### Why this matters

| Evidence | What it tells us |
| --- | --- |
| **41%** of consumers surveyed said AI-generated ads bothered them. [Kantar, Media Reactions 2024](https://www.kantar.com/press-center/more-marketers-to-pull-back-on-x-ad-spend-than-ever-before) | Consumers already have reservations about AI advertising. The survey covered ads in general. |
| A **297-person** food-image experiment included a group of **90** who saw images without labels. That group rated AI-generated food more appetising on average. [Food Quality and Preference, Study 2](https://www.sciencedirect.com/science/article/pii/S095032932400051X) | The edit can influence appeal before a customer knows how the photo was made. The study measured perceived appeal. |
| **Zomato, August 2024** — the company announced plans to remove AI-generated dish photos after complaints about misleading images. [OECD AI Incidents Monitor](https://oecd.ai/en/incidents/2024-08-18-8dd9) | Delivery platforms already handle the consequences when photos set the wrong expectations. |

## Run the demo

Use Node.js 22.13 or newer. The guided walkthrough runs without a Python installation, model download or API key.

```sh
git clone https://github.com/vanshika1030/as_advertised.git
cd as_advertised
npm ci
npm start
```

Open **[the cheeseburger walkthrough](http://127.0.0.1:4173/cheeseburger)** in your browser.

1. **Merchant** — uncheck *Fries*. The photo still shows them, so the publish button switches off. Restore the selection and publish to see what happens if the declaration is wrong.
2. **Diner** — compare the checkout image with the delivery. Grant permission to use the photo and send the report.
3. **Merchant** — open the report and try the second ad. See why it gets held. Approve the diner photo, then check the order history. The old order still shows what the diner saw at checkout.

Want to try your own images? [Install the local model](evaluation/README.md#2-set-up-the-local-dish-model), then open [Add a dish](http://127.0.0.1:4173/check), [Merchant](http://127.0.0.1:4173/merchant) or [Diner](http://127.0.0.1:4173/diner). The regular catalog starts empty. For a temporary menu with example dishes, use [rehearsal mode](evaluation/README.md#4-walk-through-both-portals).

> **Local prototype.** Both roles share one machine. The community examples are fictional. The platform integration runs against simulated signed events. No live delivery service receives listings or reports. Use test order identifiers.

## From upload to correction

| Moment | What the app does | What can go wrong |
| --- | --- | --- |
| **Before publication** | Suggest visible items and preselect them. An explicit “not served” blocks the photo. A merchant can dispute an incorrect suggestion. | A merchant can tick every box. The app labels this as a declaration and keeps serving checks separate. |
| **At packing** | Request one photo on selected orders. Compare visible items and, for weighed listings, read the scale. | A staged serving can pass. Sampling and later diner feedback provide separate evidence. |
| **After delivery** | Compare the report with the listing version attached to the order. A report on the current version requests a replacement. | An ordinary report can trigger review, but it carries zero voting weight. A real item can also be hidden from view. |
| **During correction** | Check for reused photos and compare a proposed burger ad with recent delivery evidence. Save the approved photo as a new version. | A new file can still make the same promise. Closing a report alone leaves the photo request open. |

A diner can share a report with the [community](http://127.0.0.1:4173/diner?reports) without giving the restaurant permission to use their image. Reusing it on the menu requires agreement from both parties.

## System architecture

```mermaid
flowchart TB
    M["Merchant · listing and packing"] --> API
    D["Diner · report and consent"] --> API
    P["Provider simulator · signed events"] --> V["Ed25519 verification"]
    V --> API["Node.js HTTP API"]
    API --> CLIP["Python worker · OpenCLIP"]
    API --> CV["Image rules · bowls and green spots"]
    API --> OCR["Scale reader · RapidOCR and OpenCV"]
    CLIP --> R["Listing and correction rules"]
    CV --> R
    OCR --> R
    R --> DB[("SQLite · versions, photos and reports")]
    API --> L["Packing and delivery records"]
    L --> DB
    L --> S["Receipt-backed match rate"]
    DB --> H["Merchant review and order history"]
    classDef core fill:#203830,color:#fff,stroke:#203830
    classDef review fill:#fff2dc,color:#452d15,stroke:#bd6631
    class API,DB core
    class R,H,S review
```

The browser uses JavaScript modules and Canvas. The separate [evaluation lab](http://127.0.0.1:4173/lab) adds image alignment, TensorFlow.js COCO-SSD in a Web Worker and optional local vision-language review through Ollama. Browser findings are advisory. The menu API recomputes its own evidence from the submitted images.

### How the checks work

**1. Look beyond the main dish.** The [Python worker](scripts/dish_model.py) encodes one full image and 18 overlapping crops with OpenCLIP ViT-B/32. Two 3 × 3 grids use crops at 60% and 36% of the image dimensions. A small drink in a corner can score strongly even when the burger dominates the frame. The [Node adapter](dish-model.mjs) considers the whole image, best and second-best scores, and competing labels. These similarities are heuristic signals. They are unsuitable for allergen decisions.

**2. Locate visible changes.** [Connected components and geometry](public/food-details.mjs) separate a coloured sauce region from a bowl with a dark rim. Small round green regions need rice-like pixels around them. This path returns coordinates. The [burger comparison](public/burger-state.mjs) instead compares item suggestions and relative scores for grilled and breaded patties. It can flag a difference without knowing its exact location.

**3. Check a serving when evidence is available.** Three reports on a dish in 30 days prompt a deeper review. It compares top, side and close-up views. For a weighed dish, the [scale reader](scripts/scale_reader.py) needs at least two agreeing OCR passes with no conflicting accepted reading. The server subtracts the empty container from the filled reading and rejects manual readings. A digit on a photographed scale cannot establish what eventually reached the diner.

**4. Preserve the checkout record.** The [menu service](menu-api.mjs) keeps versioned listings, content hashes and visual fingerprints. For burger corrections it checks up to three reports on the current version, prioritising receipt-backed evidence. SQLite transactions protect multi-step updates. A stale submission must be refreshed before it can change the current listing.

### Failure handling

| Failure | Behaviour |
| --- | --- |
| The vision worker stalls or its queue is full | The adapter caps outstanding requests at six and stops a stalled worker after 120 seconds. A report can still be filed if recognition is busy or unavailable. A replacement needs a successful check. |
| A merchant retries a packing request | The original sampling decision stays attached to that order. Selected checks expire after 15 minutes. |
| A scale display is ambiguous | The reader requests a retake. A typed weight cannot override the result. |
| Someone reuses a receipt | The server consumes it once in a transaction. Duplicate feedback is rejected. |

## Who can change the score?

**A photo can start a review. Only a receipt-backed diner response can change the public match rate.** The [delivery service](delivery.mjs) verifies provider-signed events, binds the purchase to its checkout photo and stores a digest of the single-use receipt. A valid receipt establishes a recorded purchase. The buyer still supplies the opinion.

- **Match rate** = buyers answering “match” ÷ buyers giving a definite answer. The most recent definite response by delivery date counts once per buyer and dish over 90 days.
- **Coverage** = buyers giving a definite answer ÷ distinct delivered buyers. An unanswered order still matters to coverage.
- **Publication** requires 10 responding buyers, 20% coverage and a delivery in the last 14 days. The app displays a 95% Wilson interval for respondents. Self-selection and collusion can still bias the result.

The [integration test](scripts/check-verification.mjs) registers ten simulated deliveries, checks that an altered event is rejected, tries a receipt twice and verifies that eight matches produce 80% only once the minimum is reached.

## What the experiments found

Two selected meals were tested at native size and four resized widths. **Each row measures repeatability on the same example.** The burger rules were tuned on that example. These figures cannot estimate accuracy across restaurants.

| Check | Native | 1200 px | 960 px | 720 px | 480 px | Total |
| --- | :---: | :---: | :---: | :---: | :---: | ---: |
| Extra green sauce bowl | ✓ | ✓ | ✓ | ✓ | ✓ | **5/5** |
| Extra red sauce bowl | ✓ | ✓ | ✓ | ✓ | ✓ | **5/5** |
| Pea-like spots | — | ✓ | ✓ | ✓ | ✓ | **4/5** |
| Alerts on a recompressed original | 0 | 0 | 0 | 0 | 0 | **0/5** |
| Fries and onion rings flagged | ✓ | ✓ | ✓ | ✓ | ✓ | **5/5** |
| Milkshake difference flagged | ✓ | — | — | — | — | **1/5** |

The native rice image missed the threshold for green spots. At 480 px, the burger comparison fell back to the general inventory and also suggested a corn dog and crisps. The replacement ad and delivery photo stayed fixed across the burger runs. The system held that ad and accepted the consented correction in every run.

| Run from the repository root | What you can inspect |
| --- | --- |
| `npm test` | Unit and regression tests, including saved photo hashes and consent rules |
| `npm run test:verification` | Signed events, duplicate receipts and score thresholds in memory |
| `npm run replay:rice` | Pixel checks and JPEG controls · [recorded output](evaluation/rice-recorded.json) |
| `npm run replay:burger` | Fresh local inference and correction policy · [setup](evaluation/README.md) · [recorded output](evaluation/burger-recorded.json) |
| `npm run test:scale` | Synthetic scale displays and a 150 g packing check against a 250 g listing · [OCR setup](docs/operator-guide.md#automatic-scale-reading) |

## What would it cost a kitchen?

The first order for a new photo gets a packing check. At the routine **5%** rate, a kitchen handling 1,000 subsequent orders would expect about **50 photo requests** if the rate stayed constant. Actual workload will depend on the mix of listings and reports.

| [Sampling rule](packing.mjs) | Next-order probability |
| --- | ---: |
| Five recent checks without flags and no recent buyer concerns | 2% |
| Routine sampling | 5% |
| One flagged check or a recent receipt-backed concern | 20% |
| Two flagged checks or at least three distinct concerned buyers | 40% and a recheck prompt |

The policy looks at the last five completed or expired checks for the current listing and 30 days of buyer concerns for the dish. These pilot thresholds need field validation. In local mode the app cannot see orders the kitchen never enters.

### Measuring impact in a pilot

A restaurant chain or ordering platform could start with a catalog team that already reviews menu changes. Randomly assign comparable listings to assisted or usual review. Measure **photo-mismatch contacts per 1,000 orders**, clean photos incorrectly held, median reviewer time and extra packing time. A useful pilot should save more in support and review work than it costs kitchens to collect evidence. Refund savings and customer trust gains remain unmeasured.

For a multi-restaurant rollout, the next engineering steps are authenticated roles, tenant isolation, an independent order feed, privacy and retention controls, and an appeals process. The current server binds to loopback. [Read the integration contract](docs/integration.md) for the signed event format and deployment constraints.
