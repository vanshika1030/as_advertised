"""Strict, local optical reading of whole-gram kitchen scale displays."""
import sys, io, json, re, base64
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".model" / "ocr"))
import cv2
import numpy as np
from PIL import Image, ImageOps
from rapidocr_onnxruntime import RapidOCR

cv2.setNumThreads(2)
ENGINE = None
class Retake(ValueError):
    pass

def engine():
    global ENGINE
    if ENGINE is None:
        ENGINE = RapidOCR(intra_op_num_threads=2, inter_op_num_threads=1, text_score=0.45)
    return ENGINE

def read_words(image):
    result, _ = engine()(image, use_cls=False)
    words = []
    for box, text, score in result or []:
        x,y,w,h = cv2.boundingRect(np.asarray(box,dtype=np.float32))
        text = re.sub(r"\s+", "", text).lower().replace("−","-")
        words.append((x,y,w,h,text,score))
    return sorted(words)

def lines(words):
    # A scale's smaller unit glyph is frequently detected separately.
    for i, word in enumerate(words):
        x,y,w,h,s,c = word
        if not re.search(r"[0-9]",s):
            continue
        near = lambda X,Y,W,H: abs((Y+H/2)-(y+h/2)) < h*.55 and x-.8*h <= X+W and X <= x+w+.8*h
        group = [item for item in words if near(*item[:4]) and item[4] and
                 (item[4] in ['g','kg','oz','lb','ml','mg','-','+','.',','] or item==word)]
        left=min(t[0] for t in group)
        right=max(t[0]+t[2] for t in group)
        bottom=max(t[1]+t[3] for t in group)
        top=min(t[1] for t in group)
        yield (left,top,right-left,bottom-top,''.join(t[4] for t in group),min(t[5] for t in group))

# Standard seven-segment glyphs, top / upper left / upper right / middle /
# lower left / lower right / base. Never auto-correct an unknown segment.
DIGITS = {s:str(i) for i,s in enumerate([
    '1110111','0010010','1011101','1011011','0111010',
    '1101011','1101111','1010010','1111111','1111011'])}

def groups(a):
    borders=np.diff(np.pad(a.astype(np.int8),1))
    return list(zip(np.where(borders==1)[0],np.where(borders==-1)[0]))

def segments(image):
    """Read separated LCD digits beside a detected g, or abstain."""
    if image.size==0: return None
    _,mask=cv2.threshold(image,0,1,cv2.THRESH_BINARY_INV+cv2.THRESH_OTSU)
    if mask.mean()>.5: mask=1-mask
    # Segment displays have aligned peaks in each of the two vertical bands.
    h,w=mask.shape
    ranges=groups(mask.sum(axis=0)>max(1,h*.038))
    digits=[]
    for l,r in ranges:
        if r-l<2: continue
        ys=np.where(mask[:,l:r].sum(axis=1)>0)[0]
        if not len(ys):continue
        a=mask[ys.min():ys.max()+1,l:r]
        H,W=a.shape
        if H<h*.44 or W>H*.95:
            if digits: return None
            continue
        if W/H<.27:
            if a.mean()<.47:return None
            digits.append('1')
            continue
        def occupied(x,y):
            roi=a[int(max(y-.094,0)*H):int(min(y+.094,1)*H),int(max(x-.132,0)*W):int(min(x+.132,1)*W)]
            return '1' if roi.size and roi.mean()>.34 else '0'
        pattern=''.join(occupied(x,y) for x,y in [
            (.5,.07),(.1,.25),(.9,.25),(.5,.5),(.1,.75),(.9,.75),(.5,.93)])
        if pattern not in DIGITS:return None
        digits.append(DIGITS[pattern])
    return ''.join(digits) or None

def roi_quality(gray,box):
    x,y,w,h=box
    region=gray[y:y+h,x:x+w]
    if h<20 or not region.size or np.ptp(region)<50:return False
    std=cv2.Laplacian(region,cv2.CV_64F).var()
    return std>=32

