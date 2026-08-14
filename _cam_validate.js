/* 运镜导出滤镜逐帧校验：复刻 broadcast-export.js 的 videoClipFilter 运镜路径，
 * 评估真实 ffmpeg 表达式字符串，检查：
 *   1) 全程覆盖：裁剪窗口始终落在放大图内 (0<=x<=Wsrc-cw)，无空洞；
 *   2) 真实运镜：pan 的 x/y 或 zoom 的窗口尺寸随时间变化（非静止）。
 * 支持非对称 出现/退出 时长（effectInDur / effectOutDur）。
 */
var W = 1080, H = 1920, sb = 1, bx = 0, by = 0;
var PAN_SCALE = 1.12, ZOOM_MAX = 1.15;

function _zoomPair(eff){ if(eff==="zoom-in")return[1,ZOOM_MAX]; if(eff==="zoom-out")return[ZOOM_MAX,1]; return null; }
function _panPair(eff,axis){ if(!eff||eff==="none")return null;
  if(axis==="y"){ if(eff==="pan-up")return[0,1]; if(eff==="pan-down")return[1,0]; }
  else { if(eff==="pan-left")return[0,1]; if(eff==="pan-right")return[1,0]; } return null; }
function camEWW(clip,D){ var din=Math.max(0.05,Math.min(clip.effectInDur||0.5,D/2));
  var dout=Math.max(0.05,Math.min(clip.effectOutDur||0.5,D/2)); if(din+dout>D)dout=Math.max(0.05,D-din); return [din,dout]; }

