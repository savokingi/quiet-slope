import { makeRiderPose } from './rider-pose.js';

function section(start, end) {
  const dx=end[0]-start[0],dy=end[1]-start[1],length=Math.hypot(dx,dy)||.0001;
  return (along,across=0)=>[start[0]+dx*along-dy/length*across,start[1]+dy*along+dx/length*across];
}

function fill(c,ink,path) {
  c.beginPath();path(c);c.closePath();c.fillStyle=ink;c.fill();
}

function stroke(c,ink,width,path) {
  c.beginPath();path(c);c.strokeStyle=ink;c.lineWidth=width;c.stroke();
}

// Cloth follows the joint chain. Small changes in the outline describe the
// folded knee/elbow and gathered cuffs without adding a second colour.
function garment(c,upper,lower,widths,ink,fold) {
  const [root,volume,bend,calf,hem]=widths;
  fill(c,ink,p=>{
    p.moveTo(...upper(-.08,-root));
    p.bezierCurveTo(...upper(.06,-volume),...upper(.40,-volume),...upper(.67,-bend));
    p.lineTo(...upper(.76,-bend-fold*.45));
    p.quadraticCurveTo(...upper(.94,-bend-fold),...lower(.13,-calf));
    p.quadraticCurveTo(...lower(.29,-calf*.97),...lower(.47,-calf));
    p.lineTo(...lower(.56,-calf-fold*.28));
    p.lineTo(...lower(.62,-calf*.80));
    p.quadraticCurveTo(...lower(.79,-hem*.92),...lower(.88,-hem));
    p.lineTo(...lower(.91,-hem-fold*.32));
    p.lineTo(...lower(1.04,-hem*.94));
    p.quadraticCurveTo(...lower(1.08,0),...lower(1.02,hem));
    p.lineTo(...lower(.88,hem+fold*.22));
    p.lineTo(...lower(.86,hem*.80));
    p.quadraticCurveTo(...lower(.60,calf*.90),...lower(.40,calf*.90));
    p.lineTo(...lower(.32,calf+fold*.30));
    p.quadraticCurveTo(...lower(.17,bend*.74),...upper(.94,bend*.63));
    p.lineTo(...upper(.83,bend*.88));
    p.bezierCurveTo(...upper(.58,volume*.92),...upper(.19,volume*.96),...upper(-.08,root));
    p.quadraticCurveTo(...upper(-.20,0),...upper(-.08,-root));
  });
}

function drawBoard(c,ink,g,boardScale,outfit) {
  c.save();c.scale(boardScale,1);
  stroke(c,ink,g.thickness,p=>{
    p.moveTo(-g.tipCenterX,g.tipCenterY);
    p.quadraticCurveTo(-g.tipControlX,g.baseCenterY,-g.baseHalfLength,g.baseCenterY);
    p.lineTo(g.baseHalfLength,g.baseCenterY);
    p.quadraticCurveTo(g.tipControlX,g.baseCenterY,g.tipCenterX,g.tipCenterY);
  });
  if(outfit==='park')fill(c,ink,p=>{
    for(const side of [-1,1]){p.moveTo(side*.74,-.028);p.quadraticCurveTo(side*.83,-.055,side*g.tipCenterX,-.128);p.lineTo(side*.89,-.096);p.quadraticCurveTo(side*.83,-.017,side*.74,-.028);}
  });
  if(outfit==='alpine')fill(c,ink,p=>{
    p.moveTo(.66,-.017);p.quadraticCurveTo(.82,-.041,.9,-.128);p.lineTo(.882,-.087);p.quadraticCurveTo(.79,-.006,.66,-.017);
  });
  if(outfit==='north')stroke(c,ink,.013,p=>{p.moveTo(-.68,-.046);p.lineTo(.68,-.046);});
  c.restore();
}