def lcd_suffix(img,box,text):
    # OCR sometimes encloses a small unit inside a much larger digit box
    # without transcribing it. Independently read that glyph. Never append
    # a g based on the user's declaration or a bare numeric result.
    x,y,w,h=box
    crop=img[y:y+h,x:x+w]
    _,binary=cv2.threshold(crop,0,255,cv2.THRESH_BINARY_INV+cv2.THRESH_OTSU)
    if binary.mean()>127:binary=255-binary
    _,_,stats,_=cv2.connectedComponentsWithStats(binary)
    boxes=sorted([tuple(map(int,b[:4])) for b in stats[1:] if b[4]>h*h*.002 and b[2]<w*.91])
    if len(boxes)<len(text)+1:return False
    sx,sy,sw,sh=boxes[-1]
    if sh<.17*h or sh>.7*h or sx<w*.60 or sw>sh*1.12:return False
    digits=boxes[:-1]
    top=min(b[1] for b in digits)
    end=max(b[1]+b[3] for b in digits)
    if end-top<1.2*sh or any(b[3]<.13*(end-top) for b in digits):return False
    mask=255-binary[top:end,digits[0][0]:sx]
    if segments(mask)!=text:return False
    glyph=255-binary[sy:sy+sh,sx:sx+sw]
    glyph=cv2.copyMakeBorder(glyph,4,4,5,5,cv2.BORDER_CONSTANT,value=255)
    result,_=engine()(glyph,use_det=False,use_cls=False)
    return bool(result and result[0][0].strip().lower()=='g' and result[0][1]>.86)

def decode(blob):
    with Image.open(io.BytesIO(blob)) as im:
        if im.format not in ('JPEG','WEBP','PNG') or min(im.size)<80 or max(im.size)>2048:
            raise Retake('Use a clear photo of the full scale display.')
        return np.asarray(ImageOps.exif_transpose(im).convert('L'))

def menu_claims(blob):
    """Look for printed quantities separately from the stricter scale reader."""
    gray=decode(blob)
    words=read_words(gray)
    texts=set()
    for _,_,_,_,s,c in lines(words):
        if c>=.80 and re.search(r'\d',s):
            texts.add(s[:120])
    return {'texts':sorted(texts)[:40]}

def has_display(gray,box):
    # Look for a bounded display around the digits. Plain type on a sheet
    # or a menu is not scale evidence. This does not authenticate hardware.
    x,y,w,h=box
    cx,cy=x+w*.5,y+h*.5
    edges=cv2.Canny(cv2.GaussianBlur(gray,(5,5),0),28,86)
    kernel=cv2.getStructuringElement(cv2.MORPH_RECT,(5,5))
    edges=cv2.morphologyEx(edges,cv2.MORPH_CLOSE,kernel)
    contours,_=cv2.findContours(edges,cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)
    for contour in contours:
        area=cv2.contourArea(contour)
        if area<1.12*w*h or cv2.pointPolygonTest(contour,(cx,cy),False)<0:continue
        (_, _),(a,b),_=cv2.minAreaRect(contour)
        a,b=max(a,b),min(a,b)
        if a<.94*w or a>18*h or b<h*.87 or b>5*h or a<1.13*b or area<.65*a*b:continue
        if all(cv2.pointPolygonTest(contour,(float(X),float(Y)),False)>=0
               for X in (x+.10*w,x+.90*w) for Y in (y+.25*h,y+.75*h)):
            return True
    return False

