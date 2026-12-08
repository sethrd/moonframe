// Native full-sensor still-photo dimensions; published sensor sizes are rounded.
// Sources: manufacturer manuals/specification pages, listed with each profile.
const models = [
 ['Canon EOS Rebel T7','APS-C',22.3,14.9,6000,4000,'EOS 2000D 1500D Kiss X90 T7','https://www.usa.canon.com/support/p/eos-rebel-t7'],
 ['Canon EOS R5','Full frame',36,24,8192,5464,'','https://cam.start.canon/en/C003/manual/html/UG-09_Reference_0100.html'],
 ['Canon EOS R6 Mark II','Full frame',36,24,6000,4000,'R6 II R6 M2 R6 MK2','https://cam.start.canon/en/C012/manual/html/UG-10_Reference_0100.html'],
 ['Canon EOS R7','APS-C',22.3,14.8,6960,4640,'','https://cam.start.canon/en/C005/manual/html/UG-10_Reference_0100.html'],
 ['Canon EOS R50','APS-C',22.3,14.9,6000,4000,'','https://cam.start.canon/en/C011/manual/html/UG-11_Reference_0090.html'],
 ['Sony α7 III','Full frame',35.6,23.8,6000,4000,'A7 III A7iii ILCE-7M3','https://www.sony.com/electronics/support/e-mount-body-ilce-7-series/ilce-7m3/specifications'],
 ['Sony α7 IV','Full frame',35.9,23.9,7008,4672,'A7 IV A7iv ILCE-7M4','https://www.sony.com/electronics/support/e-mount-body-ilce-7-series/ilce-7m4/specifications'],
 ['Sony α6400','APS-C',23.5,15.6,6000,4000,'A6400 ILCE-6400','https://www.sony.com/electronics/support/e-mount-body-ilce-6000-series/ilce-6400/specifications'],
 ['Sony α6700','APS-C',23.3,15.5,6192,4128,'A6700 ILCE-6700','https://www.sony.com/electronics/support/e-mount-body/ilce-6700/specifications'],
 ['Nikon Z 8','Full frame',35.9,23.9,8256,5504,'Z8','https://onlinemanual.nikonimglib.com/z8/en/specifications_384.html'],
 ['Nikon Z 50','APS-C',23.5,15.7,5568,3712,'Z50','https://onlinemanual.nikonimglib.com/z50/en/90_technical_notes_08.html'],
 ['Nikon Z50II','APS-C',23.5,15.7,5568,3712,'Z50 II Z50 Mark II','https://onlinemanual.nikonimglib.com/z50II/en/15-08.html'],
 ['Nikon Z fc','APS-C',23.5,15.7,5568,3712,'Zfc','https://onlinemanual.nikonimglib.com/zfc/en/15-08.html'],
 ['Fujifilm X-T5','APS-C',23.5,15.7,7728,5152,'Fuji XT5','https://www.fujifilm-x.com/en-us/products/cameras/x-t5/specifications/'],
 ['Fujifilm GFX100S II','Medium format',43.8,32.9,11648,8736,'Fuji GFX100S2 GFX100S Mark II','https://www.fujifilm-x.com/global/products/cameras/gfx100s-ii/specifications/'],
 ['OM System OM-1','Micro Four Thirds',17.4,13,5184,3888,'Olympus OM1 MFT M43','https://jp.omsystem.com/product/dslr/om-omd/om/om1/spec.html'],
 ['Panasonic Lumix G9 II','Micro Four Thirds',17.3,13,5776,4336,'DC-G9M2 G9II G9 Mark II MFT M43','https://help.na.panasonic.com/answers/specifications-sheet-for-lumix-g-series-dc-g9m2/'],
];
const normalize = s => s.toLowerCase().replace(/α/g,'a').replace(/[^a-z0-9]+/g,'');
export const CAMERAS = Object.freeze(models.map(([name,format,width,height,pixelsX,pixelsY,aliases,source]) => Object.freeze({name,format,width,height,pixelsX,pixelsY,aliases,source})));
export const DEFAULT_CAMERA = CAMERAS[0];
export function matchCameras(query) {
 const q=normalize(query); if(q.length<2)return [];
 const tokens=query.toLowerCase().replace(/α/g,'a').split(/\s+/).map(normalize).filter(Boolean);
 return CAMERAS.filter(c=>{const hay=normalize(c.name+' '+c.format+' '+c.aliases);return hay.includes(q)||tokens.every(t=>hay.includes(t));})
 .sort((a,b)=>Number(normalize(b.name)===q)-Number(normalize(a.name)===q)||Number(normalize(b.name).includes(q))-Number(normalize(a.name).includes(q))).slice(0,10);
}
export function validCamera(c) {
 return !!c && typeof c.name==='string' && c.name.trim().length>0 && typeof c.format==='string' && [c.width,c.height].every(x=>Number.isFinite(x)&&x>=.1&&x<=200) && ((c.pixelsX===null&&c.pixelsY===null)||[c.pixelsX,c.pixelsY].every(x=>Number.isInteger(x)&&x>=1&&x<=100000));
}
export function orientedSensor(camera, portrait=false) {
 return portrait ? {...camera,width:camera.height,height:camera.width,pixelsX:camera.pixelsY,pixelsY:camera.pixelsX} : camera;
}
export function cropFactor(camera) { return Math.hypot(36,24)/Math.hypot(camera.width,camera.height); }
