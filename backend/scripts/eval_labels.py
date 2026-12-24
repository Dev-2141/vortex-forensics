#!/usr/bin/env python3
"""Measure the visible AI-label reader that runs in the browser (frontend/src/lib/labels.ts).

A line-for-line Python copy of the browser reader: PP-OCRv4 detection on each corner region scaled so
its short side is 480 px, axis-aligned DB boxes, recognition at 48 px high, greedy CTC decoding, then
backend/vortex/checks/watermark.py's match_label on each line and on each region's lines joined.

  VX_PHOTOS=dir1:dir2 python -I scripts/eval_labels.py make OUT_DIR N SEED [SKIP_TRUTH.json]
      # synthetic labels on genuine photos (one label each, random corner, size, colour, font)
  python -I scripts/eval_labels.py read LIST.txt OUT.json   # read every file named in LIST.txt
"""

import numpy as np, cv2, re, time, json, sys, glob, os
import onnxruntime as ort
import glob, random, hashlib
from PIL import Image, ImageOps, ImageDraw, ImageFont, ImageFilter

import rapidocr_onnxruntime
M=os.path.join(os.path.dirname(rapidocr_onnxruntime.__file__), 'models')+'/'
so=ort.SessionOptions(); so.intra_op_num_threads=1
DET=ort.InferenceSession(M+'ch_PP-OCRv4_det_infer.onnx',so)
REC=ort.InferenceSession(M+'ch_PP-OCRv4_rec_infer.onnx',so)
CH=['']+REC.get_modelmeta().custom_metadata_map['character'].splitlines()+[' ']
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from vortex.checks.watermark import match_label, regions

def det(crop_bgr, minside):
    h,w=crop_bgr.shape[:2]; ratio=minside/min(h,w)
    rh,rw=max(32,int(round(h*ratio/32))*32),max(32,int(round(w*ratio/32))*32)
    x=cv2.resize(crop_bgr,(rw,rh)).astype(np.float32)/255.; x=(x-0.5)/0.5
    p=DET.run(None,{'x':x.transpose(2,0,1)[None]})[0][0,0]
    bm=(p>0.3).astype(np.uint8); bm=cv2.dilate(bm,np.ones((2,2),np.uint8))
    n,lab,st,_=cv2.connectedComponentsWithStats(bm,8)
    boxes=[]
    for i in range(1,n):
        x0,y0,bw,bh,ar=st[i]
        if min(bw,bh)<3: continue
        sc=p[lab==i].mean()
        if sc<0.5: continue
        d=bw*bh*1.6/(2*(bw+bh))
        X0,Y0,X1,Y1=x0-d,y0-d,x0+bw+d,y0+bh+d
        sx,sy=w/rw,h/rh
        X0,Y0,X1,Y1=max(0,X0*sx),max(0,Y0*sy),min(w,X1*sx),min(h,Y1*sy)
        if X1-X0<4 or Y1-Y0<4: continue
        boxes.append((int(X0),int(Y0),int(np.ceil(X1)),int(np.ceil(Y1))))
    return boxes

def rec(img_bgr):
    h,w=img_bgr.shape[:2]; W=max(1,int(np.ceil(48*w/h))); W=min(W,1600)
    x=cv2.resize(img_bgr,(W,48)).astype(np.float32)/255.; x=(x-0.5)/0.5
    o=REC.run(None,{'x':x.transpose(2,0,1)[None]})[0][0]
    idx=o.argmax(1); pr=o.max(1); out=[];ps=[];last=0
    for i,p in zip(idx,pr):
        if i!=0 and i!=last: out.append(CH[i]); ps.append(p)
        last=i
    return ''.join(out), float(np.mean(ps)) if ps else 0.0

