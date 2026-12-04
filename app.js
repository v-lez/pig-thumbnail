"use strict";
const $ = id => document.getElementById(id);
const mime = {jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp"};
const ext = file => file.name.split(".").pop().toLowerCase();
const stem = name => name.replace(/\.[^.]+$/, "");
const queue = [];
let busy = false, showing = false, position = 0, revision = 0, resultUrl = "";
const outputExt = (file,format) => format || ext(file);
function settings() {
  return {original:$("original").checked,w:$("width").valueAsNumber,h:$("height").valueAsNumber,
    r:$("radius").valueAsNumber,format:$("format").value};
}
function issue(s) {
  if (!s.original && ![s.w,s.h].every(n=>Number.isInteger(n)&&n>=1&&n<=16383)) return "宽高须为 1 到 16383 之间的整数。";
  if (!Number.isFinite(s.r)||s.r<0) return "圆角 R 请输入非负像素值。";
  if (s.r>0 && (s.format==="jpg" || (!s.format && queue.some(f=>mime[ext(f)]==="image/jpeg"))))
    return "JPG 无法保留透明圆角。请选择 PNG、WebP，或设 R=0。";
  return "";
}
function refresh() {
  const s=settings(), warning=issue(s);
  for(const id of ["original","radius","format","saveMode","choose","folder"]) $(id).disabled=busy;
  $("width").disabled=$("height").disabled=busy||s.original;
  $("convert").disabled=busy||!queue.length||!!warning;
  $("clear").disabled=$("preview").disabled=busy||!queue.length;
  $("warning").hidden=!warning; $("warning").textContent=warning;
  $("count").textContent="待转换 "+queue.length+" 张";
  $("viewer").hidden=!showing; $("drop").hidden=showing;
  $("preview").textContent=showing?"收起预览":"圆角预览";
  $("prev").disabled=position<=0; $("next").disabled=position>=queue.length-1;
  $("hint").textContent=$("saveMode").value==="directory"?"开始转换时选择保存位置。":"单张直接下载，多张打包为 ZIP。";
  const ticket=++revision;
  if(showing) {
    $("previewCanvas").hidden=true;
    $("caption").textContent=warning||"正在生成预览…";
    if(!warning) setTimeout(()=>{if(ticket===revision) previewFrame(ticket,s);},120);
  }
}
function add(files) {
  if(busy)return;
  const supported=Array.from(files).filter(f=>Object.hasOwn(mime,ext(f)));
  queue.push(...supported);
  $("result").textContent=supported.length?"":"没有找到 JPG、JPEG、PNG 或 WebP 图片。";
  refresh();
}
async function draw(file,s,preview) {
  const url=URL.createObjectURL(file);
  try {
    const image=new Image();
    image.src=url;
    await image.decode();
    const W=s.original?image.naturalWidth:s.w, H=s.original?image.naturalHeight:s.h;
    if(!W||!H)throw Error("无法读取图片尺寸");
    const type=mime[outputExt(file,s.format)];
    const factor=preview?Math.min(1,1100/Math.max(W,H)):1;
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(W*factor)); canvas.height=Math.max(1,Math.round(H*factor));
    const ctx=canvas.getContext("2d");
    if(!ctx)throw Error("图片太大，无法创建画布");
    ctx.scale(canvas.width/W,canvas.height/H);
    if(type==="image/jpeg"){ctx.fillStyle="#fff";ctx.fillRect(0,0,W,H);}
    const scale=Math.min(W/image.naturalWidth,H/image.naturalHeight);
    const w=Math.max(1,Math.round(image.naturalWidth*scale)), h=Math.max(1,Math.round(image.naturalHeight*scale));
    const x=Math.floor((W-w)/2), y=Math.floor((H-h)/2), r=Math.min(s.r,w/2,h/2);
    if(r>0){ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.clip();}
    ctx.imageSmoothingQuality="high";ctx.drawImage(image,x,y,w,h);
    return {canvas,W,H,type};
  } finally { URL.revokeObjectURL(url); }
}
async function previewFrame(ticket,s) {
  const file=queue[position];
  try {
    const {canvas,W,H}=await draw(file,s,true);
    if(ticket!==revision)return;
    const view=$("previewCanvas");
    view.width=canvas.width;view.height=canvas.height;
    view.getContext("2d").drawImage(canvas,0,0);
    view.hidden=false;
    $("caption").textContent=file.name+" · "+W+" × "+H+" · R "+s.r;
  }catch(err){if(ticket===revision)$("caption").textContent="预览失败："+err.message;}
}
function encode(canvas,type) {
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
    if(blob&&blob.type===type)resolve(blob);
    else reject(Error("当前浏览器无法导出此格式或尺寸"));
  },type,1));
}
function unique(name,used) {
  const suffix=name.slice(stem(name).length);
  let candidate=name, n=2;
  while(used.has(candidate.toLowerCase())) candidate=stem(name)+" ("+(n++)+")"+suffix;
  used.add(candidate.toLowerCase());return candidate;
}
const crcTable=Uint32Array.from({length:256},(_,v)=>{
  for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);return v>>>0;
});
// ZIP STORE keeps already-compressed image data intact. Names are encoded as UTF-8.
async function zip(entries) {
  if(entries.length>65535)throw Error("单个 ZIP 最多包含 65535 张图片，请分批转换");
  const parts=[],directory=[];let offset=0,dirSize=0;
  for(const {name,blob} of entries) {
    const bytes=new Uint8Array(await blob.arrayBuffer()), label=new TextEncoder().encode(name);
    if(offset+30+label.length+bytes.length>=0xffffffff)throw Error("ZIP 超过 4 GB，请分批或选择输出文件夹");
    let crc=0xffffffff;for(const b of bytes)crc=crcTable[(crc^b)&255]^(crc>>>8);crc=(~crc)>>>0;
    const hdr=new Uint8Array(30), h=new DataView(hdr.buffer);
    h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x800,true);
    h.setUint16(12,33,true);h.setUint32(14,crc,true);h.setUint32(18,blob.size,true);
    h.setUint32(22,blob.size,true);h.setUint16(26,label.length,true);
    const central=new Uint8Array(46),c=new DataView(central.buffer);
    c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);central.set(hdr.subarray(4,28),6);
    c.setUint32(42,offset,true);
    parts.push(hdr,label,blob);directory.push(central,label);
    offset+=hdr.length+label.length+blob.size;dirSize+=central.length+label.length;
  }
  if(offset+dirSize+22>=0xffffffff)throw Error("ZIP 超过 4 GB，请分批转换");
  const end=new Uint8Array(22),e=new DataView(end.buffer);
  e.setUint32(0,0x06054b50,true);e.setUint16(8,entries.length,true);e.setUint16(10,entries.length,true);
  e.setUint32(12,dirSize,true);e.setUint32(16,offset,true);
  return new Blob([...parts,...directory,end],{type:"application/zip"});
}
function download(blob,name) {
  if(resultUrl)URL.revokeObjectURL(resultUrl);
  const a=$("download"); resultUrl=URL.createObjectURL(blob);
  a.href=resultUrl;a.download=name;a.hidden=false;a.click();
}
async function convert() {
  const s=settings();if(busy||!queue.length||issue(s))return;
  busy=true;showing=false;refresh();
  const entries=[],done=[],errors=[],used=new Set();
  try {
    let dir;
    if($("saveMode").value==="directory") {
      dir=await window.showDirectoryPicker({mode:"readwrite"});
      for await(const name of dir.keys())used.add(name.toLowerCase());
    }
    $("download").hidden=true;
    for(const [i,file] of queue.entries()){
      $("result").textContent="正在转换 "+(i+1)+" / "+queue.length+" 张…";
      try {
        const {canvas,type}=await draw(file,s,false);
        const blob=await encode(canvas,type);
        const name=unique(s.format?stem(file.name)+"."+s.format:file.name,used);
        if(dir){
          const handle=await dir.getFileHandle(name,{create:true});
          const stream=await handle.createWritable();
          try {await stream.write(blob);await stream.close();}catch(e){await stream.abort().catch(()=>{});throw e;}
        }else entries.push({name,blob});
        done.push(file);
      }catch(e){errors.push(file.name+" · "+e.message);}
    }
    if(entries.length===1)download(entries[0].blob,entries[0].name);
    if(entries.length>1)download(await zip(entries),"小猪缩图-"+(s.original?"原尺寸":s.w+"x"+s.h)+".zip");
    const completed=new Set(done);
    const remaining=queue.filter(f=>!completed.has(f));queue.length=0;queue.push(...remaining);
    $("result").textContent=["已"+(dir?"保存":"生成")+" "+done.length+" 张图片。",...errors].join("\n");
  }catch(e){$("result").textContent=e.name==="AbortError"?"已取消，可以重新选择保存位置。":"转换失败："+e.message;}
  finally{position=0;busy=false;refresh();}
}
$("choose").onclick=()=>$("input").click();$("folder").onclick=()=>$("directory").click();
for(const id of ["input","directory"])$(id).onchange=e=>{
  const files=Array.from(e.target.files);
  add(id==="directory"?files.filter(f=>f.webkitRelativePath.split("/").length<=2):files);
  e.target.value="";
};
function entryFile(entry){return new Promise((ok,fail)=>entry.file(ok,fail));}
async function dropped(entry){
  if(entry.isFile)return [await entryFile(entry)];
  const reader=entry.createReader(), files=[];
  while(true){
    const chunk=await new Promise((ok,fail)=>reader.readEntries(ok,fail));if(!chunk.length)break;
    for(const child of chunk)if(child.isFile)files.push(await entryFile(child));
  }
  return files;
}
const area=$("drop");
area.ondragover=e=>{e.preventDefault();area.classList.add("over");};
area.ondragleave=()=>area.classList.remove("over");
area.ondrop=async e=>{
  e.preventDefault();area.classList.remove("over");
  const fallback=Array.from(e.dataTransfer.files);
  const entries=Array.from(e.dataTransfer.items||[]).map(i=>i.webkitGetAsEntry?.()).filter(Boolean);
  try{add(entries.length?(await Promise.all(entries.map(dropped))).flat():fallback);}
  catch(err){$("result").textContent="读取失败："+err.message;}
};
window.addEventListener("dragover",e=>e.preventDefault());
window.addEventListener("drop",e=>e.preventDefault());
$("clear").onclick=()=>{queue.length=0;position=0;showing=false;$("result").textContent="";refresh();};
$("preview").onclick=()=>{showing=!showing;refresh();};
$("prev").onclick=()=>{position--;refresh();};$("next").onclick=()=>{position++;refresh();};
for(const id of ["width","height","radius","original","format","saveMode"])$(id).oninput=refresh;
$("saveField").hidden=typeof window.showDirectoryPicker!=="function";
$("convert").onclick=convert;
refresh();
