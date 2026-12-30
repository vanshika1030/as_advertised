"""In-memory OCR tests. No catalog entries or real customer images."""
import numpy as np,cv2
from scale_reader import read_scale, Retake, DIGITS, menu_claims
def display(text, digital=False, blur=False, filled=False, border=True):
    img=np.full((420,800,3),239,np.uint8)
    if border:
        cv2.rectangle(img,(80,100),(720,345),(49,55,52),-1)
        cv2.rectangle(img,(99,118),(701,327),(171,184,161),-1)
    if filled:
        cv2.ellipse(img,(400,28),(210,56),0,0,360,(37,108,173),-1)
    if digital:
        for j,d in enumerate(text):
            pattern=list(DIGITS)[int(d)]
            for flag,(x,y,X,Y) in zip(pattern,[(9,0,68,12),(0,10,12,65),(65,10,77,65),
                (9,64,68,76),(0,75,12,130),(65,75,77,130),(9,128,68,140)]):
                if flag=='1':cv2.rectangle(img,(x+185+98*j,y+148),(X+185+98*j,Y+148),(8,17,19),-1)
        cv2.putText(img,'g',(204+98*len(text),266),cv2.FONT_HERSHEY_SIMPLEX,2.7,(9,9,9),6,cv2.LINE_AA)
    else:
        cv2.putText(img,text,(155,265),cv2.FONT_HERSHEY_SIMPLEX,4,(5,5,5),7,cv2.LINE_AA)
    if blur:img=cv2.GaussianBlur(img,(59,59),18)
    return cv2.imencode('.jpg',img)[1].tobytes()

if __name__=='__main__':
    fails=[]
    for s,d,b,expected in [('42 g',0,0,42),('292 g',0,0,292),('0 g',0,0,0),('250g',0,0,250),
                       ('250',0,0,None),('25.0 g',0,0,None),('250 kg',0,0,None),('12 oz',0,0,None),
                       ('-22 g',0,0,None),('250 g',0,1,None),('250',1,0,250),('292',1,0,292),('42',1,0,42),
                       ('0',1,0,0),('111',1,0,111)]:
        try:
            result=read_scale(display(s,d,b))
            print(s,d,b,result['grams'],result['method'],flush=True)
            actual=result['grams']
        except Retake as e:
            actual=None
            print(s,d,b,str(e),flush=True)
        if actual!=expected:fails.append((s,d,b,expected,actual))
    assert not fails,fails
    plain=display('250 g',border=False)
    assert '250g' in menu_claims(plain)['texts']
    try:
        read_scale(plain)
        raise AssertionError('Plain printed text accepted as a scale')
    except Retake:
        print('PASS · Printed menu claim recognized separately from scale')
    for digital in (True,False):
        # A smaller display within a wider frame and a capacity label.
        scene=np.full((950,1150,3),156,np.uint8)
        generated=display('250' if digital else '250 g',digital)
        pixels=cv2.imdecode(np.frombuffer(generated,np.uint8),cv2.IMREAD_COLOR)
        scene[640:850,370:770]=cv2.resize(pixels,(400,210))
        cv2.ellipse(scene,(555,303),(415,215),0,0,360,(236,232,227),-1)
        cv2.ellipse(scene,(555,303),(355,172),0,0,360,(51,118,186),-1)
        cv2.putText(scene,'Max 5 kg',(455,912),cv2.FONT_HERSHEY_SIMPLEX,1,(1,1,1),2)
        assert read_scale(cv2.imencode('.jpg',scene)[1].tobytes())['grams']==250
        print('PASS · Display with a separate capacity label',digital)
