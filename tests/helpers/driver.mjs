export const driverWrap=angle=>Math.atan2(Math.sin(angle),Math.cos(angle));

export function projectedLandingAngle(physics){
  const p=physics.p;
  for(let time=.05;time<=3;time+=.05){
    const ground=physics.terrain(p.x+p.vx*time);
    if(p.y+p.vy*time+6.5*time*time>=ground.y-.05)return ground.angle;
  }
  return physics.terrain(p.x+p.vx*.4).angle;
}

// Test-only driver: decisions go through the same public inputs as player controls.
export function challengeControl(physics){
  const p=physics.p,next=physics.obstaclesBetween(p.x-2,p.x+32).find(item=>item.right>p.x-1.25);
  if(!p.grounded){
    const desired=Math.max(-4,Math.min(4,driverWrap(projectedLandingAngle(physics)-p.angle)*5));
    const error=desired-p.angularVelocity;
    return {lean:error>.16?1:error<-.16?-1:0,jump:Boolean(next?.action==='duck'&&next.left-p.x<p.vx*1.6)};
  }
  let jump=false;
  if(next){
    const distance=next.x-p.x,speed=Math.max(5,p.vx);
    jump=next.action==='duck'?next.left-p.x<speed*1.3:distance<speed*1.4+2&&distance>speed*.48;
  }
  const correction=p.balancePivot?-driverWrap(p.angle-physics.terrain(p.x).angle)*5-p.angularVelocity*2:0;
  const lean=correction>.2?1:correction<-.2?-1:0;
  return {lean,jump};
}

export function spinControl(physics,state){
  const p=physics.p,progress=(p.angle-state.origin)*state.direction;
  if(progress>=state.turns*Math.PI*2+.025)state.completed=true;
  let target=state.origin+state.direction*(state.turns*Math.PI*2+.08);
  if(state.completed)target=p.angle+driverWrap(projectedLandingAngle(physics)-p.angle);
  const error=target-p.angle;
  const desired=Math.sign(error)*Math.min(8.5,Math.sqrt(2*38*Math.abs(error)));
  const delta=desired-p.angularVelocity;
  return {lean:delta>.12?1:delta<-.12?-1:0,jump:true};
}
