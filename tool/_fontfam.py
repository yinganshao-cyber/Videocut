import struct, os
FONTS_DIR = r"D:/Videocut/tool/fonts"
files = ["Anton-Regular.ttf","BebasNeue-Regular.ttf","ArchivoBlack-Regular.ttf","Bungee-Regular.ttf",
 "ZCOOLKuaiLe-Regular.ttf","ZCOOLXiaoWei-Regular.ttf","ZCOOLQingKeHuangYou-Regular.ttf",
 "NotoSansSC.ttf","NotoSerifSC.ttf"]
def read_family(path):
    with open(path,'rb') as f: data=f.read()
    numTables=struct.unpack('>H',data[4:6])[0]
    nameOff=None
    for i in range(numTables):
        base=12+i*16
        tag=data[base:base+4].decode('ascii',errors='ignore')
        off=struct.unpack('>I',data[base+8:base+12])[0]
        if tag=='name': nameOff=off;break
    if nameOff is None: return '?'
    count=struct.unpack('>H',data[nameOff+2:nameOff+4])[0]
    strBase=nameOff+struct.unpack('>H',data[nameOff+4:nameOff+6])[0]
    fam1=fam16=''
    for i in range(count):
        r=nameOff+6+i*12
        pid,eid,nid,length,soff=struct.unpack('>HHHHH',data[r:r+10])
        if nid in (1,16):
            raw=data[strBase+soff:strBase+soff+length]
            s=''
            if pid==3 or pid==0:
                try: s=raw.decode('utf-16-be').replace('\x00','').strip()
                except: s=''
            elif pid==1:
                try: s=raw.decode('mac_roman','ignore').replace('\x00','').strip()
                except: s=''
            if s:
                if nid==16 and not fam16: fam16=s
                if nid==1 and not fam1: fam1=s
    return fam16 or fam1 or '?'
for f in files:
    print(f, "=>", read_family(os.path.join(FONTS_DIR,f)))
