import {cr,oklch} from './contrast.mjs';
const T={light:{paper:'#eaecec',raised:'#f4f5f5',ink:'#1e2225',inkSoft:'#454c51',steelText:'#5a636c',fieldBorder:'#6b7580',madder:'#932c66',onMadder:'#ffffff',madderSoft:'#f5e2ec',verdText:'#3c665f',verdSoft:'#dbe6e3',brassText:'#7d5622',brass:'#a8783a',onBrassText:'#ffffff'},
 dark:{paper:'#14171a',raised:'#1b1f22',ink:'#e7e9ea',inkSoft:'#b6bcc0',steelText:'#98a1a8',fieldBorder:'#838d95',madder:'#e48dbf',onMadder:'#14171a',madderSoft:'#2d1c27',verdText:'#6fa89d',verdSoft:'#202b29',brassText:'#c99a5c',brass:'#c99a5c',onBrassText:'#14171a'}};
const P=[['text','ink','paper'],['text','ink','raised'],['text','inkSoft','paper'],['text','inkSoft','raised'],['text','steelText','paper'],['text','steelText','raised'],['text','steelText','verdSoft'],
['text','madder','paper'],['text','madder','raised'],['text','madder','madderSoft'],['text','onMadder','madder'],['text','ink','madderSoft'],
['text','verdText','raised'],['text','verdText','verdSoft'],['text','ink','verdSoft'],['text','brassText','paper'],['text','brassText','raised'],['text','onBrassText','brassText'],
['ui','madder','paper'],['ui','madder','raised'],['ui','brass','paper'],['ui','brass','raised'],['ui','brass','verdSoft'],['ui','fieldBorder','raised'],['ui','fieldBorder','paper']];
const rows=[];for(const [k,f,b] of P){const l=cr(T.light[f],T.light[b]),d=cr(T.dark[f],T.dark[b]);const min=k==='text'?4.5:3;rows.push({kind:k,fg:f,bg:b,light:+l.toFixed(2),dark:+d.toFixed(2),pass:l>=min&&d>=min});}
console.table(rows);
const dE=(a,b)=>{const ok=h=>{const [L,C,H]=oklch(h);return [L,C*Math.cos(H*Math.PI/180),C*Math.sin(H*Math.PI/180)]};const x=ok(a),y=ok(b);return (Math.hypot(x[0]-y[0],x[1]-y[1],x[2]-y[2])*100).toFixed(1)};
console.log('dE madder vs crit-text light',dE('#932c66','#9a342c'),'dark',dE('#e48dbf','#d97b72'));
console.log('dE madder vs score-3 light',dE('#932c66','#ae520a'),'vs relative-q3',dE('#932c66','#2f70bf'));
for(const h of ['#932c66','#e48dbf','#f5e2ec','#2d1c27']) console.log(h,oklch(h));
