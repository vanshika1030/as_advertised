# Replay the photo checks

A replay runs the same inputs through the current code so you can inspect the result yourself. Both experiments are small regression tests on selected examples. Five image sizes share a source photo, so they measure sensitivity to resizing.

[Project overview](../README.md) · [Rice observations](rice-recorded.json) · [Burger observations](burger-recorded.json)

## 1. Run the rice comparison

From the repository root with Node.js 22.13+ and npm installed, run

```sh
npm ci
npm run replay:rice
```

[The script](rice.mjs) decodes the [camera photo](rice-original.jpg) and the [AI edit](rice-edit.png) with Sharp. It compares them at native dimensions and at widths of 1200, 960, 720 and 480 pixels. It also compares each reference with a JPEG copy at quality 85. The native pair has different dimensions. Resizing to 1200 slightly enlarges the original.

The [detector](../public/food-details.mjs) searches for round red or green regions with a dark rim. Small green regions must pass size, shape and surrounding rice checks. The edit must contain at least three more candidate spots and at least twice the reference count to flag possible peas. The native edit has just one qualifying spot. It misses that threshold.

**Output** — `evaluation/rice-run.json`. Each row contains width (`null` means native), reference spot count, edit spot count, change alerts and control alerts. Boxes use fractions of image width and height, measured from the top left. Only the pixel rules run here. There is no object detector or language model in this experiment.

## 2. Set up the local dish model

Use a Python 3.11 virtual environment. Activate it in the shell that will start Node. If your platform uses `python3`, substitute that command and set `AS_ADVERTISED_PYTHON` to its executable path. The next two commands download public dependencies and weights once.

```sh
python -m pip install -r evaluation/requirements.txt
python -c "from huggingface_hub import hf_hub_download; print(hf_hub_download('laion/CLIP-ViT-B-32-DataComp.XL-s13B-b90K', 'open_clip_model.safetensors'))"
```

The [worker](../scripts/dish_model.py) starts with Hugging Face offline mode enabled. If there are multiple checkpoints or a custom cache directory, set `AS_ADVERTISED_CLIP` to the printed file path. A cold start may take a minute. [Model card and weights](https://huggingface.co/laion/CLIP-ViT-B-32-DataComp.XL-s13B-b90K).

The recorded environment used Node 22.20, Sharp 0.35.6, Python 3.11.9 and CPU PyTorch 2.13.0. The requirements list the core versions used. Platform-specific wheels, image decoders and small numerical differences can affect results near thresholds.

## 3. Replay the burger report

```sh
npm run replay:burger
```

| [First listing](../samples/demo/ad.jpg) | [Delivery photo](../samples/demo/meal.png) | [Proposed replacement](../samples/demo/replacement.png) |
| --- | --- | --- |
| ![Burger with fries, onion rings and a shake](../samples/demo/ad.jpg) | ![Delivered burger and drink](../samples/demo/meal.png) | ![Second ad with fries and a breaded patty](../samples/demo/replacement.png) |

[The script](burger.mjs) calls the real [menu handler](../menu-api.mjs) in process. Each size gets a fresh in-memory SQLite catalog. Only the first ad changes. Resized versions use JPEG quality 85. The Python worker and its in-memory image cache persist across the five runs.

1. Ask the server what appears in the ad. Mark fries as excluded and check that publication fails.
2. Accept all suggestions, publish, then submit the delivery photo with an ordinary order ID. Client findings are deliberately empty so only the server supplies the differences.
3. Try the second ad against the same delivery evidence. Record the reason if the server holds the replacement.
4. With both permissions granted, approve the diner photo and check that the new listing has a different ID. Confirm the unverified report added zero votes.

**Output** — `evaluation/burger-run.json`. Look at `missing` for the merchant review, `flags` for burger-specific findings, `hold` for the second ad, `corrected` for the new version and `score` for the **number of counted responses**. At 480 px the general inventory comparison also suggested a corn dog and crisps. The burger-specific comparison was unavailable for that first ad. Treat those extra flags as uncertain.

The scripts write separate run files and leave the recorded JSON unchanged. A successful command means the run completed and the scripted workflow checks passed. Inspect the new observations against the recorded ones to find model changes. The burger thresholds were tuned using this example.

## 4. Walk through both portals

For an interactive rehearsal using local inference, complete the Python setup above. Run `npm run setup:detector` once for the browser object detector, then `npm run rehearse`. Open [Add a dish](http://127.0.0.1:4187/check). Choose **Load burger ad**, uncheck fries, then restore the selection and publish. In **Diner**, choose the combo, load the delivery photo, allow menu use and send the report. In **Merchant**, try the replacement ad and then approve the diner photo. **New take** resets the in-memory practice menu. Its four starting dishes and example ratings are illustrative.

For a walkthrough without model downloads, run `npm start` and visit [the guided burger case](http://127.0.0.1:4173/cheeseburger). The guided pages match the bundled photo hashes to [saved observations](../samples/demo/burger.json) and [pair labels](../samples/demo/results.json). Highlight boxes on those photos are hand-marked. New photos require the local model. Neither replay script reads the saved labels or the recorded results.

## What would count as broader evidence?

A larger study would use independent meals, held-out restaurants, multiple editors, unchanged controls and two human reviewers. Record the editor, prompt, version and input for each case. Report how often edits change the offer, how often the checker catches those changes, and how often it flags a clean edit. Separate per-item misses from cases where the tool caught at least one issue.
