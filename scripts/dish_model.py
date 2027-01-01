"""Offline CLIP inference worker. One JSON request/response per line."""
import os
os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
import sys, io, base64, json
from pathlib import Path
import torch
from PIL import Image
import open_clip

torch.set_num_threads(min(4, os.cpu_count() or 2))
cache = Path.home()/".cache/huggingface/hub"
path = os.environ.get("AS_ADVERTISED_CLIP") or next(cache.glob("models--laion--*DataComp*/snapshots/*/open_clip_model.safetensors"))
model, _, preprocess = open_clip.create_model_and_transforms("ViT-B-32", pretrained=str(path))
model.eval()
tokenize = open_clip.get_tokenizer("ViT-B-32")
labels = ["rice and curry", "a salad", "a pizza", "noodles", "a hamburger", "soup", "a sandwich",
          "dumplings", "a dessert", "a drink", "Indian flatbread", "fried chicken", "a dosa",
          "an empty plate", "a landscape", "a person", "a household object"]
@torch.inference_mode()
def encode(words):
    return model.encode_text(tokenize(["a photo of "+x for x in words]), normalize=True)
anchors = encode(labels)
scale_prompts = encode(["a closeup of a digital scale display showing only numbers",
                        "a dish of food in a container sitting on a kitchen scale"])

foods = {
    'Rice':'biryani pulao basmati rice', 'Sliced onions':'onion salad',
    'Grilled chicken':'grilled chicken tikka pieces', 'Flatbread':'naan roti flatbread',
    'Fries':'french fries', 'Noodles':'a serving of cooked noodles',
    'Egg':'a cooked egg', 'Cucumber':'fresh cucumber slices', 'Tomato':'sliced tomatoes',
    'Lemon':'a lemon wedge', 'Salad':'fresh lettuce salad', 'Cheese':'melted cheese',
    'Paneer':'cubes of paneer', 'Dumplings':'steamed momo dumplings',
    'Prawns':'cooked shrimp', 'Fish':'a cooked fish', 'Bread':'slices of bread',
    'Potato':'potato chunks', 'Dal':'a bowl of lentil dal', 'Yoghurt':'a bowl of white raita yogurt',
    'Chickpeas':'chickpeas', 'Pickles':'sliced pickles', 'Olives':'black olives',
    'Mushrooms':'sliced mushrooms', 'Corn':'sweet corn kernels', 'Broccoli':'broccoli florets',
    'Berries':'fresh berries', 'Banana':'sliced bananas', 'Ice cream':'scoops of ice cream',
    'Chocolate':'chocolate sauce', 'Crisps':'potato chips', 'Samosa':'samosas',
    'Pizza':'pizza slices','Burger':'a burger with a burger bun and meat patty', 'Dosa':'a crispy masala dosa',
    'Onion rings':'breaded deep fried onion rings',
    'Milkshake':'a chocolate milkshake with whipped cream and a straw',
    'Corn dog':'a deep fried corn dog on a stick',
    'Soft drink':'a disposable cup of soda', 'Taco':'a taco in a paper wrapper',
    'Idli':'steamed idli rice cakes', 'Sandwich':'a sandwich', 'Carrot':'carrot slices'
}
ingredients = encode(list(foods.values())+['a bare dining table','an empty plate','a blank photo','a scale display','a printed sign'])
# Use alternative descriptions for combos, where a small crop may contain
# only the bun or a single side. Reuse the same image embeddings.
combo = {'Burger':'a large cheeseburger with lettuce and tomato',
         'Pizza':'a whole round pepperoni pizza with cheese',
         'Dumplings':'a plate of momo dumplings with a dipping sauce',
         'Fries':'golden french fries in a cup'}