function drawBinding(c,ink,x,boardTop,direction,boardScale) {
  c.save();c.translate(x,boardTop);c.scale(direction*boardScale,1);
  // Heel cup, toe ramp and highback belong to the board, even after a fall.
  fill(c,ink,p=>{
    p.moveTo(-.151,.004);p.lineTo(.172,.004);
    p.quadraticCurveTo(.207,-.009,.204,-.038);
    p.lineTo(.185,-.058);p.lineTo(.156,-.048);p.lineTo(-.108,-.048);
    p.quadraticCurveTo(-.146,-.101,-.139,-.172);
    p.lineTo(-.126,-.230);p.quadraticCurveTo(-.130,-.249,-.146,-.248);
    p.quadraticCurveTo(-.163,-.241,-.162,-.218);
    p.lineTo(-.172,-.108);p.quadraticCurveTo(-.174,-.043,-.151,.004);
  });
  stroke(c,ink,.018,p=>{
    p.moveTo(-.112,-.087);p.quadraticCurveTo(-.039,-.203,.069,-.151);
    p.quadraticCurveTo(.093,-.135,.071,-.077);
    p.moveTo(.055,-.039);p.quadraticCurveTo(.111,-.121,.172,-.083);
    p.lineTo(.181,-.039);
  });
  c.restore();
}

function drawBindings(c,ink,pose) {
  drawBinding(c,ink,...pose.bindings.back,-1,pose.boardScale);
  drawBinding(c,ink,...pose.bindings.front,1,pose.boardScale);
}

function drawBoot(c,ink,x,boardTop,direction,bootScale) {
  c.save();c.translate(x,boardTop);c.scale(direction*bootScale,1);
  fill(c,ink,p=>{
    p.moveTo(-.105,-.222);
    p.quadraticCurveTo(-.071,-.245,-.009,-.241);
    p.lineTo(.039,-.233);p.lineTo(.046,-.207);
    p.lineTo(.065,-.203);p.lineTo(.061,-.172);
    p.quadraticCurveTo(.070,-.148,.103,-.137);
    p.lineTo(.133,-.131);p.quadraticCurveTo(.176,-.118,.185,-.074);
    p.quadraticCurveTo(.200,-.034,.177,-.012);
    p.lineTo(.153,.004);p.lineTo(.115,.004);p.lineTo(.106,-.004);
    p.lineTo(-.060,-.004);p.lineTo(-.068,.003);p.lineTo(-.116,-.001);
    p.quadraticCurveTo(-.135,-.072,-.124,-.128);
    p.lineTo(-.116,-.189);p.lineTo(-.121,-.207);
  });
  c.restore();
}

function drawLeg(c,ink,hip,knee,ankle,outfit) {
  const loose=outfit==='park';
  garment(c,section(hip,knee),section(knee,ankle),[.105,loose?.145:.137,.108,loose?.10:.093,.087],ink,loose?.035:.029);
}

function drawMitten(c,ink,wrist,angle) {
  c.save();c.translate(...wrist);c.rotate(angle);
  fill(c,ink,p=>{
    p.moveTo(-.050,-.048);p.lineTo(-.012,-.061);
    p.quadraticCurveTo(.033,-.064,.073,-.050);
    p.bezierCurveTo(.103,-.046,.126,-.032,.130,-.012);
    p.quadraticCurveTo(.138,.016,.116,.030);
    p.quadraticCurveTo(.087,.045,.057,.027);
    p.lineTo(.069,.047);p.quadraticCurveTo(.069,.066,.050,.071);
    p.quadraticCurveTo(.034,.073,.020,.050);
    p.lineTo(-.007,.030);p.lineTo(-.043,.041);
    p.lineTo(-.054,.026);p.lineTo(-.063,.027);p.lineTo(-.065,-.022);
  });
  c.restore();
}

function drawArm(c,ink,shoulder,elbow,wrist,outfit) {
  const upper=section(shoulder,elbow),lower=section(elbow,wrist);
  drawMitten(c,ink,wrist,Math.atan2(wrist[1]-elbow[1],wrist[0]-elbow[0]));
  garment(c,upper,lower,[.073,.098,.074,.066,outfit==='north'?.064:.053],ink,.018);
  fill(c,ink,p=>{
    p.moveTo(...lower(.87,-.054));p.lineTo(...lower(.94,-.069));
    p.lineTo(...lower(1.03,-.061));p.lineTo(...lower(1.04,-.046));
    p.lineTo(...lower(.98,-.039));
  });
}