def read_scale(blob):
    gray=decode(blob)
    H,W=gray.shape
    if np.std(gray)<4: raise Retake('No clear digits. Move closer and avoid reflections.')
    clahe=cv2.createCLAHE(clipLimit=2.2,tileGridSize=(8,8)).apply(gray)
    variants=[gray,cv2.normalize(clahe,None,0,255,cv2.NORM_MINMAX),cv2.convertScaleAbs(gray,alpha=.86,beta=16)]
    votes=[]
    conflict=False
    for k,base in enumerate(variants):
        scale=min([1200,880,1550][k]/max(H,W),[1.0,1.45,1.8][k])
        img=cv2.resize(base,None,fx=scale,fy=scale,interpolation=cv2.INTER_CUBIC)
        words=read_words(img)
        found=[]
        for x,y,w,h,s,confidence in lines(words):
            # Capacity is printed on the housing of many kitchen scales.
            # Ignore only explicit capacity legends, not a second measurement.
            if re.match(r'^(max(?:imum)?|capacity)[:.=]?\d+(?:[.,]\d+)?(?:kg|g|lb|oz)',s):
                continue
            recovered=re.fullmatch(r'[0-9]{1,5}',s) and confidence>.92 and lcd_suffix(img,(x,y,w,h),s)
            if recovered:
                s+='g'
            if re.search(r'[\d.](kg|oz|lb|ml|mg)$',s) or re.fullmatch(r'[-+].*\dg?',s) or re.search(r'\d[.,]\d',s):
                if confidence>.70:conflict=True
                continue
            if not re.fullmatch(r'[0-9]{1,5}g',s) or confidence<.83:continue
            box=[round(v/scale) for v in (x,y,w,h)]
            if not roi_quality(gray,box):continue
            value=int(s[:-1])
            if value>60000: continue
            found.append((value,box,float(confidence),'LCD + OCR' if recovered else 'OCR'))
        # Some LCDs are split into digit groups by the OCR detector.
        for x,y,w,h,s,c in words:
            if s!='g' or c<.86:continue
            neighbors=[a for a in words if a[0]<x and x-a[0]-a[2]<h*1.6 and
                       a[1]<y+h and a[1]+a[3]>y and a[3]>=.8*h and a[3]<h*5]
            if not neighbors: continue
            left,top,width,height,word,_=neighbors[-1]
            part=img[top:top+height,left:min(left+width,x)]
            digital=segments(part)
            if digital and len(digital)<=5 and int(digital)<=60000 and len(digital)>=len(re.sub(r'\D','',word)):
                box=[round(v/scale) for v in (left,top,x+w-left,height)]
                if roi_quality(gray,box):
                    if found and any(abs(f[1][0]-box[0])<box[3]*.45 for f in found):
                        if int(digital)!=found[0][0] and len(digital)>1: conflict=True
                    elif len(digital)>1 and not re.fullmatch(r'\d+',word):
                        found.append((int(digital),box,float(c),'LCD'))
        if len(found)>1:conflict=True
        if found:votes.append(found[0])
    if conflict or len({v[0] for v in votes})>1:
        raise Retake('Conflicting readings. Show just one whole-gram display, including the g symbol.')
    if len(votes)<2:
        raise Retake('Could not read a stable weight. Use whole grams, show the g symbol and move closer.')
    value,box,confidence,method=max(votes,key=lambda v:v[2])
    x,y,w,h=box
    if any(abs(x-b[0])>h*.65 or abs(y-b[1])>h*.5 for _,b,_,_ in votes):
        raise Retake('More than one display found. Use a single reading.')
    if not has_display(gray,box):
        raise Retake('Show the entire scale screen with its border, including the digits and g symbol.')
    scene=cv2.resize(gray,(32,32),interpolation=cv2.INTER_AREA)
    return dict(grams=value,box=[round(x/W,5),round(y/H,5),round(min(W-x,w)/W,5),round(min(H-y,h)/H,5)],
                passes=len(votes),method=method,scene=base64.b64encode(scene.tobytes()).decode('ascii'))

if __name__=='__main__':
    try:
        reader=menu_claims if '--menu' in sys.argv else read_scale
        print(json.dumps(reader(sys.stdin.buffer.read())))
    except Retake as error:
        print(json.dumps({'error':str(error)}))
    except (OSError,ValueError,cv2.error,Image.DecompressionBombError):
        print(json.dumps({'error':'Cannot decode scale photo. Please retake it.'}))

