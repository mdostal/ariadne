const hex2rgb=h=>{h=h.replace('#','');return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16))};
const lin=c=>{c/=255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4};
const L=h=>{const [r,g,b]=hex2rgb(h).map(lin);return 0.2126*r+0.7152*g+0.0722*b};
export const cr=(a,b)=>{const x=L(a),y=L(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
export const oklch=h=>{const [r,g,b]=hex2rgb(h).map(lin);
 const l=Math.cbrt(0.4122214708*r+0.5363325363*g+0.0514459929*b),m=Math.cbrt(0.2119034982*r+0.6806995451*g+0.1073969566*b),s=Math.cbrt(0.0883024619*r+0.2817188376*g+0.6299787005*b);
 const L_=0.2104542553*l+0.7936177850*m-0.0040720468*s,A=1.9779984951*l-2.4285922050*m+0.4505937099*s,B=0.0259040371*l+0.7827717662*m-0.8086757660*s;
 return [L_,Math.hypot(A,B),(Math.atan2(B,A)*180/Math.PI+360)%360].map(v=>+v.toFixed(3))};
export const cmyk=h=>{const [r,g,b]=hex2rgb(h).map(v=>v/255);const k=1-Math.max(r,g,b);if(k===1)return 'cmyk(0, 0, 0, 100)';const f=v=>Math.round((1-v-k)/(1-k)*100);return `cmyk(${f(r)}, ${f(g)}, ${f(b)}, ${Math.round(k*100)})`};
export const rgb=h=>`rgb(${hex2rgb(h).join(', ')})`;
if (process.argv[2]==='probe'){
 for (const c of process.argv.slice(3)) console.log(c, oklch(c), 'paper', cr(c,'#eaecec').toFixed(2),'raised',cr(c,'#f4f5f5').toFixed(2),'white',cr(c,'#ffffff').toFixed(2),'dpaper',cr(c,'#14171a').toFixed(2),'draised',cr(c,'#1b1f22').toFixed(2));
}