function drawJacket(c,ink,pose,outfit) {
  const {shoulder,hip,flutter,jacketScale,packScale}=pose;
  c.save();c.translate(...shoulder);
  c.rotate(Math.atan2(shoulder[0]-hip[0],hip[1]-shoulder[1]));
  c.scale(jacketScale,Math.hypot(hip[0]-shoulder[0],hip[1]-shoulder[1])/.59);
  c.save();c.scale(packScale,1);
  // Open equipment loops read against the background without painted highlights.
  stroke(c,ink,.020,p=>{
    p.moveTo(-.224,.088);p.bezierCurveTo(-.249,-.024,-.138,-.037,-.123,.065);
    p.moveTo(-.290,.213);p.quadraticCurveTo(-.337,.225,-.310,.276);
  });
  fill(c,ink,p=>{
    p.moveTo(-.092,.027);
    p.bezierCurveTo(-.146,-.004,-.218,.019,-.251,.086);
    p.lineTo(-.270,.103);p.lineTo(-.266,.126);
    p.bezierCurveTo(-.305,.185,-.311,.278,-.296,.343);
    p.lineTo(-.304,.363);p.lineTo(-.286,.383);
    p.quadraticCurveTo(-.260,.441,-.190,.452);
    p.lineTo(-.155,.446);p.quadraticCurveTo(-.116,.428,-.106,.384);
    p.lineTo(-.020,.155);p.quadraticCurveTo(.003,.072,-.092,.027);
  });
  if(outfit==='alpine'){
    stroke(c,ink,.016,p=>{
      for(let i=0;i<3;i++){const y=.15+i*.067;p.moveTo(-.27,y);p.bezierCurveTo(-.339,y-.04,-.345,y+.064,-.273,y+.045);}
    });
    fill(c,ink,p=>{p.moveTo(-.246,.027);p.quadraticCurveTo(-.263,-.026,-.216,-.032);p.lineTo(-.076,-.024);p.lineTo(-.058,.034);});
  }
  fill(c,ink,p=>{
    p.moveTo(-.181,.095);
    p.quadraticCurveTo(-.226,.055,-.205,.009);
    p.lineTo(-.174,-.007);p.lineTo(-.155,-.043);
    p.quadraticCurveTo(-.107,-.060,-.073,-.107);
    p.quadraticCurveTo(-.052,-.132,-.020,-.120);
    p.lineTo(.039,-.086);p.lineTo(.082,-.089);
    p.lineTo(.123,-.051);p.lineTo(.117,.040);
  });
  fill(c,ink,p=>{
    p.moveTo(-.143,-.036);
    p.bezierCurveTo(-.088,-.073,.056,-.079,.123,-.046);
    p.quadraticCurveTo(.193,-.018,.201,.059);
    p.lineTo(.211,.091);p.lineTo(.197,.114);
    p.bezierCurveTo(.194,.225,.163,.318,.181,.393);
    p.lineTo(.199,.423);p.lineTo(.183,.438);
    p.quadraticCurveTo(.198,.492,.194,.543);
    p.lineTo(.214,.575);p.lineTo(.204,.593);p.lineTo(.218,.622);
    p.quadraticCurveTo(.144,.652,.082,.647);
    p.lineTo(.063,.631);p.lineTo(.042,.652);
    p.lineTo(-.042,.651+flutter);
    p.lineTo(-.062,.639+flutter);p.lineTo(-.079,.654+flutter);
    p.quadraticCurveTo(-.155,.663+flutter,-.198,.634+flutter);
    p.lineTo(-.191,.603);p.lineTo(-.211,.584);
    p.quadraticCurveTo(-.210,.550,-.198,.514);
    p.lineTo(-.208,.492);p.lineTo(-.187,.469);
    p.bezierCurveTo(-.174,.402,-.172,.344,-.185,.287);
    p.lineTo(-.197,.267);p.lineTo(-.185,.248);
    p.quadraticCurveTo(-.186,.163,-.176,.086);
    p.quadraticCurveTo(-.183,.008,-.143,-.036);
  });
  if(outfit==='park')fill(c,ink,p=>{
    p.moveTo(-.195,.57);p.lineTo(-.215,.66+flutter);p.quadraticCurveTo(.005,.697+flutter,.207,.655);p.lineTo(.195,.59);
  });
  if(outfit==='north')fill(c,ink,p=>{
    p.moveTo(-.154,.043);p.lineTo(-.181,-.003);p.lineTo(-.164,-.023);p.lineTo(-.174,-.045);
    p.lineTo(-.143,-.044);p.lineTo(-.133,-.073);p.lineTo(-.106,-.060);p.lineTo(-.082,-.097);
    p.lineTo(-.055,-.079);p.lineTo(-.028,-.111);p.lineTo(-.005,-.086);p.lineTo(.027,-.101);
    p.lineTo(.054,-.070);p.lineTo(.098,-.063);p.lineTo(.126,.026);
  });
  c.restore();c.restore();
}