combo_vectors = encode(list(combo.values()))
# Optional burger review uses the same crops as inventory. These are suggestions,
# not proof of ingredients, and are never used to score a real order.
burger_prompts = {
    'Fries': 'a side of french fries in a paper carton',
    'Breaded patty': 'a crispy breaded fried chicken burger',
    'Grilled patty': 'a cheeseburger with a grilled hamburger patty',
    'Cheese': 'a slice of yellow cheese on a burger',
    'Bacon': 'bacon cheeseburger',
    'Mushrooms': 'sliced mushrooms on a burger',
    'Lettuce': 'green lettuce on a burger',
    'Tomato': 'fresh sliced tomato on a burger'
}
burger_vectors = encode(list(burger_prompts.values()))

@torch.inference_mode()
def inventory(data):
    with Image.open(io.BytesIO(base64.b64decode(data,validate=True))) as im:
        if im.format not in ('JPEG','PNG','WEBP') or max(im.size)>2048 or min(im.size)<48: raise ValueError()
        img=im.convert('RGB')
    width,height=img.size
    # Overlapping crops allow ingredients near the corners to contribute.
    crops=[img]+[img.crop((round(x*width),round(y*height),round((x+s)*width),round((y+s)*height)))
                 for s in (.6,.36) for x in (0.,(1-s)/2,1-s) for y in (0.,(1-s)/2,1-s)]
    vectors=model.encode_image(torch.stack([preprocess(c) for c in crops]),normalize=True)
    scores=vectors @ ingredients.T
    alternatives=vectors @ combo_vectors.T
    for i,name in enumerate(combo):
        j=list(foods).index(name)
        scores[:,j]=torch.maximum(scores[:,j],alternatives[:,i])
    peaks=scores.max(dim=0).values
    choices=[]
    for j in peaks.argsort(descending=True)[:8].tolist():
        if j>=len(foods): continue
        choices.append(dict(label=list(foods)[j],peak=round(float(peaks[j]),4),
                            whole=round(float(scores[0,j]),4),second=round(float(scores[:,j].topk(2).values[1]),4),
                            lead=round(float((scores[:,j]-scores.max(dim=1).values).max()),4)))
    img.thumbnail((960,960),Image.Resampling.LANCZOS)
    scene=vectors[0] @ anchors.T
    extra = (vectors @ burger_vectors.T).topk(2,dim=0).values.T.tolist()
    burger = {name:[round(v,4) for v in values] for name,values in zip(burger_prompts,extra)}
    return dict(choices=choices,burger=burger,width=img.width,height=img.height,
                foodScene=bool(scene[:13].max()>scene[13:].max()),
                thumb=base64.b64encode(img.resize((16,16)).tobytes()).decode('ascii'),
                rgba=base64.b64encode(img.convert('RGBA').tobytes()).decode('ascii'))

@torch.inference_mode()
def analyse(req):
    photos = []
    for data in req["images"]:
        with Image.open(io.BytesIO(base64.b64decode(data,validate=True))) as im:
            if max(im.size)>2048 or im.format not in ('JPEG','PNG','WEBP') or min(im.size)<48:
                raise ValueError()
            photos.append(preprocess(im.convert("RGB")))
    vectors = model.encode_image(torch.stack(photos),normalize=True)
    names = [req["name"]] + req["sides"]
    targets = encode(names)
    output=[]
    for vec in vectors:
        scores = (vec @ anchors.T).tolist()
        best = max(range(len(scores)),key=scores.__getitem__)
        claims = (vec @ targets.T).tolist()
        scale = (vec @ scale_prompts.T).tolist()
        output.append(dict(closest=labels[best], alternative=round(scores[best],4),
            displayOnly=round(scale[0]-scale[1],4),
            nameScore=round(claims[0],4), sides=[round(x,4) for x in claims[1:]],
            similarity=round(float(vec @ vectors[0]),4),topSimilarity=round(float(vec @ vectors[1]),4)))
    return {"model":"OpenCLIP ViT-B/32","views":output}

for line in sys.stdin:
    try:
        req=json.loads(line)
        result = inventory(req['inventory']) if 'inventory' in req else analyse(req)
    except Exception:
        result = {"error":"Invalid image or model input."}
    print(json.dumps(result),flush=True)