def read(path, maxside=2400, minside=480):
    rgb=cv2.cvtColor(cv2.imread(path),cv2.COLOR_BGR2RGB)
    h,w=rgb.shape[:2]
    if max(h,w)>maxside:
        f=maxside/max(h,w); rgb=cv2.resize(rgb,(round(w*f),round(h*f)),interpolation=cv2.INTER_AREA); h,w=rgb.shape[:2]
    bgr=rgb[...,::-1].copy()
    texts=[];hits=[]
    for name,(y0,x0,y1,x1) in regions(h,w).items():
        crop=bgr[y0:y1,x0:x1]; lines=[]
        for (a,b,c,d) in det(crop,minside):
            t,conf=rec(crop[b:d,a:c])
            if conf<0.5 or not t: continue
            texts.append((name,t,round(conf,3))); lines.append(((a,b,c,d),t))
        if not lines: continue
        lh=max(8,sorted(bx[3]-bx[1] for bx,_ in lines)[len(lines)//2])
        lines.sort(key=lambda l:(l[0][1]//lh,l[0][0]))
        cands=[t for _,t in lines]+([' '.join(t for _,t in lines)] if len(lines)>1 else [])
        for c_ in cands:
            m=match_label(c_)
            if m: hits.append((m[0],m[1],c_,name)); break
    return texts,hits

def _one(f):
    t0=time.time()
    try:
        t,h=read(f)
    except Exception as e:  # noqa: BLE001  (broken test files)
        return dict(error=str(e)[:200])
    return dict(texts=t,hits=h,s=round(time.time()-t0,2))


def make(out, n, seed, skip=()):
    LABELS = ["Meta AI", "Imagined with AI", "Made with AI", "AI generated", "Generated with AI", "Edited with AI",
              "DALL·E", "Midjourney", "Adobe Firefly", "Gemini", "Grok", "Ideogram", "Leonardo.Ai", "Stable Diffusion",
              "Bing Image Creator", "Copilot", "Galaxy AI", "Canva", "Created with AI", "AI-generated content"]
    FONTS = ["/usr/share/fonts/opentype/inter/Inter-Bold.otf", "/usr/share/fonts/opentype/inter/InterDisplay-Medium.otf",
             "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
             "/usr/share/fonts/truetype/freefont/FreeSansOblique.ttf"]
    fs = []
    for d in os.environ['VX_PHOTOS'].split(os.pathsep):  # folders of genuine camera photos
        fs += sorted(glob.glob(f'{d}/*.jpg')) + sorted(glob.glob(f'{d}/**/*.JPG', recursive=True))
    rng = random.Random(seed); rng.shuffle(fs)
    truth = {}; made = 0
    for f in fs:
        if made >= n: break
        if f in skip: continue
        try:
            im = ImageOps.exif_transpose(Image.open(f)).convert('RGB')
        except Exception: continue
        if im.width * im.height < 1.0e6: continue
        r = random.Random(f + 'wm' + str(seed))
        text = LABELS[made % len(LABELS)]
        font = ImageFont.truetype(r.choice(FONTS), max(12, int(min(im.size) * r.uniform(0.015, 0.04))))
        d = ImageDraw.Draw(im)
        x0, y0, x1, y1 = d.textbbox((0, 0), text, font=font); tw, th = x1 - x0, y1 - y0
        m = int(min(im.size) * r.uniform(0.01, 0.03))
        where = r.choice(['bottom-right', 'bottom-left', 'top-right', 'top-left', 'bottom-centre'])
        W, H = im.size
        x = {'bottom-right': W - tw - m, 'top-right': W - tw - m, 'bottom-left': m, 'top-left': m, 'bottom-centre': (W - tw) // 2}[where]
        y = m if where.startswith('top') else H - th - m - y0
        col = r.choice([(255, 255, 255), (0, 0, 0), (240, 240, 240)])
        alpha = int(255 * r.uniform(0.7, 1.0))
        layer = Image.new('RGBA', im.size, (0, 0, 0, 0)); ld = ImageDraw.Draw(layer)
        if r.random() < 0.5:
            sh = (0, 0, 0, 120) if col[0] > 128 else (255, 255, 255, 120)
            ld.text((x + 2, y + 2), text, font=font, fill=sh); layer = layer.filter(ImageFilter.GaussianBlur(1.5)); ld = ImageDraw.Draw(layer)
        ld.text((x, y), text, font=font, fill=col + (alpha,))
        im = Image.alpha_composite(im.convert('RGBA'), layer).convert('RGB')
        k = hashlib.sha1(f.encode()).hexdigest()[:8]
        im.save(f'{out}/{k}_q90.jpg', quality=90)
        wa = im.copy(); wa.thumbnail((1600, 1600), Image.LANCZOS); wa.save(f'{out}/{k}_wa.jpg', quality=75)
        truth[k] = dict(text=text, where=where, src=f, h=th)
        made += 1
    json.dump(truth, open(f'{out}/truth.json', 'w'), indent=0)
    print(made)



if __name__ == '__main__':
    if sys.argv[1] == 'make':
        skip = set()
        if len(sys.argv) > 5:
            skip = {v['src'] for v in json.load(open(sys.argv[5])).values()}
        make(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), skip)
    else:
        files = [l.strip() for l in open(sys.argv[2])]
        from concurrent.futures import ProcessPoolExecutor
        res = {}
        with ProcessPoolExecutor(4) as ex:
            for f, r in zip(files, ex.map(_one, files)): res[f] = r
        json.dump(res, open(sys.argv[3], 'w'))