// 构建导出字符串（与 videoClipFilter 完全一致）
function build(clip){
  var D = clip.end - clip.start;
  var eww = camEWW(clip,D), EWW_in=eww[0], EWW_out=eww[1], DM_out=D-EWW_out;
  var ein=clip.effectIn, eout=clip.effectOut;
  var hasZoom=(ein==="zoom-in"||ein==="zoom-out"||eout==="zoom-in"||eout==="zoom-out");
  var hasPan=/pan-/.test(ein||"")||/pan-/.test(eout||"");
  var panBase=hasPan?PAN_SCALE:1, zoomTop=hasZoom?ZOOM_MAX:1;
  var staticNeed=1+2*Math.max(Math.abs(bx),Math.abs(by));
  var SCALE_MAX=Math.max(sb*panBase*zoomTop,staticNeed,1);
  var Wsrc=Math.round(W*SCALE_MAX), Hsrc=Math.round(H*SCALE_MAX);
  var enterP="t/"+EWW_in, exitP="("+D+"-t)/"+EWW_out;
  var inZ=_zoomPair(ein), outZRaw=_zoomPair(eout);
  var steadyZ=inZ?inZ[1]:(outZRaw?outZRaw[0]:1);
  var outZEff=outZRaw?[steadyZ,steadyZ===1?ZOOM_MAX:1]:[steadyZ,steadyZ];
  function zv(p){ return p?(p[0]+"+("+p[1]+"-"+p[0]+")*("+enterP+")"):"1"; }
  function zvOut(p){ return p?(p[0]+"+("+p[1]+"-"+p[0]+")*(1-("+exitP+"))"):"1"; }
  var midZ=inZ?inZ[1]:(outZRaw?outZRaw[0]:1);
  var enterZ=inZ?zv(inZ):(""+midZ);
  var zCam="if(lt(t,"+EWW_in+"),"+enterZ+",if(lt(t,"+DM_out+"),"+midZ+","+zvOut(outZEff)+"))";
  var zFactor=sb*panBase;
  var Zexpr=zFactor+"*("+zCam+")";
  var inXP=_panPair(ein,"x"), inYP=_panPair(ein,"y");
  var outXRaw=_panPair(eout,"x"), outYRaw=_panPair(eout,"y");
  var steadyX=inXP?inXP[1]:(outXRaw?outXRaw[0]:0.5);
  var steadyY=inYP?inYP[1]:(outYRaw?outYRaw[0]:0.5);
  var outXEff=outXRaw?[steadyX,1-steadyX]:[steadyX,steadyX];
  var outYEff=outYRaw?[steadyY,1-steadyY]:[steadyY,steadyY];
  function fracExpr(inP,outP,def){ var a=inP?inP[0]:def,b=inP?inP[1]:def,oa=outP?outP[0]:def,ob=outP?outP[1]:def;
    if(inP&&outP)return "if(lt(t,"+EWW_in+"),"+a+"+("+b+"-"+a+")*("+enterP+"),if(lt(t,"+DM_out+"),"+b+","+oa+"+("+ob+"-"+oa+")*(1-("+exitP+"))))";
    if(inP)return "if(lt(t,"+EWW_in+"),"+a+"+("+b+"-"+a+")*("+enterP+"),"+b+")";
    if(outP)return "if(lt(t,"+DM_out+"),"+oa+","+oa+"+("+ob+"-"+oa+")*(1-("+exitP+")))";
    return ""+def; }
  var pxExpr=fracExpr(inXP,outXEff,0.5), pyExpr=fracExpr(inYP,outYEff,0.5);
  var cwExpr="2*floor(("+Wsrc+"/("+Zexpr+"))/2)";
  var chExpr="2*floor(("+Hsrc+"/("+Zexpr+"))/2)";
  var xCrop="max(0,min("+Wsrc+"-"+cwExpr+",("+Wsrc+"/("+Zexpr+"))*(("+Zexpr+"-1)*("+pxExpr+")-("+bx+"))))";
  var yCrop="max(0,min("+Hsrc+"-"+chExpr+",("+Hsrc+"/("+Zexpr+"))*(("+Zexpr+"-1)*("+pyExpr+")-("+by+"))))";
  return {D:D,Wsrc:Wsrc,Hsrc:Hsrc,Zexpr:Zexpr,cwExpr:cwExpr,chExpr:chExpr,xCrop:xCrop,yCrop:yCrop,hasPan:hasPan,hasZoom:hasZoom};
}
// ffmpeg 表达式 -> 可安全 eval 的 JS
function toJS(s){ return s.replace(/if\(/g,"IFF(").replace(/lt\(/g,"LT(").replace(/floor\(/g,"Math.floor(").replace(/min\(/g,"Math.min(").replace(/max\(/g,"Math.max("); }
globalThis.IFF=function(c,a,b){ return c?a:b; };
globalThis.LT=function(a,b){ return a<b; };
function ev(s,t){ return new Function("t", "return ("+toJS(s)+");")(t); }

function test(name,clip){
  var b=build(clip);
  var bad=0, minMargin=1e9, xs=[], ys=[], cws=[];
  for(var t=0;t<=b.D+1e-9;t+=0.05){
    t=Math.round(t*1000)/1000;
    var cw=ev(b.cwExpr,t), ch=ev(b.chExpr,t), x=ev(b.xCrop,t), y=ev(b.yCrop,t);
    if(!(x>=-0.5 && x<=b.Wsrc-cw+0.5 && y>=-0.5 && y<=b.Hsrc-ch+0.5)) bad++;
    var m=Math.min(x, b.Wsrc-cw-x, y, b.Hsrc-ch-y);
    if(m<minMargin)minMargin=m;
    xs.push(x); ys.push(y); cws.push(cw);
  }
  function span(a){ var mn=1e9,mx=-1e9; a.forEach(function(v){ if(v<mn)mn=v; if(v>mx)mx=v; }); return mx-mn; }
  var motion = (b.hasPan? Math.max(span(xs),span(ys)) : 0) + (b.hasZoom? span(cws) : 0);
  var motionOK = (!b.hasPan && !b.hasZoom) ? true : (motion>1.0);
  console.log((bad===0?"PASS":"FAIL")+" ["+name+"] bad="+bad+" minMargin="+minMargin.toFixed(2)+" motion="+motion.toFixed(1)+" "+(motionOK?"(运镜可见)":"(⚠静止!)"));
  return bad===0 && motionOK;
}

var allOK=true;
function sc(ein,eout,inD,outD,D){ return {start:0,end:D,effectIn:ein,effectOut:eout,effectInDur:inD,effectOutDur:outD}; }
allOK &= test("pan-up in (inDur=1.0)",            sc("pan-up","none",1.0,0.5,10));
allOK &= test("pan-down out (outDur=2.0)",        sc("none","pan-down",0.5,2.0,10));
allOK &= test("zoom-in in (inDur=0.8)",           sc("zoom-in","none",0.8,0.5,10));
allOK &= test("zoom-out out (outDur=1.5)",        sc("none","zoom-out",0.5,1.5,10));
allOK &= test("pan-up in + pan-down out 非对称",   sc("pan-up","pan-down",1.0,2.0,13));
allOK &= test("zoom-in in + zoom-out out 非对称",  sc("zoom-in","zoom-out",0.8,1.6,13));
allOK &= test("pan-left in + pan-right out 非对称",sc("pan-left","pan-right",1.2,1.0,12));
allOK &= test("pan-up in + zoom-out out 组合",     sc("pan-up","zoom-out",1.0,1.5,12));
allOK &= test("短片段 0.6s 双运镜(临界)",          sc("pan-up","pan-down",0.5,0.5,0.6));
allOK &= test("长 inDur=3.0 不越界",              sc("pan-up","none",3.0,0.5,10));
allOK &= test("pan-left in 默认0.5",              sc("pan-left","none",0.5,0.5,8));
console.log("\n==== " + (allOK ? "ALL PASS ✅" : "SOME FAIL ❌") + " ====");
