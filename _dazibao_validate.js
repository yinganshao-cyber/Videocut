// 校验大字报布局算法（与 broadcast.js / broadcast-export.js 内实现一致）
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
function hashStr(s){var h=2166136261;for(var i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;}
function splitText(t,n){if(n<=1)return[t];var chars=Array.from(t);var total=chars.length;if(total<=n)return chars.map(function(c){return c;});var out=[];for(var s=0;s<n;s++){var start=Math.round(s*total/n);var end=Math.round((s+1)*total/n);out.push(chars.slice(start,end).join(""));}return out;}
function highlightSet(t,key){var s=new Set();if(!key)return s;var i=t.indexOf(key);if(i>=0){for(var k=0;k<key.length;k++)s.add(i+k);}return s;}
function dazibaoLayout(text,n,strength,W,H,seed){
  var rng=mulberry32(seed>>>0);var parts=splitText(text,n);var fs=Math.round(H*0.059);
  var xmin=W*0.12,xmax=W*0.88,ymin=H*0.16,ymax=H*0.84;var placed=[];
  for(var i=0;i<parts.length;i++){
    var p=parts[i],pw=Math.max(2,Array.from(p).length)*fs*0.62,ph=fs*1.3,pick=null;
    for(var it=0;it<400;it++){
      var x=xmin+rng()*(xmax-xmin),y=ymin+rng()*(ymax-ymin);
      var rot=(rng()*2-1)*12*strength,scale=0.9+rng()*0.25;
      var w=pw*scale+30,h=ph*scale+24,ok=true;
      for(var j=0;j<placed.length;j++){var q=placed[j];if(Math.abs(x-q.x)<(w+q.w)/2+12&&Math.abs(y-q.y)<(h+q.h)/2+12){ok=false;break;}}
      pick={x:x,y:y,rot:rot,scale:scale,w:w,h:h,text:p};if(ok)break;
    }
    placed.push(pick);
  }
  var overlap=false;
  for(var i2=0;i2<placed.length;i2++)for(var j2=i2+1;j2<placed.length;j2++){var a=placed[i2],b=placed[j2];if(Math.abs(a.x-b.x)<(a.w+b.w)/2+12&&Math.abs(a.y-b.y)<(a.h+b.h)/2+12)overlap=true;}
  if(overlap){var top=H*0.2,bot=H*0.8,step=(bot-top)/Math.max(1,placed.length-1);placed.forEach(function(p,i){p.x=W/2;p.y=top+step*i;p.rot=(i%2?1:-1)*4*strength;});}
  var gi=0;placed.forEach(function(p){p.startIdx=gi;gi+=Math.max(1,Array.from(p.text).length);});
  return {fs:fs,segs:placed};
}
var pass=0,fail=0;
function ok(name,cond,extra){ if(cond){pass++;} else {fail++;console.log("FAIL:",name,extra||"");} }

// 1) 分段数正确
[1,2,3,5].forEach(function(n){
  var lay=dazibaoLayout("香港身份能给你带来什么？",n,0.6,1080,1920,12345);
  ok("n="+n+" 段数", lay.segs.length===n, lay.segs.length);
});
// 2) 坐标在画面内、无 NaN
var lay=dazibaoLayout("香港身份能给你带来什么？",4,0.9,1080,1920,777);
var allIn=lay.segs.every(function(s){return isFinite(s.x)&&isFinite(s.y)&&isFinite(s.rot)&&s.x>=0&&s.x<=1080&&s.y>=0&&s.y<=1920;});
ok("坐标在框内/无NaN", allIn);
// 3) 重点词跨段仍可命中（全局索引对齐）
var hl=highlightSet("香港身份能给你带来什么？","香港身份");
ok("重点索引数=4", hl.size===4, hl.size);
// 4) 同 seed 确定性（预览/导出一致）
var a=dazibaoLayout("abcdefghij",3,0.5,1080,1920,999);
var b=dazibaoLayout("abcdefghij",3,0.5,1080,1920,999);
ok("同seed确定性", JSON.stringify(a.segs)===JSON.stringify(b.segs));
// 5) 不同 seed 通常不同布局
var c=dazibaoLayout("abcdefghij",3,0.5,1080,1920,1000);
ok("不同seed布局不同", JSON.stringify(a.segs)!==JSON.stringify(c.segs));
// 6) 极端：1 段
var one=dazibaoLayout("短",1,0.6,1080,1920,5);
ok("1段 ok", one.segs.length===1 && one.segs[0].text==="短");
// 7) 高段数（5）不越界
var five=dazibaoLayout("一二三四五六七八九十",5,0.3,1080,1920,42);
ok("5段不越界", five.segs.length===5 && five.segs.every(function(s){return s.x>=0&&s.x<=1080&&s.y>=0&&s.y<=1920;}));

console.log("\nPASS="+pass+"  FAIL="+fail);
process.exit(fail?1:0);
