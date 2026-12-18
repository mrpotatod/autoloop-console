// Native Windows ICO with a rounded blue tile and a continuous infinity stroke.
import { writeFileSync } from 'node:fs';
const n=64,bytes=n*n*4;
const img=Buffer.alloc(22+40+bytes+n*n/8);
const word=(i,v)=>img.writeUInt16LE(v,i), dword=(i,v)=>img.writeUInt32LE(v,i);
word(2,1);word(4,1);img[6]=img[7]=n;word(10,1);word(12,32);
dword(14,img.length-22);dword(18,22);dword(22,40);dword(26,n);dword(30,n*2);
word(34,1);word(36,32);dword(42,bytes);
const mask=new Uint8Array(256*256);
for(let j=0;j<1024;j++){
  const t=j/512*Math.PI,X=128+93*Math.cos(t),Y=128+44*Math.sin(2*t);
  for(let y=Math.floor(Y-12);y<=Y+12;y++) for(let x=Math.floor(X-12);x<=X+12;x++)
    if((x-X)**2+(y-Y)**2<130)mask[y*256+x]=1;
}
for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  let a=0,w=0;
  for(let i=0;i<16;i++){
    const u=x*4+i%4,v=y*4+Math.floor(i/4);
    if(Math.hypot(Math.max(0,Math.abs(u-127.5)-54),Math.max(0,Math.abs(v-127.5)-54))<=70)a++;
    w+=mask[v*256+u];
  }
  const p=62+4*((n-y-1)*n+x);
  for(const [i,c] of [238,89,56].entries())img[p+i]=Math.round(c+(255-c)*w/16);
  img[p+3]=Math.round(255*a/16);
}
writeFileSync(process.argv[2],img);