function drawHelmet(c,ink,head,angle,outfit,flutter=0) {
  c.save();c.translate(...head);c.rotate(angle);
  if(outfit==='north')fill(c,ink,p=>{
    p.moveTo(-.075,.076);p.bezierCurveTo(-.19,.065,-.29,.022,-.382,.068+flutter*2);
    p.lineTo(-.354,.115+flutter*2);p.quadraticCurveTo(-.234,.082,-.102,.164);
    p.lineTo(-.075,.132);p.quadraticCurveTo(-.18,.12,-.292,.159-flutter);
    p.lineTo(-.281,.192-flutter);p.quadraticCurveTo(-.147,.174,-.052,.163);
  });
  // The balaclava, nose and chin give the head a readable profile at 62 px/m.
  fill(c,ink,p=>{
    p.moveTo(-.104,-.021);p.quadraticCurveTo(-.025,-.090,.104,-.052);
    p.lineTo(.160,-.033);p.lineTo(.177,.008);
    p.lineTo(.164,.028);p.lineTo(.178,.049);p.lineTo(.166,.062);
    p.lineTo(.154,.064);p.lineTo(.154,.081);p.lineTo(.143,.087);
    p.quadraticCurveTo(.139,.124,.103,.136);
    p.lineTo(.068,.128);p.lineTo(.043,.166);p.lineTo(.038,.193);
    p.quadraticCurveTo(-.026,.210,-.088,.165);
    p.lineTo(-.080,.113);p.lineTo(-.125,.073);
  });
  if(outfit!=='park')fill(c,ink,p=>{
    p.moveTo(-.168,.025);p.lineTo(-.183,.006);p.lineTo(-.178,-.030);
    p.bezierCurveTo(-.188,-.104,-.145,-.169,-.080,-.188);
    p.bezierCurveTo(-.004,-.219,.082,-.193,.130,-.156);
    p.quadraticCurveTo(.161,-.134,.164,-.103);
    p.lineTo(.212,-.083);p.quadraticCurveTo(.224,-.073,.211,-.062);
    p.lineTo(.159,-.068);p.lineTo(.133,-.058);
    p.lineTo(.063,-.060);p.quadraticCurveTo(.040,-.035,.032,-.004);
    p.lineTo(.019,.019);p.lineTo(.010,.065);
    p.quadraticCurveTo(-.025,.092,-.066,.069);
    p.lineTo(-.085,.053);p.lineTo(-.139,.049);p.lineTo(-.143,.035);
  });
  else{
    fill(c,ink,p=>{
      p.moveTo(-.168,.015);p.lineTo(-.175,-.068);
      p.bezierCurveTo(-.184,-.125,-.131,-.170,-.077,-.166);
      p.quadraticCurveTo(.024,-.204,.107,-.130);
      p.lineTo(.146,-.068);p.lineTo(.133,-.025);p.lineTo(-.063,.069);p.lineTo(-.14,.049);
    });
    stroke(c,ink,.033,p=>{p.moveTo(-.164,-.036);p.quadraticCurveTo(-.019,-.09,.142,-.057);});
    fill(c,ink,p=>{
      p.moveTo(-.093,-.157);p.bezierCurveTo(-.134,-.178,-.12,-.234,-.077,-.234);
      p.bezierCurveTo(-.036,-.233,-.026,-.184,-.055,-.160);
    });
  }
  fill(c,ink,p=>{
    p.moveTo(-.021,-.052);
    p.quadraticCurveTo(.054,-.091,.149,-.073);
    p.lineTo(.187,-.059);p.quadraticCurveTo(.209,-.044,.201,-.016);
    p.lineTo(.187,.006);p.lineTo(.158,.002);p.lineTo(.141,-.006);
    p.quadraticCurveTo(.091,.030,.026,.022);
    p.lineTo(-.002,.008);
  });
  if(outfit==='alpine'){
    fill(c,ink,p=>{p.moveTo(.081,-.133);p.lineTo(.107,-.225);p.lineTo(.181,-.215);p.lineTo(.202,-.155);p.lineTo(.16,-.120);});
    stroke(c,ink,.016,p=>{p.moveTo(-.164,.013);p.quadraticCurveTo(-.216,-.01,-.194,.046);});
  }
  if(outfit==='north')fill(c,ink,p=>{
    p.moveTo(-.107,.14);p.lineTo(-.154,.124);p.lineTo(-.141,.095);p.lineTo(-.181,.079);
    p.lineTo(-.167,.054);p.lineTo(-.198,.03);p.lineTo(-.181,.006);p.lineTo(-.200,-.021);
    p.lineTo(-.178,-.047);p.lineTo(-.188,-.074);p.lineTo(-.16,-.105);p.lineTo(-.132,-.111);
    p.quadraticCurveTo(-.176,-.016,-.107,.14);
  });
  c.restore();
}

