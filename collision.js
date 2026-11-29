const collisionClamp=value=>Math.max(0,Math.min(1,value));

// Closest points of two finite segments, including circles represented by zero-length segments.
export function capsuleSeparation(a,b,radius,c,d,otherRadius){
  const ux=b[0]-a[0],uy=b[1]-a[1],vx=d[0]-c[0],vy=d[1]-c[1];
  const wx=a[0]-c[0],wy=a[1]-c[1];
  const aa=ux*ux+uy*uy,bb=ux*vx+uy*vy,cc=vx*vx+vy*vy,dd=ux*wx+uy*wy,ee=vx*wx+vy*wy;
  let s=0,t=0;
  if(aa<1e-12){if(cc>1e-12)t=collisionClamp(ee/cc);}
  else if(cc<1e-12)s=collisionClamp(-dd/aa);
  else{
    const determinant=aa*cc-bb*bb;
    if(determinant>1e-12)s=collisionClamp((bb*ee-cc*dd)/determinant);
    t=(bb*s+ee)/cc;
    if(t<0){t=0;s=collisionClamp(-dd/aa);}
    else if(t>1){t=1;s=collisionClamp((bb-dd)/aa);}
  }
  const dx=a[0]+s*ux-c[0]-t*vx,dy=a[1]+s*uy-c[1]-t*vy,length=Math.hypot(dx,dy);
  return {clearance:length-radius-otherRadius,nx:length>1e-10?dx/length:-1,ny:length>1e-10?dy/length:0};
}
