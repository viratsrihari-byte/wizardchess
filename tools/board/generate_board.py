"""Generates the flat, top-down board texture (squares, frame, empty label badges).
Labels are drawn by the game UI so they follow the Flip control.
Usage: python tools/board/generate_board.py public/game/board
Requires: numpy, Pillow."""
import numpy as np, math, sys, os, json
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops
rng=np.random.default_rng(7)
SQ=224; FR=128; N=8; W=SQ*N+2*FR
def noise(h,w,scale,seed):
    r=np.random.default_rng(seed); gh,gw=max(2,int(h/scale))+2,max(2,int(w/scale))+2
    g=Image.fromarray((r.random((gh,gw))*255).astype(np.uint8)).resize((w+int(2*scale),h+int(2*scale)),Image.BICUBIC)
    return np.asarray(g,np.float32)[:h,:w]/255
def fbm(h,w,seed,base=96,oct=5):
    t=np.zeros((h,w),np.float32);a=1;s=0
    for o in range(oct): t+=a*noise(h,w,base/(2**o),seed+o); s+=a; a*=0.5
    return t/s
def marble(h,w,seed,base,vein,dark,freq=3.0,sharp=6.0,angle=0.6,turb=5.0,crack=None):
    t=fbm(h,w,seed,base=110)
    wx=fbm(h,w,seed+3,base=120); wy=fbm(h,w,seed+4,base=120)
    # domain-warped ridged noise -> organic vein network
    def ridged(sd,base,p):
        y,x=np.mgrid[0:h,0:w]
        xi=np.clip((x+ (wx-0.5)*w*0.5).astype(int),0,w-1); yi=np.clip((y+(wy-0.5)*h*0.5).astype(int),0,h-1)
        n=fbm(h,w,sd,base=base,oct=4)[yi,xi]
        r=1-np.abs(2*n-1); return r**p
    v=ridged(seed+10,freq*40,sharp*4)      # main veins
    v2=np.asarray(Image.fromarray((ridged(seed+20,freq*18,sharp*6)*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8)),np.float32)/255
    cloud=fbm(h,w,seed+99,base=150)
    col=np.array(base,np.float32)[None,None,:]*(0.86+0.26*cloud[...,None])
    col=col*(1-0.6*v[...,None])+np.array(vein,np.float32)*0.6*v[...,None]
    col=col*(1-0.75*v2[...,None])+np.array(dark,np.float32)*0.75*v2[...,None]
    y,x=np.mgrid[0:h,0:w].astype(np.float32)
    gloss=np.exp(-(((x-w*0.3)/(w*0.6))**2+((y-h*0.25)/(h*0.5))**2))
    col=col*(0.94+0.12*gloss[...,None])
    return np.clip(col,0,255)
img=np.zeros((W,W,3),np.float32)
for r in range(N):
    for f in range(N):
        light=(r+f)%2==1  # a1 dark: rank index r from top(8) -> bottom; compute below
        rank=8-r; file=f
        light=((rank+file)%2==0)  # a1 (file0,rank1): 1%2=1 -> dark ok
        seed=r*8+f+11
        if light: tile=marble(SQ,SQ,seed,(236,222,194),(205,182,140),(178,156,124),freq=1.2+rng.random()*0.8,angle=rng.random()*3.1,sharp=5)
        else: tile=marble(SQ,SQ,seed,(112,60,36),(160,104,62),(34,16,10),freq=1.0+rng.random()*0.8,angle=rng.random()*3.1,sharp=4,turb=6)
        # subtle bevel: darken edges
        e=np.ones((SQ,SQ),np.float32); k=10
        ramp=np.clip(np.minimum.reduce([np.arange(SQ)[None,:].repeat(SQ,0),np.arange(SQ)[::-1][None,:].repeat(SQ,0),np.arange(SQ)[:,None].repeat(SQ,1),np.arange(SQ)[::-1][:,None].repeat(SQ,1)])/k,0,1)
        tile*= (0.78+0.22*ramp)[...,None]
        img[FR+r*SQ:FR+(r+1)*SQ, FR+f*SQ:FR+(f+1)*SQ]=tile
# frame: walnut-dark wood with gold rims
fw=marble(W,W,500,(70,38,22),(98,58,32),(30,16,8),freq=0.6,sharp=1.5)
mask=np.ones((W,W),bool); mask[FR:W-FR,FR:W-FR]=False
img[mask]=fw[mask]
im=Image.fromarray(img.astype(np.uint8)).convert('RGBA')
d=ImageDraw.Draw(im)
gold=[(255,226,140),(214,166,72),(150,104,36),(96,62,20)]
def rim(x0,y0,x1,y1,wid):
    for i in range(wid):
        t=i/(wid-1); c=gold[0] if t<0.25 else gold[1] if t<0.6 else gold[2] if t<0.85 else gold[3]
        d.rectangle([x0+i,y0+i,x1-i,y1-i],outline=c)
rim(0,0,W-1,W-1,22)                       # outer gold rim
rim(FR-16,FR-16,W-FR+15,W-FR+15,16)       # inner gold rim around squares
def badge(cx,cy,text):
    R=40; pts=[(cx+R*math.cos(math.pi/6+k*math.pi/3),cy+R*math.sin(math.pi/6+k*math.pi/3)) for k in range(6)]
    d.polygon(pts,fill=(40,22,14),outline=gold[1]); d.line(pts+[pts[0]],fill=gold[1],width=4)
mid=(FR-16)/2+11
for i in range(8):
    c=FR+i*SQ+SQ/2
    badge(mid,c,str(8-i)); badge(W-mid,c,str(8-i))
    badge(c,W-mid,'abcdefgh'[i]); badge(c,mid,'abcdefgh'[i])
# corner ornaments
for cx,cy in [(mid,mid),(W-mid,mid),(mid,W-mid),(W-mid,W-mid)]:
    d.ellipse([cx-22,cy-22,cx+22,cy+22],fill=gold[1],outline=gold[3],width=4); d.ellipse([cx-9,cy-9,cx+9,cy+9],fill=gold[0])
out=sys.argv[1]; os.makedirs(out,exist_ok=True)
rgb=im.convert('RGB')
rgb.save(os.path.join(out,'board-2048.webp'),quality=88,method=6)
rgb.resize((1024,1024),Image.LANCZOS).save(os.path.join(out,'board-1024.webp'),quality=88,method=6)
json.dump({'size':W,'square':SQ,'frame':FR,'badgeCentre':mid,'note':'square (file f, rank r) spans x=frame+f*square, y=frame+(7-r)*square in the 2048 texture; a1 is dark'},open(os.path.join(out,'board.json'),'w'),indent=2)
print('board written',W)