function drawBody(c,ink,pose,boot,outfit) {
  const {head,headAngle,backAnkle,frontAnkle,backHip,frontHip,backKnee,frontKnee,
    backShoulder,frontShoulder,backWrist,frontWrist,backElbow,frontElbow}=pose;
  boot('back',backAnkle,-1);drawLeg(c,ink,backHip,backKnee,backAnkle,outfit);
  boot('front',frontAnkle,1);drawLeg(c,ink,frontHip,frontKnee,frontAnkle,outfit);
  drawArm(c,ink,backShoulder,backElbow,backWrist,outfit);
  drawJacket(c,ink,pose,outfit);
  drawArm(c,ink,frontShoulder,frontElbow,frontWrist,outfit);
  drawHelmet(c,ink,head,headAngle,outfit,pose.flutter);
}

export function drawSnowboarder(c,options) {
  const {ink='#21191f',pose=makeRiderPose(options),outfit='classic'}=options;
  const {boardGeometry,boardTop,boardScale,bootScale}=pose;
  c.save();c.lineCap='round';c.lineJoin='round';
  drawBoard(c,ink,boardGeometry,boardScale,outfit);
  drawBindings(c,ink,pose);
  drawBody(c,ink,pose,(_side,ankle,direction)=>drawBoot(c,ink,ankle[0],boardTop,direction,bootScale),outfit);
  c.restore();
}

export function drawCrashSnowboarder(c,{motion,ink='#21191f',outfit='classic'}) {
  const {board,boardGeometry,boardScale,riderPose:pose}=motion;
  c.save();c.lineCap='round';c.lineJoin='round';
  c.save();c.translate(board.x,board.y);c.rotate(board.angle);
  drawBoard(c,ink,boardGeometry,boardScale,outfit);drawBindings(c,ink,pose);c.restore();
  drawBody(c,ink,pose,(side,ankle,direction)=>{
    c.save();c.translate(...ankle);c.rotate(pose[`${side}BootAngle`]);
    drawBoot(c,ink,0,pose[`${side}BootDepth`],direction,pose.bootScale);c.restore();
  },outfit);
  c.restore();
}
