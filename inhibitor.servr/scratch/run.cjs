// Shared Node runner: stubs the browser surface the game needs.
const store = {};
const ctx = () => ({ fillStyle:"", strokeStyle:"", lineWidth:1, globalAlpha:1, canvas:{width:256,height:256},
  createLinearGradient:()=>({addColorStop(){}}), createRadialGradient:()=>({addColorStop(){}}),
  fillRect(){},strokeRect(){},clearRect(){},beginPath(){},closePath(){},arc(){},ellipse(){},fill(){},stroke(){},
  moveTo(){},lineTo(){},quadraticCurveTo(){},bezierCurveTo(){},translate(){},rotate(){},scale(){},save(){},restore(){},
  clip(){},drawImage(){},setTransform(){},putImageData(){},getImageData:()=>({data:new Uint8Array(4)}) });
const el = () => ({ width:1280,height:720,style:{},clientWidth:1280,clientHeight:720,getContext:()=>ctx(),
  addEventListener(){},removeEventListener(){},requestPointerLock(){},
  getBoundingClientRect:()=>({left:0,top:0,width:1280,height:720}) });
globalThis.window = globalThis;
globalThis.innerWidth = 1280; globalThis.innerHeight = 720; globalThis.devicePixelRatio = 1;
globalThis.performance = globalThis.performance || { now: () => Date.now() };
globalThis.localStorage = { getItem:(k)=>(k in store?store[k]:null), setItem:(k,v)=>{store[k]=String(v)}, removeItem:(k)=>{delete store[k]} };
globalThis.document = { createElement:()=>el(), getElementById:()=>null, addEventListener(){}, removeEventListener(){}, pointerLockElement:null, exitPointerLock(){} };
globalThis.navigator = { userAgent: "node" };
globalThis.requestAnimationFrame = () => 0; globalThis.cancelAnimationFrame = () => {};
globalThis.BroadcastChannel = function () { return { postMessage(){}, close(){}, onmessage: null }; };
globalThis.WebSocket = function () { return { readyState: 0, close(){}, send(){} }; };
const target = process.argv[2];
const { run } = require(target);
const result = run();
Promise.resolve(result).then(({ log, fail }) => {
  log.forEach((l) => console.log(l));
  fail.forEach((l) => console.log(l));
  console.log(`\n== ${log.length} ok, ${fail.length} failed ==`);
  process.exit(fail.length ? 1 : 0);
});
