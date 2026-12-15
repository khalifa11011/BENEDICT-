/* BENEDICT LIVE — native WebGL cinematic gift renderer */
(function () {
  "use strict";

  if (window.BenedictGiftRenderer) return;

  const MAX_VISIBLE = 1; // one full-width cinematic gift at a time; others queue
  const QUEUE_LIMIT = 8;
  const DURATION = 4400;
  const queue = [];
  const active = new Set();
  const profiles = Object.create(null);

  /*
   * Every Premium and Luxury gift has its own scene profile:
   * title | geometry | main color | accent color | motion signature
   */
  const definitions = `
crown|ROYAL CROWN|crown|#e8bd55|#fff0ae|crown
teddy_bear|TEDDY BEAR|bear|#bd936b|#f5d9a7|sway
rocket|IGNITION|rocket|#e8e5ef|#ff754e|launch
diamond|DIAMOND RADIANCE|diamond|#8ce8ff|#f5ffff|crystal
sports_car|VELOCITY|car|#e84c48|#ffd36b|drive
headphones|GOLDEN SOUND|headphones|#d8b46a|#fff0bd|pulse
gaming_console|NEXT LEVEL|console|#9b9ba9|#7ce7ff|glitch
supercar|SUPERCAR ELITE|supercar|#e9bd58|#fff0bd|drive
diving|DEEP DIVE|diver|#48c9ef|#b8f5ff|dive
shark|APEX PREDATOR|shark|#8bb8cb|#e5faff|hunt
royal_eagle|ROYAL EAGLE|eagle|#e8c36f|#fff0bd|soar
magic_wand|ARCANE SPARK|wand|#b795ff|#fff0d0|spell
pearl_necklace|PEARL ELEGANCE|necklace|#e8e2d7|#fff8e8|sway
golden_microphone|GOLDEN VOICE|microphone|#e8bd55|#fff0b0|pulse
helicopter|SKY COMMAND|helicopter|#c9b58a|#fff0bd|hover
royal_horse|ROYAL STALLION|horse|#bd936b|#f6d99a|gallop
diamond_ring|ETERNAL PROMISE|ring|#9beaff|#fff9df|reveal
crystal_heart|CRYSTAL HEART|heart|#ff718d|#ffe0e9|heartbeat
phoenix|PHOENIX RISING|phoenix|#ff7946|#ffd16d|rise
superbike|SUPERBIKE|bike|#e8bd55|#ff654f|drive
luxury_watch|TIMELESS|watch|#e6c477|#fff0bd|tick
red_carpet|RED CARPET|carpet|#d74750|#f6d78b|unroll
royal_bouquet|ROYAL BLOOM|bouquet|#e8a5bd|#fff0c8|bloom
golden_guitar|GOLDEN STRINGS|guitar|#e8bd55|#fff0ae|strum
sports_stadium|GRAND ARENA|stadium|#75c9e9|#f7d77c|spotlight
dragon_egg|DRAGON AWAKENS|egg|#a77bdf|#ffb75d|crack
crystal_swan|CRYSTAL SWAN|swan|#9deaff|#fffaff|glide
royal_carriage|ROYAL ARRIVAL|carriage|#d9b45e|#fff0b0|royal
golden_lion|KING OF LEGENDS|lion|#e5ad45|#fff0a9|roar
galaxy|GALACTIC SPIRAL|galaxy|#a68aff|#70e6ff|orbit
royal_castle|ROYAL CASTLE|castle|#d9b45e|#fff0ae|rise
yacht|OCEAN SOVEREIGN|yacht|#8ed9e9|#fff0bd|sail
private_jet|PRIVATE FLIGHT|jet|#c7d5e8|#fff0bd|soar
universe|INFINITE UNIVERSE|universe|#a68aff|#8ceaff|cosmic
golden_palace|GOLDEN PALACE|palace|#e8bd55|#fff1b5|rise
royal_crown|IMPERIAL CROWN|imperial|#f0c65d|#fff8d5|crown
ocean_whale|OCEAN TITAN|whale|#4ac9e5|#c4f6ff|breach
deep_sea|ABYSSAL WORLD|abyss|#347fd2|#8beaff|dive
benedict_universe|BENEDICT UNIVERSE|benedict|#e8bd55|#fff3c5|signature
golden_dragon|GOLDEN DRAGON|dragon|#e5a943|#fff0a6|coil
moonlight_palace|MOONLIGHT PALACE|moonpalace|#a8b8ef|#fff4dc|moon
world_tour|WORLD TOUR|globe|#6fc9a0|#ffe18b|spin
royal_throne|THE ROYAL THRONE|throne|#d8ad5c|#fff0b0|reveal
benedict_founder|FOUNDER'S LEGACY|founder|#e8bd55|#fff4d0|signature
super_mansion|GRAND ESTATE|mansion|#d8bd8c|#fff0c0|rise
space_journey|SPACE JOURNEY|spaceship|#9c9aff|#8ceaff|launch
infinity_crown|INFINITY CROWN|infinity|#b8a0ff|#fff0c0|infinity
celestial_horse|CELESTIAL HORSE|celhorse|#b8c9ff|#fff3ce|gallop
royal_empire|ROYAL EMPIRE|empire|#d9ad55|#fff0b0|empire
diamond_universe|DIAMOND UNIVERSE|diamondcosmos|#91eaff|#fffaff|cosmic
golden_tiger|GOLDEN TIGER|tiger|#e8a947|#fff0a5|pounce
crystal_palace|CRYSTAL PALACE|crystalpalace|#9beaff|#fffaff|shatter
royal_airliner|ROYAL AIRLINER|airliner|#c6d8ec|#fff0bd|flight
super_yacht|SUPERYACHT|superyacht|#8bd9e9|#fff0bd|sail
cosmic_love|COSMIC LOVE|love|#f18bb8|#d6aaff|embrace
legendary_phoenix|LEGENDARY PHOENIX|legendphoenix|#ff884c|#ffe5a0|rebirth
`.trim();

  definitions.split(/\n/).forEach(function (line) {
    const p = line.split("|");
    if (p.length !== 6) {
      throw new Error("Invalid gift scene definition: " + line);
    }

    profiles[p[0]] = {
      title: p[1],
      shape: p[2],
      color: p[3],
      accent: p[4],
      motion: p[5]
    };
  });

  if (Object.keys(profiles).length !== 56) {
    throw new Error("Expected 56 dedicated gift scenes; found " + Object.keys(profiles).length);
  }

  /*
   * Geometry is generated locally. No external library, CDN, or network
   * request is required. Each scene combines its own profile with its
   * corresponding silhouette and motion signature.
   */

  function geometry(shape) {
    const out = [];
    const TAU = Math.PI * 2;

    function tri(a,b,c) {
      out.push(...a,...b,...c);
    }
    function quad(a,b,c,d) {
      tri(a,b,c); tri(a,c,d);
    }
    function ellipsoid(cx,cy,cz,sx,sy,sz,lat=12,lon=18) {
      const pt=(v,u)=>[
        cx+sx*Math.sin(v)*Math.cos(u),
        cy+sy*Math.cos(v),
        cz+sz*Math.sin(v)*Math.sin(u)
      ];
      for(let y=0;y<lat;y++) for(let x=0;x<lon;x++) {
        const a=Math.PI*y/lat,b=Math.PI*(y+1)/lat;
        const c=TAU*x/lon,d=TAU*(x+1)/lon;
        quad(pt(a,c),pt(b,c),pt(b,d),pt(a,d));
      }
    }
    function beam(a,b,r1,r2=r1,sides=10) {
      const A=a, B=b;
      const dx=B[0]-A[0],dy=B[1]-A[1],dz=B[2]-A[2];
      const len=Math.hypot(dx,dy,dz)||1;
      const ux=dx/len,uy=dy/len,uz=dz/len;
      let ref=Math.abs(uy)<.9?[0,1,0]:[1,0,0];
      let vx=uy*ref[2]-uz*ref[1];
      let vy=uz*ref[0]-ux*ref[2];
      let vz=ux*ref[1]-uy*ref[0];
      const vl=Math.hypot(vx,vy,vz)||1;
      vx/=vl;vy/=vl;vz/=vl;
      const wx=uy*vz-uz*vy,wy=uz*vx-ux*vz,wz=ux*vy-uy*vx;
      for(let i=0;i<sides;i++) {
        const t=TAU*i/sides,n=TAU*(i+1)/sides;
        const p=(c,r,base)=>[
          base[0]+(vx*Math.cos(c)+wx*Math.sin(c))*r,
          base[1]+(vy*Math.cos(c)+wy*Math.sin(c))*r,
          base[2]+(vz*Math.cos(c)+wz*Math.sin(c))*r
        ];
        const p1=p(t,r1,A),p2=p(n,r1,A);
        const p3=p(n,r2,B),p4=p(t,r2,B);
        quad(p1,p2,p3,p4);
        tri(A,p2,p1);
        tri(B,p4,p3);
      }
    }
    function ring(cx,cy,cz,R,r,axis="y",segments=28,tube=8) {
      const point=(u,v)=>{
        const q=R+r*Math.cos(v),h=r*Math.sin(v);
        if(axis==="x") return [cx+h,cy+q*Math.cos(u),cz+q*Math.sin(u)];
        if(axis==="z") return [cx+q*Math.cos(u),cy+q*Math.sin(u),cz+h];
        return [cx+q*Math.cos(u),cy+h,cz+q*Math.sin(u)];
      };
      for(let i=0;i<segments;i++) for(let j=0;j<tube;j++) {
        const a=TAU*i/segments,b=TAU*(i+1)/segments;
        const c=TAU*j/tube,d=TAU*(j+1)/tube;
        quad(point(a,c),point(b,c),point(b,d),point(a,d));
      }
    }
    function box(cx,cy,cz,sx,sy,sz) {
      const x=sx/2,y=sy/2,z=sz/2;
      const v=[
        [-x,-y,z],[x,-y,z],[x,y,z],[-x,y,z],
        [x,-y,-z],[-x,-y,-z],[-x,y,-z],[x,y,-z],
        [-x,y,z],[x,y,z],[x,y,-z],[-x,y,-z],
        [-x,-y,-z],[x,-y,-z],[x,-y,z],[-x,-y,z],
        [x,-y,z],[x,-y,-z],[x,y,-z],[x,y,z],
        [-x,-y,-z],[-x,-y,z],[-x,y,z],[-x,y,-z]
      ].map(q=>[q[0]+cx,q[1]+cy,q[2]+cz]);
      for(let i=0;i<6;i++) {
        const k=i*4;
        quad(v[k],v[k+1],v[k+2],v[k+3]);
      }
    }
    function cone(a,b,r,sides=16) {
      beam(a,b,r,.012,sides);
    }
    function star(cx,cy,cz,r,depth=.12) {
      const pts=[];
      for(let i=0;i<10;i++) {
        const a=-Math.PI/2+i*Math.PI/5;
        const q=i%2?r*.43:r;
        pts.push([cx+Math.cos(a)*q,cy+Math.sin(a)*q]);
      }
      for(let i=0;i<10;i++) {
        const a=pts[i],b=pts[(i+1)%10];
        tri([cx,cy,cz+depth],[a[0],a[1],cz+depth],[b[0],b[1],cz+depth]);
        tri([cx,cy,cz-depth],[b[0],b[1],cz-depth],[a[0],a[1],cz-depth]);
        quad([a[0],a[1],cz-depth],[b[0],b[1],cz-depth],
             [b[0],b[1],cz+depth],[a[0],a[1],cz+depth]);
      }
    }
    function crown() {
      ring(0,-.28,0,.65,.13);
      for(let i=0;i<5;i++) {
        const x=-.55+i*.275;
        beam([x,-.2,0],[x*1.12,.72+(i%2)*.13,0],.085,.018);
        ellipsoid(x,-.22,0,.09,.09,.09,8,10);
      }
    }
    function wings(y=.1,span=.8) {
      for(const side of [-1,1]) {
        beam([0,y,0],[side*span,.35,.02],.16,.025);
        beam([side*.18,y+.03,0],[side*span*.85,-.05,.03],.11,.018);
      }
    }
    function palace() {
      box(0,-.38,0,1.35,.32,.9);
      box(0,.03,0,1.05,.55,.72);
      for(let i=-1;i<=1;i++) {
        box(i*.43,.55,0,.18,.48,.2);
        cone([i*.43,.78,0],[i*.43,1.08,0],.13);
      }
      box(0,.12,.47,.22,.42,.08);
      for(const x of [-.62,.62]) {
        box(x,.28,0,.18,.78,.2);
        cone([x,.65,0],[x,.98,0],.12);
      }
    }
    function vehicle(length=1.25) {
      ellipsoid(0,-.12,0,length*.48,.24,.38);
      ellipsoid(length*.12,.12,0,length*.25,.2,.29);
      for(const x of [-.55,.55]) for(const z of [-.34,.34])
        ring(x,-.34,z,.14,.055,"z",16,7);
    }
    function aircraft() {
      ellipsoid(0,0,0,.9,.16,.17);
      wings(-.02,.95);
      beam([-.68,0,0],[-.95,.36,0],.12,.025);
      beam([-.7,0,0],[-.95,-.2,0],.09,.02);
      ellipsoid(.76,0,0,.18,.14,.16);
    }
    function ship() {
      const hull=[
        [-.9,-.2,-.3],[.9,-.2,-.3],[.7,-.58,-.22],
        [-.68,-.58,-.22],[-.9,-.2,.3],[.9,-.2,.3],
        [.7,-.58,.22],[-.68,-.58,.22]
      ];
      quad(hull[0],hull[1],hull[5],hull[4]);
      quad(hull[4],hull[5],hull[6],hull[7]);
      quad(hull[0],hull[4],hull[7],hull[3]);
      quad(hull[1],hull[2],hull[6],hull[5]);
      box(0,-.02,0,.7,.28,.48);
      beam([0,.1,0],[0,.85,0],.035,.025);
      beam([0,.65,0],[.55,.22,0],.025,.015);
      beam([0,.65,0],[-.5,.25,0],.025,.015);
    }
    function dragon() {
      ellipsoid(-.12,0,0,.52,.34,.32);
      ellipsoid(.48,.24,0,.25,.22,.22);
      cone([.58,.27,0],[.94,.18,0],.13);
      wings(.12,.8);
      beam([-.48,-.05,0],[-.92,.35,0],.12,.025);
      for(const z of [-.2,.2]) beam([-.18,-.25,z],[-.35,-.7,z],.09,.04);
    }
    function phoenix() {
      ellipsoid(0,-.12,0,.25,.48,.22);
      ellipsoid(0,.4,0,.2,.2,.2);
      cone([.14,.42,0],[.45,.32,0],.09);
      wings(.12,1);
      for(let i=-1;i<=1;i++)
        beam([-.08,-.38,i*.08],[i*.35,-.95,i*.12],.09,.012);
    }
    function horse() {
      ellipsoid(-.05,-.05,0,.56,.3,.25);
      beam([.28,.08,0],[.48,.62,0],.16,.12);
      ellipsoid(.56,.62,0,.23,.19,.18);
      for(const x of [-.42,.32]) for(const z of [-.16,.16])
        beam([x,-.18,z],[x-.04,-.82,z],.085,.055);
      beam([-.55,.05,0],[-.86,.42,0],.07,.015);
    }
    function fish(kind="fish") {
      ellipsoid(-.08,0,0,.68,.37,.32);
      const tail=kind==="shark"?.48:.34;
      beam([-.65,0,0],[-1,-tail,0],.2,.015);
      beam([-.65,0,0],[-1,tail,0],.2,.015);
      for(const z of [-.25,.25])
        cone([.05,-.05,z],[.42,-.42,z],.13);
      if(kind==="shark") {
        cone([-.05,.3,0],[.08,.72,0],.22);
        ellipsoid(.45,-.05,0,.2,.12,.12);
      } else if(kind==="whale") {
        cone([.48,.2,0],[.7,.5,0],.13);
        for(const z of [-.18,.18])
          beam([.3,-.1,z],[.65,-.36,z],.1,.02);
      }
    }
    function helicopter() {
      ellipsoid(0,0,0,.48,.28,.3);
      ellipsoid(.38,.08,0,.22,.2,.22);
      beam([-.4,0,0],[-.95,.08,0],.09,.035);
      ring(0,.35,0,.78,.035,"y",32,6);
      beam([0,.27,0],[0,.65,0],.045,.045);
      for(const z of [-.2,.2])
        beam([-.32,-.27,z],[.32,-.27,z],.035,.035);
      beam([-.9,.08,0],[-.9,.32,0],.035,.035);
    }
    function diver() {
      ellipsoid(0,.05,0,.2,.42,.18);
      ellipsoid(0,.55,0,.2,.2,.2);
      box(0,.08,-.22,.28,.4,.12);
      beam([-.12,-.2,0],[-.38,-.68,.12],.09,.06);
      beam([.12,-.2,0],[.38,-.68,.12],.09,.06);
      beam([-.12,.12,0],[-.5,-.05,.1],.075,.05);
      beam([.12,.12,0],[.5,-.05,.1],.075,.05);
    }
    function guitar() {
      ellipsoid(0,-.32,0,.42,.5,.14);
      ellipsoid(0,.25,0,.24,.28,.12);
      box(0,.72,0,.12,.72,.1);
      box(0,1.08,0,.28,.12,.12);
      for(let i=-2;i<=2;i++)
        beam([i*.035,-.65,.15],[i*.035,.95,.15],.009,.009,5);
    }
    function bouquet() {
      for(let i=0;i<5;i++) {
        const x=(i-2)*.18;
        beam([0,-.8,0],[x,.35+(i%2)*.12,0],.035,.025);
        ellipsoid(x,.42+(i%2)*.12,0,.19,.19,.1,9,12);
      }
      cone([0,-.3,0],[0,-.95,0],.38);
    }
    function swan() {
      ellipsoid(-.12,-.25,0,.55,.28,.28);
      beam([.28,-.12,0],[.36,.58,0],.13,.09);
      ellipsoid(.38,.58,0,.16,.14,.14);
      cone([.49,.59,0],[.75,.54,0],.07);
      for(const z of [-.12,.12])
        beam([-.3,-.4,z],[-.22,-.78,z],.04,.025);
    }
    function teddy() {
      ellipsoid(0,-.12,0,.48,.53,.35);
      ellipsoid(0,.52,0,.34,.34,.3);
      for(const x of [-.27,.27]) ellipsoid(x,.82,0,.14,.15,.13);
      ellipsoid(-.13,.5,.27,.08,.08,.04);
      ellipsoid(.13,.5,.27,.08,.08,.04);
      ellipsoid(0,.34,.29,.13,.1,.06);
      for(const x of [-.42,.42]) ellipsoid(x,-.12,0,.16,.3,.16);
      for(const x of [-.25,.25]) ellipsoid(x,-.62,0,.18,.2,.18);
    }
    function globe() {
      ellipsoid(0,0,0,.72,.72,.72,20,28);
      ring(0,0,0,.8,.025,"x");
      ring(0,0,0,.8,.025,"z");
      ring(0,0,0,.8,.025,"y");
    }
    function palaceCrown() {
      palace();
      ring(0,.98,0,.38,.08);
    }

    switch(shape) {
      case "crown": crown(); break;
      case "teddy": teddy(); break;
      case "bear": teddy(); ellipsoid(0,-.1,.22,.28,.32,.18); break;
      case "rocket":
        ellipsoid(0,0,0,.28,.78,.28);
        cone([0,.55,0],[0,1.08,0],.28);
        for(const x of [-1,1]) beam([x*.2,-.3,0],[x*.55,-.8,0],.12,.025);
        break;
      case "diamond":
        cone([0,.95,0],[.65,0,.55],.7);
        cone([0,.95,0],[-.65,0,.55],.7);
        cone([0,.95,0],[0,0,-.78],.7);
        break;
      case "sports_car": vehicle(1.25); break;
      case "headphones":
        ring(0,.05,0,.67,.13,"z",32,9);
        for(const x of [-.62,.62]) box(x,-.35,0,.22,.48,.32);
        break;
      case "gaming_console": case "console":
        box(0,0,0,1.15,.32,.65);
        box(0,.2,0,.55,.08,.38);
        for(const x of [-.38,.38]) ring(x,.22,0,.1,.035);
        break;
      case "supercar": vehicle(1.45); for(const x of [-.25,.25]) box(x,.12,0,.16,.12,.35); break;
      case "diver": case "diving": diver(); break;
      case "shark": fish("shark"); break;
      case "royal_eagle":
        ellipsoid(0,-.08,0,.23,.42,.2); wings(.1,1);
        cone([.12,.38,0],[.48,.28,0],.11);
        for(const z of [-.1,.1]) beam([-.08,-.38,z],[-.28,-.72,z],.07,.015);
        break;
      case "magic_wand": case "wand":
        beam([-.15,-.85,0],[.15,.85,0],.07,.055);
        star(.2,.8,0,.35); star(-.5,.35,0,.15); break;
      case "pearl_necklace":
        for(let i=0;i<18;i++) {
          const a=TAU*i/18;
          ellipsoid(.65*Math.cos(a),.1,.65*Math.sin(a),.11,.11,.11,8,10);
        }
        break;
      case "golden_microphone": case "microphone":
        beam([0,-.65,0],[0,.35,0],.13,.09);
        ellipsoid(0,.48,0,.2,.3,.2);
        ring(0,.48,0,.2,.035);
        break;
      case "helicopter": helicopter(); break;
      case "royal_horse": case "horse": case "celhorse":
        horse();
        if(shape==="celhorse") { star(0,.95,0,.22); wings(.12,.5); }
        break;
      case "diamond_ring": ring(0,-.05,0,.55,.09); ellipsoid(0,.58,0,.28,.3,.22); break;
      case "crystal_heart":
        star(0,0,0,.9,.2);
        ellipsoid(0,-.1,0,.32,.32,.25); break;
      case "phoenix": case "legendphoenix": phoenix(); if(shape==="legendphoenix") wings(.2,1.15); break;
      case "superbike":
        for(const x of [-.55,.55]) ring(x,-.35,0,.3,.075,"z");
        beam([-.55,-.35,0],[.2,-.1,0],.07,.07);
        beam([.2,-.1,0],[.55,-.35,0],.07,.07);
        ellipsoid(0,-.02,0,.42,.18,.2);
        beam([.2,.05,0],[.42,.45,0],.045,.035);
        break;
      case "luxury_watch":
        ring(0,0,0,.43,.15,"z");
        box(0,.68,0,.3,.5,.15); box(0,-.68,0,.3,.5,.15);
        beam([0,0,.17],[.0,.24,.17],.025,.025);
        beam([0,0,.17],[.22,-.12,.17],.02,.02); break;
      case "red_carpet":
        box(0,-.35,0,1.25,.08,.8);
        for(const x of [-.48,.48]) {
          beam([x,-.3,0],[x,.75,0],.045,.045);
          ellipsoid(x,.82,0,.12,.12,.12);
        }
        star(0,.4,0,.3); break;
      case "royal_bouquet": case "bouquet": bouquet(); break;
      case "golden_guitar": case "guitar": guitar(); break;
      case "sports_stadium":
        ring(0,-.15,0,.72,.22,"y",28,8);
        box(0,-.1,0,.9,.22,.9);
        for(let i=0;i<8;i++) {
          const a=TAU*i/8;
          box(.62*Math.cos(a),.05,.62*Math.sin(a),.15,.38,.15);
        }
        break;
      case "dragon_egg":
        ellipsoid(0,0,0,.56,.82,.48,18,22);
        for(let i=0;i<8;i++) {
          const a=TAU*i/8;
          ellipsoid(.48*Math.cos(a),.05,.4*Math.sin(a),.1,.18,.1,8,10);
        }
        break;
      case "crystal_swan": swan(); break;
      case "royal_carriage":
        box(0,.12,0,.85,.55,.55);
        for(const x of [-.48,.48]) ring(x,-.45,0,.28,.07,"z");
        box(0,.5,0,.45,.18,.4);
        cone([0,.58,0],[0,1,0],.18);
        break;
      case "golden_lion":
        ellipsoid(0,-.05,0,.48,.48,.4);
        ellipsoid(0,.48,0,.32,.3,.3);
        for(let i=0;i<12;i++) {
          const a=TAU*i/12;
          cone([.3*Math.cos(a),.48+.3*Math.sin(a),0],
               [.58*Math.cos(a),.48+.58*Math.sin(a),0],.13);
        }
        ellipsoid(0,.38,.28,.18,.13,.1);
        break;
      case "galaxy":
        ellipsoid(0,0,0,.45,.45,.45);
        for(let i=0;i<3;i++) ring(0,0,0,.68+i*.12,.035,i===0?"x":i===1?"y":"z");
        for(let i=0;i<8;i++) {
          const a=TAU*i/8;
          star(.78*Math.cos(a),.45*Math.sin(a),.15,.1);
        }
        break;
      case "royal_castle": palace(); break;
      case "yacht": case "superyacht": ship(); if(shape==="superyacht") box(0,.3,0,.4,.3,.3); break;
      case "private_jet": case "royal_airliner":
        aircraft();
        if(shape==="royal_airliner") {
          wings(-.05,1.12);
          for(const x of [-.35,.35]) ellipsoid(x,-.13,.2,.12,.13,.12);
        }
        break;
      case "universe": case "benedict": case "diamond_universe":
        globe();
        for(let i=0;i<5;i++) star(.65*Math.cos(i*TAU/5),.65*Math.sin(i*TAU/5),.2,.12);
        break;
      case "golden_palace": case "palace": case "moonlight_palace": case "crystal_palace": case "crystalpalace":
        palaceCrown();
        if(shape==="moonlight_palace") ring(0,1.05,0,.25,.07);
        if(shape==="crystal_palace") star(0,1.05,0,.3);
        break;
      case "royal_crown": crown(); ring(0,.18,0,.48,.06); break;
      case "ocean_whale": case "whale": fish("whale"); break;
      case "deep_sea": case "abyss":
        ellipsoid(0,-.1,0,.65,.48,.65);
        for(let i=0;i<6;i++) {
          const a=TAU*i/6;
          beam([.3*Math.cos(a),-.1,.3*Math.sin(a)],
               [.95*Math.cos(a),-.35,.95*Math.sin(a)],.08,.015);
        }
        star(0,.65,0,.2); break;
      case "benedict_universe":
        globe();
        ring(0,0,0,1,.035,"x");
        ring(0,0,0,1,.035,"z");
        star(0,0,.82,.24);
        break;
      case "golden_dragon": case "dragon": dragon(); break;
      case "world_tour":
        globe();
        for(let i=0;i<4;i++) {
          const a=TAU*i/4;
          ellipsoid(.85*Math.cos(a),.2,.85*Math.sin(a),.13,.13,.13);
        }
        break;
      case "royal_throne":
        box(0,-.25,0,.7,.35,.6);
        box(0,.25,-.22,.7,.85,.15);
        for(const x of [-.35,.35]) box(x,.0,.12,.15,.65,.4);
        crown(); break;
      case "benedict_founder":
        box(0,-.12,0,.72,.95,.28);
        star(0,.45,.2,.42);
        ring(0,-.72,0,.42,.08); break;
      case "super_mansion":
        palace();
        box(0,-.65,0,1.5,.18,1.05);
        break;
      case "space_journey":
        ellipsoid(0,0,0,.25,.75,.25);
        cone([0,.55,0],[0,1.05,0],.25);
        wings(-.3,.65);
        for(let i=0;i<3;i++) star(-.7+i*.7,.8-(i%2)*.3,0,.13);
        break;
      case "infinity_crown":
        crown();
        ring(0,.2,0,.7,.06);
        ring(0,.2,0,.48,.05,"x"); break;
      case "royal_empire":
        palace();
        for(const x of [-.85,.85]) box(x,-.1,0,.22,1.05,.22);
        break;
      case "golden_tiger":
        ellipsoid(0,-.05,0,.48,.48,.4);
        ellipsoid(0,.48,0,.32,.3,.3);
        for(let i=0;i<7;i++) box(-.3+i*.1,.0,.37,.035,.5,.035);
        for(const x of [-.22,.22]) ellipsoid(x,.58,.28,.07,.07,.05);
        break;
      case "royal_airliner": aircraft(); break;
      case "cosmic_love":
        star(0,0,0,.72,.18);
        ring(0,0,0,.82,.055);
        ellipsoid(0,0,.15,.25,.25,.18); break;
      case "legendary_phoenix": phoenix(); wings(.25,1.18); star(0,1,0,.18); break;
      case "car": vehicle(.95); break;
      case "bike":
        ring(-.48,-.28,0,.3,.06,"z");
        ring(.48,-.28,0,.3,.06,"z");
        beam([-.48,-.28,0],[0,.05,0],.045,.045);
        beam([0,.05,0],[.48,-.28,0],.045,.045);
        beam([-.48,-.28,0],[.18,-.28,0],.045,.045);
        break;
      case "swan": swan(); break;
      case "carriage": box(0,0,0,.8,.5,.5); ring(-.4,-.4,0,.25,.06,"z"); ring(.4,-.4,0,.25,.06,"z"); break;
      case "castle": palace(); break;
      case "empire": palace(); ring(0,.7,0,.7,.06); break;
      case "founder": box(0,0,0,.7,1,.3); star(0,.3,.2,.4); break;
      case "diamondcosmos": globe(); star(0,0,.8,.35); break;
      case "spaceship": aircraft(); ellipsoid(0,.15,0,.35,.16,.35); break;
      case "jet": aircraft(); break;
      case "airliner": aircraft(); break;
      case "moonpalace": palace(); ring(0,1,0,.25,.07); break;
      case "imperial": crown(); box(0,-.5,0,.9,.25,.7); break;
      case "necklace": ring(0,0,0,.68,.07); for(let i=0;i<12;i++){const a=TAU*i/12;ellipsoid(.68*Math.cos(a),0,.68*Math.sin(a),.07,.07,.07,7,9);} break;
      case "ring": ring(0,0,0,.62,.12); break;
      case "heart": case "love": star(0,0,0,.8,.2); ellipsoid(0,-.1,.1,.28,.28,.2); break;
      case "star": star(0,0,0,.9,.2); break;
      case "infinity": ring(0,0,0,.55,.09); ring(.45,0,0,.55,.09); break;
      case "watch": ring(0,0,0,.42,.14,"z"); box(0,.65,0,.28,.5,.13); box(0,-.65,0,.28,.5,.13); break;
      case "stadium": ring(0,-.15,0,.72,.2); box(0,-.12,0,.85,.16,.85); break;
      case "mansion": palace(); break;
      case "throne": box(0,-.25,0,.7,.35,.6); box(0,.25,-.22,.7,.85,.15); break;
      case "tiger": ellipsoid(0,0,0,.55,.42,.35); ellipsoid(0,.45,0,.3,.28,.28); break;
      case "lion": ellipsoid(0,0,0,.5,.45,.4); ellipsoid(0,.45,0,.32,.3,.3); break;
      case "eagle": ellipsoid(0,0,0,.2,.4,.2); wings(.1,1); break;
      case "egg": ellipsoid(0,0,0,.52,.8,.45,18,22); break;
      case "carpet": box(0,0,0,1.25,.08,.85); for(const x of [-.7,.7]) for(const z of [-.4,.4]) beam([x,0,z],[x*1.15,-.15,z*1.15],.035,.01); break;
      case "celhorse": horse(); wings(.1,.5); break;
      case "globe": globe(); break;
      default:
        throw new Error("No dedicated 3D model registered for gift shape: "+shape);
    }

    if(!out.length) throw new Error("Empty 3D model: "+shape);
    return new Float32Array(out);
  }

  const vertexShader = `
    attribute vec3 aPosition;
    uniform mat4 uMvp;
    uniform mat4 uRotation;
    varying vec3 vNormal;
    varying vec3 vPosition;
    void main() {
      vNormal = normalize(mat3(uRotation) * normalize(aPosition));
      vPosition = (uRotation * vec4(aPosition, 1.0)).xyz;
      gl_Position = uMvp * vec4(aPosition, 1.0);
    }
  `;
  const fragmentShader = `
    precision mediump float;
    uniform vec3 uColor;
    uniform vec3 uLight;
    uniform float uGlow;
    varying vec3 vNormal;
    varying vec3 vPosition;
    void main() {
      vec3 n = normalize(vNormal);
      vec3 l = normalize(uLight - vPosition);
      vec3 v = normalize(vec3(0.0, 0.0, 4.0) - vPosition);
      float diffuse = max(dot(n, l), 0.0);
      float specular = pow(max(dot(reflect(-l, n), v), 0.0), 22.0);
      float rim = pow(1.0 - max(dot(n, v), 0.0), 2.0);
      vec3 color = uColor * (0.27 + diffuse * 0.78);
      color += vec3(1.0) * specular * 0.62;
      color += uColor * rim * uGlow;
      gl_FragColor = vec4(color, 1.0);
    }
  `;

  function shader(gl, type, source) {
    const s=gl.createShader(type);
    gl.shaderSource(s,source);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){
      const message=gl.getShaderInfoLog(s);gl.deleteShader(s);
      throw new Error(message||"WebGL shader compilation failed");
    }
    return s;
  }

  function programFor(gl) {
    const p=gl.createProgram();
    gl.attachShader(p,shader(gl,gl.VERTEX_SHADER,vertexShader));
    gl.attachShader(p,shader(gl,gl.FRAGMENT_SHADER,fragmentShader));
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  function identity() {
    return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  }
  function multiply(a,b) {
    const o=new Float32Array(16);
    for(let c=0;c<4;c++) for(let r=0;r<4;r++)
      o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3];
    return o;
  }
  function rotate(x,y,z) {
    const cx=Math.cos(x),sx=Math.sin(x),cy=Math.cos(y),sy=Math.sin(y),cz=Math.cos(z),sz=Math.sin(z);
    const rx=new Float32Array([1,0,0,0,0,cx,sx,0,0,-sx,cx,0,0,0,0,1]);
    const ry=new Float32Array([cy,0,-sy,0,0,1,0,0,sy,0,cy,0,0,0,0,1]);
    const rz=new Float32Array([cz,sz,0,0,-sz,cz,0,0,0,0,1,0,0,0,0,1]);
    return multiply(multiply(rz,ry),rx);
  }
  function perspective(aspect) {
    const f=1/Math.tan(Math.PI/7),n=.1,far=20;
    return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+n)/(n-far),-1, 0,0,(2*far*n)/(n-far),0]);
  }
  function model(rotation, scale, z) {
    const m=new Float32Array(rotation);
    m[0]*=scale;m[1]*=scale;m[2]*=scale;
    m[4]*=scale;m[5]*=scale;m[6]*=scale;
    m[8]*=scale;m[9]*=scale;m[10]*=scale;
    m[14]=z;
    return m;
  }
  function hexColor(hex) {
    return [
      parseInt(hex.slice(1,3),16)/255,
      parseInt(hex.slice(3,5),16)/255,
      parseInt(hex.slice(5,7),16)/255
    ];
  }

  function createCard(item) {
    const scene=profiles[String(item.giftId||"")];
    if(!scene){
      console.error("[BENEDICT LIVE] No dedicated 3D scene registered for gift:",item.giftId);
      return null;
    }

    const card=document.createElement("div");
    card.className="benedict-cinematic-gift";
    card.setAttribute("role","status");

    const canvas=document.createElement("canvas");
    canvas.width=256;canvas.height=206;
    canvas.className="benedict-cinematic-canvas";
    canvas.setAttribute("aria-label",scene.title+" 3D gift animation");

    let cosmicCanvas=null;
    let cosmicContext=null;

    if(String(item.giftId)==="benedict_universe") {
      card.classList.add("benedict-universe-signature");
      card.style.position="relative";

      cosmicCanvas=document.createElement("canvas");
      cosmicCanvas.width=256;
      cosmicCanvas.height=206;
      cosmicCanvas.className="benedict-cosmic-overlay";
      cosmicCanvas.setAttribute("aria-hidden","true");
      cosmicCanvas.style.cssText=
        "position:absolute;inset:0;width:100%;height:100%;"+
        "pointer-events:none;z-index:2;";

      canvas.style.position="relative";
      canvas.style.zIndex="1";

      cosmicContext=cosmicCanvas.getContext("2d");
    }

    const title=document.createElement("div");
    title.className="benedict-cinematic-title";
    title.textContent=scene.title;

    const sender=document.createElement("div");
    sender.className="benedict-cinematic-sender benedict-gift-pill";
    const senderName=String(item.sender||"BENEDICT Member");
    const avatarWrap=document.createElement("span");
    avatarWrap.className="benedict-gift-pill-avatar";
    avatarWrap.textContent=senderName.trim().charAt(0).toUpperCase()||"B";
    if(item.senderAvatar){
      const img=document.createElement("img");
      img.alt="";
      img.decoding="async";
      img.onload=function(){avatarWrap.textContent="";avatarWrap.appendChild(img);};
      img.src=String(item.senderAvatar);
    }
    const pillText=document.createElement("span");
    pillText.className="benedict-gift-pill-text";
    const pillName=document.createElement("strong");
    pillName.textContent=senderName;
    const pillGift=document.createElement("span");
    pillGift.textContent="sent "+(item.giftName||scene.title)+
      (item.recipient?" to "+item.recipient:"");
    pillText.append(pillName,pillGift);
    const pillEmoji=document.createElement("span");
    pillEmoji.className="benedict-gift-pill-emoji";
    pillEmoji.textContent=item.emoji||"🎁";
    sender.append(avatarWrap,pillText,pillEmoji);
    const category=String(item.category||"").toLowerCase();
    if(category)card.classList.add("benedict-gift--"+category);

    if(cosmicCanvas) {
      title.style.position="relative";
      title.style.zIndex="3";
      sender.style.zIndex="3";
      card.append(canvas,cosmicCanvas,title,sender);
    } else {
      card.append(canvas,title,sender);
    }

    return {card,canvas,scene,cosmicCanvas,cosmicContext};
  }

  function sizeCanvases(view) {
    const rect=view.canvas.getBoundingClientRect();
    const dpr=Math.min(window.devicePixelRatio||1,2);
    const w=Math.max(128,Math.round((rect.width||256)*dpr));
    const h=Math.max(103,Math.round((rect.height||206)*dpr));
    view.canvas.width=w;view.canvas.height=h;
    if(view.cosmicCanvas){view.cosmicCanvas.width=w;view.cosmicCanvas.height=h;}
  }

  function stageFor(host) {
    return host.closest(".live-broadcast")||host.parentElement;
  }

  function setupScene(canvas, scene) {
    const gl=canvas.getContext("webgl",{
      alpha:true,antialias:true,depth:true,stencil:false,
      premultipliedAlpha:true,preserveDrawingBuffer:false,
      powerPreference:"low-power"
    });
    if(!gl) throw new Error("WebGL is unavailable on this device");

    const program=programFor(gl);
    gl.useProgram(program);

    const vertices=geometry(scene.shape);
    const buffer=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);

    const pos=gl.getAttribLocation(program,"aPosition");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos,3,gl.FLOAT,false,0,0);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0,0,0,0);

    return {
      gl,program,buffer,count:vertices.length/3,
      mvp:gl.getUniformLocation(program,"uMvp"),
      rotation:gl.getUniformLocation(program,"uRotation"),
      color:gl.getUniformLocation(program,"uColor"),
      light:gl.getUniformLocation(program,"uLight"),
      glow:gl.getUniformLocation(program,"uGlow"),
      projection:perspective(canvas.width/canvas.height)
    };
  }

  function motionFor(key,t) {
    const wave=Math.sin(t*2.2),fast=Math.sin(t*4.1);
    const map={
      crown:[wave*.18,t*.55,.08],sway:[.12,wave*.5,.16],
      launch:[-.35+wave*.1,t*.8,0],crystal:[wave*.15,t*.9,fast*.08],
      drive:[.08,t*1.5,fast*.12],pulse:[wave*.12,t*.3,0],
      glitch:[fast*.12,t*1.8,wave*.1],dive:[-.4+wave*.15,t*.65,0],
      hunt:[wave*.28,t*.8,.1],soar:[-.3+wave*.2,t*.6,.08],
      spell:[wave*.15,t*1.2,fast*.12],hover:[wave*.1,t*.4,0],
      gallop:[wave*.22,t*1.3,.12],reveal:[.08,t*.45,0],
      heartbeat:[wave*.1,t*.4,0],rise:[-.2+wave*.1,t*.7,0],
      tick:[0,t*1.6,0],unroll:[wave*.1,t*.35,.18],
      bloom:[wave*.12,t*.55,0],strum:[.2*Math.sin(t*5),t*.7,0],
      spotlight:[wave*.1,t*.8,0],crack:[fast*.1,t*.65,0],
      glide:[wave*.12,t*.45,.08],royal:[.05,t*.35,0],
      orbit:[wave*.1,t*.95,.12],sail:[.15*Math.sin(t),t*.35,.05],
      cosmic:[wave*.2,t*.75,.1],signature:[wave*.12,t*.5,.08],
      roar:[wave*.2,t*.9,0],moon:[.12,t*.3,.08],
      spin:[wave*.1,t*1.4,0],coil:[wave*.15,t*.8,.15],
      infinity:[wave*.1,t*.85,.12],empire:[.05,t*.45,0],
      pounce:[-.25+wave*.2,t*.95,0],shatter:[fast*.12,t*.8,.1],
      flight:[-.25+wave*.15,t*.7,0],breach:[-.35+wave*.22,t*.75,0],
      abyss:[-.2+wave*.12,t*.5,0],embrace:[wave*.12,t*.45,.12],
      rebirth:[-.35+wave*.25,t*.9,.08]
    };
    return map[key]||[wave*.12,t*.6,0];
  }


  /*
   * BENEDICT UNIVERSE — exclusive layered cosmic sequence.
   * The existing WebGL globe remains the 3D core. This transparent
   * canvas adds independently animated celestial depth and atmosphere.
   */
  function drawBenedictUniverse(view,elapsed) {
    const ctx=view.cosmicContext;
    if(!ctx)return;

    const w=256,h=206,cx=128,cy=99;
    const t=elapsed/1000;
    const progress=Math.min(1,elapsed/DURATION);
    const finale=Math.max(0,(progress-.70)/.30);

    ctx.clearRect(0,0,w,h);
    ctx.save();

    // Deep-space nebula clouds.
    const nebulae=[
      [cx-48,cy-27,83,"rgba(93,48,170,.34)"],
      [cx+49,cy+23,75,"rgba(27,105,166,.28)"],
      [cx+3,cy-54,58,"rgba(201,145,67,.19)"]
    ];

    for(const n of nebulae) {
      const g=ctx.createRadialGradient(n[0],n[1],2,n[0],n[1],n[2]);
      g.addColorStop(0,n[3]);
      g.addColorStop(1,"rgba(0,0,0,0)");
      ctx.fillStyle=g;
      ctx.fillRect(0,0,w,h);
    }

    // Fixed deterministic starfield with subtle independent twinkling.
    for(let i=0;i<86;i++) {
      const x=((i*73+19)%251)+2;
      const y=((i*47+31)%199)+3;
      const twinkle=.35+.65*Math.abs(Math.sin(t*(1.1+(i%5)*.3)+i));
      const r=i%13===0?1.45:.55+(i%3)*.25;

      ctx.globalAlpha=twinkle*.85;
      ctx.fillStyle=i%9===0?"#ffe4a0":"#d9e9ff";
      ctx.beginPath();
      ctx.arc(x,y,r,0,Math.PI*2);
      ctx.fill();
    }
    ctx.globalAlpha=1;

    // Two rotating spiral-galaxy arms.
    for(let arm=0;arm<2;arm++) {
      for(let i=0;i<68;i++) {
        const f=i/68;
        const angle=f* Math.PI*3.5 + arm*Math.PI + t*.48;
        const radius=8+f*83;
        const x=cx+Math.cos(angle)*radius;
        const y=cy+Math.sin(angle)*radius*.53;
        const size=.65+(1-f)*1.25;

        ctx.globalAlpha=(1-f)*.7;
        ctx.fillStyle=arm===0?"#e8c779":"#a9a2ff";
        ctx.beginPath();
        ctx.arc(x,y,size,0,Math.PI*2);
        ctx.fill();
      }
    }
    ctx.globalAlpha=1;

    // Three orbital paths with different inclinations and speeds.
    const orbits=[
      {rx:92,ry:29,angle:-.35,speed:.72,color:"rgba(255,218,145,.78)"},
      {rx:76,ry:51,angle:.65,speed:-.52,color:"rgba(139,207,255,.65)"},
      {rx:105,ry:42,angle:1.05,speed:.36,color:"rgba(204,174,255,.58)"}
    ];

    for(const o of orbits) {
      ctx.save();
      ctx.translate(cx,cy);
      ctx.rotate(o.angle);
      ctx.strokeStyle=o.color;
      ctx.lineWidth=1;
      ctx.globalAlpha=.65;
      ctx.beginPath();
      ctx.ellipse(0,0,o.rx,o.ry,0,0,Math.PI*2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha=1;

    // Independently orbiting planets, shaded as spherical bodies.
    const planets=[
      {r:5.5,orbit:90,angle:t*.92,flatten:.38,c1:"#fff0bc",c2:"#9c682d"},
      {r:4.2,orbit:75,angle:-t*.72+2.1,flatten:.57,c1:"#c4eaff",c2:"#365b9b"},
      {r:3.5,orbit:103,angle:t*.48+4.0,flatten:.42,c1:"#e8c9ff",c2:"#65439e"}
    ];

    for(const p of planets) {
      const x=cx+Math.cos(p.angle)*p.orbit;
      const y=cy+Math.sin(p.angle)*p.orbit*p.flatten;

      const g=ctx.createRadialGradient(
        x-p.r*.38,y-p.r*.42,1,x,y,p.r*1.5
      );
      g.addColorStop(0,p.c1);
      g.addColorStop(.38,p.c2);
      g.addColorStop(1,"rgba(8,8,25,.95)");

      ctx.fillStyle=g;
      ctx.shadowColor=p.c1;
      ctx.shadowBlur=10;
      ctx.beginPath();
      ctx.arc(x,y,p.r,0,Math.PI*2);
      ctx.fill();
      ctx.shadowBlur=0;
    }

    // Golden corona around the central 3D universe.
    const pulse=1+Math.sin(t*2.4)*.055;
    const corona=ctx.createRadialGradient(cx,cy,24,cx,cy,67*pulse);
    corona.addColorStop(0,"rgba(255,220,150,.04)");
    corona.addColorStop(.65,"rgba(218,174,91,.14)");
    corona.addColorStop(1,"rgba(218,174,91,0)");

    ctx.fillStyle=corona;
    ctx.beginPath();
    ctx.arc(cx,cy,67*pulse,0,Math.PI*2);
    ctx.fill();

    // Bright orbiting comet with a tapered light trail.
    const cometAngle=t*1.8;
    const cometX=cx+Math.cos(cometAngle)*105;
    const cometY=cy+Math.sin(cometAngle)*46;

    const trail=ctx.createLinearGradient(
      cometX-23,cometY-9,cometX,cometY
    );
    trail.addColorStop(0,"rgba(255,202,112,0)");
    trail.addColorStop(1,"rgba(255,235,184,.95)");

    ctx.strokeStyle=trail;
    ctx.lineWidth=2.2;
    ctx.beginPath();
    ctx.moveTo(cometX-23,cometY-9);
    ctx.lineTo(cometX,cometY);
    ctx.stroke();

    ctx.fillStyle="#fff4cf";
    ctx.shadowColor="#ffd27d";
    ctx.shadowBlur=12;
    ctx.beginPath();
    ctx.arc(cometX,cometY,2.1,0,Math.PI*2);
    ctx.fill();
    ctx.shadowBlur=0;

    // Signature finale: expanding luminous rings and radial starburst.
    if(finale>0) {
      const radius=18+finale*112;
      ctx.globalAlpha=(1-finale)*.9;
      ctx.strokeStyle="#ffe2a1";
      ctx.lineWidth=2.2*(1-finale)+.3;
      ctx.shadowColor="#e9bd65";
      ctx.shadowBlur=18;

      ctx.beginPath();
      ctx.arc(cx,cy,radius,0,Math.PI*2);
      ctx.stroke();

      ctx.shadowBlur=0;
      for(let i=0;i<28;i++) {
        const a=i*Math.PI*2/28;
        const inner=radius*.55;
        const outer=radius+12+Math.sin(i*2.1)*8;

        ctx.strokeStyle=i%3===0?"#fff0c2":"rgba(219,185,255,.85)";
        ctx.lineWidth=i%4===0?1.5:.7;
        ctx.beginPath();
        ctx.moveTo(cx+Math.cos(a)*inner,cy+Math.sin(a)*inner);
        ctx.lineTo(cx+Math.cos(a)*outer,cy+Math.sin(a)*outer);
        ctx.stroke();
      }
      ctx.globalAlpha=1;
    }

    ctx.restore();
  }

  function render(view,elapsed) {
    const s=view.scene,ctx=view.context;
    const gl=ctx.gl,t=elapsed/1000;
    const motion=motionFor(s.motion,t);
    const pulse=1+Math.sin(t*3.1)*.045;
    const rotation=rotate(motion[0],motion[1],motion[2]);
    // Full-width stage canvases render the model larger; compact cards keep the original size.
    const stageScale=view.canvas.clientHeight>120?1.65:1;
    const m=model(rotation,pulse*stageScale,-4);
    const mvp=multiply(ctx.projection,m);

    gl.viewport(0,0,view.canvas.width,view.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.useProgram(ctx.program);
    gl.bindBuffer(gl.ARRAY_BUFFER,ctx.buffer);
    gl.uniformMatrix4fv(ctx.mvp,false,mvp);
    gl.uniformMatrix4fv(ctx.rotation,false,rotation);
    gl.uniform3fv(ctx.color,hexColor(s.color));
    gl.uniform3f(ctx.light,-2.5,3.2,4);
    gl.uniform1f(ctx.glow,.42);
    gl.drawArrays(gl.TRIANGLES,0,ctx.count);

    if(view.cosmicContext) {
      const c=view.cosmicContext,cw=view.cosmicCanvas.width,ch=view.cosmicCanvas.height;
      const k=Math.min(cw/256,ch/206);
      c.setTransform(1,0,0,1,0,0);
      c.clearRect(0,0,cw,ch);
      c.setTransform(k,0,0,k,(cw-256*k)/2,(ch-206*k)/2);
      drawBenedictUniverse(view,elapsed);
      c.setTransform(1,0,0,1,0,0);
    }
  }

  function dispose(view) {
    if(view.context){
      const gl=view.context.gl;
      gl.deleteBuffer(view.context.buffer);
      gl.deleteProgram(view.context.program);
      const lose=gl.getExtension("WEBGL_lose_context");
      if(lose)lose.loseContext();
      view.context=null;
    }
  }

  function playNext() {
    if(active.size>=MAX_VISIBLE||!queue.length)return;
    const item=queue.shift();
    const host=document.getElementById("giftFlyContainer");
    if(!host)return;

    const view=createCard(item);
    if(!view){playNext();return;}

    host.appendChild(view.card);
    active.add(view.card);
    const stage=stageFor(host);
    if(stage)stage.classList.add("benedict-gift-playing");
    sizeCanvases(view);

    try {
      view.context=setupScene(view.canvas,view.scene);
    } catch(error) {
      // No WebGL: keep the sender pill and show the gift emoji instead of hiding it.
      console.error("[BENEDICT LIVE] WebGL gift renderer failed:",error);
      view.card.classList.add("is-fallback");
      const fb=document.createElement("div");
      fb.className="benedict-gift-fallback";
      fb.setAttribute("aria-hidden","true");
      fb.textContent=item.emoji||"🎁";
      view.canvas.replaceWith(fb);
      view.fallback=true;
    }
    const started=performance.now();
    let frame=0;
    let finished=false;

    function finish() {
      if(finished)return;
      finished=true;
      if(frame)cancelAnimationFrame(frame);
      dispose(view);
      view.card.classList.add("is-leaving");
      setTimeout(function(){
        view.card.remove();
        active.delete(view.card);
        if(!active.size&&!queue.length&&stage)stage.classList.remove("benedict-gift-playing");
        playNext();
      },450);
    }

    function animate(now) {
      if(!view.card.isConnected){finish();return;}
      const elapsed=now-started;
      if(!view.fallback)render(view,elapsed);
      if(elapsed<DURATION)frame=requestAnimationFrame(animate);
      else finish();
    }

    if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches){
      if(!view.fallback)render(view,700);
      setTimeout(finish,2200);
    } else {
      frame=requestAnimationFrame(animate);
    }
  }

  function play(data) {
    if(!data||!document.getElementById("giftFlyContainer"))return;
    if(!profiles[String(data.giftId||"")]){
      console.error("[BENEDICT LIVE] Gift rejected: no dedicated scene:",data.giftId);
      return;
    }
    if(queue.length>=QUEUE_LIMIT)queue.shift();
    queue.push(data);
    playNext();
  }

  window.BenedictGiftRenderer={
    play:play,
    getSceneCount:function(){return Object.keys(profiles).length;}
  };
})();
